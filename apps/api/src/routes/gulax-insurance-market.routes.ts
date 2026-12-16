import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { dbPlatform, withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { assertCapability } from '../services/gulax-capability.service.js';
import { businessProfile } from '../services/gulax-business.service.js';
import { nextNumber } from '../services/gulax-numbering.service.js';
import { GLService } from '../services/gl.service.js';
import { moneyAccount, createPolicy, fileClaim, adjudicateClaim } from '../services/industry-domains.service.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';
import { invoiceGrandTotal } from '../services/invoice-totals.js';

/**
 * Insurance marketplace, /v1/gulax/insurance-market (brief §6, migration 994).
 * Design, party model and postings: docs/gulax/INSURANCE_MARKETPLACE.md.
 *
 * Insurer, distributor (dealer, workshop, broker, lender) and repairing workshop are separate
 * workspaces; shared rows carry their tenants and row-level security shows each row only to them.
 * Every query here also filters on the caller's tenant. The issued policy and its claims live in the
 * insurer's own insurance book (finance_insurance_policies / _claims). Money is never inferred: each
 * receipt, remittance, commission, refund and claim payment is recorded by the workspace that moved
 * it, with its bank reference, and posts to that workspace's ledger once (gulax_ins_money).
 * Insurers here decide by hand ('manual' decision mode); nothing is auto-approved or auto-issued.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
/** Committing the business itself to a policy, or recording its own claim money. */
const canBindBusiness = (r: FastifyRequest) => [...MANAGE, 'FINANCE'].includes(String(r.user.role));
const canUnderwrite = (r: FastifyRequest) => [...MANAGE, 'FINANCE', 'INSURER'].includes(String(r.user.role));
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
const ASSET_CLASSES = [
  'car', 'motorcycle', 'three_wheeler', 'truck', 'bus', 'trailer',
  'plant', 'generator', 'marine', 'aircraft', 'agricultural', 'compressor',
  'premises', 'tools', 'workshop', 'custody', 'inventory', 'other',
] as const;
const COVER_LINES = [
  'motor', 'plant', 'marine', 'aviation', 'goods_in_transit',
  'garage_premises', 'tools_equipment', 'garage_liability', 'customer_custody',
  'shop_stock', 'business_interruption', 'hired_equipment', 'other',
] as const;
const COVER_TYPES = ['comprehensive', 'tpft', 'tpo', 'act_only'] as const;
const DOC_KINDS = ['national_id', 'driving_licence', 'logbook', 'valuation_report', 'inspection_photos', 'proposal_form', 'police_abstract', 'damage_photos', 'repair_estimate',
  'assessor_report', 'repair_invoice', 'release_note', 'certificate', 'other'] as const;
export const INSURANCE_CONSENT_VERSION = 'gulax-insurance-consent-2026-12';
const LIVE_BINDING = ['accepted', 'bound', 'issued', 'delivered'];

function send(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.status(e.statusCode).send({ error: e.message });
  const err = e as { name?: string; issues?: { message: string }[]; code?: string; statusCode?: number; message?: string };
  if (err?.name === 'ZodError') return reply.status(400).send({ error: err.issues?.[0]?.message ?? 'Invalid request' });
  if (err?.code === '23505') return reply.status(409).send({ error: 'This request already has a live policy binding.' });
  if (typeof err?.statusCode === 'number' && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
  throw e;
}

type Parties = { request_id?: string | null; claim_id?: string | null; origin_tenant_id: string; provider_tenant_id?: string | null; workshop_tenant_id?: string | null };
type NextActor = 'distributor' | 'insurer' | 'workshop' | 'customer' | null;
async function event(trx: Trx, p: Parties, actorTenant: string, actor: string, kind: string, detail: Record<string, unknown>, next: NextActor) {
  await trx.insertInto('gulax_ins_events' as any).values({ request_id: p.request_id ?? null, claim_id: p.claim_id ?? null, origin_tenant_id: p.origin_tenant_id,
    provider_tenant_id: p.provider_tenant_id ?? null, workshop_tenant_id: p.workshop_tenant_id ?? null, actor_tenant_id: actorTenant, actor_id: actor, kind,
    detail: JSON.stringify(detail), next_actor: next }).execute();
}

// ── Pricing ─────────────────────────────────────────────────────────────────

type Addon = { key: string; label: string; rate_pct?: number; flat?: number };
/** Premium from a product's published rating. The same function prices the market and the quote. */
export function priceInsurance(p: { base_rate_pct: number; min_premium: number; policy_fee: number; levy_pct: number; addons: Addon[] }, sumInsured: number, addonKeys: string[]) {
  const base = r2(Math.max(sumInsured * p.base_rate_pct / 100, p.min_premium));
  const addons = addonKeys.map(k => {
    const a = p.addons.find(x => x.key === k);
    if (!a) throw new HttpError(400, `This product has no add-on "${k}"`);
    return { key: a.key, label: a.label, premium: r2(a.flat != null ? a.flat : sumInsured * (a.rate_pct ?? 0) / 100) };
  });
  const addonsPremium = r2(addons.reduce((s, a) => s + a.premium, 0));
  const levy = r2((base + addonsPremium) * p.levy_pct / 100);
  const fee = r2(p.policy_fee);
  return { base_premium: base, addons, addons_premium: addonsPremium, levy, policy_fee: fee, total_payable: r2(base + addonsPremium + levy + fee) };
}
/** The customer's share of an approved claim under the policy excess. */
export function claimExcess(approved: number, excessPct: number, excessMin: number) {
  return r2(Math.min(approved, Math.max(approved * excessPct / 100, excessMin)));
}
/** Unused risk premium on cancellation. Levy and policy fee are not refundable. */
export function cancellationRefund(q: { base_premium: number; addons_premium: number; cover_start: string; cover_end: string }, effective: string) {
  const ms = 86400000;
  const total = (Date.parse(q.cover_end) - Date.parse(q.cover_start)) / ms + 1;
  const unused = Math.max(0, Math.min(total, (Date.parse(q.cover_end) - Date.parse(effective)) / ms));
  return r2((q.base_premium + q.addons_premium) * unused / total);
}

const productView = (p: any) => ({ ...p, addons: typeof p.addons === 'string' ? JSON.parse(p.addons) : p.addons, limits: typeof p.limits === 'string' ? JSON.parse(p.limits) : p.limits });

// ── Loaders (explicit participation filter; RLS enforces the same) ─────────

async function loadRequest(trx: Trx, tenantId: string, id: string, as: 'origin' | 'any' = 'any') {
  const r = (as === 'origin'
    ? (await sql<any>`select * from gulax_ins_requests where id = ${id} and origin_tenant_id = ${tenantId}`.execute(trx)).rows[0]
    : (await sql<any>`select * from gulax_ins_requests q where q.id = ${id} and (q.origin_tenant_id = ${tenantId}
        or exists (select 1 from gulax_ins_shares s where s.request_id = q.id and s.provider_tenant_id = ${tenantId}))`.execute(trx)).rows[0]);
  if (!r) throw new HttpError(404, 'Quote request not found');
  return r;
}
async function loadBinding(trx: Trx, tenantId: string, id: string, side: 'insurer' | 'distributor' | 'either') {
  const b = (await sql<any>`select * from gulax_ins_bindings where id = ${id} and ${side === 'insurer' ? sql`provider_tenant_id = ${tenantId}` : side === 'distributor'
    ? sql`origin_tenant_id = ${tenantId}` : sql`(provider_tenant_id = ${tenantId} or origin_tenant_id = ${tenantId})`} for update`.execute(trx)).rows[0];
  if (!b) throw new HttpError(404, 'Policy binding not found');
  return b;
}
async function loadClaim(trx: Trx, tenantId: string, id: string, side: 'insurer' | 'workshop' | 'distributor' | 'any') {
  const c = (await sql<any>`select * from gulax_ins_claims where id = ${id} and ${side === 'insurer' ? sql`provider_tenant_id = ${tenantId}` : side === 'workshop'
    ? sql`workshop_tenant_id = ${tenantId}` : side === 'distributor' ? sql`origin_tenant_id = ${tenantId}`
    : sql`(provider_tenant_id = ${tenantId} or origin_tenant_id = ${tenantId} or workshop_tenant_id = ${tenantId})`} for update`.execute(trx)).rows[0];
  if (!c) throw new HttpError(404, 'Claim not found');
  return c;
}
const quoteOf = async (trx: Trx, b: any) => (await sql<any>`select * from gulax_ins_quotes where id = ${b.quote_id}`.execute(trx)).rows[0];

async function reportingCurrency(trx: Trx, tenantId: string) {
  const ts = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
  const st = ts ? (typeof ts.settings === 'string' ? JSON.parse(ts.settings) : ts.settings) : {};
  return String((st as any)?.company?.currency || 'TZS').toUpperCase();
}

// ── Money: one row per real movement, posted once to the recorder's ledger ──

type Leg = { code: string; debit?: number; credit?: number; description: string };
async function recordMoney(trx: Trx, tenantId: string, actor: string, m: {
  binding_id?: string | null; claim_id?: string | null; origin_tenant_id: string; provider_tenant_id: string; kind: string; amount: number; commission?: number;
  currency: string; account_code?: string | null; reference: string; request_key: string; occurred_on?: string; invoice_id?: string | null; exchange_rate?: number;
  legs: Leg[] | null; description: string;
}) {
  const prior = (await sql<any>`select * from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${m.request_key}`.execute(trx)).rows[0];
  if (prior) {
    if (prior.kind !== m.kind || Math.abs(num(prior.amount) - m.amount) > 0.005) throw new HttpError(409, 'That request key was already used for a different payment');
    return { row: prior, replayed: true };
  }
  let journal: string | null = null;
  if (m.legs) {
    const reporting = await reportingCurrency(trx, tenantId);
    const ccy = m.currency.toUpperCase();
    let rate = 1;
    if (ccy !== reporting) {
      if (!m.exchange_rate || !(m.exchange_rate > 0)) throw new HttpError(400, `This policy is in ${ccy} and your books are in ${reporting}: give the exchange rate used (1 ${ccy} = ? ${reporting}).`);
      rate = m.exchange_rate;
    }
    const meta = rate !== 1 ? { currency: ccy, exchangeRate: rate } : {};
    const dims = { ...(m.binding_id ? { ins_binding_id: m.binding_id } : {}), ...(m.claim_id ? { ins_claim_id: m.claim_id } : {}) };
    const on = m.occurred_on ?? today();
    journal = await GLService.post(tenantId, {
      entryDate: new Date(`${on}T12:00:00Z`).toISOString(), description: m.description, reference: m.reference, sourceModule: 'AR',
      sourceId: m.binding_id ?? m.claim_id ?? undefined, createdBy: actor, postingKey: `gereji-ins:${m.kind}:${m.request_key}` /* stable idempotency key: kept from before the rename so a retry never double-posts */,
      lines: m.legs.map(l => ({ accountCode: l.code, debit: r2((l.debit ?? 0) * rate), credit: r2((l.credit ?? 0) * rate), description: l.description, dimensions: dims, ...meta })),
    } as any, trx);
  }
  const row = (await sql<any>`insert into gulax_ins_money (binding_id, claim_id, origin_tenant_id, provider_tenant_id, recorded_by_tenant, kind, amount, commission, currency,
      account_code, reference, journal_id, invoice_id, request_key, recorded_by, occurred_on)
    values (${m.binding_id ?? null}, ${m.claim_id ?? null}, ${m.origin_tenant_id}, ${m.provider_tenant_id}, ${tenantId}, ${m.kind}, ${m.amount}, ${m.commission ?? 0}, ${m.currency},
      ${m.account_code ?? null}, ${m.reference}, ${journal}, ${m.invoice_id ?? null}, ${m.request_key}, ${actor}, ${m.occurred_on ?? today()}) returning *`.execute(trx)).rows[0];
  return { row, replayed: false };
}

/** Refund owed to the customer: everything collected on a policy that never came into force, or the
 *  approved cancellation refunds, less what has been refunded. */
async function refundOwed(trx: Trx, b: any) {
  if (['declined', 'issuance_failed', 'expired'].includes(b.stage)) return r2(num(b.premium_collected) - num(b.premium_refunded));
  const e = (await sql<{ s: string }>`select coalesce(sum(-premium_delta), 0)::text as s from gulax_ins_endorsements where binding_id = ${b.id} and status = 'approved' and premium_delta < 0`.execute(trx)).rows[0];
  return r2(Math.max(0, num(e.s) - num(b.premium_refunded)));
}
async function refreshCollection(trx: Trx, id: string) {
  const b = (await sql<any>`select * from gulax_ins_bindings where id = ${id}`.execute(trx)).rows[0];
  const owed = await refundOwed(trx, b);
  const collected = num(b.premium_collected), refunded = num(b.premium_refunded), due = num(b.premium_due);
  const status = owed > 0.005 ? 'refund_due' : refunded > 0 && collected - refunded <= 0.005 ? 'refunded' : collected >= due - 0.005 ? 'collected' : collected > 0 ? 'partial' : 'unpaid';
  await sql`update gulax_ins_bindings set collection_status = ${status}, updated_at = now() where id = ${id}`.execute(trx);
  return status;
}

/** Who must act next on a binding, in words the screen can show. */
function bindingNext(b: any, owed: number): { actor: NextActor; action: string } {
  if (owed > 0.005) return { actor: b.collector === 'distributor' && num(b.premium_remitted) === 0 ? 'distributor' : 'insurer', action: 'refund the customer' };
  switch (b.stage) {
    case 'accepted': return num(b.premium_collected) < num(b.premium_due) && b.payment_terms === 'upfront'
      ? { actor: b.collector === 'insurer' ? 'insurer' : 'distributor', action: 'collect the premium (or the insurer may bind on credit terms)' }
      : { actor: 'insurer', action: 'record the binding decision' };
    case 'bound': return { actor: 'insurer', action: 'issue the policy' };
    case 'issued': return { actor: 'distributor', action: 'deliver the policy documents to the customer' };
    case 'delivered':
      if (b.collector === 'distributor' && num(b.premium_collected) - num(b.premium_refunded) - num(b.premium_remitted) > 0.005) return { actor: 'distributor', action: 'remit premium to the insurer' };
      return { actor: null, action: 'in force' };
    default: return { actor: null, action: b.stage };
  }
}

// ── Platform: insurer verification (SuperAdmin) ─────────────────────────────

export async function gulaxInsuranceProviderAdminRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.post('/providers/:id/verify', async (request, reply) => {
    try {
      if (request.user.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only the platform verifies insurers');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ decision: z.enum(['verified', 'rejected']), note: z.string().trim().min(5).max(1000) }).parse(request.body);
      // Platform-level write on another tenant's profile: the narrow, audited dbPlatform use.
      const r = await dbPlatform.updateTable('gulax_ins_providers' as any).set({ verification_status: b.decision, verified_at: new Date(), verified_by: request.user.sub,
        verification_note: b.note, updated_at: new Date() }).where('id', '=', id).returning(['id', 'provider_tenant_id', 'verification_status']).executeTakeFirst() as any;
      if (!r) throw new HttpError(404, 'Insurer not found');
      await dbPlatform.insertInto('staff_audit_log').values({ actor_user_id: request.user.sub, action: `gulax.insurance.provider.${b.decision}`, target_type: 'gulax_ins_provider',
        target_id: id, tenant_id: r.provider_tenant_id, app_id: 'gulax', purpose: 'insurer verification', outcome: 'ok', detail: JSON.stringify({ note: b.note }),
        ip_address: request.ip ?? null, request_id: String(request.id ?? '') || null }).execute();
      return { provider: r };
    } catch (e) { return send(reply, e); }
  });
  server.get('/providers', async (request, reply) => {
    try {
      if (request.user.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Platform only');
      return { providers: await dbPlatform.selectFrom('gulax_ins_providers' as any).selectAll().orderBy('created_at', 'desc').execute() };
    } catch (e) { return send(reply, e); }
  });
}

// ── Workspace routes ────────────────────────────────────────────────────────

export async function gulaxInsuranceMarketRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  // ── Insurer: profile ──────────────────────────────────────────────────────
  server.get('/provider', async (request, reply) => {
    try {
      return await withTenant(T(request), async trx => ({
        provider: await trx.selectFrom('gulax_ins_providers' as any).selectAll().where('provider_tenant_id', '=', T(request)).executeTakeFirst() ?? null,
      }));
    } catch (e) { return send(reply, e); }
  });

  server.put('/provider', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can set up an insurer profile');
      const b = z.object({ display_name: z.string().trim().min(2).max(200), kind: z.enum(['insurer', 'takaful', 'mutual', 'other']), licence_ref: z.string().trim().max(120).optional(),
        jurisdictions: z.array(z.string().length(2)).max(20).default([]), contact_email: z.string().email().optional(), contact_phone: z.string().max(40).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const existing = await trx.selectFrom('gulax_ins_providers' as any).select(['id', 'licence_ref']).where('provider_tenant_id', '=', tenantId).executeTakeFirst() as any;
        const vals = { display_name: b.display_name, kind: b.kind, licence_ref: b.licence_ref ?? null, jurisdictions: b.jurisdictions, contact_email: b.contact_email ?? null,
          contact_phone: b.contact_phone ?? null, updated_at: new Date() };
        const row = existing
          // A changed licence goes back to the platform for verification (and out of the marketplace).
          ? await trx.updateTable('gulax_ins_providers' as any).set({ ...vals, ...(b.licence_ref !== undefined && b.licence_ref !== existing.licence_ref ? { verification_status: 'pending', status: 'draft' } : {}) })
            .where('provider_tenant_id', '=', tenantId).returningAll().executeTakeFirstOrThrow()
          : await trx.insertInto('gulax_ins_providers' as any).values({ ...vals, provider_tenant_id: tenantId, verification_status: 'pending', created_by: request.user.sub })
            .returningAll().executeTakeFirstOrThrow();
        return { provider: row };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/provider/publish', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can publish');
      const b = z.object({ publish: z.boolean() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const p = await trx.selectFrom('gulax_ins_providers' as any).selectAll().where('provider_tenant_id', '=', tenantId).executeTakeFirst() as any;
        if (!p) throw new HttpError(404, 'Set up your insurer profile first');
        if (b.publish && p.verification_status !== 'verified') throw new HttpError(409, 'The platform has to verify your licence before you appear in the marketplace');
        return { provider: await trx.updateTable('gulax_ins_providers' as any).set({ status: b.publish ? 'published' : 'draft', updated_at: new Date() })
          .where('provider_tenant_id', '=', tenantId).returningAll().executeTakeFirstOrThrow() };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Insurer: products (versioned coverage terms; a published version is never edited) ─
  const productBody = z.object({
    product_key: z.string().trim().regex(/^[a-z0-9-]{3,60}$/), name: z.string().trim().min(3).max(200),
    line: z.enum(COVER_LINES).default('motor'), cover_type: z.enum(COVER_TYPES),
    currency: z.string().length(3).toUpperCase(), asset_classes: z.array(z.enum(ASSET_CLASSES)).min(1),
    min_sum_insured: z.number().min(0).default(0), max_sum_insured: z.number().positive(), base_rate_pct: z.number().min(0).max(100), min_premium: z.number().min(0).default(0),
    policy_fee: z.number().min(0).default(0), levy_pct: z.number().min(0).max(20).default(0), excess_pct: z.number().min(0).max(100).default(0), excess_min: z.number().min(0).default(0),
    limits: z.array(z.object({ label: z.string().trim().min(2).max(120), amount: z.number().positive() })).max(20).default([]),
    exclusions: z.array(z.string().trim().min(2).max(300)).max(40).default([]),
    addons: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), label: z.string().trim().min(2).max(120), rate_pct: z.number().min(0).max(50).optional(), flat: z.number().min(0).optional() })
      .refine(a => (a.rate_pct == null) !== (a.flat == null), 'Each add-on is priced either as a rate or as a flat amount')).max(20).default([]),
    term_months: z.number().int().min(1).max(36).default(12), quote_valid_days: z.number().int().min(1).max(90).default(14),
    required_documents: z.array(z.enum(DOC_KINDS)).default(['national_id', 'logbook']), terms_text: z.string().trim().min(20).max(20000),
  });

  server.get('/products', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        products: (await trx.selectFrom('gulax_ins_products' as any).selectAll().where('provider_tenant_id', '=', tenantId).orderBy('product_key').orderBy('version', 'desc').execute()).map(productView),
      }));
    } catch (e) { return send(reply, e); }
  });

  server.post('/products', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can set coverage terms');
      const b = productBody.parse(request.body);
      if (b.max_sum_insured < b.min_sum_insured) throw new HttpError(400, 'The maximum sum insured must not be below the minimum');
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const last = await trx.selectFrom('gulax_ins_products' as any).select(sql<number>`coalesce(max(version), 0)`.as('v')).where('provider_tenant_id', '=', tenantId)
          .where('product_key', '=', b.product_key).executeTakeFirst() as any;
        return trx.insertInto('gulax_ins_products' as any).values({ ...b, limits: JSON.stringify(b.limits), addons: JSON.stringify(b.addons), provider_tenant_id: tenantId,
          version: Number(last?.v ?? 0) + 1, status: 'draft', created_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
      });
      reply.status(201);
      return { product: productView(out) };
    } catch (e) { return send(reply, e); }
  });

  server.post('/products/:id/:action', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can publish or withdraw cover');
      const { id, action } = z.object({ id: uuid, action: z.enum(['publish', 'withdraw']) }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const p = await trx.selectFrom('gulax_ins_products' as any).selectAll().where('provider_tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst() as any;
        if (!p) throw new HttpError(404, 'Product not found');
        if (action === 'publish') {
          if (p.status !== 'draft') throw new HttpError(409, `This version is ${p.status}`);
          await trx.updateTable('gulax_ins_products' as any).set({ status: 'withdrawn', withdrawn_at: new Date() }).where('provider_tenant_id', '=', tenantId)
            .where('product_key', '=', p.product_key).where('status', '=', 'published').execute();
          return { product: productView(await trx.updateTable('gulax_ins_products' as any).set({ status: 'published', published_at: new Date() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow()) };
        }
        if (p.status !== 'published') throw new HttpError(409, 'Only a published version can be withdrawn');
        // Withdrawal stops new quotes; quotes already given stay valid until their own expiry.
        return { product: productView(await trx.updateTable('gulax_ins_products' as any).set({ status: 'withdrawn', withdrawn_at: new Date() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow()) };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Insurer: distribution permissions ─────────────────────────────────────
  server.post('/distributors', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can authorise distributors');
      const b = z.object({ distributor_workspace: z.string().trim().min(2).max(100), role: z.enum(['referrer', 'agent', 'broker']).default('referrer'),
        commission_pct: z.number().min(0).max(50).default(0), may_collect_premium: z.boolean().default(false), status: z.enum(['active', 'suspended', 'revoked']).default('active') }).parse(request.body);
      const tenantId = T(request);
      const d = await dbPlatform.selectFrom('tenants').select(['id', 'name']).where('slug', '=', b.distributor_workspace).executeTakeFirst();
      if (!d || d.id === tenantId) throw new HttpError(404, 'No workspace with that address');
      const out = await withTenant(tenantId, trx => trx.insertInto('gulax_ins_distributors' as any).values({ provider_tenant_id: tenantId, distributor_tenant_id: d.id, role: b.role,
        commission_pct: b.commission_pct, may_collect_premium: b.may_collect_premium, status: b.status, granted_by: request.user.sub })
        .onConflict(oc => oc.columns(['provider_tenant_id', 'distributor_tenant_id']).doUpdateSet({ role: b.role, commission_pct: b.commission_pct, may_collect_premium: b.may_collect_premium,
          status: b.status, updated_at: new Date() })).returningAll().executeTakeFirstOrThrow());
      reply.status(201);
      return { authorisation: { ...out, distributor_name: d.name } };
    } catch (e) { return send(reply, e); }
  });

  server.get('/distributors', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        authorisations: (await sql<any>`select d.*, t.name as distributor_name, v.display_name as insurer_name from gulax_ins_distributors d join tenants t on t.id = d.distributor_tenant_id
          left join gulax_ins_providers v on v.provider_tenant_id = d.provider_tenant_id where d.provider_tenant_id = ${tenantId} or d.distributor_tenant_id = ${tenantId} order by d.created_at desc`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  // ── Distributor: compare eligible cover ───────────────────────────────────
  server.get('/market', async (request, reply) => {
    try {
      const q = z.object({ asset_class: z.enum(ASSET_CLASSES), sum_insured: z.coerce.number().positive(), currency: z.string().length(3).toUpperCase(),
        cover_type: z.enum(COVER_TYPES).optional(), addons: z.string().optional(), buying_for: z.enum(['business', 'customer']).optional() }).parse(request.query);
      const wanted = q.addons ? q.addons.split(',').filter(Boolean) : [];
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        // Any business may insure itself. Only arranging cover for a customer needs the insurer's authorisation.
        const forCustomer = (q.buying_for ?? (['dealer', 'insurance'].includes((await businessProfile(trx, tenantId)).type) ? 'customer' : 'business')) === 'customer';
        const rows = (await sql<any>`select p.*, v.display_name as insurer_name, v.kind as insurer_kind, d.status as dist_status, d.commission_pct as dist_commission, d.may_collect_premium
          from gulax_ins_products p
          join gulax_ins_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
          left join gulax_ins_distributors d on d.provider_tenant_id = p.provider_tenant_id and d.distributor_tenant_id = ${tenantId}
          where p.status = 'published' and p.currency = ${q.currency} and ${q.asset_class} = any(p.asset_classes)
            ${q.cover_type ? sql`and p.cover_type = ${q.cover_type}` : sql``}
          order by p.base_rate_pct`.execute(trx)).rows.map(productView);
        return {
          basis: 'Indicative premium from each insurer\'s published rating. Not a quote: an insurer quotes only after reviewing the request.',
          options: rows.map((p: any) => {
            const reasons: string[] = [];
            if (q.sum_insured < num(p.min_sum_insured) || q.sum_insured > num(p.max_sum_insured)) reasons.push(`covers sums insured of ${num(p.min_sum_insured).toLocaleString()}–${num(p.max_sum_insured).toLocaleString()}`);
            if (forCustomer && p.dist_status !== 'active') reasons.push('your workspace is not authorised to distribute this insurer\'s products');
            const usable = wanted.filter(k => p.addons.some((a: Addon) => a.key === k));
            const price = priceInsurance({ base_rate_pct: num(p.base_rate_pct), min_premium: num(p.min_premium), policy_fee: num(p.policy_fee), levy_pct: num(p.levy_pct), addons: p.addons }, q.sum_insured, usable);
            return { product_id: p.id, product_key: p.product_key, version: p.version, insurer: p.insurer_name, insurer_kind: p.insurer_kind, name: p.name, line: p.line,
              cover_type: p.cover_type, currency: p.currency, term_months: p.term_months, excess: { pct: num(p.excess_pct), min: num(p.excess_min) }, limits: p.limits, exclusions: p.exclusions,
              addons_available: p.addons, addons_missing: wanted.filter(k => !usable.includes(k)), required_documents: p.required_documents,
              collection: p.may_collect_premium ? 'you may collect the premium' : 'the insurer collects the premium',
              eligible: reasons.length === 0, not_eligible_because: reasons, indicative: price, valid_for_days: p.quote_valid_days };
          }),
        };
      });
    } catch (e) { return send(reply, e); }
  });

  /** The public shelf: every published product from a verified insurer, for any Gulax business to browse. */
  server.get('/market/products', async (request, reply) => {
    try {
      const q = z.object({ q: z.string().trim().max(80).optional(), cover_type: z.enum(COVER_TYPES).optional(), asset_class: z.enum(ASSET_CLASSES).optional(),
        // Policies that can cover this value come first.
        value: z.coerce.number().positive().optional(),
        sort: z.enum(['rate', 'cover', 'newest']).default('rate'), page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(50).default(6) }).parse(request.query);
      return await withTenant(T(request), async trx => {
        const rows = (await sql<any>`select p.*, v.display_name as insurer_name, v.kind as insurer_kind, v.licence_ref, v.contact_phone, v.contact_email, count(*) over()::int as total
          from gulax_ins_products p
          join gulax_ins_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
          where p.status = 'published'
            ${q.q ? sql`and (p.name ilike ${'%' + q.q + '%'} or v.display_name ilike ${'%' + q.q + '%'})` : sql``}
            ${q.cover_type ? sql`and p.cover_type = ${q.cover_type}` : sql``} ${q.asset_class ? sql`and ${q.asset_class} = any(p.asset_classes)` : sql``}
          order by (${q.value ?? null}::numeric is null or ${q.value ?? null}::numeric between p.min_sum_insured and p.max_sum_insured) desc,
            ${q.sort === 'cover' ? sql`p.max_sum_insured desc` : q.sort === 'newest' ? sql`p.published_at desc` : sql`p.base_rate_pct`}, p.id
          limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(trx)).rows;
        return { products: rows.map(productView).map(({ total: _t, created_by: _c, provider_tenant_id: _p, ...r }: any) => r), total: rows[0]?.total ?? 0, page: q.page, page_size: q.page_size };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Distributor & Direct Business Buyer: quote requests ───────────────────
  server.post('/requests', async (request, reply) => {
    try {
      const b = z.object({
        source: z.enum(['storefront', 'asset', 'vehicle_sale', 'finance_application']).default('storefront'),
        application_mode: z.enum(['distributor', 'direct_business']).default('distributor'),
        customer_id: uuid.optional(),
        finance_application_id: uuid.optional(),
        vehicle_id: uuid.optional(),
        asset_class: z.enum(ASSET_CLASSES).optional(),
        asset_description: z.string().trim().min(3).max(300).optional(),
        asset_identifier: z.string().trim().max(80).optional(),
        asset_year: z.number().int().min(1950).max(2100).optional(),
        use_type: z.enum(['private', 'commercial', 'hire', 'psv', 'garage_operations', 'premises', 'custody']).default('garage_operations'),
        sum_insured: z.number().positive().optional(),
        currency: z.string().length(3).toUpperCase().optional(),
        cover_type: z.enum(COVER_TYPES).default('comprehensive'),
        cover_start: day,
        holder_id_number: z.string().trim().max(60).optional(),
        interested_party: z.string().trim().max(200).optional(),
        risk_details: z.record(z.string(), z.unknown()).default({}),
        request_key: z.string().uuid(),
      }).parse(request.body);
      if (b.cover_start < today()) throw new HttpError(400, 'Cover can\'t start in the past');
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        await assertCapability(trx, tenantId, 'can_buy_insurance');
        const replay = (await sql<any>`select * from gulax_ins_requests where origin_tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (replay) return { request: replay, replayed: true };
        // Carry forward what this workspace already holds; never re-key it.
        let carry: Record<string, any> = {};
        if (b.source === 'finance_application') {
          if (!b.finance_application_id) throw new HttpError(400, 'Choose the financing application');
          const a = (await sql<any>`select * from gulax_finance_applications where id = ${b.finance_application_id} and origin_tenant_id = ${tenantId}`.execute(trx)).rows[0];
          if (!a) throw new HttpError(404, 'Financing application not found in your workspace');
          const lender = (await sql<any>`select v.display_name from gulax_finance_agreements g join gulax_finance_providers v on v.provider_tenant_id = g.provider_tenant_id
            where g.application_id = ${a.id} and g.origin_tenant_id = ${tenantId} and g.stage not in ('cancelled','disbursement_failed') limit 1`.execute(trx)).rows[0];
          carry = { customer_id: a.customer_id, holder_name: a.applicant_name, holder_phone: a.applicant_phone, holder_email: a.applicant_email, holder_id_number: a.applicant_id_number,
            asset_class: a.asset_class, asset_description: a.vehicle_description, asset_identifier: a.vehicle_identifier, sum_insured: num(a.cash_price), currency: a.currency,
            interested_party: lender?.display_name ?? b.interested_party ?? null, asset_id: a.asset_id };
        } else if (b.vehicle_id) {
          const v = (await sql<any>`select * from finance_vehicle_records where id = ${b.vehicle_id} and tenant_id = ${tenantId}`.execute(trx)).rows[0];
          if (!v) throw new HttpError(404, 'Vehicle not found in your workspace');
          carry = { asset_description: [v.make, v.model, v.year].filter(Boolean).join(' ') || v.registration, asset_identifier: v.registration, asset_year: v.year, asset_id: v.id,
            customer_id: v.customer_id ?? undefined };
        }
        let customerId: string | null = b.customer_id ?? carry.customer_id ?? null;
        let holderName = carry.holder_name ?? null;
        let holderPhone = carry.holder_phone ?? null;
        let holderEmail = carry.holder_email ?? null;
        if (b.application_mode === 'direct_business') {
          const tRow = (await sql<{ name: string }>`select name from tenants where id = ${tenantId}::uuid`.execute(trx)).rows[0];
          holderName = holderName ?? tRow?.name ?? 'Business Policyholder';
          holderEmail = holderEmail ?? request.user.email ?? null;
        } else {
          if (!customerId) throw new HttpError(400, 'Choose the customer');
          const c = await trx.selectFrom('customers').select(['id', 'name', 'phone', 'email']).where('tenant_id', '=', tenantId).where('id', '=', customerId).executeTakeFirst() as any;
          if (!c) throw new HttpError(404, 'Customer not found');
          holderName = holderName ?? c.name;
          holderPhone = holderPhone ?? c.phone ?? null;
          holderEmail = holderEmail ?? c.email ?? null;
        }
        const vals = {
          holder_name: holderName, holder_phone: holderPhone, holder_email: holderEmail,
          holder_id_number: b.holder_id_number ?? carry.holder_id_number ?? null, asset_id: carry.asset_id ?? null,
          asset_class: b.asset_class ?? carry.asset_class, asset_description: b.asset_description ?? carry.asset_description, asset_identifier: b.asset_identifier ?? carry.asset_identifier ?? null,
          asset_year: b.asset_year ?? carry.asset_year ?? null, sum_insured: b.sum_insured ?? carry.sum_insured, currency: b.currency ?? carry.currency,
          interested_party: b.interested_party ?? carry.interested_party ?? null,
        };
        if (!vals.asset_class || !vals.asset_description || !vals.sum_insured || !vals.currency) throw new HttpError(400, 'Give the asset class, description, sum insured and currency');
        const number = await nextNumber(trx, 'gulax_ins_requests', 'request_number', 'origin_tenant_id', tenantId, 'IQ');
        const row = (await sql<any>`insert into gulax_ins_requests (origin_tenant_id, request_number, source, application_mode, risk_details, customer_id, holder_name, holder_phone, holder_email, holder_id_number,
            asset_id, asset_class, asset_description, asset_identifier, asset_year, use_type, sum_insured, currency, cover_type, cover_start, finance_application_id, interested_party,
            request_key, created_by)
          values (${tenantId}, ${number}, ${b.source}, ${b.application_mode}, ${JSON.stringify(b.risk_details)}::jsonb, ${customerId}, ${vals.holder_name}, ${vals.holder_phone}, ${vals.holder_email}, ${vals.holder_id_number}, ${vals.asset_id},
            ${vals.asset_class}, ${vals.asset_description}, ${vals.asset_identifier}, ${vals.asset_year}, ${b.use_type}, ${vals.sum_insured}, ${vals.currency}, ${b.cover_type},
            ${b.cover_start}, ${b.finance_application_id ?? null}, ${vals.interested_party}, ${b.request_key}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
        await event(trx, { request_id: row.id, origin_tenant_id: tenantId }, tenantId, request.user.sub, 'request_drafted', { source: b.source, application_mode: b.application_mode }, 'distributor');
        return { request: row, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  server.post('/requests/:id/documents', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ kind: z.enum(DOC_KINDS), file_name: z.string().trim().min(1).max(200), file_ref: z.string().trim().min(1).max(300) }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const r = await loadRequest(trx, tenantId, id, 'origin');
        if (['withdrawn', 'expired'].includes(r.status)) throw new HttpError(409, `This request is ${r.status}`);
        return (await sql<any>`insert into gulax_ins_documents (request_id, owner_tenant_id, origin_tenant_id, kind, file_name, file_ref, uploaded_by)
          values (${id}, ${tenantId}, ${tenantId}, ${b.kind}, ${b.file_name}, ${b.file_ref}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
      });
      reply.status(201);
      return { document: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/requests/:id/submit', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ consent: z.object({ text_version: z.literal(INSURANCE_CONSENT_VERSION), customer_agreed: z.literal(true) }),
        insurers: z.array(z.object({ product_id: uuid, document_kinds: z.array(z.enum(DOC_KINDS)).default([]) })).min(1).max(8) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const r = await loadRequest(trx, tenantId, id, 'origin');
        if (r.status !== 'draft' && r.status !== 'submitted') throw new HttpError(409, `This request is ${r.status}`);
        let created = 0;
        for (const l of b.insurers) {
          const p = (await sql<any>`select p.*, d.status as dist_status from gulax_ins_products p
            join gulax_ins_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
            left join gulax_ins_distributors d on d.provider_tenant_id = p.provider_tenant_id and d.distributor_tenant_id = ${tenantId}
            where p.id = ${l.product_id} and p.status = 'published'`.execute(trx)).rows[0];
          if (!p) throw new HttpError(404, 'That insurance product is not available');
          const isDirectBuyer = r.application_mode === 'direct_business';
          if (!isDirectBuyer && p.dist_status !== 'active') throw new HttpError(403, 'Your workspace is not authorised to distribute that insurer\'s products');
          if (!p.asset_classes.includes(r.asset_class) || p.currency !== r.currency) throw new HttpError(409, 'That product does not cover this asset');
          if (num(r.sum_insured) < num(p.min_sum_insured) || num(r.sum_insured) > num(p.max_sum_insured)) throw new HttpError(409, 'The sum insured is outside that product\'s limits');
          const share = (await sql<any>`insert into gulax_ins_shares (request_id, origin_tenant_id, provider_tenant_id, product_id, document_kinds)
            values (${id}, ${tenantId}, ${p.provider_tenant_id}, ${p.id}, ${l.document_kinds}) on conflict (request_id, provider_tenant_id) do nothing returning id`.execute(trx)).rows[0];
          if (share) {
            created++;
            await event(trx, { request_id: id, origin_tenant_id: tenantId, provider_tenant_id: p.provider_tenant_id }, tenantId, request.user.sub, 'sent_to_insurer',
              { product: p.name, version: p.version, documents: l.document_kinds }, 'insurer');
          }
        }
        await sql`update gulax_ins_requests set status = 'submitted', consent_text_version = ${b.consent.text_version}, consent_given_at = now(),
          consent_recorded_by = ${request.user.sub}, updated_at = now() where id = ${id} and origin_tenant_id = ${tenantId} and status = 'draft'`.execute(trx);
        return { shares_created: created };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/requests/:id/withdraw', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ reason: z.string().trim().min(3).max(500) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const r = await loadRequest(trx, tenantId, id, 'origin');
        const live = (await sql<any>`select id, stage from gulax_ins_bindings where request_id = ${id} and stage = any(${['bound', 'issued', 'delivered']})`.execute(trx)).rows[0];
        if (live) throw new HttpError(409, `A policy is already ${live.stage} for this request; cancel the policy instead`);
        if (['withdrawn', 'expired'].includes(r.status)) return { status: r.status, replayed: true };
        await sql`update gulax_ins_bindings set stage = 'expired', updated_at = now() where request_id = ${id} and stage = 'accepted'`.execute(trx);
        await sql`update gulax_ins_quotes set status = 'withdrawn' where request_id = ${id} and status = 'open'`.execute(trx);
        await sql`update gulax_ins_shares set status = 'withdrawn', updated_at = now() where request_id = ${id} and status not in ('declined','withdrawn')`.execute(trx);
        await sql`update gulax_ins_requests set status = 'withdrawn', updated_at = now() where id = ${id}`.execute(trx);
        const shares = (await sql<any>`select provider_tenant_id from gulax_ins_shares where request_id = ${id}`.execute(trx)).rows;
        for (const s of shares) await event(trx, { request_id: id, origin_tenant_id: tenantId, provider_tenant_id: s.provider_tenant_id }, tenantId, request.user.sub, 'withdrawn', { reason: b.reason }, null);
        return { status: 'withdrawn' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.get('/requests', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const originated = (await sql<any>`select q.id, q.request_number, q.source, q.holder_name, q.asset_description, q.asset_class, q.sum_insured, q.currency, q.cover_type, q.status,
            q.created_at, (select count(*)::int from gulax_ins_shares s where s.request_id = q.id) as insurers,
            (select count(*)::int from gulax_ins_quotes o where o.request_id = q.id and o.status = 'open' and o.valid_until > now()) as open_quotes,
            (select b.stage from gulax_ins_bindings b where b.request_id = q.id order by b.created_at desc limit 1) as binding_stage
          from gulax_ins_requests q where q.origin_tenant_id = ${tenantId} order by q.created_at desc limit 200`.execute(trx)).rows;
        const received = (await sql<any>`select s.id as share_id, s.status as share_status, q.id, q.request_number, q.holder_name, q.asset_description, q.asset_class, q.sum_insured, q.currency,
            q.cover_type, q.status, s.created_at, t.name as distributor_name,
            (select b.stage from gulax_ins_bindings b where b.request_id = q.id and b.provider_tenant_id = ${tenantId} order by b.created_at desc limit 1) as binding_stage
          from gulax_ins_shares s join gulax_ins_requests q on q.id = s.request_id join tenants t on t.id = s.origin_tenant_id
          where s.provider_tenant_id = ${tenantId} order by s.created_at desc limit 200`.execute(trx)).rows;
        return { originated, received };
      });
    } catch (e) { return send(reply, e); }
  });

  server.get('/requests/:id', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        // Lazy expiry: an open quote past its validity is shown, and stored, as expired.
        await sql`update gulax_ins_quotes set status = 'expired' where request_id = ${id} and status = 'open' and valid_until < now()
          and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId})`.execute(trx);
        const r = await loadRequest(trx, tenantId, id);
        const isOrigin = r.origin_tenant_id === tenantId;
        const shareFilter = isOrigin ? sql`` : sql`and s.provider_tenant_id = ${tenantId}`;
        const shares = (await sql<any>`select s.*, v.display_name as insurer_name, p.name as product_name, p.version as product_version from gulax_ins_shares s
          left join gulax_ins_providers v on v.provider_tenant_id = s.provider_tenant_id join gulax_ins_products p on p.id = s.product_id
          where s.request_id = ${id} ${shareFilter} order by s.created_at`.execute(trx)).rows;
        const quotes = (await sql<any>`select * from gulax_ins_quotes where request_id = ${id} and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId}) order by created_at`.execute(trx)).rows;
        const bindings = (await sql<any>`select * from gulax_ins_bindings where request_id = ${id} and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId}) order by created_at`.execute(trx)).rows;
        const out = [];
        for (const b of bindings) {
          const owed = await refundOwed(trx, b);
          out.push({ ...b, refund_owed: owed, next: bindingNext(b, owed),
            endorsements: (await sql<any>`select * from gulax_ins_endorsements where binding_id = ${b.id} order by seq`.execute(trx)).rows,
            money: (await sql<any>`select m.id, m.kind, m.amount, m.commission, m.currency, m.reference, m.occurred_on, m.recorded_by_tenant, m.journal_id,
                (m.recorded_by_tenant = ${tenantId}) as mine,
                exists (select 1 from gulax_ins_money a where a.request_key = 'ack-' || m.id::text) as acknowledged
              from gulax_ins_money m where m.binding_id = ${b.id} and m.claim_id is null order by m.created_at`.execute(trx)).rows,
            claims: (await sql<any>`select id, claim_ref, status, claimed_amount, approved_amount, excess_amount, insurer_payable, insurer_settled, customer_payable, customer_settled
              from gulax_ins_claims where binding_id = ${b.id} order by created_at`.execute(trx)).rows });
        }
        const documents = (await sql<any>`select id, kind, file_name, file_ref, created_at from gulax_ins_documents where request_id = ${id}`.execute(trx)).rows;   // RLS: consented kinds only for insurers
        const events = (await sql<any>`select kind, detail, next_actor, actor_tenant_id, created_at from gulax_ins_events where request_id = ${id}
          and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId}) order by created_at`.execute(trx)).rows;
        // An insurer sees the holder's identity number only under the customer's recorded consent.
        const request_ = isOrigin ? r : { ...r, holder_id_number: r.consent_given_at ? r.holder_id_number : null };
        return { request: request_, role: isOrigin ? 'distributor' : 'insurer', shares, quotes, bindings: out, documents, events };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Insurer: review, ask, decline, quote ──────────────────────────────────
  server.post('/shares/:id/:action', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can respond to quote requests');
      const { id, action } = z.object({ id: uuid, action: z.enum(['request-info', 'decline']) }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(5).max(2000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const s = (await sql<any>`select * from gulax_ins_shares where id = ${id} and provider_tenant_id = ${tenantId} for update`.execute(trx)).rows[0];
        if (!s) throw new HttpError(404, 'Quote request not found');
        if (['declined', 'withdrawn', 'expired'].includes(s.status)) throw new HttpError(409, `This request is ${s.status}`);
        if (action === 'request-info') {
          await sql`update gulax_ins_shares set status = 'info_requested', info_request = ${b.note}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: s.request_id, origin_tenant_id: s.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'information_requested', { question: b.note }, 'distributor');
          return { status: 'info_requested' };
        }
        await sql`update gulax_ins_shares set status = 'declined', decision_note = ${b.note}, updated_at = now() where id = ${id}`.execute(trx);
        await sql`update gulax_ins_quotes set status = 'withdrawn' where share_id = ${id} and status = 'open'`.execute(trx);
        await event(trx, { request_id: s.request_id, origin_tenant_id: s.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'declined', { reason: b.note }, null);
        return { status: 'declined' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/shares/:id/respond', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ answer: z.string().trim().min(2).max(4000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const s = (await sql<any>`select * from gulax_ins_shares where id = ${id} and origin_tenant_id = ${tenantId} for update`.execute(trx)).rows[0];
        if (!s) throw new HttpError(404, 'Not found');
        if (s.status !== 'info_requested') throw new HttpError(409, 'The insurer has not asked for anything');
        await sql`update gulax_ins_shares set status = 'received', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { request_id: s.request_id, origin_tenant_id: tenantId, provider_tenant_id: s.provider_tenant_id }, tenantId, request.user.sub, 'information_provided', { answer: b.answer }, 'insurer');
        return { status: 'received' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/shares/:id/quotes', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can quote');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ addons: z.array(z.string()).max(20).default([]), base_rate_pct: z.number().min(0).max(100).optional(),
        conditions: z.array(z.string().trim().min(3).max(300)).max(20).default([]), valid_days: z.number().int().min(1).max(90).optional() }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        await assertCapability(trx, tenantId, 'can_underwrite_insurance');
        const s = (await sql<any>`select * from gulax_ins_shares where id = ${id} and provider_tenant_id = ${tenantId} for update`.execute(trx)).rows[0];
        if (!s) throw new HttpError(404, 'Quote request not found');
        if (['declined', 'withdrawn', 'expired'].includes(s.status)) throw new HttpError(409, `This request is ${s.status}`);
        const r = await loadRequest(trx, tenantId, s.request_id);
        if (['withdrawn', 'expired'].includes(r.status)) throw new HttpError(409, `The distributor ${r.status} this request`);
        const p = productView((await sql<any>`select * from gulax_ins_products where id = ${s.product_id} and provider_tenant_id = ${tenantId}`.execute(trx)).rows[0]);
        const isDirectBuyer = r.application_mode === 'direct_business';
        const d = (await sql<any>`select commission_pct from gulax_ins_distributors where provider_tenant_id = ${tenantId} and distributor_tenant_id = ${s.origin_tenant_id} and status = 'active'`.execute(trx)).rows[0];
        if (!isDirectBuyer && !d) throw new HttpError(409, 'That workspace is no longer an authorised distributor');
        const commissionPct = isDirectBuyer ? 0 : d.commission_pct;
        // The quote binds the coverage terms of the version that was shared, even if a newer one is published since.
        const price = priceInsurance({ base_rate_pct: b.base_rate_pct ?? num(p.base_rate_pct), min_premium: num(p.min_premium), policy_fee: num(p.policy_fee), levy_pct: num(p.levy_pct),
          addons: p.addons }, num(r.sum_insured), b.addons);
        const coverStart = String(r.cover_start instanceof Date ? r.cover_start.toISOString().slice(0, 10) : r.cover_start).slice(0, 10);
        const last = (await sql<{ v: number }>`select coalesce(max(version), 0)::int as v from gulax_ins_quotes where share_id = ${id}`.execute(trx)).rows[0].v;
        await sql`update gulax_ins_quotes set status = 'superseded' where share_id = ${id} and status = 'open'`.execute(trx);
        const validUntil = new Date(Date.now() + (b.valid_days ?? p.quote_valid_days) * 86400000);
        const q = (await sql<any>`insert into gulax_ins_quotes (share_id, request_id, origin_tenant_id, provider_tenant_id, product_id, version, currency, sum_insured, cover_type, cover_start,
            cover_end, base_premium, addons, addons_premium, levy, policy_fee, total_payable, excess_pct, excess_min, limits, exclusions, terms_text, commission_pct, conditions, valid_until, created_by)
          values (${id}, ${r.id}, ${s.origin_tenant_id}, ${tenantId}, ${p.id}, ${last + 1}, ${p.currency}, ${r.sum_insured}, ${p.cover_type}, ${coverStart},
            ${addMonths(coverStart, p.term_months)}, ${price.base_premium}, ${JSON.stringify(price.addons)}, ${price.addons_premium}, ${price.levy}, ${price.policy_fee}, ${price.total_payable},
            ${p.excess_pct}, ${p.excess_min}, ${JSON.stringify(p.limits)}, ${p.exclusions}, ${p.terms_text}, ${commissionPct}, ${JSON.stringify(b.conditions)}, ${validUntil}, ${request.user.sub})
          returning *`.execute(trx)).rows[0];
        await sql`update gulax_ins_shares set status = 'quoted', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { request_id: r.id, origin_tenant_id: s.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, last ? 'quote_revised' : 'quoted',
          { version: q.version, total_payable: price.total_payable }, 'customer');
        return q;
      });
      reply.status(201);
      return { quote: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/quotes/:id/withdraw', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can withdraw a quote');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const q = (await sql<any>`select * from gulax_ins_quotes where id = ${id} and provider_tenant_id = ${tenantId} for update`.execute(trx)).rows[0];
        if (!q) throw new HttpError(404, 'Quote not found');
        if (q.status !== 'open') throw new HttpError(409, `This quote is ${q.status}`);
        await sql`update gulax_ins_quotes set status = 'withdrawn' where id = ${id}`.execute(trx);
        await event(trx, { request_id: q.request_id, origin_tenant_id: q.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'quote_withdrawn', { version: q.version }, null);
        return { status: 'withdrawn' };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Distributor: the customer accepts one specific quote version ──────────
  server.post('/quotes/:id/accept', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ version: z.number().int().min(1), customer_confirmed: z.literal(true), collector: z.enum(['insurer', 'distributor']), request_key: z.string().uuid() }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const peek = (await sql<any>`select request_id from gulax_ins_quotes where id = ${id} and origin_tenant_id = ${tenantId}`.execute(trx)).rows[0];
        if (!peek) throw new HttpError(404, 'Quote not found');
        // Lock the request first, then the quote: two acceptances queue instead of deadlocking.
        await sql`select id from gulax_ins_requests where id = ${peek.request_id} and origin_tenant_id = ${tenantId} for update`.execute(trx);
        const prior = (await sql<any>`select * from gulax_ins_bindings where request_id = ${peek.request_id} and quote_id = ${id} and stage = any(${LIVE_BINDING})`.execute(trx)).rows[0];
        if (prior) return { binding: prior, replayed: true };
        const r = await loadRequest(trx, tenantId, peek.request_id, 'origin');
        if (r.application_mode === 'direct_business' && !canBindBusiness(request)) throw new HttpError(403, 'Buying cover for the business needs a manager or finance');
        if (!['submitted', 'accepted'].includes(r.status)) throw new HttpError(409, `This request is ${r.status}`);
        const live = (await sql<any>`select id from gulax_ins_bindings where request_id = ${r.id} and stage = any(${LIVE_BINDING})`.execute(trx)).rows[0];
        if (live) throw new HttpError(409, 'A quote has already been accepted for this request');
        const q = (await sql<any>`select * from gulax_ins_quotes where id = ${id} for update`.execute(trx)).rows[0];
        if (q.version !== b.version) throw new HttpError(409, `The customer saw version ${b.version}; this quote is version ${q.version}`);
        if (q.status !== 'open') throw new HttpError(409, `This quote is ${q.status}`);
        if (new Date(q.valid_until) < new Date()) {
          await sql`update gulax_ins_quotes set status = 'expired' where id = ${id}`.execute(trx);
          throw new HttpError(409, 'This quote has expired; ask the insurer for a new one');
        }
        if (b.collector === 'distributor') {
          const d = (await sql<any>`select may_collect_premium from gulax_ins_distributors where provider_tenant_id = ${q.provider_tenant_id} and distributor_tenant_id = ${tenantId} and status = 'active'`.execute(trx)).rows[0];
          if (!d?.may_collect_premium) throw new HttpError(403, 'This insurer has not authorised you to collect premium');
        }
        const number = await nextNumber(trx, 'gulax_ins_bindings', 'binding_number', 'provider_tenant_id', q.provider_tenant_id, 'IB');
        const row = (await sql<any>`insert into gulax_ins_bindings (binding_number, request_id, quote_id, origin_tenant_id, provider_tenant_id, collector, premium_due, commission_pct, cover_start, cover_end)
          values (${number}, ${r.id}, ${q.id}, ${tenantId}, ${q.provider_tenant_id}, ${b.collector}, ${q.total_payable}, ${q.commission_pct}, ${q.cover_start}, ${q.cover_end}) returning *`.execute(trx)).rows[0];
        await sql`update gulax_ins_quotes set status = 'accepted' where id = ${id}`.execute(trx);
        await sql`update gulax_ins_requests set status = 'accepted', updated_at = now() where id = ${r.id}`.execute(trx);
        await event(trx, { request_id: r.id, origin_tenant_id: tenantId, provider_tenant_id: q.provider_tenant_id }, tenantId, request.user.sub, 'quote_accepted',
          { version: q.version, binding: number, total_payable: num(q.total_payable), collector: b.collector, request_key: b.request_key }, b.collector === 'insurer' ? 'insurer' : 'distributor');
        return { binding: row, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  // ── Binding: collection (tracked separately from cover) ───────────────────
  server.post('/bindings/:id/collect', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ amount: z.number().positive(), received_into: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100),
        received_on: day.optional(), exchange_rate: z.number().positive().optional(), request_key: z.string().min(8).max(120) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'either');
        const mine = g.collector === 'insurer' ? g.provider_tenant_id : g.origin_tenant_id;
        if (mine !== tenantId) throw new HttpError(403, `The ${g.collector} collects the premium on this policy`);
        const prior = (await sql<any>`select id from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (!prior) {
          if (!['accepted', 'bound', 'issued', 'delivered'].includes(g.stage)) throw new HttpError(409, `The policy is ${g.stage}; nothing more can be collected`);
          if (num(g.premium_collected) - num(g.premium_refunded) + b.amount > num(g.premium_due) + 0.005) throw new HttpError(409, `Only ${r2(num(g.premium_due) - num(g.premium_collected) + num(g.premium_refunded))} is outstanding`);
        }
        const into = await moneyAccount(trx, tenantId, b.received_into, 'The account the premium went into');
        const credit = g.collector === 'insurer' ? '4620' : '2190';
        const q = await quoteOf(trx, g);
        const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id,
          kind: 'premium_received', amount: b.amount, currency: q.currency, account_code: into, reference: b.reference, request_key: b.request_key, occurred_on: b.received_on,
          exchange_rate: b.exchange_rate, description: `Premium received: ${g.binding_number}`,
          legs: [{ code: into, debit: b.amount, description: `Premium ${g.binding_number}` }, { code: credit, credit: b.amount, description: credit === '2190' ? `Premium held for insurer: ${g.binding_number}` : `Premium ${g.binding_number}` }] });
        if (!m.replayed) {
          await sql`update gulax_ins_bindings set premium_collected = premium_collected + ${b.amount}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'premium_collected',
            { amount: b.amount, reference: b.reference }, g.stage === 'accepted' ? 'insurer' : null);
        }
        return { collection_status: await refreshCollection(trx, id), replayed: m.replayed };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Insurer: binding decision, recorded explicitly (manual insurers included) ─
  server.post('/bindings/:id/decide', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can bind cover');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ decision: z.enum(['bound', 'declined']), note: z.string().trim().min(3).max(2000), payment_terms: z.enum(['upfront', 'credit_terms']).default('upfront') }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'insurer');
        if (g.stage === b.decision) return { stage: g.stage, replayed: true };
        if (g.stage !== 'accepted') throw new HttpError(409, `The policy is ${g.stage}`);
        if (b.decision === 'bound' && b.payment_terms === 'upfront' && num(g.premium_collected) < num(g.premium_due) - 0.005)
          throw new HttpError(409, 'The premium has not been collected; collect it first or bind on credit terms');
        await sql`update gulax_ins_bindings set stage = ${b.decision}, payment_terms = ${b.payment_terms}, decision_note = ${b.note}, decided_at = now(), decided_by = ${request.user.sub},
          updated_at = now() where id = ${id}`.execute(trx);
        const status = await refreshCollection(trx, id);
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, b.decision,
          { note: b.note, payment_terms: b.payment_terms, recorded_by_hand: true }, b.decision === 'bound' ? 'insurer' : status === 'refund_due' ? (g.collector === 'insurer' ? 'insurer' : 'distributor') : null);
        return { stage: b.decision, collection_status: status };
      });
    } catch (e) { return send(reply, e); }
  });

  // Issuance and its failure arrive from staff or from the insurer's own system (callback_id). A
  // replayed callback is recognised by its id and changes nothing.
  server.post('/bindings/:id/issue', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can issue policies');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ policy_number: z.string().trim().min(3).max(60), certificate_ref: z.string().trim().min(3).max(200), callback_id: z.string().trim().min(3).max(120).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        if (b.callback_id) {
          const seen = (await sql<any>`select outcome from gulax_ins_callbacks where provider_tenant_id = ${tenantId} and callback_id = ${b.callback_id}`.execute(trx)).rows[0];
          if (seen) return { replayed: true, outcome: seen.outcome };
        }
        const g = await loadBinding(trx, tenantId, id, 'insurer');   // held until commit: a second issue waits here, then replays
        if (['issued', 'delivered'].includes(g.stage)) {
          if (b.callback_id) await sql`insert into gulax_ins_callbacks (provider_tenant_id, callback_id, binding_id, outcome, payload) values (${tenantId}, ${b.callback_id}, ${id}, 'duplicate', ${JSON.stringify(b)}) on conflict do nothing`.execute(trx);
          return { replayed: true, stage: g.stage, policy_number: g.policy_number };
        }
        if (g.stage !== 'bound') throw new HttpError(409, g.stage === 'accepted' ? 'Record the binding decision first' : `The policy is ${g.stage}`);
        const r = await loadRequest(trx, tenantId, g.request_id);
        const q = await quoteOf(trx, g);
        const prodLine = (await sql<any>`select line from gulax_ins_products where id = ${q.product_id}`.execute(trx)).rows[0]?.line ?? 'motor';
        const v = (await sql<any>`select display_name from gulax_ins_providers where provider_tenant_id = ${tenantId}`.execute(trx)).rows[0];
        // The policy goes in the insurer's own insurance book: holder, work header, policy.
        let holder = (await sql<any>`select id from customers where tenant_id = ${tenantId} and name = ${r.holder_name} and coalesce(phone,'') = ${r.holder_phone ?? ''} limit 1`.execute(trx)).rows[0];
        if (!holder) holder = (await sql<any>`insert into customers (tenant_id, name, phone, email) values (${tenantId}, ${r.holder_name}, ${r.holder_phone}, ${r.holder_email}) returning id`.execute(trx)).rows[0];
        const ref = `INS-${g.binding_number}`;
        let work = (await sql<any>`select id from finance_industry_work where tenant_id = ${tenantId} and reference = ${ref}`.execute(trx)).rows[0];
        if (!work) work = (await sql<any>`insert into finance_industry_work (tenant_id, industry, name, customer_id, currency, budget, specifications, reference, created_by, status)
          values (${tenantId}, 'insurance', ${`${prodLine} policy ${g.binding_number}: ${r.asset_description}`.slice(0, 200)}, ${holder.id}, ${q.currency}, ${q.total_payable},
            ${JSON.stringify({ source: 'gulax_insurance_market', binding_id: g.id, line: prodLine, asset: r.asset_description, asset_identifier: r.asset_identifier ?? '' })}, ${ref}, ${request.user.sub}, 'active') returning id`.execute(trx)).rows[0];
        return { prep: { g, r, q, holder: holder.id, work: work.id, insurer: v?.display_name ?? null, prodLine } };
      }).then(async res => {
        if (!('prep' in res)) return res;
        const { g, r, q, holder, work, insurer, prodLine } = res.prep as any;
        const find = () => withTenant(tenantId, async trx => (await sql<any>`select id, work_id from finance_insurance_policies where tenant_id = ${tenantId} and policy_number = ${b.policy_number}`.execute(trx)).rows[0]);
        let pol = await find();
        if (pol && pol.work_id !== work) throw new HttpError(409, `Policy number ${b.policy_number} is already used by another policy in your book`);
        if (!pol) {
          const finPolicyType = prodLine === 'garage_premises' || prodLine === 'tools_equipment' ? 'property'
            : prodLine === 'garage_liability' || prodLine === 'customer_custody' ? 'liability'
              : prodLine === 'marine' ? 'marine'
                : prodLine === 'motor' ? 'motor'
                  : 'other';
          try {
            await createPolicy(tenantId, request.user.sub, work, { policy_number: b.policy_number, policy_type: finPolicyType, holder_name: r.holder_name, holder_contact: r.holder_phone ?? undefined,
              coverage_start: String(q.cover_start).slice(0, 10), coverage_end: String(q.cover_end).slice(0, 10), sum_insured: num(q.sum_insured), premium_amount: num(q.total_payable),
              premium_frequency: 'annual', currency: q.currency, deductible: num(q.excess_min), underwriter_notes: `Gulax marketplace ${g.binding_number}, quote v${q.version}` });
          } catch (e) { if ((e as any)?.code !== '23505') throw e; }
          pol = await find();
        }
        return withTenant(tenantId, async trx => {
          const cur = await loadBinding(trx, tenantId, id, 'insurer');
          await sql`update finance_insurance_policies set status = 'active', customer_id = ${holder}, insurer_name = ${insurer}, cover_type = ${q.cover_type}, addons = ${JSON.stringify(q.addons)},
            updated_at = now() where tenant_id = ${tenantId} and id = ${pol.id} and status = 'draft'`.execute(trx);
          if (b.callback_id) await sql`insert into gulax_ins_callbacks (provider_tenant_id, callback_id, binding_id, outcome, payload) values (${tenantId}, ${b.callback_id}, ${id}, 'issued', ${JSON.stringify(b)}) on conflict do nothing`.execute(trx);
          if (cur.stage !== 'bound') return { replayed: true, stage: cur.stage, policy_number: cur.policy_number };
          await sql`update gulax_ins_bindings set stage = 'issued', policy_id = ${pol.id}, policy_number = ${b.policy_number}, certificate_ref = ${b.certificate_ref}, issued_at = now(),
            issuance_error = null, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'issued',
            { policy_number: b.policy_number, certificate_ref: b.certificate_ref }, 'distributor');
          return { stage: 'issued', policy_id: pol.id, policy_number: b.policy_number, replayed: false };
        });
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/bindings/:id/issuance-failed', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can record this');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ reason: z.string().trim().min(5).max(1000), callback_id: z.string().trim().min(3).max(120).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        if (b.callback_id) {
          const seen = (await sql<any>`select outcome from gulax_ins_callbacks where provider_tenant_id = ${tenantId} and callback_id = ${b.callback_id}`.execute(trx)).rows[0];
          if (seen) return { replayed: true, outcome: seen.outcome };
        }
        const g = await loadBinding(trx, tenantId, id, 'insurer');
        if (b.callback_id) await sql`insert into gulax_ins_callbacks (provider_tenant_id, callback_id, binding_id, outcome, payload) values (${tenantId}, ${b.callback_id}, ${id}, ${g.stage === 'bound' ? 'issuance_failed' : 'ignored'}, ${JSON.stringify(b)}) on conflict do nothing`.execute(trx);
        if (g.stage === 'issuance_failed') return { replayed: true, stage: g.stage };
        if (g.stage !== 'bound') throw new HttpError(409, `The policy is ${g.stage}`);
        await sql`update gulax_ins_bindings set stage = 'issuance_failed', issuance_error = ${b.reason}, updated_at = now() where id = ${id}`.execute(trx);
        const status = await refreshCollection(trx, id);
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'issuance_failed',
          { reason: b.reason, refund_due: status === 'refund_due' }, status === 'refund_due' ? (g.collector === 'insurer' ? 'insurer' : 'distributor') : 'distributor');
        return { stage: 'issuance_failed', collection_status: status };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/bindings/:id/deliver', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ channel: z.enum(['email', 'sms', 'whatsapp', 'in_person', 'portal']), note: z.string().trim().max(500).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'distributor');
        if (g.stage === 'delivered') return { stage: g.stage, replayed: true };
        if (g.stage !== 'issued') throw new HttpError(409, `The policy is ${g.stage}`);
        await sql`update gulax_ins_bindings set stage = 'delivered', delivered_at = now(), delivery_channel = ${b.channel}, updated_at = now() where id = ${id}`.execute(trx);
        await sql`update gulax_ins_requests set status = 'bound', updated_at = now() where id = ${g.request_id} and origin_tenant_id = ${tenantId}`.execute(trx);
        await event(trx, { request_id: g.request_id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'delivered', { channel: b.channel, note: b.note ?? null }, null);
        return { stage: 'delivered' };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Refunds: by whoever holds the premium ─────────────────────────────────
  server.post('/bindings/:id/refund', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ amount: z.number().positive(), paid_from: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100), paid_on: day.optional(),
        exchange_rate: z.number().positive().optional(), request_key: z.string().min(8).max(120) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'either');
        // Premium the distributor still holds is refunded by the distributor; once remitted (or if the
        // insurer collected it), by the insurer.
        const holder = g.collector === 'distributor' && num(g.premium_remitted) === 0 ? g.origin_tenant_id : g.provider_tenant_id;
        if (holder !== tenantId) throw new HttpError(403, `The ${holder === g.provider_tenant_id ? 'insurer' : 'distributor'} holds this premium and makes the refund`);
        const prior = (await sql<any>`select id from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (!prior) {
          const owed = await refundOwed(trx, g);
          if (b.amount > owed + 0.005) throw new HttpError(409, owed > 0 ? `Only ${owed} is owed back to the customer` : 'Nothing is owed back on this policy');
        }
        const from = await moneyAccount(trx, tenantId, b.paid_from, 'The account the refund is paid from');
        const debit = holder === g.origin_tenant_id ? '2190' : '4620';
        const q = await quoteOf(trx, g);
        const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id, kind: 'premium_refunded',
          amount: b.amount, currency: q.currency, account_code: from, reference: b.reference, request_key: b.request_key, occurred_on: b.paid_on, exchange_rate: b.exchange_rate,
          description: `Premium refunded: ${g.binding_number}`, legs: [{ code: debit, debit: b.amount, description: `Refund ${g.binding_number}` }, { code: from, credit: b.amount, description: `Refund paid: ${g.binding_number}` }] });
        if (!m.replayed) {
          await sql`update gulax_ins_bindings set premium_refunded = premium_refunded + ${b.amount}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'premium_refunded', { amount: b.amount, reference: b.reference }, null);
        }
        return { collection_status: await refreshCollection(trx, id), replayed: m.replayed };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Remittance and commission ─────────────────────────────────────────────
  server.post('/bindings/:id/remit', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ gross: z.number().positive(), paid_from: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100), paid_on: day.optional(),
        exchange_rate: z.number().positive().optional(), request_key: z.string().min(8).max(120) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'distributor');
        if (g.collector !== 'distributor') throw new HttpError(409, 'The insurer collected this premium; there is nothing to remit');
        const prior = (await sql<any>`select id from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (!prior) {
          if (!['issued', 'delivered'].includes(g.stage)) throw new HttpError(409, 'Remit only once the policy is issued');
          const held = r2(num(g.premium_collected) - num(g.premium_refunded) - num(g.premium_remitted));
          if (b.gross > held + 0.005) throw new HttpError(409, `You hold ${held} for this insurer`);
        }
        const commission = r2(b.gross * num(g.commission_pct) / 100);
        const net = r2(b.gross - commission);
        const from = await moneyAccount(trx, tenantId, b.paid_from, 'The account the remittance is paid from');
        const q = await quoteOf(trx, g);
        const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id, kind: 'remittance_sent',
          amount: b.gross, commission, currency: q.currency, account_code: from, reference: b.reference, request_key: b.request_key, occurred_on: b.paid_on, exchange_rate: b.exchange_rate,
          description: `Premium remitted to insurer: ${g.binding_number}`,
          legs: [{ code: '2190', debit: b.gross, description: `Premium held: ${g.binding_number}` }, { code: from, credit: net, description: `Remitted net: ${g.binding_number}` },
            ...(commission > 0 ? [{ code: '4630', credit: commission, description: `Commission retained: ${g.binding_number}` }] : [])] });
        if (!m.replayed) {
          await sql`update gulax_ins_bindings set premium_remitted = premium_remitted + ${b.gross}, commission_settled = commission_settled + ${commission}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: g.request_id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'premium_remitted',
            { gross: b.gross, commission, net, reference: b.reference, money_id: m.row.id }, 'insurer');
        }
        return { remittance: m.row, net, commission, replayed: m.replayed };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/money/:id/acknowledge', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ account: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100), on: day.optional(), exchange_rate: z.number().positive().optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const sent = (await sql<any>`select * from gulax_ins_money where id = ${id} and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId})`.execute(trx)).rows[0];
        if (!sent) throw new HttpError(404, 'Payment not found');
        const g = await loadBinding(trx, tenantId, sent.binding_id, 'either');
        const acct = await moneyAccount(trx, tenantId, b.account, 'The account the money went into or came from');
        if (sent.kind === 'premium_received') {
          // A business that bought its own cover puts the premium it paid in its own books.
          const mode = (await sql<any>`select application_mode from gulax_ins_requests where id = ${g.request_id}`.execute(trx)).rows[0]?.application_mode;
          if (mode !== 'direct_business' || g.origin_tenant_id !== tenantId) throw new HttpError(409, 'Only a business that bought its own cover records the premium it paid');
          if (!canBindBusiness(request)) throw new HttpError(403, 'Recording the premium needs a manager or finance');
          const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: g.id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id, kind: 'premium_paid',
            amount: num(sent.amount), currency: sent.currency, account_code: acct, reference: b.reference, request_key: `ack-${sent.id}`, occurred_on: b.on, exchange_rate: b.exchange_rate,
            description: `Insurance premium paid: ${g.binding_number}`,
            legs: [{ code: '5740', debit: num(sent.amount), description: `Insurance ${g.binding_number}` }, { code: acct, credit: num(sent.amount), description: `Premium ${g.binding_number}` }] });
          return { money: m.row, replayed: m.replayed };
        }
        if (sent.kind === 'remittance_sent') {
          // The insurer's side of a distributor remittance: gross premium, less the commission the distributor kept.
          if (g.provider_tenant_id !== tenantId) throw new HttpError(403, 'Only the insurer acknowledges a remittance');
          const gross = num(sent.amount), commission = num(sent.commission), net = r2(gross - commission);
          const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: g.id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId, kind: 'remittance_received',
            amount: gross, commission, currency: sent.currency, account_code: acct, reference: b.reference, request_key: `ack-${sent.id}`, occurred_on: b.on, exchange_rate: b.exchange_rate,
            description: `Premium remittance received: ${g.binding_number}`,
            legs: [{ code: acct, debit: net, description: `Remittance ${g.binding_number}` }, ...(commission > 0 ? [{ code: '5720', debit: commission, description: `Commission ${g.binding_number}` }] : []),
              { code: '4620', credit: gross, description: `Premium ${g.binding_number}` }] });
          if (!m.replayed) await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'remittance_received', { gross, net, reference: b.reference }, null);
          return { money: m.row, replayed: m.replayed };
        }
        if (sent.kind === 'commission_paid') {
          if (g.origin_tenant_id !== tenantId) throw new HttpError(403, 'Only the distributor acknowledges its commission');
          const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: g.id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id, kind: 'commission_received',
            amount: num(sent.amount), currency: sent.currency, account_code: acct, reference: b.reference, request_key: `ack-${sent.id}`, occurred_on: b.on, exchange_rate: b.exchange_rate,
            description: `Insurance commission received: ${g.binding_number}`,
            legs: [{ code: acct, debit: num(sent.amount), description: `Commission ${g.binding_number}` }, { code: '4630', credit: num(sent.amount), description: `Commission ${g.binding_number}` }] });
          return { money: m.row, replayed: m.replayed };
        }
        throw new HttpError(409, 'Only a premium, a remittance or a commission payment is recorded by the other side');
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/bindings/:id/pay-commission', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Paying commission needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ paid_from: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100), paid_on: day.optional(),
        exchange_rate: z.number().positive().optional(), request_key: z.string().min(8).max(120) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'insurer');
        if (g.collector !== 'insurer') throw new HttpError(409, 'The distributor kept its commission from the remittance');
        const prior = (await sql<any>`select * from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        const owed = r2((num(g.premium_collected) - num(g.premium_refunded)) * num(g.commission_pct) / 100 - num(g.commission_settled));
        const amount = prior ? num(prior.amount) : owed;
        if (!prior && (!['issued', 'delivered'].includes(g.stage) || owed <= 0.005)) throw new HttpError(409, 'No commission is owed on this policy');
        const from = await moneyAccount(trx, tenantId, b.paid_from, 'The account the commission is paid from');
        const q = await quoteOf(trx, g);
        const m = await recordMoney(trx, tenantId, request.user.sub, { binding_id: id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId, kind: 'commission_paid',
          amount, currency: q.currency, account_code: from, reference: b.reference, request_key: b.request_key, occurred_on: b.paid_on, exchange_rate: b.exchange_rate,
          description: `Insurance commission paid: ${g.binding_number}`, legs: [{ code: '5720', debit: amount, description: `Commission ${g.binding_number}` }, { code: from, credit: amount, description: `Commission paid: ${g.binding_number}` }] });
        if (!m.replayed) {
          await sql`update gulax_ins_bindings set commission_settled = commission_settled + ${amount}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'commission_paid', { amount, reference: b.reference, money_id: m.row.id }, 'distributor');
        }
        return { money: m.row, replayed: m.replayed };
      });
    } catch (e) { return send(reply, e); }
  });

  // Commission clawback on cancellation / pro-rata return
  server.post('/bindings/:id/clawback-commission', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Recording commission clawback needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({
        amount: z.number().positive().optional(),
        account_code: z.string().regex(/^\d{4}$/).optional(),
        reference: z.string().trim().min(3).max(100),
        occurred_on: day.optional(),
        exchange_rate: z.number().positive().optional(),
        request_key: z.string().min(8).max(120),
      }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'either');
        const prior = (await sql<any>`select * from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (prior) return { money: prior, replayed: true };
        const due = r2(num(g.commission_clawback_due) - num(g.commission_clawed_back));
        const amount = b.amount ?? due;
        if (due <= 0.005 || amount > due + 0.005) throw new HttpError(409, `Clawback due is ${due}; cannot claw back ${amount}`);
        const acc = await moneyAccount(trx, tenantId, b.account_code, 'The account commission clawback settles through');
        const q = await quoteOf(trx, g);
        const legs = tenantId === g.provider_tenant_id
          ? [{ code: acc, debit: amount, description: `Commission clawback recovered: ${g.binding_number}` }, { code: '5720', credit: amount, description: `Commission reversal: ${g.binding_number}` }]
          : [{ code: '4630', debit: amount, description: `Commission clawback returned: ${g.binding_number}` }, { code: acc, credit: amount, description: `Commission clawback paid: ${g.binding_number}` }];
        const m = await recordMoney(trx, tenantId, request.user.sub, {
          binding_id: id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id,
          kind: 'commission_clawback', amount, currency: q.currency, account_code: acc, reference: b.reference,
          request_key: b.request_key, occurred_on: b.occurred_on, exchange_rate: b.exchange_rate,
          description: `Commission clawback: ${g.binding_number}`, legs,
        });
        await sql`update gulax_ins_bindings set commission_clawed_back = commission_clawed_back + ${amount}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'commission_clawed_back', { amount, reference: b.reference }, null);
        return { money: m.row, commission_clawed_back: r2(num(g.commission_clawed_back) + amount), replayed: false };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Endorsements, cancellation, lapse, renewal ────────────────────────────
  server.post('/bindings/:id/endorsements', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ kind: z.enum(['amendment', 'cancellation']), effective_date: day, changes: z.record(z.string(), z.unknown()).default({}), note: z.string().trim().min(3).max(1000) }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'either');
        if (!['issued', 'delivered'].includes(g.stage)) throw new HttpError(409, `Only a policy in force can be changed (this one is ${g.stage})`);
        const s = (k: any) => String(k instanceof Date ? k.toISOString() : k).slice(0, 10);
        if (b.effective_date < s(g.cover_start) || b.effective_date > s(g.cover_end)) throw new HttpError(400, 'The change must take effect within the cover period');
        const open = (await sql<any>`select id from gulax_ins_endorsements where binding_id = ${id} and status = 'requested'`.execute(trx)).rows[0];
        if (open) throw new HttpError(409, 'A change is already waiting for the insurer');
        const seq = (await sql<{ n: number }>`select coalesce(max(seq), 0)::int + 1 as n from gulax_ins_endorsements where binding_id = ${id}`.execute(trx)).rows[0].n;
        const row = (await sql<any>`insert into gulax_ins_endorsements (binding_id, origin_tenant_id, provider_tenant_id, seq, kind, effective_date, changes, requested_by_tenant, note)
          values (${id}, ${g.origin_tenant_id}, ${g.provider_tenant_id}, ${seq}, ${b.kind}, ${b.effective_date}, ${JSON.stringify(b.changes)}, ${tenantId}, ${b.note}) returning *`.execute(trx)).rows[0];
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, `${b.kind}_requested`,
          { seq, effective_date: b.effective_date, changes: b.changes }, 'insurer');
        return row;
      });
      reply.status(201);
      return { endorsement: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/endorsements/:id/decide', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can endorse a policy');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ decision: z.enum(['approved', 'declined']), premium_delta: z.number().optional(), note: z.string().trim().min(3).max(1000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const e = (await sql<any>`select * from gulax_ins_endorsements where id = ${id} and provider_tenant_id = ${tenantId}`.execute(trx)).rows[0];
        if (!e) throw new HttpError(404, 'Change not found');
        const g = await loadBinding(trx, tenantId, e.binding_id, 'insurer');
        const cur = (await sql<any>`select * from gulax_ins_endorsements where id = ${id} for update`.execute(trx)).rows[0];
        if (cur.status !== 'requested') return { status: cur.status, replayed: true };
        let delta = 0;
        if (b.decision === 'approved') {
          if (e.kind === 'cancellation') {
            const q = await quoteOf(trx, g);
            const s = (k: any) => String(k instanceof Date ? k.toISOString() : k).slice(0, 10);
            // Refund only what was actually paid for: pro-rata unused risk premium, capped at net premium received.
            const pro = cancellationRefund({ base_premium: num(q.base_premium), addons_premium: num(q.addons_premium), cover_start: s(q.cover_start), cover_end: s(q.cover_end) }, s(e.effective_date));
            delta = -Math.min(pro, r2(num(g.premium_collected) - num(g.premium_refunded)));
          } else delta = r2(b.premium_delta ?? 0);
        }
        await sql`update gulax_ins_endorsements set status = ${b.decision}, premium_delta = ${delta}, decided_by = ${request.user.sub}, decided_at = now(),
          note = coalesce(note, '') || ${` | insurer: ${b.note}`} where id = ${id}`.execute(trx);
        if (b.decision === 'approved') {
          if (e.kind === 'cancellation') {
            const netCollected = Math.max(1, num(g.premium_collected) - num(g.premium_refunded));
            const earnedCommPortion = Math.min(1, Math.max(0, Math.abs(delta) / netCollected));
            const clawbackDue = r2(Math.max(0, num(g.commission_settled) * earnedCommPortion - num(g.commission_clawed_back)));
            await sql`update gulax_ins_bindings set stage = 'cancelled', cancelled_at = now(), cancelled_reason = ${b.note},
              commission_clawback_due = ${clawbackDue}, updated_at = now() where id = ${g.id}`.execute(trx);
            if (g.policy_id) await sql`update finance_insurance_policies set status = 'cancelled', updated_at = now() where tenant_id = ${tenantId} and id = ${g.policy_id}`.execute(trx);
          } else if (delta > 0) {
            await sql`update gulax_ins_bindings set premium_due = premium_due + ${delta}, updated_at = now() where id = ${g.id}`.execute(trx);
          }
        }
        const status = await refreshCollection(trx, g.id);
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, `${e.kind}_${b.decision}`,
          { seq: e.seq, premium_delta: delta, note: b.note }, status === 'refund_due' ? (g.collector === 'distributor' && num(g.premium_remitted) === 0 ? 'distributor' : 'insurer') : delta > 0 ? 'customer' : null);
        return { status: b.decision, premium_delta: delta, collection_status: status };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/bindings/:id/lapse', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only underwriting staff can lapse a policy');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(3).max(1000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'insurer');
        if (g.stage === 'lapsed') return { stage: g.stage, replayed: true };
        if (!['issued', 'delivered'].includes(g.stage) || g.payment_terms !== 'credit_terms') throw new HttpError(409, 'Only a policy bound on credit terms can lapse for non-payment');
        if (num(g.premium_collected) >= num(g.premium_due) - 0.005) throw new HttpError(409, 'The premium has been paid');
        await sql`update gulax_ins_bindings set stage = 'lapsed', cancelled_at = now(), cancelled_reason = ${b.note}, updated_at = now() where id = ${id}`.execute(trx);
        if (g.policy_id) await sql`update finance_insurance_policies set status = 'lapsed', updated_at = now() where tenant_id = ${tenantId} and id = ${g.policy_id}`.execute(trx);
        await event(trx, { request_id: g.request_id, origin_tenant_id: g.origin_tenant_id, provider_tenant_id: tenantId }, tenantId, request.user.sub, 'lapsed', { note: b.note }, null);
        return { stage: 'lapsed' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/bindings/:id/renew', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ sum_insured: z.number().positive().optional(), request_key: z.string().uuid() }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const replay = (await sql<any>`select * from gulax_ins_requests where origin_tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (replay) return { request: replay, replayed: true };
        const g = await loadBinding(trx, tenantId, id, 'distributor');
        if (!['issued', 'delivered'].includes(g.stage)) throw new HttpError(409, `A ${g.stage} policy can't be renewed; ask for a new quote instead`);
        if (g.renewed_by_request_id) throw new HttpError(409, 'A renewal has already been started for this policy');
        const end = String(g.cover_end instanceof Date ? g.cover_end.toISOString() : g.cover_end).slice(0, 10);
        if (addDays(today(), 60) < end) throw new HttpError(409, 'Renewal opens 60 days before the cover ends');
        const r = await loadRequest(trx, tenantId, g.request_id, 'origin');
        const number = await nextNumber(trx, 'gulax_ins_requests', 'request_number', 'origin_tenant_id', tenantId, 'IQ');
        const start = end < today() ? today() : addDays(end, 1);
        const row = (await sql<any>`insert into gulax_ins_requests (origin_tenant_id, request_number, source, customer_id, holder_name, holder_phone, holder_email, holder_id_number,
            asset_id, asset_class, asset_description, asset_identifier, asset_year, use_type, sum_insured, currency, cover_type, cover_start, finance_application_id, interested_party,
            renewal_of_binding_id, request_key, created_by)
          values (${tenantId}, ${number}, 'renewal', ${r.customer_id}, ${r.holder_name}, ${r.holder_phone}, ${r.holder_email}, ${r.holder_id_number}, ${r.asset_id}, ${r.asset_class},
            ${r.asset_description}, ${r.asset_identifier}, ${r.asset_year}, ${r.use_type}, ${b.sum_insured ?? r.sum_insured}, ${r.currency}, ${r.cover_type}, ${start},
            ${r.finance_application_id}, ${r.interested_party}, ${g.id}, ${b.request_key}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
        await sql`update gulax_ins_bindings set renewed_by_request_id = ${row.id}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { request_id: g.request_id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'renewal_started', { renewal_request: number }, 'distributor');
        await event(trx, { request_id: row.id, origin_tenant_id: tenantId }, tenantId, request.user.sub, 'request_drafted', { source: 'renewal', renews: g.binding_number }, 'distributor');
        return { request: row, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  // ── Combined journey: the issued policy satisfies a financing agreement ────
  server.post('/bindings/:id/finance-agreement', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ agreement_id: uuid }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadBinding(trx, tenantId, id, 'distributor');
        if (!['issued', 'delivered'].includes(g.stage)) throw new HttpError(409, 'Only an issued policy can satisfy the lender');
        const r = await loadRequest(trx, tenantId, g.request_id, 'origin');
        const a = (await sql<any>`select * from gulax_finance_agreements where id = ${b.agreement_id} and origin_tenant_id = ${tenantId} for update`.execute(trx)).rows[0];
        if (!a) throw new HttpError(404, 'Financing agreement not found');
        if (r.finance_application_id !== a.application_id) throw new HttpError(409, 'This policy was not quoted for that financed purchase');
        if (!['contracted', 'conditions_met'].includes(a.stage)) throw new HttpError(409, `The agreement is ${a.stage}`);
        const lender = (await sql<any>`select display_name from gulax_finance_providers where provider_tenant_id = ${a.provider_tenant_id}`.execute(trx)).rows[0];
        if (!r.interested_party || (lender && r.interested_party !== lender.display_name)) throw new HttpError(409, 'The policy must name the lender as interested party');
        const v = (await sql<any>`select display_name from gulax_ins_providers where provider_tenant_id = ${g.provider_tenant_id}`.execute(trx)).rows[0];
        const end = String(g.cover_end instanceof Date ? g.cover_end.toISOString() : g.cover_end).slice(0, 10);
        const evidence = { kind: 'policy', binding_id: g.id, insurer: v?.display_name ?? 'insurer', policy_number: g.policy_number, valid_to: end, lender_noted: true };
        await sql`update gulax_finance_agreements set insurance_evidence = ${JSON.stringify(evidence)}, insurance_confirmed_at = now(), insurance_binding_id = ${g.id}, updated_at = now() where id = ${a.id}`.execute(trx);
        await trx.insertInto('gulax_finance_events' as any).values({ application_id: a.application_id, origin_tenant_id: tenantId, provider_tenant_id: a.provider_tenant_id,
          actor_tenant_id: tenantId, actor_id: request.user.sub, kind: 'insurance_recorded', detail: JSON.stringify({ insurer: evidence.insurer, policy_number: g.policy_number, kind: 'policy' }), next_actor: 'lender' }).execute();
        await event(trx, { request_id: g.request_id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id }, tenantId, request.user.sub, 'attached_to_finance', { agreement: a.agreement_number }, null);
        return { agreement_id: a.id, insurance_evidence: evidence };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Claims ────────────────────────────────────────────────────────────────
  server.post('/bindings/:id/claims', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ incident_date: day, incident_type: z.enum(['collision', 'theft', 'fire', 'flood', 'glass', 'vandalism', 'third_party', 'storm', 'accidental_damage', 'equipment_breakdown', 'injury', 'business_interruption', 'other']), description: z.string().trim().min(10).max(4000),
        location: z.string().trim().max(200).optional(), police_ref: z.string().trim().max(100).optional(), claimed_amount: z.number().positive(),
        workshop_workspace: z.string().trim().min(2).max(100).optional(), request_key: z.string().uuid() }).parse(request.body);
      const tenantId = T(request);
      let workshop = tenantId;
      if (b.workshop_workspace) {
        const w = await dbPlatform.selectFrom('tenants').select(['id']).where('slug', '=', b.workshop_workspace).executeTakeFirst();
        if (!w) throw new HttpError(404, 'No workshop workspace with that address');
        workshop = w.id;
      }
      const out = await withTenant(tenantId, async trx => {
        const replay = (await sql<any>`select * from gulax_ins_claims where origin_tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (replay) return { claim: replay, replayed: true };
        const g = await loadBinding(trx, tenantId, id, 'distributor');
        if (!['issued', 'delivered', 'cancelled', 'lapsed'].includes(g.stage) || !g.policy_id) throw new HttpError(409, 'There is no issued policy to claim against');
        const s = (k: any) => String(k instanceof Date ? k.toISOString() : k).slice(0, 10);
        const coverEnd = g.cancelled_at && ['cancelled', 'lapsed'].includes(g.stage) ? s(g.cancelled_at) : s(g.cover_end);
        if (b.incident_date < s(g.cover_start) || b.incident_date > coverEnd) throw new HttpError(409, `The incident date is outside the cover (${s(g.cover_start)} to ${coverEnd})`);
        if (b.incident_date > today()) throw new HttpError(400, 'The incident date is in the future');
        const number = await nextNumber(trx, 'gulax_ins_claims', 'claim_ref', 'provider_tenant_id', g.provider_tenant_id, 'CL');
        // What the repairing workshop may know about the policy: no premium, commission or identity documents.
        const snap = (await sql<any>`select b.binding_number, b.policy_number, b.cover_start, b.cover_end, q.holder_name, q.holder_phone, q.asset_description, q.asset_identifier,
            qu.excess_pct, qu.excess_min, qu.cover_type, qu.currency, v.display_name as insurer_name
          from gulax_ins_bindings b join gulax_ins_requests q on q.id = b.request_id join gulax_ins_quotes qu on qu.id = b.quote_id
          left join gulax_ins_providers v on v.provider_tenant_id = b.provider_tenant_id where b.id = ${id}`.execute(trx)).rows[0];
        const row = (await sql<any>`insert into gulax_ins_claims (claim_ref, binding_id, origin_tenant_id, provider_tenant_id, workshop_tenant_id, incident_date, incident_type, description,
            location, police_ref, claimed_amount, request_key, created_by, policy_snapshot)
          values (${number}, ${id}, ${tenantId}, ${g.provider_tenant_id}, ${workshop}, ${b.incident_date}, ${b.incident_type}, ${b.description}, ${b.location ?? null}, ${b.police_ref ?? null},
            ${b.claimed_amount}, ${b.request_key}, ${request.user.sub}, ${JSON.stringify(snap ?? {})}) returning *`.execute(trx)).rows[0];
        await event(trx, { claim_id: row.id, origin_tenant_id: tenantId, provider_tenant_id: g.provider_tenant_id, workshop_tenant_id: workshop }, tenantId, request.user.sub, 'claim_reported',
          { claim_ref: number, claimed_amount: b.claimed_amount, incident_type: b.incident_type }, 'insurer');
        return { claim: row, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  server.get('/claims', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        claims: (await sql<any>`select c.*, c.policy_snapshot ->> 'binding_number' as binding_number, c.policy_snapshot ->> 'policy_number' as policy_number,
            c.policy_snapshot ->> 'holder_name' as holder_name, c.policy_snapshot ->> 'asset_description' as asset_description, c.policy_snapshot ->> 'insurer_name' as insurer_name,
            case when c.provider_tenant_id = ${tenantId} then 'insurer' when c.workshop_tenant_id = ${tenantId} and c.origin_tenant_id <> ${tenantId} then 'workshop' else 'distributor' end as my_role
          from gulax_ins_claims c
          where c.origin_tenant_id = ${tenantId} or c.provider_tenant_id = ${tenantId} or c.workshop_tenant_id = ${tenantId} order by c.created_at desc limit 200`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  server.get('/claims/:id', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = (await sql<any>`select * from gulax_ins_claims where id = ${id} and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId} or workshop_tenant_id = ${tenantId})`.execute(trx)).rows[0];
        if (!c) throw new HttpError(404, 'Claim not found');
        // Everyone, the workshop included, sees the policy facts copied at intake; never the commercial terms.
        const policy = typeof c.policy_snapshot === 'string' ? JSON.parse(c.policy_snapshot) : c.policy_snapshot;
        const documents = (await sql<any>`select id, kind, file_name, file_ref, owner_tenant_id, created_at from gulax_ins_documents where claim_id = ${id} order by created_at`.execute(trx)).rows;
        const money = (await sql<any>`select id, kind, amount, currency, reference, occurred_on, recorded_by_tenant from gulax_ins_money where claim_id = ${id} order by created_at`.execute(trx)).rows;
        const events = (await sql<any>`select kind, detail, next_actor, actor_tenant_id, created_at from gulax_ins_events where claim_id = ${id} order by created_at`.execute(trx)).rows;
        const role = c.provider_tenant_id === tenantId ? 'insurer' : c.workshop_tenant_id === tenantId && c.origin_tenant_id !== tenantId ? 'workshop' : 'distributor';
        return { claim: c, role, is_workshop: c.workshop_tenant_id === tenantId, policy, documents, money, events, reconciliation: claimReconciliation(c) };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/documents', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ kind: z.enum(DOC_KINDS), file_name: z.string().trim().min(1).max(200), file_ref: z.string().trim().min(1).max(300) }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'any');
        if (['closed', 'withdrawn'].includes(c.status)) throw new HttpError(409, `This claim is ${c.status}`);
        const d = (await sql<any>`insert into gulax_ins_documents (claim_id, owner_tenant_id, origin_tenant_id, provider_tenant_id, kind, file_name, file_ref, uploaded_by)
          values (${id}, ${tenantId}, ${c.origin_tenant_id}, ${c.provider_tenant_id}, ${b.kind}, ${b.file_name}, ${b.file_ref}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
        if (c.status === 'evidence_requested' && tenantId !== c.provider_tenant_id) await sql`update gulax_ins_claims set status = 'reported', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub,
          'evidence_added', { kind: b.kind, file_name: b.file_name }, tenantId === c.provider_tenant_id ? null : 'insurer');
        return d;
      });
      reply.status(201);
      return { document: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/request-evidence', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only claims staff can ask for evidence');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(5).max(2000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'insurer');
        if (!['reported', 'assessing', 'evidence_requested'].includes(c.status)) throw new HttpError(409, `This claim is ${c.status}`);
        await sql`update gulax_ins_claims set status = 'evidence_requested', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'evidence_requested', { note: b.note }, 'distributor');
        return { status: 'evidence_requested' };
      });
    } catch (e) { return send(reply, e); }
  });

  // Assessment registers the claim in the insurer's own claims book (fileClaim: cover window and
  // cumulative exposure against the sum insured are checked there).
  server.post('/claims/:id/assess', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only claims staff can record an assessment');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ assessor_name: z.string().trim().min(2).max(200), assessed_amount: z.number().positive(), note: z.string().trim().min(5).max(4000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'insurer');
        if (!['reported', 'assessing', 'evidence_requested'].includes(c.status)) throw new HttpError(409, `This claim is ${c.status}`);
        const g = (await sql<any>`select policy_id from gulax_ins_bindings where id = ${c.binding_id}`.execute(trx)).rows[0];
        let bookId = c.insurer_claim_id as string | null;
        if (!bookId) {
          const found = (await sql<any>`select id from finance_insurance_claims where tenant_id = ${tenantId} and claim_number = ${c.claim_ref}`.execute(trx)).rows[0];
          bookId = found?.id ?? (await fileClaim(tenantId, request.user.sub, g.policy_id, { claim_number: c.claim_ref, incident_date: String(c.incident_date instanceof Date ? c.incident_date.toISOString() : c.incident_date).slice(0, 10),
            description: c.description, claim_amount: num(c.claimed_amount) }).catch(async (e: any) => {
            if (e?.code === '23505') return (await withTenant(tenantId, t2 => sql<any>`select id from finance_insurance_claims where tenant_id = ${tenantId} and claim_number = ${c.claim_ref}`.execute(t2))).rows[0];
            throw e;
          }))?.id;
          await sql`update finance_insurance_claims set status = 'investigating', updated_at = now() where tenant_id = ${tenantId} and id = ${bookId} and status = 'reported'`.execute(trx);
        }
        await sql`update gulax_ins_claims set status = 'assessing', insurer_claim_id = ${bookId}, assessor_name = ${b.assessor_name}, assessed_amount = ${b.assessed_amount},
          assessment_note = ${b.note}, assessed_at = now(), updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'assessed',
          { assessor: b.assessor_name, assessed_amount: b.assessed_amount }, 'insurer');
        return { status: 'assessing', insurer_claim_id: bookId };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/decide', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only claims staff can decide a claim');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ decision: z.enum(['authorised', 'denied']), approved_amount: z.number().positive().optional(), authorisation_ref: z.string().trim().min(3).max(100).optional(),
        settlement_basis: z.enum(['repair', 'cash']).default('repair'),
        reason: z.string().trim().min(5).max(2000).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'insurer');
        if (c.status === b.decision) return { status: c.status, replayed: true };
        if (c.status !== 'assessing') throw new HttpError(409, c.status === 'reported' ? 'Record the assessment first' : `This claim is ${c.status}`);
        if (b.decision === 'denied') {
          if (!b.reason) throw new HttpError(400, 'Give the reason for denial');
          await adjudicateClaim(tenantId, request.user.sub, c.insurer_claim_id, 'denied', undefined, b.reason).catch(e => { if (!/already adjudicated/i.test(String(e?.message))) throw e; });
          await sql`update gulax_ins_claims set status = 'denied', denial_reason = ${b.reason}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'denied', { reason: b.reason }, 'distributor');
          return { status: 'denied' };
        }
        if (!b.approved_amount || !b.authorisation_ref) throw new HttpError(400, 'Give the approved amount and the authorisation reference');
        if (b.approved_amount > num(c.claimed_amount)) throw new HttpError(400, 'The approval can\'t exceed the amount claimed');
        const q = (await sql<any>`select qu.excess_pct, qu.excess_min from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id where b.id = ${c.binding_id}`.execute(trx)).rows[0];
        const excess = claimExcess(b.approved_amount, num(q.excess_pct), num(q.excess_min));
        const payable = r2(b.approved_amount - excess);
        const cash = b.settlement_basis === 'cash';
        if (cash) {
          if (payable <= 0) throw new HttpError(409, `The excess (${excess}) covers the whole approved amount; deny the claim instead`);
          // Cash goes to the policyholder. A distributor's customer is not a workspace here, so it can't confirm receipt.
          const mode = (await sql<any>`select r.application_mode from gulax_ins_bindings b join gulax_ins_requests r on r.id = b.request_id where b.id = ${c.binding_id}`.execute(trx)).rows[0]?.application_mode;
          if (mode !== 'direct_business') throw new HttpError(409, 'Cash settlement is for a business that bought its own cover; this claim is settled through the repair');
        }
        await adjudicateClaim(tenantId, request.user.sub, c.insurer_claim_id, 'approved', b.approved_amount).catch(e => { if (!/already adjudicated/i.test(String(e?.message))) throw e; });
        // The marketplace excess (percentage with a minimum) is the policy's own; record it in the book too.
        await sql`update finance_insurance_claims set deductible_applied = ${excess}, net_payable_amount = ${payable}, updated_at = now() where tenant_id = ${tenantId} and id = ${c.insurer_claim_id}`.execute(trx);
        await sql`update gulax_ins_claims set status = 'authorised', approved_amount = ${b.approved_amount}, excess_amount = ${excess}, insurer_payable = ${payable}, customer_payable = ${cash ? 0 : excess},
          settlement_basis = ${b.settlement_basis}, authorised_at = now(), authorisation_ref = ${b.authorisation_ref}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, cash ? 'cash_settlement_authorised' : 'repair_authorised',
          { approved_amount: b.approved_amount, excess, insurer_payable: payable, authorisation_ref: b.authorisation_ref }, cash ? 'insurer' : 'workshop');
        return { status: 'authorised', settlement_basis: b.settlement_basis, approved_amount: b.approved_amount, excess, insurer_payable: payable };
      });
    } catch (e) { return send(reply, e); }
  });

  // Workshop: the repair is an ordinary job card in the workshop's own Gulax (it becomes part of
  // the vehicle's service history), and the bill an ordinary invoice in its own FinOps.
  server.post('/claims/:id/repair', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ job_card_id: uuid }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'workshop');
        if (c.status === 'in_repair' && c.job_card_id === b.job_card_id) return { status: c.status, replayed: true };
        if (c.settlement_basis === 'cash') throw new HttpError(409, 'This claim is settled in cash; there is no repair to link');
        if (c.status !== 'authorised') throw new HttpError(409, c.status === 'assessing' || c.status === 'reported' ? 'Wait for the insurer to authorise the repair' : `This claim is ${c.status}`);
        const jc = (await sql<any>`select id from finance_job_cards where tenant_id = ${tenantId} and id = ${b.job_card_id}`.execute(trx)).rows[0];
        if (!jc) throw new HttpError(404, 'Job card not found in your workshop');
        await sql`update gulax_ins_claims set status = 'in_repair', job_card_id = ${b.job_card_id}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: tenantId }, tenantId, request.user.sub, 'repair_started', { job_card_id: b.job_card_id }, 'workshop');
        return { status: 'in_repair' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/invoice', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ invoice_id: uuid }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'workshop');
        if (c.status === 'invoiced' && c.repair_invoice_id === b.invoice_id) return { status: c.status, replayed: true };
        if (c.status !== 'in_repair') throw new HttpError(409, c.status === 'authorised' ? 'Link the job card first' : `This claim is ${c.status}`);
        const inv = await trx.selectFrom('sales_invoices').selectAll().where('tenant_id', '=', tenantId).where('id', '=', b.invoice_id).executeTakeFirst() as any;
        if (!inv) throw new HttpError(404, 'Invoice not found in your workspace');
        const lines = await trx.selectFrom('sales_invoice_lines').selectAll().where('invoice_id', '=', b.invoice_id).execute();
        const total = r2(invoiceGrandTotal(lines as any, inv.currency, Number(inv.exchange_rate) || 1));
        // Payer allocation: the insurer pays the approved repair less the excess; the customer pays the
        // excess plus anything billed above the approval.
        const covered = Math.min(total, num(c.approved_amount));
        const insurerShare = r2(Math.max(0, covered - num(c.excess_amount)));
        const customerShare = r2(total - insurerShare);
        await sql`update gulax_ins_claims set status = 'invoiced', repair_invoice_id = ${b.invoice_id}, invoiced_amount = ${total}, insurer_payable = ${insurerShare},
          customer_payable = ${customerShare}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: tenantId }, tenantId, request.user.sub, 'repair_invoiced',
          { invoiced: total, insurer_share: insurerShare, customer_share: customerShare }, 'insurer');
        return { status: 'invoiced', invoiced: total, insurer_share: insurerShare, customer_share: customerShare };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/pay', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Paying a claim needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({
        paid_from: z.string().regex(/^\d{4}$/).optional(),
        reference: z.string().trim().min(3).max(100),
        paid_on: day.optional(),
        amount: z.number().positive().optional(),
        settlement_kind: z.enum(['interim', 'final']).default('final'),
        exchange_rate: z.number().positive().optional(),
        request_key: z.string().min(8).max(120),
      }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'insurer');
        const prior = (await sql<any>`select * from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (prior) return { money: prior, replayed: true };
        const cash = c.settlement_basis === 'cash';
        const allowedStatuses = cash ? ['authorised'] : b.settlement_kind === 'interim' ? ['authorised', 'in_repair', 'invoiced'] : ['invoiced'];
        if (!allowedStatuses.includes(c.status)) {
          throw new HttpError(409, b.settlement_kind === 'final' && c.status === 'in_repair' ? 'Wait for the workshop\'s invoice' : `This claim is ${c.status}`);
        }
        const remaining = r2(num(c.insurer_payable) - num(c.insurer_paid_out));
        if (remaining <= 0.005) throw new HttpError(409, 'This claim has already been paid in full');
        const amount = b.amount !== undefined ? r2(b.amount) : remaining;
        if (amount <= 0 || amount > remaining + 0.005) throw new HttpError(409, `Only ${remaining} remains payable by the insurer`);
        const from = await moneyAccount(trx, tenantId, b.paid_from, 'The account the claim is paid from');
        const ccy = (await sql<any>`select qu.currency from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id where b.id = ${c.binding_id}`.execute(trx)).rows[0].currency;
        const kindTag = b.settlement_kind === 'interim' && amount < remaining - 0.005 ? 'claim_interim_paid' : 'claim_final_paid';
        const m = await recordMoney(trx, tenantId, request.user.sub, {
          claim_id: id, binding_id: c.binding_id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId,
          kind: kindTag, amount, currency: ccy, account_code: from, reference: b.reference,
          request_key: b.request_key, occurred_on: b.paid_on, exchange_rate: b.exchange_rate,
          description: `Claim ${b.settlement_kind} payout: ${c.claim_ref}`,
          legs: [{ code: '5730', debit: amount, description: `Claim ${c.claim_ref} (${b.settlement_kind})` }, { code: from, credit: amount, description: `Claim paid to ${cash ? 'policyholder' : 'workshop'}: ${c.claim_ref}` }],
        });
        const newPaidOut = r2(num(c.insurer_paid_out) + amount);
        await sql`update gulax_ins_claims set insurer_paid_out = ${newPaidOut}, updated_at = now() where id = ${id}`.execute(trx);
        if (newPaidOut >= num(c.insurer_payable) - 0.005 && (cash || c.status === 'invoiced')) {
          await sql`update finance_insurance_claims set status = 'settled', settlement_date = ${b.paid_on ?? today()}, updated_at = now() where tenant_id = ${tenantId} and id = ${c.insurer_claim_id}`.execute(trx);
        }
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, kindTag,
          { amount, settlement_kind: b.settlement_kind, total_paid_out: newPaidOut, reference: b.reference, money_id: m.row.id }, cash ? 'customer' : 'workshop');
        return { money: m.row, settlement_kind: b.settlement_kind, insurer_paid_out: newPaidOut, remaining: r2(num(c.insurer_payable) - newPaidOut), replayed: m.replayed };
      });
    } catch (e) { return send(reply, e); }
  });

  // Workshop records what actually arrived against its repair invoice, from the insurer and from the customer.
  server.post('/claims/:id/receive', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ payer: z.enum(['insurer', 'customer']), amount: z.number().positive(), received_into: z.string().regex(/^\d{4}$/).optional(), reference: z.string().trim().min(3).max(100),
        received_on: day.optional(), exchange_rate: z.number().positive().optional(), request_key: z.string().min(8).max(120) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'any');
        if (tenantId !== (c.settlement_basis === 'cash' ? c.origin_tenant_id : c.workshop_tenant_id)) throw new HttpError(404, 'Claim not found');
        const prior = (await sql<any>`select * from gulax_ins_money where recorded_by_tenant = ${tenantId} and request_key = ${b.request_key}`.execute(trx)).rows[0];
        if (prior) return { money: prior, replayed: true, status: c.status };
        if (c.settlement_basis === 'cash') {
          if (!canBindBusiness(request)) throw new HttpError(403, 'Recording claim money needs a manager or finance');
          if (b.payer !== 'insurer') throw new HttpError(409, 'Only the insurer pays on a cash settlement');
          if (!['authorised', 'disputed'].includes(c.status)) throw new HttpError(409, `This claim is ${c.status}`);
          const paid = r2(num(c.insurer_paid_out) - num(c.insurer_settled));
          if (b.amount > paid + 0.005) throw new HttpError(409, `The insurer has recorded ${paid} paid and not yet confirmed`);
          const acct = await moneyAccount(trx, tenantId, b.received_into, 'The account the payment went into');
          const cur = (await sql<any>`select qu.currency from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id where b.id = ${c.binding_id}`.execute(trx)).rows[0].currency;
          const m = await recordMoney(trx, tenantId, request.user.sub, { claim_id: id, binding_id: c.binding_id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id,
            kind: 'claim_received', amount: b.amount, currency: cur, account_code: acct, reference: b.reference, request_key: b.request_key, occurred_on: b.received_on, exchange_rate: b.exchange_rate,
            description: `Insurance claim received: ${c.claim_ref}`,
            legs: [{ code: acct, debit: b.amount, description: `Claim ${c.claim_ref}` }, { code: '4640', credit: b.amount, description: `Claim ${c.claim_ref}` }] });
          const received = r2(num(c.insurer_settled) + b.amount);
          const done = received >= num(c.insurer_payable) - 0.005;
          await sql`update gulax_ins_claims set insurer_settled = ${received}, status = ${done ? 'settled' : c.status}, updated_at = now() where id = ${id}`.execute(trx);
          await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub,
            'insurer_payment_received', { amount: b.amount, reference: b.reference }, 'insurer');
          return { money: m.row, status: done ? 'settled' : c.status };
        }
        if (!['invoiced', 'disputed'].includes(c.status)) throw new HttpError(409, `This claim is ${c.status}`);
        const due = b.payer === 'insurer' ? r2(num(c.insurer_payable) - num(c.insurer_settled)) : r2(num(c.customer_payable) - num(c.customer_settled));
        if (b.amount > due + 0.005) throw new HttpError(409, `Only ${due} is due from the ${b.payer}`);
        const into = await moneyAccount(trx, tenantId, b.received_into, 'The account the payment went into');
        const pay = await recordInvoicePayment(trx, tenantId, c.repair_invoice_id, { amount: b.amount, method: b.payer === 'insurer' ? 'insurer_claim_settlement' : 'customer_excess',
          paymentDate: b.received_on ?? today(), note: `Claim ${c.claim_ref}: ${b.payer} (${b.reference})`, requestKey: `ins-claim-${b.request_key}`, actorId: request.user.sub,
          actorName: 'Gulax insurance', debitAccount: into } as any);
        if (pay.outcome !== 'recorded' && pay.outcome !== 'replayed') throw new HttpError(409, `The invoice payment was refused (${pay.outcome})`);
        const ccy = (await sql<any>`select currency from sales_invoices where id = ${c.repair_invoice_id}`.execute(trx)).rows[0].currency;
        const m = await recordMoney(trx, tenantId, request.user.sub, { claim_id: id, binding_id: c.binding_id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id,
          kind: b.payer === 'insurer' ? 'claim_received' : 'excess_received', amount: b.amount, currency: ccy, account_code: into, reference: b.reference, request_key: b.request_key,
          occurred_on: b.received_on, invoice_id: c.repair_invoice_id, legs: null, description: `Claim ${c.claim_ref} receipt` });   // the invoice payment above carries the ledger entry
        const col = b.payer === 'insurer' ? sql`insurer_settled` : sql`customer_settled`;
        await sql`update gulax_ins_claims set ${col} = ${col} + ${b.amount}, updated_at = now() where id = ${id}`.execute(trx);
        const cur = (await sql<any>`select * from gulax_ins_claims where id = ${id}`.execute(trx)).rows[0];
        const settled = num(cur.insurer_settled) >= num(cur.insurer_payable) - 0.005 && num(cur.customer_settled) >= num(cur.customer_payable) - 0.005;
        if (settled) await sql`update gulax_ins_claims set status = 'settled', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: tenantId }, tenantId, request.user.sub,
          b.payer === 'insurer' ? 'insurer_payment_received' : 'customer_payment_received', { amount: b.amount, reference: b.reference }, settled ? 'insurer' : null);
        return { money: m.row, status: settled ? 'settled' : cur.status, invoice_status: pay.outcome === 'recorded' ? pay.status : undefined };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/dispute', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(10).max(4000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'any');
        if (!['authorised', 'in_repair', 'invoiced', 'denied', 'settled'].includes(c.status)) throw new HttpError(409, `A ${c.status} claim can't be disputed`);
        await sql`update gulax_ins_claims set status = 'disputed', dispute_note = ${b.note}, updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'disputed',
          { note: b.note, previous_status: c.status }, 'insurer');
        return { status: 'disputed' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/close', async (request, reply) => {
    try {
      if (!canUnderwrite(request)) throw new HttpError(403, 'Only claims staff can close a claim');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(5).max(2000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'insurer');
        if (c.status === 'closed') return { status: 'closed', replayed: true };
        if (!['settled', 'denied', 'disputed'].includes(c.status)) throw new HttpError(409, 'Settle or decide the claim before closing it');
        if (c.status === 'disputed' && num(c.insurer_payable) - num(c.insurer_settled) > 0.005 && c.approved_amount != null)
          throw new HttpError(409, 'The insurer\'s share is still unpaid; pay it or record the resolution before closing');
        await sql`update gulax_ins_claims set status = 'closed', closed_at = now(), updated_at = now() where id = ${id}`.execute(trx);
        if (c.insurer_claim_id) await sql`update finance_insurance_claims set status = 'closed', updated_at = now() where tenant_id = ${tenantId} and id = ${c.insurer_claim_id} and status in ('settled','denied','approved')`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: c.origin_tenant_id, provider_tenant_id: tenantId, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'closed', { note: b.note }, null);
        return { status: 'closed' };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/claims/:id/withdraw', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const c = await loadClaim(trx, tenantId, id, 'distributor');
        if (c.status === 'withdrawn') return { status: c.status, replayed: true };
        if (!['reported', 'evidence_requested', 'assessing'].includes(c.status)) throw new HttpError(409, `A ${c.status} claim can't be withdrawn`);
        await sql`update gulax_ins_claims set status = 'withdrawn', updated_at = now() where id = ${id}`.execute(trx);
        await event(trx, { claim_id: id, origin_tenant_id: tenantId, provider_tenant_id: c.provider_tenant_id, workshop_tenant_id: c.workshop_tenant_id }, tenantId, request.user.sub, 'withdrawn', { reason: b.reason }, null);
        return { status: 'withdrawn' };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Reports, from the money ledger and each workspace's own journals ──────
  server.get('/reports', async (request, reply) => {
    try {
      const q = z.object({ from: day.optional(), to: day.optional() }).parse(request.query);
      const from = q.from ?? '1900-01-01', to = q.to ?? '2999-12-31';
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const flows = (await sql<any>`select kind, currency, count(*)::int as n, sum(amount)::float8 as amount, sum(commission)::float8 as commission from gulax_ins_money
          where recorded_by_tenant = ${tenantId} and occurred_on between ${from} and ${to} group by kind, currency order by kind`.execute(trx)).rows;
        const written = (await sql<any>`select b.collector, qu.currency, count(*)::int as policies, sum(b.premium_due)::float8 as premium,
            sum(b.premium_collected - b.premium_refunded)::float8 as net_collected, sum(b.premium_remitted)::float8 as remitted, sum(b.commission_settled)::float8 as commission_settled
          from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id
          where b.provider_tenant_id = ${tenantId} and b.issued_at::date between ${from} and ${to} group by b.collector, qu.currency`.execute(trx)).rows;
        const sold = (await sql<any>`select qu.currency, count(*)::int as policies, sum(b.premium_due)::float8 as premium,
            sum(round((b.premium_collected - b.premium_refunded) * b.commission_pct / 100, 2))::float8 as commission_earned,
            sum(case when b.collector = 'distributor' then b.premium_collected - b.premium_refunded - b.premium_remitted else 0 end)::float8 as premium_held_for_insurers
          from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id
          where b.origin_tenant_id = ${tenantId} and b.issued_at::date between ${from} and ${to} group by qu.currency`.execute(trx)).rows;
        const remittanceDue = (await sql<any>`select t.name as distributor, qu.currency, sum(b.premium_collected - b.premium_refunded - b.premium_remitted)::float8 as outstanding
          from gulax_ins_bindings b join gulax_ins_quotes qu on qu.id = b.quote_id join tenants t on t.id = b.origin_tenant_id
          where b.provider_tenant_id = ${tenantId} and b.collector = 'distributor' and b.premium_collected - b.premium_refunded - b.premium_remitted > 0.005
          group by t.name, qu.currency`.execute(trx)).rows;
        const refundsOwed = [];
        for (const b of (await sql<any>`select * from gulax_ins_bindings where (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId}) and collection_status = 'refund_due'`.execute(trx)).rows)
          refundsOwed.push({ binding_number: b.binding_number, owed: await refundOwed(trx, b), holder: b.collector === 'distributor' && num(b.premium_remitted) === 0 ? 'distributor' : 'insurer' });
        const claims = (await sql<any>`select status, count(*)::int as n, coalesce(sum(claimed_amount),0)::float8 as claimed, coalesce(sum(approved_amount),0)::float8 as approved,
            coalesce(sum(excess_amount),0)::float8 as excess, coalesce(sum(insurer_payable),0)::float8 as insurer_payable, coalesce(sum(insurer_settled),0)::float8 as insurer_settled,
            coalesce(sum(customer_payable),0)::float8 as customer_payable, coalesce(sum(customer_settled),0)::float8 as customer_settled
          from gulax_ins_claims where (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId} or workshop_tenant_id = ${tenantId})
            and created_at::date between ${from} and ${to} group by status order by status`.execute(trx)).rows;
        // Reconciliation: every money row this workspace recorded must have its journal, and each
        // journal must carry exactly the amount recorded (in the transaction currency).
        const unposted = (await sql<any>`select m.id, m.kind, m.amount, m.reference from gulax_ins_money m where m.recorded_by_tenant = ${tenantId} and m.journal_id is null
          and m.kind not in ('claim_received','excess_received')`.execute(trx)).rows;
        const mismatched = (await sql<any>`select m.id, m.kind, m.amount::float8, j.debits::float8 from gulax_ins_money m
          join lateral (select sum(l.debit) as debits from journal_lines l where l.journal_entry_id = m.journal_id) j on true
          where m.recorded_by_tenant = ${tenantId} and m.journal_id is not null
            and abs(j.debits - m.amount * coalesce((select exchange_rate from journal_lines where journal_entry_id = m.journal_id limit 1), 1)) > 0.05`.execute(trx)).rows;
        const accounts = (await sql<any>`select a.code, a.name, coalesce(sum(l.debit - l.credit), 0)::float8 as balance from chart_of_accounts a
          left join journal_lines l on l.account_id = a.id left join journal_entries e on e.id = l.journal_entry_id and e.tenant_id = ${tenantId}
          where a.tenant_id = ${tenantId} and a.code in ('2190','4620','4630','5720','5730') and (l.id is null or e.id is not null) group by a.code, a.name order by a.code`.execute(trx)).rows;
        return { period: { from: q.from ?? null, to: q.to ?? null }, as_insurer: { written, remittance_due: remittanceDue }, as_distributor: { sold }, flows, refunds_owed: refundsOwed, claims,
          ledger: { accounts, unposted_movements: unposted, mismatched_journals: mismatched, reconciled: unposted.length === 0 && mismatched.length === 0 } };
      });
    } catch (e) { return send(reply, e); }
  });
}

