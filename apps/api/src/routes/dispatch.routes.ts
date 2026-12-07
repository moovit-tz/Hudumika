import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { dbPlatform, withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { env } from '../config/env.js';
import { FAILURE_REASONS } from '@hudumika/types';
import * as D from '../services/dispatch.service.js';

/**
 * HuduFreight dispatch execution, /v1/tracking/dispatch (authenticated, fleet roles to change),
 * and the driver's itinerary link, /v1/driver-itinerary/:token (no login; the token is the key,
 * stored hashed, valid for one trip revision and three days).
 */
const FLEET_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;
const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });

function sendError(reply: FastifyReply, err: any) {
  if (err instanceof D.DispatchError) return reply.status(err.statusCode).send({ error: err.message, message: err.message, ...(err.details ? { details: err.details } : {}) });
  if (err?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: err.issues });
  if (err?.code === '23505' && String(err.constraint).includes('one_delivery')) return reply.status(409).send({ error: 'This delivery is already recorded as delivered.' });
  if (err?.code === 'P0001') return reply.status(409).send({ error: String(err.message) });
  reply.log.error(err);
  return reply.status(500).send({ error: 'Unable to process the request.' });
}

const stopSchema = z.object({
  trip_id: uuid.nullable().optional(), kind: z.enum(['pickup', 'drop']).optional(), customer_id: uuid.nullable().optional(),
  contact_name: z.string().trim().max(200).nullable().optional(), contact_phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().min(3).max(500), latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(),
  window_start: instant.nullable().optional(), window_end: instant.nullable().optional(), instructions: z.string().max(2000).nullable().optional(),
  handling: z.array(z.string().trim().min(1).max(40)).max(10).optional(), pod_required: z.enum(['none', 'signature', 'photo', 'signature_and_photo']).optional(),
  parcels: z.number().int().min(0).max(100000).nullable().optional(), weight_kg: z.number().min(0).max(100000).nullable().optional(), reference: z.string().trim().max(200).nullable().optional(),
}).refine(b => (b.latitude == null) === (b.longitude == null), 'Give both latitude and longitude, or neither')
  .refine(b => !b.window_start || !b.window_end || new Date(b.window_end) > new Date(b.window_start), 'The window must end after it starts');
const attemptSchema = z.object({
  action: z.enum(['arrive', 'deliver', 'fail']), failure_reason: z.enum(FAILURE_REASONS).nullable().optional(), notes: z.string().max(2000).nullable().optional(),
  received_by_name: z.string().trim().max(200).nullable().optional(), evidence_url: z.string().url().max(2000).nullable().optional(), at: instant.nullable().optional(),
});

