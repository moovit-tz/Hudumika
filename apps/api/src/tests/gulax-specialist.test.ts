import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey G: an automotive warranty replacement; an offline Deere field job replayed twice; a
// yacht haul-out with port/starboard engine work; a generator load test (the replacement-unit
// hire itself is covered in gulax-hire.test.ts); an ANGA component job blocked and then properly
// released. Disposable tenant, "FIXTURE" records.

let a: TestTenant;
let manager: { userId: string; token: string }, tech: { userId: string; token: string }, certifier: { userId: string; token: string };
let customer: string, product: string;
const G = '/v1/gulax';
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });
const iso = (s: string) => new Date(s).toISOString();

async function vehicleAndJob(reg: string, make = 'Toyota', model = 'Hilux') {
  const v = await call('POST', `${G}/vehicles`, { registration: reg, make, model, customer_id: customer });
  expect(v.statusCode, v.body).toBe(201);
  const j = await call('POST', `${G}/job-cards`, { vehicle_id: v.json().id, reported_fault: 'FIXTURE work' });
  expect(j.statusCode, j.body).toBe(201);
  return { vehicle: v.json().id as string, job: j.json().id as string };
}
async function passport(vehicle: string, cls: string, name: string, meter: string, current = 0) {
  return withTenant(a.tenantId, async trx => (await sql<{ id: string }>`insert into gulax_assets (tenant_id, permanent_code, asset_class, name, meter_type, current_meter, vehicle_record_id)
    values (${a.tenantId}, ${`FX-${randomUUID().slice(0, 6)}`}, ${cls}, ${name}, ${meter}, ${current}, ${vehicle}) returning id`.execute(trx)).rows[0].id);
}
async function invoiceLines(job: string) {
  return withTenant(a.tenantId, async trx => (await sql<any>`select il.name, il.qty::float8 as qty, il.rate::float8 as rate from sales_invoice_lines il
    join sales_invoices i on i.id = il.invoice_id join finance_job_cards j on j.work_id = i.industry_work_id where j.tenant_id = ${a.tenantId} and j.id = ${job}`.execute(trx)).rows);
}

beforeAll(async () => {
  a = await createTestTenant();
  manager = await a.addUser('MANAGER'); tech = await a.addUser('SENIOR'); certifier = await a.addUser('SENIOR');
  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true, 'gulax.anga': true }, company: { currency: 'TZS' } }) as any }).execute();
    await trx.insertInto('tenant_addons').values(['gulax-yard', 'gulax-wash'].map(addon_code => ({ tenant_id: a.tenantId, addon_code, status: 'active' as const }))).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Owner Ltd', phone: '+255700000010' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  const p = await call('POST', `${G}/store/products`, { name: 'FIXTURE alternator', code: 'FX-ALT-1', sale_price: 450000, purchase_price: 300000, unit: 'each', status: 'active', opening_stock: 5 });
  expect(p.statusCode, p.body).toBe(201); product = p.json().id;
}, 180000);

afterAll(async () => {
  if (!a) return;
  await withTenant(a.tenantId, async trx => {
    for (const t of ['gulax_offline_sync_queue', 'gulax_anga_component_jobs', 'gulax_anga_certifying_staff', 'gulax_anga_certificates', 'gulax_anga_stock_units', 'gulax_anga_parts',
      'gulax_space_reservations', 'gulax_yard_spaces', 'gulax_job_line_meta', 'gulax_job_part_issues', 'gulax_warranty_claims', 'finance_industry_work_lines', 'finance_job_cards',
      'gulax_assets', 'finance_vehicle_records', 'gulax_store_order_items', 'gulax_store_orders']) await sql`delete from ${sql.table(t)} where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from gulax_anga_audit_events where tenant_id = ${a.tenantId}`.execute(trx).catch(() => {});
  }).catch(e => console.log('cleanup (tables):', (e as Error).message));
  await withTenant(a.tenantId, trx => sql`delete from sales_invoice_lines where invoice_id in (select id from sales_invoices where tenant_id = ${a.tenantId})`.execute(trx)).catch(() => {});
  await withTenant(a.tenantId, trx => sql`delete from finance_industry_work where tenant_id = ${a.tenantId}`.execute(trx)).catch(e => console.log('cleanup (work):', (e as Error).message));
  await dbPlatform.deleteFrom('locations' as any).where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await dbPlatform.deleteFrom('customers').where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await dbPlatform.deleteFrom('tenant_addons').where('tenant_id', '=', a.tenantId).execute(); // a workspace that can't be deleted mustn't be billed
  await a.cleanup().catch(e => console.log('cleanup (tenant):', (e as Error).message, a.tenantId));
}, 180000);

