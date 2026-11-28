import { validateSealReferences } from '../middleware/seal-references.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { sql } from 'kysely';
import { directMove, YardMoveError } from '../services/seal-yard.service.js';

// Reefer monitoring + yard slotting (spec, deferred from Increment 2).
// Dangerous-goods segregation itself lives in seal.service.ts
// (checkDgSegregation, called from receiveLot/recordMovement) since it has
// to run inside the same transaction as the lot placement it's guarding —
// this file only exposes the reefer log and the yard-slot directory/assignment.

const REEFER_TOLERANCE_C = 2; // ± setpoint, a simple fixed band rather than a per-commodity table

const reeferReadingSchema = z.object({
  temperatureC: z.number(),
  note: z.string().max(2000).optional(),
});
const yardSlotCreateSchema = z.object({
  compartmentId: z.string().min(1),
  code: z.string().trim().min(1).max(50),
  capacityTeu: z.number().int().positive().optional(),
  block: z.string().trim().max(20).nullable().optional(),
  rowNo: z.number().int().positive().nullable().optional(),
  maxTier: z.number().int().min(1).max(9).optional(),
});
const yardSlotAssignSchema = z.object({
  yardSlotId: z.string().uuid().nullable().optional(),
  yardTier: z.number().int().min(1).max(9).nullable().optional(),
});
const vehicleAssignSchema = z.object({ vehicleId: z.string().nullable().optional() });

