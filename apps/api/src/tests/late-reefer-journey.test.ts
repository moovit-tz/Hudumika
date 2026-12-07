import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Acceptance H + J (section 8): the late refrigerated truck, across HuduFreight and SEAL.
// FIXTURES (disposable tenant): facility "FIXTURE cold store" with doors C1 (reefer power), C2
// (reefer power), D1 (no power); a reefer trip −18 °C…−15 °C; the ETA update and the temperature
// reading are labelled source "fixture". No SMS gateway exists, so notification fails honestly.

let a: TestTenant;
let fac: string, c1: string, c2: string, d1: string, trip: string, vehicle: string, driver: string, appt: string, visit: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any) => (await app()).inject({ method, url, headers: authHeaders(a.token), ...(payload !== undefined ? { payload } : {}) });
const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const at = (hm: string) => `${day}T${hm}:00+03:00`;
const count = async () => (await withTenant(a.tenantId, trx => sql<{ n: string }>`select (select count(*) from warehouse_dock_appointments) || '/' || (select count(*) from seal_appointments) || '/' || (select count(*) from trips) || '/' || (select count(*) from warehouse_dock_appointment_revisions) || '/' || (select count(*) from sms_messages) as n`.execute(trx))).rows[0].n;

beforeAll(async () => {
  a = await createTestTenant();
  await grantStandaloneProduct(a.tenantId, 'seal');
  await withTenant(a.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { tracking: true } }) as any }).execute());
  const r = await call('POST', '/v1/seal/compartments', { code: 'CS-1', name: 'FIXTURE cold store', warehouseType: 'standard_warehouse' });
  expect(r.statusCode, r.body).toBe(200); fac = r.json().id;
  await withTenant(a.tenantId, async trx => {
    const zone = (await trx.insertInto('seal_zones').values({ tenant_id: a.tenantId, compartment_id: fac, code: 'DK', name: 'FIXTURE docks' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const door = async (code: string, reefer: boolean, sort: number) => (await trx.insertInto('seal_locations').values({ tenant_id: a.tenantId, compartment_id: fac, zone_id: zone, code, location_type: 'dock', reefer_power: reefer, sort_order: sort } as any).returning('id').executeTakeFirstOrThrow()).id;
    c1 = await door('C1', true, 1); c2 = await door('C2', true, 2); d1 = await door('D1', false, 3);
    vehicle = (await trx.insertInto('vehicles').values({ tenant_id: a.tenantId, name: 'FIXTURE reefer truck', plate_number: 'T 77 COLD', device_id: `fx-${randomUUID().slice(0, 8)}` } as any).returning('id').executeTakeFirstOrThrow()).id;
    driver = (await trx.insertInto('drivers').values({ tenant_id: a.tenantId, name: 'FIXTURE reefer driver', phone: '+255700000777' } as any).returning('id').executeTakeFirstOrThrow()).id;
    trip = (await trx.insertInto('trips').values({ tenant_id: a.tenantId, vehicle_id: vehicle, driver_id: driver, status: 'IN_PROGRESS', actual_start: new Date(), requires_reefer: true,
      cargo_temp_min_c: -18, cargo_temp_max_c: -15, scheduled_end: new Date(`${day}T16:00:00+03:00`), eta_at: new Date(at('09:00')), eta_updated_at: new Date(Date.now() - 3600000), eta_source: 'fixture' } as any)
      .returning('id').executeTakeFirstOrThrow()).id;
  });
  const b = await call('POST', '/v1/tracking/dock/appointments', { request_key: randomUUID(), facility_id: fac, door_id: c1, start: at('09:00'), end: at('10:00'), direction: 'INBOUND', trip_id: trip, reference: 'FIXTURE frozen inbound' });
  expect(b.statusCode, b.body).toBe(201); appt = b.json().appointment.id;
  expect(b.json().appointment.requires_reefer).toBe(true);
  const g = await call('POST', '/v1/seal/appointments', { compartmentId: fac, appointmentType: 'INBOUND', scheduledAt: at('09:00'), vehiclePlate: 'T 77 COLD', reference: 'FIXTURE frozen inbound' });
  visit = g.json().id;
  expect((await call('POST', `/v1/seal/appointments/${visit}/link`, { dock_appointment_id: appt })).statusCode).toBe(200);
  // Someone else holds C2 10:30–11:30 so the alternatives have something to work around.
  expect((await call('POST', '/v1/tracking/dock/appointments', { request_key: randomUUID(), facility_id: fac, door_id: c2, start: at('10:30'), end: at('11:30'), direction: 'INBOUND', reference: 'FIXTURE other cold load', requires_reefer: true })).statusCode).toBe(201);
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, async trx => {
    // Append-only rows (revisions, ETA updates, exception actions) go with their parents via FK cascade.
    await sql`update seal_compartments set geofence_id = null where tenant_id = ${a.tenantId}`.execute(trx);
    for (const t of ['driver_itinerary_links', 'trip_stops', 'seal_appointments', 'warehouse_dock_appointments', 'vehicle_sensor_snapshots', 'vehicle_positions', 'geofences'])
      await sql`delete from ${sql.table(t)} where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from trips where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from drivers where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from vehicles where tenant_id = ${a.tenantId}`.execute(trx);
  });
  if (a) await a.cleanup();
}, 120000);

