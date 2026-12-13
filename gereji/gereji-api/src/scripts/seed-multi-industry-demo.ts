import 'dotenv/config';
import crypto from 'node:crypto';
import { sql } from 'kysely';
import { db, pool, withTenant } from '../db/client.js';
import { BUILT_IN_INDUSTRIES } from '../lib/industry-templates.js';

/**
 * Deterministic, idempotent multi-industry Gulax demo seeder.
 *
 * - Safe to run repeatedly: preserves exact counts, balances, and stock quantities.
 * - Strictly isolated to four clearly fictional demo tenants (`DEMO_TENANT_A`,
 *   `DEMO_TENANT_B`, `DEMO_TENANT_INSURER`, `DEMO_TENANT_LENDER`).
 * - `--reset` deletes ONLY those four demo tenants + the demo organization.
 */
export const DEMO_TENANT_A = '11111111-1111-4111-8111-111111111101';
export const DEMO_TENANT_B = '22222222-2222-4222-8222-222222222202';
export const DEMO_TENANT_INSURER = '33333333-3333-4333-8333-333333333303';
export const DEMO_TENANT_LENDER = '44444444-4444-4444-8444-444444444404';
export const DEMO_ORG_ID = '11111111-1111-4111-8111-900000000001';
export const DEMO_PASSWORD = 'GulaxDemo!2026';

export const DEMO_USERS = {
  owner:            '11111111-1111-4111-8111-000000000001',
  seller:           '11111111-1111-4111-8111-000000000002',
  technician:       '11111111-1111-4111-8111-000000000003',
  independentFundi: '11111111-1111-4111-8111-000000000004',
  customer:         '11111111-1111-4111-8111-000000000005',
  fleetRep:         '11111111-1111-4111-8111-000000000006',
  aviationQuality:  '11111111-1111-4111-8111-000000000007',
  cashier:          '11111111-1111-4111-8111-000000000008',
  financeManager:   '11111111-1111-4111-8111-000000000009',
  tenantBOwner:     '22222222-2222-4222-8222-000000000001',
  insurer:          '33333333-3333-4333-8333-000000000001',
  lender:           '44444444-4444-4444-8444-000000000001',
  orgPortalUser:    '11111111-1111-4111-8111-900000000002',
};

function deterministicPasswordHash(password: string, key: string): string {
  const salt = crypto.createHash('sha256').update(`gereji-demo-salt:${key}`) /* kept from before the rename so re-seeding matches existing demo rows */.digest('hex').slice(0, 32);
  const hash = crypto.pbkdf2Sync(password, salt, 210_000, 64, 'sha512').toString('hex');
  return `210000:${salt}:${hash}`;
}

export const DEMO_IDS = {
  customerA:       '11111111-1111-4111-8111-100000000001',
  customerB:       '22222222-2222-4222-8222-100000000001',
  assetCar:        '11111111-1111-4111-8111-200000000001',
  assetGenerator:  '11111111-1111-4111-8111-200000000002',
  assetAc:         '11111111-1111-4111-8111-200000000003',
  assetCompressor: '11111111-1111-4111-8111-200000000004',
  assetMarine:     '11111111-1111-4111-8111-200000000005',
  assetTwinB:      '22222222-2222-4222-8222-200000000001',
  unitMotoBajaj:   '11111111-1111-4111-8111-300000000001',
  unitMarineRent:  '11111111-1111-4111-8111-300000000002',
  unitAvCert:      '11111111-1111-4111-8111-300000000003',
  unitAvQuarantine:'11111111-1111-4111-8111-300000000004',
  unitAvProhibited:'11111111-1111-4111-8111-300000000005',
  unitMaintHold:   '11111111-1111-4111-8111-300000000006',
  unitConflict:    '11111111-1111-4111-8111-300000000007',
  buyerB2b:        '11111111-1111-4111-8111-100000000002',
  locKariakooHq:   '11111111-1111-4111-8111-400000000001',
  locMsasani:      '11111111-1111-4111-8111-400000000002',
  locJniaHangar:   '11111111-1111-4111-8111-400000000003',
  locPwaniHq:      '22222222-2222-4222-8222-400000000001',
  destMpesa:       '11111111-1111-4111-8111-700000000001',
  destBank:        '11111111-1111-4111-8111-700000000002',
  destPending:     '11111111-1111-4111-8111-700000000003',
  bookingAc:       '11111111-1111-4111-8111-400000000001',
  cardAc:          '11111111-1111-4111-8111-500000000001',
  reminderAc:      '11111111-1111-4111-8111-600000000001',
  reminderFailed:  '11111111-1111-4111-8111-600000000002',
  reminderSupp:    '11111111-1111-4111-8111-600000000003',
  invPartial:      '11111111-1111-4111-8111-a00000000001',
  ordPartial:      '11111111-1111-4111-8111-b00000000001',
  invReversed:     '11111111-1111-4111-8111-a00000000002',
  ordReversed:     '11111111-1111-4111-8111-b00000000002',
  compGenOverdue:  '11111111-1111-4111-8111-c00000000001',
  svcItemOverdue:  '11111111-1111-4111-8111-c10000000001',
  insProvider:     '33333333-3333-4333-8333-d00000000001',
  insProductMotor: '33333333-3333-4333-8333-d00000000002',
  insProductLiab:  '33333333-3333-4333-8333-d00000000003',
  insReqDemo:      '11111111-1111-4111-8111-d10000000001',
  insShareDemo:    '11111111-1111-4111-8111-d10000000002',
  insQuoteDemo:    '11111111-1111-4111-8111-d10000000003',
  insBindDemo:     '11111111-1111-4111-8111-d10000000004',
  insClaimDisputed:'11111111-1111-4111-8111-d10000000005',
  finProvider:     '44444444-4444-4444-8444-e00000000001',
  finProductEquip: '44444444-4444-4444-8444-e00000000002',
  finAppDemo:      '11111111-1111-4111-8111-e10000000001',
  finShareDemo:    '11111111-1111-4111-8111-e10000000002',
  finOfferExpired: '11111111-1111-4111-8111-e10000000003',
};

