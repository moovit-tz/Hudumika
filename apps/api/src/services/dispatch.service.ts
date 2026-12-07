import { createHash, randomBytes } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { estimateRun, telemetryState, type DriverItineraryView, type DriverStopView, type EtaAssumptions, type EtaRunResult } from '@hudumika/types';
import { operatingDay, operatingTimezone } from './hudufreight-ops.service.js';
import { SmsService } from './sms.service.js';

/**
 * Last-mile dispatch execution (migration 957). The working plan is trip_stops; what a driver
 * follows is the latest PUBLISHED trip_itinerary_revisions snapshot. Reordering is evaluate
 * (read-only before/after) then commit (checks plan_version); neither publishes. Attempts are
 * append-only and an obligation can be delivered once.
 */
type Trx = Transaction<Database>;
export class DispatchError extends Error { constructor(public statusCode: number, message: string, public details?: unknown) { super(message); } }
const OPEN_TRIP = ['PLANNED', 'IN_PROGRESS'];
const DONE_STOP = ['delivered', 'returned', 'cancelled'];
const num = (v: unknown) => (v == null ? null : Number(v));
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export async function assumptions(trx: Trx, tenantId: string): Promise<EtaAssumptions & { fuelLitresPer100km: number | null; fuelPricePerLitre: number | null; currency: string | null }> {
  const s = await trx.selectFrom('dispatch_settings').selectAll().where('tenant_id', '=', tenantId).executeTakeFirst();
  return { averageSpeedKmh: Number(s?.average_speed_kmh ?? 35), roadFactor: Number(s?.road_factor ?? 1.3), serviceMinutes: Number(s?.service_minutes ?? 10),
    fuelLitresPer100km: num(s?.fuel_litres_per_100km), fuelPricePerLitre: num(s?.fuel_price_per_litre), currency: s?.currency ?? null };
}

async function tripRow(trx: Trx, tenantId: string, id: string, lock = false) {
  const t = await trx.selectFrom('trips').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).$if(lock, q => q.forUpdate()).executeTakeFirst();
  if (!t) throw new DispatchError(404, 'Trip not found');
  return t;
}
async function stopsOf(trx: Trx, tenantId: string, tripId: string) {
  return trx.selectFrom('trip_stops').selectAll().where('tenant_id', '=', tenantId).where('trip_id', '=', tripId).orderBy('sequence').execute();
}
type StopRow = Awaited<ReturnType<typeof stopsOf>>[number];

/** Where the run is estimated from: a fresh vehicle position, the last finished stop, or the planned start. */
async function anchorFor(trx: Trx, tenantId: string, trip: Awaited<ReturnType<typeof tripRow>>, stops: StopRow[]) {
  const pos = (await sql<{ latitude: number; longitude: number; speed: number | null; recorded_at: Date }>`
    SELECT latitude, longitude, speed, recorded_at FROM vehicle_positions WHERE tenant_id = ${tenantId} AND vehicle_id = ${trip.vehicle_id}
    ORDER BY recorded_at DESC LIMIT 1`.execute(trx)).rows[0];
  if (pos && telemetryState(pos) !== 'stale') return { lat: Number(pos.latitude), lng: Number(pos.longitude), at: new Date().toISOString(), label: `Vehicle position reported ${new Date(pos.recorded_at).toISOString()}` };
  const done = [...stops].reverse().find(s => s.completed_at && s.latitude != null);
  if (done) return { lat: Number(done.latitude), lng: Number(done.longitude), at: new Date(Math.max(Date.now(), +new Date(done.completed_at!))).toISOString(), label: `Last finished stop (${done.address})` };
  const start = trip.actual_start ?? trip.scheduled_start ?? new Date();
  const depot = trip.depot_latitude != null ? { lat: Number(trip.depot_latitude), lng: Number(trip.depot_longitude) } : null;
  return { lat: depot?.lat ?? null, lng: depot?.lng ?? null, at: new Date(Math.max(Date.now(), +new Date(start))).toISOString(), label: depot ? 'Depot at the planned start' : 'Planned start (no depot or vehicle position recorded)' };
}

