import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { isStaff, type GulaxJwtUser } from '../middleware/auth.js';

const uuid = z.string().uuid();

type ReminderDeliveryState =
  | 'evaluated'
  | 'suppressed'
  | 'queued'
  | 'accepted'
  | 'delivered'
  | 'captured_local'
  | 'sent'
  | 'failed'
  | 'not_sent_no_provider'
  | 'not_sent_allowance_used'
  | 'cancelled';

function summarizeRows(counts: Array<{ delivery_state: string; cnt: number | string }>) {
  const map: Record<string, number> = {};
  for (const r of counts) {
    map[r.delivery_state] = (map[r.delivery_state] ?? 0) + Number(r.cnt ?? 0);
  }
  const evaluated = map.evaluated ?? 0;
  const suppressed = map.suppressed ?? 0;
  const queued = map.queued ?? 0;
  const accepted = map.accepted ?? 0;
  const delivered = map.delivered ?? 0;
  const capturedLocal = map.captured_local ?? 0;
  const legacySent = map.sent ?? 0;
  const failedDirect = map.failed ?? 0;
  const noProvider = map.not_sent_no_provider ?? 0;
  const allowanceUsed = map.not_sent_allowance_used ?? 0;
  const cancelled = map.cancelled ?? 0;
  return {
    total_count: Object.values(map).reduce((a, b) => a + b, 0),
    evaluated_count: evaluated,
    suppressed_count: suppressed,
    queued_count: queued,
    accepted_count: accepted,
    delivered_count: delivered,
    captured_local_count: capturedLocal,
    failed_count: failedDirect + noProvider + allowanceUsed,
    not_sent_no_provider_count: noProvider,
    not_sent_allowance_used_count: allowanceUsed,
    cancelled_count: cancelled,
    sent_count: accepted + delivered + legacySent,
  };
}

function summarizeRemindersArray(rows: Array<{ delivery_state: string }>) {
  const grouped = new Map<string, number>();
  for (const r of rows) {
    grouped.set(r.delivery_state, (grouped.get(r.delivery_state) ?? 0) + 1);
  }
  return summarizeRows(Array.from(grouped.entries()).map(([delivery_state, cnt]) => ({ delivery_state, cnt })));
}

async function buildReminderSummary(
  trx: any,
  tenantId: string,
  filters?: { asset_id?: string | null; customer_id?: string | null; ids?: string[] }
) {
  if (filters?.ids && filters.ids.length === 0) {
    return summarizeRows([]);
  }
  const res = await sql<{ delivery_state: string; cnt: number }>`
    SELECT delivery_state, COUNT(*)::int AS cnt
    FROM gulax_service_reminders
    WHERE tenant_id = ${tenantId}::uuid
      AND (${filters?.asset_id ?? null}::uuid IS NULL OR asset_id = ${filters?.asset_id ?? null}::uuid)
      AND (${filters?.customer_id ?? null}::uuid IS NULL OR customer_id = ${filters?.customer_id ?? null}::uuid)
      AND (${filters?.ids ? filters.ids : null}::uuid[] IS NULL OR id = ANY(${filters?.ids ?? []}::uuid[]))
    GROUP BY delivery_state
  `.execute(trx);
  return summarizeRows(res.rows);
}

function isChannelOptedOut(pref: any, channel: string): boolean {
  if (!pref) return false;
  if (pref.suppressed_until && new Date(pref.suppressed_until) > new Date()) return true;
  if (channel === 'sms' && pref.consent_sms === false) return true;
  if (channel === 'email' && pref.consent_email === false) return true;
  if (channel === 'whatsapp' && pref.consent_whatsapp === false) return true;
  if (channel === 'in_app' && pref.consent_in_app === false) return true;
  return false;
}

function actorKind(user: GulaxJwtUser): 'staff' | 'customer' | 'fleet_rep' | 'provider' | 'other' {
  if (isStaff(user)) return 'staff';
  const r = String(user.role).toUpperCase();
  if (r === 'CUSTOMER') return 'customer';
  if (r === 'FLEET_REP') return 'fleet_rep';
  if (r === 'INDEPENDENT_FUNDI' || r === 'CONTRACTOR' || r === 'FUNDI') return 'provider';
  return 'other';
}