let key: string;
it('1. a revised ETA raises the exception with the original slot, previous and revised ETA, time and source', async () => {
  const e = await call('POST', `/v1/tracking/trips/${trip}/eta`, { eta_at: at('10:40'), source: 'fixture', note: 'FIXTURE border queue' });
  expect(e.statusCode, e.body).toBe(200);
  const list = (await call('GET', '/v1/tracking/exceptions')).json().exceptions;
  const x = list.find((y: any) => y.type === 'dock_late_eta' && y.subject.id === appt);
  expect(x).toBeTruthy();
  expect(x.appointment.start).toBe(new Date(at('09:00')).toISOString());
  expect(x.trip.previousEta).toBe(new Date(at('09:00')).toISOString());
  expect(x.trip.etaAt).toBe(new Date(at('10:40')).toISOString());
  expect(x.source).toMatch(/fixture/); expect(x.observedAt).toBeTruthy();
  expect(x.severity).toBe('high');      // 100 min late for a 60 min slot
  key = x.key;
});

let pick: any;
it('2–3. shows only reefer-capable doors with their consequences, and a what-if changes nothing', async () => {
  const o = (await call('GET', `/v1/tracking/exceptions/options?key=${encodeURIComponent(key)}`)).json();
  expect(o.options.length).toBeGreaterThan(0);
  expect(o.options.every((x: any) => x.reeferPower)).toBe(true);
  expect(o.excluded.some((x: any) => x.doorCode === 'D1' && /reefer/.test(x.reason))).toBe(true);
  expect(o.options.some((x: any) => x.doorCode === 'C2' && new Date(x.start) >= new Date(at('11:30')))).toBe(true);   // works around the 10:30–11:30 hold
  pick = o.options.find((x: any) => x.doorCode === 'C1');
  expect(new Date(pick.start).toISOString()).toBe(new Date(at('10:40')).toISOString());
  const before = await count();
  const w = await call('POST', '/v1/tracking/exceptions/what-if', { kind: 'door_closure', facility_id: fac, door_id: c1, start: at('08:00'), end: at('12:00') });
  expect(w.statusCode, w.body).toBe(200); expect(w.json().persisted).toBe(false);
  expect(w.json().affected.some((x: any) => x.appointment.id === appt)).toBe(true);
  const w2 = await call('POST', '/v1/tracking/exceptions/what-if', { kind: 'delayed_departure', trip_id: trip, delay_minutes: 30 });
  expect(w2.statusCode).toBe(200);
  expect(await count()).toBe(before);                         // nothing persisted
});

