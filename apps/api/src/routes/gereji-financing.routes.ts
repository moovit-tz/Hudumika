import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { disburseLoan, recordLoanRepayment, reverseLoanRepayment, refundLoanCredit, payoffLoan } from '../services/industry-domains.service.js';

/**
 * Gulax asset-finance applications, /v1/gereji/financing.
 *
 * Applications are real FinOps lending records: a `finance_industry_work` (industry 'lending')
 * plus a `finance_loans` row, both written in one transaction. Staff record and price an
 * application; a manager other than its author approves it; a manager disburses it; staff
 * with finance rights record repayments. Money goes through the shared lending services
 * (services/industry-domains.service.ts), which post to the general ledger (migration 961):
 * disbursement Dr 1140 / Cr cash-bank; repayment Dr cash-bank / Cr 1140 principal, 4610
 * interest, 2150 overpayment. Loan principal is a receivable, never a cost of the asset, so it
 * cannot inflate lifetime cost (the TCO in gereji-assets excludes 'loan_principal').
 *
 * Before disbursement the schedule shown is a preview computed here; disbursement stores the
 * real schedule, dated from the payout day.
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const canTakeMoney = (r: FastifyRequest) => [...MANAGE, 'FINANCE'].includes(String(r.user.role));
const code = z.string().regex(/^\d{4}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const METHODS = ['flat', 'reducing_balance'] as const;

const terms = z.object({
  principal: z.coerce.number().positive().max(1e15),
  interest_rate: z.coerce.number().min(0).max(100),
  interest_method: z.enum(METHODS).default('reducing_balance'),
  term_months: z.coerce.number().int().min(1).max(360),
});

const r2 = (n: number) => Math.round(n * 100) / 100;
/** NUMERIC columns arrive as strings; the dashboard gets numbers. */
const repaymentOut = (r: any) => ({ ...r, amount: Number(r.amount), principal_part: Number(r.principal_part), interest_part: Number(r.interest_part), penalty_part: Number(r.penalty_part ?? 0), fx_rate: r.fx_rate == null ? null : Number(r.fx_rate) });

/** Monthly schedule from a start date. The last instalment absorbs rounding so principal sums exactly. */
export function loanSchedule(t: z.infer<typeof terms>, start = new Date()) {
  const { principal, term_months: n } = t;
  const rate = t.interest_rate / 100;
  const rows: { instalment_no: number; due_date: string; principal_due: number; interest_due: number; total_due: number; balance_after: number }[] = [];
  const due = (i: number) => { const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, Math.min(start.getUTCDate(), 28))); return d.toISOString().slice(0, 10); };
  let balance = principal;
  if (t.interest_method === 'flat') {
    const totalInterest = r2(principal * rate * (n / 12));
    const p = r2(principal / n), each = r2(totalInterest / n);
    for (let i = 1; i <= n; i++) {
      const pd = i === n ? r2(balance) : p;
      const interest = i === n ? r2(totalInterest - each * (n - 1)) : each;
      balance = r2(balance - pd);
      rows.push({ instalment_no: i, due_date: due(i), principal_due: pd, interest_due: interest, total_due: r2(pd + interest), balance_after: balance });
    }
  } else {
    const m = rate / 12;
    const emi = m > 0 ? (principal * m * Math.pow(1 + m, n)) / (Math.pow(1 + m, n) - 1) : principal / n;
    for (let i = 1; i <= n; i++) {
      const interest = r2(balance * m);
      const pd = i === n ? r2(balance) : r2(emi - interest);
      balance = r2(balance - pd);
      rows.push({ instalment_no: i, due_date: due(i), principal_due: pd, interest_due: interest, total_due: r2(pd + interest), balance_after: balance });
    }
  }
  const total_interest = r2(rows.reduce((s, x) => s + x.interest_due, 0));
  return { rows, total_interest, total_payable: r2(principal + total_interest), first_instalment: rows[0]?.total_due ?? 0 };
}