export async function remindersRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List reminders + local captured comms strictly scoped by actor role & relationship.
  // Customers see only their own reminders/captures; fleet reps see only authorized assets without
  // unrelated owner contact data; independent contractors/fundis see only assigned assets/self-sent
  // reminders; tenant-wide local_comms_capture is restricted to staff roles.
  server.get('/', async (request) => {
    const q = z.object({
      asset_id: uuid.optional(),
      customer_id: uuid.optional(),
      delivery_state: z.string().optional(),
    }).parse(request.query);
    const tenantId = request.gulaxUser.tenant_id;
    const userId = request.gulaxUser.sub;
    const kind = actorKind(request.gulaxUser);

    if (kind === 'other') {
      return { reminders: [], local_comms_capture: [], summary: summarizeRows([]) };
    }

    return withTenant(tenantId, async (trx) => {
      if (kind === 'staff') {
        const reminders = await sql<any>`
          SELECT r.*, a.name AS asset_name, a.permanent_code, a.industry_key, a.asset_class, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email
          FROM gulax_service_reminders r
          JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
          JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
          WHERE r.tenant_id = ${tenantId}::uuid
            AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
            AND (${q.customer_id ?? null}::uuid IS NULL OR r.customer_id = ${q.customer_id ?? null}::uuid)
            AND (${q.delivery_state ?? null}::text IS NULL OR r.delivery_state = ${q.delivery_state ?? null})
          ORDER BY r.created_at DESC
          LIMIT 200
        `.execute(trx);

        const captured = await sql<any>`
          SELECT l.* FROM gulax_local_comms_capture l
          LEFT JOIN gulax_service_reminders r ON r.id = l.reminder_id AND r.tenant_id = l.tenant_id
          WHERE l.tenant_id = ${tenantId}::uuid
            AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
            AND (${q.customer_id ?? null}::uuid IS NULL OR r.customer_id = ${q.customer_id ?? null}::uuid)
          ORDER BY l.captured_at DESC
          LIMIT 100
        `.execute(trx);

        const summary = await buildReminderSummary(trx, tenantId, q);
        return { reminders: reminders.rows, local_comms_capture: captured.rows, summary };
      }

      if (kind === 'customer') {
        const reminders = await sql<any>`
          SELECT r.*, a.name AS asset_name, a.permanent_code, a.industry_key, a.asset_class, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email
          FROM gulax_service_reminders r
          JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
          JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
          WHERE r.tenant_id = ${tenantId}::uuid
            AND EXISTS (
              SELECT 1 FROM gulax_profiles p
              WHERE p.tenant_id = r.tenant_id AND p.customer_id = r.customer_id
                AND p.user_id = ${userId}::uuid AND p.profile_type = 'customer' AND p.status = 'active'
            )
            AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
            AND (${q.delivery_state ?? null}::text IS NULL OR r.delivery_state = ${q.delivery_state ?? null})
          ORDER BY r.created_at DESC
          LIMIT 200
        `.execute(trx);

        const captured = await sql<any>`
          SELECT l.* FROM gulax_local_comms_capture l
          JOIN gulax_service_reminders r ON r.id = l.reminder_id AND r.tenant_id = l.tenant_id
          WHERE l.tenant_id = ${tenantId}::uuid
            AND EXISTS (
              SELECT 1 FROM gulax_profiles p
              WHERE p.tenant_id = r.tenant_id AND p.customer_id = r.customer_id
                AND p.user_id = ${userId}::uuid AND p.profile_type = 'customer' AND p.status = 'active'
            )
          ORDER BY l.captured_at DESC
          LIMIT 50
        `.execute(trx);

        return {
          reminders: reminders.rows,
          local_comms_capture: captured.rows,
          summary: summarizeRemindersArray(reminders.rows),
        };
      }

      if (kind === 'fleet_rep') {
        const reminders = await sql<any>`
          SELECT r.*, a.name AS asset_name, a.permanent_code, c.name AS customer_name,
                 NULL::text AS customer_phone, NULL::text AS customer_email
          FROM gulax_service_reminders r
          JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
          JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
          WHERE r.tenant_id = ${tenantId}::uuid
            AND EXISTS (
              SELECT 1 FROM gulax_fleet_authorizations fa
              WHERE fa.tenant_id = r.tenant_id AND fa.asset_id = r.asset_id
                AND fa.fleet_rep_user_id = ${userId}::uuid AND fa.status = 'active'
                AND (fa.expires_at IS NULL OR fa.expires_at > now())
            )
            AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
            AND (${q.delivery_state ?? null}::text IS NULL OR r.delivery_state = ${q.delivery_state ?? null})
          ORDER BY r.created_at DESC
          LIMIT 200
        `.execute(trx);

        return {
          reminders: reminders.rows,
          local_comms_capture: [],
          summary: summarizeRemindersArray(reminders.rows),
        };
      }

      // Independent fundi / contractor: only reminders sent by this provider or for actively assigned assets
      const reminders = await sql<any>`
        SELECT r.*, a.name AS asset_name, a.permanent_code, c.name AS customer_name,
               NULL::text AS customer_phone, NULL::text AS customer_email
        FROM gulax_service_reminders r
        JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
        JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${tenantId}::uuid
          AND (
            r.sent_by_user_id = ${userId}::uuid
            OR EXISTS (
              SELECT 1 FROM gulax_contractor_assignments ca
              WHERE ca.tenant_id = r.tenant_id AND ca.asset_id = r.asset_id
                AND ca.contractor_user_id = ${userId}::uuid
                AND ca.status IN ('pending', 'accepted') AND ca.ends_at > now()
            )
            OR EXISTS (
              SELECT 1 FROM gulax_service_bookings sb
              WHERE sb.tenant_id = r.tenant_id AND sb.asset_id = r.asset_id
                AND sb.assigned_provider_id = ${userId}::uuid
                AND sb.status NOT IN ('cancelled')
            )
          )
          AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
          AND (${q.customer_id ?? null}::uuid IS NULL OR r.customer_id = ${q.customer_id ?? null}::uuid)
          AND (${q.delivery_state ?? null}::text IS NULL OR r.delivery_state = ${q.delivery_state ?? null})
        ORDER BY r.created_at DESC
        LIMIT 200
      `.execute(trx);

      const captured = await sql<any>`
        SELECT l.* FROM gulax_local_comms_capture l
        JOIN gulax_service_reminders r ON r.id = l.reminder_id AND r.tenant_id = l.tenant_id
        WHERE l.tenant_id = ${tenantId}::uuid AND r.sent_by_user_id = ${userId}::uuid
        ORDER BY l.captured_at DESC
        LIMIT 50
      `.execute(trx);

      return {
        reminders: reminders.rows,
        local_comms_capture: captured.rows,
        summary: summarizeRemindersArray(reminders.rows),
      };
    });
  });

  // Update customer communication preferences: staff OR the customer themselves only.
  server.put('/preferences/:customerId', async (request, reply) => {
    const { customerId } = z.object({ customerId: uuid }).parse(request.params);
    const body = z.object({
      consent_in_app: z.boolean().default(true),
      consent_email: z.boolean().default(true),
      consent_sms: z.boolean().default(true),
      consent_whatsapp: z.boolean().default(false),
      preferred_channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).default('in_app'),
      timezone: z.string().default('Africa/Dar_es_Salaam'),
      quiet_hours_start: z.string().optional().nullable(),
      quiet_hours_end: z.string().optional().nullable(),
      suppressed_until: z.string().datetime({ offset: true }).optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const userId = request.gulaxUser.sub;
    const kind = actorKind(request.gulaxUser);

    return withTenant(tenantId, async (trx) => {
      const custCheck = await sql<any>`
        SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${customerId}::uuid
      `.execute(trx);
      if (!custCheck.rows[0]) {
        return reply.status(404).send({ error: 'Customer not found' });
      }

      if (kind !== 'staff') {
        if (kind !== 'customer') {
          return reply.status(403).send({ error: 'Only workspace staff or the customer may change communication preferences' });
        }
        const own = await sql<any>`
          SELECT 1 FROM gulax_profiles
          WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
            AND profile_type = 'customer' AND customer_id = ${customerId}::uuid AND status = 'active'
        `.execute(trx);
        if (!own.rows[0]) {
          return reply.status(403).send({ error: 'You cannot change communication preferences for another customer' });
        }
      }

      const res = await sql<any>`
        INSERT INTO gulax_customer_comm_prefs (
          tenant_id, customer_id, consent_in_app, consent_email, consent_sms, consent_whatsapp,
          preferred_channel, timezone, quiet_hours_start, quiet_hours_end, suppressed_until, updated_at
        ) VALUES (
          ${tenantId}::uuid, ${customerId}::uuid, ${body.consent_in_app}, ${body.consent_email},
          ${body.consent_sms}, ${body.consent_whatsapp}, ${body.preferred_channel}, ${body.timezone},
          ${body.quiet_hours_start ?? null}, ${body.quiet_hours_end ?? null},
          ${body.suppressed_until ?? null}::timestamptz, now()
        )
        ON CONFLICT (tenant_id, customer_id) DO UPDATE SET
          consent_in_app = EXCLUDED.consent_in_app,
          consent_email = EXCLUDED.consent_email,
          consent_sms = EXCLUDED.consent_sms,
          consent_whatsapp = EXCLUDED.consent_whatsapp,
          preferred_channel = EXCLUDED.preferred_channel,
          timezone = EXCLUDED.timezone,
          quiet_hours_start = EXCLUDED.quiet_hours_start,
          quiet_hours_end = EXCLUDED.quiet_hours_end,
          suppressed_until = EXCLUDED.suppressed_until,
          updated_at = now()
        RETURNING *
      `.execute(trx);
      return { preferences: res.rows[0] };
    });
  });

  async function dispatchReminderViaHudumika(params: {
    authHeader: string;
    channel: string;
    recipientUserId: string | null;
    recipientPhone: string | null;
    recipientName: string | null;
    subject: string;
    message: string;
    link: string;
    reminderId: string;
  }): Promise<{
    delivery_state: ReminderDeliveryState;
    provider_attempt_id: string | null;
    allowance_status: 'not_applicable' | 'within_allowance' | 'allowance_exhausted';
    hudumika_notification_id: string | null;
    last_error: string | null;
  }> {
    if (params.channel === 'whatsapp') {
      return {
        delivery_state: 'not_sent_no_provider',
        provider_attempt_id: null,
        allowance_status: 'not_applicable',
        hudumika_notification_id: null,
        last_error: 'WhatsApp provider is not configured',
      };
    }
    const baseUrl = process.env.HUDUMIKA_API_URL?.replace(/\/$/, '');
    if (!baseUrl || !params.authHeader || params.authHeader.startsWith('Bearer test:')) {
      return {
        delivery_state: 'captured_local',
        provider_attempt_id: null,
        allowance_status: 'not_applicable',
        hudumika_notification_id: null,
        last_error: null,
      };
    }
    const bridgeChannel = params.channel === 'sms' || params.channel === 'email' ? params.channel : 'in_app';
    try {
      const timeoutMs = Number(process.env.REMINDER_DISPATCH_TIMEOUT_MS || 5000);
      const res = await fetch(`${baseUrl}/v1/gulax/platform/reminders/dispatch`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: params.authHeader,
        },
        body: JSON.stringify({
          channel: bridgeChannel,
          recipient_user_id: params.recipientUserId,
          recipient_phone: params.recipientPhone,
          recipient_name: params.recipientName,
          subject: params.subject,
          message: params.message,
          link: params.link,
          entity_id: params.reminderId,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errData: any = await res.json().catch(() => ({}));
        return {
          delivery_state: 'failed',
          provider_attempt_id: null,
          allowance_status: 'not_applicable',
          hudumika_notification_id: null,
          last_error: errData?.error || errData?.message || `Dispatch HTTP ${res.status}`,
        };
      }
      const data: any = await res.json();
      const allowedStates = new Set<ReminderDeliveryState>([
        'evaluated',
        'suppressed',
        'queued',
        'accepted',
        'delivered',
        'captured_local',
        'sent',
        'failed',
        'not_sent_no_provider',
        'not_sent_allowance_used',
      ]);
      const allowedAllowance = new Set(['not_applicable', 'within_allowance', 'allowance_exhausted']);
      const state: ReminderDeliveryState = allowedStates.has(data?.delivery_state) ? data.delivery_state : 'failed';
      const allowance = allowedAllowance.has(data?.allowance_status) ? data.allowance_status : 'not_applicable';
      return {
        delivery_state: state,
        provider_attempt_id: typeof data?.provider_attempt_id === 'string' ? data.provider_attempt_id : null,
        allowance_status: allowance,
        hudumika_notification_id: typeof data?.notification_id === 'string' ? data.notification_id : null,
        last_error: state === 'failed' || state.startsWith('not_sent')
          ? (typeof data?.reason === 'string' ? data.reason : state)
          : null,
      };
    } catch (err: any) {
      return {
        delivery_state: 'failed',
        provider_attempt_id: null,
        allowance_status: 'not_applicable',
        hudumika_notification_id: null,
        last_error: err?.name === 'AbortError' || err?.name === 'TimeoutError'
          ? 'Provider dispatch timed out'
          : (err?.message || 'Provider network error'),
      };
    }
  }

  // Evaluate due_soon / due / overdue service items: workspace staff only (or assigned provider for specific asset_id).
  server.post('/run-evaluation', async (request, reply) => {
    const body = z.object({
      asset_id: uuid.optional(),
      window_tag: z.string().trim().max(40).optional(),
    }).parse(request.body ?? {});

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const kind = actorKind(request.gulaxUser);
    const windowTag = body.window_tag ?? new Date().toISOString().slice(0, 10);

    if (kind !== 'staff' && kind !== 'provider') {
      return reply.status(403).send({ error: 'Only authorized service staff or assigned providers may run reminder evaluation' });
    }
    if (kind === 'provider' && !body.asset_id) {
      return reply.status(403).send({ error: 'Providers must specify an assigned asset_id' });
    }

    const authHeader = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const isLiveBridge = Boolean(process.env.HUDUMIKA_API_URL && authHeader && !authHeader.startsWith('Bearer test:'));

    const evalResult = await withTenant(tenantId, async (trx) => {
      if (kind === 'provider' && body.asset_id) {
        const assigned = await sql<any>`
          SELECT 1 FROM gulax_contractor_assignments ca
          WHERE ca.tenant_id = ${tenantId}::uuid AND ca.asset_id = ${body.asset_id}::uuid
            AND ca.contractor_user_id = ${actorId}::uuid
            AND ca.status IN ('pending', 'accepted') AND ca.ends_at > now()
          UNION ALL
          SELECT 1 FROM gulax_service_bookings sb
          WHERE sb.tenant_id = ${tenantId}::uuid AND sb.asset_id = ${body.asset_id}::uuid
            AND sb.assigned_provider_id = ${actorId}::uuid AND sb.status <> 'cancelled'
          LIMIT 1
        `.execute(trx);
        if (!assigned.rows[0]) {
          return { errorStatus: 403 as const, errorMsg: 'Asset is not assigned to this provider' };
        }
      }

      const dueRes = await sql<any>`
        SELECT si.*, a.name AS asset_name, a.permanent_code, a.owner_customer_id,
               a.current_meter, a.meter_type, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone
        FROM gulax_asset_service_items si
        JOIN gulax_assets a ON a.id = si.asset_id AND a.tenant_id = si.tenant_id
        JOIN customers c ON c.id = a.owner_customer_id AND c.tenant_id = si.tenant_id
        WHERE si.tenant_id = ${tenantId}::uuid
          AND si.status IN ('due_soon', 'due', 'overdue')
          AND (${body.asset_id ?? null}::uuid IS NULL OR si.asset_id = ${body.asset_id ?? null}::uuid)
      `.execute(trx);

      const sent: any[] = [];
      const toDispatch: Array<{
        index: number;
        reminderId: string;
        channel: string;
        recipientUserId: string | null;
        recipientPhone: string | null;
        recipientName: string | null;
        subject: string;
        message: string;
        link: string;
      }> = [];
      let deduplicated = 0;
      let suppressed = 0;

      for (const row of dueRes.rows) {
        const kindTag = row.status === 'due_soon' ? 'upcoming' : row.status;
        const dedupeKey = `auto:${row.id}:${kindTag}:${windowTag}`;

        const prefRes = await sql<any>`
          SELECT * FROM gulax_customer_comm_prefs
          WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${row.owner_customer_id}::uuid
        `.execute(trx);
        const pref = prefRes.rows[0];
        const channel = pref?.preferred_channel ?? 'in_app';
        const isSuppressed = isChannelOptedOut(pref, channel);
        const deliveryState: ReminderDeliveryState = isSuppressed
          ? 'suppressed'
          : isLiveBridge
            ? 'queued'
            : 'captured_local';

        const actionLinks = {
          book: `/dashboard/customer-portal?action=book&asset=${row.asset_id}&item=${row.id}`,
          submit_reading: `/dashboard/customer-portal?action=reading&asset=${row.asset_id}`,
          view_card: `/dashboard/customer-portal?asset=${row.asset_id}`,
        };

        const ins = await sql<any>`
          INSERT INTO gulax_service_reminders (
            tenant_id, dedupe_key, asset_id, component_id, service_item_id, customer_id,
            reminder_kind, trigger_reason, trigger_reading, trigger_unit, trigger_date,
            sent_by_user_id, sent_by_name, channel, delivery_state, payload
          ) VALUES (
            ${tenantId}::uuid, ${dedupeKey}, ${row.asset_id}::uuid, ${row.component_id ?? null}::uuid,
            ${row.id}::uuid, ${row.owner_customer_id}::uuid, ${kindTag},
            ${row.due_reason || `${row.title} is ${kindTag}`},
            ${Number(row.current_meter ?? 0)}, ${row.meter_type ?? 'km'},
            ${row.next_due_at ?? new Date().toISOString()}::timestamptz,
            ${actorId}::uuid, 'Gulax Service Scheduler', ${channel}, ${deliveryState},
            ${JSON.stringify({ asset_name: row.asset_name, task_title: row.title, action_links: actionLinks })}::jsonb
          )
          ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
          RETURNING *
        `.execute(trx);

        if (!ins.rows[0]) {
          deduplicated++;
          continue;
        }
        const rem = ins.rows[0];

        if (isSuppressed) {
          suppressed++;
          continue;
        }

        const subject = `Service ${kindTag.toUpperCase()}: ${row.asset_name} — ${row.title}`;
        const bodyText = `Hello ${row.customer_name}, ${row.asset_name} (${row.permanent_code}) needs attention for "${row.title}". Reason: ${row.due_reason || kindTag}. Current reading: ${row.current_meter} ${row.meter_type}.`;

        await sql`
          INSERT INTO gulax_local_comms_capture (
            tenant_id, reminder_id, channel, recipient, subject, body, action_links
          ) VALUES (
            ${tenantId}::uuid, ${rem.id}::uuid, ${channel},
            ${row.customer_email || row.customer_phone || row.customer_name},
            ${subject},
            ${bodyText},
            ${JSON.stringify(actionLinks)}::jsonb
          )
        `.execute(trx);

        const custProf = await sql<{ user_id: string }>`
          SELECT user_id FROM gulax_profiles
          WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${row.owner_customer_id}::uuid
            AND profile_type = 'customer' AND status = 'active'
          LIMIT 1
        `.execute(trx);

        const idx = sent.push(rem) - 1;
        toDispatch.push({
          index: idx,
          reminderId: rem.id,
          channel,
          recipientUserId: custProf.rows[0]?.user_id ?? null,
          recipientPhone: row.customer_phone ?? null,
          recipientName: row.customer_name ?? null,
          subject,
          message: bodyText,
          link: actionLinks.view_card,
        });
      }

      return { evaluated: dueRes.rows.length, sent, deduplicated, suppressed, toDispatch };
    });

    if ('errorStatus' in evalResult && typeof evalResult.errorStatus === 'number') {
      return reply.status(evalResult.errorStatus).send({ error: evalResult.errorMsg });
    }

    if (isLiveBridge && evalResult.toDispatch.length > 0) {
      for (const item of evalResult.toDispatch) {
        const outcome = await dispatchReminderViaHudumika({
          authHeader,
          channel: item.channel,
          recipientUserId: item.recipientUserId,
          recipientPhone: item.recipientPhone,
          recipientName: item.recipientName,
          subject: item.subject,
          message: item.message,
          link: item.link,
          reminderId: item.reminderId,
        });
        const updated = await withTenant(tenantId, async (trx) => {
          const u = await sql<any>`
            UPDATE gulax_service_reminders
            SET delivery_state = ${outcome.delivery_state},
                provider_attempt_id = ${outcome.provider_attempt_id},
                allowance_status = ${outcome.allowance_status},
                hudumika_notification_id = ${outcome.hudumika_notification_id}::uuid,
                last_error = ${outcome.last_error},
                updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND id = ${item.reminderId}::uuid
            RETURNING *
          `.execute(trx);
          return u.rows[0];
        });
        if (updated) evalResult.sent[item.index] = updated;
      }
    }

    const runIds = [
      ...evalResult.sent.map((r: any) => r.id),
    ];
    const summary = await withTenant(tenantId, (trx) =>
      buildReminderSummary(trx, tenantId, { asset_id: body.asset_id ?? null })
    );
    const runSummary = summarizeRemindersArray(evalResult.sent);

    return {
      evaluated: evalResult.evaluated,
      sent_count: runSummary.sent_count,
      queued_count: runSummary.queued_count,
      accepted_count: runSummary.accepted_count,
      delivered_count: runSummary.delivered_count,
      captured_local_count: runSummary.captured_local_count,
      failed_count: runSummary.failed_count,
      deduplicated_count: evalResult.deduplicated,
      suppressed_count: evalResult.suppressed,
      run_reminder_ids: runIds,
      summary,
      reminders: evalResult.sent,
    };
  });

  // Manual reminder triggered by authorized staff or an actively assigned fundi/contractor.
  server.post('/manual', async (request, reply) => {
    const body = z.object({
      asset_id: uuid,
      customer_id: uuid,
      service_item_id: uuid.optional().nullable(),
      component_id: uuid.optional().nullable(),
      reason: z.string().trim().min(3).max(400),
      channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).default('in_app'),
      dedupe_key: z.string().trim().min(4).max(120),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const actorName = request.gulaxUser.name || 'Service Provider';
    const kind = actorKind(request.gulaxUser);

    if (kind !== 'staff' && kind !== 'provider') {
      return reply.status(403).send({ error: 'Only service staff or assigned providers may send reminders' });
    }

    const manualResult = await withTenant(tenantId, async (trx) => {
      if (kind === 'provider') {
        const assigned = await sql<any>`
          SELECT 1 FROM gulax_contractor_assignments ca
          WHERE ca.tenant_id = ${tenantId}::uuid AND ca.asset_id = ${body.asset_id}::uuid
            AND ca.contractor_user_id = ${actorId}::uuid
            AND ca.status IN ('pending', 'accepted') AND ca.ends_at > now()
          UNION ALL
          SELECT 1 FROM gulax_service_bookings sb
          WHERE sb.tenant_id = ${tenantId}::uuid AND sb.asset_id = ${body.asset_id}::uuid
            AND sb.assigned_provider_id = ${actorId}::uuid AND sb.status <> 'cancelled'
          LIMIT 1
        `.execute(trx);
        if (!assigned.rows[0]) {
          return { errorStatus: 403 as const, errorMsg: 'You are not assigned to this asset' };
        }
      }

      const aRes = await sql<any>`SELECT name, permanent_code, current_meter, meter_type, owner_customer_id FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!aRes.rows[0]) return { errorStatus: 404 as const, errorMsg: 'Asset not found' };
      const cRes = await sql<any>`SELECT name, email, phone FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid`.execute(trx);
      if (!cRes.rows[0]) return { errorStatus: 404 as const, errorMsg: 'Customer not found' };

      const prefRes = await sql<any>`
        SELECT * FROM gulax_customer_comm_prefs
        WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${body.customer_id}::uuid
      `.execute(trx);
      const isSuppressed = isChannelOptedOut(prefRes.rows[0], body.channel);
      const authHdr = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
      const isLiveManual = Boolean(process.env.HUDUMIKA_API_URL && authHdr && !authHdr.startsWith('Bearer test:'));
      const initialManualState: ReminderDeliveryState = isSuppressed
        ? 'suppressed'
        : isLiveManual
          ? 'queued'
          : 'captured_local';

      const ins = await sql<any>`
        INSERT INTO gulax_service_reminders (
          tenant_id, dedupe_key, asset_id, component_id, service_item_id, customer_id,
          reminder_kind, trigger_reason, trigger_reading, trigger_unit, trigger_date,
          sent_by_user_id, sent_by_name, channel, delivery_state, payload
        ) VALUES (
          ${tenantId}::uuid, ${body.dedupe_key}, ${body.asset_id}::uuid, ${body.component_id ?? null}::uuid,
          ${body.service_item_id ?? null}::uuid, ${body.customer_id}::uuid, 'manual',
          ${body.reason}, ${Number(aRes.rows[0].current_meter ?? 0)}, ${aRes.rows[0].meter_type ?? 'km'},
          now(), ${actorId}::uuid, ${actorName}, ${body.channel}, ${initialManualState},
          ${JSON.stringify({ asset_name: aRes.rows[0].name, sent_by: actorName })}::jsonb
        )
        ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
        RETURNING *
      `.execute(trx);

      if (!ins.rows[0]) {
        const existing = await sql<any>`
          SELECT * FROM gulax_service_reminders WHERE tenant_id = ${tenantId}::uuid AND dedupe_key = ${body.dedupe_key}
        `.execute(trx);
        return { reminder: existing.rows[0], deduplicated: true as const };
      }

      const rem = ins.rows[0];
      if (isSuppressed) {
        return { reminder: rem, deduplicated: false as const, suppressed: true as const };
      }
      const subject = `Reminder from ${actorName}: ${aRes.rows[0].name}`;
      const bodyText = `${body.reason} (Sent by ${actorName}). Open your digital service card to book or submit a new reading.`;
      const actionLink = `/dashboard/customer-portal?action=book&asset=${body.asset_id}&reminder=${rem.id}`;

      await sql`
        INSERT INTO gulax_local_comms_capture (
          tenant_id, reminder_id, channel, recipient, subject, body, action_links
        ) VALUES (
          ${tenantId}::uuid, ${rem.id}::uuid, ${body.channel},
          ${body.channel === 'email'
            ? (cRes.rows[0].email || cRes.rows[0].name)
            : body.channel === 'in_app'
              ? cRes.rows[0].name
              : (cRes.rows[0].phone || cRes.rows[0].name)},
          ${subject},
          ${bodyText},
          ${JSON.stringify({ book: actionLink })}::jsonb
        )
      `.execute(trx);

      const custProf = await sql<{ user_id: string }>`
        SELECT user_id FROM gulax_profiles
        WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${body.customer_id}::uuid
          AND profile_type = 'customer' AND status = 'active'
        LIMIT 1
      `.execute(trx);

      return {
        reminder: rem,
        deduplicated: false as const,
        dispatchMeta: {
          recipientUserId: custProf.rows[0]?.user_id ?? null,
          recipientPhone: cRes.rows[0].phone ?? null,
          recipientName: cRes.rows[0].name ?? null,
          subject,
          bodyText,
          actionLink,
        },
      };
    });

    if ('errorStatus' in manualResult && typeof manualResult.errorStatus === 'number') {
      return reply.status(manualResult.errorStatus).send({ error: manualResult.errorMsg });
    }
    if (manualResult.deduplicated) {
      return { reminder: manualResult.reminder, deduplicated: true };
    }
    if ('suppressed' in manualResult && manualResult.suppressed) {
      return reply.status(201).send({ reminder: manualResult.reminder, deduplicated: false, suppressed: true });
    }

    let finalReminder = manualResult.reminder;
    const authHeader = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    if (process.env.HUDUMIKA_API_URL && authHeader && !authHeader.startsWith('Bearer test:')) {
      const outcome = await dispatchReminderViaHudumika({
        authHeader,
        channel: body.channel,
        recipientUserId: manualResult.dispatchMeta.recipientUserId,
        recipientPhone: manualResult.dispatchMeta.recipientPhone,
        recipientName: manualResult.dispatchMeta.recipientName,
        subject: manualResult.dispatchMeta.subject,
        message: manualResult.dispatchMeta.bodyText,
        link: manualResult.dispatchMeta.actionLink,
        reminderId: finalReminder.id,
      });
      const updated = await withTenant(tenantId, async (trx) => {
        const u = await sql<any>`
          UPDATE gulax_service_reminders
          SET delivery_state = ${outcome.delivery_state},
              provider_attempt_id = ${outcome.provider_attempt_id},
              allowance_status = ${outcome.allowance_status},
              hudumika_notification_id = ${outcome.hudumika_notification_id}::uuid,
              last_error = ${outcome.last_error},
              updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${finalReminder.id}::uuid
          RETURNING *
        `.execute(trx);
        return u.rows[0];
      });
      if (updated) finalReminder = updated;
    }

    return reply.status(201).send({ reminder: finalReminder, deduplicated: false });
  });

  // Retry a failed / queued / no-provider reminder without duplicating the reminder record.
  server.post('/:id/retry', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const kind = actorKind(request.gulaxUser);
    if (kind !== 'staff' && kind !== 'provider') {
      return reply.status(403).send({ error: 'Only authorized staff or assigned providers can retry reminders' });
    }
    const authHeader = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const isLiveBridge = Boolean(process.env.HUDUMIKA_API_URL && authHeader && !authHeader.startsWith('Bearer test:'));

    const prep = await withTenant(tenantId, async (trx) => {
      const rRes = await sql<any>`
        SELECT r.*, a.name AS asset_name, c.name AS customer_name, c.phone AS customer_phone
        FROM gulax_service_reminders r
        JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
        JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${tenantId}::uuid AND r.id = ${id}::uuid
        FOR UPDATE OF r
      `.execute(trx);
      const cur = rRes.rows[0];
      if (!cur) return { errorStatus: 404 as const, errorMsg: 'Reminder not found' };

      if (kind === 'provider' && cur.sent_by_user_id !== actorId) {
        return { errorStatus: 403 as const, errorMsg: 'You cannot retry another provider reminder' };
      }
      if (!['failed', 'not_sent_no_provider', 'not_sent_allowance_used', 'queued'].includes(cur.delivery_state)) {
        return { errorStatus: 409 as const, errorMsg: `Reminder in state "${cur.delivery_state}" cannot be retried` };
      }

      const prefRes = await sql<any>`
        SELECT * FROM gulax_customer_comm_prefs
        WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${cur.customer_id}::uuid
      `.execute(trx);
      if (isChannelOptedOut(prefRes.rows[0], cur.channel)) {
        const sup = await sql<any>`
          UPDATE gulax_service_reminders
          SET delivery_state = 'suppressed', last_error = 'Customer opted out before retry', updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
          RETURNING *
        `.execute(trx);
        return { suppressed: true as const, reminder: sup.rows[0] };
      }

      const nextState: ReminderDeliveryState = isLiveBridge ? 'queued' : 'captured_local';
      const queued = await sql<any>`
        UPDATE gulax_service_reminders
        SET delivery_state = ${nextState},
            retry_count = COALESCE(retry_count, 0) + 1,
            last_error = NULL,
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);

      const custProf = await sql<{ user_id: string }>`
        SELECT user_id FROM gulax_profiles
        WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${cur.customer_id}::uuid
          AND profile_type = 'customer' AND status = 'active'
        LIMIT 1
      `.execute(trx);

      return {
        suppressed: false as const,
        reminder: queued.rows[0],
        dispatchMeta: {
          recipientUserId: custProf.rows[0]?.user_id ?? null,
          recipientPhone: cur.customer_phone ?? null,
          recipientName: cur.customer_name ?? null,
          subject: `Reminder Retry: ${cur.asset_name}`,
          message: cur.trigger_reason || 'Service reminder',
          link: `/dashboard/customer-portal?asset=${cur.asset_id}`,
        },
      };
    });

    if ('errorStatus' in prep && typeof prep.errorStatus === 'number') {
      return reply.status(prep.errorStatus).send({ error: prep.errorMsg });
    }
    if (prep.suppressed) {
      return { reminder: prep.reminder, suppressed: true };
    }

    let finalRem = prep.reminder;
    if (isLiveBridge && prep.dispatchMeta) {
      const outcome = await dispatchReminderViaHudumika({
        authHeader,
        channel: finalRem.channel,
        recipientUserId: prep.dispatchMeta.recipientUserId,
        recipientPhone: prep.dispatchMeta.recipientPhone,
        recipientName: prep.dispatchMeta.recipientName,
        subject: prep.dispatchMeta.subject,
        message: prep.dispatchMeta.message,
        link: prep.dispatchMeta.link,
        reminderId: finalRem.id,
      });
      const updated = await withTenant(tenantId, async (trx) => {
        const u = await sql<any>`
          UPDATE gulax_service_reminders
          SET delivery_state = ${outcome.delivery_state},
              provider_attempt_id = COALESCE(${outcome.provider_attempt_id}, provider_attempt_id),
              allowance_status = ${outcome.allowance_status},
              hudumika_notification_id = COALESCE(${outcome.hudumika_notification_id}::uuid, hudumika_notification_id),
              last_error = ${outcome.last_error},
              updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${finalRem.id}::uuid
          RETURNING *
        `.execute(trx);
        return u.rows[0];
      });
      if (updated) finalRem = updated;
    }

    return { reminder: finalRem, retried: true };
  });

  // Idempotent delivery-receipt callback from provider webhooks or Hudumika bridge.
  server.post('/callback', async (request, reply) => {
    if (actorKind(request.gulaxUser) !== 'staff') {
      return reply.status(403).send({ error: 'Only staff or bridge callers can record delivery callbacks' });
    }
    const body = z.object({
      reminder_id: uuid.optional(),
      provider_attempt_id: z.string().trim().min(1).max(160).optional(),
      status: z.enum(['accepted', 'delivered', 'failed']),
      callback_dedupe_key: z.string().trim().min(3).max(200),
      error: z.string().max(400).optional().nullable(),
    }).parse(request.body);

    if (!body.reminder_id && !body.provider_attempt_id) {
      return reply.status(400).send({ error: 'reminder_id or provider_attempt_id is required' });
    }

    const tenantId = request.gulaxUser.tenant_id;
    const out = await withTenant(tenantId, async (trx) => {
      const rRes = await sql<any>`
        SELECT * FROM gulax_service_reminders
        WHERE tenant_id = ${tenantId}::uuid
          AND (
            (${body.reminder_id ?? null}::uuid IS NOT NULL AND id = ${body.reminder_id ?? null}::uuid)
            OR (${body.provider_attempt_id ?? null}::text IS NOT NULL AND provider_attempt_id = ${body.provider_attempt_id ?? null})
          )
        FOR UPDATE
        LIMIT 1
      `.execute(trx);
      const cur = rRes.rows[0];
      if (!cur) return { errorStatus: 404 as const, errorMsg: 'Reminder not found' };

      if (cur.callback_dedupe_key === body.callback_dedupe_key) {
        return { reminder: cur, deduplicated: true };
      }
      if (cur.delivery_state === 'suppressed' || cur.delivery_state === 'cancelled') {
        return { reminder: cur, ignored: true };
      }
      if (cur.delivery_state === 'delivered' && body.status !== 'delivered') {
        return { reminder: cur, ignored: true };
      }

      const upd = await sql<any>`
        UPDATE gulax_service_reminders
        SET delivery_state = ${body.status},
            callback_dedupe_key = ${body.callback_dedupe_key},
            last_callback_at = now(),
            last_error = ${body.status === 'failed' ? (body.error ?? 'Provider delivery failure callback') : null},
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${cur.id}::uuid
        RETURNING *
      `.execute(trx);
      return { reminder: upd.rows[0], deduplicated: false };
    });

    if ('errorStatus' in out && typeof out.errorStatus === 'number') {
      return reply.status(out.errorStatus).send({ error: out.errorMsg });
    }
    return out;
  });
}
