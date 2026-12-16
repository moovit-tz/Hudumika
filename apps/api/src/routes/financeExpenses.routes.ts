import { emitDomainEvent } from '../services/domain-events.service.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';
import { GLService } from '../services/gl.service.js';
import { CloudSync } from '../services/cloud-sync.service.js';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { tenantHasEnabledFinanceCapability } from '../services/finance-capability.service.js';

/** Expense claims approval (M11) — opt-in, off unless
 * tenant_settings.finance_expenses_require_approval is set. */
async function expenseApprovalRequired(trx: Transaction<Database>, tenantId: string): Promise<boolean> {
  const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
  if (!row) return false;
  const settings = typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings;
  return settings?.finance_expenses_require_approval === true;
}

/** A shipment expense's receipt used to live only as a base64 blob inline in
 *  Postgres (finance_expenses.attachment_data) — real, but invisible outside
 *  this one screen, never showing up alongside the rest of a shipment's
 *  paperwork in Cloud. Mirrors a copy into the shipment's own Customers ▸
 *  <customer> ▸ <BL> folder without changing attachment_data's role as the
 *  record's own source of truth. No-ops silently when there's no shipment to
 *  file it under, or the data URL doesn't parse (never blocks the expense
 *  save itself). */
async function mirrorExpenseAttachment(tenantId: string, expense: { id: string; name: string; shipment_id: string | null; attachment_data: string | null }) {
  if (!expense.shipment_id || !expense.attachment_data) return;
  const match = expense.attachment_data.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return;
  const [, mime, base64] = match;
  const ext = mime.split('/')[1]?.split('+')[0] || 'bin';

  const shipment = await withTenant(tenantId, trx =>
    trx.selectFrom('shipment_cases').select(['customer_id', 'bl_number', 'awb_number', 'ref_number'])
      .where('id', '=', expense.shipment_id!).where('tenant_id', '=', tenantId).executeTakeFirst()
  );
  const blRef = (shipment?.bl_number || shipment?.awb_number || shipment?.ref_number || '').trim();
  if (!blRef) return;

  await CloudSync.syncShipmentDoc(tenantId, {
    customerId: shipment?.customer_id ?? null,
    shipmentId: expense.shipment_id,
    blRef,
    filename: `Expense — ${expense.name}.${ext}`,
    buffer: Buffer.from(base64, 'base64'),
    mime,
  });
}

// FinanceExpenseNew.tsx's own default CATS map. No DB CHECK constraint backs
// this (finance_expenses.category is a plain VARCHAR) — a tenant can add its
// own categories at Settings ▸ Finance ▸ Expenses Categories (stored on
// tenant_settings, key 'expenses-categories'), which is why category below
// is a free string rather than z.enum(EXPENSE_CATEGORIES): an unmapped
// custom category still posts safely to the 5900 "Other Operating Expenses"
// GL fallback (see EXPENSE_ACCOUNT/postExpenseToGl below), same as any of
// this platform's other free-vocabulary category fields (e.g. Petti's own
// PETTI_CATEGORIES).
const EXPENSE_CATEGORIES = ['PORT_CHARGES', 'CUSTOMS_DUTY', 'FREIGHT', 'HANDLING', 'TRANSPORT', 'INSPECTION_FEE', 'AGENT_FEE', 'MISCELLANEOUS'] as const;
const expenseCreateSchema = z.object({
  industry_key: catalogIndustrySchema,
  industry_work_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(255),
  amount: z.number(),
  expense_date: z.string().optional(),
  category: z.string().trim().max(50).optional(),
  shipment_id: z.string().nullable().optional(),
  customer_id: z.string().nullable().optional(),
  supplier_id: z.string().nullable().optional(),
  business_line_id: z.string().uuid().nullable().optional(),
  payment_mode: z.string().max(50).nullable().optional(),
  reference: z.string().max(255).nullable().optional(),
  note: z.string().max(5000).nullable().optional(),
  is_revenue: z.boolean().optional(),
  attachment_data: z.string().nullable().optional(),
});
const expensePatchSchema = z.object({
  industry_key: catalogIndustrySchema,
  industry_work_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(255).optional(),
  amount: z.number().optional(),
  expense_date: z.string().optional(),
  category: z.string().trim().max(50).optional(),
  shipment_id: z.string().nullable().optional(),
  customer_id: z.string().nullable().optional(),
  supplier_id: z.string().nullable().optional(),
  business_line_id: z.string().uuid().nullable().optional(),
  payment_mode: z.string().max(50).nullable().optional(),
  reference: z.string().max(255).nullable().optional(),
  note: z.string().max(5000).nullable().optional(),
  is_revenue: z.boolean().optional(),
  attachment_data: z.string().nullable().optional(),
  efd_verified: z.boolean().optional(),
  efd_error: z.string().nullable().optional(),
});