export async function gerejiFinancingRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  const loanQuery = (tenantId: string) => sql<any>`
    select l.id, l.loan_number, l.product_name, l.borrower_name, l.principal::float8 as principal, l.interest_rate::float8 as interest_rate,
           l.interest_method, l.term_months, l.currency, l.status, l.collateral_desc, l.guarantor_name, l.created_at, l.approved_at,
           l.disbursed_at, l.disbursed_from_account, l.disbursement_reference, l.disbursement_journal_id, l.maturity_date, du.name as disbursed_by_name,
           au.name as approved_by_name, w.id as work_id, w.reference as work_reference, w.customer_id, c.name as customer_name, c.phone as customer_phone,
           w.specifications
      from finance_loans l
      join finance_industry_work w on w.id = l.work_id and w.tenant_id = l.tenant_id and w.industry = 'lending'
      left join customers c on c.id = w.customer_id and c.tenant_id = w.tenant_id
      left join users au on au.id = l.approved_by
      left join users du on du.id = l.disbursed_by
     where l.tenant_id = ${tenantId}`;

  server.get('/', async (request) => {
    const q = z.object({ status: z.string().max(20).optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await sql<any>`select * from (${loanQuery(tenantId)}) x where (${q.status ?? null}::text is null or x.status = ${q.status ?? null}) order by x.created_at desc limit 500`.execute(trx);
      return { loans: r.rows.map((l: any) => ({ ...l, specifications: typeof l.specifications === 'string' ? JSON.parse(l.specifications) : l.specifications ?? {} })) };
    });
  });

  server.get('/preview', async (request) => loanSchedule(terms.parse(request.query)));

  server.get('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const l = (await sql<any>`select * from (${loanQuery(tenantId)}) x where x.id = ${id}`.execute(trx)).rows[0];
      if (!l) throw new HttpError(404, 'Application not found');
      const spec = typeof l.specifications === 'string' ? JSON.parse(l.specifications) : l.specifications ?? {};
      const asset = spec.asset_id ? (await sql<any>`select id, permanent_code, name, registration_or_hull from gereji_assets where tenant_id = ${tenantId} and id = ${spec.asset_id}`.execute(trx)).rows[0] ?? null : null;
      const stored = (await sql<any>`select instalment_no, due_date, principal_due::float8, interest_due::float8, total_due::float8,
          principal_paid::float8, interest_paid::float8, status from finance_loan_schedule
        where tenant_id = ${tenantId} and loan_id = ${id} order by instalment_no`.execute(trx)).rows;
      const repayments = (await sql<any>`select r.id, r.amount::float8, r.principal_part::float8, r.interest_part::float8, r.payment_date, r.payment_method, r.reference,
          r.received_into_account, r.journal_id, r.reversed_at, r.reversal_reason, u.name as received_by_name
        from finance_loan_repayments r left join users u on u.id = r.received_by
        where r.tenant_id = ${tenantId} and r.loan_id = ${id} order by r.created_at desc`.execute(trx)).rows;
      const credits = (await sql<any>`select id, amount::float8, status, source_repayment_id, refunded_at, refund_reference
        from finance_loan_credits where tenant_id = ${tenantId} and loan_id = ${id} order by created_at desc`.execute(trx)).rows;
      const today = new Date().toISOString().slice(0, 10);
      const open = stored.filter((x: any) => x.status !== 'paid' && x.status !== 'waived');
      const balance = stored.length ? {
        principal_outstanding: r2(stored.reduce((t: number, x: any) => t + x.principal_due - x.principal_paid, 0)),
        interest_outstanding: r2(stored.reduce((t: number, x: any) => t + x.interest_due - x.interest_paid, 0)),
        overdue: r2(open.filter((x: any) => String(x.due_date).slice(0, 10) < today).reduce((t: number, x: any) => t + x.total_due - x.principal_paid - x.interest_paid, 0)),
        next_due: open[0] ? { due_date: open[0].due_date, amount: r2(open[0].total_due - open[0].principal_paid - open[0].interest_paid) } : null,
      } : null;
      return {
        loan: { ...l, specifications: spec }, asset, repayments, credits, balance,
        schedule: stored.length ? { stored: true, rows: stored } : { stored: false, ...loanSchedule({ principal: l.principal, interest_rate: l.interest_rate, interest_method: l.interest_method === 'flat' ? 'flat' : 'reducing_balance', term_months: l.term_months }) },
      };
    });
  });

  server.post('/', async (request, reply) => {
    const b = terms.extend({
      customer_id: uuid,
      asset_id: uuid.optional().nullable(),
      item_description: z.string().trim().min(2).max(200),
      price: z.number().positive().max(1e15),
      deposit: z.number().min(0).max(1e15).default(0),
      collateral_desc: z.string().trim().max(2000).optional().nullable(),
      guarantor_name: z.string().trim().max(200).optional().nullable(),
      request_key: z.string().uuid(),
    }).parse(request.body);
    if (b.deposit >= b.price) throw new HttpError(400, 'The deposit must be less than the price');
    if (Math.abs(b.price - b.deposit - b.principal) > 0.005) throw new HttpError(400, 'The amount financed must be the price less the deposit');
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const cust = (await sql<any>`select id, name from customers where tenant_id = ${tenantId} and id = ${b.customer_id}`.execute(trx)).rows[0];
      if (!cust) throw new HttpError(400, 'Choose a customer in this workspace');
      if (b.asset_id) {
        const a = (await sql<any>`select id from gereji_assets where tenant_id = ${tenantId} and id = ${b.asset_id}`.execute(trx)).rows[0];
        if (!a) throw new HttpError(400, 'Choose an asset in this workspace');
      }
      // A retried submit (same key) returns the application it already created.
      await sql`select pg_advisory_xact_lock(hashtext(${'gereji_finance:' + tenantId}))`.execute(trx);
      const again = (await sql<any>`select l.id from finance_loans l join finance_industry_work w on w.id = l.work_id
        where l.tenant_id = ${tenantId} and w.specifications->>'request_key' = ${b.request_key}`.execute(trx)).rows[0];
      if (again) return { id: again.id, replayed: true };
      const country = (await sql<any>`select country from tenants where id = ${tenantId}`.execute(trx)).rows[0]?.country;
      const currency = ({ TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF', BI: 'BIF', ZM: 'ZMW', MW: 'MWK', CD: 'CDF' } as Record<string, string>)[String(country ?? '').toUpperCase()] ?? 'TZS';
      const n = (await sql<{ n: number }>`select coalesce(max(substring(loan_number from ${4}::int)::int), 0) + 1 as n from finance_loans
        where tenant_id = ${tenantId} and loan_number ~ '^AF-[0-9]+$'`.execute(trx)).rows[0].n;
      const loanNumber = `AF-${String(n).padStart(5, '0')}`;
      const spec = { source: 'gereji', asset_id: b.asset_id ?? null, item: b.item_description, price: b.price, deposit: b.deposit, request_key: b.request_key };
      const work = (await sql<any>`insert into finance_industry_work (tenant_id, industry, name, customer_id, currency, budget, specifications, reference, created_by, status)
        values (${tenantId}, 'lending', ${`Asset finance ${loanNumber}: ${b.item_description}`.slice(0, 200)}, ${b.customer_id}, ${currency}, ${b.principal},
          ${JSON.stringify(spec)}, ${`WORK-${loanNumber}`}, ${request.user.sub}, 'draft') returning id`.execute(trx)).rows[0];
      const loan = (await sql<any>`insert into finance_loans (tenant_id, work_id, loan_number, product_name, borrower_name, principal, interest_rate, interest_method,
          term_months, currency, collateral_desc, guarantor_name)
        values (${tenantId}, ${work.id}, ${loanNumber}, 'Asset finance', ${cust.name}, ${b.principal}, ${b.interest_rate}, ${b.interest_method}, ${b.term_months},
          ${currency}, ${b.collateral_desc ?? b.item_description}, ${b.guarantor_name ?? null}) returning id`.execute(trx)).rows[0];
      return { id: loan.id, replayed: false };
    });
    reply.status(out.replayed ? 200 : 201);
    return out;
  });

  server.post('/:id/approve', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Approving finance needs a manager or above');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const l = (await sql<any>`select l.id, l.status, w.created_by from finance_loans l join finance_industry_work w on w.id = l.work_id
        where l.tenant_id = ${tenantId} and l.id = ${id} for update of l`.execute(trx)).rows[0];
      if (!l) throw new HttpError(404, 'Application not found');
      if (l.status !== 'pending') throw new HttpError(409, `Only a pending application can be approved (this one is ${l.status})`);
      if (l.created_by === request.user.sub) throw new HttpError(409, 'Someone other than the person who recorded the application must approve it');
      const r = await sql<any>`update finance_loans set status = 'approved', approved_by = ${request.user.sub}, approved_at = now(), updated_at = now()
        where tenant_id = ${tenantId} and id = ${id} returning id, status, approved_at`.execute(trx);
      return { loan: r.rows[0] };
    });
  });

  /** Cancel an application before any money moves. The loan closes undisbursed; its work record is cancelled with the reason. */
  server.post('/:id/cancel', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Cancelling finance needs a manager or above');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const l = (await sql<any>`select id, status, work_id, disbursed_at from finance_loans where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!l) throw new HttpError(404, 'Application not found');
      if (!['pending', 'approved'].includes(l.status) || l.disbursed_at) throw new HttpError(409, `Only an application not yet disbursed can be cancelled (this one is ${l.status})`);
      await sql`update finance_loans set status = 'closed', updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      await sql`update finance_industry_work set status = 'cancelled', updated_at = now(),
          specifications = specifications || ${JSON.stringify({ cancel_reason: reason, cancelled_by: request.user.sub, cancelled_at: new Date().toISOString() })}::jsonb
        where tenant_id = ${tenantId} and id = ${l.work_id}`.execute(trx);
      return { loan: { id, status: 'closed' } };
    });
  });

  // Cash and bank accounts a disbursement can be paid from / a repayment received into.
  server.get('/money-accounts', async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const st = (await sql<any>`select settings from tenant_settings where tenant_id = ${tenantId}`.execute(trx)).rows[0]?.settings;
      const settings = typeof st === 'string' ? JSON.parse(st) : st ?? {};
      return {
        accounts: (await sql<any>`select code, name from chart_of_accounts where tenant_id = ${tenantId} and type = 'ASSET' and code ~ '^10[0-9][0-9]$' and code <> '1000'
          order by code`.execute(trx)).rows,
        // The books' currency; a loan in any other currency needs the rate used.
        reporting_currency: String(settings?.company?.currency || 'TZS').toUpperCase(),
      };
    });
  });

  server.post('/:id/disburse', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Disbursing finance needs a manager or above');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ paid_from: code.optional(), disbursed_on: day.optional(), reference: z.string().trim().max(100).optional(),
      exchange_rate: z.number().positive().max(1e9).optional() }).parse(request.body ?? {});
    const l = await disburseLoan(T(request), request.user.sub, id, b);
    return { loan: { ...l, principal: Number(l.principal), interest_rate: Number(l.interest_rate), disbursed_amount: l.disbursed_amount == null ? null : Number(l.disbursed_amount), disbursement_fx_rate: l.disbursement_fx_rate == null ? null : Number(l.disbursement_fx_rate) } };
  });

  server.post('/:id/repayments', async (request, reply) => {
    if (!canTakeMoney(request)) throw new HttpError(403, 'Recording a repayment needs finance rights or a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ amount: z.number().positive().max(1e15), payment_date: day.optional(), payment_method: z.string().trim().max(50).optional(),
      reference: z.string().trim().min(1).max(100), received_into: code.optional(), exchange_rate: z.number().positive().max(1e9).optional() }).parse(request.body);
    const r = await recordLoanRepayment(T(request), request.user.sub, id, b);
    reply.status(201);
    return { repayment: repaymentOut(r) };
  });

  /** Early payoff: principal outstanding + interest already due; later interest is waived. */
  server.post('/:id/payoff', async (request, reply) => {
    if (!canTakeMoney(request)) throw new HttpError(403, 'Recording a payoff needs finance rights or a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ expected_amount: z.number().positive().max(1e15), payment_date: day.optional(), payment_method: z.string().trim().max(50).optional(),
      reference: z.string().trim().min(1).max(100), received_into: code.optional(), exchange_rate: z.number().positive().max(1e9).optional() }).parse(request.body);
    const r = await payoffLoan(T(request), request.user.sub, id, b);
    reply.status(201);
    return { repayment: repaymentOut(r) };
  });

  server.post('/repayments/:rid/reverse', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Reversing a repayment needs a manager or above');
    const { rid } = z.object({ rid: uuid }).parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(request.body);
    return { repayment: repaymentOut(await reverseLoanRepayment(T(request), request.user.sub, rid, reason)) };
  });

  server.post('/credits/:cid/refund', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Refunding an overpayment needs a manager or above');
    const { cid } = z.object({ cid: uuid }).parse(request.params);
    const b = z.object({ reference: z.string().trim().max(200).optional(), paid_from: code.optional() }).parse(request.body ?? {});
    const c = await refundLoanCredit(T(request), request.user.sub, cid, b.reference, b.paid_from);
    return { credit: { ...c, amount: Number(c.amount) } };
  });
}