const DEMO_COA_SEED = [
  ['1000', 'Cash and Cash Equivalents', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1001', 'Cash on Hand', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1010', 'Bank Account (TZS)', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1021', 'Mobile Money Clearing', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1100', 'Accounts Receivable', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1140', 'Loans Receivable (Customer Financing)', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['1300', 'Inventory', 'ASSET', 'CURRENT_ASSET', 'DEBIT'],
  ['2000', 'Accounts Payable', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'],
  ['2050', 'Goods Received Not Invoiced', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'],
  ['2180', 'Customer Deposits Held', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'],
  ['2190', 'Insurance Premiums Held for Insurers', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'],
  ['2200', 'VAT Output (Payable)', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'],
  ['4000', 'Sales Revenue', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT'],
  ['4610', 'Loan Interest Income', 'REVENUE', 'OTHER_REVENUE', 'CREDIT'],
  ['4620', 'Insurance Premium Income', 'REVENUE', 'OTHER_REVENUE', 'CREDIT'],
  ['4630', 'Insurance Commission Income', 'REVENUE', 'OTHER_REVENUE', 'CREDIT'],
  ['5010', 'Cost of Goods Sold', 'EXPENSE', 'COST_OF_SERVICES', 'DEBIT'],
  ['5011', 'Inventory Shrinkage/Write-off', 'EXPENSE', 'COST_OF_SERVICES', 'DEBIT'],
  ['5203', 'Rounding Differences', 'EXPENSE', 'FINANCE_COST', 'DEBIT'],
  ['5720', 'Insurance Commission Expense', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT'],
  ['5730', 'Insurance Claims Paid', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT'],
  ['5900', 'Other Operating Expenses', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT'],
] as const;

async function seedTenantPlatformBasics(tenantId: string, trx: any) {
  await sql`
    INSERT INTO tenant_settings (tenant_id, settings)
    VALUES (
      ${tenantId}::uuid,
      '{"enabled-apps":{"gulax":true,"crm":true,"accounting":true,"calendar":true,"tasks":true,"studio":true,"developer":true}}'::jsonb
    )
    ON CONFLICT (tenant_id) DO UPDATE SET
      settings = tenant_settings.settings || '{"enabled-apps":{"gulax":true,"crm":true,"accounting":true,"calendar":true,"tasks":true,"studio":true,"developer":true}}'::jsonb
  `.execute(trx);

  for (const [code, name, type, subtype, normalBalance] of DEMO_COA_SEED) {
    await sql`
      INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, currency, is_system, is_active)
      VALUES (${tenantId}::uuid, ${code}, ${name}, ${type}, ${subtype}, ${normalBalance}, 'TZS', true, true)
      ON CONFLICT (tenant_id, code) DO NOTHING
    `.execute(trx);
  }
}

async function seedDemoUser(
  trx: any,
  opts: { id: string; tenantId: string; email: string; role: string; name: string; phone?: string; customerId?: string | null },
) {
  const hash = deterministicPasswordHash(DEMO_PASSWORD, opts.id);
  await sql`
    INSERT INTO users (id, tenant_id, email, password_hash, role, name, phone, customer_id, active, can_login)
    VALUES (
      ${opts.id}::uuid, ${opts.tenantId}::uuid, ${opts.email}, ${hash},
      ${opts.role}, ${opts.name}, ${opts.phone ?? null}, ${opts.customerId ?? null}::uuid, true, true
    )
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, email = EXCLUDED.email
  `.execute(trx);
}

async function seedTenantA() {
  await withTenant(DEMO_TENANT_A, async (trx) => {
    await seedTenantPlatformBasics(DEMO_TENANT_A, trx);

    // Branches / locations for Kariakoo HQ, Msasani Marine, JNIA Hangar
    await sql`
      INSERT INTO locations (id, tenant_id, name, code, type, city, country)
      VALUES
        (${DEMO_IDS.locKariakooHq}::uuid, ${DEMO_TENANT_A}::uuid, 'Kariakoo HQ Branch', 'KRK-HQ', 'warehouse', 'Dar es Salaam', 'TZ'),
        (${DEMO_IDS.locMsasani}::uuid, ${DEMO_TENANT_A}::uuid, 'Msasani Marine & Slipway', 'MSA-MAR', 'branch', 'Dar es Salaam', 'TZ'),
        (${DEMO_IDS.locJniaHangar}::uuid, ${DEMO_TENANT_A}::uuid, 'JNIA Hangar 4 Branch', 'JNIA-H4', 'branch', 'Dar es Salaam', 'TZ')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 1. Enable all built-in industries + 1 custom industry (Solar & Inverters)
    const industryList = [
      { key: 'cars', isDefault: true, modes: ['service_company', 'parts_seller'] },
      { key: 'motorcycles', isDefault: false, modes: ['parts_seller', 'service_company'] },
      { key: 'bajaj', isDefault: false, modes: ['parts_seller', 'service_company'] },
      { key: 'marine', isDefault: false, modes: ['parts_seller', 'rental_operator'] },
      { key: 'generators', isDefault: false, modes: ['service_company', 'rental_operator'] },
      { key: 'compressors', isDefault: false, modes: ['service_company', 'rental_operator'] },
      { key: 'ac', isDefault: false, modes: ['solo_fundi', 'service_company'] },
      { key: 'aviation', isDefault: false, modes: ['parts_seller', 'service_company'] },
    ];
    for (const item of industryList) {
      const def = BUILT_IN_INDUSTRIES[item.key as keyof typeof BUILT_IN_INDUSTRIES];
      await sql`
        INSERT INTO gulax_workspace_industries (
          tenant_id, industry_key, display_name, is_custom, is_default, is_enabled,
          business_modes, terminology, asset_identifier_label, meter_types
        ) VALUES (
          ${DEMO_TENANT_A}::uuid, ${def.industry_key}, ${def.display_name}, false, ${item.isDefault}, true,
          ${JSON.stringify(item.modes)}::jsonb, ${JSON.stringify(def.terminology)}::jsonb,
          ${def.asset_identifier_label}, ${JSON.stringify(def.meter_types)}::jsonb
        ) ON CONFLICT (tenant_id, industry_key) DO NOTHING
      `.execute(trx);
    }
    await sql`
      INSERT INTO gulax_workspace_industries (
        tenant_id, industry_key, display_name, is_custom, is_default, is_enabled,
        business_modes, asset_identifier_label, meter_types, custom_attributes
      ) VALUES (
        ${DEMO_TENANT_A}::uuid, 'solar_inverters', 'Solar & Inverters (Custom)', true, false, true,
        '["service_company","parts_seller"]'::jsonb, 'Inverter Serial / Site ID',
        '["engine_hours","cycles"]'::jsonb,
        '[{"key":"kva_rating","label":"kVA Rating","type":"number"}]'::jsonb
      ) ON CONFLICT (tenant_id, industry_key) DO NOTHING
    `.execute(trx);

    // 2. Verified + unverified pending workspace payment destinations (demo sandbox numbers)
    await sql`
      INSERT INTO gulax_payment_destinations (
        id, tenant_id, method, provider_name, account_name, account_number, branch_or_instructions, is_verified, is_active, verified_by, verified_at
      ) VALUES
        (${DEMO_IDS.destMpesa}::uuid, ${DEMO_TENANT_A}::uuid, 'mpesa', 'Vodacom M-Pesa (Sandbox)', 'Kariakoo Multi-Trade Demo Ltd', 'LIPA-558899', 'Use order number as payment reference', true, true, NULL, now()),
        (${DEMO_IDS.destBank}::uuid, ${DEMO_TENANT_A}::uuid, 'bank', 'NMB Tanzania (Sandbox)', 'Kariakoo Multi-Trade Demo Ltd', '201100998877', 'NMB Kariakoo Branch — quote order number', true, true, NULL, now()),
        (${DEMO_IDS.destPending}::uuid, ${DEMO_TENANT_A}::uuid, 'airtel', 'Airtel Money (Unverified Pending)', 'Kariakoo Multi-Trade Demo Ltd', 'AIR-998811', 'Pending verification by workspace Finance/Owner', false, true, NULL, NULL)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 3. Multi-asset demo customer + B2B parts buyer
    await sql`
      INSERT INTO customers (id, tenant_id, name, email, phone, organization_id)
      VALUES
        (${DEMO_IDS.customerA}::uuid, ${DEMO_TENANT_A}::uuid, 'Amina Juma Fleet (Demo)', 'amina.demo@example.test', '+255700111222', ${DEMO_ORG_ID}::uuid),
        (${DEMO_IDS.buyerB2b}::uuid, ${DEMO_TENANT_A}::uuid, 'Kilimanjaro Transport Spares Buyer (Demo)', 'buyer.demo@example.test', '+255700333444', NULL)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 3b. Deterministic Ondi users & Gulax profiles across roles in Tenant A
    await seedDemoUser(trx, { id: DEMO_USERS.owner, tenantId: DEMO_TENANT_A, email: 'owner@kariakoo-demo.test', role: 'ADMIN', name: 'Juma Mwinyi (Owner)', phone: '+255700100001' });
    await seedDemoUser(trx, { id: DEMO_USERS.seller, tenantId: DEMO_TENANT_A, email: 'seller@kariakoo-demo.test', role: 'SELLER', name: 'Neema Kassim (Seller)', phone: '+255700100002' });
    await seedDemoUser(trx, { id: DEMO_USERS.cashier, tenantId: DEMO_TENANT_A, email: 'cashier@kariakoo-demo.test', role: 'SALES', name: 'Baraka Ally (Cashier)', phone: '+255700100008' });
    await seedDemoUser(trx, { id: DEMO_USERS.financeManager, tenantId: DEMO_TENANT_A, email: 'finance@kariakoo-demo.test', role: 'FINANCE', name: 'Rehema Salim (Finance)', phone: '+255700100009' });
    await seedDemoUser(trx, { id: DEMO_USERS.technician, tenantId: DEMO_TENANT_A, email: 'tech@kariakoo-demo.test', role: 'TECHNICIAN', name: 'Musa Bakari (Lead Tech)', phone: '+255700100003' });
    await seedDemoUser(trx, { id: DEMO_USERS.independentFundi, tenantId: DEMO_TENANT_A, email: 'fundi@kariakoo-demo.test', role: 'INDEPENDENT_FUNDI', name: 'Juma HVAC (Independent Fundi)', phone: '+255700100004' });
    await seedDemoUser(trx, { id: DEMO_USERS.customer, tenantId: DEMO_TENANT_A, email: 'amina.demo@example.test', role: 'CUSTOMER', name: 'Amina Juma (Customer)', phone: '+255700111222', customerId: DEMO_IDS.customerA });
    await seedDemoUser(trx, { id: DEMO_USERS.fleetRep, tenantId: DEMO_TENANT_A, email: 'fleet@kariakoo-demo.test', role: 'FLEET_REP', name: 'Hassan Mbwana (Fleet Rep)', phone: '+255700100006', customerId: DEMO_IDS.customerA });
    await seedDemoUser(trx, { id: DEMO_USERS.aviationQuality, tenantId: DEMO_TENANT_A, email: 'qa@kariakoo-demo.test', role: 'AVIATION_QUALITY', name: 'Capt. Asha Nyerere (TCAA QA)', phone: '+255700100007' });

    await sql`
      INSERT INTO gulax_profiles (
        id, tenant_id, user_id, profile_type, display_name, email, phone,
        customer_id, status, accepted_at, trade_verified, trade_verified_at,
        license_number, license_expires_at, qualifications
      ) VALUES
        ('11111111-1111-4111-8111-f00000000001'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.owner}::uuid, 'owner', 'Juma Mwinyi (Owner)', 'owner@kariakoo-demo.test', '+255700100001', NULL, 'active', now(), true, now(), NULL, NULL, '["workshop_management","finance_approval"]'::jsonb),
        ('11111111-1111-4111-8111-f00000000002'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.seller}::uuid, 'seller', 'Neema Kassim (Seller)', 'seller@kariakoo-demo.test', '+255700100002', NULL, 'active', now(), true, now(), NULL, NULL, '[]'::jsonb),
        ('11111111-1111-4111-8111-f00000000003'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.technician}::uuid, 'company_technician', 'Musa Bakari (Lead Tech)', 'tech@kariakoo-demo.test', '+255700100003', NULL, 'active', now(), true, now(), 'VETA-AUTO-442', '2028-12-31T00:00:00Z'::timestamptz, '["cars","generators","sign_off"]'::jsonb),
        ('11111111-1111-4111-8111-f00000000004'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.independentFundi}::uuid, 'independent_fundi', 'Juma HVAC (Independent Fundi)', 'fundi@kariakoo-demo.test', '+255700100004', NULL, 'active', now(), true, now(), 'HVAC-TZ-918', '2028-12-31T00:00:00Z'::timestamptz, '["ac","solar_inverters","sign_off"]'::jsonb),
        ('11111111-1111-4111-8111-f00000000005'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.customer}::uuid, 'customer', 'Amina Juma (Customer)', 'amina.demo@example.test', '+255700111222', ${DEMO_IDS.customerA}::uuid, 'active', now(), false, NULL, NULL, NULL, '[]'::jsonb),
        ('11111111-1111-4111-8111-f00000000006'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.fleetRep}::uuid, 'fleet_rep', 'Hassan Mbwana (Fleet Rep)', 'fleet@kariakoo-demo.test', '+255700100006', ${DEMO_IDS.customerA}::uuid, 'active', now(), false, NULL, NULL, NULL, '[]'::jsonb),
        ('11111111-1111-4111-8111-f00000000007'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.aviationQuality}::uuid, 'aviation_quality', 'Capt. Asha Nyerere (TCAA QA)', 'qa@kariakoo-demo.test', '+255700100007', NULL, 'active', now(), true, now(), 'TCAA-AML-DEMO-771', '2028-12-31T00:00:00Z'::timestamptz, '["aviation","sign_off"]'::jsonb),
        ('11111111-1111-4111-8111-f00000000008'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.cashier}::uuid, 'staff', 'Baraka Ally (Cashier)', 'cashier@kariakoo-demo.test', '+255700100008', NULL, 'active', now(), false, NULL, NULL, NULL, '[]'::jsonb),
        ('11111111-1111-4111-8111-f00000000009'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_USERS.financeManager}::uuid, 'staff', 'Rehema Salim (Finance)', 'finance@kariakoo-demo.test', '+255700100009', NULL, 'active', now(), true, now(), NULL, NULL, '["finance_approval","reconciliation"]'::jsonb)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // Credential verification (verified_at) is what regulated sign-off checks — trade_verified is
    // store trade pricing. The licensed technician, HVAC fundi and TCAA QA are verified demo holders.
    await sql`
      UPDATE gulax_profiles SET verified_at = COALESCE(verified_at, now()), verified_by = COALESCE(verified_by, ${DEMO_USERS.owner}::uuid)
      WHERE tenant_id = ${DEMO_TENANT_A}::uuid
        AND id IN ('11111111-1111-4111-8111-f00000000003'::uuid, '11111111-1111-4111-8111-f00000000004'::uuid, '11111111-1111-4111-8111-f00000000007'::uuid)
    `.execute(trx);

    // 4. Unified catalogue units covering available, reserved, maintenance_hold, quarantined, prohibited
    await sql`
      INSERT INTO gulax_transactable_units (
        id, tenant_id, sku, name, serial_number, industry_key, compatible_industries,
        transaction_mode, availability_state, quality_approved, certificate_ref, prohibited_flag,
        currency, sale_price, rental_daily_rate, deposit_amount, stock_quantity
      ) VALUES
        (${DEMO_IDS.unitMotoBajaj}::uuid, ${DEMO_TENANT_A}::uuid, 'MB-CHAIN-428H', 'Heavy-Duty 428H Drive Chain & Oil Filter Kit', NULL, 'motorcycles', '["motorcycles","bajaj"]'::jsonb, 'sale_only', 'available', true, NULL, false, 'TZS', 38000, 0, 0, 25),
        (${DEMO_IDS.unitMarineRent}::uuid, ${DEMO_TENANT_A}::uuid, 'MAR-YAM-40HP', 'Yamaha 40HP Outboard Engine (Serialized)', 'SN-MAR-40HP-001', 'marine', '["marine"]'::jsonb, 'sale_or_rental', 'available', true, NULL, false, 'TZS', 9800000, 180000, 500000, 1),
        (${DEMO_IDS.unitAvCert}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-MAG-4371', 'Slick 4371 Magneto Assembly (FAA 8130-3)', 'SN-AV-MAG-901', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'available', true, 'FAA-8130-3-DEMO-901', false, 'USD', 1450, 0, 0, 1),
        (${DEMO_IDS.unitAvQuarantine}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-ALT-28V', '28V Aircraft Alternator (Awaiting Quality Release)', 'SN-AV-ALT-402', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'quarantined', false, NULL, false, 'USD', 920, 0, 0, 1),
        (${DEMO_IDS.unitAvProhibited}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-SUSP-009', 'Unapproved Suspected Counterfeit Actuator', 'SN-AV-PROH-009', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'quarantined', false, NULL, true, 'USD', 0, 0, 0, 1),
        (${DEMO_IDS.unitMaintHold}::uuid, ${DEMO_TENANT_A}::uuid, 'CMP-IR-15KW', 'Ingersoll 15kW Rotary Compressor (Maintenance Hold)', 'SN-CMP-15KW-07', 'compressors', '["compressors"]'::jsonb, 'rental_only', 'maintenance_hold', true, NULL, false, 'TZS', 0, 140000, 350000, 1),
        (${DEMO_IDS.unitConflict}::uuid, ${DEMO_TENANT_A}::uuid, 'CAR-TURBO-771', 'Hilux VGT Turbocharger Assembly (Reserved Conflict Demo)', 'SN-CONF-001', 'cars', '["cars"]'::jsonb, 'sale_or_rental', 'reserved', true, NULL, false, 'TZS', 1850000, 95000, 300000, 1)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // Conflicting active commitment on unitConflict so competing claims fail with 409
    await sql`
      INSERT INTO gulax_unit_commitments (
        id, tenant_id, unit_id, commitment_type, reference_id, reference_number, status, notes, committed_by
      ) VALUES (
        '11111111-1111-4111-8111-310000000001'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.unitConflict}::uuid,
        'rental_reservation', '11111111-1111-4111-8111-320000000001'::uuid, 'RES-CONFLICT-001', 'active',
        'Demo active rental reservation holding SN-CONF-001', ${DEMO_USERS.seller}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 5. Demo Assets across Car, Generator (due by hours), AC, Compressor (stale meter), Marine
    await sql`
      INSERT INTO gulax_assets (
        id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id,
        registration_or_hull, serial_or_vin, make, model, model_year, meter_type,
        acquired_meter, current_meter, last_meter_at, status
      ) VALUES
        (${DEMO_IDS.assetCar}::uuid, ${DEMO_TENANT_A}::uuid, 'AST-CAR-001', 'car', 'cars', 'Toyota Hilux Double Cab (Demo)', ${DEMO_IDS.customerA}::uuid, 'T 482 DQR', 'JTFDE626X00123456', 'Toyota', 'Hilux', 2021, 'km', 12000, 46200, now() - interval '3 days', 'active'),
        (${DEMO_IDS.assetGenerator}::uuid, ${DEMO_TENANT_A}::uuid, 'AST-GEN-001', 'generator', 'generators', 'Perkins 60kVA Standby Generator (Demo)', ${DEMO_IDS.customerA}::uuid, 'GEN-DSM-60', 'PRK-60KVA-8821', 'Perkins', '60kVA', 2022, 'engine_hours', 0, 1270, now() - interval '1 day', 'active'),
        (${DEMO_IDS.assetAc}::uuid, ${DEMO_TENANT_A}::uuid, 'AST-AC-001', 'other', 'ac', 'Daikin 24k BTU Inverter Split AC (Demo)', ${DEMO_IDS.customerA}::uuid, 'SITE-OFFICE-01', 'DKN-24K-7712', 'Daikin', 'FTKF71', 2023, 'engine_hours', 0, 620, now() - interval '2 days', 'active'),
        (${DEMO_IDS.assetCompressor}::uuid, ${DEMO_TENANT_A}::uuid, 'AST-CMP-001', 'plant', 'compressors', 'Atlas Copco GA15 Compressor (Stale Meter Demo)', ${DEMO_IDS.customerA}::uuid, 'CMP-YARD-02', 'AC-GA15-3310', 'Atlas Copco', 'GA15', 2020, 'engine_hours', 100, 1840, now() - interval '95 days', 'active'),
        (${DEMO_IDS.assetMarine}::uuid, ${DEMO_TENANT_A}::uuid, 'AST-MAR-001', 'marine', 'marine', 'Yamaha 40HP Fishing Skiff Outboard (Demo)', ${DEMO_IDS.customerA}::uuid, 'TZ-MAR-204', 'SN-MAR-40HP-001', 'Yamaha', 'E40X', 2023, 'engine_hours', 0, 96, now() - interval '4 days', 'active')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 5b. Overdue component + overdue meter service rule on Demo Generator
    await sql`
      INSERT INTO gulax_asset_components (
        id, tenant_id, asset_id, serial_number, component_name, position_code,
        hours_since_new, hours_since_overhaul, life_limit_hours, status,
        component_type, meter_at_install, component_meter, component_meter_unit
      ) VALUES (
        ${DEMO_IDS.compGenOverdue}::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.assetGenerator}::uuid,
        'GEN-ALT-PRK-09', 'Stamford 60kVA Alternator Bearing Pack', 'GEN_END',
        1270, 1270, 1200, 'installed', 'alternator', 0, 1270, 'engine_hours'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_asset_service_items (
        id, tenant_id, asset_id, component_id, template_version, task_code, title,
        interval_days, interval_meter, meter_unit, rule_mode,
        lead_days, lead_meter, last_completed_at, last_completed_meter,
        next_due_at, next_due_meter, status, due_basis, due_reason, requires_sign_off
      ) VALUES (
        ${DEMO_IDS.svcItemOverdue}::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.assetGenerator}::uuid,
        ${DEMO_IDS.compGenOverdue}::uuid, 1, 'GEN_ALT_1200H', '1,200h Generator Alternator Bearing & AVR Service',
        180, 1200, 'engine_hours', 'whichever_first',
        14, 50, now() - interval '195 days', 0,
        now() - interval '15 days', 1200, 'overdue', 'actual_threshold',
        'Engine hours 1,270 exceeds 1,200h limit by 70 hours', true
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 6. Demo AC Booking + Digital Service Card + Reminders (captured_local, failed, suppressed) + Local Comms Capture
    await sql`
      INSERT INTO gulax_service_bookings (
        id, tenant_id, booking_number, customer_id, asset_id, industry_key,
        requested_tasks, preferred_date, status, customer_estimate_total, currency, estimate_status,
        internal_notes, internal_cost_breakdown
      ) VALUES (
        ${DEMO_IDS.bookingAc}::uuid, ${DEMO_TENANT_A}::uuid, 'BK-DEMO-AC-001', ${DEMO_IDS.customerA}::uuid,
        ${DEMO_IDS.assetAc}::uuid, 'ac',
        '[{"task_code":"AC_FILTERS_COILS","title":"Indoor filters & coil wash"},{"task_code":"AC_REFRIG_LEAK","title":"Refrigerant leak check"}]'::jsonb,
        now() - interval '5 days', 'completed', 95000, 'TZS', 'approved',
        'INTERNAL ONLY: technician margin 38%', '{"cost":58000,"margin":37000}'::jsonb
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_digital_service_cards (
        id, tenant_id, card_number, asset_id, customer_id, booking_id,
        provider_name, service_date, meter_reading, meter_unit,
        components_serviced, parts_fitted, findings, deferred_work, next_due_summary, signed_off_name, signed_off_at
      ) VALUES (
        ${DEMO_IDS.cardAc}::uuid, ${DEMO_TENANT_A}::uuid, 'DSC-DEMO-AC-001', ${DEMO_IDS.assetAc}::uuid,
        ${DEMO_IDS.customerA}::uuid, ${DEMO_IDS.bookingAc}::uuid,
        'Juma HVAC Independent Fundi (Demo)', now() - interval '5 days', 620, 'engine_hours',
        '[{"component":"Indoor Filter & Evaporator Coil","action":"Chemical wash & condensate flush"}]'::jsonb,
        '[{"part":"Drain pan anti-algae tablet","qty":2}]'::jsonb,
        'Airflow restored to 12.5°C supply temp. Refrigerant pressure check deferred per customer schedule.',
        '[{"task_code":"AC_REFRIG_LEAK","title":"Refrigerant pressure & leak test","reason":"Customer deferred to next visit"}]'::jsonb,
        '[{"title":"Indoor filters & coil wash","next_due_date":"2027-03-02"}]'::jsonb,
        'Juma HVAC (Demo)', now() - interval '5 days'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_service_reminders (
        id, tenant_id, dedupe_key, asset_id, customer_id, reminder_kind,
        trigger_reason, trigger_reading, trigger_unit, trigger_date,
        sent_by_name, channel, delivery_state, last_error, retry_count, payload
      ) VALUES
        (
          ${DEMO_IDS.reminderAc}::uuid, ${DEMO_TENANT_A}::uuid, 'demo:ac-card-followup-001',
          ${DEMO_IDS.assetAc}::uuid, ${DEMO_IDS.customerA}::uuid, 'upcoming',
          'Deferred refrigerant leak test & next 90-day AC filter wash coming due',
          620, 'engine_hours', now() + interval '10 days',
          'Juma HVAC (Demo)', 'in_app', 'captured_local', NULL, 0,
          '{"asset_name":"Daikin 24k BTU Inverter Split AC (Demo)"}'::jsonb
        ),
        (
          ${DEMO_IDS.reminderFailed}::uuid, ${DEMO_TENANT_A}::uuid, 'demo:gen-overdue-sms-failed',
          ${DEMO_IDS.assetGenerator}::uuid, ${DEMO_IDS.customerA}::uuid, 'overdue',
          'Generator 1,200h bearing & AVR service overdue (1,270h)',
          1270, 'engine_hours', now() - interval '1 day',
          'Musa Bakari (Lead Tech)', 'sms', 'failed', 'Sandbox SMS gateway timeout after 3 attempts', 2,
          '{"asset_name":"Perkins 60kVA Standby Generator (Demo)"}'::jsonb
        ),
        (
          ${DEMO_IDS.reminderSupp}::uuid, ${DEMO_TENANT_A}::uuid, 'demo:comp-stale-suppressed',
          ${DEMO_IDS.assetCompressor}::uuid, ${DEMO_IDS.customerA}::uuid, 'upcoming',
          'Quarterly compressor meter reading stale (suppressed duplicate window)',
          1840, 'engine_hours', now() + interval '3 days',
          'System Scheduler', 'sms', 'suppressed', 'Suppressed within dedupe cooldown window', 0,
          '{"asset_name":"Atlas Copco GA15 Compressor (Stale Meter Demo)"}'::jsonb
        )
      ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_local_comms_capture (
        id, tenant_id, reminder_id, channel, recipient, subject, body, action_links
      ) VALUES (
        '11111111-1111-4111-8111-800000000001', ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.reminderAc}::uuid,
        'in_app', 'amina.demo@example.test',
        'Service UPCOMING: Daikin 24k BTU Inverter Split AC (Demo)',
        'Hello Amina Juma Fleet (Demo), your deferred refrigerant leak test & 90-day AC service is upcoming. Open your Digital Service Card to book.',
        '{"book":"/dashboard/customer-portal?action=book"}'::jsonb
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 7. Store orders & FinOps invoices: partially paid + reversed orders
    await sql`
      INSERT INTO sales_invoices (
        id, tenant_id, invoice_number, customer_id, client_name, bill_date, due_date,
        currency, status, received, created_by, notes
      ) VALUES
        (${DEMO_IDS.invPartial}::uuid, ${DEMO_TENANT_A}::uuid, 'INV-DEMO-PARTIAL-001', ${DEMO_IDS.customerA}::uuid, 'Amina Juma Fleet (Demo)', '2026-12-01', '2026-12-31', 'TZS', 'PARTIAL', 75000, ${DEMO_USERS.owner}::uuid, 'Seeded partial payment order'),
        (${DEMO_IDS.invReversed}::uuid, ${DEMO_TENANT_A}::uuid, 'INV-DEMO-REV-001', ${DEMO_IDS.buyerB2b}::uuid, 'Kilimanjaro Transport Spares Buyer (Demo)', '2026-12-02', '2026-12-31', 'TZS', 'SENT', 0, ${DEMO_USERS.owner}::uuid, 'Seeded reversed store payment')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO sales_invoice_lines (id, invoice_id, name, unit, rate, qty, tax_pct, currency, sort_order)
      VALUES
        ('11111111-1111-4111-8111-a10000000001'::uuid, ${DEMO_IDS.invPartial}::uuid, 'Yamaha 40HP Maintenance Spares Kit', 'kit', 200000, 1, 0, 'TZS', 1),
        ('11111111-1111-4111-8111-a10000000002'::uuid, ${DEMO_IDS.invReversed}::uuid, 'Heavy-Duty 428H Drive Chain & Oil Filter Kit', 'pcs', 38000, 1, 0, 'TZS', 1)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_store_orders (
        id, tenant_id, order_number, invoice_id, customer_id, customer_name, customer_email,
        status, payment_method, source, payment_verification_status, payment_destination_id,
        submitted_payment_ref, payment_verified_by, payment_verified_at,
        payment_reversed_by, payment_reversed_at, payment_reversal_reason, created_by
      ) VALUES
        (${DEMO_IDS.ordPartial}::uuid, ${DEMO_TENANT_A}::uuid, 'ORD-DEMO-PARTIAL-001', ${DEMO_IDS.invPartial}::uuid, ${DEMO_IDS.customerA}::uuid, 'Amina Juma Fleet (Demo)', 'amina.demo@example.test', 'confirmed', 'mpesa', 'pos', 'verified', ${DEMO_IDS.destMpesa}::uuid, 'MPESA-DEMO-PARTIAL-75K', ${DEMO_USERS.financeManager}::uuid, now() - interval '2 days', NULL, NULL, NULL, ${DEMO_USERS.seller}::uuid),
        (${DEMO_IDS.ordReversed}::uuid, ${DEMO_TENANT_A}::uuid, 'ORD-DEMO-REV-001', ${DEMO_IDS.invReversed}::uuid, ${DEMO_IDS.buyerB2b}::uuid, 'Kilimanjaro Transport Spares Buyer (Demo)', 'buyer.demo@example.test', 'pending', 'bank', 'storefront', 'reversed', ${DEMO_IDS.destBank}::uuid, 'NMB-DEMO-REV-38K', ${DEMO_USERS.financeManager}::uuid, now() - interval '3 days', ${DEMO_USERS.financeManager}::uuid, now() - interval '1 day', 'Demo bank slip bounced on statement reconciliation', ${DEMO_USERS.seller}::uuid)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_store_order_items (id, tenant_id, order_id, name, quantity, unit_price)
      VALUES
        ('11111111-1111-4111-8111-b10000000001'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.ordPartial}::uuid, 'Yamaha 40HP Maintenance Spares Kit', 1, 200000),
        ('11111111-1111-4111-8111-b10000000002'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.ordReversed}::uuid, 'Heavy-Duty 428H Drive Chain & Oil Filter Kit', 1, 38000)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO invoice_payments (
        id, tenant_id, invoice_id, amount, method, payment_date, note, created_by,
        reverses_payment_id, reversed_at, reversed_by, reversal_reason
      ) VALUES
        ('11111111-1111-4111-8111-c20000000001'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.invPartial}::uuid, 75000, 'mpesa', '2026-12-01', 'Partial settlement verified', ${DEMO_USERS.financeManager}::uuid, NULL, NULL, NULL, NULL),
        ('11111111-1111-4111-8111-c20000000002'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.invReversed}::uuid, 38000, 'bank', '2026-12-02', 'Initial NMB bank receipt (later reversed)', ${DEMO_USERS.cashier}::uuid, NULL, now() - interval '1 day', ${DEMO_USERS.financeManager}::uuid, 'Demo bank slip bounced on statement reconciliation'),
        ('11111111-1111-4111-8111-c20000000003'::uuid, ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.invReversed}::uuid, -38000, 'bank', '2026-12-03', 'Reversal of INV-DEMO-REV-001 receipt', ${DEMO_USERS.financeManager}::uuid, '11111111-1111-4111-8111-c20000000002'::uuid, NULL, NULL, 'Demo bank slip bounced on statement reconciliation')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });
}

