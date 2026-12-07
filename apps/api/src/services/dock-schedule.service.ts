import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * The dock schedule: the one owner of the PLAN for truck-to-door reservations
 * (warehouse_dock_appointments, migration 956). Create, move, cancel, release and link happen only
 * here, each in one transaction that also appends a revision row.
 *
 * Rules (all checked on the server at commit time):
 *  - intervals are half-open [start, end): 08:00–10:00 and 10:00–11:00 do not overlap;
 *  - two live reservations (SCHEDULED / CHECKED_IN) of one door never overlap; the database's
 *    exclusion constraint is the final word, so concurrent requests cannot both win;
 *  - a door must belong to the facility, be of type 'dock', not be blocked, accept the direction
 *    (inbound / outbound / both, when recorded) and have reefer power when the load needs it;
 *  - facility-wide or per-door closures refuse any overlapping booking;
 *  - times are stored as instants (timestamptz); the facility's timezone only drives display and
 *    "which day"; an overnight booking is one interval crossing midnight;
 *  - a move/cancel/release names the revision it was based on; a different current revision is a
 *    409 "changed since you opened it", and repeating an already-applied change is a no-op.
 * A booking never records arrival, dock occupancy, customs release or goods receipt; those are SEAL
 * gate-visit events (seal-gate-visit.service.ts).
 */

type Trx = Transaction<Database>;
export class DockError extends Error {
  constructor(public statusCode: number, message: string, public details?: unknown) { super(message); }
}
const MAX_MINUTES = 24 * 60;
const LIVE = ['SCHEDULED', 'CHECKED_IN'];

export interface Door {
  id: string; code: string; zone_name: string | null; dock_direction: 'inbound' | 'outbound' | 'both' | null;
  reefer_power: boolean; dock_equipment: string[]; blocked_reason: string | null; blocked_since: Date | null; sort_order: number;
}

export async function facility(trx: Trx, tenantId: string, id: string) {
  const f = await trx.selectFrom('seal_compartments').select(['id', 'name', 'code', 'timezone', 'active'])
    .where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
  if (!f) throw new DockError(404, 'Facility not found');
  return f;
}

export async function doorsOf(trx: Trx, tenantId: string, compartmentId: string): Promise<Door[]> {
  return trx.selectFrom('seal_locations as d')
    .leftJoin('seal_zones as z', join => join.onRef('z.id', '=', 'd.zone_id').on('z.tenant_id', '=', tenantId))
    .select(['d.id', 'd.code', 'z.name as zone_name', 'd.dock_direction', 'd.reefer_power', 'd.dock_equipment', 'd.blocked_reason', 'd.blocked_since', 'd.sort_order'])
    .where('d.tenant_id', '=', tenantId).where('d.compartment_id', '=', compartmentId).where('d.location_type', '=', 'dock')
    .orderBy('d.sort_order').orderBy('d.code').execute() as Promise<Door[]>;
}

/** Why this door cannot take this booking, or null. */
export function doorProblem(door: Door, b: { direction: 'INBOUND' | 'OUTBOUND'; requiresReefer: boolean }): string | null {
  if (door.blocked_reason) return `Door ${door.code} is blocked: ${door.blocked_reason}`;
  if (door.dock_direction === 'inbound' && b.direction === 'OUTBOUND') return `Door ${door.code} is for inbound loads only`;
  if (door.dock_direction === 'outbound' && b.direction === 'INBOUND') return `Door ${door.code} is for outbound loads only`;
  if (b.requiresReefer && !door.reefer_power) return `Door ${door.code} has no reefer power recorded`;
  return null;
}

async function closuresOverlapping(trx: Trx, tenantId: string, compartmentId: string, doorId: string | null, start: Date, end: Date) {
  return trx.selectFrom('seal_dock_closures').selectAll()
    .where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId)
    .where(eb => eb.or([eb('door_location_id', 'is', null), ...(doorId ? [eb('door_location_id', '=', doorId)] : [])]))
    .where('starts_at', '<', end).where('ends_at', '>', start).execute();
}

