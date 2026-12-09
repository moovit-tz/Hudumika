import 'dotenv/config';
import { sql } from 'kysely';
import { db, pool, withTenant } from '../db/client.js';
import { BUILT_IN_INDUSTRIES } from '../lib/industry-templates.js';

/**
 * Deterministic, idempotent multi-industry Gereji demo seeder.
 *
 * - Safe to run repeatedly: preserves exact counts and balances.
 * - Strictly isolated to two clearly fictional demo tenants (`DEMO_TENANT_A` and `DEMO_TENANT_B`).
 * - `--reset` deletes ONLY the two demo tenants (never touches production or other tenants).
 */
export const DEMO_TENANT_A = '11111111-1111-4111-8111-111111111101';
export const DEMO_TENANT_B = '22222222-2222-4222-8222-222222222202';

export const DEMO_USERS = {
  owner:           '11111111-1111-4111-8111-000000000001',
  seller:          '11111111-1111-4111-8111-000000000002',
  technician:      '11111111-1111-4111-8111-000000000003',
  independentFundi:'11111111-1111-4111-8111-000000000004',
  customer:        '11111111-1111-4111-8111-000000000005',
  fleetRep:        '11111111-1111-4111-8111-000000000006',
  aviationQuality: '11111111-1111-4111-8111-000000000007',
  tenantBOwner:    '22222222-2222-4222-8222-000000000001',
};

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
  bookingAc:       '11111111-1111-4111-8111-400000000001',
  cardAc:          '11111111-1111-4111-8111-500000000001',
  reminderAc:      '11111111-1111-4111-8111-600000000001',
};

