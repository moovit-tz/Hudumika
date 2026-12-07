import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import * as Dock from './dock-schedule.service.js';
import { haversineKm } from '@hudumika/types';
import { assumptions as dispatchAssumptions } from './dispatch.service.js';

/**
 * Operational exceptions, derived from records every time (never stored as facts):
 *   dock_late_eta          a live booking whose trip's latest ETA is after the slot start + grace;
 *   dock_door_unavailable  a live booking on a door that is blocked or inside a closure;
 *   temperature_excursion  a temperature-controlled trip whose latest TEMPERATURE reading (from
 *                          vehicle_sensor_snapshots) is outside the trip's recorded band.
 * Decisions are stored append-only in ops_exception_actions. Approving a proposal calls the dock
 * service's normal move, which rechecks availability, door rules and the revision at commit time.
 * A what-if (preview) never writes anything.
 */
type Trx = Transaction<Database>;
export const LATE_GRACE_MINUTES = 15;

export interface OpsException {
  key: string; type: 'dock_late_eta' | 'dock_door_unavailable' | 'temperature_excursion'; severity: 'high' | 'medium';
  subject: { type: 'dock_appointment' | 'trip'; id: string; label: string; href: string };
  observation: string; source: string; observedAt: string | null; threshold: string; dueAt: string | null;
  facility: { id: string; name: string; timezone: string } | null;
  appointment: { id: string; revision: number; doorId: string | null; doorCode: string | null; start: string; end: string | null; direction: 'INBOUND' | 'OUTBOUND'; requiresReefer: boolean; originalStart: string | null } | null;
  trip: { id: string; etaAt: string | null; previousEta: string | null; etaSource: string | null; etaUpdatedAt: string | null; scheduledEnd: string | null; requiresReefer: boolean } | null;
  state: { status: 'open' | 'dismissed' | 'approved'; assigneeId: string | null; assigneeName: string | null; lastActionAt: string | null };
}

async function stateFor(trx: Trx, tenantId: string, keys: string[]) {
  if (!keys.length) return new Map<string, OpsException['state']>();
  const rows = await trx.selectFrom('ops_exception_actions as a').leftJoin('users as u', join => join.onRef('u.id', '=', 'a.assignee_id').on('u.tenant_id', '=', tenantId))
    .select(['a.exception_key', 'a.action', 'a.assignee_id', 'u.name as assignee_name', 'a.created_at'])
    .where('a.tenant_id', '=', tenantId).where('a.exception_key', 'in', keys).orderBy('a.created_at').execute();
  const out = new Map<string, OpsException['state']>();
  for (const k of keys) out.set(k, { status: 'open', assigneeId: null, assigneeName: null, lastActionAt: null });
  for (const r of rows) {
    const s = out.get(r.exception_key)!;
    if (r.action === 'assigned') { s.assigneeId = r.assignee_id; s.assigneeName = r.assignee_name; }
    if (r.action === 'dismissed') s.status = 'dismissed';
    if (r.action === 'approved') s.status = 'approved';
    s.lastActionAt = new Date(r.created_at).toISOString();
  }
  return out;
}