interface Interval { start: Date; end: Date; kind: 'booking' | 'closure' | 'occupied'; ref: string; label: string }

/** Everything that makes a door unavailable over a span: live bookings, closures, a truck still on it. */
async function busy(trx: Trx, tenantId: string, compartmentId: string, doorIds: string[], from: Date, to: Date, excludeId?: string) {
  const out = new Map<string, Interval[]>(doorIds.map(d => [d, []]));
  if (!doorIds.length) return out;
  const bookings = await trx.selectFrom('warehouse_dock_appointments')
    .select(['id', 'door_location_id', 'scheduled_at', 'planned_end_at', 'reference'])
    .where('tenant_id', '=', tenantId).where('door_location_id', 'in', doorIds).where('status', 'in', LIVE)
    .where('planned_end_at', 'is not', null).where('scheduled_at', '<', to).where('planned_end_at', '>', from)
    .$if(!!excludeId, q => q.where('id', '!=', excludeId!)).execute();
  for (const b of bookings) out.get(b.door_location_id!)!.push({ start: new Date(b.scheduled_at), end: new Date(b.planned_end_at!), kind: 'booking', ref: b.id, label: b.reference ?? 'Booking' });
  const closures = await trx.selectFrom('seal_dock_closures').selectAll().where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId)
    .where('starts_at', '<', to).where('ends_at', '>', from).execute();
  for (const c of closures) for (const d of c.door_location_id ? [c.door_location_id] : doorIds) out.get(d)?.push({ start: new Date(c.starts_at), end: new Date(c.ends_at), kind: 'closure', ref: c.id, label: c.reason });
  // A truck physically on a door with no recorded undock keeps it busy until it leaves.
  const occupied = await trx.selectFrom('seal_appointments').select(['id', 'dock_location_id', 'docked_at', 'vehicle_plate'])
    .where('tenant_id', '=', tenantId).where('dock_location_id', 'in', doorIds).where('docked_at', 'is not', null).where('undocked_at', 'is', null).execute();
  for (const o of occupied) out.get(o.dock_location_id!)?.push({ start: new Date(o.docked_at!), end: new Date(Math.max(Date.now(), to.getTime())), kind: 'occupied', ref: o.id, label: `Occupied${o.vehicle_plate ? ` by ${o.vehicle_plate}` : ''}` });
  for (const list of out.values()) list.sort((a, b) => a.start.getTime() - b.start.getTime());
  return out;
}

/**
 * Doors that could take this booking, each with its nearest free interval of the same length.
 * Used for conflicts (show what IS possible) and for exception proposals.
 */
export async function alternatives(trx: Trx, tenantId: string, q: {
  compartmentId: string; start: Date; end: Date; direction: 'INBOUND' | 'OUTBOUND'; requiresReefer: boolean; excludeId?: string; horizonHours?: number; limit?: number;
}) {
  const doors = await doorsOf(trx, tenantId, q.compartmentId);
  const len = q.end.getTime() - q.start.getTime();
  const horizon = (q.horizonHours ?? 12) * 3600000;
  const from = new Date(q.start.getTime() - 2 * 3600000), to = new Date(q.end.getTime() + horizon);
  const eligible = doors.filter(d => !doorProblem(d, q));
  const map = await busy(trx, tenantId, q.compartmentId, eligible.map(d => d.id), from, to, q.excludeId);
  const options: { door: Door; start: Date; end: Date; waitMinutes: number }[] = [];
  for (const d of eligible) {
    // Walk forward from the requested start; earliest gap that fits.
    let cursor = Math.max(q.start.getTime(), Date.now() - 5 * 60000);
    for (const iv of map.get(d.id) ?? []) {
      if (iv.end.getTime() <= cursor) continue;
      if (iv.start.getTime() >= cursor + len) break;
      cursor = Math.max(cursor, iv.end.getTime());
    }
    if (cursor + len <= to.getTime()) options.push({ door: d, start: new Date(cursor), end: new Date(cursor + len), waitMinutes: Math.round((cursor - q.start.getTime()) / 60000) });
  }
  options.sort((a, b) => a.waitMinutes - b.waitMinutes || a.door.sort_order - b.door.sort_order || a.door.code.localeCompare(b.door.code));
  return {
    options: options.slice(0, q.limit ?? 6).map(o => ({ doorId: o.door.id, doorCode: o.door.code, start: o.start.toISOString(), end: o.end.toISOString(), waitMinutes: o.waitMinutes, reeferPower: o.door.reefer_power })),
    excluded: doors.filter(d => doorProblem(d, q)).map(d => ({ doorId: d.id, doorCode: d.code, reason: doorProblem(d, q)! })),
  };
}

