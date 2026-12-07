import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { dbPlatform, withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';

/**
 * Gereji supplier portal (migration 960).
 *
 * Staff side, /v1/gereji/supplier-portal: the garage picks one of its suppliers (FinOps
 * `suppliers`), issues a private link, revokes it, and reads the price lists suppliers keep.
 *
 * Supplier side, /v1/gereji-supplier-link/:token: no account and no password. The token is the
 * key; only its SHA-256 hash is stored. A link sees and edits only its own supplier's listings in
 * the issuing garage's workspace. Issuing a new link revokes the previous one. Every change is
 * written to an append-only history with the link that made it.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

const text = (max: number) => z.string().trim().max(max);
const opt = (max: number) => text(max).optional().nullable().transform(v => (v === undefined ? undefined : v ? v : null));
const CONDITIONS = ['new', 'oem', 'aftermarket', 'used', 'refurbished'] as const;

const listingCreate = z.object({
  name: text(200).min(2),
  part_number: opt(80),
  brand: opt(80),
  category: opt(80),
  description: opt(2000),
  condition: z.enum(CONDITIONS).default('new'),
  unit_price: z.number().nonnegative().max(1e12),
  available_qty: z.number().int().nonnegative().max(1e7).optional().nullable(),
  lead_time_days: z.number().int().min(0).max(365).optional().nullable(),
});
const listingPatch = listingCreate.partial().extend({ is_active: z.boolean().optional() })
  .refine(v => Object.keys(v).length > 0, 'Nothing to change');
const LISTING_FIELDS = ['name', 'part_number', 'brand', 'category', 'description', 'condition', 'unit_price', 'available_qty', 'lead_time_days', 'is_active'] as const;

function send(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.status(e.statusCode).send({ error: e.message });
  const pgCode = (e as { code?: string })?.code;
  if (pgCode === '23505') return reply.status(409).send({ error: 'This supplier already lists that part number.' });
  throw e;
}

const listingOut = (l: Record<string, unknown>) => ({
  ...l, unit_price: Number(l.unit_price),
});

/** Field-by-field diff of a listing change, for the history row. */
function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of LISTING_FIELDS) {
    if (!(k in after) || after[k] === undefined) continue;
    const a = k === 'unit_price' ? Number(before[k]) : before[k];
    const b = k === 'unit_price' ? Number(after[k]) : after[k];
    if ((a ?? null) !== (b ?? null)) out[k] = [a ?? null, b ?? null];
  }
  return out;
}

async function createListing(trx: Trx, tenantId: string, supplier: { id: string; currency: string }, body: z.infer<typeof listingCreate>,
  via: { via: 'supplier_link' | 'staff'; linkId?: string | null; userId?: string | null }) {
  const l = await trx.insertInto('gereji_supplier_listings').values({
    tenant_id: tenantId, supplier_id: supplier.id, name: body.name, part_number: body.part_number ?? null, brand: body.brand ?? null,
    category: body.category ?? null, description: body.description ?? null, condition: body.condition, unit_price: body.unit_price,
    currency: supplier.currency, available_qty: body.available_qty ?? null, lead_time_days: body.lead_time_days ?? null,
  }).returningAll().executeTakeFirstOrThrow();
  await trx.insertInto('gereji_supplier_listing_history').values({
    tenant_id: tenantId, listing_id: l.id, action: 'created', changes: JSON.stringify({ unit_price: [null, Number(l.unit_price)] }),
    via: via.via, via_link_id: via.linkId ?? null, actor_user_id: via.userId ?? null,
  }).execute();
  return l;
}