export async function sealWarehouseOpsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  // HUD-0024/0031: same gap as seal.routes.ts — a separate file/plugin
  // registration, not covered by that fix. See seal.routes.ts's comment.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  // ── Reefer readings ──────────────────────────────────────────────────
  fastify.get('/lots/:id/reefer-readings', async (request: any, reply) => {
    try {
      const rows = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_reefer_readings').selectAll()
          .where('lot_id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id)
          .orderBy('recorded_at', 'desc').execute()
      );
      return rows.map(r => ({
        id: r.id, lotId: r.lot_id, recordedAt: r.recorded_at, temperatureC: Number(r.temperature_c),
        withinRange: r.within_range, note: r.note,
      }));
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  fastify.post('/lots/:id/reefer-readings', async (request: any, reply) => {
    const b = reeferReadingSchema.parse(request.body);
    try {
      const lot = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_lots').select(['id', 'reefer_setpoint_c'])
          .where('id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id)
          .executeTakeFirst()
      );
      if (!lot) return reply.status(404).send({ error: 'Lot not found' });
      const setpoint = lot.reefer_setpoint_c != null ? Number(lot.reefer_setpoint_c) : null;
      const withinRange = setpoint == null ? true : Math.abs(Number(b.temperatureC) - setpoint) <= REEFER_TOLERANCE_C;
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_reefer_readings').values({
          tenant_id: request.user.tenant_id, lot_id: request.params.id,
          temperature_c: String(b.temperatureC), within_range: withinRange,
          recorded_by: request.user.sub, note: b.note ?? null,
        }).returningAll().executeTakeFirstOrThrow()
      );
      return { id: row.id, lotId: row.lot_id, recordedAt: row.recorded_at, temperatureC: Number(row.temperature_c), withinRange: row.within_range, note: row.note };
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // ── Yard slots ────────────────────────────────────────────────────────
  fastify.get('/yard-slots', async (request: any, reply) => {
    try {
      const { compartment_id } = request.query as { compartment_id?: string };
      const rows = await withTenant(request.user.tenant_id, trx => {
        // Occupancy counts only boxes still in the yard (a gated-out box keeps
        // its last slot id as history) and in TEU, so a 40 ft box fills 2.
        let q = trx.selectFrom('seal_yard_slots')
          .leftJoin('seal_containers', (j: any) => j.onRef('seal_containers.yard_slot_id', '=', 'seal_yard_slots.id').on('seal_containers.gate_out_at', 'is', null))
          .select(({ fn }) => [
            'seal_yard_slots.id', 'seal_yard_slots.compartment_id', 'seal_yard_slots.code',
            'seal_yard_slots.capacity_teu', 'seal_yard_slots.active',
            'seal_yard_slots.block', 'seal_yard_slots.row_no', 'seal_yard_slots.max_tier',
            fn.count<number>('seal_containers.id').as('occupied_count'),
            sql<string>`coalesce(sum(case when seal_containers.id is null then 0 when seal_containers.container_size like '20%' then 1 else 2 end), 0)`.as('occupied_teu'),
          ])
          .where('seal_yard_slots.tenant_id', '=', request.user.tenant_id)
          .where('seal_yard_slots.active', '=', true)
          .groupBy(['seal_yard_slots.id']);
        if (compartment_id) q = q.where('seal_yard_slots.compartment_id', '=', compartment_id);
        return q.orderBy('seal_yard_slots.code').execute();
      });
      return rows.map(r => ({
        id: r.id, compartmentId: r.compartment_id, code: r.code, capacityTeu: r.capacity_teu,
        active: r.active, occupiedCount: Number(r.occupied_count), occupiedTeu: Number(r.occupied_teu),
        block: r.block, rowNo: r.row_no, maxTier: r.max_tier,
      }));
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  fastify.post('/yard-slots', async (request: any, reply) => {
    const b = yardSlotCreateSchema.parse(request.body);
    try {
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_yard_slots').values({
          tenant_id: request.user.tenant_id, compartment_id: b.compartmentId,
          code: b.code, capacity_teu: b.capacityTeu ?? 1,
          block: b.block ?? null, row_no: b.rowNo ?? null, max_tier: b.maxTier ?? 1,
        }).returningAll().executeTakeFirstOrThrow()
      );
      return row;
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // HUD-0097 (addendum): a multi-line executeTakeFirstOrThrow() chain that
  // this arc's original single-line grep sweep missed — same "wrong/stale
  // id crashes instead of 404ing" pattern, found by hand while tracing this
  // file's own golden path.
  fastify.patch('/containers/:id/yard-slot', async (request: any, reply) => {
    // Direct placement by a clerk: recorded as a done move (migration 924),
    // with the same slot, capacity and tier checks as the operator queue.
    const parsed = yardSlotAssignSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Choose a valid yard slot.' });
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found' });
    const b = parsed.data;
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        await directMove(trx, request.user.tenant_id, request.user.sub, request.params.id, b.yardSlotId ?? null, b.yardTier ?? null);
        return trx.selectFrom('seal_containers').selectAll()
          .where('id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id).executeTakeFirstOrThrow();
      });
    } catch (err: any) {
      if (err instanceof YardMoveError) return reply.status(err.httpStatus).send({ error: err.message });
      return reply.status(500).send({ error: err.message });
    }
  });

  // ── HuduFreight (Tracking app) vehicle link ─────────────────────────────
  // Minimal, read-only pick list against the shared `vehicles` table —
  // deliberately not a proxy to Tracking's own GET /v1/tracking/vehicles
  // (which requires the separate 'tracking' entitlement); this is SEAL's
  // own gate-in/dispatch context reading the same underlying fleet data.
  fastify.get('/vehicles-for-assignment', async (request: any, reply) => {
    try {
      const rows = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('vehicles').select(['id', 'name', 'plate_number', 'driver_name', 'status'])
          .where('tenant_id', '=', request.user.tenant_id)
          .where('status', '=', 'ACTIVE').orderBy('name').execute()
      );
      return rows.map(r => ({ id: r.id, name: r.name, plateNumber: r.plate_number, driverName: r.driver_name, status: r.status }));
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  fastify.patch('/containers/:id/vehicle', async (request: any, reply) => {
    const b = vehicleAssignSchema.parse(request.body);
    try {
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.updateTable('seal_containers').set({ vehicle_id: b.vehicleId ?? null })
          .where('id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id)
          .returningAll().executeTakeFirst()
      );
      if (!row) return reply.status(404).send({ error: 'Container not found' });
      return row;
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });
}
