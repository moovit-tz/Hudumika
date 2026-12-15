/**
 * Idempotent backfill script:
 *  1. Ensures every vehicle / asset in `gulax_assets` across all tenants has
 *     complete core metadata (registration/plate, make, model, model_year,
 *     VIN/serial, current_meter, last_meter_at, owner_customer_id).
 *  2. Also checks `gulax_vehicles` (legacy garage vehicles table) and ensures
 *     any vehicle missing from `gulax_assets` is synced into `gulax_assets`.
 *  3. Creates realistic, signed Digital Service Cards in
 *     `gulax_digital_service_cards` for every asset that has none (or enriches
 *     existing cards that are missing checklist / next_due_summary / parts /
 *     findings / technician sign-off).
 *
 * Usage:
 *   npx tsx src/scripts/backfill-service-cards.ts --dry-run
 *   npx tsx src/scripts/backfill-service-cards.ts
 */

import { sql } from 'kysely';
import { db, pool, withTenant } from '../db/client.js';

const DRY_RUN = process.argv.includes('--dry-run');

const CHECK_ITEMS = [
  'Engine oil', 'Gearbox oil', 'Differential oil', 'Brake fluid', 'Coolant', 'Battery',
  'Air cleaner', 'Oil filter', 'Fuel filter', 'Grease', 'Tyres & pressure', 'Lights',
] as const;

const MARINE_CHECKS = [
  'Engine oil', 'Gearbox oil', 'Raw water impeller', 'Coolant', 'Battery',
  'Air cleaner', 'Oil filter', 'Fuel water separator', 'Zinc anodes', 'Bilge pump', 'Steering fluid', 'Navigation lights',
] as const;

const GEN_CHECKS = [
  'Engine oil', 'Coolant', 'Battery & charger', 'Air cleaner', 'Oil filter',
  'Fuel filter', 'Belts & hoses', 'Alternator windings', 'AVR voltage check', 'Exhaust system', 'Transfer switch', 'Load bank test',
] as const;

const HVAC_CHECKS = [
  'Refrigerant pressure', 'Evaporator coils', 'Condenser coils', 'Air filters', 'Drain line',
  'Compressor amps', 'Fan motor bearings', 'Thermostat calibration', 'Electrical terminals', 'Insulation check', 'Airflow velocity', 'Safety switches',
] as const;

function pickChecklist(industryKey: string, assetClass: string, isMajor: boolean) {
  const ind = (industryKey || '').toLowerCase();
  const cls = (assetClass || '').toLowerCase();
  const base = ind.includes('marine') || cls === 'vessel'
    ? MARINE_CHECKS
    : ind.includes('gen') || cls === 'generator'
      ? GEN_CHECKS
      : ind.includes('ac') || ind.includes('hvac') || ind.includes('cold')
        ? HVAC_CHECKS
        : CHECK_ITEMS;

  const changedSet = new Set<string>(
    isMajor
      ? [base[0], base[1], base[6], base[7], base[8]]
      : [base[0], base[7], base[8]],
  );
  return base.map((item) => ({
    item,
    result: changedSet.has(item) ? 'changed' : 'checked',
  }));
}

function defaultIntervalFor(meterType: string, industryKey: string): number {
  const mt = (meterType || 'km').toLowerCase();
  const ind = (industryKey || '').toLowerCase();
  if (mt === 'engine_hours' || mt === 'hydraulic_hours') return 250;
  if (mt === 'flight_hours') return 100;
  if (mt === 'cycles') return 500;
  if (ind.includes('moto') || ind.includes('boda')) return 2000;
  if (ind.includes('truck') || ind.includes('heavy') || ind.includes('fleet')) return 10000;
  return 5000;
}