async function updateListing(trx: Trx, tenantId: string, supplierId: string | null, id: string, body: z.infer<typeof listingPatch>,
  via: { via: 'supplier_link' | 'staff'; linkId?: string | null; userId?: string | null }) {
  let q = trx.selectFrom('gereji_supplier_listings').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id);
  if (supplierId) q = q.where('supplier_id', '=', supplierId);
  const before = await q.forUpdate().executeTakeFirst();
  if (!before) throw new HttpError(404, 'Listing not found');
  const changes = diff(before as unknown as Record<string, unknown>, body as Record<string, unknown>);
  if (Object.keys(changes).length === 0) return before;
  const set: Record<string, unknown> = { updated_at: new Date() };
  for (const k of Object.keys(changes)) set[k] = (body as Record<string, unknown>)[k];
  const after = await trx.updateTable('gereji_supplier_listings').set(set).where('tenant_id', '=', tenantId).where('id', '=', id)
    .returningAll().executeTakeFirstOrThrow();
  const action = 'is_active' in changes ? (after.is_active ? 'reactivated' : 'deactivated') : 'updated';
  await trx.insertInto('gereji_supplier_listing_history').values({
    tenant_id: tenantId, listing_id: id, action, changes: JSON.stringify(changes),
    via: via.via, via_link_id: via.linkId ?? null, actor_user_id: via.userId ?? null,
  }).execute();
  return after;
}

// ── Staff side ────────────────────────────────────────────────────────────────

