import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { validateSealReferences } from '../middleware/seal-references.js';
import { planMove, acceptMove, completeMove, abortMove, MOVE_TYPES, YardMoveError } from '../services/seal-yard.service.js';

// Yard move queue (migration 924): planners create moves, machine operators
// accept and complete them, and only a completed move changes where a
// container is. See services/seal-yard.service.ts for the rules.

const uuid = z.string().uuid();
const planSchema = z.object({
  moveType: z.enum(MOVE_TYPES).exclude(['direct']),
  toSlotId: uuid.nullable().optional(),
  toTier: z.number().int().min(1).max(9).nullable().optional(),
  equipmentId: uuid.nullable().optional(),
  assignedTo: uuid.nullable().optional(),
  priority: z.enum(['normal', 'urgent']).optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});
const acceptSchema = z.object({ equipmentId: uuid.nullable().optional() });
const completeSchema = z.object({
  toSlotId: uuid.optional(),
  toTier: z.number().int().min(1).max(9).nullable().optional(),
});
const abortSchema = z.object({ reason: z.string().trim().min(3).max(500) });

function fail(reply: any, err: any) {
  if (err instanceof YardMoveError) return reply.status(err.httpStatus).send({ error: err.message });
  if (err?.code === '23505') return reply.status(409).send({ error: 'This container already has an open move.' });
  if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'Request'}: ${i.message}`).join(' ') });
  return reply.status(500).send({ error: err?.message ?? 'Unexpected error' });
}

export async function sealYardMoveRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });

  // Queue: open moves first (urgent, then oldest), then today's finished ones.
  fastify.get('/yard-moves', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string; status?: string; mine?: string };
    const tenantId = request.user.tenant_id;
    try {
      return await withTenant(tenantId, async trx => {
        let query = trx.selectFrom('seal_yard_moves as m')
          .innerJoin('seal_containers as c', 'c.id', 'm.container_id')
          .leftJoin('seal_yard_slots as fs', 'fs.id', 'm.from_slot_id')
          .leftJoin('seal_yard_slots as ts', 'ts.id', 'm.to_slot_id')
          .leftJoin('seal_equipment as e', 'e.id', 'm.equipment_id')
          .leftJoin('users as a', 'a.id', 'm.assigned_to')
          .select([
            'm.id', 'm.compartment_id', 'm.container_id', 'm.move_type', 'm.status', 'm.priority', 'm.note',
            'm.from_tier', 'm.to_tier', 'm.accepted_at', 'm.completed_at', 'm.aborted_at', 'm.abort_reason', 'm.created_at',
            'm.assigned_to', 'm.equipment_id',
            'c.container_number', 'c.container_size',
            'fs.code as from_slot_code', 'ts.code as to_slot_code', 'ts.block as to_block',
            'e.name as equipment_name', 'e.asset_tag as equipment_tag',
            'a.name as assignee_name', 'a.avatar_url as assignee_avatar_url',
          ])
          .where('m.tenant_id', '=', tenantId);
        if (q.compartment_id) query = query.where('m.compartment_id', '=', q.compartment_id);
        if (q.mine === '1') query = query.where((eb: any) => eb.or([eb('m.assigned_to', '=', request.user.sub), eb('m.assigned_to', 'is', null)]));
        if (q.status === 'open') query = query.where('m.status', 'in', ['planned', 'accepted']);
        else if (q.status === 'done' || q.status === 'aborted') query = query.where('m.status', '=', q.status).where('m.updated_at', '>', new Date(Date.now() - 7 * 86400000));
        else query = query.where((eb: any) => eb.or([eb('m.status', 'in', ['planned', 'accepted']), eb('m.updated_at', '>', new Date(Date.now() - 86400000))]));
        const rows = await query.orderBy('m.created_at', 'asc').limit(500).execute();
        const rank = (r: any) => (r.status === 'accepted' ? 0 : r.status === 'planned' ? (r.priority === 'urgent' ? 1 : 2) : 3);
        return rows.sort((a: any, b: any) => rank(a) - rank(b));
      });
    } catch (err) { return fail(reply, err); }
  });

  fastify.get('/containers/:id/yard-moves', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found.' });
    try {
      return await withTenant(request.user.tenant_id, trx => trx.selectFrom('seal_yard_moves as m')
        .leftJoin('seal_yard_slots as fs', 'fs.id', 'm.from_slot_id')
        .leftJoin('seal_yard_slots as ts', 'ts.id', 'm.to_slot_id')
        .leftJoin('seal_equipment as e', 'e.id', 'm.equipment_id')
        .leftJoin('users as u', 'u.id', 'm.completed_by')
        .select(['m.id', 'm.move_type', 'm.status', 'm.from_tier', 'm.to_tier', 'm.created_at', 'm.completed_at', 'm.abort_reason',
          'fs.code as from_slot_code', 'ts.code as to_slot_code', 'e.name as equipment_name', 'u.name as completed_by_name', 'u.avatar_url as completed_by_avatar_url'])
        .where('m.tenant_id', '=', request.user.tenant_id).where('m.container_id', '=', request.params.id)
        .orderBy('m.created_at', 'desc').limit(100).execute());
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/containers/:id/yard-moves', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found.' });
      const b = planSchema.parse(request.body ?? {});
      const row = await withTenant(request.user.tenant_id, trx => planMove(trx, request.user.tenant_id, request.user.sub, {
        containerId: request.params.id, moveType: b.moveType, toSlotId: b.toSlotId ?? null, toTier: b.toTier,
        equipmentId: b.equipmentId, assignedTo: b.assignedTo, priority: b.priority, note: b.note,
      }));
      return reply.status(201).send(row);
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/yard-moves/:id/accept', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Move not found.' });
      const b = acceptSchema.parse(request.body ?? {});
      return await withTenant(request.user.tenant_id, trx => acceptMove(trx, request.user.tenant_id, request.user.sub, request.params.id, b.equipmentId));
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/yard-moves/:id/complete', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Move not found.' });
      const b = completeSchema.parse(request.body ?? {});
      return await withTenant(request.user.tenant_id, trx => completeMove(trx, request.user.tenant_id, request.user.sub, request.params.id, b));
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/yard-moves/:id/abort', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Move not found.' });
      const b = abortSchema.parse(request.body ?? {});
      return await withTenant(request.user.tenant_id, trx => abortMove(trx, request.user.tenant_id, request.user.sub, request.params.id, b.reason));
    } catch (err) { return fail(reply, err); }
  });
}
