import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { INSURANCE_CONSENT_VERSION } from '../routes/gulax-insurance-market.routes.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

// Brief §7 combined journey: select vehicle → compare lenders → conditional approval → obtain eligible
// insurance → satisfy the lender → fund the dealer → hand over → policy, loan and service record visible.
// One insurance attempt fails while the financing agreement stays alive. Disposable tenants only.

let dealer: TestTenant, lender: TestTenant, insurer: TestTenant, platform: TestTenant;
let customer: string, app: string, agreement: string, request: string, product: string;
const F = '/v1/gulax/finance-market', I = '/v1/gulax/insurance-market';
const call = async (method: any, url: string, payload?: any, t: TestTenant = dealer) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const slugOf = async (t: TestTenant) => (await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', t.tenantId).executeTakeFirstOrThrow()).slug;

beforeAll(async () => {
  [dealer, lender, insurer] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant()]);
  platform = await createTestTenant('SUPER_ADMIN');
  await registerGulaxBusiness(dealer.tenantId, 'dealer');
  for (const t of [dealer, lender, insurer]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  customer = await withTenant(dealer.tenantId, async trx => (await trx.insertInto('customers').values({ tenant_id: dealer.tenantId, name: 'FIXTURE Buyer Zawadi', phone: '+255700000501' } as any)
    .returning('id').executeTakeFirstOrThrow()).id);

  // Lender and insurer, each verified by the platform, with published terms and the dealer authorised.
  await call('PUT', `${F}/provider`, { display_name: 'FIXTURE Faida Bank', kind: 'bank', licence_ref: 'FX-BOT-1' }, lender);
  const lp = (await call('GET', `${F}/provider`, undefined, lender)).json().provider.id;
  await call('POST', `/v1/platform/gulax-finance/providers/${lp}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, platform);
  await call('POST', `${F}/provider/publish`, { publish: true }, lender);
  const fp = (await call('POST', `${F}/products`, { product_key: 'car', name: 'FIXTURE car loan', currency: 'TZS', min_amount: 5000000, max_amount: 100000000, min_term_months: 6,
    max_term_months: 60, rate_pct: 18, rate_method: 'reducing_balance', min_deposit_pct: 20, asset_classes: ['car'], insurance_required: true }, lender)).json().product.id;
  await call('POST', `${F}/products/${fp}/publish`, {}, lender);
  await call('POST', `${F}/dealers`, { dealer_workspace: await slugOf(dealer), currency: 'TZS' }, lender);

  await call('PUT', `${I}/provider`, { display_name: 'FIXTURE Bima Bora', kind: 'insurer', licence_ref: 'FX-TIRA-1' }, insurer);
  const ip = (await call('GET', `${I}/provider`, undefined, insurer)).json().provider.id;
  await call('POST', `/v1/platform/gulax-insurance/providers/${ip}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, platform);
  await call('POST', `${I}/provider/publish`, { publish: true }, insurer);
  product = (await call('POST', `${I}/products`, { product_key: 'motor', name: 'FIXTURE Motor Comprehensive', cover_type: 'comprehensive', currency: 'TZS', asset_classes: ['car'],
    max_sum_insured: 200000000, base_rate_pct: 3.5, excess_pct: 10, excess_min: 250000, terms_text: 'FIXTURE wording for accidental loss or damage, subject to excess.' }, insurer)).json().product.id;
  await call('POST', `${I}/products/${product}/publish`, {}, insurer);
  await call('POST', `${I}/distributors`, { distributor_workspace: await slugOf(dealer), commission_pct: 10, may_collect_premium: false }, insurer);
}, 240000);

