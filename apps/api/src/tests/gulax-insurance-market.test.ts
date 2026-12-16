import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { priceInsurance, claimExcess, cancellationRefund, INSURANCE_CONSENT_VERSION } from '../routes/gulax-insurance-market.routes.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

// Brief §6: insurance marketplace from comparison through claims, cancellation and renewal, across
// separate distributor, insurer and workshop workspaces. Disposable tenants, "FIXTURE" records, no real money.

let dealer: TestTenant, insA: TestTenant, insB: TestTenant, workshop: TestTenant, outsider: TestTenant, platform: TestTenant;
let winner: TestTenant, loser: TestTenant;
let customer: string, vehicle: string, productA: string, productB: string, request1: string, binding1: string, claim1: string;
let jobCard: string, repairInvoice: string;
const products: Record<string, string> = {};
const M = '/v1/gulax/insurance-market';
const call = async (method: any, url: string, payload?: any, t: TestTenant = dealer) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const slugOf = async (t: TestTenant) => (await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', t.tenantId).executeTakeFirstOrThrow()).slug;

async function balances(t: TestTenant) {
  const rows = await withTenant(t.tenantId, trx => sql<{ code: string; net: string }>`select a.code, coalesce(sum(l.debit - l.credit), 0)::text as net from chart_of_accounts a
    join journal_lines l on l.account_id = a.id join journal_entries e on e.id = l.journal_entry_id
    where a.tenant_id = ${t.tenantId} and e.tenant_id = ${t.tenantId} and a.code in ('1010','2190','4620','4630','5720','5730') group by a.code`.execute(trx));
  return Object.fromEntries(rows.rows.map(r => [r.code, Number(r.net)]));
}

beforeAll(async () => {
  [dealer, insA, insB, workshop, outsider] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant(), createTestTenant(), createTestTenant()]);
  platform = await createTestTenant('SUPER_ADMIN');
  await registerGulaxBusiness(dealer.tenantId, 'dealer');
  for (const t of [dealer, insA, insB, workshop, outsider]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  await withTenant(dealer.tenantId, async trx => {
    customer = (await trx.insertInto('customers').values({ tenant_id: dealer.tenantId, name: 'FIXTURE Holder Baraka', phone: '+255700000401', email: 'fixture-holder@example.com' } as any).returning('id').executeTakeFirstOrThrow()).id;
    vehicle = (await trx.insertInto('finance_vehicle_records').values({ tenant_id: dealer.tenantId, customer_id: customer, registration: 'FX 401 INS', make: 'Toyota', model: 'Hilux', year: 2023 } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  // The repairing workshop's own job card and repair invoice (3m) for the claim.
  await withTenant(workshop.tenantId, async trx => {
    const wc = (await trx.insertInto('customers').values({ tenant_id: workshop.tenantId, name: 'FIXTURE Holder Baraka' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const wv = (await trx.insertInto('finance_vehicle_records').values({ tenant_id: workshop.tenantId, customer_id: wc, registration: 'FX 401 INS', make: 'Toyota', model: 'Hilux' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const work = (await sql<any>`insert into finance_industry_work (tenant_id, industry, name, customer_id, reference, created_by, status) values (${workshop.tenantId}, 'automotive', 'FIXTURE claim repair', ${wc}, 'FX-WORK-1', ${workshop.userId}, 'active') returning id`.execute(trx)).rows[0].id;
    jobCard = (await trx.insertInto('finance_job_cards').values({ tenant_id: workshop.tenantId, work_id: work, vehicle_id: wv, reported_fault: 'FIXTURE front-end collision damage' } as any).returning('id').executeTakeFirstOrThrow()).id;
    repairInvoice = (await trx.insertInto('sales_invoices').values({ tenant_id: workshop.tenantId, invoice_number: 'FX-REPAIR-1', customer_id: wc, client_address: JSON.stringify([]), currency: 'TZS',
      exchange_rate: 1, status: 'Unpaid', received: 0, version: 1, created_by: workshop.userId } as any).returning('id').executeTakeFirstOrThrow()).id;
    await trx.insertInto('sales_invoice_lines').values({ invoice_id: repairInvoice, name: 'FIXTURE bumper, headlamp, labour', unit: 'job', rate: 3000000, qty: 1, tax_pct: 0, currency: 'TZS', sort_order: 0 } as any).execute();
  });
}, 180000);

afterAll(async () => {
  const all = [dealer, insA, insB, workshop, outsider, platform].filter(Boolean);
  for (const t of all) {
    const q = (s: any) => withTenant(t.tenantId, trx => s.execute(trx)).catch((e: Error) => console.log('cleanup', e.message));
    await q(sql`update gulax_finance_agreements set insurance_binding_id = null where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_ins_claims where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_ins_bindings where origin_tenant_id = ${t.tenantId}`);
    await q(sql`delete from gulax_ins_requests where origin_tenant_id = ${t.tenantId}`);
  }
  for (const t of all) {
    const q = (s: any) => withTenant(t.tenantId, trx => s.execute(trx)).catch(() => {});
    for (const tbl of ['gulax_ins_distributors', 'gulax_ins_products', 'gulax_ins_providers']) await q(sql`delete from ${sql.table(tbl)} where provider_tenant_id = ${t.tenantId}`);
    for (const tbl of ['finance_insurance_claims', 'finance_insurance_policies', 'finance_job_cards', 'finance_vehicle_records', 'finance_industry_work', 'invoice_payments', 'customer_credits'])
      await q(sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`);
    await q(sql`delete from sales_invoice_lines where invoice_id in (select id from sales_invoices where tenant_id = ${t.tenantId})`);
    await q(sql`delete from sales_invoices where tenant_id = ${t.tenantId}`);
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup().catch(e => console.log('cleanup tenant', (e as Error).message, t.tenantId));
  }
}, 180000);

it('prices cover, excess and cancellation refunds from the published rating', () => {
  const p = { base_rate_pct: 3.5, min_premium: 500000, policy_fee: 10000, levy_pct: 1.5, addons: [{ key: 'pvt', label: 'Political violence', rate_pct: 0.25 }, { key: 'glass', label: 'Windscreen', flat: 50000 }] };
  expect(priceInsurance(p, 40000000, ['pvt'])).toMatchObject({ base_premium: 1400000, addons_premium: 100000, levy: 22500, policy_fee: 10000, total_payable: 1532500 });
  expect(priceInsurance(p, 5000000, []).base_premium).toBe(500000);              // minimum premium
  expect(() => priceInsurance(p, 1, ['nope'])).toThrow();
  expect(claimExcess(2800000, 10, 250000)).toBe(280000);
  expect(claimExcess(1000000, 10, 250000)).toBe(250000);                           // minimum excess
  expect(claimExcess(100000, 10, 250000)).toBe(100000);                            // never more than the loss
  expect(cancellationRefund({ base_premium: 1000, addons_premium: 0, cover_start: '2027-01-01', cover_end: '2027-12-31' }, '2027-01-01')).toBe(997.26);
  expect(cancellationRefund({ base_premium: 1000, addons_premium: 0, cover_start: '2027-01-01', cover_end: '2027-12-31' }, '2027-12-31')).toBe(0);
});

it('insurers appear only once verified, publish versioned cover and authorise distributors', async () => {
  for (const [t, name, rate] of [[insA, 'FIXTURE Bima Bora', 3.5], [insB, 'FIXTURE Salama Insurance', 4]] as const) {
    expect((await call('PUT', `${M}/provider`, { display_name: name, kind: 'insurer', licence_ref: `FX-TIRA-${name.length}` }, t)).statusCode).toBe(200);
    expect((await call('POST', `${M}/provider/publish`, { publish: true }, t)).statusCode).toBe(409);
    const id = (await call('GET', `${M}/provider`, undefined, t)).json().provider.id;
    expect((await call('POST', `/v1/platform/gulax-insurance/providers/${id}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, dealer)).statusCode).toBe(403);
    expect((await call('POST', `/v1/platform/gulax-insurance/providers/${id}/verify`, { decision: 'verified', note: 'FIXTURE licence checked' }, platform)).statusCode).toBe(200);
    expect((await call('POST', `${M}/provider/publish`, { publish: true }, t)).statusCode).toBe(200);
    const body = { product_key: 'motor-comp', name: `${name} Motor Comprehensive`, cover_type: 'comprehensive', currency: 'TZS', asset_classes: ['car', 'truck'],
      min_sum_insured: 1000000, max_sum_insured: 200000000, base_rate_pct: rate, min_premium: 500000, policy_fee: 10000, levy_pct: 1.5, excess_pct: 10, excess_min: 250000,
      limits: [{ label: 'Third-party property', amount: 10000000 }], exclusions: ['Racing', 'Unlicensed driver'],
      addons: [{ key: 'pvt', label: 'Political violence and terrorism', rate_pct: 0.25 }, { key: 'glass', label: 'Windscreen', flat: 50000 }],
      terms_text: 'FIXTURE wording: covers accidental loss or damage to the insured vehicle subject to the excess and exclusions.' };
    const v1 = (await call('POST', `${M}/products`, body, t)).json().product;
    expect(v1.version).toBe(1);
    expect((await call('POST', `${M}/products/${v1.id}/publish`, {}, t)).statusCode).toBe(200);
    const v2 = (await call('POST', `${M}/products`, { ...body, terms_text: `${body.terms_text} Version two.` }, t)).json().product;
    expect(v2.version).toBe(2);
    expect((await call('POST', `${M}/products/${v2.id}/publish`, {}, t)).json().product.status).toBe('published');
    const list = (await call('GET', `${M}/products`, undefined, t)).json().products;
    expect(list.find((p: any) => p.id === v1.id).status).toBe('withdrawn');                  // one published version at a time
    products[t.tenantId] = v2.id;
  }
  productA = products[insA.tenantId]; productB = products[insB.tenantId];
  // Before authorisation the dealer sees the products but may not quote them.
  const before = (await call('GET', `${M}/market?asset_class=car&sum_insured=40000000&currency=TZS&addons=pvt`)).json();
  before.options = before.options.filter((o: any) => [productA, productB].includes(o.product_id));   // other insurers may be on the market too
  expect(before.options).toHaveLength(2);
  expect(before.options.every((o: any) => !o.eligible)).toBe(true);
  for (const t of [insA, insB]) expect((await call('POST', `${M}/distributors`, { distributor_workspace: await slugOf(dealer), role: 'agent', commission_pct: 10, may_collect_premium: true }, t)).statusCode).toBe(201);
});

it('compares eligible cover and carries the vehicle forward into a consented multi-insurer request', async () => {
  const m = (await call('GET', `${M}/market?asset_class=car&sum_insured=40000000&currency=TZS&addons=pvt`)).json();
  const a = m.options.find((o: any) => o.product_id === productA);
  expect(a.eligible).toBe(true);
  expect(a.indicative.total_payable).toBe(1532500);
  expect(a.exclusions).toContain('Racing');
  expect((await call('GET', `${M}/market?asset_class=car&sum_insured=900000000&currency=TZS`)).json().options.every((o: any) => !o.eligible)).toBe(true);

  const key = randomUUID();
  const r = await call('POST', `${M}/requests`, { source: 'asset', vehicle_id: vehicle, asset_class: 'car', sum_insured: 40000000, currency: 'TZS', cover_type: 'comprehensive',
    cover_start: new Date().toISOString().slice(0, 10), holder_id_number: 'FX-NIDA-401', request_key: key });
  expect(r.statusCode).toBe(201);
  request1 = r.json().request.id;
  expect(r.json().request).toMatchObject({ asset_identifier: 'FX 401 INS', holder_name: 'FIXTURE Holder Baraka', asset_description: 'Toyota Hilux 2023' });
  expect((await call('POST', `${M}/requests`, { source: 'asset', vehicle_id: vehicle, asset_class: 'car', sum_insured: 40000000, currency: 'TZS', cover_type: 'comprehensive',
    cover_start: new Date().toISOString().slice(0, 10), request_key: key })).statusCode).toBe(200);                         // replay, no second request
  for (const kind of ['logbook', 'national_id']) await call('POST', `${M}/requests/${request1}/documents`, { kind, file_name: `${kind}.pdf`, file_ref: `fixture/${kind}` });

  expect((await call('POST', `${M}/requests/${request1}/submit`, { consent: { text_version: 'old', customer_agreed: true }, insurers: [{ product_id: productA }] })).statusCode).toBe(400);
  const s = await call('POST', `${M}/requests/${request1}/submit`, { consent: { text_version: INSURANCE_CONSENT_VERSION, customer_agreed: true },
    insurers: [{ product_id: productA, document_kinds: ['logbook'] }, { product_id: productB, document_kinds: ['logbook', 'national_id'] }] });
  expect(s.json().shares_created).toBe(2);

  const seenByA = (await call('GET', `${M}/requests/${request1}`, undefined, insA)).json();
  expect(seenByA.role).toBe('insurer');
  expect(seenByA.documents.map((d: any) => d.kind)).toEqual(['logbook']);          // only what the customer consented to share with A
  expect(seenByA.shares).toHaveLength(1);                                           // A does not see B's share
  expect((await call('GET', `${M}/requests/${request1}`, undefined, outsider)).statusCode).toBe(404);
});

it('handles information requests, revised quotes, version-specific acceptance and a race between insurers', async () => {
  const shareB = (await call('GET', `${M}/requests`, undefined, insB)).json().received.find((x: any) => x.id === request1).share_id;
  const shareA = (await call('GET', `${M}/requests`, undefined, insA)).json().received.find((x: any) => x.id === request1).share_id;
  expect((await call('POST', `${M}/shares/${shareB}/request-info`, { note: 'Is the vehicle used for hire?' }, insB)).json().status).toBe('info_requested');
  expect((await call('POST', `${M}/shares/${shareB}/respond`, { answer: 'Private use only.' })).json().status).toBe('received');

  const v1 = (await call('POST', `${M}/shares/${shareA}/quotes`, { addons: ['pvt'] }, insA)).json().quote;
  expect(Number(v1.total_payable)).toBe(1532500);
  const v2 = (await call('POST', `${M}/shares/${shareA}/quotes`, { addons: ['pvt'], base_rate_pct: 3.2, conditions: ['Pre-cover inspection photos'] }, insA)).json().quote;
  expect(v2.version).toBe(2);
  expect(Number(v2.total_payable)).toBe(1410700);
  const qB = (await call('POST', `${M}/shares/${shareB}/quotes`, { addons: ['pvt', 'glass'] }, insB)).json().quote;

  expect((await call('POST', `${M}/quotes/${v1.id}/accept`, { version: 1, customer_confirmed: true, collector: 'distributor', request_key: randomUUID() })).statusCode).toBe(409);   // superseded
  expect((await call('POST', `${M}/quotes/${v2.id}/accept`, { version: 1, customer_confirmed: true, collector: 'distributor', request_key: randomUUID() })).statusCode).toBe(409);   // customer saw another version

  const [ra, rb] = await Promise.all([
    call('POST', `${M}/quotes/${v2.id}/accept`, { version: 2, customer_confirmed: true, collector: 'distributor', request_key: randomUUID() }),
    call('POST', `${M}/quotes/${qB.id}/accept`, { version: 1, customer_confirmed: true, collector: 'distributor', request_key: randomUUID() }),
  ]);
  expect([ra.statusCode, rb.statusCode].sort()).toEqual([201, 409]);
  const won = ra.statusCode === 201 ? ra : rb;
  binding1 = won.json().binding.id;
  [winner, loser] = ra.statusCode === 201 ? [insA, insB] : [insB, insA];
  expect(won.json().binding.premium_due).toBe(ra.statusCode === 201 ? v2.total_payable : qB.total_payable);
  // Accepting the same quote again is a replay, not a second binding.
  const again = await call('POST', `${M}/quotes/${won.json().binding.quote_id}/accept`, { version: ra.statusCode === 201 ? 2 : 1, customer_confirmed: true, collector: 'distributor', request_key: randomUUID() });
  expect(again.statusCode).toBe(200);
  expect(again.json().binding.id).toBe(binding1);
});

it('collects premium once, binds by recorded decision, issues on a callback and ignores its replay', async () => {
  const detail = async (t = dealer) => (await call('GET', `${M}/requests/${request1}`, undefined, t)).json().bindings.find((b: any) => b.id === binding1);
  const due = Number((await detail()).premium_due);
  expect((await call('POST', `${M}/bindings/${binding1}/decide`, { decision: 'bound', note: 'Inspection photos received' }, winner)).statusCode).toBe(409);   // not collected yet
  expect((await call('POST', `${M}/bindings/${binding1}/collect`, { amount: due, reference: 'FX-MPESA-1', request_key: 'fx-collect-1' }, winner)).statusCode).toBe(403); // the distributor collects
  const c1 = await call('POST', `${M}/bindings/${binding1}/collect`, { amount: due, reference: 'FX-MPESA-1', request_key: 'fx-collect-1' });
  expect(c1.json()).toMatchObject({ collection_status: 'collected', replayed: false });
  expect((await call('POST', `${M}/bindings/${binding1}/collect`, { amount: due, reference: 'FX-MPESA-1', request_key: 'fx-collect-1' })).json().replayed).toBe(true);
  expect((await call('POST', `${M}/bindings/${binding1}/collect`, { amount: 1, reference: 'FX-MPESA-2', request_key: 'fx-collect-2' })).statusCode).toBe(409);   // nothing outstanding
  expect((await balances(dealer))['2190']).toBe(-due);                                 // held for the insurer, not the dealer's revenue

  expect((await call('POST', `${M}/bindings/${binding1}/issue`, { policy_number: 'FX-POL-1', certificate_ref: 'FX-CERT-1' }, winner)).statusCode).toBe(409);   // bind first
  expect((await call('POST', `${M}/bindings/${binding1}/decide`, { decision: 'bound', note: 'Inspection photos received' }, winner)).json().stage).toBe('bound');
  const [i1, i2] = await Promise.all([
    call('POST', `${M}/bindings/${binding1}/issue`, { policy_number: 'FX-POL-1', certificate_ref: 'FX-CERT-1', callback_id: 'fx-cb-1' }, winner),
    call('POST', `${M}/bindings/${binding1}/issue`, { policy_number: 'FX-POL-1', certificate_ref: 'FX-CERT-1', callback_id: 'fx-cb-2' }, winner),
  ]);
  expect([i1.json().replayed, i2.json().replayed].sort()).toEqual([false, true]);
  expect((await call('POST', `${M}/bindings/${binding1}/issue`, { policy_number: 'FX-POL-1', certificate_ref: 'FX-CERT-1', callback_id: 'fx-cb-1' }, winner)).json().replayed).toBe(true);
  const policies = await withTenant(winner.tenantId, trx => sql<any>`select status, policy_number, sum_insured from finance_insurance_policies where tenant_id = ${winner.tenantId}`.execute(trx));
  expect(policies.rows).toHaveLength(1);
  expect(policies.rows[0]).toMatchObject({ status: 'active', policy_number: 'FX-POL-1' });
  expect((await call('POST', `${M}/bindings/${binding1}/deliver`, { channel: 'email' })).json().stage).toBe('delivered');
  expect((await detail()).next.action).toBe('remit premium to the insurer');
});

it('remits premium net of commission and both ledgers reconcile', async () => {
  const b = (await call('GET', `${M}/requests/${request1}`)).json().bindings.find((x: any) => x.id === binding1);
  const gross = Number(b.premium_due), commission = Math.round(gross * 10) / 100, net = Math.round((gross - commission) * 100) / 100;
  expect((await call('POST', `${M}/bindings/${binding1}/remit`, { gross: gross + 1, reference: 'FX-EFT-1', request_key: 'fx-remit-x' })).statusCode).toBe(409);
  const rem = (await call('POST', `${M}/bindings/${binding1}/remit`, { gross, reference: 'FX-EFT-1', request_key: 'fx-remit-1' })).json();
  expect(rem).toMatchObject({ net, commission, replayed: false });
  expect((await call('POST', `${M}/money/${rem.remittance.id}/acknowledge`, { reference: 'FX-EFT-1' })).statusCode).toBe(403);
  expect((await call('POST', `${M}/money/${rem.remittance.id}/acknowledge`, { reference: 'FX-EFT-1' }, winner)).json().replayed).toBe(false);
  expect((await call('POST', `${M}/money/${rem.remittance.id}/acknowledge`, { reference: 'FX-EFT-1' }, winner)).json().replayed).toBe(true);

  const d = await balances(dealer), w = await balances(winner);
  expect(d['2190']).toBe(0);
  expect(d['4630']).toBe(-commission);
  expect(d['1010']).toBe(gross - net);
  expect(w['4620']).toBe(-gross);
  expect(w['5720']).toBe(commission);
  expect(w['1010']).toBe(net);
  for (const t of [dealer, winner]) expect((await call('GET', `${M}/reports`, undefined, t)).json().ledger.reconciled).toBe(true);
  const rep = (await call('GET', `${M}/reports`, undefined, winner)).json();
  expect(rep.as_insurer.written[0]).toMatchObject({ policies: 1, remitted: gross });
});

it('a failed issuance after collection is refunded by whoever holds the money, and a replayed failure callback changes nothing', async () => {
  const productL = products[loser.tenantId];
  const r = (await call('POST', `${M}/requests`, { source: 'storefront', customer_id: customer, asset_class: 'truck', asset_description: 'FIXTURE Isuzu FVZ', sum_insured: 20000000, currency: 'TZS',
    cover_type: 'comprehensive', cover_start: new Date().toISOString().slice(0, 10), request_key: randomUUID() })).json().request;
  await call('POST', `${M}/requests/${r.id}/submit`, { consent: { text_version: INSURANCE_CONSENT_VERSION, customer_agreed: true }, insurers: [{ product_id: productL }] });
  const share = (await call('GET', `${M}/requests`, undefined, loser)).json().received.find((x: any) => x.id === r.id).share_id;
  const q = (await call('POST', `${M}/shares/${share}/quotes`, {}, loser)).json().quote;
  const b = (await call('POST', `${M}/quotes/${q.id}/accept`, { version: 1, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() })).json().binding;
  const due = Number(b.premium_due);
  expect((await call('POST', `${M}/bindings/${b.id}/collect`, { amount: due, reference: 'FX-BANK-9', request_key: 'fx-l-collect' }, loser)).json().collection_status).toBe('collected');
  expect((await call('POST', `${M}/bindings/${b.id}/decide`, { decision: 'bound', note: 'Bound by hand at the branch' }, loser)).json().stage).toBe('bound');
  const f = await call('POST', `${M}/bindings/${b.id}/issuance-failed`, { reason: 'Regulator portal rejected the certificate', callback_id: 'fx-fail-1' }, loser);
  expect(f.json()).toMatchObject({ stage: 'issuance_failed', collection_status: 'refund_due' });
  expect((await call('POST', `${M}/bindings/${b.id}/issuance-failed`, { reason: 'Regulator portal rejected the certificate', callback_id: 'fx-fail-1' }, loser)).json().replayed).toBe(true);
  expect((await call('POST', `${M}/bindings/${b.id}/issue`, { policy_number: 'FX-POL-L', certificate_ref: 'FX-CERT-L' }, loser)).statusCode).toBe(409);
  expect((await call('POST', `${M}/bindings/${b.id}/refund`, { amount: due, reference: 'FX-RF-1', request_key: 'fx-l-refund' })).statusCode).toBe(403);   // the insurer holds it
  expect((await call('POST', `${M}/bindings/${b.id}/refund`, { amount: due + 1, reference: 'FX-RF-1', request_key: 'fx-l-refund' }, loser)).statusCode).toBe(409);
  expect((await call('POST', `${M}/bindings/${b.id}/refund`, { amount: due, reference: 'FX-RF-1', request_key: 'fx-l-refund' }, loser)).json().collection_status).toBe('refunded');
  expect((await balances(loser))['4620']).toBe(0);
  // The request can now take another quote: a failed binding does not block it.
  const q2 = (await call('POST', `${M}/shares/${share}/quotes`, {}, loser)).json().quote;
  expect((await call('POST', `${M}/quotes/${q2.id}/accept`, { version: 2, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() })).statusCode).toBe(201);
});

it('runs a claim from intake through assessment, repair authorisation, the workshop job and a reconciled settlement', async () => {
  const c = await call('POST', `${M}/bindings/${binding1}/claims`, { incident_date: new Date().toISOString().slice(0, 10), incident_type: 'collision', description: 'FIXTURE rear-ended at a junction, front and rear damage',
    police_ref: 'FX-OB-77', claimed_amount: 3500000, workshop_workspace: await slugOf(workshop), request_key: randomUUID() });
  expect(c.statusCode).toBe(201);
  claim1 = c.json().claim.id;
  expect((await call('GET', `${M}/claims/${claim1}`, undefined, outsider)).statusCode).toBe(404);
  const asWorkshop = (await call('GET', `${M}/claims/${claim1}`, undefined, workshop)).json();
  expect(asWorkshop.role).toBe('workshop');
  expect(asWorkshop.policy.policy_number).toBe('FX-POL-1');
  expect((await call('POST', `${M}/claims/${claim1}/repair`, { job_card_id: jobCard }, workshop)).statusCode).toBe(409);   // not authorised yet

  expect((await call('POST', `${M}/claims/${claim1}/request-evidence`, { note: 'Send photos of both impact points' }, winner)).json().status).toBe('evidence_requested');
  expect((await call('POST', `${M}/claims/${claim1}/documents`, { kind: 'damage_photos', file_name: 'impact.zip', file_ref: 'fixture/impact' }, workshop)).statusCode).toBe(201);
  expect((await call('POST', `${M}/claims/${claim1}/decide`, { decision: 'authorised', approved_amount: 2800000, authorisation_ref: 'FX-AUTH-1' }, winner)).statusCode).toBe(409);   // assess first
  const a = (await call('POST', `${M}/claims/${claim1}/assess`, { assessor_name: 'FIXTURE Assessor Juma', assessed_amount: 2800000, note: 'Bumper and headlamp; rear panel pre-existing' }, winner)).json();
  expect(a.insurer_claim_id).toBeTruthy();
  const d = (await call('POST', `${M}/claims/${claim1}/decide`, { decision: 'authorised', approved_amount: 2800000, authorisation_ref: 'FX-AUTH-1' }, winner)).json();
  expect(d).toMatchObject({ excess: 280000, insurer_payable: 2520000 });
  const book = await withTenant(winner.tenantId, trx => sql<any>`select status, approved_amount, deductible_applied, net_payable_amount from finance_insurance_claims where id = ${a.insurer_claim_id}`.execute(trx));
  expect(book.rows[0]).toMatchObject({ status: 'approved' });
  expect(Number(book.rows[0].net_payable_amount)).toBe(2520000);

  expect((await call('POST', `${M}/claims/${claim1}/repair`, { job_card_id: jobCard }, dealer)).statusCode).toBe(404);   // the dealer isn't the workshop here
  expect((await call('POST', `${M}/claims/${claim1}/repair`, { job_card_id: jobCard }, workshop)).json().status).toBe('in_repair');
  const inv = (await call('POST', `${M}/claims/${claim1}/invoice`, { invoice_id: repairInvoice }, workshop)).json();
  expect(inv).toMatchObject({ invoiced: 3000000, insurer_share: 2520000, customer_share: 480000 });   // excess + the part billed above the approval

  expect((await call('POST', `${M}/claims/${claim1}/pay`, { reference: 'FX-CLM-EFT', request_key: 'fx-claim-pay' }, winner)).json().replayed).toBe(false);
  expect((await call('POST', `${M}/claims/${claim1}/pay`, { reference: 'FX-CLM-EFT', request_key: 'fx-claim-pay' }, winner)).json().replayed).toBe(true);
  expect((await balances(winner))['5730']).toBe(2520000);
  expect((await call('POST', `${M}/claims/${claim1}/receive`, { payer: 'customer', amount: 500000, reference: 'FX-CASH-1', request_key: 'fx-exc-x' }, workshop)).statusCode).toBe(409);
  expect((await call('POST', `${M}/claims/${claim1}/receive`, { payer: 'insurer', amount: 2520000, reference: 'FX-CLM-EFT', request_key: 'fx-recv-ins' }, workshop)).json().status).toBe('invoiced');
  const last = (await call('POST', `${M}/claims/${claim1}/receive`, { payer: 'customer', amount: 480000, reference: 'FX-CASH-1', request_key: 'fx-recv-cust' }, workshop)).json();
  expect(last).toMatchObject({ status: 'settled', invoice_status: 'Paid' });
  const rec = (await call('GET', `${M}/claims/${claim1}`, undefined, winner)).json().reconciliation;
  expect(rec).toMatchObject({ claimed: 3500000, approved: 2800000, excess: 280000, invoiced: 3000000, insurer_outstanding: 0, customer_outstanding: 0, balanced: true });
  expect((await call('POST', `${M}/claims/${claim1}/close`, { note: 'Repaired and paid' }, winner)).json().status).toBe('closed');
  expect((await call('GET', `${M}/reports`, undefined, workshop)).json().ledger.reconciled).toBe(true);
});

it('amends, cancels pro rata with a refund, refuses claims after cancellation and opens renewal only near expiry', async () => {
  expect((await call('POST', `${M}/bindings/${binding1}/renew`, { request_key: randomUUID() })).statusCode).toBe(409);     // a year away
  const am = (await call('POST', `${M}/bindings/${binding1}/endorsements`, { kind: 'amendment', effective_date: new Date().toISOString().slice(0, 10), changes: { named_driver: 'FIXTURE Neema' }, note: 'Add a named driver' })).json().endorsement;
  expect((await call('POST', `${M}/bindings/${binding1}/endorsements`, { kind: 'cancellation', effective_date: new Date().toISOString().slice(0, 10), note: 'Second change' })).statusCode).toBe(409);   // one at a time
  expect((await call('POST', `${M}/endorsements/${am.id}/decide`, { decision: 'approved', premium_delta: 20000, note: 'Young driver loading' }, winner)).json())
    .toMatchObject({ premium_delta: 20000, collection_status: 'partial' });
  expect((await call('POST', `${M}/bindings/${binding1}/collect`, { amount: 20000, reference: 'FX-MPESA-3', request_key: 'fx-collect-3' })).json().collection_status).toBe('collected');

  const cx = (await call('POST', `${M}/bindings/${binding1}/endorsements`, { kind: 'cancellation', effective_date: new Date().toISOString().slice(0, 10), note: 'Vehicle sold' }, winner)).json().endorsement;
  const dec = (await call('POST', `${M}/endorsements/${cx.id}/decide`, { decision: 'approved', note: 'Cancelled at the holder\'s request' }, winner)).json();
  expect(dec.collection_status).toBe('refund_due');
  expect(dec.premium_delta).toBeLessThan(0);
  const owed = -dec.premium_delta;
  // The dealer still holds the 20k loading but has remitted the original premium, so the insurer refunds.
  expect((await call('POST', `${M}/bindings/${binding1}/refund`, { amount: owed, reference: 'FX-RF-2', request_key: 'fx-refund-2' })).statusCode).toBe(403);
  expect((await call('POST', `${M}/bindings/${binding1}/refund`, { amount: owed, reference: 'FX-RF-2', request_key: 'fx-refund-2' }, winner)).json().collection_status).not.toBe('refund_due');
  const pol = await withTenant(winner.tenantId, trx => sql<any>`select status from finance_insurance_policies where tenant_id = ${winner.tenantId} and policy_number = 'FX-POL-1'`.execute(trx));
  expect(pol.rows[0].status).toBe('cancelled');
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  expect((await call('POST', `${M}/bindings/${binding1}/claims`, { incident_date: tomorrow, incident_type: 'theft', description: 'FIXTURE after cancellation', claimed_amount: 1000000, request_key: randomUUID() })).statusCode).toBe(409);
  for (const t of [dealer, winner]) expect((await call('GET', `${M}/reports`, undefined, t)).json().ledger.reconciled).toBe(true);
});
