import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Acceptance F + G. FIXTURES: one run with four drop-offs in Dar es Salaam ("FIXTURE …"), a driver
// with a fixture phone number and NO SMS provider configured for this disposable tenant, so the
// send fails honestly and nothing reaches a real phone.

let a: TestTenant, b: TestTenant;
let trip: string, vehicle: string, driver: string;
const stops: string[] = [];
const app = () => getApp();
const call = async (method: any, url: string, payload?: any, t = a) => (await app()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const anon = async (method: any, url: string, payload?: any) => (await app()).inject({ method, url, ...(payload !== undefined ? { payload } : {}) });
const h = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
const D = '/v1/tracking/dispatch';

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  for (const t of [a, b]) await withTenant(t.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { tracking: true } }) as any }).execute());
  await withTenant(a.tenantId, async trx => {
    vehicle = (await trx.insertInto('vehicles').values({ tenant_id: a.tenantId, name: 'FIXTURE van', plate_number: 'T 1 FIX', device_id: `fx-${randomUUID().slice(0, 8)}`, payload_capacity_kg: 1000 } as any).returning('id').executeTakeFirstOrThrow()).id;
    driver = (await trx.insertInto('drivers').values({ tenant_id: a.tenantId, name: 'FIXTURE driver', phone: '+255700000999' } as any).returning('id').executeTakeFirstOrThrow()).id;
    trip = (await trx.insertInto('trips').values({ tenant_id: a.tenantId, vehicle_id: vehicle, driver_id: driver, status: 'IN_PROGRESS', scheduled_start: new Date(), actual_start: new Date(),
      depot_latitude: -6.8161, depot_longitude: 39.2803 } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  // Four stops ~2–6 km apart; the third has a tight window that only an early position can meet.
  const mk = async (addr: string, lat: number, lng: number, end: string, weight: number) => {
    const r = await call('POST', `${D}/stops`, { trip_id: trip, address: `FIXTURE ${addr}`, latitude: lat, longitude: lng, window_start: h(-1), window_end: end, weight_kg: weight, parcels: 2, pod_required: 'signature', instructions: 'FIXTURE ring the bell' });
    expect(r.statusCode, r.body).toBe(201); stops.push(r.json().stop.id);
  };
  await mk('Kariakoo', -6.8190, 39.2730, h(6), 100);
  await mk('Upanga', -6.8040, 39.2870, h(6), 100);
  await mk('Mikocheni', -6.7650, 39.2480, h(0.6), 100);   // tight window
  await mk('Kinondoni', -6.7900, 39.2600, h(6), 100);
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, async trx => {
    await sql`delete from driver_itinerary_links where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from trip_stops where tenant_id = ${a.tenantId}`.execute(trx);      // attempts cascade
    // trip_itinerary_revisions is append-only; it goes with its trip through the FK cascade.
    await sql`delete from trips where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from drivers where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from vehicles where tenant_id = ${a.tenantId}`.execute(trx);
  });
  if (a) await a.cleanup(); if (b) await b.cleanup();
}, 120000);

let token: string;
it('publishes revision 1 and the driver sees it; preview is read-only; SMS failure is recorded, not hidden', async () => {
  const board = (await call('GET', `${D}/board`)).json();
  const run = board.runs.find((x: any) => x.trip.id === trip);
  expect(run.eta.method).toMatch(/No live traffic/);
  const pub = await call('POST', `${D}/trips/${trip}/publish`, { expected_plan_version: run.trip.plan_version, reason: 'FIXTURE morning plan' });
  expect(pub.statusCode, pub.body).toBe(200); expect(pub.json().revision.revision).toBe(1);
  const send = await call('POST', `${D}/trips/${trip}/send-link`);
  expect(send.statusCode, send.body).toBe(200);
  expect(send.json().link.send_status).toBe('failed');                 // no provider for this tenant: honest failure
  expect(send.json().link.send_error).toBeTruthy();
  token = send.json().url.split('/').pop();
  const dv = await anon('GET', `/v1/driver-itinerary/${token}`);
  expect(dv.statusCode, dv.body).toBe(200);
  expect(dv.json().stops.map((s: any) => s.id)).toEqual(stops);
  expect(dv.json().stops[0].allowedActions).toEqual(['arrive', 'deliver', 'fail']);
  const pv = (await call('GET', `${D}/trips/${trip}/driver-preview`)).json();
  expect(pv.view.readOnly).toBe(true); expect(pv.view.stops[0].allowedActions).toEqual([]);
  expect(pv.links[0].first_opened_at).toBeTruthy();                      // evidence: the driver opened it
  expect(pv.links[0].acknowledged_at).toBeNull();                        // and has not acknowledged
});

it('delivers stop 1, then evaluating a reorder changes nothing; committing keeps finished stops first and does not change the driver view until published', async () => {
  const d1 = await anon('POST', `/v1/driver-itinerary/${token}/stops/${stops[0]}`, { action: 'deliver', received_by_name: 'FIXTURE recipient' });
  expect(d1.statusCode, d1.body).toBe(200);
  const before = (await call('GET', `${D}/board`)).json().runs.find((x: any) => x.trip.id === trip);
  const order = [stops[0], stops[2], stops[1], stops[3]];                // bring the tight-window stop forward
  const ev = await call('POST', `${D}/trips/${trip}/evaluate`, { order });
  expect(ev.statusCode, ev.body).toBe(200);
  const tight = ev.json().changes.find((c: any) => c.stopId === stops[2]);
  expect(tight.afterEta < tight.beforeEta).toBe(true);
  expect(ev.json().fuel.basis).toMatch(/Not shown/);                    // no consumption configured
  expect((await call('GET', `${D}/board`)).json().runs.find((x: any) => x.trip.id === trip).trip.plan_version).toBe(before.trip.plan_version); // evaluate saved nothing
  // Moving a finished stop is refused.
  expect((await call('POST', `${D}/trips/${trip}/order`, { expected_plan_version: before.trip.plan_version, order: [stops[2], stops[0], stops[1], stops[3]] })).statusCode).toBe(400);
  const ok = await call('POST', `${D}/trips/${trip}/order`, { expected_plan_version: before.trip.plan_version, order });
  expect(ok.statusCode, ok.body).toBe(200);
  const stale = await call('POST', `${D}/trips/${trip}/order`, { expected_plan_version: before.trip.plan_version, order: [stops[0], stops[3], stops[2], stops[1]] });
  expect(stale.statusCode).toBe(409);
  // Driver still sees revision 1 order until a new revision is published.
  expect((await anon('GET', `/v1/driver-itinerary/${token}`)).json().stops.map((s: any) => s.id)).toEqual(stops);
  const pv = (await call('GET', `${D}/trips/${trip}/driver-preview`)).json();
  expect(pv.view.revision).toBe(1);
  const board = (await call('GET', `${D}/board`)).json().runs.find((x: any) => x.trip.id === trip);
  expect(board.unpublishedChanges).toBe(true);
  const pub2 = await call('POST', `${D}/trips/${trip}/publish`, { expected_plan_version: board.trip.plan_version, reason: 'FIXTURE tight window first' });
  expect(pub2.json().revision.revision).toBe(2);
  const old = (await anon('GET', `/v1/driver-itinerary/${token}`)).json();
  expect(old.revision).toBe(1); expect(old.isLatest).toBe(false); expect(old.latestRevision).toBe(2);
  const pv2 = (await call('GET', `${D}/trips/${trip}/driver-preview`)).json();
  expect(pv2.driverBehind).toBe(true);                                   // dispatcher can see the driver is on an older revision
});

it('the dispatcher preview cannot acknowledge for the driver; the driver can', async () => {
  // There is no acknowledge route for dispatchers at all; the only one takes the driver's token.
  expect((await call('POST', `${D}/trips/${trip}/acknowledge`)).statusCode).toBe(404);
  const ack = await anon('POST', `/v1/driver-itinerary/${token}/ack`);
  expect(ack.statusCode).toBe(200); expect(ack.json().revision).toBe(1);
});

it('a failed drop and a later successful reattempt keep both attempts and one completed obligation', async () => {
  const fail = await anon('POST', `/v1/driver-itinerary/${token}/stops/${stops[1]}`, { action: 'fail', failure_reason: 'recipient_absent', notes: 'FIXTURE nobody home' });
  expect(fail.statusCode, fail.body).toBe(200);
  const queue = (await call('GET', `${D}/board`)).json().failed;
  expect(queue.some((s: any) => s.id === stops[1] && s.lastFailure.failure_reason === 'recipient_absent')).toBe(true);
  expect((await call('POST', `${D}/stops/${stops[1]}/recover`, { action: 'reattempt' })).statusCode).toBe(200);
  expect((await anon('POST', `/v1/driver-itinerary/${token}/stops/${stops[1]}`, { action: 'deliver' })).statusCode).toBe(400);   // signature required
  expect((await anon('POST', `/v1/driver-itinerary/${token}/stops/${stops[1]}`, { action: 'deliver', received_by_name: 'FIXTURE neighbour' })).statusCode).toBe(200);
  const again = await anon('POST', `/v1/driver-itinerary/${token}/stops/${stops[1]}`, { action: 'deliver', received_by_name: 'FIXTURE neighbour' });
  expect(again.statusCode).toBe(200); expect(again.json().replayed).toBe(true);
  const att = (await call('GET', `${D}/stops/${stops[1]}/attempts`)).json().attempts;
  expect(att.map((x: any) => x.outcome)).toEqual(['failed', 'delivered']);
  // The database itself refuses a second success for the same obligation.
  await expect_rejects(withTenant(a.tenantId, trx => sql`insert into trip_stop_attempts (tenant_id, stop_id, attempt_no, outcome) values (${a.tenantId}, ${stops[1]}, 9, 'delivered')`.execute(trx)));
});

it('keeps other tenants and other runs out', async () => {
  expect((await call('GET', `${D}/trips/${trip}/driver-preview`, undefined, b)).statusCode).toBe(404);
  expect((await call('POST', `${D}/trips/${trip}/evaluate`, { order: stops }, b)).statusCode).toBe(404);
  const other = await call('POST', `${D}/stops`, { address: 'FIXTURE queued elsewhere' });
  expect(other.statusCode).toBe(201);
  expect((await anon('POST', `/v1/driver-itinerary/${token}/stops/${other.json().stop.id}`, { action: 'arrive' })).statusCode).toBe(404);   // not on this run
  expect((await anon('GET', '/v1/driver-itinerary/not-a-real-token-at-all-xxxxx')).statusCode).toBe(404);
});

async function expect_rejects(p: Promise<unknown>) { let threw = false; try { await p; } catch { threw = true; } expect(threw).toBe(true); }
