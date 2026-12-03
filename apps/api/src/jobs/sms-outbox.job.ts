import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { SmsIntegration } from '../integrations/sms.js';
import { formatTemplate } from '../lib/template.js';
import { NotificationService } from '../services/notification.service.js';

const BATCH_SIZE = 50;
// Provider timeouts are ambiguous: a request may have been accepted before
// its response was lost. Do not blindly retry and risk duplicate paid sends.

/**
 * Polls sms_messages for 'queued' rows and sends them via SmsIntegration —
 * the throttled path for bulk/campaign sends (SmsService.enqueue/enqueueBulk),
 * so a request handler firing a 500-recipient campaign never blocks on 500
 * synchronous gateway round-trips. A send a provider actually responded to —
 * success or rejection — is marked accordingly and never auto-retried (no
 * retry loop, unlike mail-outbox.job.ts): SMS gateways are synchronous REST
 * calls, not a bounce-and-retry transport, so silently re-attempting a
 * rejected send risks double-charging; a user can always re-send from the
 * Reports view instead. Network-level failures are also ambiguous and are
 * marked failed for human review instead of being blindly retried.
 */
export async function runSmsOutboxJob(): Promise<void> {
  try {
    // A worker may have crashed after provider acceptance but before recording
    // the response. Mark stale claims for reconciliation; never resend blindly.
    await dbPlatform.updateTable('sms_messages').set({
      status: 'failed', processing_at: null,
      error: 'Worker interrupted; delivery outcome is unknown. Check the provider before retrying.',
    })
      .where('status', '=', 'processing').where('processing_at', '<', new Date(Date.now() - 15 * 60_000)).execute();
    // The conditional UPDATE is the claim. Concurrent workers may select the
    // same candidate IDs, but only one can change each row from queued to processing.
    // Fair across tenants: the batch interleaves tenants (each one's oldest
    // first, then each one's second…), so one tenant's 500-recipient campaign
    // can't fill the batch while another tenant's single SMS waits behind it.
    const candidates = sql<boolean>`id IN (
      SELECT id FROM (
        SELECT id, created_at, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at) AS rn
        FROM sms_messages WHERE status = 'queued'
      ) q ORDER BY rn, created_at LIMIT ${BATCH_SIZE})`;
    const due = await dbPlatform.updateTable('sms_messages')
      .set({ status: 'processing', processing_at: new Date().toISOString() })
      .where(candidates).where('status', '=', 'queued')
      .returningAll().execute();

    if (due.length > 0) {
      let sent = 0, failed = 0;
      for (const item of due) {
        let result: Awaited<ReturnType<typeof SmsIntegration.sendSms>>;
        try {
          result = await SmsIntegration.sendSms(item.tenant_id, item.to_number, item.body, { gatewayId: item.gateway_id ?? undefined });
        } catch (error) {
          result = { success: false, transient: true, error: error instanceof Error ? error.message : 'SMS provider request failed' };
        }
        const nextAttempts = item.attempts + 1;
        // A network timeout is ambiguous: the provider may have accepted the
        // SMS before the response was lost. Never blindly retry and double-send.
        await withTenant(item.tenant_id, async (trx) => {
          await trx.updateTable('sms_messages').set({
            status: result.success ? 'sent' : 'failed',
            processing_at: null,
            gateway_id: result.gatewayId ?? item.gateway_id,
            provider: result.provider ?? null,
            provider_message_id: result.messageId ?? null,
            error: result.success ? null : (result.error ?? 'Unknown send error'),
            attempts: nextAttempts,
            sent_at: result.success ? new Date().toISOString() : null,
          }).where('id', '=', item.id).execute();
        });
        if (result.success) sent++;
        else failed++;
      }
      console.log(`📱 SMS outbox sweep — sent: ${sent}, failed: ${failed} (of ${due.length} due)`);
    }

    // Due scheduled campaigns — fan out into 'queued' sms_messages rows the
    // same way POST /v1/sms/campaigns/:id/send does, then flip to 'sending'
    // so the next poll's rows above pick them up for the actual sends.
    const dueCampaigns = await dbPlatform.selectFrom('sms_campaigns').selectAll()
      .where('status', '=', 'scheduled')
      .where('scheduled_at', '<=', new Date())
      .limit(20)
      .execute();

    for (const campaign of dueCampaigns) {
      await withTenant(campaign.tenant_id, async (trx) => {
        const claimed = await trx.updateTable('sms_campaigns')
          .set({ status: 'sending', updated_at: new Date() })
          .where('id', '=', campaign.id).where('tenant_id', '=', campaign.tenant_id)
          .where('status', '=', 'scheduled').returning('id').executeTakeFirst();
        if (!claimed) return;
        if (!campaign.group_id) {
          await trx.updateTable('sms_campaigns').set({ status: 'failed', updated_at: new Date() }).where('id', '=', campaign.id).execute();
          if (campaign.created_by) {
            await NotificationService.createNotificationInTrx(trx, {
              tenantId: campaign.tenant_id, userId: campaign.created_by, app: 'sms', type: 'warning',
              title: `SMS campaign failed: ${campaign.name}`,
              message: 'It has no recipient group, so nothing was sent.',
              link: `/sms/campaigns/${campaign.id}`, entityType: 'sms_campaign', entityId: campaign.id, entityLabel: campaign.name,
            });
          }
          return;
        }
        const members = await trx.selectFrom('sms_group_members').select(['phone', 'name'])
          .where('group_id', '=', campaign.group_id).where('tenant_id', '=', campaign.tenant_id).execute();
        if (members.length === 0) {
          await trx.updateTable('sms_campaigns').set({ status: 'failed', updated_at: new Date() }).where('id', '=', campaign.id).execute();
          return;
        }

        let body = campaign.body;
        if (campaign.template_id) {
          const template = await trx.selectFrom('sms_templates').select('body').where('id', '=', campaign.template_id).executeTakeFirst();
          if (template) body = formatTemplate(template.body, {});
        }

        const distinct = new Map<string, typeof members[number]>();
        for (const member of members) distinct.set(member.phone.replace(/\D/g, ''), member);
        const recipients = [...distinct.values()];
        await trx.insertInto('sms_messages').values(recipients.map(m => ({
          tenant_id: campaign.tenant_id, user_id: campaign.created_by, to_number: m.phone, body,
          status: 'queued' as const, segments: body.length <= 160 ? 1 : Math.ceil(body.length / 153), source_app: 'sms',
          campaign_id: campaign.id, template_id: campaign.template_id, contact_name: m.name,
        }))).execute();

        await trx.updateTable('sms_campaigns').set({
          status: 'sending', total_recipients: recipients.length, sent_at: new Date().toISOString(), updated_at: new Date(),
        }).where('id', '=', campaign.id).execute();
      });
      console.log(`📱 SMS campaign "${campaign.name}" (${campaign.id}) fanned out to its group.`);
    }

    // A campaign whose fan-out fully drained (every one of its messages left
    // 'queued') is done — flip 'sending' -> 'sent' so the UI stops polling it
    // as in-progress. Cheap enough to check every pass: one row per tenant
    // with an active campaign, not per-message.
    const inFlight = await dbPlatform.selectFrom('sms_campaigns').select(['id', 'tenant_id', 'name', 'created_by']).where('status', '=', 'sending').execute();
    for (const c of inFlight) {
      await withTenant(c.tenant_id, async (trx) => {
        const remaining = await trx.selectFrom('sms_messages').select(({ fn }) => fn.countAll<number>().as('c'))
          .where('campaign_id', '=', c.id).where('status', 'in', ['queued', 'processing']).executeTakeFirst();
        if (Number(remaining?.c ?? 0) === 0) {
          await trx.updateTable('sms_campaigns').set({ status: 'sent', updated_at: new Date() }).where('id', '=', c.id).execute();
          // Say how it went. A campaign where half the numbers failed looked
          // identical in the list to one that fully delivered.
          if (c.created_by) {
            const tally = await trx.selectFrom('sms_messages')
              .select(({ fn }) => [fn.countAll<number>().as('total'), fn.count<number>('id').filterWhere('status', '=', 'failed').as('failed')])
              .where('campaign_id', '=', c.id).where('tenant_id', '=', c.tenant_id).executeTakeFirst();
            const total = Number(tally?.total ?? 0), failed = Number(tally?.failed ?? 0);
            await NotificationService.createNotificationInTrx(trx, {
              tenantId: c.tenant_id, userId: c.created_by, app: 'sms', type: failed ? 'warning' : 'success',
              title: failed ? `SMS campaign finished with failures: ${c.name}` : `SMS campaign sent: ${c.name}`,
              message: failed ? `${failed} of ${total} messages could not be sent.` : `${total} message${total === 1 ? '' : 's'} sent.`,
              link: `/sms/campaigns/${c.id}`, entityType: 'sms_campaign', entityId: c.id, entityLabel: c.name,
            });
          }
        }
      });
    }
  } catch (error) {
    console.error('❌ SMS outbox job failed:', error);
  }
}