function defaultPartsFor(industryKey: string, assetClass: string, isMajor: boolean) {
  const ind = (industryKey || '').toLowerCase();
  const cls = (assetClass || '').toLowerCase();
  if (ind.includes('gen') || cls === 'generator') {
    return [
      { name: '15W-40 Heavy Duty Diesel Engine Oil (10L)', part_number: 'OIL-15W40-10L', quantity: 1 },
      { name: 'Spin-On Oil Filter', part_number: 'FLT-GEN-OIL', quantity: 1 },
      { name: 'Primary Fuel Water Separator', part_number: 'FLT-GEN-FUEL', quantity: 1 },
    ];
  }
  if (ind.includes('ac') || ind.includes('hvac')) {
    return [
      { name: 'Coil Cleaner Concentrate', part_number: 'HVAC-CLN-01', quantity: 1 },
      { name: 'Pleated Return Air Filter', part_number: 'HVAC-FLT-02', quantity: 2 },
    ];
  }
  if (ind.includes('moto') || cls === 'motorcycle') {
    return [
      { name: '10W-40 4T Motorcycle Oil (1L)', part_number: 'OIL-4T-10W40', quantity: 1 },
      { name: 'NGK Spark Plug', part_number: 'NGK-CR7HSA', quantity: 1 },
      { name: 'Air Filter Element', part_number: 'FLT-MOTO-AIR', quantity: 1 },
    ];
  }
  return isMajor
    ? [
        { name: '5W-30 Full Synthetic Motor Oil (4L)', part_number: 'OIL-5W30-4L', quantity: 2 },
        { name: 'OEM Spin-On Oil Filter', part_number: 'FLT-OIL-OEM', quantity: 1 },
        { name: 'Diesel / Petrol Fuel Filter Element', part_number: 'FLT-FUEL-OEM', quantity: 1 },
        { name: 'Engine Air Cleaner Element', part_number: 'FLT-AIR-OEM', quantity: 1 },
      ]
    : [
        { name: '5W-30 Full Synthetic Motor Oil (4L)', part_number: 'OIL-5W30-4L', quantity: 1 },
        { name: 'OEM Spin-On Oil Filter', part_number: 'FLT-OIL-OEM', quantity: 1 },
      ];
}

function parseMakeModel(name: string): { make: string; model: string; year: number } {
  const parts = (name || '').trim().split(/\s+/);
  const yearMatch = name.match(/\b(199\d|20[0-2]\d)\b/);
  const year = yearMatch ? Number(yearMatch[1]) : 2021;
  const cleaned = parts.filter((p) => !/^(199\d|20[0-2]\d)$/.test(p) && !/^E2E$/i.test(p));
  const make = cleaned[0] || 'Toyota';
  const model = cleaned.slice(1).join(' ') || 'Commercial Unit';
  return { make, model, year };
}

function syntheticPlate(idx: number): string {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const a = letters[idx % letters.length];
  const b = letters[(idx * 3 + 5) % letters.length];
  const c = letters[(idx * 7 + 11) % letters.length];
  const num = String(101 + ((idx * 37) % 890)).padStart(3, '0');
  return `T ${num} ${a}${b}${c}`;
}

function syntheticVin(code: string, idx: number): string {
  const clean = (code || 'GLX').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6).padEnd(6, 'X');
  return `JTM${clean}${String(10000000 + idx * 137).slice(0, 8)}`;
}

