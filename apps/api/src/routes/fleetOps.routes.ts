import { TRIP_VIEWS, type TripView } from '@hudumika/types';
import { tripViewPredicate, operatingDay } from '../services/hudufreight-ops.service.js';
import { FLEET_PARTNER_CATEGORIES } from '@hudumika/types';
import { requireEntitlement } from '../middleware/entitlement.js';
import { emitDomainEvent } from '../services/domain-events.service.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';
import { pick } from '../lib/pick.js';

const FLEET_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;

const categoryValues = FLEET_PARTNER_CATEGORIES.map(c => c.type) as [string, ...string[]];
const vendorCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  vendor_type: z.enum(categoryValues).optional(),
  service_capabilities: z.array(z.enum(categoryValues)).max(18).transform(values => [...new Set(values)]).optional(),
  active: z.boolean().optional(),
  phone: z.string().max(50).optional().nullable().or(z.literal('')),
  email: z.string().email().max(200).optional().nullable().or(z.literal('')),
  address: z.string().max(500).optional().nullable().or(z.literal('')),
  notes: z.string().max(2000).optional().nullable().or(z.literal('')),
});
const vendorPatchSchema = vendorCreateSchema.partial().extend({ active: z.boolean().optional() });

const partCreateSchema = z.object({
  part_name: z.string().trim().min(1).max(200),
  part_number: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  quantity: z.number().int().min(0).optional(),
  unit_cost: z.number().min(0).optional(),
  reorder_level: z.number().int().min(0).optional(),
  vendor_id: z.string().uuid().optional(),
  location_id: z.string().uuid().nullable().optional(),
});
const partPatchSchema = partCreateSchema.partial();

// Postgres NUMERIC columns come back from node-postgres as strings — coerce
// before returning to the frontend, or arithmetic like `.toFixed()`/
// `total += x` silently does string concatenation. Same convention as
// gl.service.ts/bills.routes.ts.
function numOrNull(v: unknown): number | null {
  return v == null ? null : Number(v);
}

// device_secret is a real GPS tracker's credential — never round-trip it
// into a driver-detail page every dispatcher can open.
function stripSecret<T extends { device_secret?: unknown }>(v: T): Omit<T, 'device_secret'> {
  const { device_secret, ...rest } = v;
  return rest;
}

// A vehicle/trailer in any of these states is not physically fit to be sent
// out — dispatching one anyway used to be silently possible (POST /trips and
// the status transition below did no validation at all against its own
// state or its existing trips), which is exactly the "impossible state"
// case this module's own design brief calls out by name.
const NON_DISPATCHABLE_VEHICLE_STATUSES = new Set([
  'OUT_OF_SERVICE', 'MAINTENANCE', 'ACCIDENT', 'HELD', 'IMPOUNDED', 'DECOMMISSIONED', 'INACTIVE',
]);
const NON_DISPATCHABLE_TRAILER_STATUSES = new Set(['OUT_OF_SERVICE', 'MAINTENANCE', 'DECOMMISSIONED']);

/**
 * Checked before a trip is created and again before one is actually
 * dispatched (status -> IN_PROGRESS): a vehicle already mid-trip can't also
 * start a second one, a vehicle that's out of service/in maintenance/etc.
 * can't be dispatched at all, a driver already mid-trip can't crew a second
 * vehicle at the same time, and — the two checks a real cross-border haulier
 * actually lives or dies by — a vehicle with an expired registration/
 * insurance/inspection document, or one with genuinely overdue maintenance,
 * cannot be sent out either. `excludeTripId` lets re-dispatching the same
 * trip (e.g. re-PATCHing it to IN_PROGRESS) skip colliding with itself.
 */
export async function assertDispatchable(
  trx: any, tenantId: string, vehicleId: string, driverId: string | null | undefined,
  trailerId?: string | null, excludeTripId?: string
): Promise<string | null> {
  const vehicle = await trx.selectFrom('vehicles').select(['id', 'name', 'status'])
    .where('id', '=', vehicleId).where('tenant_id', '=', tenantId).executeTakeFirst();
  if (!vehicle) return 'Vehicle not found.';
  if (NON_DISPATCHABLE_VEHICLE_STATUSES.has(String(vehicle.status).toUpperCase())) {
    return `${vehicle.name} is marked ${vehicle.status} and cannot be dispatched.`;
  }

  let vehicleBusyQuery = trx.selectFrom('trips').select('id')
    .where('tenant_id', '=', tenantId).where('vehicle_id', '=', vehicleId).where('status', '=', 'IN_PROGRESS');
  if (excludeTripId) vehicleBusyQuery = vehicleBusyQuery.where('id', '!=', excludeTripId);
  if (await vehicleBusyQuery.executeTakeFirst()) {
    return `${vehicle.name} is already on an active trip.`;
  }

  const now = new Date();
  const invalidCertificate = await trx.selectFrom('vehicle_documents as d')
    .innerJoin('comply_certificates as c', 'c.id', 'd.comply_certificate_id')
    .select(['c.name', 'c.status', 'c.expiry_date'])
    .where('d.tenant_id', '=', tenantId).where('c.tenant_id', '=', tenantId).where('d.vehicle_id', '=', vehicleId)
    .where((eb: any) => eb.or([eb('c.status', 'in', ['revoked', 'expired']), eb('c.expiry_date', '<', now)]))
    .executeTakeFirst();
  if (invalidCertificate) return `${invalidCertificate.name} is expired or revoked in Custodia. Renew it before dispatch.`;
  const expiredDoc = await trx.selectFrom('vehicle_documents').select(['doc_type', 'expiry_date'])
    .where('comply_certificate_id', 'is', null)
    .where('vehicle_id', '=', vehicleId).where('tenant_id', '=', tenantId)
    .where('expiry_date', 'is not', null).where('expiry_date', '<', now)
    .orderBy('expiry_date').executeTakeFirst();
  if (expiredDoc) {
    return `${vehicle.name}'s ${expiredDoc.doc_type} expired on ${new Date(expiredDoc.expiry_date).toLocaleDateString()} and cannot be dispatched until it's renewed.`;
  }

  const overdueMaint = await trx.selectFrom('maintenance_records').select(['service_type', 'next_due_date'])
    .where('vehicle_id', '=', vehicleId).where('tenant_id', '=', tenantId)
    .where('status', '=', 'SCHEDULED').where('next_due_date', 'is not', null).where('next_due_date', '<', now)
    .orderBy('next_due_date').executeTakeFirst();
  if (overdueMaint) {
    return `${vehicle.name} has overdue ${overdueMaint.service_type} maintenance (due ${new Date(overdueMaint.next_due_date).toLocaleDateString()}) and cannot be dispatched until it's completed.`;
  }

  if (driverId) {
    const driver = await trx.selectFrom('drivers').select(['id', 'name', 'license_expiry'])
      .where('id', '=', driverId).where('tenant_id', '=', tenantId).executeTakeFirst();
    if (!driver) return 'Driver not found.';
    if (driver.license_expiry && new Date(driver.license_expiry) < new Date()) {
      return `${driver.name}'s license expired on ${new Date(driver.license_expiry).toLocaleDateString()} and cannot be dispatched.`;
    }
    let driverBusyQuery = trx.selectFrom('trips').select('id')
      .where('tenant_id', '=', tenantId).where('driver_id', '=', driverId).where('status', '=', 'IN_PROGRESS');
    if (excludeTripId) driverBusyQuery = driverBusyQuery.where('id', '!=', excludeTripId);
    if (await driverBusyQuery.executeTakeFirst()) {
      return `${driver.name} is already driving another active trip.`;
    }
  }

  if (trailerId) {
    const trailer = await trx.selectFrom('trailers').select(['id', 'name', 'status'])
      .where('id', '=', trailerId).where('tenant_id', '=', tenantId).executeTakeFirst();
    if (!trailer) return 'Trailer not found.';
    if (NON_DISPATCHABLE_TRAILER_STATUSES.has(String(trailer.status).toUpperCase())) {
      return `Trailer ${trailer.name} is marked ${trailer.status} and cannot be dispatched.`;
    }
    let trailerBusyQuery = trx.selectFrom('trips').select('id')
      .where('tenant_id', '=', tenantId).where('trailer_id', '=', trailerId).where('status', '=', 'IN_PROGRESS');
    if (excludeTripId) trailerBusyQuery = trailerBusyQuery.where('id', '!=', excludeTripId);
    if (await trailerBusyQuery.executeTakeFirst()) {
      return `Trailer ${trailer.name} is already coupled to another active trip.`;
    }
    const expiredTrailerDoc = await trx.selectFrom('trailer_documents').select(['doc_type', 'expiry_date'])
      .where('trailer_id', '=', trailerId).where('tenant_id', '=', tenantId)
      .where('expiry_date', 'is not', null).where('expiry_date', '<', now)
      .orderBy('expiry_date').executeTakeFirst();
    if (expiredTrailerDoc) {
      return `Trailer ${trailer.name}'s ${expiredTrailerDoc.doc_type} expired on ${new Date(expiredTrailerDoc.expiry_date).toLocaleDateString()} and cannot be dispatched until it's renewed.`;
    }
  }

  return null;
}

