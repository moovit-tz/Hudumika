import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { requireEntitlement, tenantHasEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { CAPABILITY_KEYS, saveCapabilities, workspaceCapabilities, type Capability } from '../services/gulax-capability.service.js';
import { OfferError, activateOffer, cancelOffer, creditEvent, inBillingSandbox, offerStatement, previewOffer } from '../services/gulax-offers.service.js';

/**
 * Gulax Multi-Business Ecosystem Routes (`/v1/gulax/ecosystem`):
 *  - Business capabilities matrix (separate from industries & subscriptions)
 *    (marketplace listings, orders, quotes and Tuma delivery are in gulax-marketplace.routes.ts)
 *  - Bundles in the billing sandbox (services/gulax-offers.service.ts) & Integration Centre state
 */

const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const r2 = (n: number) => Math.round(n * 100) / 100;
const managers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE');

function send(reply: FastifyReply, e: unknown) {
  if (e instanceof OfferError) return reply.status(e.statusCode).send({ error: e.message, ...e.detail });
  const err = e as { name?: string; issues?: { message: string }[]; code?: string; statusCode?: number; message?: string };
  if (err?.name === 'ZodError') return reply.status(400).send({ error: err.issues?.[0]?.message ?? 'Invalid request' });
  if (err?.code === '23505') return reply.status(409).send({ error: 'Duplicate record or conflict' });
  if (typeof err?.statusCode === 'number' && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
  throw e;
}

const CORE_INTEGRATIONS = [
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

export async function gulaxEcosystemRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  // ── 1. Workspace Business Capabilities ─────────────────────────────────────
  server.get('/capabilities', async (request, reply) => {
    try {
      return await withTenant(T(request), async trx => ({ capabilities: await workspaceCapabilities(trx, T(request)), role: String(request.user.role).toUpperCase() }));
    } catch (e) { return send(reply, e); }
  });

  server.put('/capabilities', { preHandler: managers }, async (request, reply) => {
    try {
      const b = z.object(Object.fromEntries(CAPABILITY_KEYS.map(k => [k, z.boolean().optional()])) as Record<Capability, z.ZodOptional<z.ZodBoolean>>).parse(request.body);
      return { capabilities: await withTenant(T(request), trx => saveCapabilities(trx, T(request), b)) };
    } catch (e) { return send(reply, e); }
  });

  // ── Bundles: sample prices for everyone, activation in the billing sandbox only ──
  const size = { extra_seats: z.coerce.number().int().min(0).max(500).default(0), extra_branches: z.coerce.number().int().min(0).max(100).default(0) };
  const codeOf = (r: FastifyRequest) => z.object({ code: z.string().min(2).max(60) }).parse(r.params).code;

  server.get('/offers', async (request, reply) => {
    try {
      const q = z.object({ ...size, extra_messages: z.coerce.number().int().min(0).max(100000).default(0) }).parse(request.query);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const offers = (await sql<any>`select * from gulax_commercial_offers where status <> 'retired' order by is_addon asc, base_price_monthly asc`.execute(trx)).rows;
        const subs = new Map((await sql<any>`select * from gulax_tenant_offer_subscriptions where tenant_id = ${tenantId}::uuid`.execute(trx)).rows.map(s => [s.offer_code as string, s]));
        const sandbox = await inBillingSandbox(trx, tenantId);
        return {
          offers: offers.map(o => {
            const base = Number(o.base_price_monthly), seat = q.extra_seats * Number(o.extra_seat_price), branch = q.extra_branches * Number(o.extra_branch_price), messages = q.extra_messages * Number(o.overage_message_rate);
            const s = subs.get(o.code) ?? null;
            // One that has run out, or was never billed, is history rather than a live subscription.
            const live = s && s.price_snapshot && ['trial', 'active', 'grace'].includes(s.status) && (!s.ends_at || new Date(s.ends_at) > new Date());
            return { ...o, subscription: s ? { ...s, status: live ? s.status : 'cancelled' } : null, projected_monthly_total: r2(base + seat + branch + messages),
              pricing_breakdown: { base, seat_cost: seat, branch_cost: branch, overage_message_cost: messages } };
          }),
          can_purchase: sandbox && ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'].includes(String(request.user.role).toUpperCase()),
          sandbox, sandbox_notice: sandbox ? 'Billing sandbox: sample prices, no real payment is taken.' : 'Sample prices. Bundles are not on sale yet.',
        };
      });
    } catch (e) { return send(reply, e); }
  });

  /** What it costs today and each period, which apps are new, and which the workspace already has another way. */
  server.get('/offers/:code/preview', async (request, reply) => {
    try {
      const q = z.object(size).parse(request.query);
      const tenantId = T(request);
      const { p, sandbox } = await withTenant(tenantId, async trx => ({ p: await previewOffer(trx, tenantId, codeOf(request), q), sandbox: await inBillingSandbox(trx, tenantId) }));
      const held: string[] = [];
      for (const app of p.snap.apps) if (await tenantHasEntitlement(tenantId, app)) held.push(app);
      return { code: p.offer.code, name: p.snap.name, currency: p.snap.currency, billing_cycle: p.cycle, can_activate: sandbox, charge_today: p.charge_today, today: p.today,
        next_invoice: p.recurring_total, recurring: p.recurring, included_messages: p.snap.included_messages, message_rate: p.snap.message_rate,
        apps_already_held: held, apps_added: p.snap.apps.filter(a => !held.includes(a)), tax_note: 'Before tax.' };
    } catch (e) { return send(reply, e); }
  });

  server.post('/offers/:code/activate', { preHandler: managers }, async (request, reply) => {
    try {
      const b = z.object({ ...size, confirm_charge: z.number().min(0) }).parse(request.body ?? {});
      return await withTenant(T(request), trx => activateOffer(trx, T(request), request.user.sub, codeOf(request), b));
    } catch (e) { return send(reply, e); }
  });

  server.post('/offers/:code/cancel', { preHandler: managers }, async (request, reply) => {
    try {
      return await withTenant(T(request), trx => cancelOffer(trx, T(request), codeOf(request)));
    } catch (e) { return send(reply, e); }
  });

  /** The month's bundle charges. Written by the system; a workspace can read them, not post or credit them. */
  server.get('/billable-events/summary', { preHandler: managers }, async (request, reply) => {
    try {
      const q = z.object({ billing_period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(request.query);
      return await withTenant(T(request), trx => offerStatement(trx, T(request), q.billing_period));
    } catch (e) { return send(reply, e); }
  });

  // Integration Centre status & safe connect/disconnect
  server.get('/integrations', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const [connsRes, subsRes] = await Promise.all([
          sql<any>`select * from gulax_integration_connections where tenant_id = ${tenantId}::uuid`.execute(trx),
          sql<any>`
            select o.included_apps from gulax_tenant_offer_subscriptions s
            join gulax_commercial_offers o on o.code = s.offer_code
            where s.tenant_id = ${tenantId}::uuid and s.status in ('trial', 'active', 'grace') and s.price_snapshot is not null and (s.ends_at is null or s.ends_at > now())
          `.execute(trx),
        ]);
        const connByKey = new Map<string, any>(connsRes.rows.map((c: any) => [c.app_key, c]));
        const includedApps = new Set<string>();
        for (const s of subsRes.rows) {
          if (Array.isArray(s.included_apps)) s.included_apps.forEach((k: string) => includedApps.add(k));
        }
        const integrations = CORE_INTEGRATIONS.map(item => {
          const c = connByKey.get(item.app_key);
          const status = c?.status ?? (includedApps.has(item.app_key) ? 'included' : 'available');
          return {
            ...item,
            status,
            branch_id: c?.branch_id ?? null,
            last_sync_at: c?.last_sync_at ?? null,
            pending_count: c?.pending_count ?? 0,
            last_error: c?.last_error ?? null,
          };
        });
        return { integrations };
      });
    } catch (e) { return send(reply, e); }
  });

  server.patch('/integrations/:appKey', { preHandler: managers }, async (request, reply) => {
    try {
      const { appKey } = z.object({ appKey: z.string().min(2).max(40) }).parse(request.params);
      const b = z.object({
        status: z.enum(['available', 'configuring', 'connected', 'paused', 'disconnected']),
        branch_id: uuid.nullable().optional(),
      }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const row = (await sql<any>`
          insert into gulax_integration_connections (tenant_id, app_key, status, branch_id, last_sync_at, updated_by, updated_at)
          values (${tenantId}::uuid, ${appKey}, ${b.status}, ${b.branch_id ?? null}::uuid, case when ${b.status} = 'connected' then now() else null end, ${request.user.sub}::uuid, now())
          on conflict (tenant_id, app_key) do update set
            status = excluded.status,
            branch_id = coalesce(excluded.branch_id, gulax_integration_connections.branch_id),
            last_sync_at = case when excluded.status = 'connected' then now() else gulax_integration_connections.last_sync_at end,
            updated_by = excluded.updated_by,
            updated_at = now()
          returning *
        `.execute(trx)).rows[0];
        return { integration: row };
      });
    } catch (e) { return send(reply, e); }
  });
}

