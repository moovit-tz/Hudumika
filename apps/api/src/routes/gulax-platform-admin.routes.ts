import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { dbPlatform } from '../db/client.js';
import { BUSINESS_TYPES, BusinessTypeError, businessProfile, declareBusiness } from '../services/gulax-business.service.js';

/**
 * Gulax for platform staff, /v1/gulax/platform-admin: totals across every workspace, who runs what kind
 * of business, and changing that kind. SUPER_ADMIN only. Reads return counts and sums, never a
 * customer, a sale line or a document; looking inside a workspace stays with the audited
 * impersonation in Hudumika's console. Every change is written to staff_audit_log.
 */
const uuid = z.string().uuid();

export async function gulaxPlatformAdminRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', async (request, reply) => {
    if (request.user.role !== 'SUPER_ADMIN') return reply.status(403).send({ error: 'Platform staff only' });
  });
  server.setErrorHandler((e: any, _request, reply) => {
    if (e?.name === 'ZodError') return reply.status(400).send({ error: e.issues?.[0]?.message ?? 'Invalid request' });
    if (e instanceof BusinessTypeError || (typeof e?.statusCode === 'number' && e.statusCode < 500)) return reply.status(e.statusCode).send({ error: e.message });
    server.log.error(e);
    return reply.status(500).send({ error: 'Something went wrong. Nothing was saved.' });
  });

  /** Money is in TZS only: adding currencies together would be wrong. */
  server.get('/metrics', async request => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(request.query);
    const since = sql`now() - make_interval(days => ${days}::int)`;
    const m = (await sql<any>`select
      (select coalesce(sum(p.amount), 0)::float8 from invoice_payments p join gulax_store_orders o on o.invoice_id = p.invoice_id and o.tenant_id = p.tenant_id join sales_invoices i on i.id = p.invoice_id
        where i.currency = 'TZS' and p.created_at >= ${since}) as product_received,
      (select count(*)::int from gulax_store_orders where status <> 'cancelled' and created_at >= ${since}) as product_orders,
      (select count(*)::int from gulax_marketplace_orders where cancelled_at is null and created_at >= ${since}) as marketplace_orders,
      (select coalesce(sum(total_amount), 0)::float8 from gulax_marketplace_orders where cancelled_at is null and currency = 'TZS' and created_at >= ${since}) as marketplace_value,
      (select coalesce(sum(p.amount), 0)::float8 from invoice_payments p join finance_industry_work w on w.invoice_id = p.invoice_id and w.tenant_id = p.tenant_id join sales_invoices i on i.id = p.invoice_id
        where w.industry = 'automotive' and i.currency = 'TZS' and p.created_at >= ${since}) as service_received,
      (select count(*)::int from finance_job_cards where created_at >= ${since}) as job_cards,
      (select count(*)::int from gulax_finance_applications where status <> 'draft' and created_at >= ${since}) as loan_applications,
      (select coalesce(sum(o.amount_financed), 0)::float8 from gulax_finance_agreements g join gulax_finance_offers o on o.id = g.offer_id
        where g.stage not in ('cancelled', 'disbursement_failed') and o.currency = 'TZS' and g.created_at >= ${since}) as loans_agreed,
      (select count(*)::int from gulax_ins_requests where status <> 'draft' and created_at >= ${since}) as cover_requests,
      (select coalesce(sum(amount), 0)::float8 from gulax_ins_money where kind = 'premium_received' and currency = 'TZS' and created_at >= ${since}) as premium_received,
      (select count(*)::int from platform_activity_log a where a.action = 'Logged in as company admin' and a.created_at >= ${since}
        and exists (select 1 from gulax_business_profiles b where b.tenant_id = a.tenant_id)) as impersonations`.execute(dbPlatform)).rows[0];
    const types = (await sql<{ type: string; n: number }>`select business_type as type, count(*)::int as n from gulax_business_profiles group by 1`.execute(dbPlatform)).rows;
    const waiting = (await sql<any>`select 'finance' as market, id, display_name, licence_ref, kind, created_at from gulax_finance_providers where verification_status = 'pending'
      union all select 'insurance', id, display_name, licence_ref, kind, created_at from gulax_ins_providers where verification_status = 'pending' order by created_at limit 100`.execute(dbPlatform)).rows;
    return { days, metrics: m, types: Object.fromEntries(types.map(t => [t.type, t.n])), waiting };
  });

  server.get('/workspaces', async request => {
    const q = z.object({ q: z.string().trim().max(80).optional(), type: z.enum([...BUSINESS_TYPES, 'none'] as [string, ...string[]]).optional(),
      page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(50).default(10) }).parse(request.query);
    const rows = (await sql<any>`select t.id, t.name, t.slug, b.business_type as type, b.declared_at,
        (select count(*)::int from gulax_store_orders o where o.tenant_id = t.id and o.status <> 'cancelled' and o.created_at >= now() - interval '30 days') as orders_30,
        (select count(*)::int from finance_job_cards j where j.tenant_id = t.id and j.created_at >= now() - interval '30 days') as jobs_30,
        count(*) over()::int as total
      from tenants t left join gulax_business_profiles b on b.tenant_id = t.id
      where (b.tenant_id is not null or exists (select 1 from tenant_settings s where s.tenant_id = t.id and s.settings->'enabled-apps'->>'gulax' = 'true'))
        ${q.q ? sql`and (t.name ilike ${'%' + q.q + '%'} or t.slug ilike ${'%' + q.q + '%'})` : sql``}
        ${q.type === 'none' ? sql`and b.tenant_id is null` : q.type ? sql`and b.business_type = ${q.type}` : sql``}
      order by (b.tenant_id is null), t.name, t.id limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(dbPlatform)).rows;
    return { workspaces: rows.map(({ total: _t, ...r }: any) => r), total: rows[0]?.total ?? 0, page: q.page, page_size: q.page_size };
  });

  /** A workspace chooses its kind of business once; only platform staff may change it afterwards. */
  server.put('/workspaces/:id/business', async (request: FastifyRequest) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ business_type: z.enum(BUSINESS_TYPES), reason: z.string().trim().min(5, 'Say why, in a few words').max(500) }).parse(request.body);
    const t = await dbPlatform.selectFrom('tenants').select(['id', 'name']).where('id', '=', id).executeTakeFirst();
    if (!t) throw new BusinessTypeError(404, 'Workspace not found');
    // One platform transaction: staff_audit_log is closed to workspace connections, and the change must never land unrecorded.
    return dbPlatform.transaction().execute(async trx => {
      const before = await businessProfile(trx, id);
      const open = (await sql<{ n: number }>`select ((select count(*) from gulax_finance_agreements where provider_tenant_id = ${id}::uuid and stage not in ('cancelled', 'disbursement_failed', 'closed', 'released'))
        + (select count(*) from gulax_ins_bindings where provider_tenant_id = ${id}::uuid and stage in ('accepted', 'bound', 'issued', 'delivered')))::int as n`.execute(trx)).rows[0].n;
      // Its customers still hold these: the desk that looks after them can't be taken away.
      if (open > 0 && before.type !== b.business_type) throw new BusinessTypeError(409, `This workspace still has ${open} live loan${open === 1 ? '' : 's'} or polic${open === 1 ? 'y' : 'ies'} with customers. Close them first`);
      const business = await declareBusiness(trx, id, b.business_type, request.user.sub, true);
      await trx.insertInto('staff_audit_log').values({ actor_user_id: request.user.sub, action: 'gulax.business_type.changed', target_type: 'tenant', target_id: id, tenant_id: id, app_id: 'gulax',
        purpose: 'business type change', outcome: 'ok', detail: JSON.stringify({ from: before.declared ? before.type : null, to: b.business_type, reason: b.reason }), ip_address: request.ip ?? null, request_id: String(request.id ?? '') || null }).execute();
      return { business };
    });
  });
}
