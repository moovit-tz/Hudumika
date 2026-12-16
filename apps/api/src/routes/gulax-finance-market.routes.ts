import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { dbPlatform, withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { assertCapability } from '../services/gulax-capability.service.js';
import { businessProfile } from '../services/gulax-business.service.js';
import { nextNumber } from '../services/gulax-numbering.service.js';
import { scheduleSummary } from '../lib/loan-schedule.js';
import { createLoan, disburseLoan } from '../services/industry-domains.service.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';
import { buildSalesSummary } from '../services/gulax-sales-summary.service.js';

/**
 * Vehicle financing marketplace, /v1/gulax/finance-market (brief §7, migration 990).
 * Design and party model: docs/gulax/FINANCE_MARKETPLACE.md.
 *
 * Every party is its own workspace. Shared rows carry both tenants and row-level security
 * shows them to exactly those two; every query here also filters on the caller's tenant.
 * The loan lives in the lender's own lending ledger (createLoan / disburseLoan, migration 961),
 * the sale in the dealer's own invoices. Nothing here moves money by itself: the lender records
 * its payout with the bank reference and the dealer records receipt against its sale invoice.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const canDecideCredit = (r: FastifyRequest) => [...MANAGE, 'FINANCE', 'LENDER'].includes(String(r.user.role));
/** Sales figures are the owner's business: managers and finance make, share and withdraw them. */
const canShareSales = (r: FastifyRequest) => [...MANAGE, 'FINANCE'].includes(String(r.user.role));
const uuid = z.string().uuid();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d => !Number.isNaN(Date.parse(d)), 'Give a real date');
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const r2 = (n: number) => Math.round(n * 100) / 100;
const n = (v: unknown) => (v == null ? null : Number(v));
const ASSET_CLASSES = ['car', 'motorcycle', 'three_wheeler', 'truck', 'bus', 'trailer', 'plant', 'generator', 'marine', 'aircraft', 'agricultural', 'compressor', 'premises', 'tools', 'workshop', 'inventory', 'other'] as const;
const FACILITY_KINDS = ['asset_purchase', 'equipment', 'repair', 'merchant_inventory', 'supplier_invoice', 'working_capital'] as const;
const DOC_KINDS = ['national_id', 'driving_licence', 'payslip', 'bank_statement', 'proforma_invoice', 'guarantor_id', 'insurance_certificate', 'deposit_receipt', 'other'] as const;
export const CONSENT_TEXT_VERSION = 'gulax-finance-consent-2026-12';