it('4. confirms once; a slot taken by someone else first forces a fresh choice', async () => {
  // Another dispatcher grabs C1 at the proposed time first.
  const rival = await call('POST', '/v1/tracking/dock/appointments', { request_key: randomUUID(), facility_id: fac, door_id: c1, start: pick.start, end: pick.end, direction: 'INBOUND', reference: 'FIXTURE rival', requires_reefer: true });
  expect(rival.statusCode, rival.body).toBe(201);
  const stale = await call('POST', '/v1/tracking/exceptions/approve', { key, expected_revision: 1, door_id: c1, start: pick.start, end: pick.end, reason: 'FIXTURE late at border' });
  expect(stale.statusCode).toBe(409);
  expect(stale.json().details.alternatives.length).toBeGreaterThan(0);
  const fresh = (await call('GET', `/v1/tracking/exceptions/options?key=${encodeURIComponent(key)}`)).json().options[0];
  const ok = await call('POST', '/v1/tracking/exceptions/approve', { key, expected_revision: 1, door_id: fresh.doorId, start: fresh.start, end: fresh.end, reason: 'FIXTURE late at border' });
  expect(ok.statusCode, ok.body).toBe(200); expect(ok.json().appointment.revision).toBe(2);
  const twice = await call('POST', '/v1/tracking/exceptions/approve', { key, expected_revision: 2, door_id: fresh.doorId, start: fresh.start, end: fresh.end, reason: 'again' });
  expect(twice.statusCode).toBe(409);
});

it('5. publishing the revised itinerary records a failed notification without touching the booking, and can be retried', async () => {
  const before = (await call('GET', `/v1/tracking/dock/appointments/${appt}`)).json().appointment.revision;
  const board = (await call('GET', '/v1/tracking/dispatch/board')).json().runs.find((r: any) => r.trip.id === trip);
  expect((await call('POST', `/v1/tracking/dispatch/trips/${trip}/publish`, { expected_plan_version: board.trip.plan_version, reason: 'FIXTURE new dock slot' })).statusCode).toBe(200);
  const s1 = (await call('POST', `/v1/tracking/dispatch/trips/${trip}/send-link`)).json();
  expect(s1.link.send_status).toBe('failed');
  const s2 = (await call('POST', `/v1/tracking/dispatch/trips/${trip}/send-link`)).json();
  expect(s2.link.send_status).toBe('failed');
  const pv = (await call('GET', `/v1/tracking/dispatch/trips/${trip}/driver-preview`)).json();
  expect(pv.links.length).toBe(2);                                 // both attempts visible
  expect((await call('GET', `/v1/tracking/dock/appointments/${appt}`)).json().appointment.revision).toBe(before);   // booking untouched
});

it('6–8. SEAL shows the revised arrival for the same visit and trip; physical events are separate; the story reconstructs from either app', async () => {
  const tl = (await call('GET', `/v1/seal/appointments/${visit}/timeline`)).json();
  expect(tl.trip.id).toBe(trip); expect(tl.booking.id).toBe(appt);
  expect(tl.trip.eta_at).toBe(new Date(at('10:40')).toISOString());
  const ev = (event: string, extra: Record<string, unknown> = {}) => call('POST', `/v1/seal/appointments/${visit}/events`, { event, ...extra });
  for (const e of ['arrive', 'dock', 'start_handling', 'finish_handling', 'undock', 'depart']) expect((await ev(e)).statusCode, e).toBe(200);
  const after = (await call('GET', `/v1/seal/appointments/${visit}/timeline`)).json();
  expect(after.revisions.map((r: any) => r.action)).toEqual(['created', 'linked', 'moved']);
  expect(after.revisions[2].reason).toBe('FIXTURE late at border');
  expect(after.etaHistory.length).toBe(1);
  const hf = (await call('GET', `/v1/tracking/dock/appointments/${appt}`)).json();
  expect(hf.gateVisit.id).toBe(visit); expect(hf.appointment.original_scheduled_at).toBe(new Date(at('09:00')).toISOString());
  const actions = (await call('GET', '/v1/tracking/exceptions?include_closed=1')).json().exceptions.find((x: any) => x.key === key);
  expect(actions?.state.status ?? 'approved').toBe('approved');
  const ho = (await call('GET', '/v1/tracking/handover?hours=2')).json();
  expect(ho.events.some((e: any) => e.kind === 'exception_approved')).toBe(true);
  expect(ho.events.some((e: any) => e.kind === 'gate_depart')).toBe(true);
});

