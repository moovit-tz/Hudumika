import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Acceptance D + E: dock bookings across HuduFreight and SEAL.
// FIXTURES: a disposable tenant with a facility "FIXTURE dock yard" (Africa/Dar_es_Salaam, UTC+3),
// four dock doors, one vehicle and one trip. Nothing here is a real truck or booking.

let a: TestTenant, b: TestTenant;
let fac: string, d1: string, d2: string, d3: string, dReefer: string, dBlocked: string, trip: string, vehicle: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any, t = a) => (await app()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);       // the day after tomorrow
const next = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const at = (d: string, hm: string) => `${d}T${hm}:00+03:00`;
const bookBody = (o: Record<string, unknown>) => ({ request_key: randomUUID(), facility_id: fac, direction: 'INBOUND', ...o });

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  await grantStandaloneProduct(a.tenantId, 'seal'); await grantStandaloneProduct(b.tenantId, 'seal');
  // HuduFreight through the tenant's own app switch (the same mechanism admins use), as cargo-damage-claims.test.ts does.
  for (const t of [a, b]) await dbPlatform.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { tracking: true, 'tracking.warehouse': true } }) as any })
    .onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings: JSON.stringify({ 'enabled-apps': { tracking: true, 'tracking.warehouse': true } }) as any })).execute();
  const r = await call('POST', '/v1/seal/compartments', { code: 'DK-1', name: 'FIXTURE dock yard', warehouseType: 'standard_warehouse' });
  expect(r.statusCode, r.body).toBe(200); fac = r.json().id;
  await withTenant(a.tenantId, async trx => {
    const zone = (await trx.insertInto('seal_zones').values({ tenant_id: a.tenantId, compartment_id: fac, code: 'DOCKS', name: 'FIXTURE docks' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const door = async (code: string, extra: Record<string, unknown> = {}) => (await trx.insertInto('seal_locations').values({ tenant_id: a.tenantId, compartment_id: fac, zone_id: zone, code, location_type: 'dock', ...extra } as any).returning('id').executeTakeFirstOrThrow()).id;
    d1 = await door('D1', { sort_order: 1 }); d2 = await door('D2', { sort_order: 2 }); d3 = await door('D3', { sort_order: 3 });
    dReefer = await door('R1', { sort_order: 4, reefer_power: true });
    dBlocked = await door('X1', { sort_order: 5, blocked_reason: 'FIXTURE leveller broken', blocked_since: new Date() });
    vehicle = (await trx.insertInto('vehicles').values({ tenant_id: a.tenantId, name: 'FIXTURE truck', plate_number: 'T 123 FIX', device_id: `fx-${randomUUID().slice(0, 8)}` } as any).returning('id').executeTakeFirstOrThrow()).id;
    trip = (await trx.insertInto('trips').values({ tenant_id: a.tenantId, vehicle_id: vehicle, origin: 'FIXTURE origin', destination: 'FIXTURE dock yard', status: 'PLANNED', requires_reefer: false } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, async trx => {
    await sql`delete from seal_appointments where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from warehouse_dock_appointments where tenant_id = ${a.tenantId}`.execute(trx);  // revisions cascade
    await sql`delete from trips where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from vehicles where tenant_id = ${a.tenantId}`.execute(trx);
  });
  if (a) await a.cleanup(); if (b) await b.cleanup();
}, 120000);

let first: any;
it('books a door once, even when the request is retried', async () => {
  const body = bookBody({ door_id: d1, start: at(day, '08:00'), end: at(day, '10:00'), trip_id: trip, reference: 'FIXTURE inbound 1' });
  const r1 = await call('POST', '/v1/tracking/dock/appointments', body); expect(r1.statusCode, r1.body).toBe(201);
  const r2 = await call('POST', '/v1/tracking/dock/appointments', body); expect(r2.statusCode).toBe(200);
  expect(r2.json().appointment.id).toBe(r1.json().appointment.id);
  first = r1.json().appointment;
  expect(first.vehicle_id).toBe(vehicle);   // taken from the trip
});

it('lets exactly one of two concurrent bookings of the same door and interval win', async () => {
  const [x, y] = await Promise.all([
    call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d2, start: at(day, '12:00'), end: at(day, '13:00') })),
    call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d2, start: at(day, '12:30'), end: at(day, '13:30') })),
  ]);
  expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
  const lost = x.statusCode === 409 ? x : y;
  expect(lost.json().details.code).toBe('door_conflict');
  expect(lost.json().details.alternatives.length).toBeGreaterThan(0);   // what IS possible
});