it('automotive warranty replacement: the warranty work never reaches the customer\'s invoice', async () => {
  const { vehicle, job } = await vehicleAndJob('T 300 FIX');
  const other = await vehicleAndJob('T 301 FIX');
  const claim = await call('POST', `${G}/warranty`, { vehicle_id: vehicle, job_card_id: job, description: 'FIXTURE alternator failed at 8,000 km', claimed_amount: 600000, supplier_name: 'FIXTURE Parts Co' });
  expect(claim.statusCode, claim.body).toBe(201);
  const claimId = claim.json().id;
  // A claim can't cover a line on another vehicle's job card.
  expect((await call('POST', `${G}/job-cards/${other.job}/lines`, { type: 'labour', description: 'FIXTURE x', unit_price: 1, charge_to: 'warranty', warranty_claim_id: claimId })).statusCode).toBe(409);
  const part = await call('POST', `${G}/job-cards/${job}/issue-part`, { product_id: product, quantity: 1, request_key: randomUUID(), charge_to: 'warranty', warranty_claim_id: claimId });
  expect(part.statusCode, part.body).toBe(201); expect(part.json().charge_to).toBe('warranty');
  expect((await call('POST', `${G}/job-cards/${job}/lines`, { type: 'labour', description: 'FIXTURE replace alternator (warranty)', quantity: 1.5, unit_price: 60000, charge_to: 'warranty', warranty_claim_id: claimId })).statusCode).toBe(201);
  expect((await call('POST', `${G}/job-cards/${job}/lines`, { type: 'labour', description: 'FIXTURE wash and wiper blades', quantity: 1, unit_price: 35000 })).statusCode).toBe(201);
  const bill = await call('POST', `${G}/job-cards/${job}/bill`, { approve_open_lines: true });
  expect(bill.statusCode, bill.body).toBe(201);
  expect((await invoiceLines(job)).map(l => [l.name, l.rate])).toEqual([['FIXTURE wash and wiper blades', 35000]]);
});

