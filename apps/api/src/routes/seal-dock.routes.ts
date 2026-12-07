import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import * as Dock from '../services/dock-schedule.service.js';
import { recordGateEvent, GATE_EVENTS } from '../services/seal-gate-visit.service.js';
import { sendDockError } from './dock-schedule.routes.js';

/**
 * SEAL side of the dock workflow, /v1/seal: dock doors on the facility plan, closures, the gate
 * visit's physical events, walk-ins, and linking a visit to a HuduFreight booking.
 */
const WRITE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;
const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });

export async function sealDockRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });
  const writers = { preHandler: requireRole(...WRITE_ROLES) };
  const managers = { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') };
  const T = (r: any) => r.user.tenant_id as string;

  fastify.get('/dock/doors', async (request: any, reply) => {
    try {
      const q = z.object({ compartment_id: uuid }).parse(request.query);
      return await withTenant(T(request), async trx => {
        await Dock.facility(trx as any, T(request), q.compartment_id);
        return { doors: await Dock.doorsOf(trx as any, T(request), q.compartment_id) };
      });
    } catch (e) { return sendDockError(reply, e); }
  });

  // Door capabilities and blocking. Blocking a door does not move or cancel bookings on it;
  // the schedule shows them as affected so a person decides what to do.
  fastify.patch('/dock/doors/:id', managers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({
        dock_direction: z.enum(['inbound', 'outbound', 'both']).nullable().optional(), reefer_power: z.boolean().optional(),
        dock_equipment: z.array(z.string().trim().min(1).max(40)).max(20).optional(), sort_order: z.number().int().min(0).max(999).optional(),
        blocked_reason: z.string().trim().max(300).nullable().optional(),
      }).parse(request.body);
      return await withTenant(T(request), async trx => {
        const d = await trx.selectFrom('seal_locations').select(['id', 'location_type', 'blocked_reason']).where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst();
        if (!d || d.location_type !== 'dock') throw new Dock.DockError(404, 'Dock door not found');
        const set: Record<string, unknown> = {};
        for (const k of ['dock_direction', 'reefer_power', 'dock_equipment', 'sort_order'] as const) if (b[k] !== undefined) set[k] = b[k];
        if (b.blocked_reason !== undefined) {
          const reason = b.blocked_reason?.trim() || null;
          set.blocked_reason = reason;
          set.blocked_since = reason ? (d.blocked_reason ? undefined : new Date()) : null;
          if (set.blocked_since === undefined) delete set.blocked_since;
        }
        if (!Object.keys(set).length) return { door: d };
        return { door: await trx.updateTable('seal_locations').set(set as any).where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow() };
      });
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/dock/closures', async (request: any, reply) => {
    try {
      const q = z.object({ compartment_id: uuid, from: instant.optional(), to: instant.optional() }).parse(request.query);
      return await withTenant(T(request), async trx => ({
        closures: await trx.selectFrom('seal_dock_closures').selectAll().where('tenant_id', '=', T(request)).where('compartment_id', '=', q.compartment_id)
          .$if(!!q.from, x => x.where('ends_at', '>', new Date(q.from!))).$if(!!q.to, x => x.where('starts_at', '<', new Date(q.to!))).orderBy('starts_at').execute(),
      }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/dock/closures', managers, async (request: any, reply) => {
    try {
      const b = z.object({ compartment_id: uuid, door_id: uuid.nullable().optional(), starts_at: instant, ends_at: instant, reason: z.string().trim().min(3).max(300) }).parse(request.body);
      const out = await withTenant(T(request), async trx => {
        await Dock.facility(trx as any, T(request), b.compartment_id);
        if (b.door_id && !(await Dock.doorsOf(trx as any, T(request), b.compartment_id)).some(d => d.id === b.door_id)) throw new Dock.DockError(400, 'That door is not at this facility');
        if (new Date(b.ends_at) <= new Date(b.starts_at)) throw new Dock.DockError(400, 'The closure must end after it starts');
        const closure = await trx.insertInto('seal_dock_closures').values({ tenant_id: T(request), compartment_id: b.compartment_id, door_location_id: b.door_id ?? null,
          starts_at: new Date(b.starts_at), ends_at: new Date(b.ends_at), reason: b.reason, created_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
        // Bookings already inside the closure are reported, not silently moved.
        const affected = await trx.selectFrom('warehouse_dock_appointments').select(['id', 'reference', 'scheduled_at', 'planned_end_at', 'door_location_id'])
          .where('tenant_id', '=', T(request)).where('compartment_id', '=', b.compartment_id).where('status', 'in', ['SCHEDULED', 'CHECKED_IN'])
          .$if(!!b.door_id, x => x.where('door_location_id', '=', b.door_id!))
          .where('scheduled_at', '<', new Date(b.ends_at)).where('planned_end_at', '>', new Date(b.starts_at)).execute();
        return { closure, affectedBookings: affected };
      });
      return reply.status(201).send(out);
    } catch (e) { return sendDockError(reply, e); }
  });

  // Walk-ins and unslotted arrivals: a gate visit with no booking, recorded as arrived now.
  fastify.post('/appointments/walk-in', writers, async (request: any, reply) => {
    try {
      const b = z.object({ compartment_id: uuid, appointment_type: z.enum(['INBOUND', 'OUTBOUND']), vehicle_plate: z.string().trim().min(2).max(40),
        driver_name: z.string().trim().max(200).nullable().optional(), reference: z.string().trim().max(200).nullable().optional(), trip_id: uuid.nullable().optional(),
        notes: z.string().max(2000).nullable().optional() }).parse(request.body);
      const out = await withTenant(T(request), async trx => {
        await Dock.facility(trx as any, T(request), b.compartment_id);
        if (b.trip_id && !await trx.selectFrom('trips').select('id').where('tenant_id', '=', T(request)).where('id', '=', b.trip_id).executeTakeFirst()) throw new Dock.DockError(400, 'Choose a trip in this workspace');
        const now = new Date();
        return trx.insertInto('seal_appointments').values({ tenant_id: T(request), compartment_id: b.compartment_id, appointment_type: b.appointment_type,
          scheduled_at: now, status: 'CHECKED_IN', arrived_at: now, arrived_by: request.user.sub, is_unexpected: true, vehicle_plate: b.vehicle_plate.toUpperCase(),
          driver_name: b.driver_name ?? null, reference: b.reference ?? null, trip_id: b.trip_id ?? null, notes: b.notes ?? null } as any).returningAll().executeTakeFirstOrThrow();
      });
      return reply.status(201).send({ visit: out });
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/appointments/:id/events', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ event: z.enum(GATE_EVENTS), door_id: uuid.nullable().optional(), at: instant.nullable().optional() }).parse(request.body);
      return await withTenant(T(request), trx => recordGateEvent(trx as any, T(request), request.user.sub, id, { event: b.event, doorId: b.door_id, at: b.at }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/appointments/:id/link-suggestions', async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      return await withTenant(T(request), async trx => ({ suggestions: await Dock.suggestLinks(trx as any, T(request), id) }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/appointments/:id/link', writers, async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const b = z.object({ dock_appointment_id: uuid }).parse(request.body);
      return await withTenant(T(request), trx => Dock.linkGateVisit(trx as any, T(request), request.user.sub, { appointmentId: b.dock_appointment_id, gateVisitId: id }));
    } catch (e) { return sendDockError(reply, e); }
  });

  // The whole story of one visit: plan (with every revision), ETA updates and physical events.
  fastify.get('/appointments/:id/timeline', async (request: any, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      return await withTenant(T(request), async trx => {
        const v = await trx.selectFrom('seal_appointments as g')
          .leftJoin('seal_compartments as c', join => join.onRef('c.id', '=', 'g.compartment_id').on('c.tenant_id', '=', T(request)))
          .leftJoin('seal_locations as d', join => join.onRef('d.id', '=', 'g.dock_location_id').on('d.tenant_id', '=', T(request)))
          .selectAll('g').select(['c.name as facility_name', 'c.timezone', 'd.code as occupied_door_code'])
          .where('g.tenant_id', '=', T(request)).where('g.id', '=', id).executeTakeFirst();
        if (!v) throw new Dock.DockError(404, 'Gate visit not found');
        const booking = v.dock_appointment_id ? await Dock.get(trx as any, T(request), v.dock_appointment_id) : null;
        const revisions = booking ? await trx.selectFrom('warehouse_dock_appointment_revisions as r')
          .leftJoin('users as u', join => join.onRef('u.id', '=', 'r.actor_id').on('u.tenant_id', '=', T(request)))
          .leftJoin('seal_locations as fd', join => join.onRef('fd.id', '=', 'r.from_door_id').on('fd.tenant_id', '=', T(request)))
          .leftJoin('seal_locations as td', join => join.onRef('td.id', '=', 'r.to_door_id').on('td.tenant_id', '=', T(request)))
          .selectAll('r').select(['u.name as actor_name', 'fd.code as from_door', 'td.code as to_door'])
          .where('r.tenant_id', '=', T(request)).where('r.appointment_id', '=', booking.id).orderBy('r.created_at').execute() : [];
        const tripId = v.trip_id ?? booking?.trip_id ?? null;
        const trip = tripId ? await trx.selectFrom('trips').select(['id', 'origin', 'destination', 'status', 'eta_at', 'eta_updated_at', 'eta_source', 'requires_reefer'])
          .where('tenant_id', '=', T(request)).where('id', '=', tripId).executeTakeFirst() : null;
        const etaHistory = tripId ? await trx.selectFrom('trip_eta_updates').selectAll().where('tenant_id', '=', T(request)).where('trip_id', '=', tripId).orderBy('created_at').execute() : [];
        const bookedDoor = booking?.door_location_id ? await trx.selectFrom('seal_locations').select('code').where('tenant_id', '=', T(request)).where('id', '=', booking.door_location_id).executeTakeFirst() : null;
        return { visit: v, booking: booking ? { ...booking, door_code: bookedDoor?.code ?? null } : null, revisions, trip: trip ?? null, etaHistory };
      });
    } catch (e) { return sendDockError(reply, e); }
  });
}
