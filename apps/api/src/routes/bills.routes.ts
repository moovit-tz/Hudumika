import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { tenantHasEnabledFinanceCapability } from '../services/finance-capability.service.js';
import { requireFinanceCapability } from '../middleware/finance-capability.js';
import { getNextDocNumber, getNextCustomerDocNumber } from '../lib/doc-numbering.js';

// PENDING_APPROVAL added for M9 — supplier_bills.status has never carried
// a DB-level CHECK constraint, so this is a pure app-level addition.
const BILL_STATUS = ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'PAID', 'PARTIAL', 'VOID'] as const;
const recurringBillSchema = z.object({
  name: z.string().max(200).optional(),
  supplier_id: z.string().uuid().optional(),
  supplier_name: z.string().max(300).optional(),
  business_line_id: z.string().uuid().nullable().optional(),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']).optional(),
  currency: z.string().max(10).optional(),
  amount: z.number().min(0).optional(),
  tax_code_id: z.string().optional(),
  tax_rate: z.number().min(0).max(100).optional(),
  category: z.string().max(50).optional(),
  description: z.string().max(2000).optional(),
  payment_terms: z.string().max(200).optional(),
  next_due: z.string().optional(),
  end_date: z.string().optional(),
  state: z.enum(['ACTIVE', 'PAUSED', 'ENDED']).optional(),
  bills_generated: z.number().int().min(0).optional(),
  total_spend: z.number().min(0).optional(),
  po_id: z.string().uuid().nullable().optional(),
  po_number: z.string().max(100).optional(),
});
// HUD-0060: previously documented `quantity`/`unit_cost`/`amount`/`account_id`
// — fields buildBillLines() below has never read. The shipped Bills.tsx
// already sends the real names (qty/unit_price/category), so no live bill
// was ever affected, but any other caller trusting this schema (a future
// integration, an API-key consumer) would have every line silently price at
// zero — buildBillLines() defaults a missing qty/unit_price rather than
// erroring, so this was a silent wrong-total, not a crash like HUD-0043's
// equivalent on invoices.
const billLineSchema = z.object({
  description: z.string().max(500).optional(),
  category: z.string().max(50).optional(),
  qty: z.number().optional(),
  unit_price: z.number().optional(),
  tax_rate: z.number().min(0).max(100).optional(),
  tax_code_id: z.string().optional(),
  wht_rate_id: z.string().optional(),
  sort_order: z.number().int().optional(),
}).passthrough(); // buildBillLines does its own detailed validation on each line — this just guards the shape isn't a non-object/non-array.
const billCreateSchema = z.object({
  items: z.array(billLineSchema).optional(),
  bill_number: z.string().max(100).optional(),
  supplier_id: z.string().uuid().optional(),
  supplier_name: z.string().max(300).optional(),
  business_line_id: z.string().uuid().nullable().optional(),
  shipment_ref: z.string().max(100).optional(),
  po_number: z.string().max(100).optional(),
  po_id: z.string().uuid().nullable().optional(),
  bill_date: z.string().optional(),
  due_date: z.string().optional(),
  status: z.enum(BILL_STATUS).optional(),
  currency: z.string().max(10).optional(),
  recurring_id: z.string().uuid().optional(),
  notes: z.string().max(5000).optional(),
});
const efdVerifySchema = z.object({ efd_receipt_number: z.string().trim().min(1) });
import { requireRole } from '../middleware/rbac.js';
import { GLService } from '../services/gl.service.js';
import { computePoMatch } from '../services/po-bill-matching.service.js';
import { isApApprovalRequired, resolveApprovalWorkflow, canActOnWorkflow } from '../services/ap-approval.service.js';
import { FinanceAdapter } from '../services/governance/adapters/finance.js';
import { emitDomainEvent, dispatchDomainEvent, type DomainEvent } from '../services/domain-events.service.js';
import { enqueueAccountingSync } from '../services/accounting-outbox.service.js';
import { generateDueBills } from '../services/recurring-documents.service.js';
import { tenantAccountingDate } from '../services/finance-date.service.js';
import { TRAService } from '../services/tra.service.js';
import { isTaxCodeUserError, resolveLineTax, resolveTaxCode, splitInputTax } from '../services/tax-code.service.js';
import {
  DocumentPosted, assertPeriodOpenForJurisdictions, billJurisdictions, isPeriodError, reverseDocumentJournals,
} from '../services/vat-period.service.js';
import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { accountForBillCategory } from '../services/supplier-bill-accounts.js';

/**
 * Bill lines, with each line's tax split into what can be claimed and what
 * cannot.
 *
 * This is the whole purchase-side point. Input tax is only recoverable if the
 * treatment says so: a blocked purchase is charged tax you pay and never get
 * back. The split decides where the money goes in the ledger, so getting it
 * wrong is not a display bug — it is a wrong claim.
 *
 * A line with no tax code counts as NOT recoverable, deliberately. An
 * unrecorded treatment must not produce a claim nobody made.
 *
 * Resolved before any write, for the same reason as the invoice routes: a
 * reply returned from inside `withTenant` still commits the transaction.
 */
async function buildBillLines(
  trx: Transaction<Database>,
  tenantId: string,
  billId: string,
  items: any[],
): Promise<
  | { ok: false; error: string }
  | { ok: true; lines: any[]; subtotal: number; tax: number; recoverable: number;
      nonRecoverable: number; byAccount: Map<string, number> }
> {
  const codeIds = [...new Set(items.map(it => it?.tax_code_id).filter(Boolean))] as string[];
  const codes = new Map<string, { id: string; rate: number; input_tax_recoverable: boolean }>();
  for (const cid of codeIds) {
    try {
      const c = await resolveTaxCode(trx, tenantId, cid, 'PURCHASE');
      codes.set(cid, { id: c.id, rate: Number(c.rate), input_tax_recoverable: c.input_tax_recoverable });
    } catch (e) {
      if (isTaxCodeUserError(e)) return { ok: false as const, error: e.message };
      throw e;
    }
  }

  // Withholding tax classification (M1) — a line only attracts WHT once
  // tagged with a real, tenant-owned wht_rates row. Reject invalid references
  // rather than silently saving a different tax treatment.
  const whtRateIds = [...new Set(items.map(it => it?.wht_rate_id).filter(Boolean))] as string[];
  const validWhtRateIds = whtRateIds.length
    ? new Set((await trx.selectFrom('wht_rates').select('id')
        .where('id', 'in', whtRateIds).where('tenant_id', '=', tenantId).execute()).map(r => r.id))
    : new Set<string>();

  if (whtRateIds.some(id => !validWhtRateIds.has(id))) {
    return { ok: false, error: 'Select a withholding-tax rate from this workspace.' };
  }

  let subtotal = 0, tax = 0, recoverable = 0, nonRecoverable = 0;
  // Cost is accumulated per expense account, so a bill mixing freight and
  // insurance no longer lands entirely under port charges.
  const byAccount = new Map<string, number>();
  const lines = items.map((it: any, i: number) => {
    const code = it.tax_code_id ? codes.get(it.tax_code_id) : undefined;
    // A code, when given, decides the rate — the two can never disagree.
    const rate = code ? code.rate : (Number(it.tax_rate) || 0);
    const net = (Number(it.qty) || 1) * (Number(it.unit_price) || 0);
    const lineTax = net * (rate / 100);
    const split = splitInputTax(lineTax, code);

    subtotal += net;
    tax += lineTax;
    recoverable += split.recoverable;
    nonRecoverable += split.nonRecoverable;

    // Non-recoverable tax is part of the cost of *this* line, so it follows the
    // line's own account rather than being dumped on a default one.
    const acct = accountForBillCategory(it.category);
    byAccount.set(acct, (byAccount.get(acct) ?? 0) + net + split.nonRecoverable);

    return {
      bill_id: billId,
      description: it.description || '',
      category: it.category || 'OTHER',
      qty: Number(it.qty) || 1,
      unit_price: Number(it.unit_price) || 0,
      tax_rate: rate,
      tax_code_id: code ? code.id : null,
      wht_rate_id: it.wht_rate_id && validWhtRateIds.has(it.wht_rate_id) ? it.wht_rate_id : null,
      sort_order: i,
    };
  });
  return { ok: true as const, lines, subtotal, tax, recoverable, nonRecoverable, byAccount };
}