/** Claimed, approved, excess, customer-payable and settled, and whether they agree. */
export function claimReconciliation(c: any) {
  const approved = c.approved_amount == null ? null : num(c.approved_amount);
  const excess = num(c.excess_amount), invoiced = c.invoiced_amount == null ? null : num(c.invoiced_amount);
  const insurerDue = num(c.insurer_payable), customerDue = num(c.customer_payable);
  const insurerOpen = r2(insurerDue - num(c.insurer_settled)), customerOpen = r2(customerDue - num(c.customer_settled));
  const issues: string[] = [];
  if (approved != null && approved > num(c.claimed_amount) + 0.005) issues.push('approved exceeds claimed');
  if (invoiced != null && Math.abs(insurerDue + customerDue - invoiced) > 0.01) issues.push('insurer and customer shares do not add up to the invoice');
  if (num(c.insurer_settled) > insurerDue + 0.005) issues.push('insurer paid more than its share');
  if (num(c.customer_settled) > customerDue + 0.005) issues.push('customer paid more than their share');
  return { claimed: num(c.claimed_amount), approved, excess, invoiced, insurer_payable: insurerDue, insurer_outstanding: insurerOpen,
    customer_payable: customerDue, customer_outstanding: customerOpen, balanced: issues.length === 0, issues };
}
