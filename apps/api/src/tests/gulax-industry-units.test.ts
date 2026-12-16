import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// A garage that also services aircons: an aircon goes through estimate, job card and warranty without
// being typed in as a vehicle, and every list can be narrowed to one industry. Disposable tenants, "FIXTURE" records.

let a: TestTenant, other: TestTenant;
let customer = '', car = '', aircon = '', idle = '', acRecord = '';
const G = '/v1/gulax';
const call = async (method: any, url: string, payload?: any, t: TestTenant = a) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const ok = (r: any, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r.json(); };

async function setUp() {
  const t = await createTestTenant();
  await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  return t;
}

beforeAll(async () => {
  a = await setUp(); other = await setUp();
  customer = await withTenant(a.tenantId, async trx =>
    (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Hotel Ltd', phone: '+255700000078' } as any).returning('id').executeTakeFirstOrThrow()).id);
  car = ok(await call('POST', `${G}/vehicles`, { registration: 'T 101 FXI', make: 'Toyota', model: 'Corolla', customer_id: customer }), 201).id;
  const unit = (name: string, serial: string) => ({ asset_class: 'other', industry_key: 'ac', name, meter_type: 'engine_hours', serial_or_vin: serial,
    make: 'Daikin', model: 'FTKF50', owner_customer_id: customer, current_meter: 1200.4, specs: { capacity_btu: 18000, refrigerant: 'R32' }, station_name: 'FIXTURE Lobby' });
  aircon = ok(await call('POST', `${G}/assets`, unit('FIXTURE Lobby split', 'FX-AC-1')), 201).asset.id;
  idle = ok(await call('POST', `${G}/assets`, unit('FIXTURE Roof unit', 'FX-AC-2')), 201).asset.id;
}, 180_000);

afterAll(async () => {
  for (const t of [a, other]) {
    if (!t) continue;
    for (const table of ['gulax_warranty_claims', 'gulax_estimate_lines', 'gulax_estimates', 'finance_industry_work_lines', 'finance_job_cards', 'finance_industry_work',
      'gulax_asset_history', 'gulax_assets', 'finance_vehicle_records']) {
      await withTenant(t.tenantId, trx => sql`delete from ${sql.table(table)} where tenant_id = ${t.tenantId}`.execute(trx)).catch(() => {});
    }
    await t.cleanup();
  }
});

it('lists registered equipment next to vehicles without creating workshop records for it', async () => {
  const all = ok(await call('GET', `${G}/vehicles?include_equipment=true`)).vehicles;
  expect(all).toHaveLength(3);
  const ac = all.find((v: any) => v.asset_id === aircon);
  expect(ac).toMatchObject({ id: null, registration: 'FX-AC-1', industry_key: 'ac', meter_type: 'engine_hours', current_meter: 1200.4, station_name: 'FIXTURE Lobby' });
  expect(ac.specialist_meta.specs.refrigerant).toBe('R32');
  // The plain list is unchanged for screens that only want workshop records.
  expect(ok(await call('GET', `${G}/vehicles`)).vehicles.map((v: any) => v.id)).toEqual([car]);
});

it('opens a job card on an aircon, once and on one record', async () => {
  const job = ok(await call('POST', `${G}/job-cards`, { asset_id: aircon, reported_fault: 'FIXTURE Not cooling' }), 201);
  acRecord = job.vehicle_id;
  const again = ok(await call('POST', `${G}/job-cards`, { asset_id: aircon, reported_fault: 'FIXTURE Water leak' }), 201);
  expect(again.vehicle_id).toBe(acRecord);
  const detail = ok(await call('GET', `${G}/job-cards/${job.id}`));
  expect(detail.vehicle).toMatchObject({ registration: 'FX-AC-1', make: 'Daikin', model: 'FTKF50', industry_key: 'ac', mileage: 1200 });
  expect(detail.asset).toMatchObject({ id: aircon, meter_type: 'engine_hours' });
  // It is one unit in the list now, not two.
  const units = ok(await call('GET', `${G}/vehicles?include_equipment=true&industry=ac`)).vehicles;
  expect(units.map((u: any) => u.asset_id).sort()).toEqual([aircon, idle].sort());
  expect(units.find((u: any) => u.asset_id === aircon).id).toBe(acRecord);
});

it('narrows jobs, estimates, warranty and the board figures to one industry', async () => {
  ok(await call('POST', `${G}/job-cards`, { vehicle_id: car, reported_fault: 'FIXTURE Brakes' }), 201);
  ok(await call('POST', `${G}/estimates`, { asset_id: aircon, lines: [{ line_type: 'labour', description: 'FIXTURE Regas', quantity: 1, unit_price: 80000 }] }), 201);
  ok(await call('POST', `${G}/warranty`, { asset_id: aircon, description: 'FIXTURE Compressor', claimed_amount: 400000 }), 201);

  expect(ok(await call('GET', `${G}/job-cards`)).jobCards).toHaveLength(3);
  expect(ok(await call('GET', `${G}/job-cards?industry=ac`)).jobCards).toHaveLength(2);
  expect(ok(await call('GET', `${G}/job-cards?industry=cars`)).jobCards).toHaveLength(1);
  expect(ok(await call('GET', `${G}/estimates?industry=ac`)).estimates[0]).toMatchObject({ vehicle_id: acRecord, industry_key: 'ac' });
  expect(ok(await call('GET', `${G}/estimates?industry=cars`)).estimates).toHaveLength(0);
  expect(ok(await call('GET', `${G}/warranty?industry=ac`)).claims).toHaveLength(1);
  expect(ok(await call('GET', `${G}/warranty?industry=cars`)).claims).toHaveLength(0);
  expect(ok(await call('GET', `${G}/assets?industry=ac`)).assets).toHaveLength(2);
  expect(ok(await call('GET', `${G}/assets?industry=marine`)).assets).toHaveLength(0);

  expect(ok(await call('GET', `${G}/overview`))).toMatchObject({ active_jobs: 3, total_vehicles: 2, total_units: 3 });
  expect(ok(await call('GET', `${G}/overview?industry=ac`))).toMatchObject({ active_jobs: 2, total_vehicles: 1, total_units: 2, vehicles_in_bay: 1, total_customers: 1 });
  expect(ok(await call('GET', `${G}/overview?industry=marine`))).toMatchObject({ active_jobs: 0, total_units: 0, total_customers: 0 });
  for (const url of ['analytics', 'analytics/deep', 'invoices', 'store/products', 'hire/contracts', 'hire/rates', 'assets/tco']) ok(await call('GET', `${G}/${url}?industry=ac`));
  const deep = ok(await call('GET', `${G}/analytics/deep?industry=cars`));
  expect(deep.makes).toEqual([{ make: 'Toyota', jobs: 1 }]);
});

it('invoices for an aircon job belong to its industry', async () => {
  const job = ok(await call('GET', `${G}/job-cards?industry=ac`)).jobCards[0];
  ok(await call('POST', `${G}/job-cards/${job.id}/lines`, { type: 'labour', description: 'FIXTURE Regas', quantity: 1, unit_price: 80000 }), 201);
  const bill = await call('POST', `${G}/job-cards/${job.id}/bill`, { approve_open_lines: true });
  expect(bill.statusCode, bill.body).toBeLessThan(300);
  expect(ok(await call('GET', `${G}/invoices?industry=ac`)).invoices).toMatchObject([{ industry_key: 'ac' }]);
  expect(ok(await call('GET', `${G}/invoices?industry=cars`)).invoices).toHaveLength(0);
});

it('files a motorcycle as one, and keeps industry in step with the equipment record', async () => {
  const bike = ok(await call('POST', `${G}/vehicles`, { registration: 'MC 101 FXI', make: 'Boxer', industry_key: 'motorcycles' }), 201);
  expect(bike.industry_key).toBe('motorcycles');
  expect(ok(await call('PATCH', `${G}/vehicles/${bike.id}`, { industry_key: 'bajaj' })).industry_key).toBe('bajaj');
  const refused = await call('PATCH', `${G}/vehicles/${acRecord}`, { industry_key: 'cars' });
  expect(refused.statusCode).toBe(409);
});

it('refuses work on disposed, missing or another workspace\'s equipment', async () => {
  await withTenant(a.tenantId, trx => sql`update gulax_assets set status = 'disposed', disposed_on = current_date where tenant_id = ${a.tenantId} and id = ${idle}`.execute(trx));
  expect((await call('POST', `${G}/job-cards`, { asset_id: idle, reported_fault: 'x' })).statusCode).toBe(409);
  expect((await call('POST', `${G}/job-cards`, { reported_fault: 'x' })).statusCode).toBe(400);
  expect((await call('POST', `${G}/job-cards`, { asset_id: aircon, reported_fault: 'x' }, other)).statusCode).toBe(404);
  expect(ok(await call('GET', `${G}/vehicles?include_equipment=true`, undefined, other)).vehicles).toHaveLength(0);
});