export async function dispatchRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('tracking'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });
  const writers = { preHandler: requireRole(...FLEET_ROLES) };
  const T = (r: any) => r.user.tenant_id as string;
  const run = <X>(r: any, reply: FastifyReply, fn: (trx: any) => Promise<X>) => withTenant(T(r), fn).catch(e => sendError(reply, e));

  fastify.get('/dispatch/board', async (r: any, reply) => {
    const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).safeParse(r.query);
    if (!q.success) return reply.status(400).send({ error: 'Invalid date' });
    return run(r, reply, trx => D.board(trx, T(r), q.data.date));
  });

  fastify.get('/dispatch/settings', async (r: any, reply) => run(r, reply, trx => D.assumptions(trx, T(r))));
  fastify.put('/dispatch/settings', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (r: any, reply) => {
    const b = z.object({ average_speed_kmh: z.number().min(5).max(120), road_factor: z.number().min(1).max(3), service_minutes: z.number().int().min(0).max(240),
      fuel_litres_per_100km: z.number().positive().max(200).nullable().optional(), fuel_price_per_litre: z.number().positive().max(1e6).nullable().optional(), currency: z.string().length(3).nullable().optional() }).safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: 'Validation failed', details: b.error.issues });
    return run(r, reply, async trx => {
      const v = { average_speed_kmh: b.data.average_speed_kmh, road_factor: b.data.road_factor, service_minutes: b.data.service_minutes, fuel_litres_per_100km: b.data.fuel_litres_per_100km ?? null,
        fuel_price_per_litre: b.data.fuel_price_per_litre ?? null, currency: b.data.currency?.toUpperCase() ?? null, updated_by: r.user.sub, updated_at: new Date() };
      await trx.insertInto('dispatch_settings').values({ tenant_id: T(r), ...v }).onConflict((oc: any) => oc.column('tenant_id').doUpdateSet(v)).execute();
      return D.assumptions(trx, T(r));
    });
  });

  fastify.post('/dispatch/stops', writers, async (r: any, reply) => {
    const b = stopSchema.safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Validation failed', details: b.error.issues });
    const out = await run(r, reply, trx => D.createStop(trx, T(r), r.user.sub, {
      tripId: b.data.trip_id, kind: b.data.kind, customerId: b.data.customer_id, contactName: b.data.contact_name, contactPhone: b.data.contact_phone, address: b.data.address,
      latitude: b.data.latitude, longitude: b.data.longitude, windowStart: b.data.window_start, windowEnd: b.data.window_end, instructions: b.data.instructions,
      handling: b.data.handling, podRequired: b.data.pod_required, parcels: b.data.parcels, weightKg: b.data.weight_kg, reference: b.data.reference }));
    if (reply.sent) return out;
    return reply.status(201).send({ stop: out });
  });

  fastify.post('/dispatch/stops/:id/assign', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = z.object({ trip_id: uuid, expected_plan_version: z.number().int().min(1), position: z.number().int().min(0).nullable().optional() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => D.assign(trx, T(r), p.data.id, { tripId: b.data.trip_id, expectedPlanVersion: b.data.expected_plan_version, position: b.data.position }));
  });

  fastify.post('/dispatch/trips/:id/evaluate', async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = z.object({ order: z.array(uuid).max(500) }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => D.evaluate(trx, T(r), p.data.id, b.data.order));
  });

  fastify.post('/dispatch/trips/:id/order', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = z.object({ expected_plan_version: z.number().int().min(1), order: z.array(uuid).max(500) }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => D.commitOrder(trx, T(r), p.data.id, { expectedPlanVersion: b.data.expected_plan_version, order: b.data.order }));
  });

  fastify.post('/dispatch/stops/:id/attempts', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = attemptSchema.safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed', details: b.success ? undefined : b.error.issues });
    return run(r, reply, trx => D.recordAttempt(trx, T(r), { userId: r.user.sub, linkId: null, revision: null }, p.data.id, {
      action: b.data.action, failureReason: b.data.failure_reason, notes: b.data.notes, receivedByName: b.data.received_by_name, evidenceUrl: b.data.evidence_url, at: b.data.at }));
  });

  fastify.get('/dispatch/stops/:id/attempts', async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid id' });
    return run(r, reply, async trx => ({ attempts: await D.attempts(trx, T(r), p.data.id) }));
  });

  fastify.post('/dispatch/stops/:id/recover', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    const b = z.object({ action: z.enum(['reattempt', 'reschedule', 'return_to_depot']), window_start: instant.nullable().optional(), window_end: instant.nullable().optional() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, async trx => ({ stop: await D.recover(trx, T(r), p.data.id, { action: b.data.action, windowStart: b.data.window_start, windowEnd: b.data.window_end }) }));
  });

  fastify.post('/dispatch/trips/:id/publish', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = z.object({ expected_plan_version: z.number().int().min(1), reason: z.string().max(500).nullable().optional() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => D.publish(trx, T(r), r.user.sub, p.data.id, { expectedPlanVersion: b.data.expected_plan_version, reason: b.data.reason }));
  });

  fastify.post('/dispatch/trips/:id/send-link', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid id' });
    const base = env.PUBLIC_APP_URL ?? `${r.protocol}://${r.headers.host ?? 'localhost:5173'}`;
    return run(r, reply, trx => D.sendDriverLink(trx, T(r), r.user.sub, p.data.id, base));
  });

  // The dispatcher's read-only look at what the driver has: the latest PUBLISHED revision, through
  // the same presentation model the driver link uses. It cannot record or acknowledge anything.
  fastify.get('/dispatch/trips/:id/driver-preview', async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid id' });
    return run(r, reply, async trx => {
      const t = await trx.selectFrom('trips').select(['published_revision']).where('tenant_id', '=', T(r)).where('id', '=', p.data.id).executeTakeFirst();
      if (!t) throw new D.DispatchError(404, 'Trip not found');
      if (!t.published_revision) return { published: false };
      const links = await trx.selectFrom('driver_itinerary_links as l').leftJoin('sms_messages as m', (j: any) => j.onRef('m.id', '=', 'l.sms_message_id').on('m.tenant_id', '=', T(r)))
        .select(['l.id', 'l.revision', 'l.channel', 'l.send_status', 'l.send_error', 'l.first_opened_at', 'l.last_opened_at', 'l.acknowledged_at', 'l.created_at', 'm.status as provider_status'])
        .where('l.tenant_id', '=', T(r)).where('l.trip_id', '=', p.data.id).orderBy('l.created_at', 'desc').execute();
      const opened = links.filter((l: any) => l.first_opened_at).sort((a: any, b: any) => b.revision - a.revision)[0];
      return { published: true, view: await D.driverView(trx, T(r), p.data.id, t.published_revision, { readOnly: true, acknowledgedAt: null }), links,
        driverOnRevision: opened?.revision ?? null, driverBehind: opened ? opened.revision < t.published_revision : null };
    });
  });
}

