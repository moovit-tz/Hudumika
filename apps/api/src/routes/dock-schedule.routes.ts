import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import * as Dock from '../services/dock-schedule.service.js';
import { operationsSummary } from '../services/hudufreight-ops.service.js';

/**
 * HuduFreight dock schedule, /v1/tracking/dock. The plan for every door at a SEAL facility.
 * All rules live in dock-schedule.service.ts; these handlers validate input and map errors.
 */
const FLEET_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;
const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function sendDockError(reply: FastifyReply, err: any) {
  if (err instanceof Dock.DockError) return reply.status(err.statusCode).send({ error: err.message, message: err.message, ...(err.details ? { details: err.details } : {}) });
  if (err?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: err.issues });
  if (err?.code === '23P01') return reply.status(409).send({ error: 'That door is already taken for part of that time.' });
  if (err?.code === '23505' && String(err.constraint).includes('door_occupied')) return reply.status(409).send({ error: 'Another truck is recorded on that door; record it leaving first.' });
  if (err?.code === 'P0001') return reply.status(409).send({ error: String(err.message) });
  reply.log.error(err);
  return reply.status(500).send({ error: 'Unable to process the request.' });
}

export async function dockScheduleRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('tracking'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });
  const writers = { preHandler: requireRole(...FLEET_ROLES) };
  const T = (r: any) => r.user.tenant_id as string;

  // Dashboard figures, each with its definition, scope, period and drill-down.
  fastify.get('/operations-summary', async (request: any, reply) => {
    try { return await withTenant(T(request), trx => operationsSummary(trx as any, T(request))); }
    catch (e) { return sendDockError(reply, e); }
  });

  // Facilities with their dock doors (from the SEAL facility plan).
  fastify.get('/dock/facilities', async (request: any, reply) => {
    try {
      return await withTenant(T(request), async trx => {
        const rows = await trx.selectFrom('seal_compartments as c')
          .leftJoin('seal_locations as d', join => join.onRef('d.compartment_id', '=', 'c.id').on('d.tenant_id', '=', T(request)).on('d.location_type', '=', 'dock'))
          .select(['c.id', 'c.name', 'c.code', 'c.timezone'])
          .select(eb => eb.fn.count<number>('d.id').as('doors'))
          .where('c.tenant_id', '=', T(request)).where('c.active', '=', true)
          .groupBy(['c.id', 'c.name', 'c.code', 'c.timezone']).orderBy('c.name').execute();
        return { facilities: rows.map(r => ({ ...r, doors: Number(r.doors) })) };
      });
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/dock/schedule', async (request: any, reply) => {
    try {
      const q = z.object({ facility: uuid, date: day }).parse(request.query);
      return await withTenant(T(request), trx => Dock.scheduleDay(trx as any, T(request), q.facility, q.date));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/dock/alternatives', async (request: any, reply) => {
    try {
      const q = z.object({ facility: uuid, start: instant, end: instant, direction: z.enum(['INBOUND', 'OUTBOUND']), reefer: z.enum(['0', '1']).default('0'), exclude: uuid.optional() }).parse(request.query);
      return await withTenant(T(request), async trx => {
        await Dock.facility(trx as any, T(request), q.facility);
        return Dock.alternatives(trx as any, T(request), { compartmentId: q.facility, start: new Date(q.start), end: new Date(q.end), direction: q.direction, requiresReefer: q.reefer === '1', excludeId: q.exclude });
      });
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/dock/appointments/:id', async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      return await withTenant(T(request), async trx => {
        const a = await Dock.get(trx as any, T(request), id);
        const revisions = await trx.selectFrom('warehouse_dock_appointment_revisions as r')
          .leftJoin('users as u', join => join.onRef('u.id', '=', 'r.actor_id').on('u.tenant_id', '=', T(request)))
          .leftJoin('seal_locations as fd', join => join.onRef('fd.id', '=', 'r.from_door_id').on('fd.tenant_id', '=', T(request)))
          .leftJoin('seal_locations as td', join => join.onRef('td.id', '=', 'r.to_door_id').on('td.tenant_id', '=', T(request)))
          .selectAll('r').select(['u.name as actor_name', 'fd.code as from_door', 'td.code as to_door'])
          .where('r.tenant_id', '=', T(request)).where('r.appointment_id', '=', id).orderBy('r.created_at').orderBy('r.revision').execute();
        const visit = await trx.selectFrom('seal_appointments').selectAll().where('tenant_id', '=', T(request)).where('dock_appointment_id', '=', id).executeTakeFirst();
        const trip = a.trip_id ? await trx.selectFrom('trips').select(['id', 'origin', 'destination', 'status', 'scheduled_start', 'scheduled_end', 'eta_at', 'eta_updated_at', 'eta_source', 'requires_reefer', 'vehicle_id', 'driver_id'])
          .where('tenant_id', '=', T(request)).where('id', '=', a.trip_id).executeTakeFirst() : null;
        const etaHistory = a.trip_id ? await trx.selectFrom('trip_eta_updates').selectAll().where('tenant_id', '=', T(request)).where('trip_id', '=', a.trip_id).orderBy('created_at').execute() : [];
        const doors = a.compartment_id ? await Dock.doorsOf(trx as any, T(request), a.compartment_id) : [];
        const fac = a.compartment_id ? await Dock.facility(trx as any, T(request), a.compartment_id) : null;
        return { appointment: a, facility: fac, door: doors.find(d => d.id === a.door_location_id) ?? null, revisions, gateVisit: visit ?? null, trip, etaHistory };
      });
    } catch (e) { return sendDockError(reply, e); }
  });

  const bookSchema = z.object({
    request_key: z.string().uuid(), facility_id: uuid, door_id: uuid.nullable().optional(), start: instant, end: instant.nullable().optional(),
    duration_minutes: z.number().int().min(5).max(1440).nullable().optional(), direction: z.enum(['INBOUND', 'OUTBOUND']),
    trip_id: uuid.nullable().optional(), vehicle_id: uuid.nullable().optional(), consignment_id: uuid.nullable().optional(), gate_visit_id: uuid.nullable().optional(),
    requires_reefer: z.boolean().optional(), reference: z.string().trim().max(200).nullable().optional(), notes: z.string().max(2000).nullable().optional(),
  });
  fastify.post('/dock/appointments', writers, async (request: any, reply) => {
    try {
      const b = bookSchema.parse(request.body);
      const out = await withTenant(T(request), trx => Dock.book(trx as any, T(request), request.user.sub, {
        requestKey: b.request_key, compartmentId: b.facility_id, doorId: b.door_id ?? null, start: b.start, end: b.end, durationMinutes: b.duration_minutes,
        direction: b.direction, tripId: b.trip_id, vehicleId: b.vehicle_id, consignmentId: b.consignment_id, gateVisitId: b.gate_visit_id,
        requiresReefer: b.requires_reefer, reference: b.reference, notes: b.notes,
      }));
      return reply.status(out.replayed ? 200 : 201).send(out);
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/dock/appointments/:id/move', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ expected_revision: z.number().int().min(1), door_id: uuid.nullable(), start: instant, end: instant.nullable().optional(),
        duration_minutes: z.number().int().min(5).max(1440).nullable().optional(), reason: z.string().trim().min(3).max(500) }).parse(request.body);
      return await withTenant(T(request), trx => Dock.move(trx as any, T(request), request.user.sub, id, {
        expectedRevision: b.expected_revision, doorId: b.door_id, start: b.start, end: b.end, durationMinutes: b.duration_minutes, reason: b.reason }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/dock/appointments/:id/cancel', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ expected_revision: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).parse(request.body);
      return await withTenant(T(request), trx => Dock.cancel(trx as any, T(request), request.user.sub, id, { expectedRevision: b.expected_revision, reason: b.reason }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/dock/appointments/:id/release', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ expected_revision: z.number().int().min(1), reason: z.string().trim().max(500).nullable().optional() }).parse(request.body);
      return await withTenant(T(request), trx => Dock.release(trx as any, T(request), request.user.sub, id, { expectedRevision: b.expected_revision, reason: b.reason }));
    } catch (e) { return sendDockError(reply, e); }
  });

  // Trip ETA updates (manual / import / fixture): recorded with source and observation time.
  fastify.post('/trips/:id/eta', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ eta_at: instant, source: z.enum(['driver', 'dispatcher', 'carrier', 'import', 'fixture']), observed_at: instant.optional(), note: z.string().max(500).nullable().optional() }).parse(request.body);
      return await withTenant(T(request), async trx => {
        const t = await trx.selectFrom('trips').select(['id', 'eta_at', 'status']).where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst();
        if (!t) throw new Dock.DockError(404, 'Trip not found');
        if (['COMPLETED', 'CANCELLED'].includes(String(t.status))) throw new Dock.DockError(409, 'The trip is closed');
        const observed = b.observed_at ? new Date(b.observed_at) : new Date();
        if (observed.getTime() > Date.now() + 5 * 60000) throw new Dock.DockError(400, 'An observation cannot be in the future');
        if (t.eta_at && +new Date(t.eta_at) === +new Date(b.eta_at)) return { trip: t, replayed: true };
        await trx.insertInto('trip_eta_updates').values({ tenant_id: T(request), trip_id: id, previous_eta: t.eta_at, eta_at: new Date(b.eta_at), source: b.source, observed_at: observed, note: b.note ?? null, recorded_by: request.user.sub }).execute();
        const trip = await trx.updateTable('trips').set({ eta_at: new Date(b.eta_at), eta_updated_at: observed, eta_source: b.source, updated_at: new Date() })
          .where('tenant_id', '=', T(request)).where('id', '=', id).returning(['id', 'eta_at', 'eta_updated_at', 'eta_source']).executeTakeFirstOrThrow();
        return { trip, replayed: false };
      });
    } catch (e) { return sendDockError(reply, e); }
  });
}