it('offline Deere field job: the batch applies once, a replay changes nothing, conflicts wait for a manager', async () => {
  const { vehicle, job } = await vehicleAndJob('FX-DEERE-6120M', 'John Deere', '6120M');
  const tractor = await passport(vehicle, 'agricultural', 'FIXTURE Deere 6120M', 'engine_hours', 1150);
  const t0 = Date.now() - 3600_000;
  const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
  const ops = [
    { op_id: randomUUID(), type: 'meter_reading', asset_id: tractor, captured_at: at(1), payload: { reading: 1200 } },
    { op_id: randomUUID(), type: 'part_issue', job_card_id: job, captured_at: at(2), payload: { product_id: product, quantity: 1 } },
    { op_id: randomUUID(), type: 'job_line', job_card_id: job, captured_at: at(3), payload: { type: 'labour', description: 'FIXTURE field service, 3 h', quantity: 3, unit_price: 40000 } },
    { op_id: randomUUID(), type: 'asset_event', asset_id: tractor, captured_at: at(4), payload: { event_type: 'inspection', notes: 'FIXTURE hydraulics checked in the field' } },
  ];
  const first = await call('POST', `${G}/field-sync`, { device_id: 'FX-TABLET-7', ops }, tech.token);
  expect(first.statusCode, first.body).toBe(200);
  expect(first.json().summary).toEqual({ synced: 4, superseded: 0, conflict: 0, rejected: 0 });
  const stockAfterFirst = await withTenant(a.tenantId, async trx => Number((await sql<any>`select coalesce(sum(s.qty_on_hand),0)::float8 q from inventory_stock_levels s join inventory_items i on i.id = s.item_id where i.product_id = ${product} and s.tenant_id = ${a.tenantId}`.execute(trx)).rows[0].q));
  for (let replay = 0; replay < 2; replay++) {
    const again = await call('POST', `${G}/field-sync`, { device_id: 'FX-TABLET-7', ops }, tech.token);
    expect(again.json().replayed).toBe(4); expect(again.json().summary.synced).toBe(0);
  }
  const lines = await withTenant(a.tenantId, async trx => (await sql<any>`select count(*)::int n from finance_industry_work_lines l join finance_job_cards j on j.work_id = l.work_id where j.id = ${job}`.execute(trx)).rows[0].n);
  expect(lines).toBe(2);                                   // one part line, one labour line — not six
  const stockNow = await withTenant(a.tenantId, async trx => Number((await sql<any>`select coalesce(sum(s.qty_on_hand),0)::float8 q from inventory_stock_levels s join inventory_items i on i.id = s.item_id where i.product_id = ${product} and s.tenant_id = ${a.tenantId}`.execute(trx)).rows[0].q));
  expect(stockNow).toBe(stockAfterFirst);
  // Back online, someone reads 1,300 h. A reading captured earlier offline is history, not a correction…
  expect((await call('POST', `${G}/assets/${tractor}/meter`, { reading: 1300 })).statusCode).toBe(201);
  const stale = await call('POST', `${G}/field-sync`, { device_id: 'FX-TABLET-7', ops: [{ op_id: randomUUID(), type: 'meter_reading', asset_id: tractor, captured_at: at(5), payload: { reading: 1250 } }] }, tech.token);
  expect(stale.json().summary.superseded).toBe(1);
  // …but a later reading that goes backwards (a replaced meter) and an impossible part issue are conflicts.
  const conflicting = await call('POST', `${G}/field-sync`, { device_id: 'FX-TABLET-7', ops: [
    { op_id: randomUUID(), type: 'meter_reading', asset_id: tractor, captured_at: new Date().toISOString(), payload: { reading: 12 } },
    { op_id: randomUUID(), type: 'part_issue', job_card_id: job, captured_at: new Date().toISOString(), payload: { product_id: product, quantity: 99 } },
  ] }, tech.token);
  expect(conflicting.json().summary.conflict).toBe(2);
  const list = (await call('GET', `${G}/field-sync/conflicts`, undefined, manager.token)).json().conflicts;
  expect(list).toHaveLength(2);
  const meterConflict = list.find((c: any) => c.op_type === 'meter_reading'), partConflict = list.find((c: any) => c.op_type === 'part_issue');
  expect((await call('POST', `${G}/field-sync/${meterConflict.id}/resolve`, { action: 'retry', note: 'FIXTURE meter replaced' }, tech.token)).statusCode).toBe(403);
  const fixed = await call('POST', `${G}/field-sync/${meterConflict.id}/resolve`, { action: 'retry', note: 'FIXTURE meter head replaced in the field', override: { replacement: true, old_meter_final: 1305 } }, manager.token);
  expect(fixed.json().status).toBe('synced');
  expect((await call('POST', `${G}/field-sync/${partConflict.id}/resolve`, { action: 'discard', note: 'FIXTURE typo on the tablet' }, manager.token)).json().status).toBe('discarded');
  expect((await call('GET', `${G}/field-sync/conflicts`, undefined, manager.token)).json().conflicts).toHaveLength(0);
});

