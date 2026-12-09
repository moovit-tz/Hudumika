/**
 * Tenant-facing side of the §8 data products.
 *
 *   /v1/data-sharing    a workspace's own consent to commercial use of its
 *                       activity in aggregate products (admins decide; the
 *                       platform cannot opt a workspace in)
 *   /v1/data-products   the buyer catalogue and entitled delivery: dashboard
 *                       JSON, versioned CSV/JSON download, and the same API
 *                       for programmatic use with an API key
 *
 * Buyers only ever read published, suppressed aggregates. Product versions
 * live in platform-only tables, so delivery reads them through dbPlatform
 * after checking this tenant's entitlement row for that exact version; every
 * delivery is metered in data_usage.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { toCsv } from './staff-data.routes.js';

export const DATA_SHARING_CONSENT_VERSION = 'data-sharing-2026-12';
export const DATA_SHARING_TEXT = 'Hudumika may include this workspace’s activity — orders, jobs, hire contracts and, only where you also sign a separate agreement, insurance or finance portfolios — in aggregate data products sold to third parties. Figures are combined with other workspaces, cells covering fewer workspaces than the published threshold are suppressed, and no names, contacts, registrations, documents or individual records are ever included. You can withdraw at any time: future refreshes then leave your data out; versions already delivered stay with their buyers until their retention ends.';

const T = (r: FastifyRequest) => (r as any).user.tenant_id as string;
const U = (r: FastifyRequest) => (r as any).user.sub as string;
const isAdmin = (r: FastifyRequest) => ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'].includes((r as any).user.role);
const userId = (r: FastifyRequest) => { const s = U(r); return s?.startsWith('apikey:') ? null : s; };

function fail(reply: any, e: unknown) {
  if (e instanceof z.ZodError) return reply.status(400).send({ error: e.issues.map(i => i.message).join('; ') });
  if ((e as any)?.status) return reply.status((e as any).status).send({ error: (e as any).message });
  throw e;
}
const err = (status: number, message: string) => Object.assign(new Error(message), { status });

export async function dataSharingRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', async (req, reply) => {
    try {
      const row = await withTenant(T(req), trx => sql<any>`select commercial, consent_version, decided_at from data_participation where tenant_id = ${T(req)}`.execute(trx).then(r => r.rows[0]));
      return { participation: row ?? { commercial: 'opted_out', consent_version: null, decided_at: null }, consent_version: DATA_SHARING_CONSENT_VERSION, text: DATA_SHARING_TEXT };
    } catch (e) { return fail(reply, e); }
  });

  fastify.put('/', async (req, reply) => {
    try {
      if (!isAdmin(req)) throw err(403, 'Only a workspace administrator can change data sharing');
      const b = z.object({ commercial: z.enum(['opted_in', 'opted_out']), consent_version: z.literal(DATA_SHARING_CONSENT_VERSION) }).parse(req.body);
      const uid = userId(req);
      if (!uid) throw err(403, 'Consent is given by a person, not an API key');
      const row = await withTenant(T(req), trx => sql<any>`insert into data_participation (tenant_id, commercial, consent_version, decided_by)
        values (${T(req)}, ${b.commercial}, ${b.consent_version}, ${uid})
        on conflict (tenant_id) do update set commercial = excluded.commercial, consent_version = excluded.consent_version, decided_by = excluded.decided_by, decided_at = now(), updated_at = now()
        returning commercial, consent_version, decided_at`.execute(trx).then(r => r.rows[0]));
      return { participation: row };
    } catch (e) { return fail(reply, e); }
  });
}

/** This tenant's usable entitlement for one product version, or a reason why not. */
async function entitlementFor(tenantId: string, productId: string, versionId: string, channel: string) {
  const rows = (await sql<any>`select e.*, i.status as invoice_status from data_entitlements e left join subscription_invoices i on i.id = e.invoice_id
    where e.buyer_tenant_id = ${tenantId} and e.product_id = ${productId} and e.version_id = ${versionId} order by e.expires_at desc`.execute(dbPlatform)).rows;
  const now = new Date();
  let reason = 'Your workspace is not entitled to this version.';
  for (const e of rows) {
    if (e.status === 'revoked') { reason = 'This entitlement was revoked.'; continue; }
    if (e.status === 'pending_payment') {
      if (e.invoice_status !== 'paid') { reason = 'This entitlement activates when its invoice is paid (Workspace ▸ Billing).'; continue; }
      await sql`update data_entitlements set status = 'active' where id = ${e.id} and status = 'pending_payment'`.execute(dbPlatform);
    }
    if (new Date(e.starts_at) > now) { reason = 'This entitlement has not started yet.'; continue; }
    if (new Date(e.expires_at) <= now) { reason = 'This entitlement has expired.'; continue; }
    if (!e.delivery.includes(channel)) { reason = `This entitlement does not include ${channel} delivery.`; continue; }
    return { ok: true as const, entitlement: e };
  }
  return { ok: false as const, reason };
}