async function estimateFor(trx: Trx, tenantId: string, trip: Awaited<ReturnType<typeof tripRow>>, order: StopRow[], allStops: StopRow[]): Promise<EtaRunResult> {
  const a = await assumptions(trx, tenantId);
  return estimateRun({
    anchor: await anchorFor(trx, tenantId, trip, allStops),
    stops: order.map(s => ({ id: s.id, latitude: num(s.latitude), longitude: num(s.longitude), windowStart: s.window_start?.toISOString() ?? null, windowEnd: s.window_end?.toISOString() ?? null })),
    depot: trip.depot_latitude != null ? { lat: Number(trip.depot_latitude), lng: Number(trip.depot_longitude) } : null,
    assumptions: a,
  });
}

/** Load check: remaining measured weight against the vehicle's rated payload, when both are known. */
async function capacityProblem(trx: Trx, tenantId: string, trip: Awaited<ReturnType<typeof tripRow>>, stops: { kind: string; status: string; weight_kg: unknown }[]) {
  const v = await trx.selectFrom('vehicles').select(['payload_capacity_kg', 'name']).where('tenant_id', '=', tenantId).where('id', '=', trip.vehicle_id).executeTakeFirst();
  const remaining = stops.filter(s => s.kind === 'drop' && !DONE_STOP.includes(s.status) && s.status !== 'failed');
  if (!v?.payload_capacity_kg || remaining.some(s => s.weight_kg == null)) return null;   // unknown ⇒ not checked (and said so in the UI)
  const kg = remaining.reduce((t, s) => t + Number(s.weight_kg), 0);
  return kg > Number(v.payload_capacity_kg) ? `${kg.toLocaleString()} kg on board exceeds ${v.name}'s rated payload of ${Number(v.payload_capacity_kg).toLocaleString()} kg` : null;
}

function mapStop(s: StopRow) {
  return { ...s, latitude: num(s.latitude), longitude: num(s.longitude), weight_kg: num(s.weight_kg) };
}

// ── Board ────────────────────────────────────────────────────────────────────────────
export async function board(trx: Trx, tenantId: string, date?: string) {
  const day = await operatingDay(trx, tenantId, date);
  const trips = await trx.selectFrom('trips as t')
    .leftJoin('drivers as d', join => join.onRef('d.id', '=', 't.driver_id').on('d.tenant_id', '=', tenantId))
    .leftJoin('vehicles as v', join => join.onRef('v.id', '=', 't.vehicle_id').on('v.tenant_id', '=', tenantId))
    .selectAll('t').select(['d.name as driver_name', 'd.phone as driver_phone', 'v.name as vehicle_name', 'v.plate_number', 'v.payload_capacity_kg'])
    .where('t.tenant_id', '=', tenantId).where('t.status', '!=', 'CANCELLED')
    .where(eb => eb.or([
      eb.and([eb('t.scheduled_start', '>=', day.start), eb('t.scheduled_start', '<', day.end)]),
      eb('t.status', '=', 'IN_PROGRESS'),
      eb.and([eb('t.actual_end', '>=', day.start), eb('t.actual_end', '<', day.end)]),
    ])).orderBy('t.scheduled_start').execute();
  const runs = [];
  for (const t of trips) {
    const stops = await stopsOf(trx, tenantId, t.id);
    const remaining = stops.filter(s => !DONE_STOP.includes(s.status) && s.status !== 'failed');
    const eta = await estimateFor(trx, tenantId, t as any, remaining, stops);
    const pos = (await sql<{ latitude: number; longitude: number; speed: number | null; recorded_at: Date }>`
      SELECT latitude, longitude, speed, recorded_at FROM vehicle_positions WHERE tenant_id = ${tenantId} AND vehicle_id = ${t.vehicle_id} ORDER BY recorded_at DESC LIMIT 1`.execute(trx)).rows[0] ?? null;
    const link = await latestLink(trx, tenantId, t.id);
    runs.push({
      trip: { id: t.id, status: t.status, origin: t.origin, destination: t.destination, scheduled_start: t.scheduled_start, plan_version: t.plan_version, published_revision: t.published_revision,
        driver_id: t.driver_id, driver_name: t.driver_name, has_driver_phone: !!t.driver_phone, vehicle_id: t.vehicle_id, vehicle_name: t.vehicle_name, plate_number: t.plate_number,
        payload_capacity_kg: num(t.payload_capacity_kg), requires_reefer: t.requires_reefer },
      position: pos ? { latitude: Number(pos.latitude), longitude: Number(pos.longitude), recorded_at: pos.recorded_at, state: telemetryState(pos) } : null,
      stops: stops.map(mapStop), eta,
      counts: { total: stops.length, delivered: stops.filter(s => s.status === 'delivered').length, failed: stops.filter(s => s.status === 'failed').length, remaining: remaining.length },
      capacityProblem: await capacityProblem(trx, tenantId, t as any, stops),
      // Only meaningful once something was published; a never-published run is simply 'not published'.
      unpublishedChanges: t.published_revision > 0 && t.plan_version !== (await publishedPlanVersion(trx, tenantId, t.id)),
      driverLink: link,
    });
  }
  const unassigned = await trx.selectFrom('trip_stops').selectAll().where('tenant_id', '=', tenantId).where('trip_id', 'is', null).where('status', '=', 'pending').orderBy('window_start').execute();
  const failed = await trx.selectFrom('trip_stops as s').leftJoin('trips as t', join => join.onRef('t.id', '=', 's.trip_id').on('t.tenant_id', '=', tenantId))
    .selectAll('s').select(['t.driver_id']).where('s.tenant_id', '=', tenantId).where('s.status', '=', 'failed').orderBy('s.updated_at', 'desc').execute();
  const lastFailure = failed.length ? await trx.selectFrom('trip_stop_attempts').select(['stop_id', 'failure_reason', 'notes', 'recorded_at', 'attempt_no'])
    .where('tenant_id', '=', tenantId).where('stop_id', 'in', failed.map(f => f.id)).where('outcome', '=', 'failed').orderBy('recorded_at', 'desc').execute() : [];
  return {
    asOf: new Date().toISOString(), timezone: day.timezone, date: day.localDate, assumptions: await assumptions(trx, tenantId), runs,
    unassigned: unassigned.map(mapStop),
    failed: failed.map(f => ({ ...mapStop(f as any), lastFailure: lastFailure.find(x => x.stop_id === f.id) ?? null })),
  };
}