/**
 * Which expense account a bill line belongs in.
 *
 * Every bill used to debit `5000 Port & Customs Charges` regardless of what was
 * bought — so insurance, professional fees, utilities and warehouse costs all
 * landed under port charges and the P&L misattributed everything that was not
 * freight. The category was already being collected on every line and simply
 * never read.
 *
 * Codes are the ones gl.service.ts's STANDARD_COA actually seeds; anything
 * without a natural home stays on 5000 rather than posting to an account that
 * does not exist.
 */
/** Rebuilds the same byAccount/recoverable/nonRecoverable shape
 * buildBillLines() produces at creation time, but from the *stored* lines
 * of an already-persisted bill (M9's approve step posts off what was
 * actually saved, not off a fresh copy of the original request body). */
async function recomputeBillPosting(trx: Transaction<Database>, tenantId: string, billId: string) {
  const lines = await trx.selectFrom('supplier_bill_lines').selectAll().where('bill_id', '=', billId).execute();
  const codeIds = [...new Set(lines.map(l => l.tax_code_id).filter(Boolean))] as string[];
  const recoverableByCode = new Map<string, boolean>();
  for (const cid of codeIds) {
    try {
      const c = await resolveTaxCode(trx, tenantId, cid, 'PURCHASE');
      recoverableByCode.set(cid, c.input_tax_recoverable);
    } catch { /* a code deleted after posting shouldn't block approval; treat as non-recoverable */ }
  }
  let recoverable = 0, nonRecoverable = 0;
  const byAccount = new Map<string, number>();
  for (const l of lines) {
    const net = Number(l.qty) * Number(l.unit_price);
    const lineTax = net * (Number(l.tax_rate) / 100);
    const split = splitInputTax(lineTax, l.tax_code_id ? { input_tax_recoverable: recoverableByCode.get(l.tax_code_id) ?? false } : null);
    recoverable += split.recoverable; nonRecoverable += split.nonRecoverable;
    const acct = accountForBillCategory(l.category);
    byAccount.set(acct, (byAccount.get(acct) ?? 0) + net + split.nonRecoverable);
  }
  return { recoverable, nonRecoverable, byAccount };
}

/**
 * The journal for a posted bill.
 *
 * Recoverable input tax goes to `1150 VAT Input (Recoverable)` — an asset,
 * because it is money the revenue authority owes you. Non-recoverable input tax
 * is not an asset and never becomes one, so it is added to the cost of what was
 * bought.
 *
 * Before migration 181 both went as a debit to `2200 VAT Payable`, the output
 * tax liability. That netted the two halves of the return into a single balance
 * (so neither could be reported), and it reclaimed blocked tax by construction,
 * understating what was owed.
 */
function billJournalLines(args: {
  byAccount: Map<string, number>; recoverable: number; nonRecoverable: number; total: number; businessLineId?: string | null;
  currency?: string; exchangeRate?: number;
}) {
  const { byAccount, recoverable, nonRecoverable, total, businessLineId, currency, exchangeRate } = args;
  const dimensions = businessLineId ? { business_line_id: businessLineId } : undefined;
  const fxMeta = currency ? { currency, exchangeRate: exchangeRate ?? 1 } : {};
  return [
    ...[...byAccount.entries()]
      .filter(([, amount]) => amount !== 0)
      .map(([accountCode, amount]) => ({
        accountCode, debit: amount, credit: 0,
        description: nonRecoverable > 0 ? 'Purchase (incl. non-recoverable tax)' : 'Purchase', dimensions, ...fxMeta,
      })),
    ...(recoverable > 0
      ? [{ accountCode: '1150', debit: recoverable, credit: 0, description: 'VAT input tax (recoverable)', dimensions, ...fxMeta }]
      : []),
    { accountCode: '2000', debit: 0, credit: total, description: 'Accounts Payable', dimensions, ...fxMeta },
  ];
}

async function validateBusinessLine(
  trx: Transaction<Database>, tenantId: string, businessLineId: string | null | undefined,
): Promise<boolean> {
  if (!businessLineId) return true;
  const line = await trx.selectFrom('finance_business_lines').select('id')
    .where('tenant_id', '=', tenantId).where('id', '=', businessLineId).where('active', '=', true)
    .executeTakeFirst();
  return Boolean(line);
}

async function resolveTenantPurchaseOrder(trx: Transaction<Database>, tenantId: string, poId: string) {
  return trx.selectFrom('purchase_orders')
    .select(['id', 'po_number', 'supplier_id', 'business_line_id'])
    .where('tenant_id', '=', tenantId).where('id', '=', poId).forUpdate().executeTakeFirst();
}