export async function listExceptions(trx: Trx, tenantId: string, opts: { includeClosed?: boolean; appointmentId?: string } = {}): Promise<OpsException[]> {
  const out: Omit<OpsException, 'state'>[] = [];
  const live = await trx.selectFrom('warehouse_dock_appointments as a')
    .innerJoin('seal_compartments as c', join => join.onRef('c.id', '=', 'a.compartment_id').on('c.tenant_id', '=', tenantId))
    .leftJoin('trips as t', join => join.onRef('t.id', '=', 'a.trip_id').on('t.tenant_id', '=', tenantId))
    .leftJoin('seal_locations as d', join => join.onRef('d.id', '=', 'a.door_location_id').on('d.tenant_id', '=', tenantId))
    .leftJoin('seal_appointments as g', join => join.onRef('g.dock_appointment_id', '=', 'a.id').on('g.tenant_id', '=', tenantId))
    .select(['a.id', 'a.reference', 'a.revision', 'a.door_location_id', 'a.scheduled_at', 'a.planned_end_at', 'a.appointment_type', 'a.requires_reefer', 'a.original_scheduled_at',
      'c.id as facility_id', 'c.name as facility_name', 'c.timezone', 'd.code as door_code', 'd.blocked_reason', 'd.blocked_since',
      't.id as trip_id', 't.eta_at', 't.eta_updated_at', 't.eta_source', 't.scheduled_end', 't.requires_reefer as trip_reefer', 'g.arrived_at'])
    .where('a.tenant_id', '=', tenantId).where('a.status', '=', 'SCHEDULED')
    .where('a.scheduled_at', '>', new Date(Date.now() - 24 * 3600000))
    .$if(!!opts.appointmentId, q => q.where('a.id', '=', opts.appointmentId!)).execute();
  for (const a of live) {
    const base = {
      facility: { id: a.facility_id, name: a.facility_name, timezone: a.timezone },
      appointment: { id: a.id, revision: a.revision, doorId: a.door_location_id, doorCode: a.door_code, start: new Date(a.scheduled_at).toISOString(), end: a.planned_end_at ? new Date(a.planned_end_at).toISOString() : null,
        direction: a.appointment_type, requiresReefer: a.requires_reefer || !!a.trip_reefer, originalStart: a.original_scheduled_at ? new Date(a.original_scheduled_at).toISOString() : null },
      subject: { type: 'dock_appointment' as const, id: a.id, label: `${a.reference ?? 'Booking'} at ${a.facility_name}${a.door_code ? `, door ${a.door_code}` : ''}`, href: `/tracking/dock-schedule/${a.id}` },
    };
    let trip: OpsException['trip'] = null;
    if (a.trip_id) {
      const prev = await trx.selectFrom('trip_eta_updates').select(['previous_eta']).where('tenant_id', '=', tenantId).where('trip_id', '=', a.trip_id).orderBy('created_at', 'desc').limit(1).executeTakeFirst();
      trip = { id: a.trip_id, etaAt: a.eta_at ? new Date(a.eta_at).toISOString() : null, previousEta: prev?.previous_eta ? new Date(prev.previous_eta).toISOString() : null,
        etaSource: a.eta_source, etaUpdatedAt: a.eta_updated_at ? new Date(a.eta_updated_at).toISOString() : null, scheduledEnd: a.scheduled_end ? new Date(a.scheduled_end).toISOString() : null, requiresReefer: !!a.trip_reefer };
    }
    if (!a.arrived_at && a.eta_at && +new Date(a.eta_at) > +new Date(a.scheduled_at) + LATE_GRACE_MINUTES * 60000) {
      const late = Math.round((+new Date(a.eta_at) - +new Date(a.scheduled_at)) / 60000);
      const slotLen = a.planned_end_at ? Math.round((+new Date(a.planned_end_at) - +new Date(a.scheduled_at)) / 60000) : null;
      out.push({ ...base, trip, key: `dock_late_eta:${a.id}:${new Date(a.eta_updated_at ?? a.eta_at).toISOString()}`, type: 'dock_late_eta',
        severity: slotLen != null && late >= slotLen ? 'high' : 'medium',
        observation: `Latest ETA ${new Date(a.eta_at).toISOString()} is ${late} min after the slot starts${slotLen != null && late >= slotLen ? ', so the truck will miss the whole slot' : ''}`,
        source: `Trip ETA (${a.eta_source ?? 'unknown source'})`, observedAt: a.eta_updated_at ? new Date(a.eta_updated_at).toISOString() : null,
        threshold: `Arrival more than ${LATE_GRACE_MINUTES} min after the booked start`, dueAt: new Date(a.scheduled_at).toISOString() });
    }
    if (a.door_location_id) {
      const closure = await trx.selectFrom('seal_dock_closures').select(['id', 'reason', 'starts_at', 'ends_at']).where('tenant_id', '=', tenantId).where('compartment_id', '=', a.facility_id)
        .where(eb => eb.or([eb('door_location_id', 'is', null), eb('door_location_id', '=', a.door_location_id)]))
        .where('starts_at', '<', a.planned_end_at ?? a.scheduled_at).where('ends_at', '>', a.scheduled_at).executeTakeFirst();
      if (a.blocked_reason || closure) {
        out.push({ ...base, trip, key: `dock_door_unavailable:${a.id}:${a.blocked_reason ? `blocked:${new Date(a.blocked_since ?? 0).toISOString()}` : `closure:${closure!.id}`}`,
          type: 'dock_door_unavailable', severity: 'high',
          observation: a.blocked_reason ? `Door ${a.door_code} is blocked: ${a.blocked_reason}` : `Closed ${new Date(closure!.starts_at).toISOString()}–${new Date(closure!.ends_at).toISOString()}: ${closure!.reason}`,
          source: a.blocked_reason ? 'SEAL door status' : 'SEAL dock closure', observedAt: a.blocked_since ? new Date(a.blocked_since).toISOString() : null,
          threshold: 'A booked door must be usable for the whole slot', dueAt: new Date(a.scheduled_at).toISOString() });
      }
    }
  }
  if (!opts.appointmentId) {
    // Temperature: only for trips with a recorded band, only from real timestamped readings.
    const reefer = await trx.selectFrom('trips').select(['id', 'vehicle_id', 'cargo_temp_min_c', 'cargo_temp_max_c', 'scheduled_end', 'eta_at', 'actual_start'])
      .where('tenant_id', '=', tenantId).where('status', '=', 'IN_PROGRESS').where('requires_reefer', '=', true)
      .where(eb => eb.or([eb('cargo_temp_min_c', 'is not', null), eb('cargo_temp_max_c', 'is not', null)])).execute();
    for (const t of reefer) {
      const r = await trx.selectFrom('vehicle_sensor_snapshots').select(['id', 'payload', 'recorded_at']).where('tenant_id', '=', tenantId).where('vehicle_id', '=', t.vehicle_id)
        .where('snapshot_type', '=', 'TEMPERATURE').$if(!!t.actual_start, q => q.where('recorded_at', '>=', t.actual_start!)).orderBy('recorded_at', 'desc').limit(1).executeTakeFirst();
      if (!r) continue;
      const p = (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>;
      const c = typeof p?.celsius === 'number' ? p.celsius : typeof p?.temperature_c === 'number' ? p.temperature_c : null;
      if (c == null) continue;
      const lo = t.cargo_temp_min_c != null ? Number(t.cargo_temp_min_c) : null, hi = t.cargo_temp_max_c != null ? Number(t.cargo_temp_max_c) : null;
      if ((lo != null && c < lo) || (hi != null && c > hi)) {
        out.push({ key: `temperature_excursion:${t.id}:${r.id}`, type: 'temperature_excursion', severity: 'high',
          subject: { type: 'trip', id: t.id, label: 'Temperature-controlled trip', href: `/tracking/shipments/${t.id}` },
          observation: `${c} °C recorded`, source: `Vehicle temperature reading${p.source ? ` (${String(p.source)})` : ''}`, observedAt: new Date(r.recorded_at).toISOString(),
          threshold: `Cargo band ${lo ?? '−∞'} °C to ${hi ?? '+∞'} °C`, dueAt: t.eta_at ? new Date(t.eta_at).toISOString() : null, facility: null, appointment: null,
          trip: { id: t.id, etaAt: t.eta_at ? new Date(t.eta_at).toISOString() : null, previousEta: null, etaSource: null, etaUpdatedAt: null, scheduledEnd: t.scheduled_end ? new Date(t.scheduled_end).toISOString() : null, requiresReefer: true } });
      }
    }
  }
  const states = await stateFor(trx, tenantId, out.map(e => e.key));
  return out.map(e => ({ ...e, state: states.get(e.key)! }))
    .filter(e => opts.includeClosed || e.state.status === 'open')
    .sort((x, y) => (x.severity === y.severity ? +new Date(x.dueAt ?? 0) - +new Date(y.dueAt ?? 0) : x.severity === 'high' ? -1 : 1));
}

/** Feasible alternatives for a dock exception, with their consequences. Reads only. */
export async function options(trx: Trx, tenantId: string, e: OpsException) {
  if (!e.appointment || !e.facility) return { options: [], excluded: [], note: 'This exception has no dock alternative; act on the trip or cargo.' };
  const len = e.appointment.end ? +new Date(e.appointment.end) - +new Date(e.appointment.start) : 60 * 60000;
  const earliest = e.type === 'dock_late_eta' && e.trip?.etaAt ? new Date(e.trip.etaAt) : new Date(e.appointment.start);
  const alt = await Dock.alternatives(trx, tenantId, { compartmentId: e.facility.id, start: earliest, end: new Date(+earliest + len), direction: e.appointment.direction,
    requiresReefer: e.appointment.requiresReefer, excludeId: e.appointment.id, limit: 6 });
  const promise = e.trip?.scheduledEnd ? +new Date(e.trip.scheduledEnd) : null;
  return {
    basis: e.type === 'dock_late_eta' ? `From the latest ETA, keeping the booked length (${Math.round(len / 60000)} min)` : 'From the booked start, keeping the booked length',
    options: alt.options.map(o => ({
      ...o, addedWaitMinutes: o.waitMinutes,
      shiftFromOriginalMinutes: Math.round((+new Date(o.start) - +new Date(e.appointment!.start)) / 60000),
      missesTripPlannedEnd: promise != null && +new Date(o.end) > promise,
      sameDoor: o.doorId === e.appointment!.doorId,
    })),
    excluded: alt.excluded,
    distanceNote: 'Added driving distance is not shown: all alternatives are doors at the same facility.',
  };
}

/** What-if: preview a door closure or a delayed departure without changing anything. */
async function facilityPoint(trx: Trx, tenantId: string, id: string) {
  const r = await trx.selectFrom('seal_compartments as c').leftJoin('geofences as g', j => j.onRef('g.id', '=', 'c.geofence_id').on('g.tenant_id', '=', tenantId))
    .select(['c.id', 'c.name', 'g.center_lat', 'g.center_lon']).where('c.tenant_id', '=', tenantId).where('c.id', '=', id).executeTakeFirst();
  if (!r) throw new Dock.DockError(404, 'Facility not found');
  return { id: r.id, name: r.name, point: r.center_lat != null && r.center_lon != null ? { lat: Number(r.center_lat), lng: Number(r.center_lon) } : null };
}

/**
 * Diversion: what sending a trip to another facility would mean. Added distance and time use the
 * truck's last recorded position and each facility's geofence centre, with the dispatch road factor
 * and speed (stated); any missing input is named instead of guessed. Nothing is changed.
 */
async function diversion(trx: Trx, tenantId: string, q: { tripId: string; facilityId: string }) {
  const t = await trx.selectFrom('trips').select(['id', 'vehicle_id', 'eta_at', 'scheduled_end', 'requires_reefer']).where('tenant_id', '=', tenantId).where('id', '=', q.tripId).executeTakeFirst();
  if (!t) throw new Dock.DockError(404, 'Trip not found');
  const booking = await trx.selectFrom('warehouse_dock_appointments').select(['id', 'compartment_id', 'scheduled_at', 'planned_end_at', 'appointment_type', 'requires_reefer', 'reference'])
    .where('tenant_id', '=', tenantId).where('trip_id', '=', q.tripId).where('status', '=', 'SCHEDULED').orderBy('scheduled_at').executeTakeFirst();
  const to = await facilityPoint(trx, tenantId, q.facilityId);
  const from = booking?.compartment_id ? await facilityPoint(trx, tenantId, booking.compartment_id) : null;
  const pos = (await sql<{ latitude: number; longitude: number; recorded_at: Date }>`select latitude, longitude, recorded_at from vehicle_positions
    where tenant_id = ${tenantId} and vehicle_id = ${t.vehicle_id} order by recorded_at desc limit 1`.execute(trx)).rows[0];
  const a = await dispatchAssumptions(trx, tenantId);
  const missing: string[] = [];
  if (!pos) missing.push('a recorded position for the truck');
  if (!to.point) missing.push(`a location (geofence) for ${to.name}`);
  if (from && !from.point) missing.push(`a location (geofence) for ${from.name}`);
  let addedKm: number | null = null, addedMinutes: number | null = null;
  if (pos && to.point && (from?.point || !from)) {
    const here = { lat: Number(pos.latitude), lng: Number(pos.longitude) };
    const toKm = haversineKm(here, to.point) * a.roadFactor, fromKm = from?.point ? haversineKm(here, from.point) * a.roadFactor : 0;
    addedKm = Math.round((toKm - fromKm) * 10) / 10;
    addedMinutes = Math.round((addedKm / a.averageSpeedKmh) * 60);
  }
  const len = booking?.planned_end_at ? +new Date(booking.planned_end_at) - +new Date(booking.scheduled_at) : 60 * 60000;
  const arrive = new Date(+new Date(t.eta_at ?? booking?.scheduled_at ?? Date.now()) + (addedMinutes ?? 0) * 60000);
  const alt = await Dock.alternatives(trx, tenantId, { compartmentId: q.facilityId, start: arrive, end: new Date(+arrive + len),
    direction: booking?.appointment_type ?? 'INBOUND', requiresReefer: !!(booking?.requires_reefer || t.requires_reefer), limit: 5 });
  return {
    scenario: { kind: 'diversion', ...q }, persisted: false, currentBooking: booking ?? null, from: from?.name ?? null, to: to.name,
    addedKm, addedMinutes, estimatedArrival: addedMinutes == null ? null : arrive.toISOString(),
    positionAt: pos ? new Date(pos.recorded_at).toISOString() : null, missing: missing.length ? missing : null,
    method: `Straight-line × ${a.roadFactor} at ${a.averageSpeedKmh} km/h from the truck's last recorded position; no live traffic.`,
    alternatives: alt.options, excluded: alt.excluded,
    missesTripPlannedEnd: t.scheduled_end && addedMinutes != null ? +arrive + len > +new Date(t.scheduled_end) : null,
  };
}

export async function whatIf(trx: Trx, tenantId: string, q: { kind: 'door_closure'; facilityId: string; doorId: string | null; start: string; end: string } | { kind: 'delayed_departure'; tripId: string; delayMinutes: number } | { kind: 'diversion'; tripId: string; facilityId: string }) {
  if (q.kind === 'diversion') return diversion(trx, tenantId, q);
  if (q.kind === 'door_closure') {
    await Dock.facility(trx, tenantId, q.facilityId);
    const s = new Date(q.start), e = new Date(q.end);
    const hit = await trx.selectFrom('warehouse_dock_appointments').select(['id', 'reference', 'door_location_id', 'scheduled_at', 'planned_end_at', 'appointment_type', 'requires_reefer', 'revision'])
      .where('tenant_id', '=', tenantId).where('compartment_id', '=', q.facilityId).where('status', 'in', ['SCHEDULED', 'CHECKED_IN'])
      .$if(!!q.doorId, x => x.where('door_location_id', '=', q.doorId!)).where('scheduled_at', '<', e).where('planned_end_at', '>', s).execute();
    const affected = [];
    for (const a of hit) {
      // Alternatives as if the closure were real: the closed door is left out.
      const alt = await Dock.alternatives(trx, tenantId, { compartmentId: q.facilityId, start: new Date(a.scheduled_at), end: new Date(a.planned_end_at!),
        direction: a.appointment_type, requiresReefer: a.requires_reefer, excludeId: a.id, limit: 6 });
      // The closure is hypothetical, so drop options that would fall inside it.
      const insideClosure = (o: { doorId: string; start: string; end: string }) => (!q.doorId || o.doorId === q.doorId) && +new Date(o.start) < +e && +new Date(o.end) > +s;
      affected.push({ appointment: a, alternatives: alt.options.filter(o => !insideClosure(o)).slice(0, 4) });
    }
    return { scenario: q, affected, persisted: false };
  }
  const t = await trx.selectFrom('trips').select(['id', 'eta_at', 'scheduled_start', 'scheduled_end']).where('tenant_id', '=', tenantId).where('id', '=', q.tripId).executeTakeFirst();
  if (!t) throw new Dock.DockError(404, 'Trip not found');
  const base = t.eta_at ?? t.scheduled_end;
  const newEta = base ? new Date(+new Date(base) + q.delayMinutes * 60000) : null;
  const bookings = await trx.selectFrom('warehouse_dock_appointments').select(['id', 'reference', 'compartment_id', 'door_location_id', 'scheduled_at', 'planned_end_at', 'appointment_type', 'requires_reefer'])
    .where('tenant_id', '=', tenantId).where('trip_id', '=', q.tripId).where('status', '=', 'SCHEDULED').execute();
  const affected = [];
  for (const a of bookings) {
    const misses = newEta != null && +newEta > +new Date(a.scheduled_at) + LATE_GRACE_MINUTES * 60000;
    const alt = misses && a.compartment_id && a.planned_end_at ? await Dock.alternatives(trx, tenantId, { compartmentId: a.compartment_id, start: newEta!,
      end: new Date(+newEta! + (+new Date(a.planned_end_at) - +new Date(a.scheduled_at))), direction: a.appointment_type, requiresReefer: a.requires_reefer, excludeId: a.id, limit: 4 }) : null;
    affected.push({ appointment: a, missesSlot: misses, alternatives: alt?.options ?? [] });
  }
  return { scenario: q, newEta: newEta?.toISOString() ?? null, affected, persisted: false };
}

export async function recordAction(trx: Trx, tenantId: string, actorId: string, e: OpsException, a: { action: 'reviewed' | 'assigned' | 'dismissed' | 'note'; assigneeId?: string | null; note?: string | null }) {
  if (a.action === 'assigned') {
    if (!a.assigneeId || !await trx.selectFrom('users').select('id').where('tenant_id', '=', tenantId).where('id', '=', a.assigneeId).executeTakeFirst()) throw new Dock.DockError(400, 'Choose a person in this workspace');
  }
  if (a.action === 'dismissed' && !a.note?.trim()) throw new Dock.DockError(400, 'Say why it is dismissed');
  return trx.insertInto('ops_exception_actions').values({ tenant_id: tenantId, exception_key: e.key, exception_type: e.type, subject_type: e.subject.type, subject_id: e.subject.id,
    action: a.action, assignee_id: a.assigneeId ?? null, note: a.note ?? null, actor_id: actorId }).returningAll().executeTakeFirstOrThrow();
}

/** Approve a proposed door/time: the dock service rechecks everything; a stale choice needs a fresh one. */
export async function approve(trx: Trx, tenantId: string, actorId: string, e: OpsException, p: { expectedRevision: number; doorId: string; start: string; end: string; reason: string }) {
  if (!e.appointment) throw new Dock.DockError(409, 'This exception has no booking to move');
  if (e.state.status === 'approved') throw new Dock.DockError(409, 'Already approved', { code: 'already_approved' });
  const moved = await Dock.move(trx, tenantId, actorId, e.appointment.id, { expectedRevision: p.expectedRevision, doorId: p.doorId, start: p.start, end: p.end, reason: p.reason });
  await trx.insertInto('ops_exception_actions').values({ tenant_id: tenantId, exception_key: e.key, exception_type: e.type, subject_type: e.subject.type, subject_id: e.subject.id,
    action: 'approved', note: p.reason, actor_id: actorId, proposal: JSON.stringify(p) as any,
    result: JSON.stringify({ appointmentId: moved.appointment.id, revision: moved.appointment.revision, replayed: moved.replayed }) as any }).execute();
  return moved;
}

/**
 * Shift handover: what was recorded since `since`, and what is still open, with owners and due
 * times. Built only from recorded events; the suggestions are fixed rules over those facts.
 */
export async function handover(trx: Trx, tenantId: string, since: Date) {
  const ev = await sql<{ at: Date; kind: string; text: string; href: string | null; who: string | null }>`
    select r.created_at as at, 'dock_' || r.action as kind,
           coalesce(a.reference, 'Booking') || ' ' || r.action || coalesce(': ' || r.reason, '') as text,
           '/tracking/dock-schedule/' || a.id as href, u.name as who
      from warehouse_dock_appointment_revisions r
      join warehouse_dock_appointments a on a.id = r.appointment_id and a.tenant_id = r.tenant_id
      left join users u on u.id = r.actor_id
     where r.tenant_id = ${tenantId} and r.created_at >= ${since}
    union all
    select e.created_at, 'eta', 'ETA updated to ' || to_char(e.eta_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC (' || e.source || ')', '/tracking/shipments/' || e.trip_id, null
      from trip_eta_updates e where e.tenant_id = ${tenantId} and e.created_at >= ${since}
    union all
    select x.at, x.kind, coalesce(g.vehicle_plate, 'Truck') || ' ' || x.label || ' at ' || c.name, '/seal/gate-visits/' || g.id, null
      from seal_appointments g join seal_compartments c on c.id = g.compartment_id and c.tenant_id = g.tenant_id
      cross join lateral (values (g.arrived_at, 'gate_arrive', 'arrived'), (g.docked_at, 'gate_dock', 'went on a door'), (g.undocked_at, 'gate_undock', 'left the door'), (g.gate_out_at, 'gate_depart', 'left the site')) as x(at, kind, label)
     where g.tenant_id = ${tenantId} and x.at >= ${since}
    union all
    select t.recorded_at, 'delivery_' || t.outcome, 'Stop ' || t.outcome || coalesce(' (' || t.failure_reason || ')', '') || ': ' || s.address, '/tracking/dispatch', u.name
      from trip_stop_attempts t join trip_stops s on s.id = t.stop_id and s.tenant_id = t.tenant_id left join users u on u.id = t.recorded_by
     where t.tenant_id = ${tenantId} and t.recorded_at >= ${since}
    union all
    select x.created_at, 'exception_' || x.action, x.exception_type || ' ' || x.action || coalesce(': ' || x.note, ''), '/tracking/exceptions', u.name
      from ops_exception_actions x left join users u on u.id = x.actor_id where x.tenant_id = ${tenantId} and x.created_at >= ${since}
    union all
    select d.created_at, 'closure', 'Dock closure: ' || d.reason, '/tracking/dock-schedule', u.name
      from seal_dock_closures d left join users u on u.id = d.created_by where d.tenant_id = ${tenantId} and d.created_at >= ${since}
    order by 1 desc limit 300`.execute(trx);
  const open = await listExceptions(trx, tenantId);
  const failedStops = Number((await trx.selectFrom('trip_stops').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId).where('status', '=', 'failed').executeTakeFirstOrThrow()).n);
  const waiting = await trx.selectFrom('seal_appointments').select(['id', 'vehicle_plate', 'arrived_at']).where('tenant_id', '=', tenantId)
    .where('arrived_at', 'is not', null).where('docked_at', 'is', null).where('gate_out_at', 'is', null).execute();
  const suggestions: { text: string; href: string; evidence: string }[] = [];
  for (const e of open.filter(x => !x.state.assigneeId)) suggestions.push({ text: `Assign an owner: ${e.subject.label}`, href: '/tracking/exceptions', evidence: e.observation });
  for (const w of waiting.filter(x => +new Date(x.arrived_at!) < Date.now() - 60 * 60000)) suggestions.push({ text: `${w.vehicle_plate ?? 'A truck'} has waited at the gate over an hour`, href: `/seal/gate-visits/${w.id}`, evidence: `Arrived ${new Date(w.arrived_at!).toISOString()}, not on a door` });
  if (failedStops) suggestions.push({ text: `${failedStops} failed deliver${failedStops === 1 ? 'y needs' : 'ies need'} a recovery decision`, href: '/tracking/dispatch', evidence: 'Stops with status failed' });
  return { since: since.toISOString(), until: new Date().toISOString(), events: ev.rows, open, suggestions };
}