async function publishedPlanVersion(trx: Trx, tenantId: string, tripId: string) {
  const r = await trx.selectFrom('trip_itinerary_revisions').select('plan_version').where('tenant_id', '=', tenantId).where('trip_id', '=', tripId).orderBy('revision', 'desc').limit(1).executeTakeFirst();
  return r?.plan_version ?? 0;
}

async function latestLink(trx: Trx, tenantId: string, tripId: string) {
  const l = await trx.selectFrom('driver_itinerary_links as l').leftJoin('sms_messages as m', join => join.onRef('m.id', '=', 'l.sms_message_id').on('m.tenant_id', '=', tenantId))
    .select(['l.id', 'l.revision', 'l.channel', 'l.send_status', 'l.send_error', 'l.send_attempts', 'l.first_opened_at', 'l.last_opened_at', 'l.acknowledged_at', 'l.created_at', 'm.status as provider_status'])
    .where('l.tenant_id', '=', tenantId).where('l.trip_id', '=', tripId).orderBy('l.created_at', 'desc').limit(1).executeTakeFirst();
  return l ?? null;
}

// ── Stops and assignment ─────────────────────────────────────────────────────────────
export async function createStop(trx: Trx, tenantId: string, actorId: string, b: {
  tripId?: string | null; kind?: 'pickup' | 'drop'; customerId?: string | null; contactName?: string | null; contactPhone?: string | null; address: string;
  latitude?: number | null; longitude?: number | null; windowStart?: string | null; windowEnd?: string | null; instructions?: string | null;
  handling?: string[]; podRequired?: 'none' | 'signature' | 'photo' | 'signature_and_photo'; parcels?: number | null; weightKg?: number | null; reference?: string | null;
}) {
  if (b.customerId && !await trx.selectFrom('customers').select('id').where('tenant_id', '=', tenantId).where('id', '=', b.customerId).executeTakeFirst()) throw new DispatchError(400, 'Choose a customer in this workspace');
  let sequence: number | null = null;
  if (b.tripId) {
    const t = await tripRow(trx, tenantId, b.tripId, true);
    if (!OPEN_TRIP.includes(t.status)) throw new DispatchError(409, 'That trip is closed');
    sequence = Number((await trx.selectFrom('trip_stops').select(sql<number>`coalesce(max(sequence),0)+1`.as('n')).where('tenant_id', '=', tenantId).where('trip_id', '=', b.tripId).executeTakeFirstOrThrow()).n);
    await trx.updateTable('trips').set({ plan_version: t.plan_version + 1, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', t.id).execute();
  }
  return trx.insertInto('trip_stops').values({
    tenant_id: tenantId, trip_id: b.tripId ?? null, sequence, kind: b.kind ?? 'drop', customer_id: b.customerId ?? null, contact_name: b.contactName ?? null, contact_phone: b.contactPhone ?? null,
    address: b.address, latitude: b.latitude ?? null, longitude: b.longitude ?? null, window_start: b.windowStart ? new Date(b.windowStart) : null, window_end: b.windowEnd ? new Date(b.windowEnd) : null,
    instructions: b.instructions ?? null, handling: b.handling ?? [], pod_required: b.podRequired ?? 'none', parcels: b.parcels ?? null, weight_kg: b.weightKg ?? null, reference: b.reference ?? null, created_by: actorId,
  } as any).returningAll().executeTakeFirstOrThrow();
}

/** Put a queued (or failed-and-recovered) stop on a run, at the end or a given position among remaining stops. */
export async function assign(trx: Trx, tenantId: string, stopId: string, b: { tripId: string; expectedPlanVersion: number; position?: number | null }) {
  const t = await tripRow(trx, tenantId, b.tripId, true);
  if (!OPEN_TRIP.includes(t.status)) throw new DispatchError(409, 'That trip is closed');
  if (t.plan_version !== b.expectedPlanVersion) throw new DispatchError(409, 'The run changed since you opened it. Review it and try again.', { code: 'stale', planVersion: t.plan_version });
  const s = await trx.selectFrom('trip_stops').selectAll().where('tenant_id', '=', tenantId).where('id', '=', stopId).forUpdate().executeTakeFirst();
  if (!s) throw new DispatchError(404, 'Stop not found');
  if (s.trip_id === b.tripId) return { stop: s, replayed: true };
  if (s.trip_id) throw new DispatchError(409, 'That stop is already on another run');
  if (s.status !== 'pending') throw new DispatchError(409, `A ${s.status} stop can't be assigned`);
  const stops = await stopsOf(trx, tenantId, b.tripId);
  const problem = await capacityProblem(trx, tenantId, t, [...stops, s]);
  if (problem) throw new DispatchError(409, problem, { code: 'capacity' });
  const firstOpen = stops.findIndex(x => !DONE_STOP.includes(x.status) && x.status !== 'failed');
  const fixed = firstOpen === -1 ? stops.length : firstOpen;
  const pos = Math.max(fixed, Math.min(stops.length, b.position ?? stops.length));
  const order = [...stops.slice(0, pos).map(x => x.id), s.id, ...stops.slice(pos).map(x => x.id)];
  await trx.updateTable('trip_stops').set({ trip_id: b.tripId, sequence: 0, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', s.id).execute();
  await resequence(trx, tenantId, order);
  await trx.updateTable('trips').set({ plan_version: t.plan_version + 1, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', t.id).execute();
  return { stop: await trx.selectFrom('trip_stops').selectAll().where('id', '=', s.id).executeTakeFirstOrThrow(), replayed: false };
}

async function resequence(trx: Trx, tenantId: string, order: string[]) {
  // The (trip_id, sequence) unique constraint is deferred, so intermediate duplicates are fine.
  for (let i = 0; i < order.length; i++) await trx.updateTable('trip_stops').set({ sequence: i + 1, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', order[i]).execute();
}

/** Validate a proposed order: finished stops stay first and in place; remaining stops are exactly the same set. */
function checkOrder(stops: StopRow[], order: string[]) {
  const finished = stops.filter(s => DONE_STOP.includes(s.status) || s.status === 'failed' || s.status === 'arrived');
  const open = stops.filter(s => !finished.includes(s));
  const fixedIds = finished.map(s => s.id);
  // Finished stops may be listed, but only first and in their current order; they never move.
  const listedFixed = order.filter(id => fixedIds.includes(id));
  if (listedFixed.length && (listedFixed.some((id, i) => order[i] !== id) || listedFixed.some((id, i) => id !== fixedIds.filter(f => listedFixed.includes(f))[i]))) {
    throw new DispatchError(400, 'Finished, failed and arrived stops keep their place; only the stops still to do can be reordered');
  }
  const proposedOpen = order.filter(id => !fixedIds.includes(id));
  if (proposedOpen.length !== open.length || !open.every(s => proposedOpen.includes(s.id)) || new Set(order).size !== order.length) {
    throw new DispatchError(400, 'The new order must contain exactly the stops still to do (finished, failed and arrived stops keep their place)');
  }
  return { fixed: finished, open: proposedOpen.map(id => open.find(s => s.id === id)!) };
}

/** Before/after for a proposed order. Read-only: nothing is saved and the driver view is untouched. */
export async function evaluate(trx: Trx, tenantId: string, tripId: string, order: string[]) {
  const t = await tripRow(trx, tenantId, tripId);
  const stops = await stopsOf(trx, tenantId, tripId);
  const { open } = checkOrder(stops, order);
  const current = stops.filter(s => !DONE_STOP.includes(s.status) && s.status !== 'failed' && s.status !== 'arrived');
  const before = await estimateFor(trx, tenantId, t, current, stops);
  const after = await estimateFor(trx, tenantId, t, open, stops);
  const a = await assumptions(trx, tenantId);
  const fuel = (km: number | null) => km != null && a.fuelLitresPer100km ? Math.round((km * a.fuelLitresPer100km) / 10) / 10 : null;
  const cost = (km: number | null) => fuel(km) != null && a.fuelPricePerLitre ? Math.round(fuel(km)! * a.fuelPricePerLitre) : null;
  return {
    planVersion: t.plan_version, before, after,
    changes: open.map(s => {
      const b = before.stops.find(x => x.id === s.id), c = after.stops.find(x => x.id === s.id);
      return { stopId: s.id, address: s.address, windowEnd: s.window_end, beforeEta: b?.etaAt ?? null, afterEta: c?.etaAt ?? null, beforeLate: b?.lateMinutes ?? null, afterLate: c?.lateMinutes ?? null };
    }),
    // Fuel and cost only when the workspace has set consumption and price; otherwise null and said so.
    fuel: { beforeLitres: fuel(before.totalKm), afterLitres: fuel(after.totalKm), beforeCost: cost(before.totalKm), afterCost: cost(after.totalKm), currency: a.currency,
      basis: a.fuelLitresPer100km ? `${a.fuelLitresPer100km} L/100 km${a.fuelPricePerLitre ? ` at ${a.fuelPricePerLitre} ${a.currency ?? ''}/L` : ''} (workspace setting)` : 'Not shown: no fuel consumption is set for this workspace' },
  };
}

export async function commitOrder(trx: Trx, tenantId: string, tripId: string, b: { expectedPlanVersion: number; order: string[] }) {
  const t = await tripRow(trx, tenantId, tripId, true);
  if (!OPEN_TRIP.includes(t.status)) throw new DispatchError(409, 'That trip is closed');
  const stops = await stopsOf(trx, tenantId, tripId);
  const { fixed, open } = checkOrder(stops, b.order);
  const sameAsNow = open.every((s, i) => stops.filter(x => !fixed.includes(x))[i]?.id === s.id);
  if (sameAsNow) return { planVersion: t.plan_version, replayed: true };
  if (t.plan_version !== b.expectedPlanVersion) throw new DispatchError(409, 'The run changed since you evaluated it. Evaluate again.', { code: 'stale', planVersion: t.plan_version });
  await resequence(trx, tenantId, [...fixed.map(s => s.id), ...open.map(s => s.id)]);
  await trx.updateTable('trips').set({ plan_version: t.plan_version + 1, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', t.id).execute();
  return { planVersion: t.plan_version + 1, replayed: false };
}

// ── Attempts and recovery ────────────────────────────────────────────────────────────
export async function recordAttempt(trx: Trx, tenantId: string, who: { userId: string | null; linkId: string | null; revision: number | null }, stopId: string, b: {
  action: 'arrive' | 'deliver' | 'fail'; failureReason?: string | null; notes?: string | null; receivedByName?: string | null; evidenceUrl?: string | null; at?: string | null;
}) {
  const s = await trx.selectFrom('trip_stops').selectAll().where('tenant_id', '=', tenantId).where('id', '=', stopId).forUpdate().executeTakeFirst();
  if (!s) throw new DispatchError(404, 'Stop not found');
  const at = b.at ? new Date(b.at) : new Date();
  if (at.getTime() > Date.now() + 5 * 60000) throw new DispatchError(400, 'A recorded event cannot be in the future');
  if (b.action === 'arrive') {
    if (s.status === 'arrived') return { stop: s, replayed: true };
    if (s.status !== 'pending') throw new DispatchError(409, `This stop is already ${s.status}`);
    return { stop: await trx.updateTable('trip_stops').set({ status: 'arrived', arrived_at: at, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', s.id).returningAll().executeTakeFirstOrThrow(), replayed: false };
  }
  if (s.status === 'delivered' && b.action === 'deliver') return { stop: s, replayed: true };
  if (!['pending', 'arrived'].includes(s.status)) throw new DispatchError(409, `This stop is already ${s.status}`);
  if (b.action === 'deliver') {
    const need = s.pod_required;
    if ((need === 'signature' || need === 'signature_and_photo') && !b.receivedByName?.trim()) throw new DispatchError(400, 'This delivery needs the name of the person who signed for it');
    if ((need === 'photo' || need === 'signature_and_photo') && !b.evidenceUrl?.trim()) throw new DispatchError(400, 'This delivery needs a photo as proof');
  }
  if (b.action === 'fail' && !b.failureReason) throw new DispatchError(400, 'Give the reason the delivery failed');
  const n = Number((await trx.selectFrom('trip_stop_attempts').select(sql<number>`coalesce(max(attempt_no),0)+1`.as('n')).where('tenant_id', '=', tenantId).where('stop_id', '=', s.id).executeTakeFirstOrThrow()).n);
  await trx.insertInto('trip_stop_attempts').values({
    tenant_id: tenantId, stop_id: s.id, trip_id: s.trip_id, attempt_no: n, outcome: b.action === 'deliver' ? 'delivered' : 'failed',
    failure_reason: b.action === 'fail' ? (b.failureReason as any) : null, notes: b.notes ?? null, received_by_name: b.receivedByName ?? null, evidence_url: b.evidenceUrl ?? null,
    recorded_by: who.userId, via_driver_link: who.linkId, itinerary_revision: who.revision, recorded_at: at,
  }).execute();
  const stop = await trx.updateTable('trip_stops').set({ status: b.action === 'deliver' ? 'delivered' : 'failed', completed_at: at, arrived_at: s.arrived_at ?? at, updated_at: new Date() })
    .where('tenant_id', '=', tenantId).where('id', '=', s.id).returningAll().executeTakeFirstOrThrow();
  return { stop, replayed: false };
}

/** Recovery for a failed stop. The failed attempt and its evidence stay in the history. */
export async function recover(trx: Trx, tenantId: string, stopId: string, b: { action: 'reattempt' | 'reschedule' | 'return_to_depot'; windowStart?: string | null; windowEnd?: string | null }) {
  const s = await trx.selectFrom('trip_stops').selectAll().where('tenant_id', '=', tenantId).where('id', '=', stopId).forUpdate().executeTakeFirst();
  if (!s) throw new DispatchError(404, 'Stop not found');
  if (s.status !== 'failed') throw new DispatchError(409, 'Only a failed stop can be recovered');
  let set: Record<string, unknown>;
  if (b.action === 'return_to_depot') set = { status: 'returned' };
  else if (b.action === 'reattempt') {
    // Same run if it is still open; otherwise back to the unassigned queue.
    const t = s.trip_id ? await trx.selectFrom('trips').select(['status', 'plan_version']).where('tenant_id', '=', tenantId).where('id', '=', s.trip_id).executeTakeFirst() : null;
    set = t && OPEN_TRIP.includes(t.status) ? { status: 'pending', completed_at: null, arrived_at: null } : { status: 'pending', completed_at: null, arrived_at: null, trip_id: null, sequence: null };
    if (t && OPEN_TRIP.includes(t.status)) await trx.updateTable('trips').set({ plan_version: t.plan_version + 1 }).where('tenant_id', '=', tenantId).where('id', '=', s.trip_id!).execute();
  } else {
    if (!b.windowStart || !b.windowEnd || new Date(b.windowEnd) <= new Date(b.windowStart)) throw new DispatchError(400, 'Give the new delivery window');
    set = { status: 'pending', completed_at: null, arrived_at: null, trip_id: null, sequence: null, window_start: new Date(b.windowStart), window_end: new Date(b.windowEnd) };
    if (s.trip_id) await trx.updateTable('trips').set({ plan_version: sql`plan_version + 1` as any }).where('tenant_id', '=', tenantId).where('id', '=', s.trip_id).execute();
  }
  return trx.updateTable('trip_stops').set({ ...set, updated_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', '=', s.id).returningAll().executeTakeFirstOrThrow();
}

export async function attempts(trx: Trx, tenantId: string, stopId: string) {
  return trx.selectFrom('trip_stop_attempts as a').leftJoin('users as u', join => join.onRef('u.id', '=', 'a.recorded_by').on('u.tenant_id', '=', tenantId))
    .selectAll('a').select('u.name as recorded_by_name').where('a.tenant_id', '=', tenantId).where('a.stop_id', '=', stopId).orderBy('a.attempt_no').execute();
}

// ── Publishing and the driver's view ─────────────────────────────────────────────────
export async function publish(trx: Trx, tenantId: string, actorId: string, tripId: string, b: { expectedPlanVersion: number; reason?: string | null }) {
  const t = await tripRow(trx, tenantId, tripId, true);
  if (!OPEN_TRIP.includes(t.status)) throw new DispatchError(409, 'That trip is closed');
  if (t.plan_version !== b.expectedPlanVersion) throw new DispatchError(409, 'The run changed since you reviewed it. Review it again before publishing.', { code: 'stale', planVersion: t.plan_version });
  if (await publishedPlanVersion(trx, tenantId, tripId) === t.plan_version) {
    const last = await trx.selectFrom('trip_itinerary_revisions').selectAll().where('tenant_id', '=', tenantId).where('trip_id', '=', tripId).orderBy('revision', 'desc').limit(1).executeTakeFirstOrThrow();
    return { revision: last, replayed: true };
  }
  const stops = await stopsOf(trx, tenantId, tripId);
  const snapshot = stops.map(s => ({ id: s.id, sequence: s.sequence, kind: s.kind, address: s.address, contactName: s.contact_name, contactPhone: s.contact_phone,
    windowStart: s.window_start, windowEnd: s.window_end, instructions: s.instructions, handling: s.handling, podRequired: s.pod_required,
    parcels: s.parcels, weightKg: num(s.weight_kg), reference: s.reference }));
  const revision = t.published_revision + 1;
  const row = await trx.insertInto('trip_itinerary_revisions').values({ tenant_id: tenantId, trip_id: tripId, revision, plan_version: t.plan_version, snapshot: JSON.stringify(snapshot) as any, reason: b.reason ?? null, published_by: actorId })
    .returningAll().executeTakeFirstOrThrow();
  await trx.updateTable('trips').set({ published_revision: revision, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', tripId).execute();
  return { revision: row, replayed: false };
}

/** Send (or re-send) the latest published itinerary to the trip's driver over SMS. A failure stays visible. */
export async function sendDriverLink(trx: Trx, tenantId: string, actorId: string, tripId: string, appBaseUrl: string) {
  const t = await tripRow(trx, tenantId, tripId);
  if (!t.published_revision) throw new DispatchError(409, 'Publish the itinerary first');
  const driver = t.driver_id ? await trx.selectFrom('drivers').select(['id', 'name', 'phone']).where('tenant_id', '=', tenantId).where('id', '=', t.driver_id).executeTakeFirst() : null;
  const token = randomBytes(24).toString('base64url');
  const link = await trx.insertInto('driver_itinerary_links').values({
    tenant_id: tenantId, trip_id: tripId, driver_id: driver?.id ?? null, revision: t.published_revision, token_hash: hashToken(token),
    channel: driver?.phone ? 'sms' : 'none', send_status: driver?.phone ? 'pending' : 'not_sent', send_error: driver ? (driver.phone ? null : 'The driver has no phone number on file') : 'No driver is assigned to this trip',
    expires_at: new Date(Date.now() + 3 * 86400000), created_by: actorId,
  }).returningAll().executeTakeFirstOrThrow();
  const url = `${appBaseUrl.replace(/\/+$/, '')}/driver/itinerary/${token}`;
  if (driver?.phone) {
    // SmsService records every send in sms_messages and returns the provider's real result
    // (or an honest "not configured"); nothing here assumes delivery.
    const r = await SmsService.sendNow(tenantId, actorId, { to: driver.phone, body: `Your HuduFreight run has been updated (revision ${t.published_revision}). Open: ${url}`, sourceApp: 'hudufreight' });
    await trx.updateTable('driver_itinerary_links').set({ send_status: r.success ? 'sent' : 'failed', send_error: r.success ? null : (r.error ?? 'Send failed'), sms_message_id: r.id, send_attempts: 1 })
      .where('tenant_id', '=', tenantId).where('id', '=', link.id).execute();
  }
  const out = await trx.selectFrom('driver_itinerary_links').selectAll().where('id', '=', link.id).executeTakeFirstOrThrow();
  // The raw link is returned once so a dispatcher can pass it on by another channel if SMS failed.
  return { link: { ...out, token_hash: undefined }, url };
}

/** The driver's presentation model for a published revision, merged with live stop status. */
export async function driverView(trx: Trx, tenantId: string, tripId: string, revision: number, opts: { readOnly: boolean; acknowledgedAt: string | null }): Promise<DriverItineraryView> {
  const t = await tripRow(trx, tenantId, tripId);
  const rev = await trx.selectFrom('trip_itinerary_revisions').selectAll().where('tenant_id', '=', tenantId).where('trip_id', '=', tripId).where('revision', '=', revision).executeTakeFirst();
  if (!rev) throw new DispatchError(404, 'That itinerary revision does not exist');
  const live = await stopsOf(trx, tenantId, tripId);
  const snap = (typeof rev.snapshot === 'string' ? JSON.parse(rev.snapshot) : rev.snapshot) as any[];
  const driver = t.driver_id ? await trx.selectFrom('drivers').select('name').where('tenant_id', '=', tenantId).where('id', '=', t.driver_id).executeTakeFirst() : null;
  const vehicle = await trx.selectFrom('vehicles').select(['name', 'plate_number']).where('tenant_id', '=', tenantId).where('id', '=', t.vehicle_id).executeTakeFirst();
  const stops: DriverStopView[] = snap.map(s => {
    const now = live.find(l => l.id === s.id);
    const status = now?.trip_id === tripId ? now.status : 'reassigned';
    const allowed: DriverStopView['allowedActions'] = opts.readOnly ? [] : status === 'pending' ? ['arrive', 'deliver', 'fail'] : status === 'arrived' ? ['deliver', 'fail'] : [];
    return { id: s.id, sequence: s.sequence, kind: s.kind, address: s.address, contactName: s.contactName, contactPhone: s.contactPhone, windowStart: s.windowStart, windowEnd: s.windowEnd,
      instructions: s.instructions, handling: s.handling ?? [], podRequired: s.podRequired, parcels: s.parcels, weightKg: s.weightKg, reference: s.reference, status, allowedActions: allowed };
  });
  return {
    tripId, revision, publishedAt: new Date(rev.published_at).toISOString(), latestRevision: t.published_revision, isLatest: revision === t.published_revision,
    vehicle: vehicle ? `${vehicle.name}${vehicle.plate_number ? ` (${vehicle.plate_number})` : ''}` : null, driverName: driver?.name ?? null, timezone: await operatingTimezone(trx, tenantId),
    nextStopId: stops.find(s => s.status === 'pending' || s.status === 'arrived')?.id ?? null, stops, acknowledgedAt: opts.acknowledgedAt, readOnly: opts.readOnly,
  };
}