afterAll(async () => {
  for (const t of [dealer, lender, insurer, platform].filter(Boolean)) {
    const q = (s: any) => withTenant(t.tenantId, trx => s.execute(trx)).catch(() => {});
    await q(sql`update gulax_finance_agreements set insurance_binding_id = null where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_ins_bindings where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_ins_requests where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_finance_agreements where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_finance_applications where origin_tenant_id = ${t.tenantId}`);
  }
  for (const t of [dealer, lender, insurer, platform].filter(Boolean)) {
    const q = (s: any) => withTenant(t.tenantId, trx => s.execute(trx)).catch(() => {});
    for (const tbl of ['gulax_ins_distributors', 'gulax_ins_products', 'gulax_ins_providers', 'gulax_finance_dealer_auths', 'gulax_finance_products', 'gulax_finance_providers'])
      await q(sql`delete from ${sql.table(tbl)} where provider_tenant_id = ${t.tenantId}`);
    for (const tbl of ['finance_insurance_policies', 'finance_loan_schedule', 'finance_loans', 'finance_industry_work']) await q(sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`);
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup().catch(e => console.log('cleanup tenant', (e as Error).message));
  }
}, 180000);

it('conditional approval for the vehicle, then insurance quoted from the financing application names the lender', async () => {
  const a = await call('POST', `${F}/applications`, { customer_id: customer, vehicle_description: 'FIXTURE Mazda CX-5 (2022)', vehicle_identifier: 'FXVIN0000000501', asset_class: 'car',
    currency: 'TZS', cash_price: 30000000, deposit: 8000000, requested_term_months: 36, request_key: randomUUID() });
  expect(a.statusCode, a.body).toBe(201);
  app = a.json().id;
  await call('POST', `${F}/applications/${app}/submit`, { consent: { text_version: 'gulax-finance-consent-2026-12', customer_agreed: true }, lenders: [{ product_id: (await call('GET', `${F}/products`, undefined, lender)).json().products[0].id }] });
  const share = (await call('GET', `${F}/applications/${app}`, undefined, lender)).json().shares[0].id;
  const offer = (await call('POST', `${F}/shares/${share}/offers`, { kind: 'approved' }, lender)).json().offer.id;
  agreement = (await call('POST', `${F}/offers/${offer}/accept`, { customer_confirmed: true, request_key: randomUUID() })).json().agreement.id;
  const blocked = await call('POST', `${F}/agreements/${agreement}/confirm-conditions`, {}, lender);
  expect(blocked.json().error).toMatch(/insurance/);                                    // the lender needs cover first

  const r = await call('POST', `${I}/requests`, { source: 'finance_application', finance_application_id: app, cover_type: 'comprehensive', cover_start: new Date().toISOString().slice(0, 10), request_key: randomUUID() });
  expect(r.statusCode, r.body).toBe(201);
  request = r.json().request.id;
  expect(r.json().request).toMatchObject({ holder_name: 'FIXTURE Buyer Zawadi', asset_description: 'FIXTURE Mazda CX-5 (2022)', asset_identifier: 'FXVIN0000000501',
    interested_party: 'FIXTURE Faida Bank', currency: 'TZS' });
  expect(Number(r.json().request.sum_insured)).toBe(30000000);
  await call('POST', `${I}/requests/${request}/submit`, { consent: { text_version: INSURANCE_CONSENT_VERSION, customer_agreed: true }, insurers: [{ product_id: product }] });
});

it('the first insurance attempt fails at issuance; the financing agreement stays alive and says who acts next', async () => {
  const share = (await call('GET', `${I}/requests`, undefined, insurer)).json().received[0].share_id;
  const q = (await call('POST', `${I}/shares/${share}/quotes`, {}, insurer)).json().quote;
  const b = (await call('POST', `${I}/quotes/${q.id}/accept`, { version: 1, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() })).json().binding;
  expect((await call('POST', `${I}/bindings/${b.id}/finance-agreement`, { agreement_id: agreement })).statusCode).toBe(409);      // not issued: can't satisfy the lender
  await call('POST', `${I}/bindings/${b.id}/collect`, { amount: Number(b.premium_due), reference: 'FX-BANK-1', request_key: 'fx-j-collect-1' }, insurer);
  await call('POST', `${I}/bindings/${b.id}/decide`, { decision: 'bound', note: 'Bound at branch' }, insurer);
  await call('POST', `${I}/bindings/${b.id}/issuance-failed`, { reason: 'Certificate rejected by regulator portal' }, insurer);
  const g = await withTenant(dealer.tenantId, async trx => (await sql<any>`select stage, insurance_confirmed_at from gulax_finance_agreements where id = ${agreement}`.execute(trx)).rows[0]);
  expect(g).toMatchObject({ stage: 'contracted', insurance_confirmed_at: null });
  const view = (await call('GET', `${I}/requests/${request}`)).json().bindings[0];
  expect(view.next).toMatchObject({ actor: 'insurer', action: 'refund the customer' });
  await call('POST', `${I}/bindings/${b.id}/refund`, { amount: Number(b.premium_due), reference: 'FX-RF-1', request_key: 'fx-j-refund-1' }, insurer);
});

it('the reissued policy satisfies the lender, the dealer is funded, the vehicle handed over, and policy and loan are both visible', async () => {
  const share = (await call('GET', `${I}/requests`, undefined, insurer)).json().received[0].share_id;
  const q = (await call('POST', `${I}/shares/${share}/quotes`, {}, insurer)).json().quote;
  const b = (await call('POST', `${I}/quotes/${q.id}/accept`, { version: 2, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() })).json().binding;
  await call('POST', `${I}/bindings/${b.id}/collect`, { amount: Number(b.premium_due), reference: 'FX-BANK-2', request_key: 'fx-j-collect-2' }, insurer);
  await call('POST', `${I}/bindings/${b.id}/decide`, { decision: 'bound', note: 'Bound at branch' }, insurer);
  expect((await call('POST', `${I}/bindings/${b.id}/issue`, { policy_number: 'FX-JPOL-1', certificate_ref: 'FX-JCERT-1' }, insurer)).json().stage).toBe('issued');
  const att = await call('POST', `${I}/bindings/${b.id}/finance-agreement`, { agreement_id: agreement });
  expect(att.statusCode, att.body).toBe(200);
  expect(att.json().insurance_evidence).toMatchObject({ kind: 'policy', policy_number: 'FX-JPOL-1', insurer: 'FIXTURE Bima Bora', lender_noted: true });

  expect((await call('POST', `${F}/agreements/${agreement}/deposit`, { evidence: 'FIXTURE deposit receipt DR-501' })).statusCode).toBe(200);
  expect((await call('POST', `${F}/agreements/${agreement}/confirm-conditions`, {}, lender)).statusCode).toBe(200);
  const d = await call('POST', `${F}/agreements/${agreement}/disburse`, { bank_reference: 'FX-RTGS-501' }, lender);
  expect(d.statusCode, d.body).toBe(200);
  const inv = await withTenant(dealer.tenantId, async trx => {
    const id = (await trx.insertInto('sales_invoices').values({ tenant_id: dealer.tenantId, invoice_number: 'FX-SALE-501', customer_id: customer, client_address: JSON.stringify([]), currency: 'TZS',
      exchange_rate: 1, status: 'Unpaid', received: 0, version: 1, created_by: dealer.userId } as any).returning('id').executeTakeFirstOrThrow()).id;
    await trx.insertInto('sales_invoice_lines').values({ invoice_id: id, name: 'FIXTURE Mazda CX-5', unit: 'each', rate: 30000000, qty: 1, tax_pct: 0, currency: 'TZS', sort_order: 0 } as any).execute();
    return id;
  });
  expect((await call('POST', `${F}/agreements/${agreement}/dealer-receipt`, { invoice_id: inv, bank_reference: 'FX-RTGS-501' })).statusCode).toBe(200);
  expect((await call('POST', `${F}/agreements/${agreement}/handover`, { note: 'FIXTURE keys and logbook copy handed over' })).statusCode).toBe(200);

  // The customer's three records: the policy (insurer's book), the loan (lender's ledger), and the dealer's view of both.
  const dealerView = (await call('GET', `${F}/applications/${app}`)).json();
  expect(dealerView.agreement.stage).toBe('handed_over');
  expect(dealerView.agreement.insurance_binding_id).toBe(b.id);
  const loan = (await call('GET', `${F}/agreements/${agreement}/loan`, undefined, lender)).json();
  expect(loan.loan.status).toBe('active');
  const pol = await withTenant(insurer.tenantId, trx => sql<any>`select status from finance_insurance_policies where tenant_id = ${insurer.tenantId} and policy_number = 'FX-JPOL-1'`.execute(trx));
  expect(pol.rows[0].status).toBe('active');
  const bindingView = (await call('GET', `${I}/requests/${request}`)).json().bindings.find((x: any) => x.id === b.id);
  expect(bindingView.stage).toBe('issued');
  // Only the one live binding; the failed attempt stays on record, refunded.
  const all = (await call('GET', `${I}/requests/${request}`)).json().bindings;
  expect(all.map((x: any) => [x.stage, x.collection_status]).sort()).toEqual([['issuance_failed', 'refunded'], ['issued', 'collected']]);
});