it('allows adjacent intervals and shows an overnight booking on both days', async () => {
  expect((await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d1, start: at(day, '10:00'), end: at(day, '11:00') }))).statusCode).toBe(201);
  expect((await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d1, start: at(day, '07:00'), end: at(day, '08:00') }))).statusCode).toBe(201);
  const night = await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d3, start: at(day, '23:00'), end: at(next, '02:00'), reference: 'FIXTURE overnight' }));
  expect(night.statusCode, night.body).toBe(201);
  const s1 = (await call('GET', `/v1/tracking/dock/schedule?facility=${fac}&date=${day}`)).json();
  const s2 = (await call('GET', `/v1/tracking/dock/schedule?facility=${fac}&date=${next}`)).json();
  expect(s1.bookings.some((x: any) => x.reference === 'FIXTURE overnight')).toBe(true);
  expect(s2.bookings.some((x: any) => x.reference === 'FIXTURE overnight')).toBe(true);
  expect(s1.facility.timezone).toBe('Africa/Dar_es_Salaam');
  expect(new Date(s1.dayStart).toISOString()).toBe(new Date(`${day}T00:00:00+03:00`).toISOString());
});

it('refuses closures, blocked doors and doors without reefer power', async () => {
  const c = await call('POST', '/v1/seal/dock/closures', { compartment_id: fac, starts_at: at(day, '14:00'), ends_at: at(day, '15:00'), reason: 'FIXTURE fire drill' });
  expect(c.statusCode, c.body).toBe(201);
  const closed = await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d2, start: at(day, '14:30'), end: at(day, '15:30') }));
  expect(closed.statusCode).toBe(409); expect(closed.json().details.code).toBe('closed');
  const blocked = await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: dBlocked, start: at(day, '16:00'), end: at(day, '17:00') }));
  expect(blocked.statusCode).toBe(409); expect(blocked.json().error).toMatch(/blocked/);
  const noPower = await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: d2, start: at(day, '16:00'), end: at(day, '17:00'), requires_reefer: true }));
  expect(noPower.statusCode).toBe(409); expect(noPower.json().error).toMatch(/reefer/);
  expect((await call('POST', '/v1/tracking/dock/appointments', bookBody({ door_id: dReefer, start: at(day, '16:00'), end: at(day, '17:00'), requires_reefer: true }))).statusCode).toBe(201);
});

it('moves with an audit trail, rejects a stale edit and treats a repeated move as done', async () => {
  const stale = await call('POST', `/v1/tracking/dock/appointments/${first.id}/move`, { expected_revision: 99, door_id: d2, start: at(day, '18:00'), end: at(day, '20:00'), reason: 'FIXTURE test' });
  expect(stale.statusCode).toBe(409); expect(stale.json().details.code).toBe('stale');
  const body = { expected_revision: 1, door_id: d2, start: at(day, '18:00'), end: at(day, '20:00'), reason: 'FIXTURE truck late' };
  const m1 = await call('POST', `/v1/tracking/dock/appointments/${first.id}/move`, body); expect(m1.statusCode, m1.body).toBe(200);
  expect(m1.json().appointment.revision).toBe(2);
  const m2 = await call('POST', `/v1/tracking/dock/appointments/${first.id}/move`, body); expect(m2.statusCode).toBe(200);
  expect(m2.json().replayed).toBe(true);
  const detail = (await call('GET', `/v1/tracking/dock/appointments/${first.id}`)).json();
  expect(detail.revisions.map((r: any) => r.action)).toEqual(['created', 'moved']);
  expect(detail.revisions[1].reason).toBe('FIXTURE truck late');
  expect(detail.appointment.original_door_location_id).toBe(d1);   // the original plan is kept
});