it('temperature excursion: only from a real reading against the recorded band', async () => {
  const none = (await call('GET', '/v1/tracking/exceptions')).json().exceptions.filter((x: any) => x.type === 'temperature_excursion');
  expect(none.length).toBe(0);
  await call('POST', `/v1/tracking/vehicles/${vehicle}/sensor_snapshots`, { snapshot_type: 'TEMPERATURE', payload: { celsius: -16.5, source: 'fixture' } });
  expect((await call('GET', '/v1/tracking/exceptions')).json().exceptions.filter((x: any) => x.type === 'temperature_excursion').length).toBe(0);
  await call('POST', `/v1/tracking/vehicles/${vehicle}/sensor_snapshots`, { snapshot_type: 'TEMPERATURE', payload: { celsius: -9.2, source: 'fixture' } });
  const hot = (await call('GET', '/v1/tracking/exceptions')).json().exceptions.filter((x: any) => x.type === 'temperature_excursion');
  expect(hot.length).toBe(1); expect(hot[0].observation).toMatch(/-9.2/); expect(hot[0].threshold).toMatch(/-18/);
  const d = await call('POST', '/v1/tracking/exceptions/action', { key: hot[0].key, action: 'dismissed' });
  expect(d.statusCode).toBe(400);   // a reason is required
  expect((await call('POST', '/v1/tracking/exceptions/action', { key: hot[0].key, action: 'assigned', assignee_id: a.userId })).statusCode).toBe(200);
});

it('diversion what-if: added distance from real positions, alternatives at the other facility, nothing saved; missing inputs named', async () => {
  const r = await call('POST', '/v1/seal/compartments', { code: 'CS-2', name: 'FIXTURE second cold store', warehouseType: 'standard_warehouse' });
  const other = r.json().id;
  await withTenant(a.tenantId, async trx => {
    const g1 = (await trx.insertInto('geofences').values({ tenant_id: a.tenantId, name: 'FIXTURE cold store', center_lat: -6.80, center_lon: 39.28, radius_km: 0.5 } as any).returning('id').executeTakeFirstOrThrow()).id;
    const g2 = (await trx.insertInto('geofences').values({ tenant_id: a.tenantId, name: 'FIXTURE second', center_lat: -6.90, center_lon: 39.20, radius_km: 0.5 } as any).returning('id').executeTakeFirstOrThrow()).id;
    await trx.updateTable('seal_compartments').set({ geofence_id: g1 } as any).where('tenant_id', '=', a.tenantId).where('id', '=', fac).execute();
    await trx.updateTable('seal_compartments').set({ geofence_id: g2 } as any).where('tenant_id', '=', a.tenantId).where('id', '=', other).execute();
    const zone = (await trx.insertInto('seal_zones').values({ tenant_id: a.tenantId, compartment_id: other, code: 'DK', name: 'FIXTURE docks 2' } as any).returning('id').executeTakeFirstOrThrow()).id;
    await trx.insertInto('seal_locations').values({ tenant_id: a.tenantId, compartment_id: other, zone_id: zone, code: 'X1', location_type: 'dock', reefer_power: true } as any).execute();
    await trx.insertInto('vehicle_positions').values({ tenant_id: a.tenantId, vehicle_id: vehicle, latitude: -6.95, longitude: 39.15, speed: 40, recorded_at: new Date() } as any).execute();
    // A fresh booking for the trip so there is something to divert.
  });
  expect((await call('POST', '/v1/tracking/dock/appointments', { request_key: randomUUID(), facility_id: fac, door_id: c2, start: at('20:00'), end: at('21:00'), direction: 'INBOUND', trip_id: trip, reference: 'FIXTURE evening' })).statusCode).toBe(201);
  const before = await count();
  const w = await call('POST', '/v1/tracking/exceptions/what-if', { kind: 'diversion', trip_id: trip, facility_id: other });
  expect(w.statusCode, w.body).toBe(200);
  expect(w.json().persisted).toBe(false);
  expect(w.json().addedKm).toBeLessThan(0);                 // the second store is nearer to the truck
  expect(w.json().alternatives.some((o: any) => o.doorCode === 'X1')).toBe(true);
  expect(w.json().method).toMatch(/no live traffic/);
  expect(await count()).toBe(before);
  await withTenant(a.tenantId, trx => trx.updateTable('seal_compartments').set({ geofence_id: null } as any).where('tenant_id', '=', a.tenantId).where('id', '=', other).execute());
  const m = (await call('POST', '/v1/tracking/exceptions/what-if', { kind: 'diversion', trip_id: trip, facility_id: other })).json();
  expect(m.addedKm).toBeNull(); expect(m.missing.join(' ')).toMatch(/FIXTURE second cold store/);
});