async function seedTenantB() {
  await withTenant(DEMO_TENANT_B, async (trx) => {
    await seedTenantPlatformBasics(DEMO_TENANT_B, trx);

    await sql`
      INSERT INTO locations (id, tenant_id, name, code, type, city, country)
      VALUES (${DEMO_IDS.locPwaniHq}::uuid, ${DEMO_TENANT_B}::uuid, 'Pwani Coast Branch', 'PWN-HQ', 'warehouse', 'Mtwara', 'TZ')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_workspace_industries (
        tenant_id, industry_key, display_name, is_custom, is_default, is_enabled, business_modes
      ) VALUES (
        ${DEMO_TENANT_B}::uuid, 'cars', 'Cars & Light Vehicles', false, true, true, '["service_company"]'::jsonb
      ) ON CONFLICT (tenant_id, industry_key) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO customers (id, tenant_id, name, email, phone, organization_id)
      VALUES (${DEMO_IDS.customerB}::uuid, ${DEMO_TENANT_B}::uuid, 'Amina Juma Fleet (Isolation Twin)', 'amina.twin@example.test', '+255700999888', ${DEMO_ORG_ID}::uuid)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await seedDemoUser(trx, { id: DEMO_USERS.tenantBOwner, tenantId: DEMO_TENANT_B, email: 'owner@pwani-demo.test', role: 'OWNER', name: 'Salma Rashid (Tenant B Owner)', phone: '+255700200001' });

    await sql`
      INSERT INTO gulax_profiles (
        id, tenant_id, user_id, profile_type, display_name, email, status, accepted_at, revoked_at, qualifications
      ) VALUES
        ('22222222-2222-4222-8222-f00000000001'::uuid, ${DEMO_TENANT_B}::uuid, ${DEMO_USERS.tenantBOwner}::uuid, 'owner', 'Salma Rashid (Tenant B Owner)', 'owner@pwani-demo.test', 'active', now(), NULL, '["workshop_management"]'::jsonb),
        ('22222222-2222-4222-8222-f00000000002'::uuid, ${DEMO_TENANT_B}::uuid, ${DEMO_USERS.owner}::uuid, 'staff', 'Juma Mwinyi (Multi-Org Guest Admin)', 'owner@kariakoo-demo.test', 'active', now(), NULL, '["cars"]'::jsonb),
        ('22222222-2222-4222-8222-f00000000003'::uuid, ${DEMO_TENANT_B}::uuid, ${DEMO_USERS.independentFundi}::uuid, 'independent_fundi', 'Juma HVAC (Revoked Affiliate)', 'fundi@kariakoo-demo.test', 'revoked', now() - interval '30 days', now() - interval '2 days', '["ac"]'::jsonb)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_assets (
        id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id,
        registration_or_hull, meter_type, acquired_meter, current_meter, status
      ) VALUES (
        ${DEMO_IDS.assetTwinB}::uuid, ${DEMO_TENANT_B}::uuid, 'AST-CAR-001', 'car', 'cars',
        'Toyota Hilux Double Cab (Tenant B Twin)', ${DEMO_IDS.customerB}::uuid, 'T 482 DQR', 'km', 10000, 46200, 'active'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });
}

async function seedInsurerAndLender() {
  await withTenant(DEMO_TENANT_INSURER, async (trx) => {
    await seedTenantPlatformBasics(DEMO_TENANT_INSURER, trx);
    await seedDemoUser(trx, { id: DEMO_USERS.insurer, tenantId: DEMO_TENANT_INSURER, email: 'underwriter@jubilee-demo.test', role: 'INSURER', name: 'Grace Mushi (Cover Underwriter)', phone: '+255700300001' });

    await sql`
      INSERT INTO gulax_ins_providers (
        id, provider_tenant_id, display_name, kind, licence_ref, jurisdictions,
        contact_email, decision_mode, status, verification_status, verified_at, created_by
      ) VALUES (
        ${DEMO_IDS.insProvider}::uuid, ${DEMO_TENANT_INSURER}::uuid,
        'Kazi Jubilee Cover Underwriters (Demo)', 'insurer', 'TIRA-DEMO-2026-01', ARRAY['TZ']::text[],
        'underwriter@jubilee-demo.test', 'manual', 'published', 'verified', now(), ${DEMO_USERS.insurer}::uuid
      ) ON CONFLICT (provider_tenant_id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_ins_products (
        id, provider_tenant_id, product_key, version, name, line, cover_type, currency,
        asset_classes, min_sum_insured, max_sum_insured, base_rate_pct, min_premium,
        policy_fee, levy_pct, excess_pct, excess_min, terms_text, status, published_at, created_by
      ) VALUES
        (
          ${DEMO_IDS.insProductMotor}::uuid, ${DEMO_TENANT_INSURER}::uuid, 'motor-comp-demo', 1,
          'Commercial Truck & Bajaj Comprehensive (Demo)', 'motor', 'comprehensive', 'TZS',
          ARRAY['truck','bajaj']::text[], 5000000, 500000000, 4.5, 450000,
          25000, 1.5, 5, 250000, 'Standard demo motor cover terms excluding flood negligence.', 'published', now(), ${DEMO_USERS.insurer}::uuid
        ),
        (
          ${DEMO_IDS.insProductLiab}::uuid, ${DEMO_TENANT_INSURER}::uuid, 'garage-liability-demo', 1,
          'Garage Premises & Bailee Custody Cover (Demo)', 'customer_custody', 'comprehensive', 'TZS',
          ARRAY['workshop','other']::text[], 10000000, 1000000000, 2.2, 650000,
          30000, 1.5, 5, 500000, 'Covers customer assets while on workshop premises or bay hoists.', 'published', now(), ${DEMO_USERS.insurer}::uuid
        )
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });

  await withTenant(DEMO_TENANT_LENDER, async (trx) => {
    await seedTenantPlatformBasics(DEMO_TENANT_LENDER, trx);
    await seedDemoUser(trx, { id: DEMO_USERS.lender, tenantId: DEMO_TENANT_LENDER, email: 'credit@crdb-demo.test', role: 'LENDER', name: 'David Lwoga (Credit Officer)', phone: '+255700400001' });

    await sql`
      INSERT INTO gulax_finance_providers (
        id, provider_tenant_id, display_name, kind, licence_ref, jurisdictions,
        contact_email, status, verification_status, verified_at, created_by
      ) VALUES (
        ${DEMO_IDS.finProvider}::uuid, ${DEMO_TENANT_LENDER}::uuid,
        'Mwalimu Capital Partners (Demo)', 'bank', 'BOT-DEMO-2026-09', ARRAY['TZ']::text[],
        'credit@crdb-demo.test', 'published', 'verified', now(), ${DEMO_USERS.lender}::uuid
      ) ON CONFLICT (provider_tenant_id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_finance_products (
        id, provider_tenant_id, product_key, version, name, currency,
        min_amount, max_amount, min_term_months, max_term_months, rate_pct, rate_method,
        arrangement_fee_pct, arrangement_fee_fixed, frequency, min_deposit_pct, max_balloon_pct,
        asset_classes, insurance_required, status, published_at, created_by
      ) VALUES (
        ${DEMO_IDS.finProductEquip}::uuid, ${DEMO_TENANT_LENDER}::uuid, 'equip-cap-demo', 1,
        'Workshop & Fleet Asset Finance (Demo)', 'TZS',
        1000000, 300000000, 3, 48, 16.5, 'reducing_balance',
        1.5, 50000, 'monthly', 15, 0,
        ARRAY['generator','plant','marine']::text[], true, 'published', now(), ${DEMO_USERS.lender}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });

  // Disputed Insurance Claim + Expired Finance Offer in Tenant A referencing Tenant Insurer & Lender
  await withTenant(DEMO_TENANT_A, async (trx) => {
    await sql`
      INSERT INTO gulax_ins_requests (
        id, origin_tenant_id, request_number, source, customer_id, holder_name,
        asset_id, asset_class, asset_description, use_type, sum_insured, currency,
        cover_type, cover_start, status, created_by
      ) VALUES (
        ${DEMO_IDS.insReqDemo}::uuid, ${DEMO_TENANT_A}::uuid, 'INS-DEMO-001', 'asset',
        ${DEMO_IDS.customerA}::uuid, 'Amina Juma Fleet (Demo)',
        ${DEMO_IDS.assetCar}::uuid, 'car', 'Toyota Hilux Double Cab (T 482 DQR)', 'commercial',
        45000000, 'TZS', 'comprehensive', '2026-01-01', 'bound', ${DEMO_USERS.owner}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_ins_shares (
        id, request_id, origin_tenant_id, provider_tenant_id, product_id, document_kinds, status
      ) VALUES (
        ${DEMO_IDS.insShareDemo}::uuid, ${DEMO_IDS.insReqDemo}::uuid, ${DEMO_TENANT_A}::uuid,
        ${DEMO_TENANT_INSURER}::uuid, ${DEMO_IDS.insProductMotor}::uuid, ARRAY['logbook']::text[], 'quoted'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_ins_quotes (
        id, share_id, request_id, origin_tenant_id, provider_tenant_id, product_id, version,
        currency, sum_insured, cover_type, cover_start, cover_end, base_premium, levy, policy_fee,
        total_payable, excess_pct, excess_min, terms_text, commission_pct, valid_until, status, created_by
      ) VALUES (
        ${DEMO_IDS.insQuoteDemo}::uuid, ${DEMO_IDS.insShareDemo}::uuid, ${DEMO_IDS.insReqDemo}::uuid,
        ${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_INSURER}::uuid, ${DEMO_IDS.insProductMotor}::uuid, 1,
        'TZS', 45000000, 'comprehensive', '2026-01-01', '2026-12-31', 2025000, 30375, 25000,
        2080375, 5, 250000, 'Standard demo commercial motor terms', 12.5, '2026-12-31T00:00:00Z'::timestamptz,
        'accepted', ${DEMO_USERS.insurer}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_ins_bindings (
        id, binding_number, request_id, quote_id, origin_tenant_id, provider_tenant_id,
        stage, collector, payment_terms, premium_due, premium_collected, collection_status,
        commission_pct, policy_number, certificate_ref, issued_at, cover_start, cover_end
      ) VALUES (
        ${DEMO_IDS.insBindDemo}::uuid, 'BND-DEMO-001', ${DEMO_IDS.insReqDemo}::uuid, ${DEMO_IDS.insQuoteDemo}::uuid,
        ${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_INSURER}::uuid, 'issued', 'distributor', 'upfront',
        2080375, 2080375, 'collected', 12.5, 'POL-JBL-DEMO-001', 'TIRA-CERT-DEMO-001', now() - interval '60 days',
        '2026-01-01', '2026-12-31'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_ins_claims (
        id, claim_ref, binding_id, origin_tenant_id, provider_tenant_id, workshop_tenant_id,
        incident_date, incident_type, description, claimed_amount, assessed_amount,
        status, dispute_note, created_by
      ) VALUES (
        ${DEMO_IDS.insClaimDisputed}::uuid, 'CLM-DEMO-DISP-001', ${DEMO_IDS.insBindDemo}::uuid,
        ${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_INSURER}::uuid, ${DEMO_TENANT_A}::uuid,
        '2026-11-18', 'collision', 'Front bumper and headlamp impact in Kariakoo yard',
        3200000, 2100000, 'disputed', 'Customer disputes 34% pre-existing bumper depreciation deduction',
        ${DEMO_USERS.customer}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_finance_applications (
        id, origin_tenant_id, application_number, customer_id, applicant_name, applicant_phone,
        asset_id, vehicle_description, asset_class, seller_tenant_id, facility_kind,
        currency, cash_price, deposit, requested_amount, requested_term_months, status, created_by
      ) VALUES (
        ${DEMO_IDS.finAppDemo}::uuid, ${DEMO_TENANT_A}::uuid, 'FIN-DEMO-EXP-001',
        ${DEMO_IDS.customerA}::uuid, 'Amina Juma Fleet (Demo)', '+255700111222',
        ${DEMO_IDS.assetGenerator}::uuid, 'Perkins 60kVA Standby Generator (Expansion Unit)', 'generator',
        ${DEMO_TENANT_A}::uuid, 'equipment', 'TZS', 25000000, 5000000, 20000000, 12,
        'expired', ${DEMO_USERS.owner}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_finance_shares (
        id, application_id, origin_tenant_id, provider_tenant_id, product_id, status
      ) VALUES (
        ${DEMO_IDS.finShareDemo}::uuid, ${DEMO_IDS.finAppDemo}::uuid, ${DEMO_TENANT_A}::uuid,
        ${DEMO_TENANT_LENDER}::uuid, ${DEMO_IDS.finProductEquip}::uuid, 'expired'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gulax_finance_offers (
        id, share_id, application_id, origin_tenant_id, provider_tenant_id, version, kind,
        currency, cash_price, deposit, amount_financed, term_months, rate_pct, rate_method,
        fees, frequency, instalment, instalment_count, total_interest, total_repayment,
        valid_until, status, created_by
      ) VALUES (
        ${DEMO_IDS.finOfferExpired}::uuid, ${DEMO_IDS.finShareDemo}::uuid, ${DEMO_IDS.finAppDemo}::uuid,
        ${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_LENDER}::uuid, 1, 'approved',
        'TZS', 25000000, 5000000, 20000000, 12, 16.5, 'reducing_balance',
        350000, 'monthly', 1848000, 12, 2176000, 22176000,
        now() - interval '7 days', 'expired', ${DEMO_USERS.lender}::uuid
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });
}

async function main() {
  const isReset = process.argv.includes('--reset');
  if (isReset) {
    console.log('[seed-multi-industry-demo] Resetting ONLY demo tenants A, B, Insurer & Lender...');
    for (const tid of [DEMO_TENANT_A, DEMO_TENANT_B, DEMO_TENANT_INSURER, DEMO_TENANT_LENDER]) {
      await withTenant(tid, async (trx) => {
        await sql`DELETE FROM gulax_store_order_items WHERE tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_store_orders WHERE tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM invoice_payments WHERE tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM sales_invoices WHERE tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_ins_claims WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_ins_bindings WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_ins_quotes WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_ins_shares WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_ins_requests WHERE origin_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_finance_offers WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_finance_shares WHERE origin_tenant_id = ${tid}::uuid OR provider_tenant_id = ${tid}::uuid`.execute(trx);
        await sql`DELETE FROM gulax_finance_applications WHERE origin_tenant_id = ${tid}::uuid`.execute(trx);
      });
    }
    await sql`DELETE FROM tenants WHERE id IN (${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_B}::uuid, ${DEMO_TENANT_INSURER}::uuid, ${DEMO_TENANT_LENDER}::uuid)`.execute(db);
    await sql`DELETE FROM organizations WHERE id = ${DEMO_ORG_ID}::uuid`.execute(db);
  }

  // Ensure cross-tenant demo Organization & Portal Login exist
  await sql`
    INSERT INTO organizations (id, name, email, tax_id)
    VALUES (${DEMO_ORG_ID}::uuid, 'Amina Group Fleet Holdings (Demo)', 'org-fleet@example.test', 'TIN-DEMO-9001')
    ON CONFLICT (id) DO NOTHING
  `.execute(db);

  const orgHash = deterministicPasswordHash(DEMO_PASSWORD, DEMO_USERS.orgPortalUser);
  await sql`
    INSERT INTO organization_users (id, organization_id, email, password_hash, name, active)
    VALUES (${DEMO_USERS.orgPortalUser}::uuid, ${DEMO_ORG_ID}::uuid, 'org-fleet@example.test', ${orgHash}, 'Amina Group Org Portal', true)
    ON CONFLICT (id) DO NOTHING
  `.execute(db);

  // Ensure demo tenants exist
  await sql`
    INSERT INTO tenants (id, name, slug, country, organization_id)
    VALUES
      (${DEMO_TENANT_A}::uuid, 'Kariakoo Multi-Trade Spares & Marine (Demo)', 'kariakoo-multi-demo', 'TZ', ${DEMO_ORG_ID}::uuid),
      (${DEMO_TENANT_B}::uuid, 'Pwani Isolation Twin (Demo)', 'pwani-isolation-demo', 'TZ', ${DEMO_ORG_ID}::uuid),
      (${DEMO_TENANT_INSURER}::uuid, 'Kazi Jubilee Cover Underwriters (Demo)', 'jubilee-cover-demo', 'TZ', NULL),
      (${DEMO_TENANT_LENDER}::uuid, 'Mwalimu Capital Partners (Demo)', 'crdb-capital-demo', 'TZ', NULL)
    ON CONFLICT (id) DO NOTHING
  `.execute(db);

  await seedTenantA();
  await seedTenantB();
  await seedInsurerAndLender();
  console.log('[seed-multi-industry-demo] Seeded 4 demo tenants, branches, roles, partial/reversed orders, overdue rules & Cover/Capital fixtures idempotently.');
}

main()
  .catch((err) => {
    console.error('[seed-multi-industry-demo] failed:', err);
    process.exit(1);
  })
  .finally(() => pool.end());
