import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { INSURANCE_CONSENT_VERSION } from '../routes/gulax-insurance-market.routes.js';
import { CONSENT_TEXT_VERSION } from '../routes/gulax-finance-market.routes.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

describe('Workstream 6: Cover & Capital Marketplaces Deep Flows & Ledger Reconciliation', () => {
  let dealer: TestTenant;
  let insurer: TestTenant;
  let lenderA: TestTenant;
  let lenderB: TestTenant;
  let platform: TestTenant;
  let customer: string;
  let motorProdId: string;
  let premisesProdId: string;
  let liabilityProdId: string;
  let toolsProdId: string;
  let custodyProdId: string;
  let lenderAProdId: string;
  let lenderBProdId: string;

  const I = '/v1/gulax/insurance-market';
  const F = '/v1/gulax/finance-market';
  const call = async (method: any, url: string, payload?: any, t: TestTenant = dealer) =>
    (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
  const slugOf = async (t: TestTenant) =>
    (await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', t.tenantId).executeTakeFirstOrThrow()).slug;
  const futureDate = (daysAhead: number) => new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    [dealer, insurer, lenderA, lenderB] = await Promise.all([
      createTestTenant(),
      createTestTenant(),
      createTestTenant(),
      createTestTenant(),
    ]);
    platform = await createTestTenant('SUPER_ADMIN');
    await registerGulaxBusiness(dealer.tenantId, 'dealer');

    for (const t of [dealer, insurer, lenderA, lenderB]) {
      await withTenant(t.tenantId, async (trx) => {
        await trx.insertInto('tenant_settings').values({
          tenant_id: t.tenantId,
          settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any,
        }).execute();
        await GLService.seedChartOfAccounts(trx, t.tenantId);
      });
    }

    customer = (await withTenant(dealer.tenantId, (trx) =>
      trx.insertInto('customers').values({
        tenant_id: dealer.tenantId,
        name: 'WS6 Fleet Garage Ltd',
        phone: '+255755111222',
      } as any).returning('id').executeTakeFirstOrThrow(),
    )).id;

    // Setup Insurer with motor + 4 garage operational lines (premises, tools, liability, custody)
    await call('PUT', `${I}/provider`, { display_name: 'WS6 Cover Insurer', kind: 'insurer', licence_ref: 'TIRA-WS6' }, insurer);
    const insProv = (await call('GET', `${I}/provider`, undefined, insurer)).json().provider.id;
    await call('POST', `/v1/platform/gulax-insurance/providers/${insProv}/verify`, { decision: 'verified', note: 'WS6 TIRA check' }, platform);
    await call('POST', `${I}/provider/publish`, { publish: true }, insurer);
    await call('POST', `${I}/distributors`, { distributor_workspace: await slugOf(dealer), role: 'broker', commission_pct: 15, may_collect_premium: false }, insurer);

    const createAndPublishIns = async (product_key: string, name: string, line: string, asset_classes: string[]) => {
      const p = await call('POST', `${I}/products`, {
        product_key,
        name,
        line,
        cover_type: 'comprehensive',
        currency: 'TZS',
        asset_classes,
        max_sum_insured: 500_000_000,
        base_rate_pct: 4.0,
        min_premium: 100_000,
        excess_pct: 10,
        excess_min: 100_000,
        terms_text: `WS6 wording for ${name}: valid cover subject to declared conditions and excess.`,
      }, insurer);
      expect(p.statusCode, p.body).toBe(201);
      const id = p.json().product.id;
      const pub = await call('POST', `${I}/products/${id}/publish`, {}, insurer);
      expect(pub.statusCode).toBe(200);
      return id;
    };

    motorProdId = await createAndPublishIns('ws6-motor', 'Motor Comprehensive', 'motor', ['car']);
    premisesProdId = await createAndPublishIns('ws6-premises', 'Garage Premises Cover', 'garage_premises', ['premises']);
    toolsProdId = await createAndPublishIns('ws6-tools', 'Workshop Tools & Diagnostic Cover', 'tools_equipment', ['tools', 'plant']);
    liabilityProdId = await createAndPublishIns('ws6-liability', 'Garage Public & Road Liability', 'garage_liability', ['workshop']);
    custodyProdId = await createAndPublishIns('ws6-custody', 'Vehicles in Care Custody & Control', 'customer_custody', ['custody']);

    // Setup 2 Competing Lenders supporting cars, equipment/tools, workshop repair, inventory & invoices
    const setupLender = async (l: TestTenant, display_name: string, key: string, rate_pct: number) => {
      await call('PUT', `${F}/provider`, { display_name, kind: 'bank', licence_ref: `BOT-${key}` }, l);
      const lp = (await call('GET', `${F}/provider`, undefined, l)).json().provider.id;
      await call('POST', `/v1/platform/gulax-finance/providers/${lp}/verify`, { decision: 'verified', note: 'WS6 BOT check' }, platform);
      await call('POST', `${F}/provider/publish`, { publish: true }, l);
      await call('POST', `${F}/dealers`, { dealer_workspace: await slugOf(dealer), currency: 'TZS' }, l);
      const fp = await call('POST', `${F}/products`, {
        product_key: key,
        name: `${display_name} Multi Facility`,
        currency: 'TZS',
        min_amount: 500_000,
        max_amount: 100_000_000,
        min_term_months: 3,
        max_term_months: 36,
        rate_pct,
        rate_method: 'reducing_balance',
        min_deposit_pct: 0,
        asset_classes: ['car', 'plant', 'tools', 'workshop', 'inventory'],
        insurance_required: true,
      }, l);
      expect(fp.statusCode, fp.body).toBe(201);
      const pid = fp.json().product.id;
      await call('POST', `${F}/products/${pid}/publish`, {}, l);
      return pid;
    };

    lenderAProdId = await setupLender(lenderA, 'WS6 Prime Lender A', 'fac-a', 15);
    lenderBProdId = await setupLender(lenderB, 'WS6 Bridge Lender B', 'fac-b', 22);
  }, 240_000);

  afterAll(async () => {
    for (const t of [dealer, insurer, lenderA, lenderB, platform].filter(Boolean)) {
      const q = (s: any) => withTenant(t.tenantId, (trx) => s.execute(trx)).catch(() => {});
      await q(sql`update gulax_finance_agreements set insurance_binding_id = null where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_claims where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId} or workshop_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_money where binding_id in (select id from gulax_ins_bindings where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId})`);
      await q(sql`delete from gulax_ins_bindings where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_quotes where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_shares where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_requests where origin_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_products where provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_distributors where provider_tenant_id = ${t.tenantId} or distributor_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_ins_providers where provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_agreements where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_offers where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_shares where origin_tenant_id = ${t.tenantId} or provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_applications where origin_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_products where provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_dealers where provider_tenant_id = ${t.tenantId} or dealer_tenant_id = ${t.tenantId}`);
      await q(sql`delete from gulax_finance_providers where provider_tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_loan_repayments where tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_loan_schedule where tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_loans where tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_job_cards where tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_vehicle_records where tenant_id = ${t.tenantId}`);
      await q(sql`delete from finance_industry_work where tenant_id = ${t.tenantId}`);
    }
    for (const t of [dealer, insurer, lenderA, lenderB, platform].filter(Boolean)) {
      await t.cleanup().catch(() => {});
    }
  }, 180_000);

  it('Cover: separates garage premises/tools/liability/custody from vehicle cover, handles commission clawback on cancel, and settles interim + final claim payouts', async () => {
    const start = futureDate(0);

    // Helper to run an insurance request -> share -> quote -> accept -> collect -> decide -> issue -> deliver
    const bindLine = async (prodId: string, asset_class: string, use_type: string, desc: string, policyNo: string, sumInsured = 10_000_000) => {
      const rq = await call('POST', `${I}/requests`, {
        source: 'asset',
        customer_id: customer,
        asset_class,
        asset_description: desc,
        use_type,
        sum_insured: sumInsured,
        currency: 'TZS',
        cover_type: 'comprehensive',
        cover_start: start,
        request_key: randomUUID(),
      }, dealer);
      expect(rq.statusCode, rq.body).toBe(201);
      const reqId = rq.json().request.id;

      const sub = await call('POST', `${I}/requests/${reqId}/submit`, {
        consent: { text_version: INSURANCE_CONSENT_VERSION, customer_agreed: true },
        insurers: [{ product_id: prodId, document_kinds: [] }],
      }, dealer);
      expect(sub.statusCode, sub.body).toBe(200);
      const reqDetail = (await call('GET', `${I}/requests/${reqId}`, undefined, dealer)).json();
      const shareId = reqDetail.shares[0].id;

      const qt = await call('POST', `${I}/shares/${shareId}/quotes`, {
        addons: [],
        terms_note: `${desc} manual underwriting quote`,
        conditions: [],
      }, insurer);
      expect(qt.statusCode, qt.body).toBe(201);
      const quote = qt.json().quote;

      const acc = await call('POST', `${I}/quotes/${quote.id}/accept`, {
        version: Number(quote.version),
        customer_confirmed: true,
        collector: 'insurer',
        request_key: randomUUID(),
      }, dealer);
      expect(acc.statusCode, acc.body).toBe(201);
      const bindingId = acc.json().binding.id;

      await call('POST', `${I}/bindings/${bindingId}/collect`, {
        amount: Number(quote.total_payable),
        received_into: '1001',
        reference: `PREM-${policyNo}`,
        request_key: randomUUID(),
      }, insurer);
      await call('POST', `${I}/bindings/${bindingId}/decide`, { decision: 'bound', note: 'Manual UW bound' }, insurer);
      const iss = await call('POST', `${I}/bindings/${bindingId}/issue`, {
        policy_number: policyNo,
        certificate_ref: `CERT-${policyNo}`,
      }, insurer);
      expect(iss.statusCode, iss.body).toBe(200);
      await call('POST', `${I}/bindings/${bindingId}/deliver`, { channel: 'portal' }, dealer);

      return { reqId, bindingId, policyId: iss.json().policy_id, quote };
    };

    // 1. Bind Garage Premises, Tools, Liability & Custody separately from vehicle cover
    const premises = await bindLine(premisesProdId, 'premises', 'premises', 'Mikocheni Workshop Building & Lifts', 'POL-PREM-01');
    const tools = await bindLine(toolsProdId, 'tools', 'garage_operations', 'Snap-on Scanner & Compressors', 'POL-TOOL-01');
    const liability = await bindLine(liabilityProdId, 'workshop', 'garage_operations', 'Public & Test Drive Liability', 'POL-LIAB-01');
    const custody = await bindLine(custodyProdId, 'custody', 'custody', 'Customer Vehicles In Custody', 'POL-CUST-01');

    const polTypes = (await withTenant(insurer.tenantId, (trx) => sql<any>`
      SELECT policy_number, policy_type FROM finance_insurance_policies
      WHERE tenant_id = ${insurer.tenantId}::uuid
        AND policy_number IN ('POL-PREM-01','POL-TOOL-01','POL-LIAB-01','POL-CUST-01')
    `.execute(trx))).rows;
    const byNo = new Map(polTypes.map((r: any) => [r.policy_number, r.policy_type]));
    expect(byNo.get('POL-PREM-01')).toBe('property');
    expect(byNo.get('POL-TOOL-01')).toBe('property');
    expect(byNo.get('POL-LIAB-01')).toBe('liability');
    expect(byNo.get('POL-CUST-01')).toBe('liability');

    // 2. Pay commission on Premises policy -> Cancel endorsement -> Pro-rata refund + Commission clawback
    const payComm = await call('POST', `${I}/bindings/${premises.bindingId}/pay-commission`, {
      paid_from: '1001',
      reference: 'COMM-PREM-01',
      request_key: randomUUID(),
    }, insurer);
    expect(payComm.statusCode, payComm.body).toBe(200);
    const paidCommission = Number(payComm.json().money.amount);
    expect(paidCommission).toBeGreaterThan(0);

    const endReq = await call('POST', `${I}/bindings/${premises.bindingId}/endorsements`, {
      kind: 'cancellation',
      effective_date: futureDate(5),
      note: 'Relocating workshop premises early',
    }, dealer);
    expect(endReq.statusCode, endReq.body).toBe(201);
    const endDec = await call('POST', `${I}/endorsements/${endReq.json().endorsement.id}/decide`, {
      decision: 'approved',
      note: 'Approved pro-rata cancellation with commission clawback',
    }, insurer);
    expect(endDec.statusCode, endDec.body).toBe(200);
    expect(Number(endDec.json().premium_delta)).toBeLessThan(0);

    const refundDueAmt = Math.abs(Number(endDec.json().premium_delta));
    const pref = await call('POST', `${I}/bindings/${premises.bindingId}/refund`, {
      amount: refundDueAmt,
      paid_from: '1001',
      reference: 'REF-PREM-01',
      request_key: randomUUID(),
    }, insurer);
    expect(pref.statusCode, pref.body).toBe(200);

    const claw = await call('POST', `${I}/bindings/${premises.bindingId}/clawback-commission`, {
      account_code: '1001',
      reference: 'CLAW-PREM-01',
      request_key: randomUUID(),
    }, insurer);
    expect(claw.statusCode, claw.body).toBe(200);
    expect(Number(claw.json().commission_clawed_back)).toBeGreaterThan(0);
    expect(Number(claw.json().commission_clawed_back)).toBeLessThanOrEqual(paidCommission);

    // 3. Interim + Final Claim Settlement on Motor / Custody cover
    const motor = await bindLine(motorProdId, 'car', 'commercial', 'Toyota Hilux T990WS6', 'POL-MOT-01', 40_000_000);
    const claimRes = await call('POST', `${I}/bindings/${motor.bindingId}/claims`, {
      incident_date: new Date().toISOString().slice(0, 10),
      incident_type: 'collision',
      description: 'Front chassis rail and suspension arm impact',
      claimed_amount: 2_000_000,
      request_key: randomUUID(),
    }, dealer);
    expect(claimRes.statusCode, claimRes.body).toBe(201);
    const claimId = claimRes.json().claim.id;

    // Assess & authorize 1,500,000 (excess = max(10%, 100k) = 150,000 -> insurer payable = 1,350,000)
    await call('POST', `${I}/claims/${claimId}/assess`, { assessor_name: 'Eng. Mwangi', assessed_amount: 1_500_000, note: 'Approved structural & suspension parts' }, insurer);
    const authRes = await call('POST', `${I}/claims/${claimId}/decide`, { decision: 'authorised', approved_amount: 1_500_000, authorisation_ref: 'AUTH-WS6-01' }, insurer);
    expect(authRes.statusCode, authRes.body).toBe(200);
    const insurerPayable = Number(authRes.json().insurer_payable); // 1,350,000
    expect(insurerPayable).toBeCloseTo(1_350_000, 2);

    // Workshop starts repair & links job card + interim payout BEFORE final invoice
    const vehId = (await withTenant(dealer.tenantId, (trx) =>
      trx.insertInto('finance_vehicle_records').values({
        tenant_id: dealer.tenantId, customer_id: customer, registration: 'T990WS6', make: 'Toyota', model: 'Hilux', year: 2023,
      } as any).returning('id').executeTakeFirstOrThrow(),
    )).id;
    // A dealer workspace has no job cards; platform support books this repair so the claim's money can be followed.
    const support = { ...dealer, token: (await dealer.addUser('SUPER_ADMIN')).token } as TestTenant;
    const jc = await call('POST', '/v1/gulax/job-cards', { vehicle_id: vehId, customer_id: customer, reported_fault: 'Accident repair' }, support);
    expect(jc.statusCode).toBe(201);
    await call('POST', `${I}/claims/${claimId}/repair`, { job_card_id: jc.json().id }, dealer);

    // Interim payout of 600,000 while in_repair
    const interimPay = await call('POST', `${I}/claims/${claimId}/pay`, {
      paid_from: '1001',
      reference: 'CLM-INTERIM-1',
      amount: 600_000,
      settlement_kind: 'interim',
      request_key: randomUUID(),
    }, insurer);
    expect(interimPay.statusCode, interimPay.body).toBe(200);
    expect(Number(interimPay.json().insurer_paid_out)).toBeCloseTo(600_000, 2);
    expect(Number(interimPay.json().remaining)).toBeCloseTo(750_000, 2);

    // Workshop bills job card (add line + bill with approve_open_lines) -> invoice
    await call('POST', `/v1/gulax/job-cards/${jc.json().id}/lines`, { type: 'part', description: 'Suspension assembly & labour', quantity: 1, unit_price: 1_500_000 }, support);
    const billRes = await call('POST', `/v1/gulax/job-cards/${jc.json().id}/bill`, { approve_open_lines: true }, support);
    expect(billRes.statusCode, billRes.body).toBe(201);
    const repInvId = billRes.json().invoice?.id ?? billRes.json().id;
    const linkInv = await call('POST', `${I}/claims/${claimId}/invoice`, { invoice_id: repInvId }, dealer);
    expect(linkInv.statusCode, linkInv.body).toBe(200);

    // Final settlement payout for remaining 750,000
    const finalPay = await call('POST', `${I}/claims/${claimId}/pay`, {
      paid_from: '1001',
      reference: 'CLM-FINAL-2',
      settlement_kind: 'final',
      request_key: randomUUID(),
    }, insurer);
    expect(finalPay.statusCode, finalPay.body).toBe(200);
    expect(Number(finalPay.json().insurer_paid_out)).toBeCloseTo(insurerPayable, 2);
    expect(Number(finalPay.json().remaining)).toBeCloseTo(0, 2);

    // Workshop receives interim + final from insurer and excess from customer
    const recIns1 = await call('POST', `${I}/claims/${claimId}/receive`, {
      payer: 'insurer', amount: 600_000, received_into: '1001', reference: 'REC-INT-1', request_key: randomUUID(),
    }, dealer);
    expect(recIns1.statusCode, recIns1.body).toBe(200);
    const recIns2 = await call('POST', `${I}/claims/${claimId}/receive`, {
      payer: 'insurer', amount: 750_000, received_into: '1001', reference: 'REC-FIN-2', request_key: randomUUID(),
    }, dealer);
    expect(recIns2.statusCode, recIns2.body).toBe(200);

    // Check Insurer GL entries across all insurance operations sum Dr === Cr
    const insGL = (await withTenant(insurer.tenantId, (trx) => sql<any>`
      SELECT coalesce(sum(jl.debit), 0)::float8 AS dr, coalesce(sum(jl.credit), 0)::float8 AS cr
      FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
      WHERE je.tenant_id = ${insurer.tenantId}::uuid
    `.execute(trx))).rows[0];
    expect(insGL.dr).toBeCloseTo(insGL.cr, 2);
    expect(tools.bindingId).toBeTruthy();
    expect(liability.bindingId).toBeTruthy();
    expect(custody.bindingId).toBeTruthy();
  });

  it('Capital: supports equipment/repair/inventory/invoice cases, blocks disbursement if cover becomes invalid, and reconciles repayment/reversal/payoff/release', async () => {
    // 1. Distinct Capital facility cases: equipment, repair, merchant_inventory, supplier_invoice
    const facilities = [
      { kind: 'equipment', cls: 'plant', desc: '4-Post Hydraulic Lift 5T', cash: 8_000_000, dep: 1_600_000 },
      { kind: 'repair', cls: 'workshop', desc: 'Major Engine Overhaul Facility', cash: 3_500_000, dep: 0 },
      { kind: 'merchant_inventory', cls: 'inventory', desc: 'Q4 Genuine Brake & Filter Batch', cash: 12_000_000, dep: 0 },
      { kind: 'supplier_invoice', cls: 'inventory', desc: 'DENSO Supplier Invoice #INV-882', cash: 5_000_000, dep: 0 },
    ] as const;

    for (const f of facilities) {
      const res = await call('POST', `${F}/applications`, {
        customer_id: customer,
        vehicle_description: f.desc,
        asset_class: f.cls,
        facility_kind: f.kind,
        currency: 'TZS',
        cash_price: f.cash,
        deposit: f.dep,
        requested_term_months: 12,
        request_key: randomUUID(),
      }, dealer);
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().facility_kind).toBe(f.kind);
    }

    // 2. Competing offers (Lender A expired offer vs Lender A fresh offer + Lender B offer), cover invalidation block before disburse, and loan ledger lifecycle
    const appRes = await call('POST', `${F}/applications`, {
      customer_id: customer,
      vehicle_description: 'WS6 Wheel Alignment & Diagnostic Equipment',
      asset_class: 'plant',
      facility_kind: 'equipment',
      currency: 'TZS',
      cash_price: 10_000_000,
      deposit: 2_000_000,
      requested_term_months: 12,
      request_key: randomUUID(),
    }, dealer);
    const appId = appRes.json().id;

    const finSub = await call('POST', `${F}/applications/${appId}/submit`, {
      consent: { text_version: CONSENT_TEXT_VERSION, customer_agreed: true },
      lenders: [
        { product_id: lenderAProdId, document_kinds: [] },
        { product_id: lenderBProdId, document_kinds: [] },
      ],
    }, dealer);
    expect(finSub.statusCode, finSub.body).toBe(200);

    const detail = (await call('GET', `${F}/applications/${appId}`, undefined, dealer)).json();
    const shareA = detail.shares.find((s: any) => s.provider_tenant_id === lenderA.tenantId);
    const shareB = detail.shares.find((s: any) => s.provider_tenant_id === lenderB.tenantId);

    // Lender B creates an offer whose validity window expires before acceptance -> dealer cannot accept it (409)
    const expOffer = await call('POST', `${F}/shares/${shareB.id}/offers`, {
      kind: 'approved', amount_financed: 8_000_000, term_months: 12, rate_pct: 22, conditions: [],
    }, lenderB);
    expect(expOffer.statusCode, expOffer.body).toBe(201);
    const expOfferId = expOffer.json().offer.id;
    await withTenant(lenderB.tenantId, (trx) => sql`
      UPDATE gulax_finance_offers SET valid_until = now() - interval '1 day' WHERE id = ${expOfferId}::uuid
    `.execute(trx));
    const expAccept = await call('POST', `${F}/offers/${expOfferId}/accept`, {
      customer_confirmed: true, request_key: randomUUID(),
    }, dealer);
    expect(expAccept.statusCode).toBe(409);

    // Lender A creates valid offer -> accepted
    const okOffer = await call('POST', `${F}/shares/${shareA.id}/offers`, {
      kind: 'approved', amount_financed: 8_000_000, term_months: 12, rate_pct: 15, conditions: [],
    }, lenderA);
    expect(okOffer.statusCode, okOffer.body).toBe(201);
    const accOk = await call('POST', `${F}/offers/${okOffer.json().offer.id}/accept`, {
      customer_confirmed: true, request_key: randomUUID(),
    }, dealer);
    expect(accOk.statusCode, accOk.body).toBe(201);
    const agrId = accOk.json().agreement.id;

    await call('POST', `${F}/agreements/${agrId}/deposit`, { evidence: 'DEP-EQ-001' }, dealer);

    // Issue real policy for this financing application -> attach to agreement -> confirm conditions
    const insReq = await call('POST', `${I}/requests`, {
      source: 'finance_application',
      finance_application_id: appId,
      cover_type: 'comprehensive',
      cover_start: futureDate(1),
      request_key: randomUUID(),
    }, dealer);
    expect(insReq.statusCode, insReq.body).toBe(201);
    const insReqId = insReq.json().request.id;
    const insSub2 = await call('POST', `${I}/requests/${insReqId}/submit`, {
      consent: { text_version: INSURANCE_CONSENT_VERSION, customer_agreed: true },
      insurers: [{ product_id: toolsProdId, document_kinds: [] }],
    }, dealer);
    expect(insSub2.statusCode, insSub2.body).toBe(200);
    const insShare = (await call('GET', `${I}/requests/${insReqId}`, undefined, dealer)).json().shares[0];
    const insQt = (await call('POST', `${I}/shares/${insShare.id}/quotes`, { addons: [], terms_note: 'Lender interest noted', conditions: [] }, insurer)).json().quote;
    const insAcc2 = await call('POST', `${I}/quotes/${insQt.id}/accept`, {
      version: Number(insQt.version), customer_confirmed: true, collector: 'insurer', request_key: randomUUID(),
    }, dealer);
    expect(insAcc2.statusCode, insAcc2.body).toBe(201);
    const insBindId = insAcc2.json().binding.id;
    await call('POST', `${I}/bindings/${insBindId}/collect`, { amount: Number(insQt.total_payable), received_into: '1001', reference: 'INS-FIN-1', request_key: randomUUID() }, insurer);
    await call('POST', `${I}/bindings/${insBindId}/decide`, { decision: 'bound', note: 'Bound for lender' }, insurer);
    await call('POST', `${I}/bindings/${insBindId}/issue`, { policy_number: 'POL-FIN-EQ1', certificate_ref: 'CERT-FIN-EQ1' }, insurer);
    await call('POST', `${I}/bindings/${insBindId}/deliver`, { channel: 'portal' }, dealer);
    await call('POST', `${I}/bindings/${insBindId}/finance-agreement`, { agreement_id: agrId }, dealer);

    const condMet = await call('POST', `${F}/agreements/${agrId}/confirm-conditions`, {}, lenderA);
    expect(condMet.statusCode, condMet.body).toBe(200);

    // Cancel policy AFTER conditions_met BEFORE funding -> /disburse MUST block (409)
    const cancelEnd = await call('POST', `${I}/bindings/${insBindId}/endorsements`, {
      kind: 'cancellation', effective_date: futureDate(2), note: 'Cancelled before payout test',
    }, dealer);
    await call('POST', `${I}/endorsements/${cancelEnd.json().endorsement.id}/decide`, { decision: 'approved', note: 'Cancelled' }, insurer);

    const blockedDisburse = await call('POST', `${F}/agreements/${agrId}/disburse`, {
      paid_from: '1001', bank_reference: 'DISB-BLOCKED-1',
    }, lenderA);
    expect(blockedDisburse.statusCode, blockedDisburse.body).toBe(409);

    // Attach fresh valid cover -> disburse succeeds
    await call('POST', `${F}/agreements/${agrId}/insurance`, {
      kind: 'external', insurer: 'Backup UW', policy_number: 'POL-VALID-2', valid_to: futureDate(180), lender_noted: true,
    }, dealer);
    const okDisburse = await call('POST', `${F}/agreements/${agrId}/disburse`, {
      paid_from: '1001', bank_reference: 'DISB-EQ-001',
    }, lenderA);
    expect(okDisburse.statusCode, okDisburse.body).toBe(200);
    const loanId = okDisburse.json().loan_id;

    // 3. Loan Repayment -> Reversal -> Early Payoff -> Sync -> Collateral Release
    const rep1 = await call('POST', `/v1/gulax/financing/${loanId}/repayments`, {
      amount: 1_000_000, reference: 'REPAY-WS6-1', received_into: '1001',
    }, lenderA);
    expect(rep1.statusCode, rep1.body).toBe(201);
    const repId = rep1.json().repayment.id;

    // Reverse bounced repayment
    const rev1 = await call('POST', `/v1/gulax/financing/repayments/${repId}/reverse`, {
      reason: 'EFT bounced from clearing house',
    }, lenderA);
    expect(rev1.statusCode, rev1.body).toBe(200);

    // Collateral release blocked before loan is closed (409)
    const deniedRel = await call('POST', `${F}/agreements/${agrId}/release`, {
      evidence: 'Premature release check',
    }, lenderA);
    expect(deniedRel.statusCode).toBe(409);

    // Early payoff for exact payoff_today
    const loanState = (await call('GET', `${F}/agreements/${agrId}/loan`, undefined, lenderA)).json();
    const payoffAmt = Number(loanState.balances.payoff_today);
    expect(payoffAmt).toBeCloseTo(8_000_000, 2);

    const po = await call('POST', `/v1/gulax/financing/${loanId}/payoff`, {
      expected_amount: payoffAmt, reference: 'PAYOFF-WS6-FULL', received_into: '1001',
    }, lenderA);
    expect(po.statusCode, po.body).toBe(201);

    const syncRes = await call('POST', `${F}/agreements/${agrId}/sync`, {}, lenderA);
    expect(syncRes.json().stage).toBe('paid_off');

    const relRes = await call('POST', `${F}/agreements/${agrId}/release`, {
      evidence: 'Title & debenture release certificate REL-WS6-01',
    }, lenderA);
    expect(relRes.statusCode, relRes.body).toBe(200);
    expect(relRes.json().stage).toBe('released');

    // Lender GL balanced check (disbursement + repayment + reversal + payoff)
    const lenderGL = (await withTenant(lenderA.tenantId, (trx) => sql<any>`
      SELECT coalesce(sum(jl.debit), 0)::float8 AS dr, coalesce(sum(jl.credit), 0)::float8 AS cr
      FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
      WHERE je.tenant_id = ${lenderA.tenantId}::uuid
    `.execute(trx))).rows[0];
    expect(lenderGL.dr).toBeCloseTo(lenderGL.cr, 2);
  });
});