/** The driver's link. No login: the token identifies one trip revision; every write is scoped to that trip. */
export async function driverItineraryRoutes(fastify: FastifyInstance) {
  async function linkFor(token: string) {
    // The one cross-tenant lookup: finding which tenant a token belongs to (by its hash).
    const l = await dbPlatform.selectFrom('driver_itinerary_links').selectAll().where('token_hash', '=', D.hashToken(token)).executeTakeFirst();
    if (!l || new Date(l.expires_at) < new Date()) throw new D.DispatchError(404, 'This link is not valid or has expired. Ask your dispatcher for a new one.');
    return l;
  }
  const tokenParam = z.object({ token: z.string().min(20).max(100) });

  fastify.get('/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } } as any, async (r: any, reply: FastifyReply) => {
    const p = tokenParam.safeParse(r.params);
    if (!p.success) return reply.status(404).send({ error: 'Not found' });
    try {
      const l = await linkFor(p.data.token);
      return await withTenant(l.tenant_id, async trx => {
        await trx.updateTable('driver_itinerary_links').set({ first_opened_at: l.first_opened_at ?? new Date(), last_opened_at: new Date() }).where('tenant_id', '=', l.tenant_id).where('id', '=', l.id).execute();
        return D.driverView(trx as any, l.tenant_id, l.trip_id, l.revision, { readOnly: false, acknowledgedAt: l.acknowledged_at ? new Date(l.acknowledged_at).toISOString() : null });
      });
    } catch (e) { return sendError(reply, e); }
  });

  fastify.post('/:token/ack', async (r: any, reply) => {
    const p = tokenParam.safeParse(r.params);
    if (!p.success) return reply.status(404).send({ error: 'Not found' });
    try {
      const l = await linkFor(p.data.token);
      return await withTenant(l.tenant_id, async trx => {
        const row = await trx.updateTable('driver_itinerary_links').set({ acknowledged_at: l.acknowledged_at ?? new Date() }).where('tenant_id', '=', l.tenant_id).where('id', '=', l.id).returning(['acknowledged_at', 'revision']).executeTakeFirstOrThrow();
        return { acknowledgedAt: row.acknowledged_at, revision: row.revision };
      });
    } catch (e) { return sendError(reply, e); }
  });

  fastify.post('/:token/stops/:stopId', async (r: any, reply) => {
    const p = tokenParam.extend({ stopId: uuid }).safeParse(r.params); const b = attemptSchema.safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    try {
      const l = await linkFor(p.data.token);
      return await withTenant(l.tenant_id, async trx => {
        const s = await trx.selectFrom('trip_stops').select(['trip_id']).where('tenant_id', '=', l.tenant_id).where('id', '=', p.data.stopId).executeTakeFirst();
        if (!s || s.trip_id !== l.trip_id) throw new D.DispatchError(404, 'That stop is not on your run');
        return D.recordAttempt(trx as any, l.tenant_id, { userId: null, linkId: l.id, revision: l.revision }, p.data.stopId, {
          action: b.data.action, failureReason: b.data.failure_reason, notes: b.data.notes, receivedByName: b.data.received_by_name, evidenceUrl: b.data.evidence_url });
      });
    } catch (e) { return sendError(reply, e); }
  });
}