let vesselCost = 0;
it('yacht haul-out: a dry dock booked once, port and starboard engines each keep their own history', async () => {
  const { vehicle, job } = await vehicleAndJob('FX-HULL-0042', 'Beneteau', 'Swift Trawler 47');
  const yacht = await passport(vehicle, 'marine', 'FIXTURE MY Kilwa', 'engine_hours', 900);
  const comps: Record<string, string> = {};
  for (const [pos, name, sn] of [['PORT', 'Port main engine', 'FX-PE-1'], ['STARBOARD', 'Starboard main engine', 'FX-SE-1'], ['GENSET', 'Onboard 9 kW generator', 'FX-GEN-1']]) {
    const c = await call('POST', `${G}/assets/${yacht}/components`, { serial_number: sn, component_name: name, position_code: pos }, manager.token);
    expect(c.statusCode, c.body).toBe(201); comps[pos] = c.json().component.id;
  }
  const br = await call('POST', `${G}/branches`, { name: 'FIXTURE Msasani marina', city: 'Dar es Salaam', type: 'yard' }, manager.token);
  expect(br.statusCode, br.body).toBe(201);
  const dock = await call('POST', `${G}/yard/spaces`, { branch_id: br.json().id ?? br.json().branch?.id, zone: 'Hardstand', code: 'DD-1', space_type: 'dry_dock', size_class: 'heavy', max_length_m: 20 }, manager.token);
  expect(dock.statusCode, dock.body).toBe(201);
  const dd = dock.json().space.id;
  expect((await call('POST', `${G}/yard/spaces/${dd}/reservations`, { registration: 'FX-HULL-0042', from: iso('2027-02-01T06:00:00Z'), to: iso('2027-02-08T18:00:00Z') })).statusCode).toBe(201);
  expect((await call('POST', `${G}/yard/spaces/${dd}/reservations`, { registration: 'FX-HULL-0099', from: iso('2027-02-05T06:00:00Z'), to: iso('2027-02-10T18:00:00Z') })).statusCode).toBe(409);
  const lines: [string, string, number, number][] = [['PORT', 'FIXTURE port engine: impeller and anodes', 2, 120000], ['STARBOARD', 'FIXTURE starboard engine: impeller, anodes and injector test', 3, 120000],
    ['GENSET', 'FIXTURE generator service', 1, 90000], ['', 'FIXTURE antifouling and hull inspection', 1, 800000]];
  for (const [pos, d, q, r] of lines) {
    const res = await call('POST', `${G}/job-cards/${job}/lines`, { type: 'labour', description: d, quantity: q, unit_price: r, ...(pos ? { component_id: comps[pos] } : {}) });
    expect(res.statusCode, res.body).toBe(201);
    vesselCost += q * r;
  }
  const port = (await call('GET', `${G}/assets/${yacht}/components/${comps.PORT}/service-history`)).json();
  const stbd = (await call('GET', `${G}/assets/${yacht}/components/${comps.STARBOARD}/service-history`)).json();
  const gen = (await call('GET', `${G}/assets/${yacht}/components/${comps.GENSET}/service-history`)).json();
  expect(port.lines.map((l: any) => l.description)).toEqual(['FIXTURE port engine: impeller and anodes']);
  expect(stbd.totals.charged_to_customer).toBe(360000); expect(gen.totals.charged_to_customer).toBe(90000);
  expect((await call('POST', `${G}/job-cards/${job}/bill`, { approve_open_lines: true })).statusCode).toBe(201);
  // Component costs are part of the vessel's own invoice, counted once.
  const tco = (await call('GET', `${G}/assets/${yacht}`)).json().tco;
  expect(tco.by_category.workshop).toBe(vesselCost);
  expect(port.totals.charged_to_customer + stbd.totals.charged_to_customer + gen.totals.charged_to_customer).toBeLessThan(vesselCost);
});

it('generator load test: load %, fuel per hour and per kWh, compared only at similar loads', async () => {
  const v = await call('POST', `${G}/vehicles`, { registration: 'FX-GEN-STANDBY-2', make: 'Cummins', model: 'C110D5', customer_id: customer });
  const gen = await passport(v.json().id, 'generator', 'FIXTURE 110 kVA standby generator', 'engine_hours', 4200);
  const tests = [
    { tested_at: iso('2026-06-01T09:00:00Z'), rated_kw: 88, load_kw: 66, duration_minutes: 60, fuel_litres: 18.5, result: 'pass' },
    { tested_at: iso('2026-09-01T09:00:00Z'), rated_kw: 88, load_kw: 22, duration_minutes: 60, fuel_litres: 8.0, result: 'pass' },
    { tested_at: iso('2026-12-01T09:00:00Z'), rated_kw: 88, load_kw: 68, duration_minutes: 60, fuel_litres: 21.1, meter_start: 4200, meter_end: 4201, result: 'pass' },
  ];
  for (const t of tests) expect((await call('POST', `${G}/assets/${gen}/load-tests`, t)).statusCode).toBe(201);
  expect((await call('POST', `${G}/assets/${gen}/load-tests`, { ...tests[0], load_kw: 200 })).statusCode).toBe(400);   // above 120% of rating
  const r = (await call('GET', `${G}/assets/${gen}/load-tests`)).json();
  expect(r.tests.map((t: any) => t.load_pct)).toEqual([75, 25, 77.27]);
  expect(r.tests[0].litres_per_kwh).toBe(0.28);
  // The 25% test isn't compared with the 75% ones; the two ~75% tests are: 0.28 → 0.31 L/kWh.
  expect(r.comparisons).toHaveLength(1);
  expect(r.comparisons[0].litres_per_kwh).toEqual([0.28, 0.31]);
  expect(r.comparisons[0].change_pct).toBeCloseTo(10.71, 1);
});