async function writeRevision(trx: Trx, tenantId: string, r: {
  appointmentId: string; revision: number; action: 'created' | 'moved' | 'door_assigned' | 'cancelled' | 'released' | 'linked';
  from?: { door: string | null; start: Date | null; end: Date | null }; to?: { door: string | null; start: Date | null; end: Date | null };
  reason?: string | null; proposalId?: string | null; actorId: string;
}) {
  await trx.insertInto('warehouse_dock_appointment_revisions').values({
    tenant_id: tenantId, appointment_id: r.appointmentId, revision: r.revision, action: r.action,
    from_door_id: r.from?.door ?? null, from_start: r.from?.start ?? null, from_end: r.from?.end ?? null,
    to_door_id: r.to?.door ?? null, to_start: r.to?.start ?? null, to_end: r.to?.end ?? null,
    reason: r.reason ?? null, proposal_id: r.proposalId ?? null, actor_id: r.actorId,
  }).execute();
}

/** Turn an exclusion-constraint violation into a conflict with what is still possible. */
async function conflict(trx: Trx, tenantId: string, q: { compartmentId: string; doorId: string; start: Date; end: Date; direction: 'INBOUND' | 'OUTBOUND'; requiresReefer: boolean; excludeId?: string }) {
  const doorBusy = (await busy(trx, tenantId, q.compartmentId, [q.doorId], q.start, q.end, q.excludeId)).get(q.doorId) ?? [];
  const alt = await alternatives(trx, tenantId, { ...q, limit: 5 });
  return new DockError(409, 'That door is already taken for part of that time.', {
    code: 'door_conflict',
    clashes: doorBusy.map(i => ({ kind: i.kind, start: i.start.toISOString(), end: i.end.toISOString(), label: i.label })),
    alternatives: alt.options,
  });
}

function span(start: string, end?: string | null, minutes?: number | null) {
  const s = new Date(start);
  const e = end ? new Date(end) : minutes ? new Date(s.getTime() + minutes * 60000) : null;
  if (Number.isNaN(s.getTime())) throw new DockError(400, 'Give a valid start time');
  if (!e || Number.isNaN(e.getTime())) throw new DockError(400, 'Give an end time or an expected duration');
  if (e <= s) throw new DockError(400, 'The end must be after the start');
  if ((e.getTime() - s.getTime()) / 60000 > MAX_MINUTES) throw new DockError(400, 'A single booking cannot exceed 24 hours');
  return { start: s, end: e };
}

async function checkDoorAndClosures(trx: Trx, tenantId: string, compartmentId: string, doorId: string | null, start: Date, end: Date, b: { direction: 'INBOUND' | 'OUTBOUND'; requiresReefer: boolean }) {
  if (doorId) {
    const door = (await doorsOf(trx, tenantId, compartmentId)).find(d => d.id === doorId);
    if (!door) throw new DockError(400, 'That door is not a dock door at this facility');
    const problem = doorProblem(door, b);
    if (problem) throw new DockError(409, problem, { code: 'door_ineligible' });
  }
  const closed = await closuresOverlapping(trx, tenantId, compartmentId, doorId, start, end);
  if (closed.length) throw new DockError(409, `Closed then: ${closed[0].reason}`, { code: 'closed', closures: closed.map(c => ({ start: c.starts_at, end: c.ends_at, reason: c.reason, wholeFacility: !c.door_location_id })) });
}

