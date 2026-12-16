import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

/**
 * End-to-End Postgres Integration Suite for Gulax Multi-Business Ecosystem
 * (Sections 2, 3, 4, 5, 6, 7, 9, 12, 13):
 *  - Separate independent disposable tenants: Garage, Merchant, Lender 1,
 *    Competing Lender 2, Insurer 1, Isolation Tenant
 *  - Proves:
 *    (marketplace, stock, Tuma and job issue: gulax-marketplace.test.ts)
 *    3. Sales-backed borrowing: Merchant generates reconciled verified sales summary ->
 *       Lender 1 (role LENDER) reads -> Competing Lender 2 gets 403 -> revoke blocks Lender 1
 *    4. Direct business insurance cover (no distributor appointment, no fake customer) ->
 *       Insurer 1 (role INSURER) underwrites & quotes
 *    (bundle billing and the 61,000 / 60,750 arithmetic: gulax-business-money.test.ts)
 */

describe('Gulax Multi-Business Ecosystem E2E (Sections 3–13)', () => {
  let tGarage: TestTenant;
  let tMerchant: TestTenant;
  let tLender1: TestTenant;
  let tLender2: TestTenant;
  let tInsurer1: TestTenant;
  let tIsolated: TestTenant;

  let uGarageOwner: { userId: string; token: string };
  let uMerchantSeller: { userId: string; token: string };
  let uMerchantOwner: { userId: string; token: string };
  let uLender1Credit: { userId: string; token: string };
  let uLender2Credit: { userId: string; token: string };
  let uInsurer1Underwriter: { userId: string; token: string };
  let uIsolatedOwner: { userId: string; token: string };

  const publicListingId = crypto.randomUUID();
  const privateListingId = crypto.randomUUID();
  const publicProductId = crypto.randomUUID();
  const privateProductId = crypto.randomUUID();
  let lender1ProductId = '';
  let insurer1ProductId = '';
  let garageJobCardId = '';

  const call = async (method: any, url: string, tok: string, payload?: any) =>
    (await getApp()).inject({ method, url, headers: authHeaders(tok), ...(payload !== undefined ? { payload } : {}) });

  async function enableGulax(t: TestTenant) {
    await withTenant(t.tenantId, async (trx) => {
      await trx.insertInto('tenant_settings').values({
        tenant_id: t.tenantId,
        settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true, tuma: true, nexushr: true } }),
      } as any).onConflict(oc => oc.column('tenant_id').doUpdateSet({
        settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true, tuma: true, nexushr: true } }),
      })).execute();
    });
  }

  beforeAll(async () => {
    tGarage = await createTestTenant();
    tMerchant = await createTestTenant();
    tLender1 = await createTestTenant();
    tLender2 = await createTestTenant();
    tInsurer1 = await createTestTenant();
    tIsolated = await createTestTenant();
    await registerGulaxBusiness(tLender1.tenantId, 'finance');
    await registerGulaxBusiness(tLender2.tenantId, 'finance');
    await registerGulaxBusiness(tInsurer1.tenantId, 'insurance');

    await Promise.all([tGarage, tMerchant, tLender1, tLender2, tInsurer1, tIsolated].map(enableGulax));

    uGarageOwner = await tGarage.addUser('ADMIN');
    uMerchantSeller = await tMerchant.addUser('SELLER');
    uMerchantOwner = await tMerchant.addUser('ADMIN');
    uLender1Credit = await tLender1.addUser('LENDER');
    uLender2Credit = await tLender2.addUser('LENDER');
    uInsurer1Underwriter = await tInsurer1.addUser('INSURER');
    uIsolatedOwner = await tIsolated.addUser('ADMIN');

    // Seed Merchant published + private listing + verified/unverified orders for sales summary
    await withTenant(tMerchant.tenantId, async (trx) => {
      await sql`
        insert into gulax_marketplace_listings (
          id, seller_tenant_id, product_id, seller_name, title, sku, brand, category_name,
          industry_key, unit, retail_price, trade_price, currency, delivery_modes,
          availability_status, visibility, moderation_status
        ) values
          (${publicListingId}::uuid, ${tMerchant.tenantId}::uuid, ${publicProductId}::uuid, 'Eco Test Merchant',
           'Heavy Duty Clutch Kit', 'HD-CLUTCH-01', 'Sachs', 'Drivetrain', 'trucks', 'kit',
           1200000, 1050000, 'TZS', '["collection","tuma_parcel"]'::jsonb, 'in_stock', 'internal_marketplace', 'approved'),
          (${privateListingId}::uuid, ${tMerchant.tenantId}::uuid, ${privateProductId}::uuid, 'Eco Test Merchant',
           'Private Internal Drum', 'PRIV-001', 'Castrol', 'Fluids', 'cars', 'drum',
           900000, null, 'TZS', '["collection"]'::jsonb, 'in_stock', 'private', 'approved')
      `.execute(trx);

      const invVerified = (await sql<{ id: string }>`
        insert into sales_invoices (
          tenant_id, invoice_number, client_name, status, currency, received, due_date
        ) values (
          ${tMerchant.tenantId}::uuid, ${`INV-V-${tMerchant.tenantId.slice(0, 6)}`}, 'Walk-in Buyer', 'paid', 'TZS', 2500000, current_date
        ) returning id
      `.execute(trx)).rows[0];
      await sql`
        insert into sales_invoice_lines (invoice_id, name, qty, rate, tax_pct, currency)
        values (${invVerified.id}::uuid, 'Brake & Clutch Bundle', 1, 2500000, 0, 'TZS')
      `.execute(trx);

      const invUnverified = (await sql<{ id: string }>`
        insert into sales_invoices (
          tenant_id, invoice_number, client_name, status, currency, received, due_date
        ) values (
          ${tMerchant.tenantId}::uuid, ${`INV-U-${tMerchant.tenantId.slice(0, 6)}`}, 'Pending Buyer', 'sent', 'TZS', 0, current_date
        ) returning id
      `.execute(trx)).rows[0];
      await sql`
        insert into sales_invoice_lines (invoice_id, name, qty, rate, tax_pct, currency)
        values (${invUnverified.id}::uuid, 'Pending Filter Order', 1, 400000, 0, 'TZS')
      `.execute(trx);
      await sql`
        insert into gulax_store_orders (
          tenant_id, order_number, invoice_id, customer_name, status, payment_verification_status, source
        ) values
          (${tMerchant.tenantId}::uuid, ${`SO-V-${tMerchant.tenantId.slice(0, 6)}`}, ${invVerified.id}::uuid, 'Walk-in Buyer', 'confirmed', 'verified', 'pos'),
          (${tMerchant.tenantId}::uuid, ${`SO-U-${tMerchant.tenantId.slice(0, 6)}`}, ${invUnverified.id}::uuid, 'Pending Buyer', 'pending', 'unverified', 'online')
      `.execute(trx);
    });

    // Seed Garage customer, vehicle & job card via the real API
    const custId = await withTenant(tGarage.tenantId, async (trx) =>
      (await sql<{ id: string }>`
        insert into customers (tenant_id, name, phone) values (${tGarage.tenantId}::uuid, 'Fleet Customer', '+255700000999') returning id
      `.execute(trx)).rows[0].id,
    );
    const vehRes = await call('POST', '/v1/gulax/vehicles', uGarageOwner.token, {
      customer_id: custId, registration: 'T 500 ECO', make: 'Hino', model: '500', year: 2022, mileage: 45000,
    });
    const vehId = vehRes.json().vehicle?.id ?? vehRes.json().id;
    const jcRes = await call('POST', '/v1/gulax/job-cards', uGarageOwner.token, {
      vehicle_id: vehId, customer_id: custId, reported_fault: 'Slipping clutch',
    });
    garageJobCardId = jcRes.json().jobCard?.id ?? jcRes.json().id;

    // Seed verified published Lender 1 product
    await withTenant(tLender1.tenantId, async (trx) => {
      await sql`
        insert into gulax_finance_providers (provider_tenant_id, display_name, kind, status, verification_status)
        values (${tLender1.tenantId}::uuid, 'Eco Test Lender 1', 'bank', 'published', 'verified')
      `.execute(trx);
      const fp = (await sql<{ id: string }>`
        insert into gulax_finance_products (
          provider_tenant_id, product_key, version, name, currency, asset_classes,
          min_amount, max_amount, min_deposit_pct, min_term_months, max_term_months,
          rate_pct, rate_method, status
        ) values (
          ${tLender1.tenantId}::uuid, 'wc-stock', 1, 'Merchant Stock Finance', 'TZS', ARRAY['inventory','workshop']::text[],
          500000, 50000000, 0, 3, 24, 18.0, 'reducing_balance', 'published'
        ) returning id
      `.execute(trx)).rows[0];
      lender1ProductId = fp.id;
    });

    // Seed verified published Insurer 1 product
    await withTenant(tInsurer1.tenantId, async (trx) => {
      await sql`
        insert into gulax_ins_providers (provider_tenant_id, display_name, kind, status, verification_status)
        values (${tInsurer1.tenantId}::uuid, 'Eco Test Insurer 1', 'insurer', 'published', 'verified')
      `.execute(trx);
      const ip = (await sql<{ id: string }>`
        insert into gulax_ins_products (
          provider_tenant_id, product_key, version, name, line, cover_type, currency, asset_classes,
          min_sum_insured, max_sum_insured, base_rate_pct, min_premium, policy_fee, levy_pct,
          excess_pct, excess_min, term_months, quote_valid_days, terms_text, status
        ) values (
          ${tInsurer1.tenantId}::uuid, 'garage-custody', 1, 'Garage Custody & Liability Cover', 'customer_custody', 'comprehensive',
          'TZS', ARRAY['custody','premises','workshop']::text[], 1000000, 500000000, 1.5, 150000, 25000, 18,
          5, 100000, 12, 14, 'Standard garage custody and liability policy wording.', 'published'
        ) returning id
      `.execute(trx)).rows[0];
      insurer1ProductId = ip.id;
    });
  });

  afterAll(async () => {
    if (tGarage) {
      await withTenant(tGarage.tenantId, async (trx) => {
        await sql`delete from finance_job_cards where tenant_id = ${tGarage.tenantId}::uuid`.execute(trx);
        await sql`delete from finance_vehicle_records where tenant_id = ${tGarage.tenantId}::uuid`.execute(trx);
      }).catch(() => {});
    }
    for (const t of [tGarage, tMerchant, tLender1, tLender2, tInsurer1, tIsolated]) {
      if (t) await t.cleanup().catch(() => {});
    }
  });

  it('Gate 5: Merchant shares verified sales summary with Lender 1 (role LENDER), competing Lender 2 gets 403, revocation blocks Lender 1', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const sumRes = await call('POST', '/v1/gulax/finance-market/sales-summaries', uMerchantOwner.token, {
      period_start: '2025-01-01', period_end: today, currency: 'TZS',
    });
    expect(sumRes.statusCode).toBe(201);
    const summary = sumRes.json().summary;
    expect(Number(summary.net_settled_sales)).toBe(2500000);
    expect(Number(summary.excluded_unverified_total)).toBe(400000);
    expect(summary.immutable_hash).toHaveLength(64);

    const appRes = await call('POST', '/v1/gulax/finance-market/applications', uMerchantOwner.token, {
      applicant_type: 'tenant_business',
      sales_summary_id: summary.id,
      business_purpose: 'Q1 fast-moving spare parts replenishment',
      asset_class: 'inventory',
      facility_kind: 'working_capital',
      currency: 'TZS',
      cash_price: 5000000,
      deposit: 0,
      requested_term_months: 6,
      request_key: crypto.randomUUID(),
    });
    expect(appRes.statusCode).toBe(201);
    const appId = appRes.json().id;

    const subRes = await call('POST', `/v1/gulax/finance-market/applications/${appId}/submit`, uMerchantOwner.token, {
      consent: { text_version: 'gulax-finance-consent-2026-12', customer_agreed: true },
      lenders: [{ product_id: lender1ProductId, document_kinds: [] }],
    });
    expect(subRes.statusCode).toBe(200);
    expect(subRes.json().shares_created).toBe(1);

    const l1Read = await call('GET', `/v1/gulax/finance-market/lender/sales-summaries/${summary.id}`, uLender1Credit.token);
    expect(l1Read.statusCode).toBe(200);
    expect(Number(l1Read.json().summary.net_settled_sales)).toBe(2500000);

    const l2Read = await call('GET', `/v1/gulax/finance-market/lender/sales-summaries/${summary.id}`, uLender2Credit.token);
    expect(l2Read.statusCode).toBe(403);

    const revRes = await call('POST', `/v1/gulax/finance-market/sales-summaries/${summary.id}/revoke`, uMerchantOwner.token, {
      provider_tenant_id: tLender1.tenantId,
    });
    expect(revRes.statusCode).toBe(200);

    const l1AfterRevoke = await call('GET', `/v1/gulax/finance-market/lender/sales-summaries/${summary.id}`, uLender1Credit.token);
    expect(l1AfterRevoke.statusCode).toBe(403);
  });

  it('Gate 7: Garage buys custody cover directly (no distributor appointment) and Insurer 1 (role INSURER) underwrites & quotes', async () => {
    const startDay = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const reqRes = await call('POST', '/v1/gulax/insurance-market/requests', uGarageOwner.token, {
      source: 'storefront',
      application_mode: 'direct_business',
      asset_class: 'custody',
      asset_description: 'Customer vehicles in workshop custody (6 bays)',
      use_type: 'custody',
      sum_insured: 80000000,
      currency: 'TZS',
      cover_type: 'comprehensive',
      cover_start: startDay,
      risk_details: { bays: 6, cctv: true, perimeter_wall: true },
      request_key: crypto.randomUUID(),
    });
    expect(reqRes.statusCode).toBe(201);
    const reqId = reqRes.json().request.id;

    const subRes = await call('POST', `/v1/gulax/insurance-market/requests/${reqId}/submit`, uGarageOwner.token, {
      consent: { text_version: 'gulax-insurance-consent-2026-12', customer_agreed: true },
      insurers: [{ product_id: insurer1ProductId, document_kinds: [] }],
    });
    expect(subRes.statusCode).toBe(200);
    expect(subRes.json().shares_created).toBe(1);

    const shares = await withTenant(tInsurer1.tenantId, async (trx) =>
      (await sql<{ id: string }>`select id from gulax_ins_shares where request_id = ${reqId}::uuid and provider_tenant_id = ${tInsurer1.tenantId}::uuid`).execute(trx),
    );
    const shareId = shares.rows[0].id;

    const quoteRes = await call('POST', `/v1/gulax/insurance-market/shares/${shareId}/quotes`, uInsurer1Underwriter.token, {
      addons: [],
      base_rate_pct: 1.5,
      conditions: ['24/7 perimeter CCTV active'],
      valid_days: 14,
    });
    expect(quoteRes.statusCode).toBe(201);
    expect(Number(quoteRes.json().quote.commission_pct)).toBe(0);
  });
});