export async function billRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('finops'));
  fastify.addHook('preHandler', requireFinanceCapability('finance.core', { preserveReadAccess: true }));

  fastify.addHook('preHandler', async (request, reply) => {
    if (request.method === 'GET') return requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES')(request, reply);
  });

  // ── Stats ─────────────────────────────────────────────────────────────────

  // GET /v1/bills/stats  (must be before /:id)
  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/stats', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const today = await tenantAccountingDate(trx, user.tenant_id);
      const result = await sql<{ status: string; currency: string; count: string; paid: string; outstanding: string; overdue_count: string; overdue_amount: string }>`
        SELECT status, currency, count(*) count, sum(coalesce(paid_amount,0)) paid,
          sum(greatest(0,coalesce(total,0)-coalesce(paid_amount,0)-credited_amount)) outstanding,
          count(*) FILTER (WHERE status IN ('POSTED','PARTIAL') AND due_date < ${today}::date) overdue_count,
          coalesce(sum(greatest(0,coalesce(total,0)-coalesce(paid_amount,0)-credited_amount)) FILTER (WHERE status IN ('POSTED','PARTIAL') AND due_date < ${today}::date),0) overdue_amount
        FROM supplier_bills WHERE tenant_id=${user.tenant_id} GROUP BY status,currency
      `.execute(trx);
      const status_counts: Record<string, number> = {};
      const currency_totals: Record<string, { count: number; paid: number; outstanding: number; overdue_count: number; overdue_amount: number }> = {};
      let total_bills = 0, total_paid = 0, total_outstanding = 0;
      for (const row of result.rows) {
        const count = Number(row.count), paid = Number(row.paid), outstanding = Number(row.outstanding);
        total_bills += count; total_paid += paid; total_outstanding += outstanding;
        status_counts[row.status] = (status_counts[row.status] || 0) + count;
        const totals = currency_totals[row.currency] ?? { count: 0, paid: 0, outstanding: 0, overdue_count: 0, overdue_amount: 0 };
        totals.count += count; totals.paid += paid;
        if (['POSTED','PARTIAL'].includes(row.status)) totals.outstanding += outstanding;
        totals.overdue_count += Number(row.overdue_count); totals.overdue_amount += Number(row.overdue_amount);
        currency_totals[row.currency] = totals;
      }
      return { total_bills, total_paid, total_outstanding, status_counts, currency_totals };
    });
  });

  // ── Recurring Bills ───────────────────────────────────────────────────────

  // GET /v1/bills/recurring  (must be before /:id)
  fastify.get('/recurring', async (request, reply) => {
    const user = request.user;
    const parsed = z.object({page:z.coerce.number().int().min(1).max(100000).optional(),page_size:z.coerce.number().int().min(1).max(100).default(25)}).safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({error:'Invalid recurring bill pagination.'});
    return withTenant(user.tenant_id, async (trx) => {
      const query = trx.selectFrom('recurring_bills').where('tenant_id','=',user.tenant_id);
      const sorted = query.selectAll().orderBy('created_at','desc').orderBy('id','desc');
      if (!parsed.data.page) return sorted.execute();
      const {page,page_size}=parsed.data;
      const totals=await query.select([trx.fn.countAll().as('count'),trx.fn.sum('bills_generated').as('generated')]).executeTakeFirstOrThrow();
      const active=await query.where('state','=','ACTIVE').select(trx.fn.countAll().as('count')).executeTakeFirstOrThrow();
      const monthly=await query.where('state','=','ACTIVE').where('frequency','=','MONTHLY').select(['currency',sql<string>`sum(amount * (1 + tax_rate / 100.0))`.as('amount')]).groupBy('currency').execute();
      return {items:await sorted.limit(page_size).offset((page-1)*page_size).execute(),total:Number(totals.count),page,page_size,summary:{active:Number(active.count),generated:Number(totals.generated ?? 0),monthly:monthly.map(row=>({currency:row.currency,amount:Number(row.amount)}))}};
    });
  });

  // POST /v1/bills/recurring
  fastify.post('/recurring', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const body = recurringBillSchema.parse(request.body);
    if (body.business_line_id && !(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
      return reply.status(403).send({ error: 'Business-line tracking requires Advanced Accounting.' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      if (body.supplier_id) {
        const supplier = await trx.selectFrom('suppliers').select(['id', 'status'])
          .where('id', '=', body.supplier_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!supplier) return reply.status(400).send({ error: 'Select a supplier from this workspace.' });
        if (supplier.status === 'blocked') return reply.status(409).send({ error: 'Reactivate the blocked supplier before scheduling bills.' });
      }
      if (!(await validateBusinessLine(trx, user.tenant_id, body.business_line_id))) {
        return reply.status(400).send({ error: 'Select an active business line from this workspace.' });
      }
      let linkedPo = null;
      if (body.po_id) {
        linkedPo = await resolveTenantPurchaseOrder(trx, user.tenant_id, body.po_id);
        if (!linkedPo) return reply.status(400).send({ error: 'Select a purchase order from this workspace.' });
        if (body.supplier_id && linkedPo.supplier_id && body.supplier_id !== linkedPo.supplier_id) {
          return reply.status(400).send({ error: 'The supplier bill and linked purchase order must use the same supplier.' });
        }
        if (body.business_line_id && linkedPo.business_line_id && body.business_line_id !== linkedPo.business_line_id) {
          return reply.status(400).send({ error: 'The supplier bill must use the linked purchase order\'s business line.' });
        }
      }
      const resolvedBusinessLineId = body.business_line_id || linkedPo?.business_line_id || null;
      // The treatment is validated here rather than when a bill is generated —
      // a template carrying a code from another workspace, or a sales-only code,
      // would otherwise fail silently every cycle.
      let recTax: { tax_code_id: string | null; rate: number };
      try {
        recTax = await resolveLineTax(trx, user.tenant_id,
          { tax_code_id: body.tax_code_id, tax_pct: body.tax_rate }, 0, 'PURCHASE');
      } catch (e) {
        if (isTaxCodeUserError(e)) return reply.status(400).send({ error: e.message });
        throw e;
      }
      let recBillCurrency = body.currency;
      if (!recBillCurrency) {
        const ts = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        const s = ts ? (typeof ts.settings === 'string' ? JSON.parse(ts.settings) : ts.settings) : {};
        recBillCurrency = s?.company?.currency || 'USD';
      }
      const rec = await trx.insertInto('recurring_bills').values({
        tenant_id: user.tenant_id,
        name: body.name || null,
        supplier_id: body.supplier_id || null,
        supplier_name: body.supplier_name || null,
        business_line_id: resolvedBusinessLineId,
        frequency: body.frequency || 'MONTHLY',
        currency: recBillCurrency,
        amount: Number(body.amount) || 0,
        tax_rate: recTax.rate,
        tax_code_id: recTax.tax_code_id,
        category: body.category || 'OTHER',
        description: body.description || null,
        payment_terms: body.payment_terms || null,
        next_due: body.next_due || null,
        end_date: body.end_date || null,
        state: body.state || 'ACTIVE',
        bills_generated: 0,
        total_spend: 0,
      }).returningAll().executeTakeFirstOrThrow();
      return reply.status(201).send(rec);
    });
  });

  // PATCH /v1/bills/recurring/:id
  fastify.patch('/recurring/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = recurringBillSchema.parse(request.body);
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('recurring_bills').select(['id', 'business_line_id']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Recurring bill not found' });
      if (body.business_line_id && body.business_line_id !== existing.business_line_id
        && !(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
        return reply.status(403).send({ error: 'Business-line tracking requires Advanced Accounting.' });
      }
      if (body.supplier_id) {
        const supplier = await trx.selectFrom('suppliers').select(['id', 'status'])
          .where('id', '=', body.supplier_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!supplier) return reply.status(400).send({ error: 'Select a supplier from this workspace.' });
        if (supplier.status === 'blocked') return reply.status(409).send({ error: 'Reactivate the blocked supplier before scheduling bills.' });
      }
      if (!(await validateBusinessLine(trx, user.tenant_id, body.business_line_id))) {
        return reply.status(400).send({ error: 'Select an active business line from this workspace.' });
      }
      const updates: any = { updated_at: new Date() };
      const fields = ['name', 'supplier_id', 'supplier_name', 'business_line_id', 'frequency', 'currency', 'amount', 'category', 'description', 'payment_terms', 'next_due', 'end_date', 'state', 'bills_generated', 'total_spend'];
      const b = body as Record<string, unknown>;
      for (const f of fields) {
        if (b[f] !== undefined) updates[f] = b[f];
      }
      // Rate and treatment move together, or they drift apart.
      if (body.tax_code_id !== undefined || body.tax_rate !== undefined) {
        try {
          const t = await resolveLineTax(trx, user.tenant_id,
            { tax_code_id: body.tax_code_id, tax_pct: body.tax_rate }, 0, 'PURCHASE');
          updates.tax_rate = t.rate;
          updates.tax_code_id = t.tax_code_id;
        } catch (e) {
          if (isTaxCodeUserError(e)) return reply.status(400).send({ error: e.message });
          throw e;
        }
      }
      const rec = await trx.updateTable('recurring_bills').set(updates).where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      return rec;
    });
  });

  // POST /v1/bills/recurring/:id/generate — real server-side generation,
  // replacing the logic that used to live only in Bills.tsx's own
  // handleGenerate() (build a payload, POST /v1/bills, PATCH the counters).
  // Same function the daily cron job calls, just scoped to one template.
  fastify.post('/recurring/:id/generate', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const result = await generateDueBills(user.tenant_id, undefined, id);
    if (result.generated.length === 0 && result.skipped.length > 0) {
      return reply.status(409).send({ error: result.skipped[0].reason });
    }
    if (result.generated.length === 0) {
      return reply.status(404).send({ error: 'Recurring bill not found' });
    }
    return { success: true, ...result.generated[0] };
  });

  // DELETE /v1/bills/recurring/:id
  fastify.delete('/recurring/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('recurring_bills').select('id').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Recurring bill not found' });
      await trx.deleteFrom('recurring_bills').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { success: true };
    });
  });

  // ── Supplier Bills ────────────────────────────────────────────────────────

  // GET /v1/bills/payments  (must be before /:id) — every bill payment for
  // the tenant; Bills.tsx filters this client-side per bill it's viewing.
  // Previously the frontend never called any endpoint for this at all — its
  // "payments" state was seeded once from a hardcoded MOCK_PAYMENTS array
  // and only ever grew via optimistic local pushes that vanished on reload.
  fastify.get('/payments', async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('bill_payments')
        .innerJoin('supplier_bills', 'supplier_bills.id', 'bill_payments.bill_id')
        .select([
          'bill_payments.id', 'bill_payments.bill_id', 'bill_payments.amount', 'bill_payments.currency',
          'bill_payments.payment_date', 'bill_payments.method', 'bill_payments.reference', 'bill_payments.note',
          'bill_payments.created_at',
          'supplier_bills.bill_number', 'supplier_bills.supplier_name',
        ])
        .where('bill_payments.tenant_id', '=', user.tenant_id)
        .orderBy('bill_payments.created_at', 'desc')
        .execute();
    });
  });

  // GET /v1/bills
  fastify.get('/', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const parsed = z.object({
      status: z.enum([...BILL_STATUS, 'OVERDUE']).optional(),
      search: z.string().max(200).optional(), supplier_id: z.string().uuid().optional(),
      page: z.coerce.number().int().min(1).max(100000).optional(),
      page_size: z.coerce.number().int().min(1).max(100).default(25),
      sort_by: z.enum(['bill_date', 'due_date', 'total', 'supplier']).default('due_date'),
      sort_dir: z.enum(['asc', 'desc']).default('asc'),
    }).safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid bill filters or pagination.' });
    const { status, search, supplier_id, page, page_size, sort_by, sort_dir } = parsed.data;
    return withTenant(user.tenant_id, async trx => {
      let filtered = trx.selectFrom('supplier_bills').where('tenant_id', '=', user.tenant_id);
      if (status === 'OVERDUE') filtered = filtered.where('status', 'in', ['POSTED', 'PARTIAL']).where('due_date', '<', await tenantAccountingDate(trx, user.tenant_id));
      else if (status) filtered = filtered.where('status', '=', status);
      if (supplier_id) filtered = filtered.where('supplier_id', '=', supplier_id);
      if (search) {
        const pattern = `%${search.replace(/[\\%_]/g, character => `\\${character}`)}%`;
        filtered = filtered.where(eb => eb.or([
          eb('supplier_name', 'ilike', pattern), eb('bill_number', 'ilike', pattern),
          eb('shipment_ref', 'ilike', pattern), eb('po_number', 'ilike', pattern),
        ]));
      }
      if (page === undefined) return filtered.selectAll().orderBy('created_at', 'desc').orderBy('id', 'desc').execute();
      const total = Number((await filtered.select(eb => eb.fn.countAll().as('count')).executeTakeFirstOrThrow()).count);
      const column = sort_by === 'supplier' ? 'supplier_name' : sort_by;
      const items = await filtered.selectAll().orderBy(column, sort_dir).orderBy('id', sort_dir).limit(page_size).offset((page-1)*page_size).execute();
      return { items, total, page, page_size, total_pages: Math.ceil(total/page_size) };
    });
  });

  // POST /v1/bills
  fastify.post('/', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const body = billCreateSchema.parse(request.body);
    if (body.business_line_id && !(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
      return reply.status(403).send({ error: 'Business-line tracking requires Advanced Accounting.' });
    }
    const result = await withTenant(user.tenant_id, async (trx) => {
      if (!(await validateBusinessLine(trx, user.tenant_id, body.business_line_id))) {
        return reply.status(400).send({ error: 'Select an active business line from this workspace.' });
      }
      // HUD-0077: a supplier's own `blocked` status (fraud/dispute/etc.) used
      // to be purely cosmetic — set it, and every other route ignored it, so
      // a bill would still post normally with no warning anywhere. Checked
      // first, before any side effect, same reasoning as the bill-number
      // clash check below.
      if (body.supplier_id) {
        const supplier = await trx.selectFrom('suppliers').select(['status', 'name', 'notes'])
          .where('id', '=', body.supplier_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!supplier) return reply.status(400).send({ error: 'Select a supplier from this workspace.' });
        if (supplier.status === 'blocked') {
          return reply.status(400).send({
            error: `${supplier.name} is blocked and cannot be billed${supplier.notes ? ` (${supplier.notes})` : ''}. Reactivate the supplier first if this was a mistake.`,
          });
        }
      }
      const items: any[] = Array.isArray(body.items) ? body.items : [];
      // Resolved before the header insert — an early 400 from inside withTenant
      // commits the transaction, so validating later leaves an orphan bill.
      const built = await buildBillLines(trx, user.tenant_id, '', items);
      if (!built.ok) return reply.status(400).send({ error: built.error });
      const { subtotal, tax: tax_amount, recoverable, nonRecoverable } = built;
      const total = subtotal + tax_amount;

      const billNumber = body.bill_number
        || (body.supplier_id ? await getNextCustomerDocNumber(trx, user.tenant_id, body.supplier_id, 'bill', 'suppliers') : null)
        || await getNextDocNumber(trx, user.tenant_id, 'bill');
      if (body.bill_number) {
        const clash = await trx.selectFrom('supplier_bills').select('id')
          .where('tenant_id', '=', user.tenant_id).where('bill_number', '=', billNumber)
          .executeTakeFirst();
        if (clash) {
          return reply.status(409).send({ error: `Bill number ${billNumber} is already in use.` });
        }
      }

      // Resolve linked PO (optional — validates cross-tenant and supplier match).
      let linkedPo: any = null;
      if (body.po_id) {
        linkedPo = await resolveTenantPurchaseOrder(trx, user.tenant_id, body.po_id);
        if (!linkedPo) return reply.status(400).send({ error: 'Select a purchase order from this workspace.' });
        if (body.supplier_id && linkedPo.supplier_id && body.supplier_id !== linkedPo.supplier_id) {
          return reply.status(400).send({ error: 'The supplier bill and linked purchase order must use the same supplier.' });
        }
      }

      // AP approval (M9) — opt-in. A bill that would otherwise post
      // immediately instead lands PENDING_APPROVAL when the flag is on and
      // its amount qualifies for a real, active workflow; GL posting is
      // deferred until POST /:id/approve actually approves it.
      let effectiveStatus = body.status || 'DRAFT';
      let approvalWorkflowId: string | null = null;
      if (effectiveStatus === 'POSTED' && total > 0 && await isApApprovalRequired(trx, user.tenant_id)) {
        const workflow = await resolveApprovalWorkflow(trx, user.tenant_id, total);
        if (workflow) { effectiveStatus = 'PENDING_APPROVAL'; approvalWorkflowId = workflow.id; }
      }

      let billDefaultCurrency = body.currency;
      if (!billDefaultCurrency) {
        const ts = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        const s = ts ? (typeof ts.settings === 'string' ? JSON.parse(ts.settings) : ts.settings) : {};
        billDefaultCurrency = s?.company?.currency || 'USD';
      }
      const bill = await trx.insertInto('supplier_bills').values({
        tenant_id: user.tenant_id,
        bill_number: billNumber,
        supplier_id: body.supplier_id || null,
        supplier_name: body.supplier_name || null,
        business_line_id: body.business_line_id || null,
        shipment_ref: body.shipment_ref || null,
        po_number: linkedPo?.po_number || body.po_number || null,
        po_id: body.po_id || null,
        bill_date: body.bill_date || null,
        due_date: body.due_date || null,
        status: effectiveStatus,
        currency: billDefaultCurrency,
        subtotal,
        tax_amount,
        total,
        paid_amount: 0,
        recurring_id: body.recurring_id || null,
        notes: body.notes || null,
        created_by: user.sub,
        approval_workflow_id: approvalWorkflowId,
        submitted_for_approval_at: approvalWorkflowId ? new Date() : null,
      }).returningAll().executeTakeFirstOrThrow();

      if (built.lines.length > 0) {
        await trx.insertInto('supplier_bill_lines')
          .values(built.lines.map(l => ({ ...l, bill_id: bill.id }))).execute();
      }

      if (bill.status === 'POSTED' && total > 0) {
        await GLService.post(user.tenant_id, {
          entryDate: bill.bill_date ? new Date(bill.bill_date).toISOString() : new Date().toISOString(),
          description: `Supplier bill: ${bill.bill_number}`,
          reference: bill.bill_number,
          sourceModule: 'AP',
          sourceId: bill.id,
          createdBy: user.sub,
          lines: billJournalLines({ byAccount: built.byAccount, recoverable, nonRecoverable, total, businessLineId: bill.business_line_id, currency: bill.currency }),
        }, trx);
      }

      // Trigger accounting integration sync in background
      if (bill.status === 'POSTED') {
        await enqueueAccountingSync(trx, user.tenant_id, 'BILL', bill.id);
      }

      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: bill.id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'created', detail: `Bill ${bill.bill_number} created as ${bill.status}`, created_at: new Date(),
      }).execute();
      await FinanceAdapter.supplierBill(trx, user.tenant_id, bill.id);

      return bill;
    });
    if (!reply.sent) return reply.status(201).send(result);
  });

  // GET /v1/bills/:id  (after /stats and /recurring to avoid route conflict)
  fastify.get('/:id', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const bill = await trx.selectFrom('supplier_bills').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      const lines = await trx.selectFrom('supplier_bill_lines').selectAll().where('bill_id', '=', id).orderBy('sort_order', 'asc').execute();
      const payments = await trx.selectFrom('bill_payments').selectAll().where('tenant_id', '=', user.tenant_id).where('bill_id', '=', id).orderBy('created_at', 'desc').execute();
      return { ...bill, items: lines, payments };
    });
  });

  // GET /v1/bills/:id/po-match (M8) — computed live, never stored; see
  // po-bill-matching.service.ts's own header for why. Warn, don't block.
  fastify.get('/:id/po-match', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    try {
      return await computePoMatch(user.tenant_id, id);
    } catch (err: any) {
      return reply.status(404).send({ error: err.message });
    }
  });

  // POST /v1/bills/:id/approve (M9) — authorization checks the resolved
  // workflow's named approver/backup against request.user.sub, not a role
  // — genuinely different from every other route in this file.
  fastify.post('/:id/approve', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      // forUpdate() — same transaction does a real GL post further down,
      // so a second concurrent approve() for this same bill must block
      // here until the first commits, not just read a stale status. Two
      // requests hitting this route close together (double-click, or a
      // retried request) would otherwise both pass the plain status check
      // below and both post a duplicate GL entry — same race class as
      // petti.service.ts's disburseWithdrawal/confirmReconciledDeposit,
      // fixed earlier this session.
      const bill = await trx.selectFrom('supplier_bills').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      if (bill.status !== 'PENDING_APPROVAL') return reply.status(409).send({ error: 'This bill is not pending approval.' });
      if (!bill.approval_workflow_id) return reply.status(409).send({ error: 'This bill has no resolved approval workflow.' });

      const workflow = await trx.selectFrom('ap_approval_workflows').selectAll().where('id', '=', bill.approval_workflow_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!workflow) return reply.status(404).send({ error: 'The approval workflow for this bill no longer exists.' });
      if (!canActOnWorkflow(workflow, user.sub)) return reply.status(403).send({ error: `Only ${workflow.name}'s named approver or backup may approve this bill.` });
      // Segregation of duties: being the named approver doesn't let someone approve a bill they entered.
      if (bill.created_by && bill.created_by === user.sub) return reply.status(403).send({ error: 'You entered this bill, so someone else must approve it. Ask the backup approver.' });

      const { recoverable, nonRecoverable, byAccount } = await recomputeBillPosting(trx, user.tenant_id, id);
      const total = Number(bill.total);
      if (total > 0) {
        await GLService.post(user.tenant_id, {
          entryDate: bill.bill_date ? new Date(bill.bill_date).toISOString() : new Date().toISOString(),
          description: `Supplier bill: ${bill.bill_number}`,
          reference: bill.bill_number, sourceModule: 'AP', sourceId: bill.id, createdBy: user.sub,
          lines: billJournalLines({ byAccount, recoverable, nonRecoverable, total, businessLineId: bill.business_line_id, currency: bill.currency }),
        }, trx);
      }

      // Belt-and-braces alongside forUpdate() above: the status condition
      // repeated on the write itself means this is correct even if the
      // lock semantics above were ever misapplied (e.g. a future refactor
      // splitting this across transactions, the exact way petti.service.ts's
      // bugs happened).
      const updated = await trx.updateTable('supplier_bills')
        .set({ status: 'POSTED', approved_by: user.sub, approved_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('status', '=', 'PENDING_APPROVAL')
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(409).send({ error: 'This bill was already approved or is no longer pending.' });

      await enqueueAccountingSync(trx, user.tenant_id, 'BILL', id);
      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'approved', detail: `Bill ${bill.bill_number} approved and posted`, created_at: new Date(),
      }).execute();
      await FinanceAdapter.supplierBill(trx, user.tenant_id, id);

      return updated;
    });
  });

  // POST /v1/bills/:id/submit — the only supported DRAFT -> ledger path.
  // PATCH deliberately cannot perform lifecycle transitions: submitting must
  // resolve the tenant's approval policy, while posting must create the GL
  // entry atomically with the status change.
  fastify.post('/:id/submit', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      // forUpdate() — same reasoning as /:id/approve above: this
      // transaction may post a real GL entry further down, so a second
      // concurrent submit() for this bill must block here, not read a
      // stale DRAFT status.
      const bill = await trx.selectFrom('supplier_bills').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      if (bill.status !== 'DRAFT') return reply.status(409).send({ error: 'Only a draft bill can be submitted.' });

      if (bill.supplier_id) {
        const supplier = await trx.selectFrom('suppliers').select(['status', 'name', 'notes'])
          .where('id', '=', bill.supplier_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!supplier) return reply.status(400).send({ error: 'Select a supplier from this workspace.' });
        if (supplier.status === 'blocked') {
          return reply.status(400).send({
            error: `${supplier.name} is blocked and cannot be billed${supplier.notes ? ` (${supplier.notes})` : ''}. Reactivate the supplier first if this was a mistake.`,
          });
        }
      }

      try {
        await assertPeriodOpenForJurisdictions(trx, user.tenant_id, bill.bill_date, await billJurisdictions(trx, user.tenant_id, id));
      } catch (e) {
        if (isPeriodError(e)) return reply.status(409).send({ error: e.message });
        throw e;
      }

      const total = Number(bill.total) || 0;
      if (total > 0 && await isApApprovalRequired(trx, user.tenant_id)) {
        const workflow = await resolveApprovalWorkflow(trx, user.tenant_id, total);
        if (workflow) {
          const pending = await trx.updateTable('supplier_bills').set({
            status: 'PENDING_APPROVAL', approval_workflow_id: workflow.id,
            submitted_for_approval_at: new Date(), updated_at: new Date(),
          }).where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('status', '=', 'DRAFT')
            .returningAll().executeTakeFirstOrThrow();
          await trx.insertInto('bill_activity_log').values({
            tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
            action: 'submitted', detail: `Bill ${bill.bill_number} submitted for approval`, created_at: new Date(),
          }).execute();
          await FinanceAdapter.supplierBill(trx, user.tenant_id, id);
          return pending;
        }
      }

      const { recoverable, nonRecoverable, byAccount } = await recomputeBillPosting(trx, user.tenant_id, id);
      if (total > 0) {
        await GLService.post(user.tenant_id, {
          entryDate: bill.bill_date ? new Date(bill.bill_date).toISOString() : new Date().toISOString(),
          description: `Supplier bill: ${bill.bill_number}`,
          reference: bill.bill_number, sourceModule: 'AP', sourceId: bill.id, createdBy: user.sub,
          lines: billJournalLines({ byAccount, recoverable, nonRecoverable, total, businessLineId: bill.business_line_id, currency: bill.currency }),
        }, trx);
      }
      const posted = await trx.updateTable('supplier_bills')
        .set({ status: 'POSTED', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('status', '=', 'DRAFT')
        .returningAll().executeTakeFirstOrThrow();
      await enqueueAccountingSync(trx, user.tenant_id, 'BILL', id);
      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'posted', detail: `Bill ${bill.bill_number} posted`, created_at: new Date(),
      }).execute();
      await FinanceAdapter.supplierBill(trx, user.tenant_id, id);
      return posted;
    });
  });

  // POST /v1/bills/:id/reject (M9) — same authorization as approve. Returns
  // the bill to DRAFT so it can be corrected and resubmitted, rather than
  // introducing a dead-end REJECTED status.
  fastify.post('/:id/reject', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const { reason } = z.object({ reason: z.string().trim().min(1).max(1000) }).parse(request.body);
    return withTenant(user.tenant_id, async (trx) => {
      const bill = await trx.selectFrom('supplier_bills').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      if (bill.status !== 'PENDING_APPROVAL') return reply.status(409).send({ error: 'This bill is not pending approval.' });
      if (!bill.approval_workflow_id) return reply.status(409).send({ error: 'This bill has no resolved approval workflow.' });

      const workflow = await trx.selectFrom('ap_approval_workflows').selectAll().where('id', '=', bill.approval_workflow_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!workflow) return reply.status(404).send({ error: 'The approval workflow for this bill no longer exists.' });
      if (!canActOnWorkflow(workflow, user.sub)) return reply.status(403).send({ error: `Only ${workflow.name}'s named approver or backup may reject this bill.` });

      const updated = await trx.updateTable('supplier_bills')
        .set({ status: 'DRAFT', rejected_by: user.sub, rejected_at: new Date(), rejection_reason: reason, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('status', '=', 'PENDING_APPROVAL')
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(409).send({ error: 'This bill was already approved or rejected.' });

      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'rejected', detail: `Bill ${bill.bill_number} rejected: ${reason}`, created_at: new Date(),
      }).execute();
      await FinanceAdapter.supplierBill(trx, user.tenant_id, id);

      return updated;
    });
  });

  // PATCH /v1/bills/:id
  fastify.patch('/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = billCreateSchema.parse(request.body);
    if (body.status !== undefined) {
      return reply.status(409).send({ error: 'Bill status cannot be changed through edit. Use submit, approve, reject, payment, or void.' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('supplier_bills').select(['id', 'bill_date', 'supplier_id', 'status', 'business_line_id', 'po_id', 'credited_amount'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Bill not found' });
      if (Number(existing.credited_amount) > 0) return reply.status(409).send({ error: 'This bill has a posted supplier return credit and cannot be edited independently.' });
      if (body.po_id !== undefined && body.po_id !== existing.po_id && existing.status !== 'DRAFT') {
        return reply.status(409).send({ error: 'The linked purchase order cannot be changed after a bill is submitted.' });
      }
      if (body.business_line_id !== undefined && existing.status !== 'DRAFT' && body.business_line_id !== existing.business_line_id) {
        return reply.status(409).send({ error: 'The business line cannot be changed after a bill is submitted.' });
      }
      if (body.business_line_id && body.business_line_id !== existing.business_line_id
        && !(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
        return reply.status(403).send({ error: 'Business-line tracking requires Advanced Accounting.' });
      }
      if (!(await validateBusinessLine(trx, user.tenant_id, body.business_line_id))) {
        return reply.status(400).send({ error: 'Select an active business line from this workspace.' });
      }

      try {
        const juris = await billJurisdictions(trx, user.tenant_id, id);
        await assertPeriodOpenForJurisdictions(trx, user.tenant_id, existing.bill_date, juris);
        if (body.bill_date) await assertPeriodOpenForJurisdictions(trx, user.tenant_id, body.bill_date, juris);
      } catch (e) {
        if (isPeriodError(e)) return reply.status(409).send({ error: e.message });
        throw e;
      }

      // HUD-0077: mirrors POST /'s own supplier-blocked guard, checked before
      // any write per this route's own established rule (see the buildBillLines
      // comment below). Only fires when this edit actually changes the
      // supplier or is the edit that posts the bill for the first time — a
      // bill that already existed against a since-blocked supplier can still
      // be edited/saved as DRAFT without this tripping on every unrelated save.
      const effectiveSupplierId = body.supplier_id !== undefined ? body.supplier_id : existing.supplier_id;
      let linkedPo = null;
      if (body.po_id) {
        linkedPo = await resolveTenantPurchaseOrder(trx, user.tenant_id, body.po_id);
        if (!linkedPo) return reply.status(400).send({ error: 'Select a purchase order from this workspace.' });
        if (effectiveSupplierId && linkedPo.supplier_id && effectiveSupplierId !== linkedPo.supplier_id) {
          return reply.status(400).send({ error: 'The supplier bill and linked purchase order must use the same supplier.' });
        }
        if (body.business_line_id && linkedPo.business_line_id && body.business_line_id !== linkedPo.business_line_id) {
          return reply.status(400).send({ error: 'The supplier bill must use the linked purchase order\'s business line.' });
        }
      }
      const changingSupplier = body.supplier_id !== undefined && body.supplier_id !== existing.supplier_id;
      const postingNow = body.status === 'POSTED' && existing.status !== 'POSTED';
      if (effectiveSupplierId && (changingSupplier || postingNow)) {
        const supplier = await trx.selectFrom('suppliers').select(['status', 'name', 'notes'])
          .where('id', '=', effectiveSupplierId).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!supplier) return reply.status(400).send({ error: 'Select a supplier from this workspace.' });
        if (supplier.status === 'blocked') {
          return reply.status(400).send({
            error: `${supplier.name} is blocked and cannot be billed${supplier.notes ? ` (${supplier.notes})` : ''}. Reactivate the supplier first if this was a mistake.`,
          });
        }
      }

      const updates: any = { updated_at: new Date() };
      const fields = ['bill_number', 'supplier_id', 'supplier_name', 'business_line_id', 'shipment_ref', 'po_number', 'po_id', 'bill_date', 'due_date', 'status', 'currency', 'notes', 'recurring_id'];
      const b = body as Record<string, unknown>;
      for (const f of fields) {
        if (b[f] !== undefined) updates[f] = b[f];
      }
      if (linkedPo) {
        updates.po_number = linkedPo.po_number;
        if (body.business_line_id === undefined) updates.business_line_id = linkedPo.business_line_id;
      }

      // Resolved before the line delete below — the delete is a write, and a
      // 400 returned afterwards would still commit it, leaving the bill empty.
      const rebuilt = await buildBillLines(trx, user.tenant_id, id, Array.isArray(body.items) ? body.items : []);
      if (!rebuilt.ok) return reply.status(400).send({ error: rebuilt.error });

      if (Array.isArray(body.items)) {
        updates.subtotal = rebuilt.subtotal;
        updates.tax_amount = rebuilt.tax;
        updates.total = rebuilt.subtotal + rebuilt.tax;

        await trx.deleteFrom('supplier_bill_lines').where('bill_id', '=', id).execute();
        if (rebuilt.lines.length > 0) {
          await trx.insertInto('supplier_bill_lines').values(rebuilt.lines).execute();
        }
      }

      await trx.updateTable('supplier_bills').set(updates).where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      const bill = await trx.selectFrom('supplier_bills').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirstOrThrow();

      if (bill.status === 'POSTED') {
        const alreadyPosted = await trx
          .selectFrom('journal_entries')
          .select('id')
          .where('tenant_id', '=', user.tenant_id)
          .where('source_module', '=', 'AP')
          .where('source_id', '=', id)
          .where('description', 'like', 'Supplier bill%')
          .executeTakeFirst();

        if (!alreadyPosted) {
          const totalVal = Number(bill.total) || 0;
          const subtotalVal = Number(bill.subtotal) || 0;

          // The split has to come from the lines as they now stand, not from
          // the header's single tax_amount — the header cannot say which part
          // of it is claimable. A PATCH that did not send items still posts,
          // so the stored lines are re-read rather than assumed.
          const stored = await trx
            .selectFrom('supplier_bill_lines as l')
            .leftJoin('tax_codes as tc', 'tc.id', 'l.tax_code_id')
            .select(['l.qty', 'l.unit_price', 'l.tax_rate', 'l.category', 'tc.input_tax_recoverable'])
            .where('l.bill_id', '=', id)
            .execute();

          let recoverable = 0, nonRecoverable = 0;
          const byAccount = new Map<string, number>();
          for (const l of stored) {
            const net = (Number(l.qty) || 1) * (Number(l.unit_price) || 0);
            const lineTax = net * ((Number(l.tax_rate) || 0) / 100);
            const s = splitInputTax(lineTax, l.input_tax_recoverable === null ? null : { input_tax_recoverable: l.input_tax_recoverable });
            recoverable += s.recoverable;
            nonRecoverable += s.nonRecoverable;
            const acct = accountForBillCategory(l.category);
            byAccount.set(acct, (byAccount.get(acct) ?? 0) + net + s.nonRecoverable);
          }

          if (totalVal > 0) {
            await GLService.post(user.tenant_id, {
              entryDate: bill.bill_date ? new Date(bill.bill_date).toISOString() : new Date().toISOString(),
              description: `Supplier bill: ${bill.bill_number}`,
              reference: bill.bill_number,
              sourceModule: 'AP',
              sourceId: bill.id,
              createdBy: user.sub,
              lines: billJournalLines({ byAccount, recoverable, nonRecoverable, total: totalVal, businessLineId: bill.business_line_id, currency: bill.currency }),
            }, trx);
          }
        }
      }

      // Trigger accounting integration sync in background
      if (bill.status === 'POSTED') {
        await enqueueAccountingSync(trx, user.tenant_id, 'BILL', bill.id);
      }

      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'updated', detail: `Bill ${bill.bill_number} updated`, created_at: new Date(),
      }).execute();

      return bill;
    });
  });

  // POST /v1/bills/:id/void
  fastify.post('/:id/void', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const { reason } = (request.body ?? {}) as { reason?: string };
    if (!String(reason ?? '').trim()) {
      return reply.status(400).send({ error: 'A reason is required to void a posted bill.' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      const bill = await trx.selectFrom('supplier_bills')
        .select(['id', 'status', 'bill_number', 'bill_date', 'credited_amount'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      if (bill.status === 'VOID') return reply.status(409).send({ error: 'That bill is already void.' });
      if (Number(bill.credited_amount) > 0) return reply.status(409).send({ error: 'This bill has a posted supplier return credit and cannot be voided independently.' });

      try {
        await assertPeriodOpenForJurisdictions(trx, user.tenant_id, bill.bill_date, await billJurisdictions(trx, user.tenant_id, id));
      } catch (e) {
        if (isPeriodError(e)) return reply.status(409).send({ error: e.message });
        throw e;
      }

      // Reversing the journal also reverses the input-tax claim: the 1150 debit
      // is credited back, so a voided bill stops contributing to what is
      // recoverable. That is the whole reason a void has to touch the ledger.
      const reversed = await reverseDocumentJournals(
        trx, user.tenant_id, 'AP', id, user.sub, String(reason).trim());

      await trx.updateTable('supplier_bills')
        .set({ status: 'VOID', updated_at: new Date() } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();

      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'voided', detail: `Voided: ${String(reason).trim()}`, created_at: new Date(),
      }).execute();
      await FinanceAdapter.supplierBill(trx, user.tenant_id, id);

      return { success: true, journals_reversed: reversed };
    });
  });

  // DELETE /v1/bills/:id
  fastify.delete('/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('supplier_bills')
        .select(['id', 'status', 'bill_number', 'bill_date'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Bill not found' });

      // Same rule as invoices: a posted bill has hit the ledger, and an input
      // tax claim may already have been made on it. Void, do not delete.
      if (existing.status !== 'DRAFT') {
        return reply.status(409).send({
          error: new DocumentPosted('Bill', existing.bill_number).message,
          void_endpoint: `/v1/bills/${id}/void`,
        });
      }
      try {
        await assertPeriodOpenForJurisdictions(trx, user.tenant_id, existing.bill_date, await billJurisdictions(trx, user.tenant_id, id));
      } catch (e) {
        if (isPeriodError(e)) return reply.status(409).send({ error: e.message });
        throw e;
      }
      await trx.deleteFrom('supplier_bill_lines').where('bill_id', '=', id).execute();
      await trx.deleteFrom('supplier_bills').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { success: true };
    });
  });

  // POST /v1/bills/:id/payment
  fastify.post('/:id/payment', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const { amount, currency, payment_date, method, reference, note } = z.object({
      amount: z.number().finite().positive().max(1e12),
      currency: z.string().max(10).optional(),
      payment_date: z.string().date().optional(),
      method: z.string().max(50).optional(),
      reference: z.string().max(200).optional(),
      note: z.string().max(2000).optional(),
    }).parse(request.body);
    const requestKey = z.string().trim().min(1).max(128).optional().parse(request.headers['idempotency-key']);
    let committedEvent: DomainEvent | undefined;
    const result = await withTenant(user.tenant_id, async (trx) => {
      const bill = await trx.selectFrom('supplier_bills').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!bill) return reply.status(404).send({ error: 'Bill not found' });
      if (!['POSTED', 'PARTIAL', 'PAID'].includes(bill.status)) return reply.status(409).send({ error: 'Only posted bills can receive payments.' });
      if (currency && currency !== bill.currency) return reply.status(400).send({ error: 'Payment currency must match the bill currency.' });
      if (requestKey) {
        const prior = await trx.selectFrom('bill_payments').select(['amount', 'method', 'payment_date', 'reference', 'note']).where('tenant_id', '=', user.tenant_id).where('bill_id', '=', id).where('request_key', '=', requestKey).executeTakeFirst();
        if (prior) {
          if (Number(prior.amount) !== amount || (prior.method || '') !== (method || '') || (prior.reference || '') !== (reference || '') || (prior.note || '') !== (note || '') || (prior.payment_date ? new Date(prior.payment_date as any).toISOString().slice(0, 10) : null) !== (payment_date || null)) return reply.status(409).send({ error: 'Payment request key was already used with different details.' });
          return { success: true, paid_amount: Number(bill.paid_amount), status: bill.status, replayed: true };
        }
      } else {
        const recentDup = await trx.selectFrom('bill_payments')
          .select('id')
          .where('tenant_id', '=', user.tenant_id)
          .where('bill_id', '=', id)
          .where('amount', '=', Number(amount))
          .where('created_at', '>', sql<Date>`now() - interval '60 seconds'`)
          .executeTakeFirst();
        if (recentDup) return reply.status(409).send({ error: 'A payment with the same amount was recorded moments ago. Use an Idempotency-Key header to safely retry.' });
      }

      if (amount > Number(bill.total) - Number(bill.paid_amount) - Number(bill.credited_amount) + 1e-8) return reply.status(409).send({ error: 'Payment exceeds the bill balance. Record supplier advances separately.' });
      const payment = await trx.insertInto('bill_payments').values({
        request_key: requestKey ?? null,
        tenant_id: user.tenant_id,
        bill_id: id,
        amount: Number(amount),
        currency: currency || bill.currency || 'USD',
        payment_date: payment_date || null,
        method: method || null,
        reference: reference || null,
        note: note || null,
        created_by: user.sub,
      }).returning('id').executeTakeFirstOrThrow();

      // Money paid out to a supplier — the A/P counterpart of an invoice
      // payment, so cross-app subscribers see cash leaving, not just cash in.
      committedEvent = await emitDomainEvent(trx, user.tenant_id, {
        type: 'bill.payment_recorded', sourceApp: 'finops', entityType: 'bill', entityId: id, actorId: user.sub,
        payload: { amount: Number(amount), method: method || null, supplierId: (bill as any).supplier_id ?? null },
      }, { deferDispatch: true });

      // Recalculate paid_amount from all payments
      const payments = await trx.selectFrom('bill_payments').select('amount').where('bill_id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      const totalPaid = payments.reduce((s, p) => s + Number(p.amount), 0);
      const billTotal = Number(bill.total) || 0;

      let newStatus: string;
      if (totalPaid + Number(bill.credited_amount) >= billTotal - 1e-8 && billTotal > 0) newStatus = 'PAID';
      else if (totalPaid > 0) newStatus = 'PARTIAL';
      else newStatus = 'POSTED';

      await trx.updateTable('supplier_bills').set({ paid_amount: totalPaid, status: newStatus, updated_at: new Date() }).where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();

      // Withholding tax (M1) — computed live from this bill's WHT-classified
      // lines (not persisted on the bill header) so an edit to the bill
      // between payments can never leave a stale figure behind. Deducted
      // proportionally to how much of the bill this payment represents, and
      // capped by whatever hasn't already been withheld on a prior
      // installment — a bill paid in 3 parts withholds its total WHT once
      // across those 3 parts, not 3 times.
      let whtAmount = 0;
      const whtLines = await trx.selectFrom('supplier_bill_lines')
        .innerJoin('wht_rates', 'wht_rates.id', 'supplier_bill_lines.wht_rate_id')
        .where('supplier_bill_lines.bill_id', '=', id)
        .select(['supplier_bill_lines.qty', 'supplier_bill_lines.unit_price', 'wht_rates.rate_pct'])
        .execute();
      const billTotalWht = whtLines.reduce((s, l) => s + (Number(l.qty) * Number(l.unit_price)) * (Number(l.rate_pct) / 100), 0);
      if (billTotalWht > 0.01 && billTotal > 0) {
        const already = await trx.selectFrom('wht_deductions').select(({ fn }) => fn.sum<string>('wht_amount').as('total'))
          .where('bill_id', '=', id).executeTakeFirst();
        const remaining = Math.max(0, billTotalWht - Number(already?.total || 0));
        whtAmount = Math.min(remaining, Math.round(billTotalWht * (Number(amount) / billTotal) * 100) / 100);
      }

      // Post payment to GL — convert to reporting currency, same as invoice receipts.
      const billPayFxRate = Number(bill.exchange_rate) || 1;
      const billPayFx = { currency: bill.currency, exchangeRate: billPayFxRate };
      const billPayDims = bill.business_line_id ? { business_line_id: bill.business_line_id } : undefined;

      const tsBillPay = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const sBillPay = tsBillPay ? (typeof tsBillPay.settings === 'string' ? JSON.parse(tsBillPay.settings) : tsBillPay.settings) : {};
      const reportingCcyBillPay = (sBillPay?.company?.currency || 'TZS').toUpperCase();
      const billCcyPay = bill.currency.toUpperCase();
      const needsBillPayConversion = billCcyPay !== reportingCcyBillPay && billPayFxRate !== 1 && billPayFxRate > 0;
      const glBillPayAmt = needsBillPayConversion ? Math.round(Number(amount) * billPayFxRate * 100) / 100 : Number(amount);
      const glBillWht = needsBillPayConversion ? Math.round(whtAmount * billPayFxRate * 100) / 100 : whtAmount;

      const journalEntryId = await GLService.post(user.tenant_id, {
        entryDate: payment_date ? new Date(payment_date).toISOString() : new Date().toISOString(),
        description: `Bill payment: ${bill.bill_number}`,
        reference: bill.bill_number,
        sourceModule: 'AP',
        sourceId: bill.id,
        createdBy: user.sub,
        lines: glBillWht > 0.01 ? [
          { accountCode: '2000', debit: glBillPayAmt, credit: 0, description: 'Clear AP', dimensions: billPayDims, ...billPayFx },
          { accountCode: '1010', debit: 0, credit: glBillPayAmt - glBillWht, description: 'Cash paid (net of WHT)', dimensions: billPayDims, ...billPayFx },
          { accountCode: '2300', debit: 0, credit: glBillWht, description: 'Withholding tax deducted', dimensions: billPayDims, ...billPayFx },
        ] : [
          { accountCode: '2000', debit: glBillPayAmt, credit: 0, description: 'Clear AP', dimensions: billPayDims, ...billPayFx },
          { accountCode: '1010', debit: 0, credit: glBillPayAmt, description: 'Cash paid', dimensions: billPayDims, ...billPayFx },
        ],
      }, trx);

      if (whtAmount > 0.01) {
        await trx.insertInto('wht_deductions').values({
          tenant_id: user.tenant_id, bill_id: id, bill_payment_id: payment.id,
          supplier_id: (bill as any).supplier_id ?? null,
          gross_amount: String(Number(amount)), wht_amount: String(whtAmount), journal_entry_id: journalEntryId,
        }).execute();
      }

      await trx.insertInto('bill_activity_log').values({
        tenant_id: user.tenant_id, bill_id: id, actor_id: user.sub, actor_name: user.name || user.email,
        action: 'payment_recorded',
        detail: `Payment of ${amount} ${currency || bill.currency || 'USD'} recorded${whtAmount > 0.01 ? ` (${whtAmount} withheld)` : ''}`,
        created_at: new Date(),
      }).execute();

      await enqueueAccountingSync(trx, user.tenant_id, 'BILL', id);
      await enqueueAccountingSync(trx, user.tenant_id, 'BILL_PAYMENT', payment.id);
      return { success: true, paid_amount: totalPaid, status: newStatus, wht_deducted: whtAmount };
    });
    if (committedEvent && !reply.sent) dispatchDomainEvent(user.tenant_id, committedEvent);
    return result;
  });

  // ── POST /v1/bills/:id/verify-efd ─────────────────────────────────────────
  // Verify a supplier EFD/VFD receipt number against the TRA portal.
  // Optionally saves the receipt number on the bill.
  fastify.post('/:id/verify-efd', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') }, async (request, reply) => {
    const user = request.user as any;
    const { id } = request.params as { id: string };
    const { efd_receipt_number } = efdVerifySchema.parse(request.body);

    // Verify with TRA
    const verifyResult = await TRAService.verifyEFDReceipt(efd_receipt_number);

    // Save to DB regardless of verification (user might want to track the receipt number)
    await withTenant(user.tenant_id, trx => trx.updateTable('supplier_bills').set({
      efd_receipt_number,
      efd_verified: verifyResult.verified ?? false,
      efd_verified_at: verifyResult.verified ? new Date() : null,
      efd_verification_data: verifyResult.data ?? null,
      updated_at: new Date(),
    }).where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute());

    return {
      success: true,
      efd_receipt_number,
      verified: verifyResult.verified,
      verifyUrl: `https://verify.tra.go.tz/efdmsRctVerify/${efd_receipt_number}`,
      message: verifyResult.verified
        ? '✅ Receipt verified with TRA'
        : '⚠️ Receipt not found or could not be verified. Please check the number and try again.',
    };
  });

  // GET /v1/bills/:id/activity — same shape as invoices' own activity log.
  fastify.get('/:id/activity', async (request) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const log = await trx.selectFrom('bill_activity_log').selectAll()
        .where('bill_id', '=', id).where('tenant_id', '=', user.tenant_id).orderBy('created_at', 'desc').execute();
      return { data: log };
    });
  });
}