export interface BookInput {
  requestKey: string; compartmentId: string; doorId: string | null; start: string; end?: string | null; durationMinutes?: number | null;
  direction: 'INBOUND' | 'OUTBOUND'; tripId?: string | null; vehicleId?: string | null; consignmentId?: string | null; gateVisitId?: string | null;
  requiresReefer?: boolean; reference?: string | null; notes?: string | null; proposalId?: string | null;
}

export async function book(trx: Trx, tenantId: string, actorId: string, input: BookInput) {
  // A retried request returns what the first one created (same key ⇒ same booking).
  const again = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('tenant_id', '=', tenantId).where('request_key', '=', input.requestKey).executeTakeFirst();
  if (again) return { appointment: again, replayed: true };
  await facility(trx, tenantId, input.compartmentId);
  const { start, end } = span(input.start, input.end, input.durationMinutes);
  let requiresReefer = !!input.requiresReefer;
  if (input.tripId) {
    const trip = await trx.selectFrom('trips').select(['id', 'requires_reefer', 'vehicle_id']).where('tenant_id', '=', tenantId).where('id', '=', input.tripId).executeTakeFirst();
    if (!trip) throw new DockError(400, 'Choose a trip in this workspace');
    requiresReefer ||= trip.requires_reefer;
    input.vehicleId ??= trip.vehicle_id;
  }
  if (input.vehicleId && !await trx.selectFrom('vehicles').select('id').where('tenant_id', '=', tenantId).where('id', '=', input.vehicleId).executeTakeFirst()) throw new DockError(400, 'Choose a vehicle in this workspace');
  if (input.consignmentId && !await trx.selectFrom('seal_consignments').select('id').where('tenant_id', '=', tenantId).where('compartment_id', '=', input.compartmentId).where('id', '=', input.consignmentId).executeTakeFirst()) throw new DockError(400, 'That consignment is not at this facility');
  await checkDoorAndClosures(trx, tenantId, input.compartmentId, input.doorId, start, end, { direction: input.direction, requiresReefer });

  let row;
  // A savepoint, so a refused insert (overlap / duplicate key) leaves the transaction usable for
  // building the conflict answer; otherwise every later query fails with "transaction aborted".
  await sql`savepoint dock_write`.execute(trx);
  try {
    row = await trx.insertInto('warehouse_dock_appointments').values({
      tenant_id: tenantId, compartment_id: input.compartmentId, door_location_id: input.doorId, dock_number: null,
      appointment_type: input.direction, vehicle_id: input.vehicleId ?? null, trip_id: input.tripId ?? null, consignment_id: input.consignmentId ?? null,
      reference: input.reference ?? null, notes: input.notes ?? null, scheduled_at: start, planned_end_at: end, requires_reefer: requiresReefer,
      original_scheduled_at: start, original_planned_end_at: end, original_door_location_id: input.doorId,
      request_key: input.requestKey, created_by: actorId, updated_by: actorId,
    } as any).returningAll().executeTakeFirstOrThrow();
    await sql`release savepoint dock_write`.execute(trx);
  } catch (e: any) {
    await sql`rollback to savepoint dock_write`.execute(trx);
    if (e?.code === '23P01' && input.doorId) throw await conflict(trx, tenantId, { compartmentId: input.compartmentId, doorId: input.doorId, start, end, direction: input.direction, requiresReefer });
    if (e?.code === '23505' && String(e.constraint).includes('request_key')) {
      const first = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('tenant_id', '=', tenantId).where('request_key', '=', input.requestKey).executeTakeFirst();
      if (first) return { appointment: first, replayed: true };
    }
    throw e;
  }
  await writeRevision(trx, tenantId, { appointmentId: row.id, revision: 1, action: 'created', to: { door: input.doorId, start, end }, proposalId: input.proposalId, actorId });
  if (input.gateVisitId) await linkGateVisit(trx, tenantId, actorId, { appointmentId: row.id, gateVisitId: input.gateVisitId });
  return { appointment: await get(trx, tenantId, row.id), replayed: false };
}

