import { validateSealReferences } from '../middleware/seal-references.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';

// Real values — 116_seal_equipment.sql's CHECK constraints.
const EQUIPMENT_TYPES = ['forklift', 'pallet_jack', 'reach_truck', 'scanner', 'racking', 'conveyor', 'reefer_unit', 'generator', 'hvac', 'scale', 'reachstacker', 'empty_handler', 'straddle_carrier', 'terminal_tractor', 'gantry_crane', 'other'] as const;
const EQUIPMENT_STATUSES = ['operational', 'under_maintenance', 'out_of_service', 'retired'] as const;
const EQUIPMENT_CONDITIONS = ['good', 'fair', 'poor'] as const;
const MAINTENANCE_TYPES = ['inspection', 'repair', 'service', 'calibration'] as const;

const equipmentCreateSchema = z.object({
  compartmentId: z.string().min(1),
  equipmentType: z.enum(EQUIPMENT_TYPES),
  assetTag: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
  lastServiceDate: z.string().nullable().optional(),
  nextServiceDueDate: z.string().nullable().optional(),
  notes: z.string().max(2000).optional(),
});
const equipmentPatchSchema = z.object({
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
  lastServiceDate: z.string().nullable().optional(),
  nextServiceDueDate: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
const maintenanceRecordCreateSchema = z.object({
  maintenanceType: z.enum(MAINTENANCE_TYPES),
  performedAt: z.string().optional(),
  performedByUserId: z.string().uuid().optional(),
  description: z.string().max(2000).nullable().optional(),
  cost: z.number().nullable().optional(),
  nextDueDate: z.string().nullable().optional(),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
  resultingStatus: z.enum(EQUIPMENT_STATUSES).optional(),
});

// Warehouse equipment/tools maintenance tracking — forklifts, scanners,
// racking hardware, reefer/HVAC plant. Deliberately distinct from Tracking/
// Fleet's `vehicles` and its unrelated `warehouse_locations`/`parts_stock`
// (spare-parts-for-trucks system, no relation to bonded-warehouse assets).
// "Due for service" / "overdue" is computed here from next_service_due_date,
// never stored as a separate flag that could drift stale.

const DUE_SOON_DAYS = 14;

function mapEquipment(row: any) {
  const now = Date.now();
  const dueDate = row.next_service_due_date ? new Date(row.next_service_due_date).getTime() : null;
  const daysUntilDue = dueDate != null ? Math.ceil((dueDate - now) / 86400000) : null;
  return {
    id: row.id, compartmentId: row.compartment_id, equipmentType: row.equipment_type,
    assetTag: row.asset_tag, name: row.name, status: row.status, condition: row.condition,
    lastServiceDate: row.last_service_date, nextServiceDueDate: row.next_service_due_date,
    notes: row.notes, createdAt: row.created_at, updatedAt: row.updated_at,
    compartmentName: row.compartment_name ?? undefined,
    daysUntilServiceDue: daysUntilDue,
    alert: row.status === 'out_of_service'
      ? 'out_of_service'
      : daysUntilDue != null && daysUntilDue < 0
        ? 'overdue'
        : daysUntilDue != null && daysUntilDue <= DUE_SOON_DAYS
          ? 'due_soon'
          : null,
  };
}

function mapMaintenanceRecord(row: any) {
  return {
    id: row.id, equipmentId: row.equipment_id, maintenanceType: row.maintenance_type,
    performedAt: row.performed_at,
    performedByUserId: row.performed_by_user_id ?? null,
    performedByName: row.performed_by_name ?? null,
    description: row.description,
    cost: row.cost != null ? Number(row.cost) : null, nextDueDate: row.next_due_date, createdAt: row.created_at,
  };
}

export async function sealEquipmentRoutes(fastify: FastifyInstance) {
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

  fastify.get('/equipment', async (request: any, reply) => {
    try {
      const { compartment_id } = request.query as { compartment_id?: string };
      const rows = await withTenant(request.user.tenant_id, trx => {
        let q = trx.selectFrom('seal_equipment')
          .leftJoin('seal_compartments', 'seal_compartments.id', 'seal_equipment.compartment_id')
          .select([
            'seal_equipment.id', 'seal_equipment.compartment_id', 'seal_equipment.equipment_type',
            'seal_equipment.asset_tag', 'seal_equipment.name', 'seal_equipment.status', 'seal_equipment.condition',
            'seal_equipment.last_service_date', 'seal_equipment.next_service_due_date', 'seal_equipment.notes',
            'seal_equipment.created_at', 'seal_equipment.updated_at', 'seal_compartments.name as compartment_name',
          ])
          .where('seal_equipment.tenant_id', '=', request.user.tenant_id)
          .orderBy('seal_equipment.next_service_due_date', 'asc');
        if (compartment_id) q = q.where('seal_equipment.compartment_id', '=', compartment_id);
        return q.execute();
      });
      return rows.map(mapEquipment);
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  fastify.post('/equipment', async (request: any, reply) => {
    const b = equipmentCreateSchema.parse(request.body);
    try {
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_equipment').values({
          tenant_id: request.user.tenant_id,
          compartment_id: b.compartmentId,
          equipment_type: b.equipmentType,
          asset_tag: b.assetTag.trim(),
          name: b.name.trim(),
          status: b.status ?? 'operational',
          condition: b.condition ?? 'good',
          last_service_date: b.lastServiceDate ? new Date(b.lastServiceDate) : null,
          next_service_due_date: b.nextServiceDueDate ? new Date(b.nextServiceDueDate) : null,
          notes: b.notes ?? null,
        }).returningAll().executeTakeFirstOrThrow()
      );
      return mapEquipment(row);
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  fastify.patch('/equipment/:id', async (request: any, reply) => {
    const b = equipmentPatchSchema.parse(request.body);
    try {
      const patch: any = { updated_at: new Date() };
      if (b.status !== undefined) patch.status = b.status;
      if (b.condition !== undefined) patch.condition = b.condition;
      if (b.lastServiceDate !== undefined) patch.last_service_date = b.lastServiceDate ? new Date(b.lastServiceDate) : null;
      if (b.nextServiceDueDate !== undefined) patch.next_service_due_date = b.nextServiceDueDate ? new Date(b.nextServiceDueDate) : null;
      if (b.notes !== undefined) patch.notes = b.notes;
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.updateTable('seal_equipment').set(patch).where('id', '=', request.params.id)
          .where('tenant_id', '=', request.user.tenant_id).returningAll().executeTakeFirst()
      );
      // HUD-0092: same "wrong/stale id crashes as a raw 500" bug already
      // found and fixed platform-wide in consignments.routes.ts (HUD-0089).
      if (!row) return reply.status(404).send({ error: 'Equipment not found' });
      return mapEquipment(row);
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // ── Maintenance history ──────────────────────────────────────────────
  fastify.get('/equipment/:id/maintenance', async (request: any, reply) => {
    try {
      const rows = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_equipment_maintenance_records')
          .leftJoin('users', 'users.id', 'seal_equipment_maintenance_records.performed_by_user_id')
          .selectAll('seal_equipment_maintenance_records')
          .select('users.name as performed_by_name')
          .where('seal_equipment_maintenance_records.equipment_id', '=', request.params.id)
          .where('seal_equipment_maintenance_records.tenant_id', '=', request.user.tenant_id)
          .orderBy('seal_equipment_maintenance_records.performed_at', 'desc').execute()
      );
      return rows.map(mapMaintenanceRecord);
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // Logs a maintenance event and, in the same transaction, updates the
  // equipment's own last/next-service watermarks and condition — the record
  // is the source of truth; the parent row's fields are a cached projection
  // of "the latest one," same relationship seal_lots.storage_billed_through
  // has to its own invoice history.
  fastify.post('/equipment/:id/maintenance', async (request: any, reply) => {
    const b = maintenanceRecordCreateSchema.parse(request.body);
    try {
      const result = await withTenant(request.user.tenant_id, async trx => {
        // HUD-0092: a wrong/stale/foreign equipment id used to fall straight
        // into the FK constraint and crash with a raw 500 that leaked the
        // constraint's internal name — same class of bug as HUD-0089.
        const existing = await trx.selectFrom('seal_equipment').select('id')
          .where('id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
        if (!existing) return null;

        const record = await trx.insertInto('seal_equipment_maintenance_records').values({
          tenant_id: request.user.tenant_id,
          equipment_id: request.params.id,
          maintenance_type: b.maintenanceType,
          performed_at: b.performedAt ? new Date(b.performedAt) : new Date(),
          performed_by_user_id: b.performedByUserId ?? null,
          description: b.description ?? null,
          cost: b.cost != null ? String(b.cost) : null,
          next_due_date: b.nextDueDate ? new Date(b.nextDueDate) : null,
        }).returningAll().executeTakeFirstOrThrow();

        const patch: any = {
          last_service_date: record.performed_at, updated_at: new Date(),
        };
        if (b.nextDueDate !== undefined) patch.next_service_due_date = b.nextDueDate ? new Date(b.nextDueDate) : null;
        if (b.condition !== undefined) patch.condition = b.condition;
        if (b.resultingStatus !== undefined) patch.status = b.resultingStatus;
        const equipment = await trx.updateTable('seal_equipment').set(patch)
          .where('id', '=', request.params.id).where('tenant_id', '=', request.user.tenant_id).returningAll().executeTakeFirstOrThrow();

        return { record, equipment };
      });
      if (!result) return reply.status(404).send({ error: 'Equipment not found' });
      return { record: mapMaintenanceRecord(result.record), equipment: mapEquipment(result.equipment) };
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });
}