export async function fleetOpsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('tracking'));

  // ── Drivers ──────────────────────────────────────────────────

  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/drivers/stats', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('drivers')
        .select([
          (eb) => eb.fn.count<string>('id').as('total'),
          (eb) => eb.fn.count<string>('id').filterWhere('status', '=', 'ACTIVE').as('active_count'),
          (eb) => eb.fn.count<string>('id').filterWhere('status', '=', 'INACTIVE').as('inactive_count'),
          (eb) => eb.fn.count<string>('id').filterWhere('status', '=', 'SUSPENDED').as('suspended_count'),
        ])
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      const onRoute = await trx.selectFrom('trips')
        .select((eb) => eb.fn.count<string>('driver_id').distinct().as('cnt'))
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '=', 'IN_PROGRESS')
        .where('driver_id', 'is not', null)
        .executeTakeFirst();
      const total = Number(row?.total ?? 0);
      const active = Number(row?.active_count ?? 0);
      const onRouteCount = Number(onRoute?.cnt ?? 0);
      return {
        total,
        available: Math.max(0, active - onRouteCount),
        onRoute: onRouteCount,
        offDuty: total - active,
      };
    });
  });

  fastify.get('/drivers', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      // Pull HR linked email (users) and assigned vehicle details
      const drivers = await trx.selectFrom('drivers as d')
        .leftJoin('users as u', 'u.id', 'd.employee_id')
        .leftJoin('vehicles as v', 'v.id', 'd.assigned_vehicle_id')
        .select([
          'd.id', 'd.name', 'd.phone', 'd.license_number', 'd.license_expiry',
          'd.employee_id', 'd.assigned_vehicle_id', 'd.status', 'd.avatar_url',
          'u.email as hr_email',
          'v.name as vehicle_name', 'v.plate_number as vehicle_plate',
          'v.type as vehicle_type', 'v.color as vehicle_color'
        ])
        .where('d.tenant_id', '=', user.tenant_id)
        .orderBy('d.name')
        .execute();

      // "On Route" is a live fact (an in-progress trip right now), not something
      // stored on the driver row — drivers.status is only ACTIVE/INACTIVE/SUSPENDED.
      const activeTripDriverIds = new Set(
        (await trx.selectFrom('trips').select('driver_id')
          .where('tenant_id', '=', user.tenant_id)
          .where('status', '=', 'IN_PROGRESS')
          .where('driver_id', 'is not', null)
          .execute()
        ).map(t => t.driver_id)
      );

      return drivers.map((d) => ({
        ...d,
        custom_id: `DRV-${d.id.split('-')[0].toUpperCase()}`,
        email: d.hr_email || null,
        status: activeTripDriverIds.has(d.id) ? 'On Route' : d.status === 'ACTIVE' ? 'Available' : 'Off Duty',
      }));
    });
  });

  fastify.get('/drivers/:id/metrics', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };

    return withTenant(user.tenant_id, async (trx) => {
      const driver = await trx.selectFrom('drivers').select('assigned_vehicle_id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!driver) return reply.status(404).send({ error: 'Driver not found' });

      const now = new Date();
      const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

      const trips = await trx.selectFrom('trips').selectAll()
        .where('driver_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .execute();

      // Current/most recent trip drives the top "tracking" card.
      const current = trips.find(t => t.status === 'IN_PROGRESS')
        ?? trips.filter(t => t.status === 'PLANNED').sort((a, b) => (a.scheduled_start ? +new Date(a.scheduled_start) : 0) - (b.scheduled_start ? +new Date(b.scheduled_start) : 0))[0]
        ?? trips.filter(t => t.status === 'COMPLETED').sort((a, b) => (b.actual_end ? +new Date(b.actual_end) : 0) - (a.actual_end ? +new Date(a.actual_end) : 0))[0]
        ?? null;

      let transit_progress_pct: number | null = null;
      if (current) {
        if (current.status === 'COMPLETED') transit_progress_pct = 100;
        else if (current.status === 'IN_PROGRESS' && current.actual_start && current.scheduled_end) {
          const total = +new Date(current.scheduled_end) - +new Date(current.actual_start);
          const elapsed = now.getTime() - +new Date(current.actual_start);
          transit_progress_pct = total > 0 ? Math.max(0, Math.min(100, Math.round((elapsed / total) * 100))) : null;
        }
      }
      const STATUS_LABEL: Record<string, string> = { PLANNED: 'Scheduled', IN_PROGRESS: 'In Transit', COMPLETED: 'Delivered', CANCELLED: 'Cancelled' };

      const completed = trips.filter(t => t.status === 'COMPLETED');
      const deliveriesThisWeek = completed.filter(t => t.actual_end && new Date(t.actual_end) >= weekAgo);
      const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const byDay = new Map(DAY_LABELS.map(d => [d, 0]));
      deliveriesThisWeek.forEach(t => {
        const day = DAY_LABELS[new Date(t.actual_end!).getDay()];
        byDay.set(day, (byDay.get(day) ?? 0) + 1);
      });
      const deliveries_week = DAY_LABELS.map(day => ({ day, value: byDay.get(day) ?? 0 }));

      const withBothDates = completed.filter(t => t.scheduled_end && t.actual_end);
      const onTime = withBothDates.filter(t => new Date(t.actual_end!) <= new Date(t.scheduled_end!));
      const late = withBothDates.filter(t => new Date(t.actual_end!) > new Date(t.scheduled_end!));
      const on_time_rate = withBothDates.length > 0 ? Math.round((onTime.length / withBothDates.length) * 100) : null;

      // No structured "delay reason" taxonomy exists in the schema — bucket
      // honestly by whether a serious vehicle issue was logged around the
      // delayed trip, rather than inventing categories the data can't support.
      let vehicleIssueDelays = 0;
      if (driver.assigned_vehicle_id && late.length > 0) {
        const issues = await trx.selectFrom('vehicle_issues').select(['created_at'])
          .where('vehicle_id', '=', driver.assigned_vehicle_id).where('tenant_id', '=', user.tenant_id)
          .where('severity', 'in', ['HIGH', 'CRITICAL'])
          .execute();
        for (const t of late) {
          const start = t.actual_start ? +new Date(t.actual_start) : (t.scheduled_start ? +new Date(t.scheduled_start) : 0);
          const end = t.actual_end ? +new Date(t.actual_end) : now.getTime();
          if (issues.some(iss => { const ts = +new Date(iss.created_at); return ts >= start && ts <= end; })) vehicleIssueDelays++;
        }
      }
      const otherDelays = late.length - vehicleIssueDelays;

      return {
        tracking_id: current ? `TRIP-${current.id.slice(0, 8).toUpperCase()}` : null,
        transit_status: current ? (STATUS_LABEL[current.status] ?? current.status) : 'No active trip',
        transit_progress_pct,
        origin: current?.origin ?? null,
        destination: current?.destination ?? null,
        eta: current?.scheduled_end ? new Date(current.scheduled_end).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : null,

        deliveries_week,
        total_completed: completed.length,

        on_time_rate,
        on_time_deliveries: onTime.length,

        total_delays: late.length,
        delays: late.length > 0 ? [
          { name: 'Vehicle Issue', value: vehicleIssueDelays, color: '#475569' },
          { name: 'Other Delay', value: otherDelays, color: '#cbd5e1' },
        ].filter(d => d.value > 0) : [],
      };
    });
  });

  fastify.post('/drivers', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = req.body as {
      name: string; phone?: string; license_number?: string; license_expiry?: string;
      employee_id?: string; assigned_vehicle_id?: string;
    };
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('drivers').values({
        tenant_id: user.tenant_id,
        name: body.name,
        phone: body.phone ?? null,
        license_number: body.license_number ?? null,
        license_expiry: body.license_expiry ? new Date(body.license_expiry) : null,
        employee_id: body.employee_id ?? null,
        assigned_vehicle_id: body.assigned_vehicle_id ?? null,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  // HUD-0097 (addendum): the five PATCH routes below (drivers, vendors,
  // trips, maintenance, parts) crashed on a wrong/stale id instead of
  // 404ing — multi-line-chain misses from the original sweep, found by
  // hand while tracing this file.
  fastify.patch('/drivers/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<{
      name: string; phone: string; license_number: string; license_expiry: string;
      employee_id: string; assigned_vehicle_id: string; status: string;
    }>;
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('drivers').set({
        ...body,
        license_expiry: body.license_expiry ? new Date(body.license_expiry) : undefined,
        updated_at: new Date(),
      } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Driver not found' });
      return updated;
    });
  });

  fastify.delete('/drivers/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('drivers').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });

  fastify.get('/drivers/:id/detail', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const driver = await trx.selectFrom('drivers as d')
        .leftJoin('users as u', 'u.id', 'd.employee_id')
        .select([
          'd.id', 'd.name', 'd.phone', 'd.license_number', 'd.license_expiry',
          'd.employee_id', 'd.assigned_vehicle_id', 'd.status', 'd.avatar_url',
          'u.email as hr_email', 'u.created_at as hr_joined_date', 'u.location_id as hr_location_id'
        ])
        .where('d.id', '=', id).where('d.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!driver) return reply.status(404).send({ error: 'Driver not found' });

      // custom_id is a real, derivable display code (not fabricated data);
      // email/joined_date/address below are left null rather than backed by
      // an invented email domain, a hardcoded 2022 join date, or a US postal
      // address for a driver who has none of these on file — an absent field
      // renders as "Not on file" in the UI, which is the honest state.
      const custom_id = `EMP-${id.split('-')[0].toUpperCase()}`;
      const email = driver.hr_email || null;
      const joined_date = driver.hr_joined_date || null;
      const address = null;

      const vehicle = driver.assigned_vehicle_id
        ? await trx.selectFrom('vehicles').selectAll()
            .where('id', '=', driver.assigned_vehicle_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst()
        : null;

      const tripRows = await trx.selectFrom('trips').selectAll()
        .where('driver_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .orderBy('created_at', 'desc').limit(20).execute();

      // Only real trip columns — this used to attach a fixed set of invented
      // per-trip numbers (item counts, "fuel per litre" in dollars, an
      // odometer in miles) lifted wholesale from a parcel-courier UI template
      // and never actually computed from anything, so every trip for every
      // driver showed the exact same numbers. Bulk-freight trucking has no
      // "deliverable items"/"cases" concept to begin with; the real,
      // meaningful fields for a trip already exist on this row.
      const trips = tripRows.map(r => ({
        ...r,
        distance_km: numOrNull(r.distance_km),
        cargo_weight_kg: numOrNull(r.cargo_weight_kg),
        load_capacity_pct: numOrNull(r.load_capacity_pct),
        delivery_id: `TRIP-${r.id.slice(0, 8).toUpperCase()}`,
      }));

      const fuelLogRows = await trx.selectFrom('fuel_logs').selectAll()
        .where('driver_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .orderBy('logged_at', 'desc').limit(20).execute();
      const fuelLogs = fuelLogRows.map(r => ({ ...r, liters: Number(r.liters), cost: numOrNull(r.cost), odometer_km: numOrNull(r.odometer_km) }));

      // custom_code/condition are real display derivations (a short id slice,
      // the vehicle's own status field) — last_checking and capacity_kg are
      // left out rather than backed by a fixed "18 January 2024"/"782 kg"
      // that doesn't change per vehicle: the vehicle master record has no
      // inspection-date or payload-capacity field yet (a real data-model gap,
      // not something this endpoint should paper over with a constant).
      return {
        driver: { ...driver, custom_id, email, joined_date, address },
        vehicle: vehicle ? { ...stripSecret(vehicle), custom_code: `FBL-${vehicle.id.slice(0, 8).toUpperCase()}`, condition: vehicle.status } : null,
        trips, fuel_logs: fuelLogs
      };
    });
  });

  // ── Vehicle Vendors ──────────────────────────────────────────

  fastify.get('/vendors', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const vendors = await trx.selectFrom('vehicle_vendors').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('name').execute();

      if (vendors.length === 0) return [];

      const [maintenanceCounts, partsCounts, fuelCounts, expenseCounts] = await Promise.all([
        sql<{ vendor_id: string; count: number; total_cost: number }>`
          SELECT vendor_id, COUNT(*)::int as count, COALESCE(SUM(cost), 0)::numeric as total_cost
          FROM maintenance_records
          WHERE tenant_id = ${user.tenant_id} AND vendor_id IS NOT NULL
          GROUP BY vendor_id
        `.execute(trx),
        sql<{ vendor_id: string; count: number; total_value: number }>`
          SELECT vendor_id, COUNT(*)::int as count, COALESCE(SUM(quantity * COALESCE(unit_cost, 0)), 0)::numeric as total_value
          FROM parts_stock
          WHERE tenant_id = ${user.tenant_id} AND vendor_id IS NOT NULL
          GROUP BY vendor_id
        `.execute(trx),
        sql<{ vendor_id: string; count: number; total_cost: number; total_liters: number }>`
          SELECT vendor_id, COUNT(*)::int as count, COALESCE(SUM(cost), 0)::numeric as total_cost, COALESCE(SUM(liters), 0)::numeric as total_liters
          FROM fuel_logs
          WHERE tenant_id = ${user.tenant_id} AND vendor_id IS NOT NULL
          GROUP BY vendor_id
        `.execute(trx),
        sql<{ vendor_id: string; count: number; total_amount: number }>`
          SELECT vendor_id, COUNT(*)::int as count, COALESCE(SUM(amount), 0)::numeric as total_amount
          FROM vehicle_expenses
          WHERE tenant_id = ${user.tenant_id} AND vendor_id IS NOT NULL
          GROUP BY vendor_id
        `.execute(trx),
      ]);

      const mByVendor = new Map(maintenanceCounts.rows.map(m => [m.vendor_id, { count: m.count, total: Number(m.total_cost) }]));
      const pByVendor = new Map(partsCounts.rows.map(p => [p.vendor_id, { count: p.count, total: Number(p.total_value) }]));
      const fByVendor = new Map(fuelCounts.rows.map(f => [f.vendor_id, { count: f.count, total: Number(f.total_cost), liters: Number(f.total_liters) }]));
      const eByVendor = new Map(expenseCounts.rows.map(e => [e.vendor_id, { count: e.count, total: Number(e.total_amount) }]));

      return vendors.map(v => {
        const m = mByVendor.get(v.id) ?? { count: 0, total: 0 };
        const p = pByVendor.get(v.id) ?? { count: 0, total: 0 };
        const f = fByVendor.get(v.id) ?? { count: 0, total: 0, liters: 0 };
        const e = eByVendor.get(v.id) ?? { count: 0, total: 0 };
        const totalSpend = m.total + f.total + e.total;
        const totalRecords = m.count + p.count + f.count + e.count;

        return {
          ...v,
          maintenance_count: m.count,
          maintenance_spend: m.total,
          parts_count: p.count,
          parts_inventory_value: p.total,
          fuel_logs_count: f.count,
          fuel_spend: f.total,
          fuel_liters: f.liters,
          expenses_count: e.count,
          expenses_spend: e.total,
          total_spend: totalSpend,
          total_records: totalRecords,
        };
      });
    });
  });

  fastify.get('/vendors/:id', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const vendor = await trx.selectFrom('vehicle_vendors').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!vendor) return reply.status(404).send({ error: 'Vendor not found' });

      const [maintenance, parts, fuel, expenses] = await Promise.all([
        trx.selectFrom('maintenance_records as mr')
          .leftJoin('vehicles as v', 'v.id', 'mr.vehicle_id')
          .select(['mr.id', 'mr.service_type', 'mr.cost', 'mr.service_date', 'mr.next_due_date', 'v.name as vehicle_name', 'v.plate_number as vehicle_plate'])
          .where('mr.tenant_id', '=', user.tenant_id)
          .where('mr.vendor_id', '=', id)
          .orderBy('mr.service_date', 'desc')
          .limit(20)
          .execute(),
        trx.selectFrom('parts_stock')
          .select(['id', 'part_name', 'part_number', 'category', 'quantity', 'unit_cost', 'reorder_level'])
          .where('tenant_id', '=', user.tenant_id)
          .where('vendor_id', '=', id)
          .orderBy('part_name')
          .limit(30)
          .execute(),
        trx.selectFrom('fuel_logs as fl')
          .leftJoin('vehicles as v', 'v.id', 'fl.vehicle_id')
          .select(['fl.id', 'fl.liters', 'fl.cost', 'fl.logged_at', 'v.name as vehicle_name', 'v.plate_number as vehicle_plate'])
          .where('fl.tenant_id', '=', user.tenant_id)
          .where('fl.vendor_id', '=', id)
          .orderBy('fl.logged_at', 'desc')
          .limit(20)
          .execute(),
        trx.selectFrom('vehicle_expenses as ve')
          .leftJoin('vehicles as v', 'v.id', 've.vehicle_id')
          .select(['ve.id', 've.category', 've.amount', 've.expense_date', 've.description', 'v.name as vehicle_name', 'v.plate_number as vehicle_plate'])
          .where('ve.tenant_id', '=', user.tenant_id)
          .where('ve.vendor_id', '=', id)
          .orderBy('ve.expense_date', 'desc')
          .limit(20)
          .execute(),
      ]);

      return {
        vendor,
        maintenance: maintenance.map(m => ({ ...m, cost: numOrNull(m.cost) })),
        parts: parts.map(p => ({ ...p, unit_cost: numOrNull(p.unit_cost) })),
        fuel: fuel.map(f => ({ ...f, liters: Number(f.liters), cost: numOrNull(f.cost) })),
        expenses: expenses.map(e => ({ ...e, amount: Number(e.amount) })),
      };
    });
  });

  fastify.post('/vendors', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = vendorCreateSchema.parse(req.body);
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('vehicle_vendors').values({
        tenant_id: user.tenant_id,
        name: body.name,
        vendor_type: body.vendor_type ?? 'WORKSHOP',
        service_capabilities: body.service_capabilities ?? [],
        active: body.active ?? true,
        phone: body.phone ?? null,
        email: body.email ?? null,
        address: body.address ?? null,
        notes: body.notes ?? null,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  fastify.patch('/vendors/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = vendorPatchSchema.parse(req.body);
    const patch = pick(body, ['name', 'vendor_type', 'service_capabilities', 'phone', 'email', 'address', 'notes', 'active']);
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('vehicle_vendors').set({ ...patch, updated_at: new Date() } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Vendor not found' });
      return updated;
    });
  });

  fastify.delete('/vendors/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('vehicle_vendors').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });

  // ── Trips ────────────────────────────────────────────────────

  fastify.get('/trips', async (req) => {
    const user = req.user;
    const { status, view } = req.query as { status?: string; view?: string };
    return withTenant(user.tenant_id, async (trx) => {
      let q = trx.selectFrom('trips as t').selectAll('t').where('t.tenant_id', '=', user.tenant_id);
      if (status) q = q.where('t.status', '=', status);
      // ?view= uses the exact predicate behind the dashboard figure (hudufreight-ops.service.ts).
      if (view) {
        if (!(TRIP_VIEWS as readonly string[]).includes(view)) return [];
        q = q.where(tripViewPredicate(view as TripView, await operatingDay(trx as any, user.tenant_id)));
      }
      const rows = await q.orderBy('t.created_at', 'desc').limit(500).execute();

      // Best-effort ref_number lookup for linked shipments — shipment_cases
      // is a separate (ClearOS) app's table with no FK, so resolve manually
      // and tolerate the tenant not having ClearOS enabled at all.
      const shipmentIds = [...new Set(rows.map(r => r.shipment_id).filter((x): x is string => !!x))];
      const refByShipment = new Map<string, string>();
      if (shipmentIds.length > 0) {
        try {
          const shipments = await trx.selectFrom('shipment_cases').select(['id', 'ref_number'])
            .where('tenant_id', '=', user.tenant_id).where('id', 'in', shipmentIds).execute();
          for (const s of shipments) refByShipment.set(s.id, s.ref_number);
        } catch { /* clearos not provisioned for this tenant — leave refs blank */ }
      }

      return rows.map(r => ({
        ...r, distance_km: numOrNull(r.distance_km),
        cargo_weight_kg: numOrNull(r.cargo_weight_kg), cargo_temp_c: numOrNull(r.cargo_temp_c),
        load_capacity_pct: numOrNull(r.load_capacity_pct),
        shipment_ref: r.shipment_id ? (refByShipment.get(r.shipment_id) ?? null) : null,
      }));
    });
  });

  fastify.get('/trips/:id', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('trips').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Trip not found.' });

      let shipment_ref: string | null = null;
      if (row.shipment_id) {
        try {
          const sc = await trx.selectFrom('shipment_cases').select('ref_number')
            .where('id', '=', row.shipment_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
          shipment_ref = sc?.ref_number ?? null;
        } catch { /* clearos not provisioned */ }
      }

      return {
        ...row,
        distance_km: numOrNull(row.distance_km),
        cargo_weight_kg: numOrNull(row.cargo_weight_kg),
        cargo_temp_c: numOrNull(row.cargo_temp_c),
        load_capacity_pct: numOrNull(row.load_capacity_pct),
        shipment_ref,
      };
    });
  });

  fastify.post('/trips', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const body = req.body as {
      vehicle_id: string; driver_id?: string; trailer_id?: string; customer_id?: string;
      origin?: string; destination?: string; scheduled_start?: string; scheduled_end?: string;
      cargo_desc?: string; notes?: string;
      cargo_type?: string; cargo_weight_kg?: number; cargo_temp_c?: number; load_capacity_pct?: number;
      shipment_id?: string; idempotency_key?: string;
    };
    return withTenant(user.tenant_id, async (trx) => {
      // Dispatch across a workflow boundary (ClearOS handing a cleared
      // shipment to HuduFreight for haulage, or any caller that can retry
      // on a timeout) must not double-book a vehicle on a resend. A plain
      // INSERT had no dedup at all — this is the real gap "safe retries"
      // meant to catch before this workflow is ever split across services.
      // Not a uniqueness constraint on shipment_id itself: one shipment can
      // legitimately need more than one trip (multi-leg transport), so the
      // caller states retry identity explicitly instead.
      if (body.idempotency_key) {
        const existing = await trx.selectFrom('trips').selectAll()
          .where('tenant_id', '=', user.tenant_id).where('idempotency_key', '=', body.idempotency_key)
          .executeTakeFirst();
        if (existing) return existing;
      }

      const blocker = await assertDispatchable(trx, user.tenant_id, body.vehicle_id, body.driver_id, body.trailer_id);
      if (blocker) return reply.status(400).send({ error: blocker });

      // The check above and this insert are not atomic — two concurrent
      // retries with the same key can both pass the check and race to
      // insert. idx_trips_tenant_idempotency_key (migration 704) is the
      // actual guarantee; a unique_violation here means the other request
      // won, so return its row instead of surfacing a raw 500 to a caller
      // that did exactly the right thing by retrying. PostgreSQL marks the
      // whole transaction aborted after any failed statement, so the
      // fallback SELECT in the catch block needs its own SAVEPOINT to run
      // at all — see hr.routes.ts's bestEffortInTransaction for the same
      // pattern (found missing here while verifying this exact race live).
      if (body.idempotency_key) await sql`SAVEPOINT trip_insert`.execute(trx);
      let trip;
      try {
        trip = await trx.insertInto('trips').values({
          tenant_id: user.tenant_id,
          vehicle_id: body.vehicle_id,
          driver_id: body.driver_id ?? null,
          trailer_id: body.trailer_id ?? null,
          customer_id: body.customer_id ?? null,
          origin: body.origin ?? null,
          destination: body.destination ?? null,
          scheduled_start: body.scheduled_start ? new Date(body.scheduled_start) : null,
          scheduled_end: body.scheduled_end ? new Date(body.scheduled_end) : null,
          cargo_desc: body.cargo_desc ?? null,
          cargo_type: body.cargo_type ?? null,
          cargo_weight_kg: body.cargo_weight_kg ?? null,
          cargo_temp_c: body.cargo_temp_c ?? null,
          load_capacity_pct: body.load_capacity_pct ?? null,
          notes: body.notes ?? null,
          shipment_id: body.shipment_id ?? null,
          job_type: body.shipment_id ? 'CLEARANCE_LINKED' : 'TRANSPORT_ONLY',
          created_by: user.sub,
          idempotency_key: body.idempotency_key ?? null,
        } as any).returningAll().executeTakeFirstOrThrow();
        if (body.idempotency_key) await sql`RELEASE SAVEPOINT trip_insert`.execute(trx);
      } catch (err: any) {
        if (body.idempotency_key && err?.code === '23505') {
          await sql`ROLLBACK TO SAVEPOINT trip_insert`.execute(trx);
          await sql`RELEASE SAVEPOINT trip_insert`.execute(trx);
          const existing = await trx.selectFrom('trips').selectAll()
            .where('tenant_id', '=', user.tenant_id).where('idempotency_key', '=', body.idempotency_key)
            .executeTakeFirstOrThrow();
          return existing;
        }
        throw err;
      }

      // The haulage leg of a consignment's journey has been booked.
      emitDomainEvent(trx, user.tenant_id, {
        type: 'trip.created', sourceApp: 'tracking', entityType: 'trip', entityId: trip.id, actorId: user.sub,
        payload: {
          shipmentId: body.shipment_id ?? null,
          origin: body.origin ?? null,
          destination: body.destination ?? null,
          jobType: body.shipment_id ? 'CLEARANCE_LINKED' : 'TRANSPORT_ONLY',
        },
      }).catch(err => console.error('[Fleet] trip.created emit failed:', err.message));

      return trip;
    });
  });

  // ── Cross-border (migration 396) ────────────────────────────────
  // border_crossings already existed (border name, country_from/to,
  // arrival/cleared timestamps, customs_ref, status) but only for the older
  // road_consignments/consignment_trips pair — a real dispatched trip had no
  // way to record a border event at all. fleet_trip_id extends the same
  // table rather than duplicating its shape. A trip can carry any number of
  // crossings in sequence (Country A -> border -> Country B -> border ->
  // Country C) without a schema change per corridor.

  fastify.get('/trips/:id/border-crossings', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const trip = await trx.selectFrom('trips').select('id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!trip) return reply.status(404).send({ error: 'Trip not found' });
      return trx.selectFrom('border_crossings').selectAll()
        .where('fleet_trip_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .orderBy('created_at').execute();
    });
  });

  fastify.post('/trips/:id/border-crossings', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as {
      border_name: string; country_from: string; country_to: string;
      customs_ref?: string; notes?: string;
    };
    return withTenant(user.tenant_id, async (trx) => {
      const trip = await trx.selectFrom('trips').select('id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!trip) return reply.status(404).send({ error: 'Trip not found' });

      const crossing = await trx.insertInto('border_crossings').values({
        tenant_id: user.tenant_id,
        fleet_trip_id: id,
        border_name: body.border_name,
        country_from: body.country_from,
        country_to: body.country_to,
        arrival_at: new Date(),
        status: 'PENDING',
        customs_ref: body.customs_ref ?? null,
        notes: body.notes ?? null,
      } as any).returningAll().executeTakeFirstOrThrow();

      emitDomainEvent(trx, user.tenant_id, {
        type: 'trip.border_crossing_recorded', sourceApp: 'tracking', entityType: 'trip', entityId: id, actorId: user.sub,
        payload: { borderName: body.border_name, countryFrom: body.country_from, countryTo: body.country_to },
      }).catch(err => console.error('[Fleet] border_crossing emit failed:', err.message));

      return crossing;
    });
  });

  fastify.patch('/border-crossings/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<{
      status: string; delay_reason: string; customs_ref: string; documents_checked: boolean; notes: string;
    }>;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('border_crossings').select('id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Border crossing not found' });

      return trx.updateTable('border_crossings').set({
        ...body,
        cleared_at: body.status === 'CLEARED' ? new Date() : undefined,
      } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/trips/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<{
      driver_id: string; trailer_id: string; customer_id: string; origin: string; destination: string;
      scheduled_start: string; scheduled_end: string; actual_start: string; actual_end: string;
      status: string; cargo_desc: string; distance_km: number; notes: string;
      cargo_type: string; cargo_weight_kg: number; cargo_temp_c: number; load_capacity_pct: number;
    }>;
    return withTenant(user.tenant_id, async (trx) => {
      // The actual "dispatch" moment — re-check right here rather than only
      // at creation, since a trip can sit PLANNED for days before this and
      // the vehicle/driver/trailer's real-world state can change in the
      // meantime (sent for repairs, put on another trip some other way,
      // license or a document lapsed).
      if (body.status === 'IN_PROGRESS') {
        const trip = await trx.selectFrom('trips').select(['vehicle_id', 'driver_id', 'trailer_id'])
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!trip) return reply.status(404).send({ error: 'Trip not found.' });
        const driverId = body.driver_id !== undefined ? body.driver_id : trip.driver_id;
        const trailerId = body.trailer_id !== undefined ? body.trailer_id : trip.trailer_id;
        const blocker = await assertDispatchable(trx, user.tenant_id, trip.vehicle_id, driverId, trailerId, id);
        if (blocker) return reply.status(400).send({ error: blocker });
      }

      const updated = await trx.updateTable('trips').set({
        ...body,
        scheduled_start: body.scheduled_start ? new Date(body.scheduled_start) : undefined,
        scheduled_end: body.scheduled_end ? new Date(body.scheduled_end) : undefined,
        actual_start: body.actual_start
          ? new Date(body.actual_start)
          : body.status === 'IN_PROGRESS' ? sql<Date>`coalesce(actual_start, now())` : undefined,
        actual_end: body.actual_end ? new Date(body.actual_end) : undefined,
        updated_at: new Date(),
      } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      // Only reachable when body.status !== 'IN_PROGRESS' — that branch
      // above already checked existence. A bad id with any other patch
      // body used to crash here instead of 404ing.
      if (!updated) return reply.status(404).send({ error: 'Trip not found.' });
      return updated;
    });
  });

  fastify.delete('/trips/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('trips').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });

  // ── Trip expenses → customer invoice (migration 260) ────────────
  //
  // Confirmed by direct research that no such bridge existed anywhere in
  // HuduFreight before this — ClearOS already bridges shipment `expenses`
  // (is_revenue=true) into sales_invoices on Finalize Invoice
  // (finance.routes.ts), and SEAL already bridges bonded-storage accrual
  // the same way (seal-billing.service.ts generateStorageInvoice). This
  // follows SEAL's shape exactly: a standalone Draft sales_invoices row,
  // left Draft deliberately so GL posting stays inside FinOps's own
  // POST /v1/invoices flow — not duplicated here.

  fastify.get('/trips/:id/expenses', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const trip = await trx.selectFrom('trips').select('id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!trip) return reply.status(404).send({ error: 'Trip not found' });
      const rows = await trx.selectFrom('vehicle_expenses').selectAll()
        .where('trip_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .orderBy('expense_date', 'desc').execute();
      return rows.map(r => ({ ...r, amount: Number(r.amount) }));
    });
  });

  fastify.post('/trips/:id/bill-expenses', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const trip = await trx.selectFrom('trips').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!trip) return reply.status(404).send({ error: 'Trip not found' });

      // A trip carries an optional direct customer_id, or an optional link
      // to a ClearOS shipment (which has its own customer) — either is
      // enough to know who to bill; neither means there's genuinely no one
      // to invoice yet.
      let customerId = trip.customer_id;
      let shipmentRef: string | null = null;
      if (trip.shipment_id) {
        const shipment = await trx.selectFrom('shipment_cases').select(['ref_number', 'customer_id'])
          .where('id', '=', trip.shipment_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (shipment) {
          shipmentRef = shipment.ref_number;
          customerId = customerId ?? shipment.customer_id;
        }
      }
      if (!customerId) {
        return reply.status(400).send({ error: 'This trip has no customer to bill — set a customer on the trip, or link it to a shipment.' });
      }

      const billable = await trx.selectFrom('vehicle_expenses').selectAll()
        .where('trip_id', '=', id).where('tenant_id', '=', user.tenant_id)
        .where('billable', '=', true).where('invoice_id', 'is', null)
        .execute();
      if (billable.length === 0) {
        return reply.status(400).send({ error: 'No billable, not-yet-invoiced expenses on this trip.' });
      }

      const invoice = await trx.insertInto('sales_invoices').values({
        tenant_id: user.tenant_id,
        invoice_number: `FLEET-${Date.now()}`,
        shipment_ref: shipmentRef ?? trip.id,
        customer_id: customerId,
        client_address: '[]',
        bill_date: new Date(),
        status: 'Draft',
        received: 0,
        version: 1,
        notes: `Trip expenses — ${trip.origin ?? '—'} → ${trip.destination ?? '—'}.`,
        created_by: user.sub,
      } as any).returningAll().executeTakeFirstOrThrow();

      await trx.insertInto('sales_invoice_lines').values(
        billable.map((e, i) => ({
          invoice_id: invoice.id,
          name: `${e.category}${e.description ? ` — ${e.description}` : ''}`,
          unit: 'FLAT',
          rate: Number(e.amount),
          qty: 1,
          line_group: 'other',
          currency: 'TZS',
          sort_order: i,
        }))
      ).execute();

      await trx.updateTable('vehicle_expenses').set({ invoice_id: invoice.id })
        .where('id', 'in', billable.map(e => e.id)).where('tenant_id', '=', user.tenant_id).execute();

      return { invoice, billed_count: billable.length };
    });
  });

  // ── Maintenance ──────────────────────────────────────────────

  fastify.get('/maintenance/stats', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await sql<{
        total: string; done_this_month: string; upcoming: string; overdue: string; total_cost: string;
      }>`
        SELECT count(*)::text AS total,
               count(*) FILTER (WHERE status = 'COMPLETED'
                 AND date_trunc('month', service_date) = date_trunc('month', current_date))::text AS done_this_month,
               count(*) FILTER (WHERE status = 'SCHEDULED'
                 AND next_due_date > current_date)::text AS upcoming,
               count(*) FILTER (WHERE status = 'SCHEDULED'
                 AND next_due_date <= current_date)::text AS overdue,
               coalesce(sum(cost), 0)::text AS total_cost
        FROM maintenance_records
        WHERE tenant_id = ${user.tenant_id}
      `.execute(trx);
      const r = row.rows[0];
      return {
        total: Number(r?.total ?? 0),
        doneThisMonth: Number(r?.done_this_month ?? 0),
        upcoming: Number(r?.upcoming ?? 0),
        overdue: Number(r?.overdue ?? 0),
        totalCost: Number(r?.total_cost ?? 0),
      };
    });
  });

  fastify.get('/maintenance', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('maintenance_records').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('service_date', 'desc').limit(500).execute();
      return rows.map(r => ({
        ...r, cost: numOrNull(r.cost), odometer_km: numOrNull(r.odometer_km),
        next_due_odometer: numOrNull(r.next_due_odometer),
      }));
    });
  });

  fastify.post('/maintenance', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = req.body as {
      vehicle_id: string; vendor_id?: string; service_type: string; description?: string;
      cost?: number; odometer_km?: number; service_date?: string;
      next_due_date?: string; next_due_odometer?: number; status?: string;
    };
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('maintenance_records').values({
        tenant_id: user.tenant_id,
        vehicle_id: body.vehicle_id,
        vendor_id: body.vendor_id ?? null,
        service_type: body.service_type,
        description: body.description ?? null,
        cost: body.cost ?? null,
        odometer_km: body.odometer_km ?? null,
        service_date: body.service_date ? new Date(body.service_date) : new Date(),
        next_due_date: body.next_due_date ? new Date(body.next_due_date) : null,
        next_due_odometer: body.next_due_odometer ?? null,
        status: body.status ?? undefined,
        created_by: user.sub,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  fastify.patch('/maintenance/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<{
      vendor_id: string; service_type: string; description: string;
      cost: number; odometer_km: number; service_date: string;
      next_due_date: string; next_due_odometer: number; status: string;
    }>;
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('maintenance_records').set({
        ...body,
        service_date: body.service_date ? new Date(body.service_date) : undefined,
        next_due_date: body.next_due_date ? new Date(body.next_due_date) : undefined,
      } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Maintenance record not found' });
      return updated;
    });
  });

  fastify.delete('/maintenance/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('maintenance_records').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });

  // ── Parts Stock ──────────────────────────────────────────────

  fastify.get('/parts/:id/movements', async (req) => {
    const { id } = req.params as { id: string };
    return withTenant(req.user.tenant_id, trx => trx.selectFrom('parts_stock_movements').selectAll().where('tenant_id', '=', req.user.tenant_id).where('part_id', '=', id).orderBy('created_at', 'desc').limit(200).execute());
  });

  fastify.post('/parts/:id/movements', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ quantity_delta: z.number().int().min(-1000000).max(1000000).refine(v => v !== 0), reason: z.string().trim().min(1).max(1000) }).parse(req.body);
    return withTenant(req.user.tenant_id, async trx => {
      const part = await trx.selectFrom('parts_stock').selectAll().where('tenant_id', '=', req.user.tenant_id).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!part || part.archived_at) return reply.status(404).send({ error: 'Part not found' });
      const balance = part.quantity + body.quantity_delta;
      if (balance < 0) return reply.status(409).send({ error: 'Insufficient stock. The balance cannot be negative.' });
      await trx.updateTable('parts_stock').set({ quantity: balance, updated_at: new Date() }).where('tenant_id', '=', req.user.tenant_id).where('id', '=', id).execute();
      return trx.insertInto('parts_stock_movements').values({ tenant_id: req.user.tenant_id, part_id: id, quantity_delta: body.quantity_delta, balance_after: balance, reason: body.reason, created_by: req.user.sub }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.addHook('preHandler', async (req, reply) => {
    if (!req.routeOptions.url?.includes('/parts') || !['POST', 'PATCH'].includes(req.method)) return;
    const body = req.body as Record<string, unknown>;
    if (!body) return;
    return withTenant(req.user.tenant_id, async trx => {
      for (const [key, table] of [['vendor_id', 'vehicle_vendors'], ['location_id', 'warehouse_locations']] as const) {
        if (!body[key]) continue;
        if (!z.string().uuid().safeParse(body[key]).success) return reply.status(400).send({ error: `Invalid ${key}` });
        if (!await trx.selectFrom(table).select('id').where('id', '=', body[key] as string).where('tenant_id', '=', req.user.tenant_id).executeTakeFirst()) return reply.status(404).send({ error: `${key} not found` });
      }
      if (req.method === 'PATCH' && body.quantity !== undefined) return reply.status(409).send({ error: 'Record a stock movement with a reason to change quantity.' });
    });
  });

  fastify.get('/parts', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('parts_stock').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('archived_at', 'is', null)
        .orderBy('part_name').execute();
      return rows.map(r => ({ ...r, unit_cost: numOrNull(r.unit_cost) }));
    });
  });

  fastify.post('/parts', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = partCreateSchema.parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const part = await trx.insertInto('parts_stock').values({
        tenant_id: user.tenant_id,
        part_name: body.part_name,
        part_number: body.part_number ?? null,
        category: body.category ?? null,
        quantity: body.quantity ?? 0,
        unit_cost: body.unit_cost ?? null,
        reorder_level: body.reorder_level ?? 5,
        vendor_id: body.vendor_id ?? null,
        location_id: body.location_id ?? null,
      } as any).returningAll().executeTakeFirstOrThrow()
      if (part.quantity > 0) await trx.insertInto('parts_stock_movements').values({ tenant_id: user.tenant_id, part_id: part.id, quantity_delta: part.quantity, balance_after: part.quantity, reason: 'Opening balance', created_by: user.sub }).execute();
      return part;
    });
  });

  fastify.patch('/parts/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = partPatchSchema.parse(req.body);
    const patch = pick(body, ['part_name', 'part_number', 'category', 'unit_cost', 'reorder_level', 'vendor_id', 'location_id']);
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('parts_stock').set({ ...patch, updated_at: new Date() } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Part not found' });
      return updated;
    });
  });

  fastify.delete('/parts/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const part = await trx.selectFrom('parts_stock').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!part) return reply.status(404).send({ error: 'Part not found' });
      if (part.quantity !== 0) return reply.status(409).send({ error: 'Issue or adjust remaining stock before archiving this part.' });
      await trx.updateTable('parts_stock').set({ archived_at: new Date() }).where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { ok: true };
    });
  });

  // ── Fuel Logs ────────────────────────────────────────────────

  fastify.get('/fuel/stats', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await sql<{
        total: string; total_liters: string; total_cost: string;
      }>`
        SELECT count(*)::text AS total,
               coalesce(sum(liters), 0)::text AS total_liters,
               coalesce(sum(cost), 0)::text AS total_cost
        FROM fuel_logs
        WHERE tenant_id = ${user.tenant_id}
      `.execute(trx);
      const r = row.rows[0];
      const totalLiters = Number(r?.total_liters ?? 0);
      const totalCost = Number(r?.total_cost ?? 0);
      return {
        total: Number(r?.total ?? 0),
        totalLiters,
        totalCost,
        avgCostPerLiter: totalLiters > 0 ? Math.round((totalCost / totalLiters) * 100) / 100 : 0,
      };
    });
  });

  fastify.get('/fuel', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('fuel_logs')
        .leftJoin('vehicles', 'vehicles.id', 'fuel_logs.vehicle_id')
        .leftJoin('drivers', 'drivers.id', 'fuel_logs.driver_id')
        .selectAll('fuel_logs')
        .select(['vehicles.name as vehicle_name', 'vehicles.plate_number as vehicle_plate', 'drivers.name as driver_name'])
        .where('fuel_logs.tenant_id', '=', user.tenant_id)
        .orderBy('fuel_logs.logged_at', 'desc').limit(500).execute();
      return rows.map(r => ({ ...r, liters: Number(r.liters), cost: numOrNull(r.cost), odometer_km: numOrNull(r.odometer_km) }));
    });
  });

  fastify.post('/fuel', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = req.body as {
      vehicle_id: string; driver_id?: string; liters: number; cost?: number;
      odometer_km?: number; station?: string; vendor_id?: string; logged_at?: string;
    };
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('fuel_logs').values({
        tenant_id: user.tenant_id,
        vehicle_id: body.vehicle_id,
        driver_id: body.driver_id ?? null,
        liters: body.liters,
        cost: body.cost ?? null,
        odometer_km: body.odometer_km ?? null,
        station: body.station ?? null,
        vendor_id: body.vendor_id ?? null,
        logged_at: body.logged_at ? new Date(body.logged_at) : new Date(),
        created_by: user.sub,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  fastify.delete('/fuel/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('fuel_logs').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });
}