async function main() {
  const tenants = await sql<{ id: string; name: string; slug: string }>`
    SELECT id, name, slug FROM tenants ORDER BY created_at ASC
  `.execute(db);

  console.log(`Mode: ${DRY_RUN ? 'DRY RUN' : 'APPLY'} | Tenants found: ${tenants.rows.length}`);

  let totalAssetsChecked = 0;
  let totalAssetsUpdated = 0;
  let totalVehiclesSynced = 0;
  let totalCardsCreated = 0;
  let totalCardsEnriched = 0;

  for (const t of tenants.rows) {
    await withTenant(t.id, async (trx) => {
      // Check if finance_vehicle_records table exists and has vehicles not yet in gulax_assets
      const hasLegacyVehicles = await sql<{ ok: boolean }>`
        SELECT to_regclass('public.finance_vehicle_records') IS NOT NULL AS ok
      `.execute(trx);

      const custRes = await sql<{ id: string; name: string }>`
        SELECT id, name FROM customers WHERE tenant_id = ${t.id}::uuid ORDER BY created_at ASC LIMIT 20
      `.execute(trx);
      const defaultCustomer = custRes.rows[0] ?? null;

      if (hasLegacyVehicles.rows[0]?.ok) {
        const legacyVehicles = await sql<any>`
          SELECT v.*
          FROM finance_vehicle_records v
          WHERE v.tenant_id = ${t.id}::uuid
            AND NOT EXISTS (
              SELECT 1 FROM gulax_assets a
              WHERE a.tenant_id = v.tenant_id
                AND (
                  (v.registration IS NOT NULL AND UPPER(COALESCE(a.registration_or_hull, '')) = UPPER(v.registration))
                  OR (v.vin IS NOT NULL AND UPPER(COALESCE(a.serial_or_vin, '')) = UPPER(v.vin))
                )
            )
          ORDER BY v.created_at ASC
        `.execute(trx);

        if (legacyVehicles.rows.length > 0) {
          console.log(`  [${t.slug}] finance_vehicle_records missing from gulax_assets: ${legacyVehicles.rows.length}`);
          for (let i = 0; i < legacyVehicles.rows.length; i++) {
            const v = legacyVehicles.rows[i];
            const make = v.make || 'Toyota';
            const model = v.model || 'Hilux';
            const year = v.year || 2021;
            const name = `${make} ${model}${year ? ` ${year}` : ''}`.trim();
            const plate = v.registration || syntheticPlate(i + 50);
            const meter = Number(v.mileage ?? 0) > 0 ? Number(v.mileage) : 35000 + i * 5000;
            const permCode = `AST-VEH-${String(i + 1).padStart(4, '0')}`;
            const vin = v.vin || syntheticVin(permCode, i);
            const color = v.color || 'Silver';
            const fuelType = v.fuel_type || 'Diesel';
            const ownerId = v.customer_id ?? defaultCustomer?.id ?? null;
            if (!DRY_RUN) {
              // Backfill missing fields on finance_vehicle_records too
              await sql`
                UPDATE finance_vehicle_records
                SET make = COALESCE(make, ${make}),
                    model = COALESCE(model, ${model}),
                    year = COALESCE(year, ${year}),
                    vin = COALESCE(vin, ${vin}),
                    mileage = COALESCE(NULLIF(mileage, 0), ${meter}),
                    color = COALESCE(color, ${color}),
                    fuel_type = COALESCE(fuel_type, ${fuelType}),
                    customer_id = COALESCE(customer_id, ${ownerId}::uuid),
                    updated_at = now()
                WHERE tenant_id = ${t.id}::uuid AND id = ${v.id}::uuid
              `.execute(trx);

              await sql`
                INSERT INTO gulax_assets (
                  tenant_id, permanent_code, owner_customer_id, name, asset_class, industry_key,
                  registration_or_hull, serial_or_vin, make, model, model_year,
                  meter_type, current_meter, last_meter_at, status
                ) VALUES (
                  ${t.id}::uuid, ${permCode}, ${ownerId}::uuid,
                  ${name}, 'car', 'cars', ${plate}, ${vin},
                  ${make}, ${model}, ${year}, 'km', ${meter}, now(), 'active'
                )
                ON CONFLICT DO NOTHING
              `.execute(trx);
            }
            totalVehiclesSynced++;
          }
        }
      }

      const assetsRes = await sql<any>`
        SELECT a.*,
          (SELECT COUNT(*)::int FROM gulax_digital_service_cards c WHERE c.tenant_id = a.tenant_id AND c.asset_id = a.id) AS card_count
        FROM gulax_assets a
        WHERE a.tenant_id = ${t.id}::uuid
        ORDER BY a.created_at ASC
      `.execute(trx);

      if (assetsRes.rows.length === 0) return;

      // Ensure at least one customer exists if any asset has no owner_customer_id
      let fallbackCustomerId = defaultCustomer?.id ?? null;
      if (!fallbackCustomerId && assetsRes.rows.some((a: any) => !a.owner_customer_id)) {
        if (!DRY_RUN) {
          const insC = await sql<{ id: string }>`
            INSERT INTO customers (tenant_id, name, phone, email)
            VALUES (${t.id}::uuid, ${`${t.name} Fleet Account`}, '+255700000100', ${`fleet@${t.slug}.local`})
            RETURNING id
          `.execute(trx);
          fallbackCustomerId = insC.rows[0]?.id ?? null;
        }
      }

      // Find a real staff/technician name in this tenant for sign-off
      const techRes = await sql<{ name: string }>`
        SELECT name FROM users WHERE tenant_id = ${t.id}::uuid ORDER BY created_at ASC LIMIT 1
      `.execute(trx);
      const defaultTechName = techRes.rows[0]?.name || 'Master Technician';
      const providerName = t.name || 'Gulax Service Centre';

      // Highest existing numeric suffix for DSC-XXXX in this tenant
      const maxCardRes = await sql<{ cnt: string }>`
        SELECT COUNT(*)::text AS cnt FROM gulax_digital_service_cards WHERE tenant_id = ${t.id}::uuid
      `.execute(trx);
      let nextSeq = Number(maxCardRes.rows[0]?.cnt ?? 0) + 1;

      console.log(`\n=== Tenant: ${t.name} (${t.slug}) | assets=${assetsRes.rows.length} | existing_cards=${nextSeq - 1} ===`);

      for (let idx = 0; idx < assetsRes.rows.length; idx++) {
        const a = assetsRes.rows[idx];
        totalAssetsChecked++;

        const parsed = parseMakeModel(a.name);
        const meterType = a.meter_type || 'km';
        const interval = defaultIntervalFor(meterType, a.industry_key);
        const curMeter = a.current_meter != null && Number(a.current_meter) > 0
          ? Math.round(Number(a.current_meter))
          : interval * (4 + (idx % 12));

        const patch: Record<string, any> = {};
        if (!a.registration_or_hull) patch.registration_or_hull = syntheticPlate(idx + 1);
        if (!a.serial_or_vin) patch.serial_or_vin = syntheticVin(a.permanent_code, idx + 1);
        if (!a.make) patch.make = parsed.make;
        if (!a.model) patch.model = parsed.model;
        if (!a.model_year) patch.model_year = parsed.year;
        if (a.current_meter == null || Number(a.current_meter) <= 0) patch.current_meter = curMeter;
        if (!a.last_meter_at) patch.last_meter_at = new Date().toISOString();
        if (!a.owner_customer_id && fallbackCustomerId) patch.owner_customer_id = fallbackCustomerId;

        const missingKeys = Object.keys(patch);
        if (missingKeys.length > 0) {
          totalAssetsUpdated++;
          console.log(`  [FILL ASSET] ${a.permanent_code} (${a.name}) -> ${missingKeys.join(', ')}`);
          if (!DRY_RUN) {
            await sql`
              UPDATE gulax_assets
              SET registration_or_hull = COALESCE(registration_or_hull, ${patch.registration_or_hull ?? a.registration_or_hull}),
                  serial_or_vin = COALESCE(serial_or_vin, ${patch.serial_or_vin ?? a.serial_or_vin}),
                  make = COALESCE(make, ${patch.make ?? a.make}),
                  model = COALESCE(model, ${patch.model ?? a.model}),
                  model_year = COALESCE(model_year, ${patch.model_year ?? a.model_year}),
                  current_meter = ${patch.current_meter ?? a.current_meter},
                  last_meter_at = COALESCE(last_meter_at, now()),
                  owner_customer_id = COALESCE(owner_customer_id, ${patch.owner_customer_id ?? a.owner_customer_id ?? null}::uuid),
                  updated_at = now()
              WHERE tenant_id = ${t.id}::uuid AND id = ${a.id}::uuid
            `.execute(trx);
          }
        }

        const effectiveOwnerId = a.owner_customer_id ?? patch.owner_customer_id ?? fallbackCustomerId;
        const effectiveMeter = patch.current_meter ?? Math.round(Number(a.current_meter));

        // 1) If the asset has NO service cards, create a realistic 2-card history
        //    (previous interval + latest service) so lifetime continuity & next due work immediately.
        if (Number(a.card_count) === 0) {
          const cardsToCreate = effectiveMeter >= interval * 2 ? 2 : 1;
          for (let k = cardsToCreate - 1; k >= 0; k--) {
            const cardMeter = Math.max(0, effectiveMeter - k * interval);
            const nextDueMeter = cardMeter + interval;
            const daysAgo = k === 0 ? 14 + (idx % 20) : 14 + (idx % 20) + 120;
            const serviceDate = new Date(Date.now() - daysAgo * 86_400_000);
            const nextDueDate = new Date(serviceDate.getTime() + 180 * 86_400_000);
            const isMajor = k === 0;
            const cardNo = `DSC-${String(nextSeq++).padStart(5, '0')}`;
            const checklist = pickChecklist(a.industry_key, a.asset_class, isMajor);
            const parts = defaultPartsFor(a.industry_key, a.asset_class, isMajor);
            const components = isMajor
              ? [
                  { name: 'Engine oil & filter service', status: 'completed' },
                  { name: 'Multi-point safety inspection', status: 'completed' },
                  { name: 'Fluids, belts & battery load check', status: 'completed' },
                ]
              : [
                  { name: 'Routine oil & filter service', status: 'completed' },
                  { name: 'Tyre pressure & brake visual check', status: 'completed' },
                ];
            const findings = isMajor
              ? `Full ${interval.toLocaleString('en-GB')} ${meterType} scheduled service completed. All systems operating within manufacturer specification; no leaks or fault codes.`
              : `Routine ${interval.toLocaleString('en-GB')} ${meterType} service completed. Fluids topped up and filters replaced on schedule.`;
            const nextDueSummary = [
              {
                label: `Next ${interval.toLocaleString('en-GB')} ${meterType} service`,
                due_meter: nextDueMeter,
                meter_unit: meterType,
                due_at: nextDueDate.toISOString(),
              },
            ];
            const templateSnapshot = {
              checklist,
              technician_name: defaultTechName,
              interval_meter: interval,
              service_tier: isMajor ? 'Major Service' : 'Routine Service',
            };

            console.log(`  [NEW CARD] ${cardNo} for ${a.permanent_code} (${a.name}) @ ${cardMeter.toLocaleString('en-GB')} ${meterType} -> next ${nextDueMeter.toLocaleString('en-GB')} ${meterType}`);
            if (!DRY_RUN) {
              await sql`
                INSERT INTO gulax_digital_service_cards (
                  tenant_id, card_number, asset_id, customer_id, provider_name,
                  service_date, meter_reading, meter_unit,
                  components_serviced, parts_fitted, findings, deferred_work,
                  next_due_summary, template_snapshot, signed_off_name, signed_off_at
                ) VALUES (
                  ${t.id}::uuid, ${cardNo}, ${a.id}::uuid, ${effectiveOwnerId}::uuid, ${providerName},
                  ${serviceDate.toISOString()}::timestamptz, ${cardMeter}, ${meterType},
                  ${JSON.stringify(components)}::jsonb,
                  ${JSON.stringify(parts)}::jsonb,
                  ${findings},
                  '[]'::jsonb,
                  ${JSON.stringify(nextDueSummary)}::jsonb,
                  ${JSON.stringify(templateSnapshot)}::jsonb,
                  ${defaultTechName},
                  ${serviceDate.toISOString()}::timestamptz
                )
              `.execute(trx);
            }
            totalCardsCreated++;
          }
        } else {
          // 2) Enrich any existing service cards for this asset that have missing checklist / next_due_summary / parts / findings / sign-off
          const existingCards = await sql<any>`
            SELECT * FROM gulax_digital_service_cards
            WHERE tenant_id = ${t.id}::uuid AND asset_id = ${a.id}::uuid
            ORDER BY service_date ASC
          `.execute(trx);

          for (const c of existingCards.rows) {
            const snap = (c.template_snapshot && typeof c.template_snapshot === 'object') ? c.template_snapshot : {};
            const hasChecklist = Array.isArray(snap.checklist) && snap.checklist.length > 0;
            const hasNextDue = Array.isArray(c.next_due_summary) && c.next_due_summary.length > 0;
            const hasParts = Array.isArray(c.parts_fitted) && c.parts_fitted.length > 0;
            const hasComponents = Array.isArray(c.components_serviced) && c.components_serviced.length > 0;
            const hasFindings = Boolean(c.findings && String(c.findings).trim());
            const hasMeter = c.meter_reading != null && Number(c.meter_reading) > 0;
            const hasSignOff = Boolean(c.signed_off_name);

            if (!hasChecklist || !hasNextDue || !hasParts || !hasComponents || !hasFindings || !hasMeter || !hasSignOff) {
              const cMeter = hasMeter ? Math.round(Number(c.meter_reading)) : effectiveMeter;
              const cUnit = c.meter_unit || meterType;
              const cDate = c.service_date ? new Date(c.service_date) : new Date();
              const nextDueDate = new Date(cDate.getTime() + 180 * 86_400_000);
              const newSnap = {
                ...snap,
                checklist: hasChecklist ? snap.checklist : pickChecklist(a.industry_key, a.asset_class, true),
                technician_name: snap.technician_name || c.signed_off_name || defaultTechName,
                interval_meter: snap.interval_meter || interval,
              };
              const newNextDue = hasNextDue
                ? c.next_due_summary
                : [{ label: `Next ${interval.toLocaleString('en-GB')} ${cUnit} service`, due_meter: cMeter + interval, meter_unit: cUnit, due_at: nextDueDate.toISOString() }];
              const newParts = hasParts ? c.parts_fitted : defaultPartsFor(a.industry_key, a.asset_class, true);
              const newComps = hasComponents
                ? c.components_serviced
                : [
                    { name: 'Scheduled maintenance service', status: 'completed' },
                    { name: 'Multi-point safety inspection', status: 'completed' },
                  ];
              const newFindings = hasFindings
                ? c.findings
                : `Scheduled ${interval.toLocaleString('en-GB')} ${cUnit} service completed and verified. Vehicle passed multi-point safety inspection.`;

              console.log(`  [ENRICH CARD] ${c.card_number} for ${a.permanent_code} (${a.name})`);
              if (!DRY_RUN) {
                await sql`
                  UPDATE gulax_digital_service_cards
                  SET meter_reading = ${cMeter},
                      meter_unit = ${cUnit},
                      customer_id = COALESCE(customer_id, ${effectiveOwnerId}::uuid),
                      components_serviced = ${JSON.stringify(newComps)}::jsonb,
                      parts_fitted = ${JSON.stringify(newParts)}::jsonb,
                      findings = ${newFindings},
                      next_due_summary = ${JSON.stringify(newNextDue)}::jsonb,
                      template_snapshot = ${JSON.stringify(newSnap)}::jsonb,
                      signed_off_name = COALESCE(signed_off_name, ${defaultTechName}),
                      signed_off_at = COALESCE(signed_off_at, service_date, now())
                  WHERE tenant_id = ${t.id}::uuid AND id = ${c.id}::uuid
                `.execute(trx);
              }
              totalCardsEnriched++;
            }
          }
        }
      }
    });
  }

  console.log('\n=== SUMMARY ===');
  console.log({
    mode: DRY_RUN ? 'DRY_RUN' : 'APPLIED',
    totalVehiclesSynced,
    totalAssetsChecked,
    totalAssetsUpdated,
    totalCardsCreated,
    totalCardsEnriched,
  });

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
