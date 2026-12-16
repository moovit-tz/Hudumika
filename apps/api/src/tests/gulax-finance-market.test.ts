import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

// Brief §7: financing marketplace from comparison through ownership release, across separate
// dealer and lender workspaces. Disposable tenants, "FIXTURE" records, no real money.

let dealer: TestTenant, lenderA: TestTenant, lenderB: TestTenant, outsider: TestTenant, platform: TestTenant, winner: TestTenant;
let customer: string, app: string, productA: string, productB: string, shareA: string, shareB: string, offerA: string, offerB: string, agreement: string, saleInvoice: string;
const M = '/v1/gulax/finance-market';
const call = async (method: any, url: string, payload?: any, t: TestTenant | { token: string } = dealer) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const slugOf = async (t: TestTenant) => (await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', t.tenantId).executeTakeFirstOrThrow()).slug;

async function ledger(t: TestTenant, loanId: string) {
  const rows = await withTenant(t.tenantId, trx => sql<{ code: string; net: string }>`select a.code, sum(l.debit - l.credit)::text as net from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id
    where e.tenant_id = ${t.tenantId} and l.dimensions ->> 'loan_id' = ${loanId} group by a.code`.execute(trx));
  return Object.fromEntries(rows.rows.map(r => [r.code, Number(r.net)]));
}

beforeAll(async () => {
  [dealer, lenderA, lenderB, outsider] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant(), createTestTenant()]);
  platform = await createTestTenant('SUPER_ADMIN');
  await registerGulaxBusiness(dealer.tenantId, 'dealer');
  for (const t of [dealer, lenderA, lenderB, outsider]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  await withTenant(dealer.tenantId, async trx => {
    customer = (await trx.insertInto('customers').values({ tenant_id: dealer.tenantId, name: 'FIXTURE Buyer Amina', phone: '+255700000301', email: 'fixture-buyer@example.com' } as any).returning('id').executeTakeFirstOrThrow()).id;
    // The dealer's own sale invoice for the vehicle (40m), against which the lender's payout lands.
    saleInvoice = (await trx.insertInto('sales_invoices').values({ tenant_id: dealer.tenantId, invoice_number: 'FX-SALE-1', customer_id: customer, client_address: JSON.stringify([]), currency: 'TZS',
      exchange_rate: 1, status: 'Unpaid', received: 0, version: 1, created_by: dealer.userId } as any).returning('id').executeTakeFirstOrThrow()).id;
    await trx.insertInto('sales_invoice_lines').values({ invoice_id: saleInvoice, name: 'FIXTURE Toyota Hilux 2.8 GD-6', unit: 'each', rate: 40000000, qty: 1, tax_pct: 0, currency: 'TZS', sort_order: 0 } as any).execute();
  });
}, 180000);