it('links an existing gate visit to the booking without creating anything new, and keeps a walk-in valid with no door', async () => {
  const before = Number((await withTenant(a.tenantId, trx => sql<{ n: number }>`select (select count(*) from seal_appointments) + (select count(*) from warehouse_dock_appointments) + (select count(*) from trips) as n`.execute(trx))).rows[0].n);
  const gv = await call('POST', '/v1/seal/appointments', { compartmentId: fac, appointmentType: 'INBOUND', scheduledAt: at(day, '18:00'), vehiclePlate: 'T 123 FIX', reference: 'FIXTURE gate visit' });
  expect(gv.statusCode, gv.body).toBe(200);
  const visit = gv.json().id;
  const sug = (await call('GET', `/v1/seal/appointments/${visit}/link-suggestions`)).json().suggestions;
  expect(sug[0].appointmentId).toBe(first.id);
  expect(sug[0].reasons.join(' ')).toMatch(/not proof on its own/);   // a plate match is only a hint
  const link = await call('POST', `/v1/seal/appointments/${visit}/link`, { dock_appointment_id: first.id }); expect(link.statusCode, link.body).toBe(200);
  expect(link.json().gateVisit.trip_id).toBe(trip);
  expect((await call('POST', `/v1/seal/appointments/${visit}/link`, { dock_appointment_id: first.id })).json().replayed).toBe(true);
  const after = Number((await withTenant(a.tenantId, trx => sql<{ n: number }>`select (select count(*) from seal_appointments) + (select count(*) from warehouse_dock_appointments) + (select count(*) from trips) as n`.execute(trx))).rows[0].n);
  expect(after).toBe(before + 1);   // only the gate visit we created; no extra booking or trip

  const walk = await call('POST', '/v1/seal/appointments/walk-in', { compartment_id: fac, appointment_type: 'OUTBOUND', vehicle_plate: 't 999 wlk' });
  expect(walk.statusCode, walk.body).toBe(201);
  expect(walk.json().visit.arrived_at).toBeTruthy(); expect(walk.json().visit.dock_appointment_id).toBeNull();
  const sched = (await call('GET', `/v1/tracking/dock/schedule?facility=${fac}&date=${new Date().toISOString().slice(0, 10)}`)).json();
  expect(sched.onSite.some((v: any) => v.id === walk.json().visit.id)).toBe(true);
  expect(sched.measures.waitingTrucks).toBeGreaterThanOrEqual(1);

  // Physical events: each once, in order; booking ≠ arrival.
  expect((await call('GET', `/v1/seal/appointments/${visit}`)).json().arrived_at).toBeNull();
  const ev = (event: string, extra: Record<string, unknown> = {}) => call('POST', `/v1/seal/appointments/${visit}/events`, { event, ...extra });
  expect((await ev('dock')).statusCode).toBe(409);                     // not arrived yet
  expect((await ev('arrive')).statusCode).toBe(200);
  const docked = await ev('dock'); expect(docked.statusCode, docked.body).toBe(200);
  expect(docked.json().visit.dock_location_id).toBe(d2);               // the booked (moved) door
  expect((await ev('dock')).json().replayed).toBe(true);
  expect((await ev('depart')).statusCode).toBe(409);                   // still on the door
  const rel = await call('POST', `/v1/tracking/dock/appointments/${first.id}/release`, { expected_revision: 2 });
  expect(rel.statusCode).toBe(409);                                    // can't free a door with a truck on it
  expect((await ev('start_handling')).statusCode).toBe(200);
  expect((await ev('finish_handling')).statusCode).toBe(200);
  expect((await ev('undock')).statusCode).toBe(200);
  expect((await ev('depart')).statusCode).toBe(200);
  expect((await call('POST', `/v1/tracking/dock/appointments/${first.id}/release`, { expected_revision: 2 })).statusCode).toBe(200);
  const tl = (await call('GET', `/v1/seal/appointments/${visit}/timeline`)).json();
  expect(tl.revisions.map((r: any) => r.action)).toEqual(['created', 'moved', 'linked', 'released']);
  expect(tl.visit.arrived_at && tl.visit.docked_at && tl.visit.undocked_at && tl.visit.gate_out_at).toBeTruthy();
});

it('keeps other tenants out', async () => {
  expect((await call('GET', `/v1/tracking/dock/schedule?facility=${fac}&date=${day}`, undefined, b)).statusCode).toBe(404);
  expect((await call('GET', `/v1/tracking/dock/appointments/${first.id}`, undefined, b)).statusCode).toBe(404);
  const own = await call('POST', '/v1/seal/compartments', { code: 'DK-B', name: 'FIXTURE other', warehouseType: 'standard_warehouse' }, b);
  const gv = await call('POST', '/v1/seal/appointments', { compartmentId: own.json().id, appointmentType: 'INBOUND', scheduledAt: at(day, '09:00') }, b);
  expect((await call('POST', `/v1/seal/appointments/${gv.json().id}/link`, { dock_appointment_id: first.id }, b)).statusCode).toBe(404);
  expect((await call('POST', '/v1/tracking/dock/appointments', { ...bookBody({ door_id: d1, start: at(day, '20:00'), end: at(day, '21:00') }), facility_id: fac }, b)).statusCode).toBe(404);
  await withTenant(b.tenantId, trx => sql`delete from seal_appointments where tenant_id = ${b.tenantId}`.execute(trx));
});
