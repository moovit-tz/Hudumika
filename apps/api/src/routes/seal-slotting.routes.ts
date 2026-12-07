import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import * as S from '../services/seal-slotting.service.js';
import { DgSegregationViolation, InvalidSealMovement } from '../services/seal.service.js';
import { FacilityRuleError } from '../services/seal-facility.service.js';

/** SEAL putaway options, reslotting and pick waves, /v1/seal. */
const WRITE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;
const uuid = z.string().uuid();

function send(reply: FastifyReply, err: any) {
  if (err instanceof S.SlottingError) return reply.status(err.statusCode).send({ error: err.message, ...(err.details ? { details: err.details } : {}) });
  if (err instanceof DgSegregationViolation || err instanceof InvalidSealMovement || err instanceof FacilityRuleError) return reply.status(409).send({ error: err.message });
  if (err?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: err.issues });
  if (err?.code === '23505' && String(err.constraint).includes('wave_line_active')) return reply.status(409).send({ error: 'A line is already in another live wave.' });
  reply.log.error(err); return reply.status(500).send({ error: 'Unable to process the request.' });
}

export async function sealSlottingRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  fastify.addHook('preHandler', async (request: any, reply) => { if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' }); });
  const writers = { preHandler: requireRole(...WRITE_ROLES) };
  const T = (r: any) => r.user.tenant_id as string;
  const run = (r: any, reply: FastifyReply, fn: (trx: any) => Promise<unknown>) => withTenant(T(r), fn).catch(e => send(reply, e));

  fastify.get('/lots/:id/putaway-options', async (r: any, reply) => { const p = z.object({ id: uuid }).safeParse(r.params); if (!p.success) return reply.status(404).send({ error: 'Lot not found' }); return run(r, reply, trx => S.putawayOptions(trx, T(r), p.data.id)); });
  fastify.post('/lots/:id/putaway', writers, async (r: any, reply) => {
    const p = z.object({ id: uuid }).safeParse(r.params); const b = z.object({ location_id: uuid, expected_from_location_id: uuid.nullable() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => S.confirmPutaway(trx, T(r), r.user.sub, p.data.id, { locationId: b.data.location_id, expectedFromLocationId: b.data.expected_from_location_id }));
  });
  fastify.get('/reslot-suggestions', async (r: any, reply) => { const q = z.object({ compartment_id: uuid }).safeParse(r.query); if (!q.success) return reply.status(400).send({ error: 'compartment_id required' }); return run(r, reply, trx => S.reslotSuggestions(trx, T(r), q.data.compartment_id)); });
  fastify.post('/reslot-decisions', writers, async (r: any, reply) => {
    const b = z.object({ lot_id: uuid, to_location_id: uuid, decision: z.enum(['accepted', 'dismissed']), evidence: z.record(z.string(), z.unknown()).optional(), note: z.string().max(500).nullable().optional() }).safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, async trx => ({ decision: await S.decideReslot(trx, T(r), r.user.sub, { lotId: b.data.lot_id, toLocationId: b.data.to_location_id, decision: b.data.decision, evidence: b.data.evidence, note: b.data.note }) }));
  });
  fastify.post('/pick-waves/plan', async (r: any, reply) => {
    const b = z.object({ compartment_id: uuid, order_ids: z.array(uuid).max(200).optional() }).safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => S.planWave(trx, T(r), b.data.compartment_id, b.data.order_ids));
  });
  fastify.post('/pick-waves', writers, async (r: any, reply) => {
    const b = z.object({ request_key: z.string().uuid(), compartment_id: uuid, line_ids: z.array(uuid).min(1).max(500), method: z.enum(['as_listed', 'by_location']) }).safeParse(r.body);
    if (!b.success) return reply.status(400).send({ error: 'Validation failed' });
    return run(r, reply, trx => S.createWave(trx, T(r), r.user.sub, { requestKey: b.data.request_key, compartmentId: b.data.compartment_id, lineIds: b.data.line_ids, method: b.data.method }));
  });
  fastify.post('/pick-waves/:id/release', writers, async (r: any, reply) => { const p = z.object({ id: uuid }).safeParse(r.params); if (!p.success) return reply.status(404).send({ error: 'Wave not found' }); return run(r, reply, trx => S.releaseWave(trx, T(r), r.user.sub, p.data.id)); });
  fastify.get('/pick-waves', async (r: any, reply) => {
    const q = z.object({ compartment_id: uuid.optional() }).safeParse(r.query); if (!q.success) return reply.status(400).send({ error: 'Invalid query' });
    return run(r, reply, async trx => ({ waves: await trx.selectFrom('seal_pick_waves').selectAll().where('tenant_id', '=', T(r))
      .$if(!!q.data.compartment_id, (x: any) => x.where('compartment_id', '=', q.data.compartment_id)).orderBy('created_at', 'desc').limit(100).execute() }));
  });
  fastify.get('/pick-waves/:id', async (r: any, reply) => { const p = z.object({ id: uuid }).safeParse(r.params); if (!p.success) return reply.status(404).send({ error: 'Wave not found' }); return run(r, reply, trx => S.getWave(trx, T(r), p.data.id)); });
}
