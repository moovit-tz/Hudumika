import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import * as X from '../services/ops-exceptions.service.js';
import { DockError } from '../services/dock-schedule.service.js';
import { sendDockError } from './dock-schedule.routes.js';

/** Operational exceptions, what-if previews and the shift handover, /v1/tracking/exceptions. */
const FLEET_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;
const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });

export async function opsExceptionRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('tracking'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });
  const writers = { preHandler: requireRole(...FLEET_ROLES) };
  const T = (r: any) => r.user.tenant_id as string;
  async function find(trx: any, tenantId: string, key: string) {
    const all = await X.listExceptions(trx, tenantId, { includeClosed: true });
    const e = all.find(x => x.key === key);
    if (!e) throw new DockError(409, 'This exception no longer applies (the facts changed). Refresh the list.', { code: 'gone' });
    return e;
  }

  fastify.get('/exceptions', async (r: any, reply) => {
    try {
      const q = z.object({ include_closed: z.enum(['0', '1']).optional(), appointment: uuid.optional() }).parse(r.query);
      return await withTenant(T(r), async trx => ({ asOf: new Date().toISOString(), exceptions: await X.listExceptions(trx as any, T(r), { includeClosed: q.include_closed === '1', appointmentId: q.appointment }) }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/exceptions/options', async (r: any, reply) => {
    try {
      const q = z.object({ key: z.string().min(5).max(300) }).parse(r.query);
      return await withTenant(T(r), async trx => { const e = await find(trx, T(r), q.key); return { exception: e, ...(await X.options(trx as any, T(r), e)) }; });
    } catch (e) { return sendDockError(reply, e); }
  });

  // Reads only: nothing about trips, bookings, stock or notifications changes.
  fastify.post('/exceptions/what-if', async (r: any, reply) => {
    try {
      const b = z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('door_closure'), facility_id: uuid, door_id: uuid.nullable().optional(), start: instant, end: instant }),
        z.object({ kind: z.literal('delayed_departure'), trip_id: uuid, delay_minutes: z.number().int().min(1).max(2880) }),
        z.object({ kind: z.literal('diversion'), trip_id: uuid, facility_id: uuid }),
      ]).parse(r.body);
      return await withTenant(T(r), trx => X.whatIf(trx as any, T(r), b.kind === 'door_closure'
        ? { kind: 'door_closure', facilityId: b.facility_id, doorId: b.door_id ?? null, start: b.start, end: b.end }
        : b.kind === 'diversion' ? { kind: 'diversion', tripId: b.trip_id, facilityId: b.facility_id }
        : { kind: 'delayed_departure', tripId: b.trip_id, delayMinutes: b.delay_minutes }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/exceptions/action', writers, async (r: any, reply) => {
    try {
      const b = z.object({ key: z.string().min(5).max(300), action: z.enum(['reviewed', 'assigned', 'dismissed', 'note']), assignee_id: uuid.nullable().optional(), note: z.string().max(1000).nullable().optional() }).parse(r.body);
      return await withTenant(T(r), async trx => ({ action: await X.recordAction(trx as any, T(r), r.user.sub, await find(trx, T(r), b.key), { action: b.action, assigneeId: b.assignee_id, note: b.note }) }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.post('/exceptions/approve', writers, async (r: any, reply) => {
    try {
      const b = z.object({ key: z.string().min(5).max(300), expected_revision: z.number().int().min(1), door_id: uuid, start: instant, end: instant, reason: z.string().trim().min(3).max(500) }).parse(r.body);
      return await withTenant(T(r), async trx => X.approve(trx as any, T(r), r.user.sub, await find(trx, T(r), b.key), { expectedRevision: b.expected_revision, doorId: b.door_id, start: b.start, end: b.end, reason: b.reason }));
    } catch (e) { return sendDockError(reply, e); }
  });

  fastify.get('/handover', async (r: any, reply) => {
    try {
      const q = z.object({ since: instant.optional(), hours: z.coerce.number().int().min(1).max(72).optional() }).parse(r.query);
      const since = q.since ? new Date(q.since) : new Date(Date.now() - (q.hours ?? 12) * 3600000);
      return await withTenant(T(r), trx => X.handover(trx as any, T(r), since));
    } catch (e) { return sendDockError(reply, e); }
  });
}
