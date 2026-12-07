import { sql, type Expression, type SqlBool, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { telemetryState, TELEMETRY_FRESH_MINUTES, TELEMETRY_STALE_AFTER_MINUTES, type OpsSummary, type TripView } from '@hudumika/types';
import { localDayBounds } from './dock-schedule.service.js';

/**
 * HuduFreight dashboard figures. Every trip figure is ONE predicate (tripViewPredicate) used both
 * for the count and for the Shipments register it opens (GET /v1/tracking/trips?view=…), over the
 * workspace's operating day in its timezone. Vehicle telemetry separates "no observation ever"
 * from "stale" from "current"; nothing unknown is reported as zero.
 */
type Trx = Transaction<Database>;
const TZ_BY_COUNTRY: Record<string, string> = { TZ: 'Africa/Dar_es_Salaam', KE: 'Africa/Nairobi', UG: 'Africa/Kampala', RW: 'Africa/Kigali', BI: 'Africa/Bujumbura', ZM: 'Africa/Lusaka', MW: 'Africa/Blantyre', CD: 'Africa/Lubumbashi' };
export const FRESH_MINUTES = TELEMETRY_FRESH_MINUTES;
export const STALE_AFTER_MINUTES = TELEMETRY_STALE_AFTER_MINUTES;

export async function operatingTimezone(trx: Trx, tenantId: string) {
  const t = await trx.selectFrom('tenants').select('country').where('id', '=', tenantId).executeTakeFirst();
  return TZ_BY_COUNTRY[String(t?.country ?? '').toUpperCase()] ?? 'Africa/Dar_es_Salaam';
}

export async function operatingDay(trx: Trx, tenantId: string, date?: string) {
  const timezone = await operatingTimezone(trx, tenantId);
  const localDate = date ?? new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { start, end } = await localDayBounds(trx, timezone, localDate);
  return { timezone, localDate, start, end };
}

/** Alias `t` = trips. */
export function tripViewPredicate(view: TripView, day: { start: Date; end: Date }): Expression<SqlBool> {
  switch (view) {
    case 'scheduled_today': return sql<SqlBool>`t.scheduled_start >= ${day.start} and t.scheduled_start < ${day.end} and t.status <> 'CANCELLED'`;
    case 'awaiting_departure': return sql<SqlBool>`t.status = 'PLANNED' and t.actual_start is null and t.scheduled_start < ${day.end}`;
    case 'in_progress': return sql<SqlBool>`t.status = 'IN_PROGRESS'`;
    case 'late': return sql<SqlBool>`t.status in ('PLANNED','IN_PROGRESS') and t.scheduled_end is not null and (now() > t.scheduled_end or (t.eta_at is not null and t.eta_at > t.scheduled_end))`;
    case 'completed_today': return sql<SqlBool>`t.status = 'COMPLETED' and t.actual_end >= ${day.start} and t.actual_end < ${day.end}`;
  }
}

export const TRIP_VIEW_DEFINITIONS: Record<TripView, string> = {
  scheduled_today: 'Trips planned to start during the operating day (cancelled excluded)',
  awaiting_departure: 'Planned trips not yet started whose start is due by the end of the operating day (earlier days included)',
  in_progress: 'Trips started and not completed, any day',
  late: 'Open trips whose planned end has passed, or whose recorded ETA is after it',
  completed_today: 'Trips completed during the operating day',
};

export async function operationsSummary(trx: Trx, tenantId: string): Promise<OpsSummary> {
  const day = await operatingDay(trx, tenantId);
  const count = (view: TripView) => trx.selectFrom('trips as t').select(sql<number>`count(*)::int`.as('n'))
    .where('t.tenant_id', '=', tenantId).where(tripViewPredicate(view, day)).executeTakeFirstOrThrow().then(r => Number(r.n));
  const [scheduled, awaiting, inProgress, late, completed] = await Promise.all((['scheduled_today', 'awaiting_departure', 'in_progress', 'late', 'completed_today'] as TripView[]).map(count));
  const onTime = await trx.selectFrom('trips as t')
    .select(sql<number>`count(*) filter (where t.scheduled_end is not null)::int`.as('with_plan'))
    .select(sql<number>`count(*) filter (where t.scheduled_end is not null and t.actual_end <= t.scheduled_end)::int`.as('on_time'))
    .where('t.tenant_id', '=', tenantId).where(tripViewPredicate('completed_today', day)).executeTakeFirstOrThrow();

  const vehicles = await trx.selectFrom('vehicles').select(['id']).where('tenant_id', '=', tenantId).execute();
  const latest = await sql<{ vehicle_id: string; speed: number | null; recorded_at: Date }>`
    SELECT DISTINCT ON (vehicle_id) vehicle_id, speed, recorded_at FROM vehicle_positions
    WHERE tenant_id = ${tenantId} ORDER BY vehicle_id, recorded_at DESC`.execute(trx);
  const pos = new Map(latest.rows.map(r => [r.vehicle_id, r]));
  let moving = 0, stopped = 0, stale = 0, never = 0, lastAt: number | null = null;
  for (const v of vehicles) {
    const p = pos.get(v.id);
    if (!p) { never++; continue; }
    lastAt = Math.max(lastAt ?? 0, +new Date(p.recorded_at));
    const st = telemetryState(p);
    if (st === 'stale') stale++; else if (st === 'moving') moving++; else stopped++;
  }

  // Docks: every facility, the operating day. Separate measures, never one blended number.
  const docks = await trx.selectFrom('warehouse_dock_appointments').select(sql<number>`count(*)::int`.as('n'))
    .where('tenant_id', '=', tenantId).where('compartment_id', 'is not', null).where('status', '!=', 'CANCELLED')
    .where('scheduled_at', '>=', day.start).where('scheduled_at', '<', day.end).executeTakeFirstOrThrow();
  const visits = await trx.selectFrom('seal_appointments')
    .select(sql<number>`count(*) filter (where arrived_at is not null and docked_at is null and gate_out_at is null)::int`.as('waiting'))
    .select(sql<number>`count(*) filter (where docked_at is not null and undocked_at is null)::int`.as('at_dock'))
    .where('tenant_id', '=', tenantId).executeTakeFirstOrThrow();
  const doorStats = await trx.selectFrom('seal_locations').select(sql<number>`count(*)::int`.as('doors')).select(sql<number>`count(*) filter (where blocked_reason is not null)::int`.as('blocked'))
    .where('tenant_id', '=', tenantId).where('location_type', '=', 'dock').executeTakeFirstOrThrow();

  const since30 = new Date(Date.now() - 30 * 86400000);
  const fuel = await trx.selectFrom('fuel_logs').select(sql<number>`coalesce(sum(cost),0)::float8`.as('cost')).select(sql<number>`coalesce(sum(liters),0)::float8`.as('litres')).select(sql<number>`count(*)::int`.as('fills'))
    .where('tenant_id', '=', tenantId).where('logged_at', '>=', since30).executeTakeFirstOrThrow();
  const maint = await trx.selectFrom('maintenance_records').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId).where('status', '=', 'SCHEDULED').executeTakeFirstOrThrow();
  const alerts = await trx.selectFrom('fleet_alerts').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId).where('acknowledged', '=', false).executeTakeFirstOrThrow();
  const horizon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const docs = await trx.selectFrom('vehicle_documents').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId)
    .where('expiry_date', 'is not', null).where('expiry_date', '<=', horizon as any).executeTakeFirstOrThrow();
  const country = (await trx.selectFrom('tenants').select('country').where('id', '=', tenantId).executeTakeFirst())?.country;
  const currency = ({ TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF', BI: 'BIF', ZM: 'ZMW', MW: 'MWK', CD: 'CDF' } as Record<string, string>)[String(country ?? '').toUpperCase()] ?? null;

  const trip = (view: TripView, value: number) => ({ value, unit: 'trips', definition: TRIP_VIEW_DEFINITIONS[view], drill: `/tracking/shipments?view=${view}` });
  const v = (value: number, definition: string, telemetry: string | null) => ({ value, unit: 'vehicles', definition, drill: telemetry ? `/tracking/vehicles?telemetry=${telemetry}` : '/tracking/vehicles' });
  return {
    asOf: new Date().toISOString(), timezone: day.timezone, localDate: day.localDate,
    scope: 'Every vehicle, trip and SEAL facility in this workspace',
    trips: {
      scheduled_today: trip('scheduled_today', scheduled), awaiting_departure: trip('awaiting_departure', awaiting), in_progress: trip('in_progress', inProgress),
      late: trip('late', late), completed_today: trip('completed_today', completed),
      onTimePct: {
        value: onTime.with_plan > 0 ? Math.round((onTime.on_time / onTime.with_plan) * 100) : null, unit: '%',
        definition: `Completed today by their planned end: ${onTime.on_time} of ${onTime.with_plan} completed trips that had a planned end`, drill: '/tracking/shipments?view=completed_today',
      },
    },
    vehicles: {
      total: v(vehicles.length, 'Vehicles registered in this workspace', null),
      moving: v(moving, `Last position within ${FRESH_MINUTES} min and speed above 3 km/h`, 'moving'),
      stopped: v(stopped, `Last position within ${STALE_AFTER_MINUTES} min, not moving`, 'stopped'),
      stale: v(stale, `Last position older than ${STALE_AFTER_MINUTES} min`, 'stale'),
      neverObserved: v(never, 'No position ever received (no tracker or not reporting)', 'none'),
      lastObservationAt: lastAt ? new Date(lastAt).toISOString() : null, freshMinutes: FRESH_MINUTES, staleAfterMinutes: STALE_AFTER_MINUTES,
    },
    docks: {
      appointmentsToday: { value: Number(docks.n), unit: 'bookings', definition: 'Dock bookings at any facility planned to start during the operating day (cancelled excluded)', drill: `/tracking/dock-schedule?date=${day.localDate}` },
      waiting: { value: Number(visits.waiting), unit: 'trucks', definition: 'Trucks recorded at the gate, not yet on a door and not departed', drill: '/tracking/dock-schedule' },
      atDock: { value: Number(visits.at_dock), unit: 'trucks', definition: 'Trucks recorded on a door and not yet off it', drill: '/tracking/dock-schedule' },
      blockedDoors: { value: Number(doorStats.blocked), unit: 'doors', definition: 'Dock doors marked blocked (physically unusable)', drill: '/tracking/dock-schedule' },
      doorsConfigured: { value: Number(doorStats.doors), unit: 'doors', definition: 'Dock doors on SEAL facility plans', drill: '/seal/compartments' },
    },
    maintenanceDue: { value: Number(maint.n), unit: 'jobs', definition: 'Maintenance records scheduled and not yet done', drill: '/tracking/maintenance' },
    openAlerts: { value: Number(alerts.n), unit: 'alerts', definition: 'Fleet alerts not yet acknowledged', drill: '/tracking/alerts' },
    fuel30d: { cost: Number(fuel.cost), litres: Number(fuel.litres), fills: Number(fuel.fills), currency,
      definition: `Fuel fills logged in the last 30 days. Fuel logs carry no currency; amounts are as entered${currency ? ` (workspace currency ${currency})` : ''}.`, drill: '/tracking/fuel' },
    documentsExpiring: { value: Number(docs.n), unit: 'documents', definition: 'Vehicle documents expired or expiring within 30 days', drill: '/tracking/documents' },
  };
}