function send(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.status(e.statusCode).send({ error: e.message });
  const err = e as { name?: string; issues?: { message: string }[]; code?: string; statusCode?: number; message?: string };
  if (err?.name === 'ZodError') return reply.status(400).send({ error: err.issues?.[0]?.message ?? 'Invalid request' });
  if (err?.code === '23505') return reply.status(409).send({ error: 'This purchase already has a live funding agreement.' });
  if (typeof err?.statusCode === 'number' && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
  throw e;
}

async function event(trx: Trx, a: { id: string; origin_tenant_id: string }, providerTenantId: string | null, actorTenant: string, actor: string, kind: string,
  detail: Record<string, unknown>, nextActor: 'dealer' | 'lender' | 'customer' | null, requestKey: string | null = null) {
  await trx.insertInto('gulax_finance_events' as any).values({ application_id: a.id, origin_tenant_id: a.origin_tenant_id, provider_tenant_id: providerTenantId,
    actor_tenant_id: actorTenant, actor_id: actor, kind, detail: JSON.stringify(detail), next_actor: nextActor, request_key: requestKey }).execute();
}

/** Offer arithmetic from the same schedule the lender's ledger will use. */
export function priceOffer(p: { amount: number; term_months: number; rate_pct: number; rate_method: string; frequency: string; balloon: number;
  arrangement_fee_pct: number; arrangement_fee_fixed: number }) {
  const fees = r2(p.amount * (p.arrangement_fee_pct / 100) + p.arrangement_fee_fixed);
  const s = scheduleSummary({ principal: p.amount, interest_rate: p.rate_pct, term_months: p.term_months, interest_method: p.rate_method, frequency: p.frequency, balloon_amount: p.balloon }, fees);
  return { fees, instalment: s.instalment, final_instalment: s.final_instalment, instalment_count: s.instalment_count, total_interest: s.total_interest, total_repayment: s.total_repayment };
}

async function loadApp(trx: Trx, tenantId: string, id: string, as: 'origin' | 'any' = 'any') {
  // Explicit participation filter (RLS enforces the same): the dealer, or a lender it was sent to.
  const a = (as === 'origin'
    ? (await sql<any>`select * from gulax_finance_applications where id = ${id} and origin_tenant_id = ${tenantId}`.execute(trx)).rows[0]
    : (await sql<any>`select * from gulax_finance_applications a where a.id = ${id} and (a.origin_tenant_id = ${tenantId}
        or exists (select 1 from gulax_finance_shares s where s.application_id = a.id and s.provider_tenant_id = ${tenantId}))`.execute(trx)).rows[0]);
  if (!a) throw new HttpError(404, 'Application not found');
  return a;
}
async function loadShareForLender(trx: Trx, tenantId: string, id: string) {
  const s = await trx.selectFrom('gulax_finance_shares' as any).selectAll().where('id', '=', id).where('provider_tenant_id', '=', tenantId).forUpdate().executeTakeFirst() as any;
  if (!s) throw new HttpError(404, 'Application not found');
  return s;
}
async function loadAgreement(trx: Trx, tenantId: string, id: string, side: 'lender' | 'dealer' | 'either') {
  const g = await trx.selectFrom('gulax_finance_agreements' as any).selectAll().where('id', '=', id)
    .$call(q => side === 'lender' ? q.where('provider_tenant_id', '=', tenantId) : side === 'dealer' ? q.where('origin_tenant_id', '=', tenantId)
      : q.where(eb => eb.or([eb('provider_tenant_id', '=', tenantId), eb('origin_tenant_id', '=', tenantId)]))).forUpdate().executeTakeFirst() as any;
  if (!g) throw new HttpError(404, 'Agreement not found');
  return g;
}

// ── Platform: provider verification (SuperAdmin) ──────────────────────────────

export async function gulaxFinanceProviderAdminRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.post('/providers/:id/verify', async (request, reply) => {
    try {
      if (request.user.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only the platform verifies lenders');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ decision: z.enum(['verified', 'rejected']), note: z.string().trim().min(5).max(1000) }).parse(request.body);
      // Platform-level write on another tenant's profile: the narrow, audited dbPlatform use.
      const r = await dbPlatform.updateTable('gulax_finance_providers' as any).set({ verification_status: b.decision, verified_at: new Date(), verified_by: request.user.sub,
        verification_note: b.note, updated_at: new Date() }).where('id', '=', id).returning(['id', 'provider_tenant_id', 'verification_status']).executeTakeFirst() as any;
      if (!r) throw new HttpError(404, 'Provider not found');
      await dbPlatform.insertInto('staff_audit_log').values({ actor_user_id: request.user.sub, action: `gulax.finance.provider.${b.decision}`, target_type: 'gulax_finance_provider',
        target_id: id, tenant_id: r.provider_tenant_id, app_id: 'gulax', purpose: 'lender verification', outcome: 'ok', detail: JSON.stringify({ note: b.note }),
        ip_address: request.ip ?? null, request_id: String(request.id ?? '') || null }).execute();
      return { provider: r };
    } catch (e) { return send(reply, e); }
  });
  server.get('/providers', async (request, reply) => {
    try {
      if (request.user.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Platform only');
      return { providers: await dbPlatform.selectFrom('gulax_finance_providers' as any).selectAll().orderBy('created_at', 'desc').execute() };
    } catch (e) { return send(reply, e); }
  });
}

// ── Workspace routes ──────────────────────────────────────────────────────────

export async function gulaxFinanceMarketRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  // ── Lender: profile ─────────────────────────────────────────────────────────
  server.get('/provider', async (request, reply) => {
    try {
      return await withTenant(T(request), async trx => ({
        provider: await trx.selectFrom('gulax_finance_providers' as any).selectAll().where('provider_tenant_id', '=', T(request)).executeTakeFirst() ?? null,
      }));
    } catch (e) { return send(reply, e); }
  });

  server.put('/provider', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can set up lending');
      const b = z.object({ display_name: z.string().trim().min(2).max(200), kind: z.enum(['bank', 'microfinance', 'sacco', 'leasing', 'dealer_finance', 'other']),
        licence_ref: z.string().trim().max(120).optional(), jurisdictions: z.array(z.string().length(2)).max(20).default([]),
        contact_email: z.string().email().optional(), contact_phone: z.string().max(40).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const existing = await trx.selectFrom('gulax_finance_providers' as any).select(['id', 'verification_status', 'licence_ref']).where('provider_tenant_id', '=', tenantId).executeTakeFirst() as any;
        const vals = { display_name: b.display_name, kind: b.kind, licence_ref: b.licence_ref ?? null, jurisdictions: b.jurisdictions, contact_email: b.contact_email ?? null,
          contact_phone: b.contact_phone ?? null, updated_at: new Date() };
        const row = existing
          // Changing the licence after verification sends the profile back for review.
          // A changed licence goes back to the platform for verification (and out of the marketplace).
          ? await trx.updateTable('gulax_finance_providers' as any).set({ ...vals, ...(b.licence_ref !== undefined && b.licence_ref !== existing.licence_ref
              ? { verification_status: 'pending', status: 'draft' } : {}) })
            .where('provider_tenant_id', '=', tenantId).returningAll().executeTakeFirstOrThrow()
          : await trx.insertInto('gulax_finance_providers' as any).values({ ...vals, provider_tenant_id: tenantId, verification_status: 'pending', created_by: request.user.sub })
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
        const p = await trx.selectFrom('gulax_finance_providers' as any).selectAll().where('provider_tenant_id', '=', tenantId).executeTakeFirst() as any;
        if (!p) throw new HttpError(404, 'Set up your lender profile first');
        if (b.publish && p.verification_status !== 'verified') throw new HttpError(409, 'The platform has to verify your licence before you appear in the marketplace');
        return { provider: await trx.updateTable('gulax_finance_providers' as any).set({ status: b.publish ? 'published' : 'draft', updated_at: new Date() })
          .where('provider_tenant_id', '=', tenantId).returningAll().executeTakeFirstOrThrow() };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Lender: products (versioned; a published version is never edited) ───────
  const productBody = z.object({
    product_key: z.string().trim().regex(/^[a-z0-9-]{3,60}$/), name: z.string().trim().min(3).max(200), currency: z.string().length(3).toUpperCase(),
    min_amount: z.number().positive(), max_amount: z.number().positive(), min_term_months: z.number().int().min(1).max(360), max_term_months: z.number().int().min(1).max(360),
    rate_pct: z.number().min(0).max(200), rate_method: z.enum(['flat', 'reducing_balance']), arrangement_fee_pct: z.number().min(0).max(20).default(0),
    arrangement_fee_fixed: z.number().min(0).default(0), frequency: z.enum(['monthly', 'weekly']).default('monthly'), min_deposit_pct: z.number().min(0).max(90).default(0),
    max_balloon_pct: z.number().min(0).max(80).default(0), asset_classes: z.array(z.enum(ASSET_CLASSES)).min(1), insurance_required: z.boolean().default(true),
    guarantor_over: z.number().positive().optional(), required_documents: z.array(z.enum(DOC_KINDS)).default(['national_id']),
  });

  server.get('/products', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        products: await trx.selectFrom('gulax_finance_products' as any).selectAll().where('provider_tenant_id', '=', tenantId).orderBy('product_key').orderBy('version', 'desc').execute(),
      }));
    } catch (e) { return send(reply, e); }
  });

  server.post('/products', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can set lending terms');
      const b = productBody.parse(request.body);
      if (b.max_amount < b.min_amount || b.max_term_months < b.min_term_months) throw new HttpError(400, 'The maximum must not be below the minimum');
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const last = await trx.selectFrom('gulax_finance_products' as any).select(sql<number>`coalesce(max(version), 0)`.as('v')).where('provider_tenant_id', '=', tenantId)
          .where('product_key', '=', b.product_key).executeTakeFirst() as any;
        return trx.insertInto('gulax_finance_products' as any).values({ ...b, provider_tenant_id: tenantId, version: Number(last?.v ?? 0) + 1, guarantor_over: b.guarantor_over ?? null,
          status: 'draft', created_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
      });
      reply.status(201);
      return { product: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/products/:id/:action', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can publish or withdraw terms');
      const { id, action } = z.object({ id: uuid, action: z.enum(['publish', 'withdraw']) }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const p = await trx.selectFrom('gulax_finance_products' as any).selectAll().where('provider_tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst() as any;
        if (!p) throw new HttpError(404, 'Product not found');
        if (action === 'publish') {
          if (p.status !== 'draft') throw new HttpError(409, `This version is ${p.status}`);
          // Publishing a new version withdraws the previous published one of the same product.
          await trx.updateTable('gulax_finance_products' as any).set({ status: 'withdrawn', withdrawn_at: new Date() }).where('provider_tenant_id', '=', tenantId)
            .where('product_key', '=', p.product_key).where('status', '=', 'published').execute();
          return { product: await trx.updateTable('gulax_finance_products' as any).set({ status: 'published', published_at: new Date() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow() };
        }
        if (p.status !== 'published') throw new HttpError(409, 'Only a published version can be withdrawn');
        return { product: await trx.updateTable('gulax_finance_products' as any).set({ status: 'withdrawn', withdrawn_at: new Date() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow() };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Lender: which dealers may originate ─────────────────────────────────────
  server.post('/dealers', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Only a manager can authorise dealers');
      const b = z.object({ dealer_workspace: z.string().trim().min(2).max(100), max_amount: z.number().positive().optional(), currency: z.string().length(3).toUpperCase(),
        status: z.enum(['active', 'suspended', 'revoked']).default('active') }).parse(request.body);
      const tenantId = T(request);
      // The dealer shares its workspace address (slug) with the lender; that is the only lookup.
      const dealer = await dbPlatform.selectFrom('tenants').select(['id', 'name']).where('slug', '=', b.dealer_workspace).executeTakeFirst();
      if (!dealer || dealer.id === tenantId) throw new HttpError(404, 'No dealer workspace with that address');
      const out = await withTenant(tenantId, trx => trx.insertInto('gulax_finance_dealer_auths' as any).values({ provider_tenant_id: tenantId, dealer_tenant_id: dealer.id,
        status: b.status, max_amount: b.max_amount ?? null, currency: b.currency, granted_by: request.user.sub })
        .onConflict(oc => oc.columns(['provider_tenant_id', 'dealer_tenant_id']).doUpdateSet({ status: b.status, max_amount: b.max_amount ?? null, currency: b.currency, updated_at: new Date() }))
        .returningAll().executeTakeFirstOrThrow());
      reply.status(201);
      return { authorisation: { ...out, dealer_name: dealer.name } };
    } catch (e) { return send(reply, e); }
  });

  server.get('/dealers', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        authorisations: (await sql<any>`select d.*, t.name as dealer_name, v.display_name as lender_name from gulax_finance_dealer_auths d join tenants t on t.id = d.dealer_tenant_id left join gulax_finance_providers v on v.provider_tenant_id = d.provider_tenant_id
          where d.provider_tenant_id = ${tenantId} or d.dealer_tenant_id = ${tenantId} order by d.created_at desc`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  // ── Dealer: compare published terms for a vehicle ───────────────────────────
  server.get('/market', async (request, reply) => {
    try {
      const q = z.object({ asset_class: z.enum(ASSET_CLASSES), cash_price: z.coerce.number().positive(), deposit: z.coerce.number().min(0), term_months: z.coerce.number().int().min(1).max(360),
        currency: z.string().length(3).toUpperCase(), buying_for: z.enum(['business', 'customer']).optional() }).parse(request.query);
      if (q.deposit >= q.cash_price) throw new HttpError(400, 'The deposit must be less than the price');
      const tenantId = T(request);
      const amount = r2(q.cash_price - q.deposit);
      return await withTenant(tenantId, async trx => {
        // Any business may borrow for itself. Only a dealer sending a customer's purchase needs the lender's authorisation.
        const forCustomer = (q.buying_for ?? ((await businessProfile(trx, tenantId)).type === 'dealer' ? 'customer' : 'business')) === 'customer';
        const rows = (await sql<any>`select p.*, v.display_name as lender_name, v.kind as lender_kind, d.status as dealer_status, d.max_amount as dealer_limit
          from gulax_finance_products p
          join gulax_finance_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
          left join gulax_finance_dealer_auths d on d.provider_tenant_id = p.provider_tenant_id and d.dealer_tenant_id = ${tenantId}
          where p.status = 'published' and p.currency = ${q.currency} and ${q.asset_class} = any(p.asset_classes)
          order by p.rate_pct`.execute(trx)).rows;
        return {
          basis: 'Indicative terms from each lender\'s published product. Not an offer: a lender makes an offer only after reviewing an application.',
          amount_financed: amount,
          options: rows.map((p: any) => {
            const reasons: string[] = [];
            if (amount < Number(p.min_amount) || amount > Number(p.max_amount)) reasons.push(`lends ${Number(p.min_amount).toLocaleString()}–${Number(p.max_amount).toLocaleString()}`);
            if (q.term_months < p.min_term_months || q.term_months > p.max_term_months) reasons.push(`terms of ${p.min_term_months}–${p.max_term_months} months`);
            if ((q.deposit / q.cash_price) * 100 + 1e-9 < Number(p.min_deposit_pct)) reasons.push(`needs at least ${Number(p.min_deposit_pct)}% deposit`);
            if (!forCustomer) { /* open to every business */ }
            else if (p.dealer_status !== 'active') reasons.push('your workspace is not an authorised dealer for this lender');
            else if (p.dealer_limit != null && amount > Number(p.dealer_limit)) reasons.push(`above your dealer limit of ${Number(p.dealer_limit).toLocaleString()}`);
            const eligible = reasons.length === 0;
            const price = priceOffer({ amount, term_months: q.term_months, rate_pct: Number(p.rate_pct), rate_method: p.rate_method, frequency: p.frequency, balloon: 0,
              arrangement_fee_pct: Number(p.arrangement_fee_pct), arrangement_fee_fixed: Number(p.arrangement_fee_fixed) });
            return { product_id: p.id, product_key: p.product_key, version: p.version, lender: p.lender_name, lender_kind: p.lender_kind, name: p.name, currency: p.currency,
              rate_pct: Number(p.rate_pct), rate_method: p.rate_method, frequency: p.frequency, insurance_required: p.insurance_required,
              guarantor_required: p.guarantor_over != null && amount > Number(p.guarantor_over), required_documents: p.required_documents,
              eligible, not_eligible_because: reasons, indicative: { cash_price: q.cash_price, deposit: q.deposit, amount_financed: amount, term_months: q.term_months, ...price } };
          }),
        };
      });
    } catch (e) { return send(reply, e); }
  });

  /** The public shelf: every published product from a verified lender, for any Gulax business to browse. */
  server.get('/market/products', async (request, reply) => {
    try {
      const q = z.object({ q: z.string().trim().max(80).optional(), kind: z.string().max(30).optional(), asset_class: z.enum(ASSET_CLASSES).optional(),
        sort: z.enum(['rate', 'amount', 'newest']).default('rate'),
        // What the business needs: products that can do it come first, the rest stay visible after them.
        amount: z.coerce.number().positive().optional(), months: z.coerce.number().int().min(1).max(360).optional(), page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(50).default(6) }).parse(request.query);
      return await withTenant(T(request), async trx => {
        const rows = (await sql<any>`select p.id, p.product_key, p.version, p.name, p.currency, p.min_amount, p.max_amount, p.min_term_months, p.max_term_months, p.rate_pct, p.rate_method, p.frequency,
            p.arrangement_fee_pct, p.arrangement_fee_fixed, p.min_deposit_pct, p.asset_classes, p.insurance_required, p.guarantor_over, p.required_documents,
            v.display_name as lender, v.kind as lender_kind, v.licence_ref, v.contact_phone, v.contact_email, count(*) over()::int as total
          from gulax_finance_products p
          join gulax_finance_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
          where p.status = 'published'
            ${q.q ? sql`and (p.name ilike ${'%' + q.q + '%'} or v.display_name ilike ${'%' + q.q + '%'})` : sql``}
            ${q.kind ? sql`and v.kind = ${q.kind}` : sql``} ${q.asset_class ? sql`and ${q.asset_class} = any(p.asset_classes)` : sql``}
          order by (${q.amount ?? null}::numeric is null or ${q.amount ?? null}::numeric between p.min_amount and p.max_amount)
              and (${q.months ?? null}::int is null or ${q.months ?? null}::int between p.min_term_months and p.max_term_months) desc,
            ${q.sort === 'amount' ? sql`p.max_amount desc` : q.sort === 'newest' ? sql`p.published_at desc` : sql`p.rate_pct`}, p.id
          limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(trx)).rows;
        return { products: rows.map(({ total: _t, ...r }: any) => r), total: rows[0]?.total ?? 0, page: q.page, page_size: q.page_size };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Dealer & Business Borrower: applications ───────────────────────────────
  server.post('/applications', async (request, reply) => {
    try {
      const b = z.object({
        applicant_type: z.enum(['customer', 'tenant_business']).default('customer'),
        customer_id: uuid.optional(),
        asset_id: uuid.optional(),
        sales_summary_id: uuid.optional(),
        vehicle_description: z.string().trim().min(3).max(300).optional(),
        business_purpose: z.string().trim().min(3).max(300).optional(),
        vehicle_identifier: z.string().trim().max(80).optional(),
        asset_class: z.enum(ASSET_CLASSES),
        facility_kind: z.enum(FACILITY_KINDS).default('asset_purchase'),
        job_card_id: uuid.optional(),
        source_invoice_id: uuid.optional(),
        currency: z.string().length(3).toUpperCase(),
        cash_price: z.number().positive(),
        deposit: z.number().min(0),
        requested_term_months: z.number().int().min(1).max(360),
        applicant_id_number: z.string().trim().max(60).optional(),
        monthly_income: z.number().positive().optional(),
        employment: z.string().trim().max(200).optional(),
        guarantor_name: z.string().trim().max(200).optional(),
        guarantor_phone: z.string().trim().max(40).optional(),
        request_key: z.string().uuid(),
      }).parse(request.body);
      if ((b.applicant_type === 'tenant_business' || b.sales_summary_id) && !canShareSales(request)) throw new HttpError(403, 'Borrowing for the business needs a manager or finance');
      if (b.deposit >= b.cash_price) throw new HttpError(400, 'The deposit must be less than the price');
      const description = b.vehicle_description ?? b.business_purpose;
      if (!description) throw new HttpError(400, 'Provide a vehicle description or business financing purpose');
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        await assertCapability(trx, tenantId, 'can_apply_finance');
        const again = await trx.selectFrom('gulax_finance_applications' as any).select(['id', 'application_number', 'facility_kind']).where('origin_tenant_id', '=', tenantId).where('request_key', '=', b.request_key).executeTakeFirst() as any;
        if (again) return { ...again, replayed: true };

        let customerId: string | null = null;
        let applicantName = '';
        let applicantPhone: string | null = null;
        let applicantEmail: string | null = null;

        if (b.applicant_type === 'tenant_business') {
          const tRow = (await sql<{ name: string }>`select name from tenants where id = ${tenantId}::uuid`.execute(trx)).rows[0];
          applicantName = tRow?.name ?? 'Tenant Business';
          applicantEmail = request.user.email ?? null;
        } else {
          if (!b.customer_id) throw new HttpError(400, 'customer_id is required for customer applications');
          const c = await trx.selectFrom('customers').select(['id', 'name', 'phone', 'email']).where('tenant_id', '=', tenantId).where('id', '=', b.customer_id).executeTakeFirst();
          if (!c) throw new HttpError(404, 'Customer not found');
          customerId = c.id;
          applicantName = c.name;
          applicantPhone = (c as any).phone ?? null;
          applicantEmail = (c as any).email ?? null;
        }

        if (b.sales_summary_id) {
          const sum = (await sql<any>`select id from gulax_finance_sales_summaries where tenant_id = ${tenantId}::uuid and id = ${b.sales_summary_id}::uuid`.execute(trx)).rows[0];
          if (!sum) throw new HttpError(404, 'Verified sales summary not found in your workspace');
        }
        if (b.asset_id) {
          const asset = (await sql<any>`select id from gulax_assets where tenant_id = ${tenantId} and id = ${b.asset_id}`.execute(trx)).rows[0];
          if (!asset) throw new HttpError(404, 'Asset not found');
        }
        if (b.job_card_id) {
          const jc = (await sql<any>`select id from finance_job_cards where tenant_id = ${tenantId} and id = ${b.job_card_id}`.execute(trx)).rows[0];
          if (!jc) throw new HttpError(404, 'Job card not found in your workspace');
        }
        if (b.source_invoice_id) {
          const si = (await sql<any>`select id from sales_invoices where tenant_id = ${tenantId} and id = ${b.source_invoice_id}`.execute(trx)).rows[0];
          if (!si) throw new HttpError(404, 'Source invoice not found in your workspace');
          // Prevent repeat financing of the same invoice
          const dupInv = (await sql<any>`
            select id from gulax_finance_applications
            where origin_tenant_id = ${tenantId}::uuid and source_invoice_id = ${b.source_invoice_id}::uuid
              and status not in ('withdrawn', 'expired', 'declined')
            limit 1
          `.execute(trx)).rows[0];
          if (dupInv) throw new HttpError(409, 'This invoice already has an active financing application');
        }
        const number = await nextNumber(trx, 'gulax_finance_applications', 'application_number', 'origin_tenant_id', tenantId, 'FA');
        const a = await trx.insertInto('gulax_finance_applications' as any).values({
          origin_tenant_id: tenantId, application_number: number, applicant_type: b.applicant_type,
          customer_id: customerId, sales_summary_id: b.sales_summary_id ?? null,
          applicant_name: applicantName, applicant_phone: applicantPhone, applicant_email: applicantEmail,
          applicant_id_number: b.applicant_id_number ?? null, asset_id: b.asset_id ?? null,
          vehicle_description: description, vehicle_identifier: b.vehicle_identifier ?? null, asset_class: b.asset_class,
          facility_kind: b.facility_kind, job_card_id: b.job_card_id ?? null, source_invoice_id: b.source_invoice_id ?? null,
          seller_tenant_id: tenantId, currency: b.currency,
          cash_price: b.cash_price, deposit: b.deposit, requested_amount: r2(b.cash_price - b.deposit), requested_term_months: b.requested_term_months, monthly_income: b.monthly_income ?? null,
          employment: b.employment ?? null, guarantor_name: b.guarantor_name ?? null, guarantor_phone: b.guarantor_phone ?? null, request_key: b.request_key, created_by: request.user.sub,
        }).returning(['id', 'application_number', 'origin_tenant_id', 'facility_kind', 'applicant_type']).executeTakeFirstOrThrow() as any;
        await event(trx, a, null, tenantId, request.user.sub, 'application_drafted', { vehicle: description, facility_kind: b.facility_kind, applicant_type: b.applicant_type }, 'customer');
        return { id: a.id, application_number: a.application_number, facility_kind: a.facility_kind, applicant_type: a.applicant_type, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  server.post('/applications/:id/documents', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ kind: z.enum(DOC_KINDS), file_name: z.string().trim().min(1).max(200), file_ref: z.string().trim().min(3).max(300) }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const a = await loadApp(trx, tenantId, id, 'origin');
        if (['withdrawn', 'expired', 'closed'].includes(a.status)) throw new HttpError(409, `This application is ${a.status}`);
        return trx.insertInto('gulax_finance_documents' as any).values({ application_id: id, origin_tenant_id: tenantId, kind: b.kind, file_name: b.file_name, file_ref: b.file_ref,
          uploaded_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
      });
      reply.status(201);
      return { document: out };
    } catch (e) { return send(reply, e); }
  });

  /**
   * Submit with the customer's consent: which lenders (products) may see it, and which documents
   * each may read. Only lenders that have authorised this dealer are reachable.
   */
  server.post('/applications/:id/submit', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ consent: z.object({ text_version: z.literal(CONSENT_TEXT_VERSION), customer_agreed: z.literal(true) }),
        lenders: z.array(z.object({ product_id: uuid, document_kinds: z.array(z.enum(DOC_KINDS)).default([]) })).min(1).max(8) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const a = await loadApp(trx, tenantId, id, 'origin');
        if (a.status !== 'draft' && a.status !== 'submitted') throw new HttpError(409, `This application is ${a.status}`);
        if ((a.applicant_type === 'tenant_business' || a.sales_summary_id) && !canShareSales(request)) throw new HttpError(403, 'Borrowing for the business needs a manager or finance');
        const created: string[] = [];
        for (const l of b.lenders) {
          const p = (await sql<any>`select p.*, d.status as dealer_status, d.max_amount as dealer_limit from gulax_finance_products p
            join gulax_finance_providers v on v.provider_tenant_id = p.provider_tenant_id and v.status = 'published' and v.verification_status = 'verified'
            left join gulax_finance_dealer_auths d on d.provider_tenant_id = p.provider_tenant_id and d.dealer_tenant_id = ${tenantId}
            where p.id = ${l.product_id} and p.status = 'published'`.execute(trx)).rows[0];
          if (!p) throw new HttpError(404, 'That lending product is not available');
          const isDirectBusiness = a.applicant_type === 'tenant_business';
          if (!isDirectBusiness && p.dealer_status !== 'active') throw new HttpError(403, 'Your workspace is not an authorised dealer for that lender');
          if (!isDirectBusiness && p.dealer_limit != null && Number(a.requested_amount) > Number(p.dealer_limit)) throw new HttpError(409, 'Above your dealer limit with that lender');
          if (!p.asset_classes.includes(a.asset_class) || p.currency !== a.currency) throw new HttpError(409, 'That product does not finance this facility');
          const share = await trx.insertInto('gulax_finance_shares' as any).values({ application_id: id, origin_tenant_id: tenantId, provider_tenant_id: p.provider_tenant_id,
            product_id: p.id, document_kinds: l.document_kinds }).onConflict(oc => oc.columns(['application_id', 'provider_tenant_id']).doNothing()).returning(['id']).executeTakeFirst() as any;
          if (a.sales_summary_id) {
            await sql`
              insert into gulax_finance_sales_summary_grants (summary_id, applicant_tenant_id, provider_tenant_id, purpose, consent_version, granted_by, expires_at)
              values (${a.sales_summary_id}::uuid, ${tenantId}::uuid, ${p.provider_tenant_id}::uuid, 'working_capital_underwriting', ${CONSENT_TEXT_VERSION}, ${request.user.sub}::uuid, now() + interval '30 days')
              on conflict (summary_id, provider_tenant_id) do update set consent_version = excluded.consent_version, granted_by = excluded.granted_by, granted_at = now(),
                revoked_at = null, revoked_by = null, expires_at = excluded.expires_at
            `.execute(trx);
          }
          if (share) { created.push(share.id); await event(trx, a, p.provider_tenant_id, tenantId, request.user.sub, 'sent_to_lender', { product: p.name, documents: l.document_kinds }, 'lender'); }
        }
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'submitted', consent_text_version: b.consent.text_version, consent_given_at: new Date(),
          consent_recorded_by: request.user.sub, updated_at: new Date() }).where('id', '=', id).where('origin_tenant_id', '=', tenantId).execute();
        return { shares_created: created.length };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/applications/:id/withdraw', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ reason: z.string().trim().min(3).max(500) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const a = await loadApp(trx, tenantId, id, 'origin');
        const live = await trx.selectFrom('gulax_finance_agreements' as any).select(['stage']).where('application_id', '=', id).where('stage', 'not in', ['cancelled', 'disbursement_failed']).executeTakeFirst() as any;
        if (live && !['contracted', 'conditions_met'].includes(live.stage)) throw new HttpError(409, 'The loan has already been paid out; it can only be repaid or settled');
        if (live) await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'cancelled', cancelled_reason: b.reason, updated_at: new Date() }).where('application_id', '=', id).where('stage', 'in', ['contracted', 'conditions_met']).execute();
        await trx.updateTable('gulax_finance_shares' as any).set({ status: 'withdrawn', updated_at: new Date() }).where('application_id', '=', id).where('status', 'not in', ['declined']).execute();
        await trx.updateTable('gulax_finance_offers' as any).set({ status: 'withdrawn' }).where('application_id', '=', id).where('status', '=', 'open').execute();
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'withdrawn', updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, a, null, tenantId, request.user.sub, 'withdrawn', { reason: b.reason }, null);
        return { status: 'withdrawn' };
      });
    } catch (e) { return send(reply, e); }
  });

  /** Both sides: the application with what this caller may see, its offers, agreement and timeline. */
  server.get('/applications/:id', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const a = await loadApp(trx, tenantId, id);
        const isOrigin = a.origin_tenant_id === tenantId;
        // Expire open offers whose time has passed, so nobody can accept them.
        await trx.updateTable('gulax_finance_offers' as any).set({ status: 'expired' }).where('application_id', '=', id).where('status', '=', 'open').where('valid_until', '<', new Date()).execute();
        const shares = (await sql<any>`select s.*, v.display_name as lender_name, p.name as product_name, p.version as product_version, p.insurance_required
          from gulax_finance_shares s join gulax_finance_products p on p.id = s.product_id
          left join gulax_finance_providers v on v.provider_tenant_id = s.provider_tenant_id
          where s.application_id = ${id} and (s.origin_tenant_id = ${tenantId} or s.provider_tenant_id = ${tenantId}) order by s.created_at`.execute(trx)).rows;
        const offers = (await sql<any>`select * from gulax_finance_offers where application_id = ${id} and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId})
          order by share_id, version`.execute(trx)).rows.map((o: any) => ({ ...o, ...Object.fromEntries(['cash_price', 'deposit', 'amount_financed', 'rate_pct', 'fees', 'instalment', 'balloon', 'total_interest', 'total_repayment'].map(k => [k, n(o[k])])) }));
        const agreement = await trx.selectFrom('gulax_finance_agreements' as any).selectAll().where('application_id', '=', id)
          .where(eb => eb.or([eb('origin_tenant_id', '=', tenantId), eb('provider_tenant_id', '=', tenantId)])).orderBy('created_at', 'desc').executeTakeFirst() ?? null;
        const documents = await trx.selectFrom('gulax_finance_documents' as any).select(['id', 'kind', 'file_name', 'file_ref', 'created_at']).where('application_id', '=', id).execute();
        const events = (await sql<any>`select kind, detail, next_actor, actor_tenant_id, created_at from gulax_finance_events where application_id = ${id}
          and (origin_tenant_id = ${tenantId} or provider_tenant_id = ${tenantId}) order by created_at`.execute(trx)).rows;
        const last = events[events.length - 1];
        // A lender sees the application only as consented: no other lender's offers, and documents filtered by RLS.
        const app = isOrigin ? a : { ...a, applicant_id_number: shares.some((s: any) => (s.document_kinds ?? []).includes('national_id')) ? a.applicant_id_number : null };
        return { application: { ...app, cash_price: n(a.cash_price), deposit: n(a.deposit), requested_amount: n(a.requested_amount) }, viewer: isOrigin ? 'dealer' : 'lender',
          shares, offers, agreement, documents, events, next_actor: last?.next_actor ?? null };
      });
    } catch (e) { return send(reply, e); }
  });

  server.get('/applications', async (request, reply) => {
    try {
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        applications: (await sql<any>`select a.id, a.application_number, a.applicant_name, a.vehicle_description, a.currency, a.cash_price::float8 as cash_price,
            a.requested_amount::float8 as requested_amount, a.status, a.created_at, a.origin_tenant_id = ${tenantId} as mine,
            (select count(*)::int from gulax_finance_offers o where o.application_id = a.id and o.status = 'open' and o.kind = 'approved') as open_offers,
            (select g.stage from gulax_finance_agreements g where g.application_id = a.id and g.stage not in ('cancelled','disbursement_failed') limit 1) as agreement_stage,
            (select e.next_actor from gulax_finance_events e where e.application_id = a.id and (e.origin_tenant_id = ${tenantId} or e.provider_tenant_id = ${tenantId}) order by e.created_at desc limit 1) as next_actor
          from gulax_finance_applications a
          where a.origin_tenant_id = ${tenantId} or exists (select 1 from gulax_finance_shares s where s.application_id = a.id and s.provider_tenant_id = ${tenantId})
          order by a.created_at desc limit 300`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  // ── Lender: review and decide ───────────────────────────────────────────────
  server.post('/shares/:id/:action', async (request, reply) => {
    try {
      const { id, action } = z.object({ id: uuid, action: z.enum(['review', 'request-info', 'decline']) }).parse(request.params);
      if (!canDecideCredit(request)) throw new HttpError(403, 'Credit decisions need finance rights');
      const b = z.object({ note: z.string().trim().min(3).max(2000).optional() }).parse(request.body ?? {});
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const s = await loadShareForLender(trx, tenantId, id);
        if (['declined', 'withdrawn', 'expired'].includes(s.status)) throw new HttpError(409, `This application is ${s.status}`);
        const a = await loadApp(trx, tenantId, s.application_id);
        if (action !== 'review' && !b.note) throw new HttpError(400, action === 'decline' ? 'Say why it is declined' : 'Say what information is needed');
        const status = action === 'review' ? 'in_review' : action === 'request-info' ? 'info_requested' : 'declined';
        await trx.updateTable('gulax_finance_shares' as any).set({ status, ...(action === 'request-info' ? { info_request: b.note } : {}),
          ...(action === 'decline' ? { decision_note: b.note, decided_by: request.user.sub, decided_at: new Date() } : {}), updated_at: new Date() }).where('id', '=', id).execute();
        if (action === 'decline') await trx.updateTable('gulax_finance_offers' as any).set({ status: 'withdrawn' }).where('share_id', '=', id).where('status', '=', 'open').execute();
        await event(trx, a, tenantId, tenantId, request.user.sub, action === 'review' ? 'review_started' : action === 'request-info' ? 'information_requested' : 'declined',
          { note: b.note ?? null }, action === 'review' ? 'lender' : action === 'request-info' ? 'dealer' : null);
        return { status };
      });
    } catch (e) { return send(reply, e); }
  });

  // Dealer answers an information request; the share goes back to review.
  server.post('/shares/:id/respond', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(3).max(2000), add_document_kinds: z.array(z.enum(DOC_KINDS)).default([]) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const s = await trx.selectFrom('gulax_finance_shares' as any).selectAll().where('id', '=', id).where('origin_tenant_id', '=', tenantId).forUpdate().executeTakeFirst() as any;
        if (!s) throw new HttpError(404, 'Not found');
        if (s.status !== 'info_requested') throw new HttpError(409, 'The lender has not asked for anything');
        const a = await loadApp(trx, tenantId, s.application_id, 'origin');
        const kinds = [...new Set([...(s.document_kinds ?? []), ...b.add_document_kinds])];
        await trx.updateTable('gulax_finance_shares' as any).set({ status: 'in_review', document_kinds: kinds, updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, a, s.provider_tenant_id, tenantId, request.user.sub, 'information_provided', { note: b.note, documents_added: b.add_document_kinds }, 'lender');
        return { status: 'in_review' };
      });
    } catch (e) { return send(reply, e); }
  });

  /** A lender's offer: indicative or approved, versioned; arithmetic from the ledger's schedule. */
  server.post('/shares/:id/offers', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      if (!canDecideCredit(request)) throw new HttpError(403, 'Offers need finance rights');
      const b = z.object({ kind: z.enum(['indicative', 'approved']), amount_financed: z.number().positive().optional(), term_months: z.number().int().min(1).max(360).optional(),
        rate_pct: z.number().min(0).max(200).optional(), balloon: z.number().min(0).default(0), valid_days: z.number().int().min(1).max(60).default(14),
        conditions: z.array(z.string().trim().min(3).max(300)).max(20).default([]) }).parse(request.body ?? {});
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        await assertCapability(trx, tenantId, 'can_underwrite_finance');
        const s = await loadShareForLender(trx, tenantId, id);
        if (['declined', 'withdrawn', 'expired'].includes(s.status)) throw new HttpError(409, `This application is ${s.status}`);
        const a = await loadApp(trx, tenantId, s.application_id);
        if (['offer_accepted', 'funded', 'handed_over', 'closed', 'withdrawn', 'expired'].includes(a.status)) throw new HttpError(409, 'The customer has already chosen or the application is closed');
        const p = await trx.selectFrom('gulax_finance_products' as any).selectAll().where('id', '=', s.product_id).executeTakeFirstOrThrow() as any;
        const amount = b.amount_financed ?? Number(a.requested_amount);
        const term = b.term_months ?? a.requested_term_months;
        const rate = b.rate_pct ?? Number(p.rate_pct);
        if (amount > Number(a.requested_amount) + 0.005) throw new HttpError(400, 'An offer cannot lend more than the price less the deposit');
        if (amount < Number(p.min_amount) || amount > Number(p.max_amount)) throw new HttpError(409, 'Outside this product\'s amount range');
        if (term < p.min_term_months || term > p.max_term_months) throw new HttpError(409, 'Outside this product\'s term range');
        if (b.balloon > amount * (Number(p.max_balloon_pct) / 100) + 0.005) throw new HttpError(409, `This product allows a balloon of up to ${Number(p.max_balloon_pct)}%`);
        const deposit = r2(Number(a.cash_price) - amount);
        const price = priceOffer({ amount, term_months: term, rate_pct: rate, rate_method: p.rate_method, frequency: p.frequency, balloon: b.balloon,
          arrangement_fee_pct: Number(p.arrangement_fee_pct), arrangement_fee_fixed: Number(p.arrangement_fee_fixed) });
        const conditions = [...b.conditions, ...(p.insurance_required ? ['Comprehensive insurance on the vehicle, lender noted as interested party'] : []),
          ...(p.guarantor_over != null && amount > Number(p.guarantor_over) ? ['A guarantor acceptable to the lender'] : []), `Deposit of ${deposit.toLocaleString()} ${a.currency} paid to the dealer`];
        const v = await trx.selectFrom('gulax_finance_offers' as any).select(sql<number>`coalesce(max(version), 0)`.as('v')).where('share_id', '=', id).executeTakeFirst() as any;
        // A new version supersedes the lender's earlier open one; the accepted one, if any, is kept.
        await trx.updateTable('gulax_finance_offers' as any).set({ status: 'superseded' }).where('share_id', '=', id).where('status', '=', 'open').execute();
        const o = await trx.insertInto('gulax_finance_offers' as any).values({ share_id: id, application_id: a.id, origin_tenant_id: a.origin_tenant_id, provider_tenant_id: tenantId,
          version: Number(v?.v ?? 0) + 1, kind: b.kind, currency: a.currency, cash_price: a.cash_price, deposit, amount_financed: amount, term_months: term, rate_pct: rate,
          rate_method: p.rate_method, fees: price.fees, frequency: p.frequency, instalment: price.instalment, instalment_count: price.instalment_count, balloon: b.balloon,
          total_interest: price.total_interest, total_repayment: price.total_repayment, conditions: JSON.stringify(conditions),
          valid_until: new Date(Date.now() + b.valid_days * 86400000), created_by: request.user.sub }).returningAll().executeTakeFirstOrThrow() as any;
        if (b.kind === 'approved') await trx.updateTable('gulax_finance_shares' as any).set({ status: 'conditionally_approved', decided_by: request.user.sub, decided_at: new Date(), updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, a, tenantId, tenantId, request.user.sub, b.kind === 'approved' ? 'offer_approved' : 'offer_indicative', { offer_id: o.id, version: o.version, instalment: price.instalment }, b.kind === 'approved' ? 'customer' : 'lender');
        return o;
      });
      reply.status(201);
      return { offer: out };
    } catch (e) { return send(reply, e); }
  });

  server.post('/offers/:id/withdraw', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const o = await trx.updateTable('gulax_finance_offers' as any).set({ status: 'withdrawn' }).where('id', '=', id).where('provider_tenant_id', '=', tenantId).where('status', '=', 'open')
          .returning(['id', 'application_id', 'origin_tenant_id']).executeTakeFirst() as any;
        if (!o) throw new HttpError(409, 'Only an open offer can be withdrawn');
        await event(trx, { id: o.application_id, origin_tenant_id: o.origin_tenant_id }, tenantId, tenantId, request.user.sub, 'offer_withdrawn', { offer_id: id }, 'dealer');
        return { status: 'withdrawn' };
      });
    } catch (e) { return send(reply, e); }
  });

  /**
   * The customer accepts one approved offer version (recorded by the dealer). One live agreement
   * per purchase: the database refuses a second, so two lenders can't both fund it.
   */
  server.post('/offers/:id/accept', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ customer_confirmed: z.literal(true), request_key: z.string().uuid() }).parse(request.body);
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const replay = await trx.selectFrom('gulax_finance_agreements' as any).select(['id', 'agreement_number', 'stage']).where('origin_tenant_id', '=', tenantId).where('request_key', '=', b.request_key).executeTakeFirst() as any;
        if (replay) return { ...replay, replayed: true };
        // Lock the purchase first, then the offer: two acceptances for one purchase queue on the
        // application instead of deadlocking on their different offers.
        const peek = await trx.selectFrom('gulax_finance_offers' as any).select(['application_id']).where('id', '=', id).where('origin_tenant_id', '=', tenantId).executeTakeFirst() as any;
        if (!peek) throw new HttpError(404, 'Offer not found');
        await sql`select id from gulax_finance_applications where id = ${peek.application_id} and origin_tenant_id = ${tenantId} for update`.execute(trx);
        const a = await loadApp(trx, tenantId, peek.application_id, 'origin');
        if (a.status !== 'submitted') throw new HttpError(409, a.status === 'offer_accepted' ? 'An offer has already been accepted for this purchase' : `This application is ${a.status}`);
        const o = await trx.selectFrom('gulax_finance_offers' as any).selectAll().where('id', '=', id).where('origin_tenant_id', '=', tenantId).forUpdate().executeTakeFirst() as any;
        if (o.kind !== 'approved') throw new HttpError(409, 'Indicative terms can\'t be accepted; wait for the lender\'s approved offer');
        if (o.status !== 'open') throw new HttpError(409, `This offer is ${o.status}`);
        if (new Date(o.valid_until) < new Date()) {
          await trx.updateTable('gulax_finance_offers' as any).set({ status: 'expired' }).where('id', '=', id).execute();
          throw new HttpError(409, 'This offer has expired; ask the lender for a new one');
        }
        const number = await nextNumber(trx, 'gulax_finance_agreements', 'agreement_number', 'provider_tenant_id', o.provider_tenant_id, 'LA');
        const g = await trx.insertInto('gulax_finance_agreements' as any).values({ agreement_number: number, application_id: a.id, offer_id: o.id, origin_tenant_id: tenantId,
          provider_tenant_id: o.provider_tenant_id, stage: 'contracted', request_key: b.request_key }).returning(['id', 'agreement_number', 'stage']).executeTakeFirstOrThrow() as any;
        await trx.updateTable('gulax_finance_offers' as any).set({ status: 'accepted' }).where('id', '=', id).execute();
        await trx.updateTable('gulax_finance_offers' as any).set({ status: 'declined_by_customer' }).where('application_id', '=', a.id).where('id', '!=', id).where('status', '=', 'open').execute();
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'offer_accepted', updated_at: new Date() }).where('id', '=', a.id).execute();
        await event(trx, a, o.provider_tenant_id, tenantId, request.user.sub, 'offer_accepted', { offer_id: o.id, version: o.version, agreement: number }, 'dealer');
        return { ...g, replayed: false };
      });
      reply.status(out.replayed ? 200 : 201);
      return { agreement: out };
    } catch (e) { return send(reply, e); }
  });

  // ── Agreement: conditions, payout, receipt, handover, payoff, release ───────
  server.post('/agreements/:id/deposit', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ evidence: z.string().trim().min(3).max(300) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'dealer');
        if (!['contracted', 'conditions_met'].includes(g.stage)) throw new HttpError(409, `The agreement is ${g.stage}`);
        await trx.updateTable('gulax_finance_agreements' as any).set({ deposit_evidence: b.evidence, deposit_confirmed_at: new Date(), updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, g.provider_tenant_id, tenantId, request.user.sub, 'deposit_recorded', { evidence: b.evidence }, 'dealer');
        return { ok: true };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/agreements/:id/insurance', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ kind: z.enum(['policy', 'external']), policy_id: uuid.optional(), insurer: z.string().trim().min(2).max(200), policy_number: z.string().trim().min(2).max(100),
        valid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), lender_noted: z.boolean() }).parse(request.body);
      if (b.valid_to <= new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'That cover has already ended');
      if (!b.lender_noted) throw new HttpError(409, 'The policy must name the lender as interested party');
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'dealer');
        if (!['contracted', 'conditions_met'].includes(g.stage)) throw new HttpError(409, `The agreement is ${g.stage}`);
        await trx.updateTable('gulax_finance_agreements' as any).set({
          insurance_evidence: JSON.stringify(b),
          insurance_binding_id: b.kind === 'policy' ? b.policy_id ?? null : null,
          insurance_confirmed_at: new Date(),
          updated_at: new Date(),
        }).where('id', '=', id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, g.provider_tenant_id, tenantId, request.user.sub, 'insurance_recorded',
          { insurer: b.insurer, policy_number: b.policy_number, kind: b.kind }, 'lender');
        return { ok: true };
      });
    } catch (e) { return send(reply, e); }
  });

  async function assertAgreementCoverValid(g: any, insuranceRequired: boolean) {
    if (!insuranceRequired) return;
    if (!g.insurance_confirmed_at || !g.insurance_evidence) {
      throw new HttpError(409, 'Insurance naming the lender as interested party is required before funding');
    }
    const ev = typeof g.insurance_evidence === 'string' ? JSON.parse(g.insurance_evidence) : g.insurance_evidence;
    const todayIso = new Date().toISOString().slice(0, 10);
    if (!ev?.valid_to || String(ev.valid_to).slice(0, 10) <= todayIso) {
      throw new HttpError(409, 'Insurance cover has expired before disbursement; update cover before funding');
    }
    const bindingLookupId = g.insurance_binding_id ?? ev?.binding_id ?? ev?.policy_id ?? null;
    if (bindingLookupId && g.origin_tenant_id) {
      const insBind = await withTenant(g.origin_tenant_id, async (tTrx) => (await sql<any>`
        SELECT stage, cover_end FROM gulax_ins_bindings
        WHERE id = ${bindingLookupId}::uuid OR policy_id = ${bindingLookupId}::uuid
        LIMIT 1
      `.execute(tTrx)).rows[0]);
      if (insBind) {
        if (!['issued', 'delivered', 'bound'].includes(insBind.stage)) {
          throw new HttpError(409, `Linked insurance policy is ${insBind.stage}; valid active cover is required before funding`);
        }
        if (String(insBind.cover_end).slice(0, 10) <= todayIso) {
          throw new HttpError(409, 'Linked insurance policy has expired before disbursement');
        }
      }
    }
    if (ev?.policy_id) {
      for (const tid of [g.origin_tenant_id, g.provider_tenant_id].filter(Boolean)) {
        const bookPol = await withTenant(tid, async (tTrx) => (await sql<any>`
          SELECT status, coverage_end FROM finance_insurance_policies
          WHERE tenant_id = ${tid}::uuid AND id = ${ev.policy_id}::uuid
          LIMIT 1
        `.execute(tTrx)).rows[0]);
        if (bookPol && (bookPol.status !== 'active' || String(bookPol.coverage_end).slice(0, 10) <= todayIso)) {
          throw new HttpError(409, `Linked policy status is ${bookPol.status}; cannot fund without active cover`);
        }
      }
    }
  }

  server.post('/agreements/:id/confirm-conditions', async (request, reply) => {
    try {
      if (!canDecideCredit(request)) throw new HttpError(403, 'Needs finance rights');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        if (g.stage !== 'contracted') throw new HttpError(409, `The agreement is ${g.stage}`);
        const o = await trx.selectFrom('gulax_finance_offers' as any).selectAll().where('id', '=', g.offer_id).executeTakeFirstOrThrow() as any;
        const p = (await sql<any>`select p.insurance_required from gulax_finance_shares s join gulax_finance_products p on p.id = s.product_id where s.id = ${o.share_id}`.execute(trx)).rows[0];
        const missing: string[] = [];
        if (!g.deposit_confirmed_at) missing.push('evidence the deposit was paid');
        if (p?.insurance_required && !g.insurance_confirmed_at) missing.push('insurance naming you as interested party');
        if (missing.length) throw new HttpError(409, `Still waiting for: ${missing.join('; ')}`);
        await assertAgreementCoverValid(g, Boolean(p?.insurance_required));
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'conditions_met', updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, g.provider_tenant_id, tenantId, request.user.sub, 'conditions_met', {}, 'lender');
        return { stage: 'conditions_met' };
      });
    } catch (e) { return send(reply, e); }
  });

  /**
   * The lender pays out. The borrower is added to the lender's own customers (from the consented
   * application), the loan is created and disbursed in the lender's own ledger. Retry-safe: a
   * second call resumes from the loan already created and never pays out twice.
   */
  server.post('/agreements/:id/disburse', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Paying out needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ paid_from: z.string().regex(/^\d{4}$/).optional(), bank_reference: z.string().trim().min(3).max(100), disbursed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(request.body);
      const tenantId = T(request);
      // Stage 1 (one transaction, agreement row locked so two concurrent payouts queue): validate, create the
      // borrower and the lending work once. Both are found again on a retry, never created twice.
      const prep = await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        await sql`select id from gulax_finance_agreements where id = ${id} for update`.execute(trx);
        const fresh = (await sql<any>`select stage, lender_customer_id, lender_loan_id from gulax_finance_agreements where id = ${id}`.execute(trx)).rows[0];
        Object.assign(g, fresh);
        if (['disbursed', 'dealer_received', 'handed_over', 'repaying', 'paid_off', 'released'].includes(g.stage)) return { already: true, g };
        if (g.stage !== 'conditions_met') throw new HttpError(409, g.stage === 'contracted' ? 'Confirm the conditions first' : `The agreement is ${g.stage}`);
        const a = await loadApp(trx, tenantId, g.application_id);
        const o = await trx.selectFrom('gulax_finance_offers' as any).selectAll().where('id', '=', g.offer_id).executeTakeFirstOrThrow() as any;
        const prodInsReq = (await sql<any>`select p.insurance_required from gulax_finance_shares s join gulax_finance_products p on p.id = s.product_id where s.id = ${o.share_id}`.execute(trx)).rows[0];
        const fullAgree = (await sql<any>`select origin_tenant_id, provider_tenant_id, insurance_evidence, insurance_confirmed_at, insurance_binding_id from gulax_finance_agreements where id = ${id}`.execute(trx)).rows[0];
        await assertAgreementCoverValid(fullAgree, Boolean(prodInsReq?.insurance_required));
        let custId = g.lender_customer_id as string | null;
        if (!custId) {
          custId = (await trx.insertInto('customers').values({ tenant_id: tenantId, name: a.applicant_name, phone: a.applicant_phone, email: a.applicant_email } as any)
            .returning('id').executeTakeFirstOrThrow()).id as string;
          await trx.updateTable('gulax_finance_agreements' as any).set({ lender_customer_id: custId, updated_at: new Date() }).where('id', '=', id).execute();
        }
        const ref = `WORK-${g.agreement_number}`;
        let work = (await sql<any>`select id from finance_industry_work where tenant_id = ${tenantId} and reference = ${ref} limit 1`.execute(trx)).rows[0];
        if (!work) work = (await sql<any>`insert into finance_industry_work (tenant_id, industry, name, customer_id, currency, budget, specifications, reference, created_by, status)
          values (${tenantId}, 'lending', ${`Vehicle finance ${g.agreement_number}: ${a.vehicle_description}`.slice(0, 200)}, ${custId}, ${o.currency}, ${o.amount_financed},
            ${JSON.stringify({ source: 'gulax_finance_market', agreement_id: g.id, vehicle: a.vehicle_description, vehicle_identifier: a.vehicle_identifier ?? '' })},
            ${ref}, ${request.user.sub}, 'active') returning id`.execute(trx)).rows[0];
        return { already: false, g: { ...g, lender_customer_id: custId }, work: work.id, o, a };
      });
      if (prep.already) return { agreement_id: id, stage: prep.g.stage, replayed: true };
      const findLoan = () => withTenant(tenantId, async trx =>
        (await sql<any>`select id, status, disbursement_journal_id from finance_loans where tenant_id = ${tenantId} and loan_number = ${prep.g.agreement_number}`.execute(trx)).rows[0] as any);
      let loanRow = await findLoan();
      if (!loanRow) {
        const o = (prep as any).o, a = (prep as any).a;
        try {
          await createLoan(tenantId, request.user.sub, (prep as any).work, { loan_number: prep.g.agreement_number, product_name: 'Vehicle finance', borrower_name: a.applicant_name,
            principal: Number(o.amount_financed), interest_rate: Number(o.rate_pct), interest_method: o.rate_method, term_months: o.term_months, currency: o.currency,
            collateral_desc: a.vehicle_description, guarantor_name: a.guarantor_name ?? undefined, frequency: o.frequency, balloon_amount: Number(o.balloon) });
        } catch (e) { if ((e as any)?.code !== '23505') throw e; }   // a concurrent request created it
        loanRow = await findLoan();
        // The credit decision was the approved offer; record it on the loan.
        await withTenant(tenantId, async trx => {
          await sql`update finance_loans set status = 'approved', approved_by = ${request.user.sub}, approved_at = now() where tenant_id = ${tenantId} and id = ${loanRow.id} and status = 'pending'`.execute(trx);
          await trx.updateTable('gulax_finance_agreements' as any).set({ lender_loan_id: loanRow.id, updated_at: new Date() }).where('id', '=', id).execute();
        });
        loanRow = await findLoan();
      }
      const loanId = loanRow.id as string;
      if (!loanRow.disbursement_journal_id) {
        try {
          await disburseLoan(tenantId, request.user.sub, loanId, { paid_from: b.paid_from, reference: b.bank_reference, disbursed_on: b.disbursed_on });
        } catch (e) {
          const now = await findLoan();
          if (!now?.disbursement_journal_id) {   // a real failure, not a concurrent payout that already went through
            await withTenant(tenantId, async trx => {
              await event(trx, { id: prep.g.application_id, origin_tenant_id: prep.g.origin_tenant_id }, tenantId, tenantId, request.user.sub, 'disbursement_error', { error: (e as Error).message }, 'lender');
            });
            throw e;
          }
        }
      }
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        await sql`select id from gulax_finance_agreements where id = ${id} for update`.execute(trx);
        const cur = (await sql<any>`select stage from gulax_finance_agreements where id = ${id}`.execute(trx)).rows[0];
        if (cur.stage !== 'conditions_met') return { agreement_id: id, stage: cur.stage, loan_id: loanId, replayed: true };
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'disbursed', disbursement_reference: b.bank_reference, disbursed_at: new Date(), updated_at: new Date() }).where('id', '=', id).execute();
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'funded', updated_at: new Date() }).where('id', '=', g.application_id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, tenantId, tenantId, request.user.sub, 'disbursed', { bank_reference: b.bank_reference, loan_id: loanId }, 'dealer');
        return { agreement_id: id, stage: 'disbursed', loan_id: loanId, replayed: false };
      });
    } catch (e) { return send(reply, e); }
  });

  /** The lender's payout failed (bounced transfer before the dealer received it). Frees the purchase for another lender. */
  server.post('/agreements/:id/disbursement-failed', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ reason: z.string().trim().min(5).max(500) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        if (!['conditions_met', 'contracted'].includes(g.stage) && !(g.stage === 'disbursed' && !g.dealer_received_at)) throw new HttpError(409, `The agreement is ${g.stage}`);
        if (g.stage === 'disbursed') throw new HttpError(409, 'The payout is already booked in your ledger; reverse it there (a journal void) before marking it failed');
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'disbursement_failed', cancelled_reason: b.reason, updated_at: new Date() }).where('id', '=', id).execute();
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'submitted', updated_at: new Date() }).where('id', '=', g.application_id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, tenantId, tenantId, request.user.sub, 'disbursement_failed', { reason: b.reason }, 'dealer');
        return { stage: 'disbursement_failed' };
      });
    } catch (e) { return send(reply, e); }
  });

  /** The dealer received the lender's money: recorded against the dealer's own sale invoice. */
  server.post('/agreements/:id/dealer-receipt', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ invoice_id: uuid, bank_reference: z.string().trim().min(3).max(100), received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'dealer');
        if (g.stage === 'dealer_received' || g.stage === 'handed_over') return { stage: g.stage, replayed: true };
        if (g.stage !== 'disbursed') throw new HttpError(409, 'The lender has not paid out yet');
        const o = await trx.selectFrom('gulax_finance_offers' as any).select(['amount_financed']).where('id', '=', g.offer_id).executeTakeFirstOrThrow() as any;
        const inv = await trx.selectFrom('sales_invoices').select(['id', 'status']).where('tenant_id', '=', tenantId).where('id', '=', b.invoice_id).executeTakeFirst();
        if (!inv) throw new HttpError(404, 'Sale invoice not found in your workspace');
        const pay = await recordInvoicePayment(trx, tenantId, b.invoice_id, { amount: Number(o.amount_financed), method: 'lender_disbursement', paymentDate: b.received_on ?? new Date().toISOString().slice(0, 10),
          note: `Financed by agreement ${g.agreement_number} (${b.bank_reference})`, requestKey: `finance-agreement-${g.id}`, actorId: request.user.sub, actorName: 'Gulax finance' });
        if (pay.outcome !== 'recorded' && pay.outcome !== 'replayed') throw new HttpError(409, `The invoice payment was refused (${pay.outcome})`);
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'dealer_received', dealer_invoice_id: b.invoice_id, dealer_received_at: new Date(), dealer_receipt_reference: b.bank_reference, updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, g.provider_tenant_id, tenantId, request.user.sub, 'dealer_received', { bank_reference: b.bank_reference }, 'dealer');
        return { stage: 'dealer_received', invoice_status: pay.outcome === 'recorded' ? pay.status : undefined };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/agreements/:id/handover', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ note: z.string().trim().min(3).max(1000), odometer: z.number().min(0).optional() }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'dealer');
        if (g.stage === 'handed_over') return { stage: g.stage, replayed: true };
        if (g.stage !== 'dealer_received') throw new HttpError(409, g.stage === 'disbursed' ? 'Record the lender\'s payment first' : `The agreement is ${g.stage}`);
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'handed_over', handed_over_at: new Date(), handover_note: b.note, updated_at: new Date() }).where('id', '=', id).execute();
        await trx.updateTable('gulax_finance_applications' as any).set({ status: 'handed_over', updated_at: new Date() }).where('id', '=', g.application_id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, g.provider_tenant_id, tenantId, request.user.sub, 'handed_over', { note: b.note, odometer: b.odometer ?? null }, 'customer');
        return { stage: 'handed_over' };
      });
    } catch (e) { return send(reply, e); }
  });

  /**
   * Lender: the loan's real state from its ledger — balances, what's due, arrears, and the payoff
   * figure today (all principal outstanding plus interest already due and unpaid; interest on
   * instalments not yet due is not charged on early payoff).
   */
  server.get('/agreements/:id/loan', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        if (!g.lender_loan_id) throw new HttpError(409, 'Not paid out yet');
        const loan = (await sql<any>`select id, loan_number, status, principal::float8 as principal, currency, frequency, balloon_amount::float8 as balloon_amount from finance_loans where tenant_id = ${tenantId} and id = ${g.lender_loan_id}`.execute(trx)).rows[0];
        const sched = (await sql<any>`select instalment_no, due_date, principal_due::float8 as principal_due, interest_due::float8 as interest_due, principal_paid::float8 as principal_paid,
          interest_paid::float8 as interest_paid, status from finance_loan_schedule where tenant_id = ${tenantId} and loan_id = ${g.lender_loan_id} order by instalment_no`.execute(trx)).rows;
        const today = new Date().toISOString().slice(0, 10);
        const due = (s: any) => String(s.due_date).slice(0, 10) <= today;
        const principalOutstanding = r2(sched.reduce((t: number, s: any) => t + s.principal_due - s.principal_paid, 0));
        const interestDueUnpaid = r2(sched.filter(due).reduce((t: number, s: any) => t + s.interest_due - s.interest_paid, 0));
        const arrears = r2(sched.filter(due).reduce((t: number, s: any) => t + s.principal_due + s.interest_due - s.principal_paid - s.interest_paid, 0));
        const overdueCount = sched.filter((s: any) => due(s) && s.status !== 'paid').length;
        return { loan, schedule: sched, balances: { principal_outstanding: principalOutstanding, interest_due_unpaid: interestDueUnpaid, arrears, overdue_instalments: overdueCount,
          payoff_today: r2(principalOutstanding + interestDueUnpaid) }, stage: g.stage };
      });
    } catch (e) { return send(reply, e); }
  });

  /** Lender: bring the agreement stage in line with its ledger (repaying → paid off). */
  server.post('/agreements/:id/sync', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        if (!g.lender_loan_id) return { stage: g.stage };
        const loan = (await sql<any>`select status from finance_loans where tenant_id = ${tenantId} and id = ${g.lender_loan_id}`.execute(trx)).rows[0];
        const paid = (await sql<any>`select count(*)::int n from finance_loan_repayments where tenant_id = ${tenantId} and loan_id = ${g.lender_loan_id} and reversed_at is null`.execute(trx)).rows[0].n;
        let stage = g.stage;
        if (loan?.status === 'closed' && !['paid_off', 'released'].includes(g.stage)) stage = 'paid_off';
        else if (loan?.status !== 'closed' && g.stage === 'paid_off') stage = paid > 0 ? 'repaying' : 'handed_over';   // a reversal re-opened it
        else if (paid > 0 && ['handed_over', 'dealer_received', 'disbursed'].includes(g.stage)) stage = 'repaying';
        if (stage !== g.stage) {
          await trx.updateTable('gulax_finance_agreements' as any).set({ stage, ...(stage === 'paid_off' ? { paid_off_at: new Date() } : { paid_off_at: null }), updated_at: new Date() }).where('id', '=', id).execute();
          await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, tenantId, tenantId, request.user.sub, `stage_${stage}`, {}, stage === 'paid_off' ? 'lender' : null);
          if (stage === 'paid_off') await trx.updateTable('gulax_finance_applications' as any).set({ status: 'closed', updated_at: new Date() }).where('id', '=', g.application_id).execute();
        }
        return { stage };
      });
    } catch (e) { return send(reply, e); }
  });

  /** Lender: release the collateral, only once the ledger shows the loan closed. */
  server.post('/agreements/:id/release', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Releasing collateral needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ evidence: z.string().trim().min(5).max(500) }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const g = await loadAgreement(trx, tenantId, id, 'lender');
        if (g.stage === 'released') return { stage: 'released', replayed: true };
        const loan = g.lender_loan_id ? (await sql<any>`select status from finance_loans where tenant_id = ${tenantId} and id = ${g.lender_loan_id}`.execute(trx)).rows[0] : null;
        if (loan?.status !== 'closed') throw new HttpError(409, 'The loan is not paid off in your ledger');
        await trx.updateTable('gulax_finance_agreements' as any).set({ stage: 'released', released_at: new Date(), release_evidence: b.evidence, paid_off_at: g.paid_off_at ?? new Date(), updated_at: new Date() }).where('id', '=', id).execute();
        await event(trx, { id: g.application_id, origin_tenant_id: g.origin_tenant_id }, tenantId, tenantId, request.user.sub, 'collateral_released', { evidence: b.evidence }, null);
        return { stage: 'released' };
      });
    } catch (e) { return send(reply, e); }
  });

  // ── Sales-backed borrowing: verified reconciled sales summaries & consent ──
  server.post('/sales-summaries', async (request, reply) => {
    try {
      if (!canShareSales(request)) throw new HttpError(403, 'Sales summaries need a manager or finance');
      const b = z.object({ period_start: isoDay, period_end: isoDay, currency: z.string().length(3).toUpperCase().default('TZS') }).parse(request.body);
      if (b.period_end < b.period_start) throw new HttpError(400, 'The period must end on or after its first day');
      if (b.period_end > new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)) throw new HttpError(400, 'The period can\'t end in the future');
      if (Date.parse(b.period_end) - Date.parse(b.period_start) > 1100 * 86_400_000) throw new HttpError(400, 'Choose a period of three years or less');
      const tenantId = T(request);
      const summary = await withTenant(tenantId, async trx => {
        const x = await buildSalesSummary(trx, tenantId, { from: b.period_start, to: b.period_end, currency: b.currency });
        return (await sql<any>`
          insert into gulax_finance_sales_summaries (
            tenant_id, generated_by, period_start, period_end, currency,
            gross_sales, net_settled_sales, refunds_total, reversals_total, discounts_total,
            outstanding_receivables, verified_order_count, excluded_deposits_total, excluded_unverified_total,
            channel_breakdown, monthly_trend, data_gaps, methodology_notes, immutable_hash
          ) values (
            ${tenantId}::uuid, ${request.user.sub}::uuid, ${x.period_start}::date, ${x.period_end}::date, ${x.currency},
            ${x.gross_sales}, ${x.net_settled_sales}, ${x.refunds_total}, ${x.reversals_total}, ${x.discounts_total},
            ${x.outstanding_receivables}, ${x.verified_order_count}, ${x.excluded_deposits_total}, ${x.excluded_unverified_total},
            ${JSON.stringify(x.channel_breakdown)}::jsonb, ${JSON.stringify(x.monthly_trend)}::jsonb, ${JSON.stringify(x.data_gaps)}::jsonb,
            ${x.methodology_notes}, ${x.immutable_hash}
          ) returning *`.execute(trx)).rows[0];
      });
      reply.status(201);
      return { summary };
    } catch (e) { return send(reply, e); }
  });

  server.get('/sales-summaries', async (request, reply) => {
    try {
      if (!canShareSales(request)) throw new HttpError(403, 'Sales summaries need a manager or finance');
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const summaries = (await sql<any>`
          select s.*,
            coalesce((
              select json_agg(g order by g.granted_at desc)
              from gulax_finance_sales_summary_grants g
              where g.summary_id = s.id and g.applicant_tenant_id = s.tenant_id
            ), '[]'::json) as grants
          from gulax_finance_sales_summaries s
          where s.tenant_id = ${tenantId}::uuid
          order by s.created_at desc limit 50
        `.execute(trx)).rows;
        return { summaries };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/sales-summaries/:id/share', async (request, reply) => {
    try {
      if (!canShareSales(request)) throw new HttpError(403, 'Sharing sales figures needs a manager or finance');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({
        provider_tenant_id: uuid,
        consent: z.object({ text_version: z.literal(CONSENT_TEXT_VERSION), agreed: z.literal(true) }),
        purpose: z.string().trim().min(3).max(160).default('working_capital_underwriting'),
        expires_in_days: z.number().int().min(1).max(90).default(30),
      }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const sum = (await sql<any>`select id from gulax_finance_sales_summaries where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0];
        if (!sum) throw new HttpError(404, 'Sales summary not found');
        const lender = (await sql<any>`select 1 from gulax_finance_providers where provider_tenant_id = ${b.provider_tenant_id}::uuid and status = 'published' and verification_status = 'verified'`.execute(trx)).rows[0];
        if (!lender || b.provider_tenant_id === tenantId) throw new HttpError(404, 'That lender is not available');
        const grant = (await sql<any>`
          insert into gulax_finance_sales_summary_grants (summary_id, applicant_tenant_id, provider_tenant_id, purpose, consent_version, granted_by, expires_at)
          values (${id}::uuid, ${tenantId}::uuid, ${b.provider_tenant_id}::uuid, ${b.purpose}, ${CONSENT_TEXT_VERSION}, ${request.user.sub}::uuid, now() + (${b.expires_in_days} || ' days')::interval)
          on conflict (summary_id, provider_tenant_id) do update
            set purpose = excluded.purpose, consent_version = excluded.consent_version, granted_by = excluded.granted_by, granted_at = now(),
              revoked_at = null, revoked_by = null, expires_at = excluded.expires_at
          returning *
        `.execute(trx)).rows[0];
        return { grant };
      });
    } catch (e) { return send(reply, e); }
  });

  server.post('/sales-summaries/:id/revoke', async (request, reply) => {
    try {
      if (!canShareSales(request)) throw new HttpError(403, 'Withdrawing consent needs a manager or finance');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ provider_tenant_id: uuid }).parse(request.body);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const res = (await sql<any>`
          update gulax_finance_sales_summary_grants
          set revoked_at = now(), revoked_by = ${request.user.sub}::uuid
          where summary_id = ${id}::uuid and applicant_tenant_id = ${tenantId}::uuid and provider_tenant_id = ${b.provider_tenant_id}::uuid
          returning *
        `.execute(trx)).rows[0];
        if (!res) throw new HttpError(404, 'Share grant not found');
        return { grant: res };
      });
    } catch (e) { return send(reply, e); }
  });

  server.get('/lender/sales-summaries/:id', async (request, reply) => {
    try {
      if (!canDecideCredit(request)) throw new HttpError(403, 'Credit review role required to inspect shared sales summaries');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => {
        const grant = (await sql<any>`
          select * from gulax_finance_sales_summary_grants
          where summary_id = ${id}::uuid and provider_tenant_id = ${tenantId}::uuid
            and revoked_at is null and expires_at > now()
          limit 1
        `.execute(trx)).rows[0];
        if (!grant) throw new HttpError(403, 'No active consent grant to inspect this sales summary');
        await sql`
          update gulax_finance_sales_summary_grants
          set access_count = access_count + 1, last_accessed_at = now()
          where id = ${grant.id}::uuid
        `.execute(trx);
        const summary = (await sql<any>`select * from gulax_finance_sales_summaries where id = ${id}::uuid`.execute(trx)).rows[0];
        if (!summary) throw new HttpError(404, 'Sales summary not found');
        return { summary, grant };
      });
    } catch (e) { return send(reply, e); }
  });
}