it('ANGA component job: blocked while findings are open, for the technician, for an uncovered form; released by an authorised certifier', async () => {
  const unit = await withTenant(a.tenantId, async trx => {
    const part = (await sql<{ id: string }>`insert into gulax_anga_parts (tenant_id, pn, pn_normalized, description, ata_chapter, certificate_required)
      values (${a.tenantId}, 'FX-2311-04', 'FX231104', 'FIXTURE brake assembly', '32', true) returning id`.execute(trx)).rows[0].id;
    return (await sql<{ id: string }>`insert into gulax_anga_stock_units (tenant_id, part_id, serial, condition, availability) values (${a.tenantId}, ${part}, 'FX-SN-7781', 'US', 'IN_REPAIR') returning id`.execute(trx)).rows[0].id;
  });
  const cj = await call('POST', `${G}/anga/component-jobs`, { stock_unit_id: unit, work_type: 'repair', work_scope: 'FIXTURE replace worn rotor stack per CMM 32-42-11' }, tech.token);
  expect(cj.statusCode, cj.body).toBe(201); const job = cj.json().job.id;
  const f = await call('POST', `${G}/anga/component-jobs/${job}/findings`, { description: 'FIXTURE piston seal weeping' }, tech.token);
  expect((await call('POST', `${G}/anga/component-jobs/${job}/complete`, {}, tech.token)).statusCode).toBe(200);
  const release = (token: string, release_type = 'EASA_FORM_1') => call('POST', `${G}/anga/component-jobs/${job}/release`, { release_type, form_number: `FX-F1-${randomUUID().slice(0, 4)}` }, token);
  let r = await release(certifier.token);
  expect(r.statusCode).toBe(409); expect(r.json().reasons.join(' ')).toMatch(/finding is still open.*no certifying authorisation/);
  expect((await call('POST', `${G}/anga/component-jobs/${job}/findings/${f.json().finding.id}/rectify`, { rectification: 'FIXTURE seal replaced, leak test passed' }, tech.token)).statusCode).toBe(200);
  // Granting authorisation is a quality decision, and nobody grants it to themselves.
  expect((await call('POST', `${G}/anga/certifying-staff`, { user_id: certifier.userId, authorisation_ref: 'FX-CS-01', release_types: ['EASA_FORM_1'], ata_chapters: ['32'], valid_from: '2026-01-01', valid_to: '2027-12-31' }, manager.token)).statusCode).toBe(403);
  for (const [uid, ref] of [[certifier.userId, 'FX-CS-01'], [tech.userId, 'FX-CS-02']] as const) {
    expect((await call('POST', `${G}/anga/certifying-staff`, { user_id: uid, authorisation_ref: ref, release_types: ['EASA_FORM_1'], ata_chapters: ['32'], valid_from: '2026-01-01', valid_to: '2027-12-31' })).statusCode).toBe(201);
  }
  r = await release(tech.token);
  expect(r.statusCode).toBe(409); expect(r.json().reasons[0]).toMatch(/cannot also release/);
  r = await release(certifier.token, 'FAA_8130_3');
  expect(r.statusCode).toBe(409); expect(r.json().reasons[0]).toMatch(/does not cover FAA/);
  r = await release(certifier.token);
  expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ released: true, condition: 'RP', authorisation_ref: 'FX-CS-01' });
  const d = (await call('GET', `${G}/anga/component-jobs/${job}`)).json();
  expect(d.job.status).toBe('released'); expect(d.job.condition).toBe('RP');
  expect(d.release_attempts.map((x: any) => x.outcome)).toEqual(['blocked', 'blocked', 'blocked', 'released']);
  const certs = await withTenant(a.tenantId, async trx => (await sql<any>`select type, issuing_org_approval_ref from gulax_anga_certificates where stock_unit_id = ${unit}`.execute(trx)).rows);
  expect(certs).toEqual([{ type: 'EASA_FORM_1', issuing_org_approval_ref: 'FX-CS-01' }]);
  expect((await release(certifier.token)).json().reasons[0]).toMatch(/already been released/);
});
