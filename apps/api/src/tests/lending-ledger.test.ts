import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Lending reaches the general ledger (migration 961), through Gereji financing.
// Disposable tenants (created and deleted here); "FIXTURE" customer.

let a: TestTenant, b: TestTenant;
let manager: { userId: string; token: string }, junior: { userId: string; token: string };
let customer: string, loan: string;
const F = '/v1/gereji/financing';
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

/** Net debit by account code for everything posted against this loan (originals and their reversals). */
async function ledger(tenantId: string, loanId: string) {
  const rows = await withTenant(tenantId, trx => sql<{ code: string; net: string }>`
    select a.code, sum(l.debit - l.credit)::text as net
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id
     where e.tenant_id = ${tenantId} and l.dimensions ->> 'loan_id' = ${loanId}
     group by a.code`.execute(trx));
  return Object.fromEntries(rows.rows.map(r => [r.code, Number(r.net)]));
}

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  manager = await a.addUser('MANAGER'); junior = await a.addUser('JUNIOR');
  for (const t of [a, b]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  customer = (await withTenant(a.tenantId, trx => trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Borrower' } as any).returning('id').executeTakeFirstOrThrow())).id;
  // 1,200,000 over 12 months at 0% keeps the arithmetic obvious: 100,000 a month.
  const app = await call('POST', F, { customer_id: customer, item_description: 'FIXTURE tractor', price: 1500000, deposit: 300000, principal: 1200000,
    interest_rate: 12, interest_method: 'flat', term_months: 12, request_key: randomUUID() });
  expect(app.statusCode, app.body).toBe(201); loan = app.json().id;
}, 120000);

afterAll(async () => {
  for (const t of [a, b]) if (t) {
    await withTenant(t.tenantId, async trx => {
      await sql`delete from finance_loan_credits where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from finance_loan_repayments where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from finance_loan_schedule where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from finance_loans where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from finance_industry_work where tenant_id = ${t.tenantId}`.execute(trx);
    });
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute();
    await t.cleanup();
  }
}, 120000);

it('nothing can be repaid before disbursement, and only a manager disburses', async () => {
  expect((await call('POST', `${F}/${loan}/approve`, {}, manager.token)).statusCode).toBe(200);
  const early = await call('POST', `${F}/${loan}/repayments`, { amount: 112000, reference: 'FX-EARLY' }, manager.token);
  expect(early.statusCode).toBe(409);
  expect((await call('POST', `${F}/${loan}/disburse`, {}, junior.token)).statusCode).toBe(403);
  expect((await call('POST', `${F}/${loan}/disburse`, { paid_from: '4000' }, manager.token)).statusCode).toBe(400);   // not a cash/bank account
});

it('disbursement posts Dr 1140 / Cr the bank and stores a schedule dated from the payout day', async () => {
  const d = await call('POST', `${F}/${loan}/disburse`, { paid_from: '1010', disbursed_on: '2026-12-01', reference: 'FX-TT-1' }, manager.token);
  expect(d.statusCode, d.body).toBe(200);
  expect(d.json().loan.status).toBe('active');
  expect(await ledger(a.tenantId, loan)).toEqual({ '1140': 1200000, '1010': -1200000 });
  const again = await call('POST', `${F}/${loan}/disburse`, { paid_from: '1010' }, manager.token);
  expect(again.statusCode).toBe(409);
  const detail = (await call('GET', `${F}/${loan}`)).json();
  expect(detail.schedule.stored).toBe(true);
  expect(detail.schedule.rows[0].due_date.slice(0, 10)).toBe('2027-01-01');
  expect(detail.balance.principal_outstanding).toBe(1200000);
  expect(detail.balance.interest_outstanding).toBe(144000);          // 12% flat on 1.2m for a year
});

it('a repayment splits into principal and interest in the ledger; a retry does not post twice', async () => {
  expect((await call('POST', `${F}/${loan}/repayments`, { amount: 112000, reference: 'FX-R1' }, junior.token)).statusCode).toBe(403);
  const r = await call('POST', `${F}/${loan}/repayments`, { amount: 112000, reference: 'FX-R1', payment_date: '2027-01-01', received_into: '1021' }, manager.token);
  expect(r.statusCode, r.body).toBe(201);
  expect(r.json().repayment.interest_part).toBe(12000); expect(r.json().repayment.principal_part).toBe(100000);
  const replay = await call('POST', `${F}/${loan}/repayments`, { amount: 112000, reference: 'FX-R1', received_into: '1021' }, manager.token);
  expect(replay.json().repayment.id).toBe(r.json().repayment.id);
  expect(await ledger(a.tenantId, loan)).toEqual({ '1140': 1100000, '1010': -1200000, '1021': 112000, '4610': -12000 });
});

it('reversing a repayment voids its entry and reopens the instalment', async () => {
  const r = await call('POST', `${F}/${loan}/repayments`, { amount: 50000, reference: 'FX-R2', payment_date: '2027-01-15' }, manager.token);
  expect(r.statusCode, r.body).toBe(201);
  const rid = r.json().repayment.id;
  expect((await call('POST', `${F}/repayments/${rid}/reverse`, { reason: 'FIXTURE cheque bounced' }, junior.token)).statusCode).toBe(403);
  const rev = await call('POST', `${F}/repayments/${rid}/reverse`, { reason: 'FIXTURE cheque bounced' }, manager.token);
  expect(rev.statusCode, rev.body).toBe(200);
  expect(await ledger(a.tenantId, loan)).toEqual({ '1140': 1100000, '1010': -1200000, '1021': 112000, '4610': -12000 });
  const detail = (await call('GET', `${F}/${loan}`)).json();
  expect(detail.balance.principal_outstanding).toBe(1100000);
  expect(detail.schedule.rows[1].status).toBe('pending');
});

it('an overpayment closes the loan, is held as 2150, and its refund pays it out', async () => {
  const before = (await call('GET', `${F}/${loan}`)).json().balance;
  const owed = before.principal_outstanding + before.interest_outstanding;
  const r = await call('POST', `${F}/${loan}/repayments`, { amount: owed + 5000, reference: 'FX-R3', payment_date: '2027-02-01' }, manager.token);
  expect(r.statusCode, r.body).toBe(201);
  const detail = (await call('GET', `${F}/${loan}`)).json();
  expect(detail.loan.status).toBe('closed');
  expect(detail.credits).toHaveLength(1); expect(detail.credits[0].amount).toBe(5000);
  let g = await ledger(a.tenantId, loan);
  expect(g['1140']).toBe(0); expect(g['2150']).toBe(-5000); expect(g['4610']).toBe(-144000);
  const ref = await call('POST', `${F}/credits/${detail.credits[0].id}/refund`, { paid_from: '1001', reference: 'FX-REFUND' }, manager.token);
  expect(ref.statusCode, ref.body).toBe(200);
  g = await ledger(a.tenantId, loan);
  expect(g['2150']).toBe(0); expect(g['1001']).toBe(-5000);
  // Once the overpayment has gone back to the borrower, the repayment that created it can't be reversed.
  const rev = await call('POST', `${F}/repayments/${r.json().repayment.id}/reverse`, { reason: 'FIXTURE too late' }, manager.token);
  expect(rev.statusCode).toBe(409); expect(rev.json().error).toMatch(/already refunded/);
  // Cash in = everything borrowed back plus interest, less the refund, less the payout.
  expect(g['1010'] + g['1021'] + g['1001']).toBe(-1200000 + 1200000 + 144000);
});

it('a foreign-currency loan needs the rate, and the ledger is in the reporting currency', async () => {
  const app = await call('POST', F, { customer_id: customer, item_description: 'FIXTURE generator', price: 1000, deposit: 0, principal: 1000,
    interest_rate: 0, interest_method: 'flat', term_months: 2, request_key: randomUUID() });
  const usd = app.json().id;
  await withTenant(a.tenantId, trx => trx.updateTable('finance_loans').set({ currency: 'USD' }).where('tenant_id', '=', a.tenantId).where('id', '=', usd).execute());
  expect((await call('POST', `${F}/${usd}/approve`, {}, manager.token)).statusCode).toBe(200);
  const noRate = await call('POST', `${F}/${usd}/disburse`, {}, manager.token);
  expect(noRate.statusCode).toBe(400); expect(noRate.json().error).toMatch(/exchange rate/);
  expect((await call('POST', `${F}/${usd}/disburse`, { exchange_rate: 2600 }, manager.token)).statusCode).toBe(200);
  expect(await ledger(a.tenantId, usd)).toEqual({ '1140': 2600000, '1010': -2600000 });
});

it('keeps other workspaces out', async () => {
  expect((await call('GET', `${F}/${loan}`, undefined, b.token)).statusCode).toBe(404);
  expect((await call('POST', `${F}/${loan}/repayments`, { amount: 1, reference: 'FX-X' }, b.token)).statusCode).toBe(404);
});