afterAll(async () => {
  for (const t of [dealer, lenderA, lenderB, outsider, platform]) if (t) {
    for (const tbl of ['gulax_finance_agreements', 'gulax_finance_offers', 'gulax_finance_shares', 'gulax_finance_documents', 'gulax_finance_applications', 'gulax_finance_dealer_auths', 'gulax_finance_products', 'gulax_finance_providers'])
      await withTenant(t.tenantId, trx => sql`delete from ${sql.table(tbl)} where ${sql.ref(tbl === 'gulax_finance_providers' || tbl === 'gulax_finance_products' ? 'provider_tenant_id' : tbl === 'gulax_finance_dealer_auths' ? 'provider_tenant_id' : 'origin_tenant_id')} = ${t.tenantId}`.execute(trx)).catch(e => console.log('cleanup', tbl, (e as Error).message));
    for (const tbl of ['finance_loan_credits', 'finance_loan_repayments', 'finance_loan_schedule', 'finance_loans', 'finance_industry_work', 'invoice_payments', 'sales_invoice_lines'])
      await withTenant(t.tenantId, trx => tbl === 'sales_invoice_lines' ? sql`delete from sales_invoice_lines where invoice_id in (select id from sales_invoices where tenant_id = ${t.tenantId})`.execute(trx)
        : sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`.execute(trx)).catch(() => {});
    await withTenant(t.tenantId, trx => sql`delete from sales_invoices where tenant_id = ${t.tenantId}`.execute(trx)).catch(() => {});
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup().catch(e => console.log('cleanup tenant', (e as Error).message, t.tenantId));
  }
}, 180000);

it('lenders appear only once the platform has verified them, and publish versioned terms', async () => {
  for (const [t, name] of [[lenderA, 'FIXTURE Faida Bank'], [lenderB, 'FIXTURE Mkopo Leasing']] as const) {
    expect((await call('PUT', `${M}/provider`, { display_name: name, kind: 'bank', licence_ref: `FX-BOT-${name.length}` }, t)).statusCode).toBe(200);
    expect((await call('POST', `${M}/provider/publish`, { publish: true }, t)).statusCode).toBe(409);       // not verified yet
  }
  const list = (await call('GET', '/v1/platform/gulax-finance/providers', undefined, platform)).json().providers;
  for (const t of [lenderA, lenderB]) {
    const p = list.find((x: any) => x.provider_tenant_id === t.tenantId);
    expect((await call('POST', `/v1/platform/gulax-finance/providers/${p.id}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, lenderA)).statusCode).toBe(403);
    expect((await call('POST', `/v1/platform/gulax-finance/providers/${p.id}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, platform)).statusCode).toBe(200);
    expect((await call('POST', `${M}/provider/publish`, { publish: true }, t)).statusCode).toBe(200);
  }
  const base = { currency: 'TZS', min_amount: 5000000, max_amount: 100000000, min_term_months: 6, max_term_months: 60, arrangement_fee_pct: 2, min_deposit_pct: 20, asset_classes: ['car'], required_documents: ['national_id', 'payslip'] };
  const a = await call('POST', `${M}/products`, { ...base, product_key: 'car-standard', name: 'FIXTURE car loan', rate_pct: 18, rate_method: 'reducing_balance', max_balloon_pct: 30 }, lenderA);
  expect(a.statusCode, a.body).toBe(201); productA = a.json().product.id;
  const b = await call('POST', `${M}/products`, { ...base, product_key: 'car-lease', name: 'FIXTURE car lease', rate_pct: 15, rate_method: 'flat' }, lenderB);
  productB = b.json().product.id;
  for (const [t, id] of [[lenderA, productA], [lenderB, productB]] as const) expect((await call('POST', `${M}/products/${id}/publish`, {}, t)).statusCode).toBe(200);
  expect((await call('POST', `${M}/products/${productA}/publish`, {}, lenderA)).statusCode).toBe(409);       // already published
});

it('the dealer compares lenders; only an authorised dealer can apply', async () => {
  const q = `${M}/market?asset_class=car&cash_price=40000000&deposit=10000000&term_months=36&currency=TZS`;
  let m = (await call('GET', q)).json();
  m.options = m.options.filter((o: any) => [productA, productB].includes(o.product_id));   // other lenders may be on the market too
  expect(m.options).toHaveLength(2);
  expect(m.options.every((o: any) => !o.eligible && o.not_eligible_because.some((r: string) => /authorised dealer/.test(r)))).toBe(true);
  for (const t of [lenderA, lenderB]) expect((await call('POST', `${M}/dealers`, { dealer_workspace: await slugOf(dealer), currency: 'TZS', max_amount: 60000000 }, t)).statusCode).toBe(201);
  m = (await call('GET', q)).json();
  const a = m.options.find((o: any) => o.product_id === productA);
  expect(a.eligible).toBe(true);
  expect(a.indicative).toMatchObject({ cash_price: 40000000, deposit: 10000000, amount_financed: 30000000, term_months: 36, fees: 600000 });
  expect(a.indicative.instalment).toBeCloseTo(1084571.81, 0);              // 30m over 36 months at 18% reducing
  expect(m.basis).toMatch(/Not an offer/);
  expect(m.options.find((o: any) => o.product_id === productB).indicative.total_interest).toBe(13500000);   // 30m × 15% × 3 years, flat
});

it('an application reaches lenders only under consent, and each sees only the documents consented', async () => {
  const key = randomUUID();
  const r = await call('POST', `${M}/applications`, { customer_id: customer, vehicle_description: 'FIXTURE Toyota Hilux 2.8 GD-6 (2024)', vehicle_identifier: 'FXVIN0000000001', asset_class: 'car',
    currency: 'TZS', cash_price: 40000000, deposit: 10000000, requested_term_months: 36, applicant_id_number: 'FX-NIDA-19900101', monthly_income: 4500000, request_key: key });
  expect(r.statusCode, r.body).toBe(201); app = r.json().id;
  expect((await call('POST', `${M}/applications`, { customer_id: customer, vehicle_description: 'FIXTURE Toyota Hilux 2.8 GD-6 (2024)', asset_class: 'car', currency: 'TZS', cash_price: 40000000,
    deposit: 10000000, requested_term_months: 36, request_key: key })).json().replayed).toBe(true);
  for (const kind of ['national_id', 'payslip']) expect((await call('POST', `${M}/applications/${app}/documents`, { kind, file_name: `fixture-${kind}.pdf`, file_ref: `fixture/${kind}` })).statusCode).toBe(201);
  // The lenders can't see it before submission.
  expect((await call('GET', `${M}/applications/${app}`, undefined, lenderA)).statusCode).toBe(404);
  const sub = await call('POST', `${M}/applications/${app}/submit`, { consent: { text_version: 'gulax-finance-consent-2026-12', customer_agreed: true },
    lenders: [{ product_id: productA, document_kinds: ['national_id', 'payslip'] }, { product_id: productB, document_kinds: ['national_id'] }] });
  expect(sub.statusCode, sub.body).toBe(200); expect(sub.json().shares_created).toBe(2);
  const seenA = (await call('GET', `${M}/applications/${app}`, undefined, lenderA)).json();
  const seenB = (await call('GET', `${M}/applications/${app}`, undefined, lenderB)).json();
  expect(seenA.documents.map((d: any) => d.kind).sort()).toEqual(['national_id', 'payslip']);
  expect(seenB.documents.map((d: any) => d.kind)).toEqual(['national_id']);
  expect(seenB.shares).toHaveLength(1);                                     // B can't see A's share
  shareA = seenA.shares[0].id; shareB = seenB.shares[0].id;
  expect((await call('GET', `${M}/applications/${app}`, undefined, outsider)).statusCode).toBe(404);
});

it('lenders review, ask for more, and make versioned offers; indicative terms cannot be accepted', async () => {
  expect((await call('POST', `${M}/shares/${shareA}/request-info`, { note: 'FIXTURE three months of bank statements' }, lenderA)).statusCode).toBe(200);
  expect((await call('GET', `${M}/applications/${app}`)).json().next_actor).toBe('dealer');
  expect((await call('POST', `${M}/shares/${shareA}/respond`, { note: 'FIXTURE statements attached', add_document_kinds: ['bank_statement'] })).statusCode).toBe(200);
  const ind = await call('POST', `${M}/shares/${shareA}/offers`, { kind: 'indicative' }, lenderA);
  expect(ind.statusCode, ind.body).toBe(201);
  expect((await call('POST', `${M}/offers/${ind.json().offer.id}/accept`, { customer_confirmed: true, request_key: randomUUID() })).statusCode).toBe(409);
  expect((await call('POST', `${M}/shares/${shareA}/offers`, { kind: 'approved', balloon: 20000000 }, lenderA)).statusCode).toBe(409);     // above the 30% balloon cap
  const appr = await call('POST', `${M}/shares/${shareA}/offers`, { kind: 'approved', term_months: 36 }, lenderA);
  expect(appr.statusCode, appr.body).toBe(201); offerA = appr.json().offer.id;
  expect(appr.json().offer).toMatchObject({ version: 2, kind: 'approved', amount_financed: '30000000.00' });
  offerB = (await call('POST', `${M}/shares/${shareB}/offers`, { kind: 'approved' }, lenderB)).json().offer.id;
  const view = (await call('GET', `${M}/applications/${app}`)).json();
  expect(view.offers.find((o: any) => o.version === 1 && o.share_id === shareA).status).toBe('superseded');
});

it('accepting two lenders\' offers at once: exactly one agreement, the other refused', async () => {
  const [x, y] = await Promise.all([
    call('POST', `${M}/offers/${offerA}/accept`, { customer_confirmed: true, request_key: randomUUID() }),
    call('POST', `${M}/offers/${offerB}/accept`, { customer_confirmed: true, request_key: randomUUID() }),
  ]);
  const ok = [x, y].filter(r => r.statusCode === 201);
  expect(ok, `${x.statusCode} ${x.body} | ${y.statusCode} ${y.body}`).toHaveLength(1);
  expect([x, y].find(r => r.statusCode !== 201)!.statusCode).toBe(409);
  // Whichever lender won funds the purchase for the rest of the journey.
  agreement = ok[0].json().agreement.id;
  const g = await withTenant(dealer.tenantId, async trx => (await sql<any>`select provider_tenant_id from gulax_finance_agreements where id = ${agreement}`.execute(trx)).rows[0]);
  winner = g.provider_tenant_id === lenderA.tenantId ? lenderA : lenderB;
  const count = await withTenant(dealer.tenantId, async trx => Number((await sql<any>`select count(*)::int n from gulax_finance_agreements where application_id = ${app} and stage <> 'cancelled'`.execute(trx)).rows[0].n));
  expect(count).toBe(1);
});

it('conditions, then payout in the lender\'s own ledger (retry-safe), dealer receipt and handover', async () => {
  const c0 = await call('POST', `${M}/agreements/${agreement}/confirm-conditions`, {}, winner);
  expect(c0.statusCode).toBe(409); expect(c0.json().error).toMatch(/deposit.*insurance/);
  expect((await call('POST', `${M}/agreements/${agreement}/deposit`, { evidence: 'FIXTURE deposit receipt DR-77' })).statusCode).toBe(200);
  expect((await call('POST', `${M}/agreements/${agreement}/insurance`, { kind: 'external', insurer: 'FIXTURE Bima Ltd', policy_number: 'FX-POL-1', valid_to: '2027-12-31', lender_noted: false })).statusCode).toBe(409);
  expect((await call('POST', `${M}/agreements/${agreement}/insurance`, { kind: 'external', insurer: 'FIXTURE Bima Ltd', policy_number: 'FX-POL-1', valid_to: '2027-12-31', lender_noted: true })).statusCode).toBe(200);
  expect((await call('POST', `${M}/agreements/${agreement}/confirm-conditions`, {}, winner)).statusCode).toBe(200);
  expect((await call('POST', `${M}/agreements/${agreement}/dealer-receipt`, { invoice_id: saleInvoice, bank_reference: 'FX-EFT-1' })).statusCode).toBe(409);   // not paid out yet
  const [d1, d2] = await Promise.all([
    call('POST', `${M}/agreements/${agreement}/disburse`, { bank_reference: 'FX-EFT-1', paid_from: '1010' }, winner),
    call('POST', `${M}/agreements/${agreement}/disburse`, { bank_reference: 'FX-EFT-1', paid_from: '1010' }, winner),
  ]);
  expect([d1.statusCode, d2.statusCode].filter(s => s === 200).length, `${d1.body} | ${d2.body}`).toBeGreaterThanOrEqual(1);
  const loanId = (d1.statusCode === 200 && d1.json().loan_id) || (await withTenant(winner.tenantId, async trx => (await sql<any>`select lender_loan_id from gulax_finance_agreements where id = ${agreement}`.execute(trx)).rows[0].lender_loan_id));
  expect(await ledger(winner, loanId)).toEqual({ '1140': 30000000, '1010': -30000000 });                  // paid out once
  const loans = await withTenant(winner.tenantId, async trx => Number((await sql<any>`select count(*)::int n from finance_loans where tenant_id = ${winner.tenantId}`.execute(trx)).rows[0].n));
  expect(loans).toBe(1);
  const rc = await call('POST', `${M}/agreements/${agreement}/dealer-receipt`, { invoice_id: saleInvoice, bank_reference: 'FX-EFT-1' });
  expect(rc.statusCode, rc.body).toBe(200);
  expect((await call('POST', `${M}/agreements/${agreement}/dealer-receipt`, { invoice_id: saleInvoice, bank_reference: 'FX-EFT-1' })).json().replayed).toBe(true);
  const inv = await withTenant(dealer.tenantId, async trx => (await sql<any>`select received::float8 as received from sales_invoices where id = ${saleInvoice}`.execute(trx)).rows[0]);
  expect(inv.received).toBe(30000000);
  expect((await call('POST', `${M}/agreements/${agreement}/handover`, { note: 'FIXTURE keys and logbook copy handed to buyer', odometer: 12 })).statusCode).toBe(200);
  const view = (await call('GET', `${M}/applications/${app}`)).json();
  expect(view.application.status).toBe('handed_over'); expect(view.agreement.stage).toBe('handed_over');
});

it('repayment, reversal, payoff, and collateral release only once the ledger shows it paid', async () => {
  const loanId = (await call('GET', `${M}/agreements/${agreement}/loan`, undefined, winner)).json().loan.id;
  const F = '/v1/gulax/financing';
  const p1 = await call('POST', `${F}/${loanId}/repayments`, { amount: 500000, reference: 'FX-REPAY-1' }, winner);
  expect(p1.statusCode, p1.body).toBe(201);
  expect((await call('POST', `${M}/agreements/${agreement}/sync`, {}, winner)).json().stage).toBe('repaying');
  expect((await call('POST', `${M}/agreements/${agreement}/release`, { evidence: 'FIXTURE logbook release letter' }, winner)).statusCode).toBe(409);
  expect((await call('POST', `${F}/repayments/${p1.json().repayment.id}/reverse`, { reason: 'FIXTURE cheque bounced' }, winner)).statusCode).toBe(200);
  let loan = (await call('GET', `${M}/agreements/${agreement}/loan`, undefined, winner)).json();
  expect(loan.balances.principal_outstanding).toBe(30000000);
  expect((await call('POST', `${F}/${loanId}/payoff`, { expected_amount: 1, reference: 'FX-PAYOFF' }, winner)).statusCode).toBe(409);          // stale figure refused
  const payoff = await call('POST', `${F}/${loanId}/payoff`, { expected_amount: loan.balances.payoff_today, reference: 'FX-PAYOFF', received_into: '1010' }, winner);
  expect(payoff.statusCode, payoff.body).toBe(201);
  expect((await call('POST', `${M}/agreements/${agreement}/sync`, {}, winner)).json().stage).toBe('paid_off');
  const g = await ledger(winner, loanId);
  expect(g['1140']).toBe(0);                                                // receivable cleared, nothing more
  const rel = await call('POST', `${M}/agreements/${agreement}/release`, { evidence: 'FIXTURE logbook release letter LR-9' }, winner);
  expect(rel.statusCode, rel.body).toBe(200);
  loan = (await call('GET', `${M}/applications/${app}`)).json();
  expect(loan.agreement.stage).toBe('released');
  expect(loan.events.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['offer_accepted', 'conditions_met', 'disbursed', 'dealer_received', 'handed_over', 'stage_paid_off', 'collateral_released']));
});

it('a lender may move only the status of an application it funds — never its other fields, never someone else\'s', async () => {
  const tryAs = (t: TestTenant, q: ReturnType<typeof sql>) => withTenant(t.tenantId, async trx => { await q.execute(trx); }).then(() => 'ok', (e: any) => e.code);
  expect(await tryAs(winner, sql`update gulax_finance_applications set applicant_name = 'FIXTURE tampered' where id = ${app}`)).toBe('42501');
  expect(await tryAs(winner, sql`update gulax_finance_applications set status = 'withdrawn' where id = ${app}`)).toBe('42501');
  const other = winner === lenderA ? lenderB : lenderA;
  await tryAs(other, sql`update gulax_finance_applications set status = 'closed' where id = ${app}`);   // no agreement: zero rows visible to update
  const row = await withTenant(dealer.tenantId, async trx => (await sql<any>`select status, applicant_name from gulax_finance_applications where id = ${app}`.execute(trx)).rows[0]);
  expect(row.applicant_name).not.toBe('FIXTURE tampered'); expect(row.status).toBe('closed');
});