// pending: a cash advance (e.g. Petti petty cash) that's gone out but has no
// proof of spend attached yet. retired: fully accounted for. short: receipts
// don't cover the full amount (the gap is noted, not auto-recovered — no
// payroll deduction wired up). written_off: the gap is being absorbed as a
// loss rather than chased. not_required is the default for an ordinary
// typed-in expense; this endpoint only ever moves a row off it once, when
// Petti stamps it 'pending' at disbursement time — see petti.service.ts.
const RETIRE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE'] as const;
const retireSchema = z.object({
  status: z.enum(['retired', 'short', 'written_off']),
  note: z.string().max(2000).nullable().optional(),
});

type FinanceExpenseSource = 'finance' | 'fleet_vehicle' | 'fleet_fuel' | 'fleet_maintenance';

// Expense category → GL expense account (see gl.service.ts STANDARD_COA).
// Anything unmapped falls to 5900 "Other Operating Expenses".
const EXPENSE_ACCOUNT: Record<string, string> = {
  PORT_CHARGES: '5000', CUSTOMS_DUTY: '5000', HANDLING: '5000', INSPECTION_FEE: '5000', AGENT_FEE: '5000',
  FREIGHT: '5001', TRANSPORT: '5002',
  // The catalogue's everyday categories that have an account of their own (packages/types finance-catalog.ts).
  Rent: '5101', 'Shop rent': '5101', 'Warehouse rent': '5101', Utilities: '5102', 'Software subscriptions': '5103',
  'Parts purchases': '5000', 'Workshop consumables': '5000', 'Outsourced repairs': '5000', 'Delivery costs': '5002',
};
const CASH_ACCOUNT = '1010';      // Bank Account (TZS)
const OTHER_REVENUE_ACCOUNT = '4500';

/**
 * Post a finance_expenses row to the general ledger so it reaches P&L / Trial
 * Balance / Balance Sheet. An expense debits its expense account and credits
 * cash; an income row (the "record as revenue" toggle) does the reverse against
 * Other Revenue. Keyed by source ('EXPENSE', id) so it can be reversed and
 * re-posted cleanly when the row is edited or deleted.
 */
export async function postExpenseToGl(tenantId: string, row: any, userId: string | null, transaction?: Transaction<Database>): Promise<void> {
  const amount = Number(row.amount) || 0;
  if (amount <= 0) return;
  const entryDate = row.expense_date ? new Date(row.expense_date).toISOString() : new Date().toISOString();
  const expenseAccount = (row.category && EXPENSE_ACCOUNT[row.category]) || '5900';
  const dimensions = { ...(row.business_line_id ? { business_line_id: row.business_line_id } : {}), ...(row.industry_work_id ? {work_id:row.industry_work_id} : {}), ...(row.industry_key ? {industry:row.industry_key} : {}) };
  const lines = row.is_revenue
    ? [
        { accountCode: CASH_ACCOUNT, debit: amount, credit: 0, description: 'Cash received', dimensions },
        { accountCode: OTHER_REVENUE_ACCOUNT, debit: 0, credit: amount, description: row.name || 'Other revenue', dimensions },
      ]
    : [
        { accountCode: expenseAccount, debit: amount, credit: 0, description: row.name || 'Expense', dimensions },
        { accountCode: row.report_id ? '2100' : CASH_ACCOUNT, debit: 0, credit: amount, description: row.report_id ? 'Employee reimbursement payable' : 'Cash paid', dimensions },
      ];
  await GLService.post(tenantId, {
    entryDate,
    description: `${row.is_revenue ? 'Revenue' : 'Expense'}: ${row.name || ''}`.trim(),
    reference: row.reference || null,
    sourceModule: 'EXPENSE',
    sourceId: row.id,
    createdBy: userId ?? undefined,
    lines,
  }, transaction);
}

