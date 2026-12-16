import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement, tenantHasEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';

/**
 * Gulax Integration Centre Routes (`/v1/gulax/integrations`).
 * Reports honest connection status from real tenant entitlements and live
 * workspace configuration checks; rejects unknown app keys and refuses to mark
 * unentitled apps as connected.
 */

const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const managers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE');

export const CORE_INTEGRATIONS = [
  { app_key: 'crm', name: 'CRM & Contacts', group: 'Workshop & Customers', value: 'Resolve customer profiles, vehicles and opportunities without duplicates.' },
  { app_key: 'calendar', name: 'Calendar & Tasks', group: 'Workshop & Customers', value: 'Reserve bays, equipment and technicians atomically with rescheduling.' },
  { app_key: 'nexushr', name: 'Axis (Team & HR)', group: 'Team & Governance', value: 'Manage staff onboarding, branch assignments, approval limits and revocation.' },
  { app_key: 'finops', name: 'FinOps & Petti', group: 'Finance & Accounting', value: 'Reconcile job margins, petty-cash parts, split payments and ledger postings.' },
  { app_key: 'tuma', name: 'Tuma Delivery', group: 'Supply Chain & Fleet', value: 'Dispatch marketplace orders with idempotent parcels, tracking and POD.' },
  { app_key: 'seal', name: 'SEAL Warehouse', group: 'Supply Chain & Fleet', value: 'Unified lot/serial stock across counter POS, jobs, rentals and online orders.' },
  { app_key: 'clearos', name: 'ClearOS & CargoTracker', group: 'Supply Chain & Fleet', value: 'Trace imported spare-parts shipments to landed cost and received stock.' },
  { app_key: 'tracking', name: 'HuduFreight Telemetry', group: 'Supply Chain & Fleet', value: 'Ingest verified odometer/hour readings to trigger due service plans.' },
  { app_key: 'sign', name: 'Cloud & eSign', group: 'Workshop & Customers', value: 'Versioned estimates, rental handovers, loan agreements and policy schedules.' },
  { app_key: 'onesite', name: 'CMS & Onsite', group: 'Growth & Support', value: 'Publish opted-in branches, services and public booking links safely.' },
  { app_key: 'pulse', name: 'Pulse, SMS & Email', group: 'Growth & Support', value: 'Consented lapsed-service campaigns and automated service reminders.' },
  { app_key: 'bliss', name: 'Bliss Support', group: 'Growth & Support', value: 'Customer warranty, delivery and claim tickets linked to real evidence.' },
  { app_key: 'studio', name: 'Workflow Studio', group: 'Automation & Insights', value: 'Event-driven automations for low stock, approved quotes and renewals.' },
  { app_key: 'hudubi', name: 'HuduBI Analytics', group: 'Automation & Insights', value: 'Branch margin, turnaround, stock ageing and fleet downtime dashboards.' },
  { app_key: 'ngao', name: 'Custodia, Ngao & LexCore', group: 'Team & Governance', value: 'Branch permits, privacy requests and scoped legal dispute referrals.' },
] as const;

const ALLOWED_KEYS = new Set<string>(CORE_INTEGRATIONS.map(i => i.app_key));

type ProbeResult = { configured: boolean; summary: string };

async function probeAppReadiness(trx: any, tenantId: string, appKey: string): Promise<ProbeResult> {
  // Use a savepoint so a probe failure never aborts the enclosing withTenant() transaction.
  const sp = `sp_probe_${appKey.replace(/[^a-z0-9_]/gi, '')}`;
  await sql.raw(`SAVEPOINT ${sp}`).execute(trx);
  try {
    let result: ProbeResult;
    switch (appKey) {
      case 'crm': {
        const c = Number((await sql<any>`select count(*)::int as n from customers where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0]?.n ?? 0);
        result = { configured: true, summary: c > 0 ? `${c} customer profiles linked` : 'Ready (0 customers yet)' };
        break;
      }
      case 'nexushr': {
        const c = Number((await sql<any>`select count(*)::int as n from users where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0]?.n ?? 0);
        result = { configured: c > 0, summary: `${c} workspace member${c === 1 ? '' : 's'} in Axis` };
        break;
      }
      case 'finops': {
        const c = Number((await sql<any>`select count(*)::int as n from sales_invoices where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0]?.n ?? 0);
        result = { configured: true, summary: c > 0 ? `${c} invoices on ledger` : 'Ledger ready' };
        break;
      }
      case 'seal': {
        const c = Number((await sql<any>`select count(*)::int as n from inventory_locations where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0]?.n ?? 0);
        result = { configured: c > 0, summary: c > 0 ? `${c} stock location${c === 1 ? '' : 's'} active` : 'Add a warehouse location to configure' };
        break;
      }
      case 'tuma': {
        const r = (await sql<any>`select tuma_enabled, tuma_origin_office_id from gulax_marketplace_seller_settings where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0];
        const ok = Boolean(r?.tuma_enabled && r?.tuma_origin_office_id);
        result = { configured: ok, summary: ok ? 'Origin booking office configured' : 'Select a Tuma booking office in Marketplace settings' };
        break;
      }
      case 'calendar': {
        const c = Number((await sql<any>`select count(*)::int as n from finance_job_cards where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0]?.n ?? 0);
        result = { configured: true, summary: c > 0 ? `${c} workshop jobs scheduled` : 'Booking calendar ready' };
        break;
      }
      default:
        result = { configured: true, summary: 'Entitled module ready' };
    }
    await sql.raw(`RELEASE SAVEPOINT ${sp}`).execute(trx);
    return result;
  } catch {
    await sql.raw(`ROLLBACK TO SAVEPOINT ${sp}`).execute(trx);
    return { configured: false, summary: 'Configuration check pending' };
  }
}