async function seedTenantA() {
  await withTenant(DEMO_TENANT_A, async (trx) => {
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
        INSERT INTO gereji_workspace_industries (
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
      INSERT INTO gereji_workspace_industries (
        tenant_id, industry_key, display_name, is_custom, is_default, is_enabled,
        business_modes, asset_identifier_label, meter_types, custom_attributes
      ) VALUES (
        ${DEMO_TENANT_A}::uuid, 'solar_inverters', 'Solar & Inverters (Custom)', true, false, true,
        '["service_company","parts_seller"]'::jsonb, 'Inverter Serial / Site ID',
        '["engine_hours","cycles"]'::jsonb,
        '[{"key":"kva_rating","label":"kVA Rating","type":"number"}]'::jsonb
      ) ON CONFLICT (tenant_id, industry_key) DO NOTHING
    `.execute(trx);

    // 2. Verified workspace payment destinations (demo sandbox numbers)
    await sql`
      INSERT INTO gereji_payment_destinations (
        id, tenant_id, method, provider_name, account_name, account_number, branch_or_instructions, is_verified, is_active
      ) VALUES
        ('11111111-1111-4111-8111-700000000001', ${DEMO_TENANT_A}::uuid, 'mpesa', 'Vodacom M-Pesa (Sandbox)', 'Kariakoo Multi-Trade Demo Ltd', 'LIPA-558899', 'Use order number as payment reference', true, true),
        ('11111111-1111-4111-8111-700000000002', ${DEMO_TENANT_A}::uuid, 'bank', 'NMB Tanzania (Sandbox)', 'Kariakoo Multi-Trade Demo Ltd', '201100998877', 'NMB Kariakoo Branch — quote order number', true, true)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 3. Multi-asset demo customer
    await sql`
      INSERT INTO customers (id, tenant_id, name, email, phone)
      VALUES (${DEMO_IDS.customerA}::uuid, ${DEMO_TENANT_A}::uuid, 'Amina Juma Fleet (Demo)', 'amina.demo@example.test', '+255700111222')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 4. Unified catalogue units covering available, reserved, maintenance_hold, quarantined, prohibited
    await sql`
      INSERT INTO gereji_transactable_units (
        id, tenant_id, sku, name, serial_number, industry_key, compatible_industries,
        transaction_mode, availability_state, quality_approved, certificate_ref, prohibited_flag,
        currency, sale_price, rental_daily_rate, deposit_amount, stock_quantity
      ) VALUES
        (${DEMO_IDS.unitMotoBajaj}::uuid, ${DEMO_TENANT_A}::uuid, 'MB-CHAIN-428H', 'Heavy-Duty 428H Drive Chain & Oil Filter Kit', NULL, 'motorcycles', '["motorcycles","bajaj"]'::jsonb, 'sale_only', 'available', true, NULL, false, 'TZS', 38000, 0, 0, 25),
        (${DEMO_IDS.unitMarineRent}::uuid, ${DEMO_TENANT_A}::uuid, 'MAR-YAM-40HP', 'Yamaha 40HP Outboard Engine (Serialized)', 'SN-MAR-40HP-001', 'marine', '["marine"]'::jsonb, 'sale_or_rental', 'available', true, NULL, false, 'TZS', 9800000, 180000, 500000, 1),
        (${DEMO_IDS.unitAvCert}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-MAG-4371', 'Slick 4371 Magneto Assembly (FAA 8130-3)', 'SN-AV-MAG-901', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'available', true, 'FAA-8130-3-DEMO-901', false, 'USD', 1450, 0, 0, 1),
        (${DEMO_IDS.unitAvQuarantine}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-ALT-28V', '28V Aircraft Alternator (Awaiting Quality Release)', 'SN-AV-ALT-402', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'quarantined', false, NULL, false, 'USD', 920, 0, 0, 1),
        (${DEMO_IDS.unitAvProhibited}::uuid, ${DEMO_TENANT_A}::uuid, 'AV-SUSP-009', 'Unapproved Suspected Counterfeit Actuator', 'SN-AV-PROH-009', 'aviation', '["aviation"]'::jsonb, 'sale_only', 'quarantined', false, NULL, true, 'USD', 0, 0, 0, 1),
        (${DEMO_IDS.unitMaintHold}::uuid, ${DEMO_TENANT_A}::uuid, 'CMP-IR-15KW', 'Ingersoll 15kW Rotary Compressor (Maintenance Hold)', 'SN-CMP-15KW-07', 'compressors', '["compressors"]'::jsonb, 'rental_only', 'maintenance_hold', true, NULL, false, 'TZS', 0, 140000, 350000, 1)
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    // 5. Demo Assets across Car, Generator (due by hours), AC, Compressor (stale meter), Marine
    await sql`
      INSERT INTO gereji_assets (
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

    // 6. Demo AC Booking + Digital Service Card + Actionable Reminder + Local Comms Capture
    await sql`
      INSERT INTO gereji_service_bookings (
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
      INSERT INTO gereji_digital_service_cards (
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
      INSERT INTO gereji_service_reminders (
        id, tenant_id, dedupe_key, asset_id, customer_id, reminder_kind,
        trigger_reason, trigger_reading, trigger_unit, trigger_date,
        sent_by_name, channel, delivery_state, payload
      ) VALUES (
        ${DEMO_IDS.reminderAc}::uuid, ${DEMO_TENANT_A}::uuid, 'demo:ac-card-followup-001',
        ${DEMO_IDS.assetAc}::uuid, ${DEMO_IDS.customerA}::uuid, 'upcoming',
        'Deferred refrigerant leak test & next 90-day AC filter wash coming due',
        620, 'engine_hours', now() + interval '10 days',
        'Juma HVAC (Demo)', 'in_app', 'captured_local',
        '{"asset_name":"Daikin 24k BTU Inverter Split AC (Demo)"}'::jsonb
      ) ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gereji_local_comms_capture (
        id, tenant_id, reminder_id, channel, recipient, subject, body, action_links
      ) VALUES (
        '11111111-1111-4111-8111-800000000001', ${DEMO_TENANT_A}::uuid, ${DEMO_IDS.reminderAc}::uuid,
        'in_app', 'amina.demo@example.test',
        'Service UPCOMING: Daikin 24k BTU Inverter Split AC (Demo)',
        'Hello Amina Juma Fleet (Demo), your deferred refrigerant leak test & 90-day AC service is upcoming. Open your Digital Service Card to book.',
        '{"book":"/dashboard/customer-portal?action=book"}'::jsonb
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });
}

async function seedTenantB() {
  await withTenant(DEMO_TENANT_B, async (trx) => {
    await sql`
      INSERT INTO gereji_workspace_industries (
        tenant_id, industry_key, display_name, is_custom, is_default, is_enabled, business_modes
      ) VALUES (
        ${DEMO_TENANT_B}::uuid, 'cars', 'Cars & Light Vehicles', false, true, true, '["service_company"]'::jsonb
      ) ON CONFLICT (tenant_id, industry_key) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO customers (id, tenant_id, name, email, phone)
      VALUES (${DEMO_IDS.customerB}::uuid, ${DEMO_TENANT_B}::uuid, 'Amina Juma Fleet (Isolation Twin)', 'amina.twin@example.test', '+255700999888')
      ON CONFLICT (id) DO NOTHING
    `.execute(trx);

    await sql`
      INSERT INTO gereji_assets (
        id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id,
        registration_or_hull, meter_type, acquired_meter, current_meter, status
      ) VALUES (
        ${DEMO_IDS.assetTwinB}::uuid, ${DEMO_TENANT_B}::uuid, 'AST-CAR-001', 'car', 'cars',
        'Toyota Hilux Double Cab (Tenant B Twin)', ${DEMO_IDS.customerB}::uuid, 'T 482 DQR', 'km', 10000, 46200, 'active'
      ) ON CONFLICT (id) DO NOTHING
    `.execute(trx);
  });
}

async function main() {
  const isReset = process.argv.includes('--reset');
  if (isReset) {
    console.log('[seed-multi-industry-demo] Resetting ONLY demo tenants A & B...');
    await sql`DELETE FROM tenants WHERE id IN (${DEMO_TENANT_A}::uuid, ${DEMO_TENANT_B}::uuid)`.execute(db);
  }

  // Ensure demo tenants exist
  await sql`
    INSERT INTO tenants (id, name, slug, country)
    VALUES
      (${DEMO_TENANT_A}::uuid, 'Kariakoo Multi-Trade Spares & Marine (Demo)', 'kariakoo-multi-demo', 'TZ'),
      (${DEMO_TENANT_B}::uuid, 'Pwani Isolation Twin (Demo)', 'pwani-isolation-demo', 'TZ')
    ON CONFLICT (id) DO NOTHING
  `.execute(db);

  await seedTenantA();
  await seedTenantB();
  console.log('[seed-multi-industry-demo] Seeded demo tenants A & B idempotently.');
}

main()
  .catch((err) => {
    console.error('[seed-multi-industry-demo] failed:', err);
    process.exit(1);
  })
  .finally(() => pool.end());