interface FinanceExpenseListItem {
  industry_key?: string | null; industry_work_id?: string | null;
  id: string;
  source: FinanceExpenseSource;
  name: string;
  amount: number;
  date: string;
  category: string;
  is_revenue: boolean;
  shipment_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  business_line_id: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  editable: boolean;
  retirement_status: string;
}

export async function financeExpensesRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('finops'));

  const WRITE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES'] as const;

  /**
   * GET /v1/finance/expenses
   * Merged read-only view: real finance_expenses rows + live fleet costs
   * (vehicle_expenses, fuel_logs, maintenance_records), each tagged by source.
   */
  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/expenses/stats', { preHandler: requireRole(...WRITE_ROLES) }, async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const fin = await sql`
        SELECT count(*)::text AS total,
               coalesce(sum(amount) filter (where NOT is_revenue), 0)::text AS total_costs,
               coalesce(sum(amount) filter (where is_revenue), 0)::text AS total_revenue,
               count(*) filter (where NOT is_revenue)::text AS cost_count,
               count(*) filter (where is_revenue)::text AS rev_count,
               count(*) filter (where retirement_status = 'pending')::text AS pending_retirements,
               coalesce(sum(amount) filter (where is_revenue
                 AND date_trunc('month', expense_date) = date_trunc('month', current_date)), 0)::text AS rev_this_month,
               coalesce(sum(amount) filter (where is_revenue
                 AND expense_date >= date_trunc('week', current_date)), 0)::text AS rev_this_week
        FROM finance_expenses
        WHERE tenant_id = ${user.tenant_id}
      `.execute(trx);
      const r = (fin.rows[0] ?? {}) as any;
      const totalCosts = Number(r.total_costs);
      const totalRevenue = Number(r.total_revenue);
      const costCount = Number(r.cost_count);
      return {
        total: Number(r.total),
        totalCosts,
        totalRevenue,
        costCount,
        revCount: Number(r.rev_count),
        avgCost: costCount ? Math.round(totalCosts / costCount) : 0,
        netMargin: totalRevenue - totalCosts,
        marginPct: totalRevenue ? Math.round(((totalRevenue - totalCosts) / totalRevenue) * 100) : 0,
        pendingRetirements: Number(r.pending_retirements),
        revThisMonth: Number(r.rev_this_month),
        revThisWeek: Number(r.rev_this_week),
      };
    });
  });

  fastify.get('/expenses', async (request, reply) => {
    const user = request.user;

    return withTenant(user.tenant_id, async (trx) => {
      const [financeRows, vehicleExpenseRows, fuelRows, maintenanceRows] = await Promise.all([
        trx.selectFrom('finance_expenses')
          .select(['id', 'name', 'amount', 'expense_date', 'category', 'is_revenue', 'shipment_id', 'customer_id', 'supplier_id', 'business_line_id', 'retirement_status', 'industry_key', 'industry_work_id'])
          .where('tenant_id', '=', user.tenant_id)
          .orderBy('expense_date', 'desc')
          .execute(),
        // Fleet tables are optional — if the fleet module isn't migrated or
        // lacks a column in this environment, fall back to an empty list
        // rather than 500-ing the entire expenses endpoint.
        trx.selectFrom('vehicle_expenses')
          .leftJoin('vehicles', 'vehicles.id', 'vehicle_expenses.vehicle_id')
          .select(['vehicle_expenses.id', 'vehicle_expenses.vehicle_id', 'vehicle_expenses.category', 'vehicle_expenses.description', 'vehicle_expenses.amount', 'vehicle_expenses.expense_date',
            'vehicles.name as vehicle_name', 'vehicles.plate_number as vehicle_plate'])
          .where('vehicle_expenses.tenant_id', '=', user.tenant_id)
          .execute()
          .catch(() => [] as any[]),
        trx.selectFrom('fuel_logs')
          .leftJoin('vehicles', 'vehicles.id', 'fuel_logs.vehicle_id')
          .select(['fuel_logs.id', 'fuel_logs.vehicle_id', 'fuel_logs.cost', 'fuel_logs.station', 'fuel_logs.logged_at',
            'vehicles.name as vehicle_name', 'vehicles.plate_number as vehicle_plate'])
          .where('fuel_logs.tenant_id', '=', user.tenant_id)
          .execute()
          .catch(() => [] as any[]),
        trx.selectFrom('maintenance_records')
          .leftJoin('vehicles', 'vehicles.id', 'maintenance_records.vehicle_id')
          .select(['maintenance_records.id', 'maintenance_records.vehicle_id', 'maintenance_records.service_type', 'maintenance_records.cost', 'maintenance_records.service_date',
            'vehicles.name as vehicle_name', 'vehicles.plate_number as vehicle_plate'])
          .where('maintenance_records.tenant_id', '=', user.tenant_id)
          .execute()
          .catch(() => [] as any[]),
      ]);

      const vehicleLabel = (name: string | null, plate: string | null) =>
        name || plate ? [plate, name].filter(Boolean).join(' — ') : null;

      const items: FinanceExpenseListItem[] = [
        ...financeRows.map((r): FinanceExpenseListItem => ({
          id: r.id, source: 'finance', name: r.name, amount: Number(r.amount),
          industry_key:r.industry_key, industry_work_id:r.industry_work_id,
          date: new Date(r.expense_date).toISOString(), category: r.category, is_revenue: r.is_revenue,
          shipment_id: r.shipment_id, customer_id: r.customer_id, supplier_id: r.supplier_id, business_line_id: r.business_line_id,
          vehicle_id: null, vehicle_label: null, editable: true, retirement_status: r.retirement_status,
        })),
        ...vehicleExpenseRows.map((r): FinanceExpenseListItem => ({
          id: r.id, source: 'fleet_vehicle', name: r.description || r.category, amount: Number(r.amount),
          date: new Date(r.expense_date).toISOString(), category: r.category, is_revenue: false,
          shipment_id: null, customer_id: null, supplier_id: null, business_line_id: null,
          vehicle_id: r.vehicle_id, vehicle_label: vehicleLabel(r.vehicle_name, r.vehicle_plate), editable: false, retirement_status: 'not_required',
        })),
        ...fuelRows.map((r): FinanceExpenseListItem => ({
          id: r.id, source: 'fleet_fuel', name: `Fuel — ${r.station || 'Unknown station'}`, amount: Number(r.cost ?? 0),
          date: new Date(r.logged_at).toISOString(), category: 'FUEL', is_revenue: false,
          shipment_id: null, customer_id: null, supplier_id: null, business_line_id: null,
          vehicle_id: r.vehicle_id, vehicle_label: vehicleLabel(r.vehicle_name, r.vehicle_plate), editable: false, retirement_status: 'not_required',
        })),
        ...maintenanceRows.map((r): FinanceExpenseListItem => ({
          id: r.id, source: 'fleet_maintenance', name: r.service_type, amount: Number(r.cost ?? 0),
          date: new Date(r.service_date).toISOString(), category: 'MAINTENANCE', is_revenue: false,
          shipment_id: null, customer_id: null, supplier_id: null, business_line_id: null,
          vehicle_id: r.vehicle_id, vehicle_label: vehicleLabel(r.vehicle_name, r.vehicle_plate), editable: false, retirement_status: 'not_required',
        })),
      ].sort((a, b) => b.date.localeCompare(a.date));

      return { data: items };
    });
  });

  /**
   * GET /v1/finance/expenses/:id
   * Full detail of a single finance_expenses row (includes attachment_data,
   * excluded from the merged list above to keep that payload light).
   */
  fastify.get('/expenses/:id', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };

    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('finance_expenses').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Expense not found' });
      return row;
    });
  });

  /**
   * POST /v1/finance/expenses
   */
  fastify.post('/expenses', { preHandler: requireRole(...WRITE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const body = expenseCreateSchema.parse(request.body);

    if (body.business_line_id) {
      if (!(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
        return reply.status(403).send({ error: 'Business-line attribution requires Advanced accounting to be enabled.', code: 'CAPABILITY_READ_ONLY', capability: 'finance.accounting.advanced' });
      }
      const valid = await withTenant(user.tenant_id, trx => trx.selectFrom('finance_business_lines').select('id')
        .where('tenant_id', '=', user.tenant_id).where('id', '=', body.business_line_id!).where('active', '=', true).executeTakeFirst());
      if (!valid) return reply.status(400).send({ error: 'Business line not found, archived, or belongs to another workspace.' });
    }

    const row = await withTenant(user.tenant_id, async (trx) => {
      const requiresApproval = await expenseApprovalRequired(trx, user.tenant_id);
      let industry = body.industry_key;
      if (body.industry_work_id) {
        const work = await trx.selectFrom('finance_industry_work').select(['id','industry']).where('tenant_id','=',user.tenant_id).where('id','=',body.industry_work_id).executeTakeFirst();
        if (!work || (body.industry_key && work.industry !== body.industry_key)) throw Object.assign(new Error('Industry work does not belong to this workspace and industry.'), {statusCode:422});
        industry = work.industry as typeof industry;
      }
      await validateCatalogIndustry(trx, user.tenant_id, industry);
      return trx.insertInto('finance_expenses').values({
        industry_key: industry ?? null,
        industry_work_id: body.industry_work_id ?? null,
        tenant_id: user.tenant_id,
        name: body.name,
        amount: Number(body.amount),
        expense_date: body.expense_date ? new Date(body.expense_date) : new Date(),
        category: body.category || 'MISCELLANEOUS',
        shipment_id: body.shipment_id || null,
        customer_id: body.customer_id || null,
        supplier_id: body.supplier_id || null,
        business_line_id: body.business_line_id || null,
        payment_mode: body.payment_mode || null,
        reference: body.reference || null,
        note: body.note || null,
        is_revenue: !!body.is_revenue,
        attachment_data: body.attachment_data || null,
        created_by: user.sub,
        // Opted-in tenants hold new expenses for review instead of the
        // default 'APPROVED' every existing (and opted-out) row carries —
        // that default is what keeps the GL post below correct without a
        // second code path for the majority who never turned this on.
        status: requiresApproval ? 'SUBMITTED' : 'APPROVED',
        submitted_at: requiresApproval ? new Date() : null,
      }).returningAll().executeTakeFirstOrThrow();
    });
    // Reflect it in the ledger — unless it's now waiting for approval, in
    // which case POST /:id/approve is what posts it. Best-effort: a GL
    // failure must not lose the recorded expense, but it is logged, never
    // silently swallowed.
    if (row.status === 'APPROVED') {
      try { await postExpenseToGl(user.tenant_id, row, user.sub); }
      catch (e: any) { request.log.error({ err: e }, '[Finance] expense GL post failed'); }
    }
    mirrorExpenseAttachment(user.tenant_id, row).catch(e => request.log.warn({ err: e.message }, '[Cloud] expense attachment mirror failed'));
    return reply.status(201).send(row);
  });

  /**
   * PATCH /v1/finance/expenses/:id
   */
  fastify.patch('/expenses/:id', { preHandler: requireRole(...WRITE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = expensePatchSchema.parse(request.body) as Record<string, any>;

    if (body.business_line_id) {
      if (!(await tenantHasEnabledFinanceCapability(user.tenant_id, 'finance.accounting.advanced'))) {
        return reply.status(403).send({ error: 'Business-line attribution requires Advanced accounting to be enabled.', code: 'CAPABILITY_READ_ONLY', capability: 'finance.accounting.advanced' });
      }
      const valid = await withTenant(user.tenant_id, trx => trx.selectFrom('finance_business_lines').select('id')
        .where('tenant_id', '=', user.tenant_id).where('id', '=', body.business_line_id).where('active', '=', true).executeTakeFirst());
      if (!valid) return reply.status(400).send({ error: 'Business line not found, archived, or belongs to another workspace.' });
    }

    const patch: Record<string, any> = {};
    if ('industry_key' in body) patch.industry_key = body.industry_key;
    if ('industry_work_id' in body) patch.industry_work_id = body.industry_work_id;
    for (const key of ['name', 'category', 'payment_mode', 'reference', 'note', 'attachment_data', 'efd_verified', 'efd_error'] as const) {
      if (key in body) patch[key] = body[key];
    }
    if ('amount' in body) patch.amount = Number(body.amount);
    if ('expense_date' in body) patch.expense_date = new Date(body.expense_date);
    if ('is_revenue' in body) patch.is_revenue = !!body.is_revenue;
    if ('shipment_id' in body) patch.shipment_id = body.shipment_id || null;
    if ('customer_id' in body) patch.customer_id = body.customer_id || null;
    if ('supplier_id' in body) patch.supplier_id = body.supplier_id || null;
    if ('business_line_id' in body) patch.business_line_id = body.business_line_id || null;
    if ('efd_verified' in body) patch.efd_verified_at = new Date();

    if (Object.keys(patch).length === 0) return reply.status(400).send({ error: 'No fields to update' });

    const row = await withTenant(user.tenant_id, async (trx) => {
      // forUpdate() — this transaction may reverse+re-post a real GL entry
      // further down, so a second concurrent PATCH on this same expense must
      // block here, not independently reverse+repost in parallel and double
      // the ledger entry. Same race class fixed across several other
      // GLService.post() callers this session.
      const existing = await trx.selectFrom('finance_expenses').select(['industry_key','industry_work_id']).where('tenant_id','=',user.tenant_id).where('id','=',id).forUpdate().executeTakeFirst();
      if (!existing) return undefined;
      let industry = body.industry_key === undefined ? existing.industry_key : body.industry_key;
      await validateCatalogIndustry(trx, user.tenant_id, industry, undefined, existing.industry_key);
      const workId = body.industry_work_id === undefined ? existing.industry_work_id : body.industry_work_id;
      if (workId) {
        const work = await trx.selectFrom('finance_industry_work').select(['id','industry']).where('tenant_id','=',user.tenant_id).where('id','=',workId).executeTakeFirst();
        if (!work || (industry && work.industry !== industry)) throw Object.assign(new Error('Industry work does not belong to this workspace and industry.'), {statusCode:422});
        if (!industry) { industry = work.industry as typeof industry; patch.industry_key = industry; }
      }
      await validateCatalogIndustry(trx, user.tenant_id, industry, undefined, existing.industry_key);
      // Scoped. Without the tenant filter this reached any expense in the
      // database given its id, and RLS does not stop it: the connection owns
      // the table, and Postgres lets an owner bypass row-level policies.
      const updated = await trx.updateTable('finance_expenses').set(patch)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('report_id', 'is', null)
        .returningAll().executeTakeFirst();
      if (!updated) return undefined;
      // Re-post only if this row was ever actually posted (APPROVED) —
      // editing a SUBMITTED/REJECTED row (M11) has nothing to reverse yet;
      // reverseBySource on a row with no active entries is a silent no-op,
      // but calling it anyway would be a lie about what this edit just did.
      // Done inside the same locked transaction as the update (not after it
      // commits) so a concurrent PATCH can't double the ledger entry.
      if (updated.status === 'APPROVED') {
        // Re-post: drop the prior ledger entry and post the corrected figures, so
        // a changed amount/category/direction never double-counts in P&L.
        try {
          await GLService.reverseBySource(user.tenant_id, 'EXPENSE', id, user.sub, 'Expense edited — re-posting corrected figures', trx);
          await postExpenseToGl(user.tenant_id, updated, user.sub, trx);
        } catch (e: any) { request.log.error({ err: e }, '[Finance] expense GL re-post failed'); }
      }
      return updated;
    });
    if (!row) return reply.status(404).send({ error: 'Expense not found' });
    if ('attachment_data' in patch || 'shipment_id' in patch) {
      mirrorExpenseAttachment(user.tenant_id, row).catch(e => request.log.warn({ err: e.message }, '[Cloud] expense attachment mirror failed'));
    }
    return row;
  });

  /**
   * POST /v1/finance/expenses/:id/approve (M11) — posts to the GL for the
   * first time. Role-gated, not per-actor like M9's AP workflow: the plan
   * for this milestone deliberately needs no per-category approver config.
   */
  fastify.post('/expenses/:id/approve', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async trx => {
      const row = await trx.selectFrom('finance_expenses').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Expense not found' });
      if (row.status !== 'SUBMITTED') return reply.status(409).send({ error: 'This expense is not pending approval.' });
      if (Number(row.amount) <= 0) return reply.status(422).send({ error: 'Approval requires a positive expense amount.' });
      await postExpenseToGl(user.tenant_id, row, user.sub, trx);
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'expense.approved', sourceApp: 'finops', entityType: 'expense', entityId: id, actorId: user.sub,
        payload: { amount: Number(row.amount), status: 'approved' },
      }).catch(err => console.error('[Expenses] approved emit failed:', err?.message));
      return trx.updateTable('finance_expenses').set({ status: 'APPROVED', reviewed_by: user.sub, reviewed_at: new Date() })
        .where('tenant_id', '=', user.tenant_id).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
    });
  });

  /**
   * POST /v1/finance/expenses/:id/reject (M11) — never posts to the GL.
   */
  fastify.post('/expenses/:id/reject', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const { reason } = z.object({ reason: z.string().trim().min(1).max(1000) }).parse(request.body);
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('finance_expenses').select(['id', 'status']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Expense not found' });
      if (row.status !== 'SUBMITTED') return reply.status(409).send({ error: 'This expense is not pending approval.' });
      return trx.updateTable('finance_expenses')
        .set({ status: 'REJECTED', reviewed_by: user.sub, reviewed_at: new Date(), rejection_reason: reason })
        .where('tenant_id', '=', user.tenant_id).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
    });
  });

  /**
   * PATCH /v1/finance/expenses/:id/retire
   * Marks a cash advance (currently only ever a Petti petty-cash
   * disbursement) as accounted for — receipts submitted and reconciled.
   * Attach the receipt itself first via PATCH /expenses/:id { attachment_data }
   * (the same field/endpoint an ordinary expense's receipt already uses;
   * Petti-sourced rows start with no attachment, so there's no collision
   * with an original receipt). Refuses on a row that was never a cash
   * advance, or one already retired — retiring is a one-way step.
   */
  fastify.patch('/expenses/:id/retire', { preHandler: requireRole(...RETIRE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = retireSchema.parse(request.body);

    const existing = await withTenant(user.tenant_id, (trx) =>
      trx.selectFrom('finance_expenses').select(['id', 'retirement_status'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst()
    );
    if (!existing) return reply.status(404).send({ error: 'Expense not found' });
    if (existing.retirement_status === 'not_required') {
      return reply.status(400).send({ error: 'This expense is not a cash advance — there is nothing to retire.' });
    }
    if (existing.retirement_status !== 'pending') {
      return reply.status(400).send({ error: `This expense is already '${existing.retirement_status}'.` });
    }

    return withTenant(user.tenant_id, (trx) =>
      trx.updateTable('finance_expenses').set({
        retirement_status: body.status,
        retired_by: user.sub,
        retired_at: new Date(),
        retirement_note: body.note || null,
      }).where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow()
    );
  });

  /**
   * DELETE /v1/finance/expenses/:id
   */
  fastify.delete('/expenses/:id', { preHandler: requireRole(...WRITE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };

    const deleted = await withTenant(user.tenant_id, async (trx) => {
      return trx.deleteFrom('finance_expenses')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('report_id', 'is', null)
        .returningAll().executeTakeFirst();
    });
    if (!deleted) return reply.status(404).send({ error: 'Expense not found' });
    // Remove its ledger entry so the expense leaves P&L along with the record.
    try { await GLService.reverseBySource(user.tenant_id, 'EXPENSE', id, user.sub, 'Expense deleted'); }
    catch (e: any) { request.log.error({ err: e }, '[Finance] expense GL reversal failed'); }
    return reply.status(204).send();
  });
}
import { catalogIndustrySchema, validateCatalogIndustry } from '../services/finance-catalog.service.js';
