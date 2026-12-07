import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { cargoUtilisation, TRIP_VIEWS } from '@hudumika/types';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Acceptance B + C. FIXTURES: trips/vehicles named "FIXTURE …" in a disposable tenant.
let a: TestTenant;
const app = () => getApp();
const get = async (url: string) => (await app()).inject({ method: 'GET', url, headers: authHeaders(a.token) });
const h = (hours: number) => new Date(Date.now() + hours * 3600000);

beforeAll(async () => {
  a = await createTestTenant();
  await withTenant(a.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { tracking: true } }) as any }).execute());
  await dbPlatform.updateTable('tenants').set({ country: 'TZ' } as any).where('id', '=', a.tenantId).execute();
  await withTenant(a.tenantId, async trx => {
    const veh = async (name: string) => (await trx.insertInto('vehicles').values({ tenant_id: a.tenantId, name, plate_number: name.slice(-6), device_id: `fx-${randomUUID().slice(0, 8)}` } as any).returning('id').executeTakeFirstOrThrow()).id;
    const moving = await veh('FIXTURE moving'), stale = await veh('FIXTURE stale'); await veh('FIXTURE never');
    await trx.insertInto('vehicle_positions').values([
      { tenant_id: a.tenantId, vehicle_id: moving, latitude: -6.8, longitude: 39.28, speed: 40, recorded_at: new Date(Date.now() - 2 * 60000) },
      { tenant_id: a.tenantId, vehicle_id: stale, latitude: -6.8, longitude: 39.28, speed: 0, recorded_at: new Date(Date.now() - 5 * 3600000) },
    ] as any).execute();
    // Times relative to "now" in Dar (UTC+3); the test keeps clear of midnight by using ±1–2 h.
    const trip = (o: Record<string, unknown>) => trx.insertInto('trips').values({ tenant_id: a.tenantId, vehicle_id: moving, origin: 'FIXTURE', destination: 'FIXTURE', ...o } as any).execute();
    await trip({ status: 'PLANNED', scheduled_start: h(1), scheduled_end: h(3) });                         // scheduled today, awaiting
    await trip({ status: 'PLANNED', scheduled_start: h(-30), scheduled_end: h(-26) });                     // earlier day, awaiting + late
    await trip({ status: 'IN_PROGRESS', scheduled_start: h(-2), scheduled_end: h(-1), actual_start: h(-2) }); // in progress, late
    await trip({ status: 'IN_PROGRESS', scheduled_start: h(-1), scheduled_end: h(2), actual_start: h(-1), eta_at: h(4), eta_updated_at: new Date(), eta_source: 'fixture' }); // ETA after planned end → late
    await trip({ status: 'COMPLETED', scheduled_start: h(-3), scheduled_end: h(-1), actual_start: h(-3), actual_end: h(-1.5) }); // completed on time
    await trip({ status: 'COMPLETED', scheduled_start: h(-3), scheduled_end: h(-2), actual_start: h(-3), actual_end: h(-0.5) }); // completed late
    await trip({ status: 'CANCELLED', scheduled_start: h(1), scheduled_end: h(2) });                       // not counted
  });
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, async trx => {
    await sql`delete from trips where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from vehicle_positions where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from vehicles where tenant_id = ${a.tenantId}`.execute(trx);
  });
  if (a) await a.cleanup();
}, 120000);

it('every trip figure equals the register its drill-down opens', async () => {
  const s = (await get('/v1/tracking/operations-summary')).json();
  expect(s.timezone).toBe('Africa/Dar_es_Salaam');
  for (const view of TRIP_VIEWS) {
    const rows = (await get(`/v1/tracking/trips?view=${view}`)).json();
    expect(rows.length, view).toBe(s.trips[view].value);
    expect(s.trips[view].drill).toBe(`/tracking/shipments?view=${view}`);
  }
  expect(s.trips.in_progress.value).toBe(2);
  expect(s.trips.late.value).toBe(3);
  expect(s.trips.completed_today.value).toBe(2);
  expect(s.trips.onTimePct.value).toBe(50);
});

it('separates moving, stale and never-observed vehicles instead of calling them all offline', async () => {
  const s = (await get('/v1/tracking/operations-summary')).json();
  expect(s.vehicles.total.value).toBe(3);
  expect(s.vehicles.moving.value).toBe(1);
  expect(s.vehicles.stale.value).toBe(1);
  expect(s.vehicles.neverObserved.value).toBe(1);
  expect(s.vehicles.lastObservationAt).toBeTruthy();
});

it('reports zero docks honestly when no doors are configured', async () => {
  const s = (await get('/v1/tracking/operations-summary')).json();
  expect(s.docks.doorsConfigured.value).toBe(0);
  expect(s.docks.appointmentsToday.value).toBe(0);
});

it('utilisation: unknown weight is unknown, measured zero is 0%, known inputs give the share', () => {
  expect(cargoUtilisation(null, 10000).state).toBe('missing_weight');
  expect(cargoUtilisation(5000, null).state).toBe('missing_capacity');
  expect(cargoUtilisation(null, null).state).toBe('missing_both');
  expect(cargoUtilisation(0, 10000)).toEqual({ state: 'known', pct: 0, weightKg: 0, capacityKg: 10000 });
  expect(cargoUtilisation(7250, 10000).pct).toBe(72.5);
  expect(cargoUtilisation(500, 0).state).toBe('missing_capacity');
});