export async function get(trx: Trx, tenantId: string, id: string) {
  const a = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
  if (!a) throw new DockError(404, 'Dock appointment not found');
  return a;
}

async function lockForChange(trx: Trx, tenantId: string, id: string, expectedRevision: number) {
  const a = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
  if (!a) throw new DockError(404, 'Dock appointment not found');
  return { a, stale: a.revision !== expectedRevision };
}

export async function move(trx: Trx, tenantId: string, actorId: string, id: string, input: {
  expectedRevision: number; doorId: string | null; start: string; end?: string | null; durationMinutes?: number | null; reason: string; proposalId?: string | null;
}) {
  const { a, stale } = await lockForChange(trx, tenantId, id, input.expectedRevision);
  const { start, end } = span(input.start, input.end, input.durationMinutes);
  const same = a.door_location_id === input.doorId && +new Date(a.scheduled_at) === +start && a.planned_end_at && +new Date(a.planned_end_at) === +end;
  if (same) return { appointment: a, replayed: true };   // a retry of a move that already applied
  if (stale) throw new DockError(409, 'This booking changed since you opened it. Review the current plan and choose again.', { code: 'stale', current: a });
  if (!LIVE.includes(a.status)) throw new DockError(409, `A ${a.status.toLowerCase()} booking cannot be moved`);
  if (!a.compartment_id) throw new DockError(409, 'This older booking has no facility; reconcile it first');
  await checkDoorAndClosures(trx, tenantId, a.compartment_id, input.doorId, start, end, { direction: a.appointment_type, requiresReefer: a.requires_reefer });
  const next = a.revision + 1;
  await sql`savepoint dock_write`.execute(trx);
  try {
    await trx.updateTable('warehouse_dock_appointments').set({
      door_location_id: input.doorId, scheduled_at: start, planned_end_at: end, revision: next, updated_at: new Date(), updated_by: actorId,
    }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
    await sql`release savepoint dock_write`.execute(trx);
  } catch (e: any) {
    await sql`rollback to savepoint dock_write`.execute(trx);
    if (e?.code === '23P01' && input.doorId) throw await conflict(trx, tenantId, { compartmentId: a.compartment_id, doorId: input.doorId, start, end, direction: a.appointment_type, requiresReefer: a.requires_reefer, excludeId: id });
    throw e;
  }
  await writeRevision(trx, tenantId, {
    appointmentId: id, revision: next, action: a.door_location_id ? 'moved' : 'door_assigned',
    from: { door: a.door_location_id, start: a.scheduled_at, end: a.planned_end_at }, to: { door: input.doorId, start, end },
    reason: input.reason, proposalId: input.proposalId, actorId,
  });
  return { appointment: await get(trx, tenantId, id), replayed: false };
}

export async function cancel(trx: Trx, tenantId: string, actorId: string, id: string, input: { expectedRevision: number; reason: string }) {
  const { a, stale } = await lockForChange(trx, tenantId, id, input.expectedRevision);
  if (a.status === 'CANCELLED') return { appointment: a, replayed: true };
  if (stale) throw new DockError(409, 'This booking changed since you opened it.', { code: 'stale', current: a });
  if (a.status !== 'SCHEDULED') throw new DockError(409, 'Only a booking whose truck has not arrived can be cancelled');
  const next = a.revision + 1;
  await trx.updateTable('warehouse_dock_appointments').set({ status: 'CANCELLED', cancelled_reason: input.reason, revision: next, updated_at: new Date(), updated_by: actorId })
    .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
  await writeRevision(trx, tenantId, { appointmentId: id, revision: next, action: 'cancelled', from: { door: a.door_location_id, start: a.scheduled_at, end: a.planned_end_at }, reason: input.reason, actorId });
  return { appointment: await get(trx, tenantId, id), replayed: false };
}

/** Frees the door once the truck has left (or the work is done); the plan itself is kept. */
export async function release(trx: Trx, tenantId: string, actorId: string, id: string, input: { expectedRevision: number; reason?: string | null }) {
  const { a, stale } = await lockForChange(trx, tenantId, id, input.expectedRevision);
  if (a.status === 'COMPLETED') return { appointment: a, replayed: true };
  if (stale) throw new DockError(409, 'This booking changed since you opened it.', { code: 'stale', current: a });
  if (!LIVE.includes(a.status)) throw new DockError(409, `A ${a.status.toLowerCase()} booking cannot be released`);
  const visit = await trx.selectFrom('seal_appointments').select(['docked_at', 'undocked_at', 'gate_out_at']).where('tenant_id', '=', tenantId).where('dock_appointment_id', '=', id).executeTakeFirst();
  if (visit?.docked_at && !visit.undocked_at) throw new DockError(409, 'The truck is still on the door; record it leaving the door in SEAL first');
  const next = a.revision + 1;
  await trx.updateTable('warehouse_dock_appointments').set({ status: 'COMPLETED', released_at: new Date(), revision: next, updated_at: new Date(), updated_by: actorId })
    .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
  await writeRevision(trx, tenantId, { appointmentId: id, revision: next, action: 'released', from: { door: a.door_location_id, start: a.scheduled_at, end: a.planned_end_at }, reason: input.reason ?? null, actorId });
  return { appointment: await get(trx, tenantId, id), replayed: false };
}

/** Link an existing SEAL gate visit to an existing booking (both kept; nothing new is created). */
export async function linkGateVisit(trx: Trx, tenantId: string, actorId: string, q: { appointmentId: string; gateVisitId: string }) {
  const a = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', q.appointmentId).forUpdate().executeTakeFirst();
  if (!a) throw new DockError(404, 'Dock appointment not found');
  const v = await trx.selectFrom('seal_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', q.gateVisitId).forUpdate().executeTakeFirst();
  if (!v) throw new DockError(404, 'Gate visit not found');
  if (v.dock_appointment_id === a.id) return { appointment: a, gateVisit: v, replayed: true };
  if (v.dock_appointment_id) throw new DockError(409, 'That gate visit is already linked to another booking');
  if (a.compartment_id && v.compartment_id !== a.compartment_id) throw new DockError(409, 'The gate visit is at a different facility from the booking');
  const other = await trx.selectFrom('seal_appointments').select('id').where('tenant_id', '=', tenantId).where('dock_appointment_id', '=', a.id).executeTakeFirst();
  if (other) throw new DockError(409, 'This booking already has a gate visit');
  if (v.trip_id && a.trip_id && v.trip_id !== a.trip_id) throw new DockError(409, 'The gate visit and the booking name different trips');
  const updated = await trx.updateTable('seal_appointments').set({ dock_appointment_id: a.id, trip_id: v.trip_id ?? a.trip_id })
    .where('tenant_id', '=', tenantId).where('id', '=', v.id).returningAll().executeTakeFirstOrThrow();
  // The booking learns its facility from the visit if it was an older free-text booking.
  if (!a.compartment_id) await trx.updateTable('warehouse_dock_appointments').set({ compartment_id: v.compartment_id }).where('tenant_id', '=', tenantId).where('id', '=', a.id).execute();
  await writeRevision(trx, tenantId, { appointmentId: a.id, revision: a.revision, action: 'linked', reason: `Gate visit ${v.reference ?? v.id.slice(0, 8)}`, actorId });
  return { appointment: await get(trx, tenantId, a.id), gateVisit: updated, replayed: false };
}

/**
 * Possible bookings for an unlinked gate visit: same facility, scheduled within 6 hours, with the
 * reasons each one matches. Never applied automatically: a plate or reference alone is not proof.
 */
export async function suggestLinks(trx: Trx, tenantId: string, gateVisitId: string) {
  const v = await trx.selectFrom('seal_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', gateVisitId).executeTakeFirst();
  if (!v) throw new DockError(404, 'Gate visit not found');
  const at = new Date(v.scheduled_at);
  const rows = await trx.selectFrom('warehouse_dock_appointments as a')
    .leftJoin('vehicles as veh', join => join.onRef('veh.id', '=', 'a.vehicle_id').on('veh.tenant_id', '=', tenantId))
    .leftJoin('seal_appointments as linked', join => join.onRef('linked.dock_appointment_id', '=', 'a.id').on('linked.tenant_id', '=', tenantId))
    .select(['a.id', 'a.reference', 'a.scheduled_at', 'a.planned_end_at', 'a.appointment_type', 'a.compartment_id', 'a.trip_id', 'a.status', 'veh.plate_number', 'linked.id as linked_visit'])
    .where('a.tenant_id', '=', tenantId).where('a.status', 'in', LIVE)
    .where('a.scheduled_at', '>', new Date(at.getTime() - 6 * 3600000)).where('a.scheduled_at', '<', new Date(at.getTime() + 6 * 3600000))
    .where(eb => eb.or([eb('a.compartment_id', '=', v.compartment_id), eb('a.compartment_id', 'is', null)])).execute();
  const norm = (s: string | null | undefined) => (s ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return rows.filter(r => !r.linked_visit).map(r => {
    const reasons: string[] = [];
    if (r.compartment_id === v.compartment_id) reasons.push('Same facility');
    if (r.appointment_type === v.appointment_type) reasons.push(`Both ${v.appointment_type.toLowerCase()}`);
    const minutes = Math.round(Math.abs(+new Date(r.scheduled_at) - +at) / 60000);
    reasons.push(minutes === 0 ? 'Same scheduled time' : `Scheduled ${minutes} min apart`);
    if (norm(r.plate_number) && norm(r.plate_number) === norm(v.vehicle_plate)) reasons.push('Same vehicle plate (not proof on its own)');
    if (norm(r.reference) && norm(r.reference) === norm(v.reference)) reasons.push('Same reference text (not proof on its own)');
    if (r.trip_id && v.trip_id && r.trip_id === v.trip_id) reasons.push('Same trip');
    return { appointmentId: r.id, reference: r.reference, scheduledAt: r.scheduled_at, plannedEndAt: r.planned_end_at, plate: r.plate_number, tripId: r.trip_id, reasons, minutesApart: minutes };
  }).sort((x, y) => y.reasons.length - x.reasons.length || x.minutesApart - y.minutesApart);
}

/** Local day [00:00, 24:00) of a facility as instants (DST-safe via Postgres). */
export async function localDayBounds(trx: Trx, timezone: string, date: string) {
  const r = await sql<{ s: Date; e: Date }>`select (${date}::date::timestamp at time zone ${timezone}) as s, ((${date}::date + 1)::timestamp at time zone ${timezone}) as e`.execute(trx);
  return { start: new Date(r.rows[0].s), end: new Date(r.rows[0].e) };
}

/**
 * One facility day for the timeline: doors (rows), bookings overlapping the day (overnight ones
 * included), closures, gate visits (physical truth) and what needs reconciling.
 */
export async function scheduleDay(trx: Trx, tenantId: string, compartmentId: string, date: string) {
  const f = await facility(trx, tenantId, compartmentId);
  const { start, end } = await localDayBounds(trx, f.timezone, date);
  const doors = await doorsOf(trx, tenantId, compartmentId);
  const bookings = await trx.selectFrom('warehouse_dock_appointments as a')
    .leftJoin('trips as t', join => join.onRef('t.id', '=', 'a.trip_id').on('t.tenant_id', '=', tenantId))
    .leftJoin('vehicles as v', join => join.onRef('v.id', '=', 'a.vehicle_id').on('v.tenant_id', '=', tenantId))
    .leftJoin('seal_appointments as g', join => join.onRef('g.dock_appointment_id', '=', 'a.id').on('g.tenant_id', '=', tenantId))
    .leftJoin('seal_consignments as k', join => join.onRef('k.id', '=', 'a.consignment_id').on('k.tenant_id', '=', tenantId))
    .select(['a.id', 'a.door_location_id', 'a.appointment_type', 'a.scheduled_at', 'a.planned_end_at', 'a.status', 'a.reference', 'a.notes', 'a.revision',
      'a.requires_reefer', 'a.trip_id', 'a.vehicle_id', 'a.consignment_id', 'a.original_scheduled_at', 'a.original_planned_end_at', 'a.released_at', 'a.dock_number',
      't.origin', 't.destination', 't.eta_at', 't.eta_updated_at', 't.eta_source', 't.status as trip_status', 'v.plate_number', 'v.name as vehicle_name',
      'g.id as gate_visit_id', 'g.arrived_at', 'g.docked_at', 'g.undocked_at', 'g.dock_location_id as occupied_door_id', 'g.gate_out_at', 'g.handling_started_at', 'g.handling_completed_at',
      'k.transport_doc_number as consignment_ref'])
    .where('a.tenant_id', '=', tenantId).where('a.compartment_id', '=', compartmentId)
    .where('a.scheduled_at', '<', end)
    .where(eb => eb.or([eb('a.planned_end_at', '>', start), eb.and([eb('a.planned_end_at', 'is', null), eb('a.scheduled_at', '>=', start)])]))
    .orderBy('a.scheduled_at').execute();
  const closures = await trx.selectFrom('seal_dock_closures').selectAll().where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId)
    .where('starts_at', '<', end).where('ends_at', '>', start).orderBy('starts_at').execute();
  // Gate visits for the day with NO booking (walk-ins / unslotted) and every truck on site now.
  const visits = await trx.selectFrom('seal_appointments').selectAll().where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId)
    .where(eb => eb.or([
      eb.and([eb('scheduled_at', '>=', start), eb('scheduled_at', '<', end)]),
      eb.and([eb('arrived_at', 'is not', null), eb('gate_out_at', 'is', null)]),
    ])).orderBy('scheduled_at').execute();
  const now = Date.now();
  const lateBy = (b: typeof bookings[number]) => {
    const eta = b.eta_at ? +new Date(b.eta_at) : null;
    if (b.arrived_at) return null;
    if (eta && eta > +new Date(b.scheduled_at)) return Math.round((eta - +new Date(b.scheduled_at)) / 60000);
    if (!eta && now > +new Date(b.scheduled_at) && b.status === 'SCHEDULED') return Math.round((now - +new Date(b.scheduled_at)) / 60000);
    return null;
  };
  return {
    facility: { id: f.id, name: f.name, code: f.code, timezone: f.timezone }, date, dayStart: start.toISOString(), dayEnd: end.toISOString(), asOf: new Date().toISOString(),
    doors,
    bookings: bookings.map(b => ({ ...b, lateMinutes: lateBy(b), unmapped: !b.door_location_id, unknownDuration: !b.planned_end_at })),
    closures,
    unslottedVisits: visits.filter(v => !v.dock_appointment_id),
    onSite: visits.filter(v => v.arrived_at && !v.gate_out_at),
    measures: {
      confirmedReservations: bookings.filter(b => LIVE.includes(b.status) && b.door_location_id).length,
      waitingTrucks: visits.filter(v => v.arrived_at && !v.docked_at && !v.gate_out_at).length,
      occupiedDoors: new Set(visits.filter(v => v.docked_at && !v.undocked_at && v.dock_location_id).map(v => v.dock_location_id)).size,
      blockedDoors: doors.filter(d => d.blocked_reason).length,
      needsReconciliation: bookings.filter(b => !b.door_location_id || !b.planned_end_at).length,
    },
  };
}