/** Platform staff only: which workspaces may try bundles, bundle drafts and credits. Every change is audited. */
export async function gulaxOffersAdminRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', async (request, reply) => {
    if (request.user.role !== 'SUPER_ADMIN') return reply.status(403).send({ error: 'Platform staff only' });
  });
  const audit = (request: FastifyRequest, action: string, target: string, tenantId: string | null, detail: Record<string, unknown>) =>
    dbPlatform.insertInto('staff_audit_log').values({ actor_user_id: request.user.sub, action: `gulax.offers.${action}`, target_type: 'gulax_offer', target_id: target, tenant_id: tenantId,
      app_id: 'gulax', purpose: 'bundle administration', outcome: 'ok', detail: JSON.stringify(detail), ip_address: request.ip ?? null, request_id: String(request.id ?? '') || null }).execute();

  server.get('/sandbox', async () => ({ workspaces: (await sql<any>`select w.*, t.name, t.slug from gulax_offer_sandbox_workspaces w join tenants t on t.id = w.tenant_id order by w.enabled_at desc`.execute(dbPlatform)).rows }));

  server.put('/sandbox/:tenantId', async (request, reply) => {
    try {
      const { tenantId } = z.object({ tenantId: uuid }).parse(request.params);
      const b = z.object({ enabled: z.boolean(), reason: z.string().trim().min(5).max(300) }).parse(request.body);
      if (b.enabled) {
        // A paying customer is never a test workspace.
        const paying = (await sql`select 1 from subscription_invoices where tenant_id = ${tenantId}::uuid and status = 'paid' and amount > 0 limit 1`.execute(dbPlatform)).rows[0];
        if (paying) throw new OfferError(409, 'This workspace has paid invoices. Use a disposable test workspace.');
        await sql`insert into gulax_offer_sandbox_workspaces (tenant_id, reason, enabled_by) values (${tenantId}::uuid, ${b.reason}, ${request.user.sub}::uuid) on conflict (tenant_id) do update set reason = excluded.reason`.execute(dbPlatform);
      } else await sql`delete from gulax_offer_sandbox_workspaces where tenant_id = ${tenantId}::uuid`.execute(dbPlatform);
      await audit(request, b.enabled ? 'sandbox_on' : 'sandbox_off', tenantId, tenantId, { reason: b.reason });
      return { tenant_id: tenantId, enabled: b.enabled };
    } catch (e) { return send(reply, e); }
  });

  /** Editing a bundle starts a new version. Workspaces that already have it keep what they agreed to. */
  server.patch('/offers/:code', async (request, reply) => {
    try {
      const { code } = z.object({ code: z.string().min(2).max(60) }).parse(request.params);
      const price = z.number().min(0).max(1e9).optional();
      const b = z.object({ name: z.string().trim().min(2).max(100).optional(), status: z.enum(['sandbox_draft', 'retired']).optional(), base_price_monthly: price, base_price_annual: price, extra_seat_price: price,
        extra_branch_price: price, overage_message_rate: price, included_messages: z.number().int().min(0).max(1e6).optional(), included_apps: z.array(z.string().min(2).max(60)).min(1).max(60).optional() })
        .strict().refine(x => Object.keys(x).length > 0, 'Nothing to change').parse(request.body);
      const values: Record<string, unknown> = { ...b, ...(b.included_apps ? { included_apps: JSON.stringify(b.included_apps) } : {}), version: sql`version + 1`, updated_at: new Date() };
      const row = await dbPlatform.updateTable('gulax_commercial_offers' as any).set(values as any).where('code' as any, '=', code).returningAll().executeTakeFirst();
      if (!row) throw new OfferError(404, 'That bundle is not available');
      await audit(request, 'offer_changed', code, null, b);
      return { offer: row };
    } catch (e) { return send(reply, e); }
  });

  server.post('/billable-events/:tenantId/:id/credit', async (request, reply) => {
    try {
      const { tenantId, id } = z.object({ tenantId: uuid, id: uuid }).parse(request.params);
      const b = z.object({ quantity: z.number().positive(), reason: z.string().trim().min(3).max(300) }).parse(request.body);
      const event = await withTenant(tenantId, trx => creditEvent(trx, tenantId, id, b.quantity, b.reason, request.user.sub));
      await audit(request, 'credit', id, tenantId, b);
      return { event };
    } catch (e) { return send(reply, e); }
  });
}