export async function dataProductBuyerRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', async (req, reply) => {
    try {
      const products = (await sql<any>`select p.id, p.product_key, p.name, p.restricted, p.audience, p.question, p.methodology, p.limitations, p.permitted_use, p.refresh_cadence,
          p.delivery_formats, p.price_usd, p.pricing_note, p.status, v.version, v.published_at, v.coverage, v.sample, v.result->'columns' as columns
        from data_products p join lateral (select * from data_product_versions x where x.product_id = p.id and x.status = 'published' order by version desc limit 1) v on true
        where p.status not in ('withdrawn', 'revoked') order by p.name`.execute(dbPlatform)).rows;
      const mine = (await sql<any>`select e.id, e.product_id, e.detail, e.delivery, e.status, e.starts_at, e.expires_at, e.price_usd, v.version, i.status as invoice_status, i.invoice_number
        from data_entitlements e join data_product_versions v on v.id = e.version_id left join subscription_invoices i on i.id = e.invoice_id
        where e.buyer_tenant_id = ${T(req)} order by e.created_at desc`.execute(dbPlatform)).rows;
      return { products, entitlements: mine };
    } catch (e) { return fail(reply, e); }
  });

  fastify.get<{ Params: { key: string } }>('/:key', async (req, reply) => {
    try {
      const p = (await sql<any>`select id, product_key, name, restricted, audience, question, methodology, limitations, permitted_use, refresh_cadence, delivery_formats, price_usd, pricing_note, status
        from data_products where product_key = ${req.params.key} and status <> 'revoked'`.execute(dbPlatform)).rows[0];
      if (!p) throw err(404, 'Product not found');
      const versions = (await sql<any>`select id, version, status, published_at, coverage, methodology, sample, result->'columns' as columns from data_product_versions
        where product_id = ${p.id} and status in ('published', 'superseded', 'withdrawn') order by version desc`.execute(dbPlatform)).rows;
      const mine = (await sql<any>`select e.id, e.version_id, e.detail, e.delivery, e.status, e.starts_at, e.expires_at, v.version, i.status as invoice_status, i.invoice_number
        from data_entitlements e join data_product_versions v on v.id = e.version_id left join subscription_invoices i on i.id = e.invoice_id
        where e.buyer_tenant_id = ${T(req)} and e.product_id = ${p.id} order by e.created_at desc`.execute(dbPlatform)).rows;
      if (p.status === 'withdrawn' && !mine.length) throw err(404, 'Product not found');
      return { product: p, versions: versions.map(v => ({ ...v, methodology: { notes: v.methodology?.notes, thresholds: v.methodology?.thresholds, description: v.methodology?.description } })), entitlements: mine };
    } catch (e) { return fail(reply, e); }
  });

  /** Entitled data: ?version=N (required — buyers read exactly what they bought), ?channel, ?format. */
  fastify.get<{ Params: { key: string } }>('/:key/data', async (req, reply) => {
    try {
      const q = z.object({ version: z.coerce.number().int().positive(), channel: z.enum(['dashboard', 'download', 'api']).default('api'), format: z.enum(['json', 'csv']).default('json') }).parse(req.query);
      const channel = q.format === 'csv' ? 'download' : q.channel;
      const p = (await sql<any>`select id, name from data_products where product_key = ${req.params.key}`.execute(dbPlatform)).rows[0];
      if (!p) throw err(404, 'Product not found');
      const v = (await sql<any>`select * from data_product_versions where product_id = ${p.id} and version = ${q.version}`.execute(dbPlatform)).rows[0];
      if (!v) throw err(404, 'No such version');
      if (v.status === 'revoked' || !v.result) throw err(410, 'This version has been revoked or is past its retention period');
      const ent = await entitlementFor(T(req), p.id, v.id, channel);
      if (!ent.ok) throw err(403, ent.reason);
      let rows: any[] = v.result.rows ?? [];
      if (ent.entitlement.detail === 'summary') {
        const latest = rows.reduce((m: string, r: any) => r.period > m ? r.period : m, '');
        rows = rows.filter(r => r.period === latest);
      }
      await sql`insert into data_usage (entitlement_id, buyer_tenant_id, product_id, version_id, user_id, channel, rows) values (${ent.entitlement.id}, ${T(req)}, ${p.id}, ${v.id}, ${userId(req)}, ${channel}, ${rows.length})`.execute(dbPlatform);
      const payload = { product: req.params.key, name: p.name, version: v.version, published_at: v.published_at, detail: ent.entitlement.detail, expires_at: ent.entitlement.expires_at,
        columns: v.result.columns, methodology: v.result.methodology, coverage: v.coverage, rows };
      if (q.format === 'csv') {
        reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${req.params.key}-v${v.version}.csv"`);
        return toCsv({ ...payload, dimensions: v.result.dimensions });
      }
      return payload;
    } catch (e) { return fail(reply, e); }
  });

  fastify.get('/usage', async (req, reply) => {
    try {
      return { usage: await withTenant(T(req), trx => sql<any>`select u.product_id, u.channel, count(*)::int as n, sum(u.rows)::int as rows, max(u.created_at) as last
        from data_usage u where u.buyer_tenant_id = ${T(req)} group by 1, 2`.execute(trx).then(r => r.rows)) };
    } catch (e) { return fail(reply, e); }
  });
}