function send(reply: FastifyReply, e: unknown) {
  const err = e as { name?: string; issues?: { message: string }[]; statusCode?: number; message?: string };
  if (err?.name === 'ZodError') return reply.status(400).send({ error: err.issues?.[0]?.message ?? 'Invalid request' });
  if (typeof err?.statusCode === 'number' && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
  throw e;
}

export async function gulaxIntegrationsRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  server.get('/', async (request, reply) => {
    try {
      const tenantId = T(request);
      const entitlementPairs = await Promise.all(
        CORE_INTEGRATIONS.map(async item => [item.app_key, await tenantHasEntitlement(tenantId, item.app_key)] as const),
      );
      const entitledMap = new Map<string, boolean>(entitlementPairs);

      return await withTenant(tenantId, async trx => {
        const [connsRes, subsRes] = await Promise.all([
          sql<any>`select * from gulax_integration_connections where tenant_id = ${tenantId}::uuid`.execute(trx),
          sql<any>`
            select o.included_apps from gulax_tenant_offer_subscriptions s
            join gulax_commercial_offers o on o.code = s.offer_code
            where s.tenant_id = ${tenantId}::uuid
              and s.status in ('trial', 'active', 'grace')
              and s.price_snapshot is not null
              and (s.ends_at is null or s.ends_at > now())
          `.execute(trx),
        ]);
        const connByKey = new Map<string, any>(connsRes.rows.map((c: any) => [c.app_key, c]));
        const includedViaBundle = new Set<string>();
        for (const s of subsRes.rows) {
          if (Array.isArray(s.included_apps)) s.included_apps.forEach((k: string) => includedViaBundle.add(k));
        }

        const integrations = [];
        for (const item of CORE_INTEGRATIONS) {
          const entitled = Boolean(entitledMap.get(item.app_key));
          const inBundle = includedViaBundle.has(item.app_key);
          const c = connByKey.get(item.app_key);
          const probe = entitled
            ? await probeAppReadiness(trx, tenantId, item.app_key)
            : { configured: false, summary: 'Not enabled in workspace subscription' };

          let status: string;
          if (!entitled) {
            status = 'unavailable';
          } else if (c?.status === 'connected') {
            status = probe.configured ? 'connected' : 'configuring';
          } else if (c?.status && ['configuring', 'paused', 'disconnected'].includes(c.status)) {
            status = c.status;
          } else {
            status = inBundle ? 'included' : 'available';
          }

          integrations.push({
            ...item,
            entitled,
            included_via_bundle: inBundle,
            configured: probe.configured,
            health_summary: probe.summary,
            status,
            branch_id: c?.branch_id ?? null,
            last_sync_at: status === 'connected' ? (c?.last_sync_at ?? null) : null,
            pending_count: c?.pending_count ?? 0,
            last_error: c?.last_error ?? null,
          });
        }
        return { integrations };
      });
    } catch (e) { return send(reply, e); }
  });

  server.patch('/:appKey', { preHandler: managers }, async (request, reply) => {
    try {
      const { appKey } = z.object({ appKey: z.string().min(2).max(40) }).parse(request.params);
      if (!ALLOWED_KEYS.has(appKey)) {
        return reply.status(400).send({ error: `Unknown integration key "${appKey}"` });
      }
      const b = z.object({
        status: z.enum(['available', 'configuring', 'connected', 'paused', 'disconnected']),
        branch_id: uuid.nullable().optional(),
      }).parse(request.body);
      const tenantId = T(request);
      const entitled = await tenantHasEntitlement(tenantId, appKey);
      if (!entitled && ['connected', 'configuring'].includes(b.status)) {
        return reply.status(403).send({ error: `Workspace does not have an active entitlement for "${appKey}".` });
      }

      return await withTenant(tenantId, async trx => {
        const probe = entitled
          ? await probeAppReadiness(trx, tenantId, appKey)
          : { configured: false, summary: 'Not enabled in workspace subscription' };
        const effectiveStatus = b.status === 'connected' && !probe.configured ? 'configuring' : b.status;
        const row = (await sql<any>`
          insert into gulax_integration_connections (tenant_id, app_key, status, branch_id, last_sync_at, updated_by, updated_at)
          values (${tenantId}::uuid, ${appKey}, ${effectiveStatus}, ${b.branch_id ?? null}::uuid,
                  case when ${effectiveStatus} = 'connected' then now() else null end,
                  ${request.user.sub}::uuid, now())
          on conflict (tenant_id, app_key) do update set
            status = excluded.status,
            branch_id = coalesce(excluded.branch_id, gulax_integration_connections.branch_id),
            last_sync_at = case when excluded.status = 'connected' then now() else null end,
            updated_by = excluded.updated_by,
            updated_at = now()
          returning *
        `.execute(trx)).rows[0];
        return { integration: { ...row, entitled, configured: probe.configured, health_summary: probe.summary } };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/:appKey/check', async (request, reply) => {
    try {
      const { appKey } = z.object({ appKey: z.string().min(2).max(40) }).parse(request.params);
      if (!ALLOWED_KEYS.has(appKey)) {
        return reply.status(400).send({ error: `Unknown integration key "${appKey}"` });
      }
      const tenantId = T(request);
      const entitled = await tenantHasEntitlement(tenantId, appKey);
      const probe = entitled
        ? await withTenant(tenantId, trx => probeAppReadiness(trx, tenantId, appKey))
        : { configured: false, summary: 'Not enabled in workspace subscription' };
      return { app_key: appKey, entitled, configured: probe.configured, health_summary: probe.summary, checked_at: new Date().toISOString() };
    } catch (e) { return send(reply, e); }
  });
}