export async function gerejiSupplierPortalRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));

  // Suppliers with their listing counts and current link.
  server.get('/suppliers', async (r) => withTenant(T(r), async (trx) => {
    const rows = await trx.selectFrom('suppliers as s')
      .select(['s.id', 's.name', 's.contact_name', 's.email', 's.phone', 's.currency', 's.status'])
      .select(eb => [
        eb.selectFrom('gereji_supplier_listings as l').whereRef('l.supplier_id', '=', 's.id').where('l.tenant_id', '=', T(r))
          .where('l.is_active', '=', true).select(sql<number>`count(*)::int`.as('n')).as('active_listings'),
        eb.selectFrom('gereji_supplier_listings as l').whereRef('l.supplier_id', '=', 's.id').where('l.tenant_id', '=', T(r))
          .select(sql<Date | null>`max(l.updated_at)`.as('m')).as('listings_updated_at'),
      ])
      .where('s.tenant_id', '=', T(r)).orderBy('s.name').execute();
    const links = await trx.selectFrom('gereji_supplier_portal_links')
      .select(['id', 'supplier_id', 'expires_at', 'last_used_at', 'created_at'])
      .where('tenant_id', '=', T(r)).where('revoked_at', 'is', null).where('expires_at', '>', new Date()).execute();
    const bySupplier = new Map(links.map(l => [l.supplier_id, l]));
    return rows.map(s => ({ ...s, active_link: bySupplier.get(s.id) ?? null }));
  }));

  // Add a supplier to the workspace's supplier list (the FinOps suppliers table).
  server.post('/suppliers', async (r, reply) => {
    const b = z.object({ name: text(200).min(2), contact_name: opt(200), email: z.string().trim().email().max(200).optional().nullable().or(z.literal('')),
      phone: opt(40), currency: z.string().length(3).toUpperCase().optional() }).safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid supplier' });
    const s = await withTenant(T(r), trx => trx.insertInto('suppliers').values({
      tenant_id: T(r), name: b.data.name, contact_name: b.data.contact_name ?? null, email: b.data.email || null,
      phone: b.data.phone ?? null, ...(b.data.currency ? { currency: b.data.currency } : {}), created_by: r.user.sub,
    }).returning(['id', 'name', 'contact_name', 'email', 'phone', 'currency', 'status']).executeTakeFirstOrThrow());
    reply.status(201); return { ...s, active_listings: 0, listings_updated_at: null, active_link: null };
  });

  // Issue a link (revokes the supplier's previous one). The token is returned once and never stored.
  server.post('/suppliers/:id/link', async (r, reply) => {
    if (!isManager(r)) return reply.status(403).send({ error: 'Only a manager can issue supplier links.' });
    const p = z.object({ id: uuid }).safeParse(r.params);
    const b = z.object({ days: z.number().int().min(1).max(180).default(30) }).safeParse(r.body ?? {});
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Invalid request' });
    try {
      const out = await withTenant(T(r), async (trx) => {
        const s = await trx.selectFrom('suppliers').select(['id', 'name']).where('tenant_id', '=', T(r)).where('id', '=', p.data.id).executeTakeFirst();
        if (!s) throw new HttpError(404, 'Supplier not found');
        await trx.updateTable('gereji_supplier_portal_links').set({ revoked_at: new Date(), revoked_by: r.user.sub })
          .where('tenant_id', '=', T(r)).where('supplier_id', '=', s.id).where('revoked_at', 'is', null).execute();
        const token = randomBytes(24).toString('base64url');
        const link = await trx.insertInto('gereji_supplier_portal_links').values({
          tenant_id: T(r), supplier_id: s.id, token_hash: hashToken(token),
          expires_at: new Date(Date.now() + b.data.days * 86400000), created_by: r.user.sub,
        }).returning(['id', 'expires_at', 'created_at']).executeTakeFirstOrThrow();
        return { ...link, supplier_id: s.id, token, path: `/supplier/${token}` };
      });
      reply.status(201); return out;
    } catch (e) { return send(reply, e); }
  });

  server.post('/suppliers/:id/link/revoke', async (r, reply) => {
    if (!isManager(r)) return reply.status(403).send({ error: 'Only a manager can revoke supplier links.' });
    const p = z.object({ id: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid supplier' });
    const n = await withTenant(T(r), trx => trx.updateTable('gereji_supplier_portal_links').set({ revoked_at: new Date(), revoked_by: r.user.sub })
      .where('tenant_id', '=', T(r)).where('supplier_id', '=', p.data.id).where('revoked_at', 'is', null).executeTakeFirst());
    return { revoked: Number(n.numUpdatedRows ?? 0) };
  });

  // Supplier price lists, for comparing with the garage's own parts.
  server.get('/listings', async (r, reply) => {
    const q = z.object({ supplier_id: uuid.optional(), q: text(100).optional(), active: z.enum(['true', 'false', 'all']).default('true') }).safeParse(r.query);
    if (!q.success) return reply.status(400).send({ error: 'Invalid filter' });
    return withTenant(T(r), async (trx) => {
      let s = trx.selectFrom('gereji_supplier_listings as l').innerJoin('suppliers as s', join => join.onRef('s.id', '=', 'l.supplier_id').on('s.tenant_id', '=', T(r)))
        .selectAll('l').select(['s.name as supplier_name']).where('l.tenant_id', '=', T(r));
      if (q.data.supplier_id) s = s.where('l.supplier_id', '=', q.data.supplier_id);
      if (q.data.active !== 'all') s = s.where('l.is_active', '=', q.data.active === 'true');
      if (q.data.q) { const like = `%${q.data.q.replace(/[%_\\]/g, m => '\\' + m)}%`; s = s.where(eb => eb.or([eb('l.name', 'ilike', like), eb('l.part_number', 'ilike', like), eb('l.brand', 'ilike', like)])); }
      return (await s.orderBy('l.name').limit(500).execute()).map(listingOut);
    });
  });

  server.get('/listings/:id/history', async (r, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid listing' });
    return withTenant(T(r), trx => trx.selectFrom('gereji_supplier_listing_history').selectAll()
      .where('tenant_id', '=', T(r)).where('listing_id', '=', p.data.id).orderBy('created_at', 'desc').limit(200).execute());
  });

  // Staff may hide a listing (e.g. the supplier stopped answering); everything else is the supplier's.
  server.patch('/listings/:id', async (r, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    const b = z.object({ is_active: z.boolean() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Only is_active can be changed here' });
    try {
      return listingOut(await withTenant(T(r), trx => updateListing(trx, T(r), null, p.data.id, b.data, { via: 'staff', userId: r.user.sub })) as unknown as Record<string, unknown>);
    } catch (e) { return send(reply, e); }
  });
}

// ── Supplier side (no login) ──────────────────────────────────────────────────

export async function gerejiSupplierLinkRoutes(server: FastifyInstance) {
  const tokenParam = z.object({ token: z.string().min(20).max(100) });
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } } as Record<string, unknown>;

  async function linkFor(token: string) {
    // The one cross-tenant read: which workspace a token belongs to, found by its hash.
    const l = await dbPlatform.selectFrom('gereji_supplier_portal_links').selectAll().where('token_hash', '=', hashToken(token)).executeTakeFirst();
    if (!l) throw new HttpError(404, 'This link is not valid.');
    if (l.revoked_at) throw new HttpError(410, 'This link was replaced or withdrawn by the garage. Ask them for a new one.');
    if (l.expires_at.getTime() <= Date.now()) throw new HttpError(410, 'This link has expired. Ask the garage for a new one.');
    return l;
  }
  async function supplierFor(trx: Trx, l: { tenant_id: string; supplier_id: string; id: string }) {
    const s = await trx.selectFrom('suppliers').select(['id', 'name', 'currency']).where('tenant_id', '=', l.tenant_id).where('id', '=', l.supplier_id).executeTakeFirst();
    if (!s) throw new HttpError(410, 'This supplier is no longer on the garage\'s list.');
    await trx.updateTable('gereji_supplier_portal_links').set({ last_used_at: new Date() }).where('tenant_id', '=', l.tenant_id).where('id', '=', l.id).execute();
    return s;
  }

  server.get('/:token', limit, async (r, reply) => {
    const p = tokenParam.safeParse(r.params);
    if (!p.success) return reply.status(404).send({ error: 'This link is not valid.' });
    try {
      const l = await linkFor(p.data.token);
      return await withTenant(l.tenant_id, async (trx) => {
        const s = await supplierFor(trx, l);
        const garage = await trx.selectFrom('tenants').select(['name']).where('id', '=', l.tenant_id).executeTakeFirst();
        const listings = await trx.selectFrom('gereji_supplier_listings').selectAll().where('tenant_id', '=', l.tenant_id)
          .where('supplier_id', '=', s.id).orderBy('is_active', 'desc').orderBy('name').execute();
        return { supplier: { name: s.name, currency: s.currency }, garage: { name: garage?.name ?? 'the garage' }, expires_at: l.expires_at,
          listings: listings.map(x => { const { tenant_id: _t, supplier_id: _s, ...rest } = x; return listingOut(rest); }) };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/:token/listings', limit, async (r, reply) => {
    const p = tokenParam.safeParse(r.params); const b = listingCreate.safeParse(r.body);
    if (!p.success) return reply.status(404).send({ error: 'This link is not valid.' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid listing' });
    try {
      const l = await linkFor(p.data.token);
      const out = await withTenant(l.tenant_id, async (trx) => {
        const s = await supplierFor(trx, l);
        return createListing(trx, l.tenant_id, s, b.data, { via: 'supplier_link', linkId: l.id });
      });
      reply.status(201); return listingOut(out as unknown as Record<string, unknown>);
    } catch (e) { return send(reply, e); }
  });

  server.patch('/:token/listings/:id', limit, async (r, reply) => {
    const p = tokenParam.extend({ id: uuid }).safeParse(r.params); const b = listingPatch.safeParse(r.body);
    if (!p.success) return reply.status(404).send({ error: 'Listing not found' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid change' });
    try {
      const l = await linkFor(p.data.token);
      const out = await withTenant(l.tenant_id, async (trx) => {
        const s = await supplierFor(trx, l);
        return updateListing(trx, l.tenant_id, s.id, p.data.id, b.data, { via: 'supplier_link', linkId: l.id });
      });
      return listingOut(out as unknown as Record<string, unknown>);
    } catch (e) { return send(reply, e); }
  });
}
