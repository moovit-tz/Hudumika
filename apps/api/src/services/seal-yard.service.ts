import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * Confirmed yard moves (migration 924).
 *
 * A container's yard position changes only when a move reaches `done`, in
 * the same transaction that marks it done. Planning, accepting or aborting a
 * move never touches the position, so an aborted or abandoned move leaves the
 * last confirmed position intact. Every status change is a conditional update
 * on the expected current status, so two operators racing on one move cannot
 * both win.
 */

export class YardMoveError extends Error {
  constructor(message: string, public httpStatus = 409) { super(message); this.name = 'YardMoveError'; }
}

type Trx = Transaction<Database>;

export const MOVE_TYPES = ['to_stack', 'shift', 'to_devanning', 'to_gate', 'direct'] as const;
export type MoveType = typeof MOVE_TYPES[number];

/** TEU a container occupies: 20 ft = 1, 40/45 ft = 2. */
export function containerTeu(size: string): number {
  return size.startsWith('20') ? 1 : 2;
}

async function loadContainer(trx: Trx, tenantId: string, containerId: string) {
  const c = await trx.selectFrom('seal_containers as c')
    .innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
    .select(['c.id', 'c.container_number', 'c.container_size', 'c.gate_in_at', 'c.gate_out_at', 'c.yard_slot_id', 'c.yard_tier', 'k.compartment_id'])
    .where('c.tenant_id', '=', tenantId).where('c.id', '=', containerId)
    .forUpdate('c')
    .executeTakeFirst();
  if (!c) throw new YardMoveError('Container not found.', 404);
  return c;
}

async function loadSlot(trx: Trx, tenantId: string, slotId: string, compartmentId: string) {
  const slot = await trx.selectFrom('seal_yard_slots').selectAll()
    .where('tenant_id', '=', tenantId).where('id', '=', slotId).executeTakeFirst();
  if (!slot || !slot.active) throw new YardMoveError('Yard slot not found or inactive.', 404);
  if (slot.compartment_id !== compartmentId) throw new YardMoveError('That yard slot belongs to a different warehouse.', 400);
  return slot;
}

/** TEU currently in a slot: containers placed there that are still in the yard. */
export async function slotUsedTeu(trx: Trx, tenantId: string, slotId: string, excludeContainerId?: string): Promise<number> {
  let q = trx.selectFrom('seal_containers').select(['id', 'container_size'])
    .where('tenant_id', '=', tenantId).where('yard_slot_id', '=', slotId).where('gate_out_at', 'is', null);
  if (excludeContainerId) q = q.where('id', '!=', excludeContainerId);
  const rows = await q.execute();
  return rows.reduce((s, r) => s + containerTeu(r.container_size), 0);
}

async function assertFits(trx: Trx, tenantId: string, container: { id: string; container_size: string }, slot: { id: string; code: string; capacity_teu: number; max_tier: number }, tier: number | null) {
  if (tier != null && tier > slot.max_tier) throw new YardMoveError(`Slot ${slot.code} stacks ${slot.max_tier} high; tier ${tier} is not available.`, 400);
  const used = await slotUsedTeu(trx, tenantId, slot.id, container.id);
  const need = containerTeu(container.container_size);
  if (used + need > slot.capacity_teu) {
    throw new YardMoveError(`Slot ${slot.code} has ${slot.capacity_teu - used} TEU free; this ${container.container_size} needs ${need}.`);
  }
  if (tier != null) {
    const taken = await trx.selectFrom('seal_containers').select('container_number')
      .where('tenant_id', '=', tenantId).where('yard_slot_id', '=', slot.id).where('yard_tier', '=', tier)
      .where('gate_out_at', 'is', null).where('id', '!=', container.id).executeTakeFirst();
    if (taken) throw new YardMoveError(`Tier ${tier} in slot ${slot.code} is occupied by ${taken.container_number}.`);
  }
}

async function assertEquipment(trx: Trx, tenantId: string, equipmentId: string | null | undefined, compartmentId: string) {
  if (!equipmentId) return;
  const eq = await trx.selectFrom('seal_equipment').select(['id', 'status', 'compartment_id', 'name'])
    .where('tenant_id', '=', tenantId).where('id', '=', equipmentId).executeTakeFirst();
  if (!eq) throw new YardMoveError('Equipment not found.', 404);
  if (eq.compartment_id !== compartmentId) throw new YardMoveError('That machine belongs to a different warehouse.', 400);
  if (eq.status !== 'operational') throw new YardMoveError(`${eq.name} is not operational.`);
}

export async function planMove(trx: Trx, tenantId: string, actorId: string, input: {
  containerId: string; moveType: MoveType; toSlotId: string | null; toTier?: number | null;
  equipmentId?: string | null; assignedTo?: string | null; priority?: 'normal' | 'urgent'; note?: string | null;
}) {
  const c = await loadContainer(trx, tenantId, input.containerId);
  if (!c.gate_in_at) throw new YardMoveError('Gate the container in before planning a yard move.');
  if (c.gate_out_at) throw new YardMoveError('This container has already gated out.');
  if (input.moveType !== 'to_gate' && !input.toSlotId) throw new YardMoveError('Choose a destination slot.', 400);
  if (input.toSlotId) {
    const slot = await loadSlot(trx, tenantId, input.toSlotId, c.compartment_id);
    if (input.toTier != null && input.toTier > slot.max_tier) throw new YardMoveError(`Slot ${slot.code} stacks ${slot.max_tier} high.`, 400);
  }
  await assertEquipment(trx, tenantId, input.equipmentId, c.compartment_id);
  const open = await trx.selectFrom('seal_yard_moves').select('id')
    .where('tenant_id', '=', tenantId).where('container_id', '=', c.id).where('status', 'in', ['planned', 'accepted']).executeTakeFirst();
  if (open) throw new YardMoveError('This container already has an open move. Complete or abort it first.');
  return trx.insertInto('seal_yard_moves').values({
    tenant_id: tenantId, compartment_id: c.compartment_id, container_id: c.id, move_type: input.moveType,
    from_slot_id: c.yard_slot_id, from_tier: c.yard_tier,
    to_slot_id: input.toSlotId, to_tier: input.toTier ?? null,
    equipment_id: input.equipmentId ?? null, assigned_to: input.assignedTo ?? null,
    priority: input.priority ?? 'normal', note: input.note ?? null, requested_by: actorId,
  }).returningAll().executeTakeFirstOrThrow();
}

export async function acceptMove(trx: Trx, tenantId: string, actorId: string, moveId: string, equipmentId?: string | null) {
  const move = await trx.selectFrom('seal_yard_moves').selectAll().where('tenant_id', '=', tenantId).where('id', '=', moveId).executeTakeFirst();
  if (!move) throw new YardMoveError('Move not found.', 404);
  if (move.status !== 'planned') throw new YardMoveError(`This move is ${move.status}; only a planned move can be accepted.`);
  if (move.assigned_to && move.assigned_to !== actorId) throw new YardMoveError('This move is assigned to another operator.', 403);
  await assertEquipment(trx, tenantId, equipmentId ?? move.equipment_id, move.compartment_id);
  const row = await trx.updateTable('seal_yard_moves').set({
    status: 'accepted', accepted_at: new Date(), assigned_to: actorId,
    equipment_id: equipmentId ?? move.equipment_id, updated_at: new Date(),
  }).where('tenant_id', '=', tenantId).where('id', '=', moveId).where('status', '=', 'planned')
    .returningAll().executeTakeFirst();
  if (!row) throw new YardMoveError('Someone else accepted this move first.');
  return row;
}

export async function completeMove(trx: Trx, tenantId: string, actorId: string, moveId: string, actual?: { toSlotId?: string; toTier?: number | null }) {
  const move = await trx.selectFrom('seal_yard_moves').selectAll().where('tenant_id', '=', tenantId).where('id', '=', moveId).forUpdate().executeTakeFirst();
  if (!move) throw new YardMoveError('Move not found.', 404);
  if (move.status !== 'accepted' && move.status !== 'planned') throw new YardMoveError(`This move is already ${move.status}.`);
  if (move.assigned_to && move.assigned_to !== actorId) throw new YardMoveError('This move is assigned to another operator.', 403);
  const c = await loadContainer(trx, tenantId, move.container_id);
  if (c.gate_out_at) throw new YardMoveError('This container has already gated out.');
  // The operator can record where the box actually went if it differs from the plan.
  const toSlotId = actual?.toSlotId ?? move.to_slot_id;
  const toTier = actual?.toTier !== undefined ? actual.toTier : move.to_tier;
  if (toSlotId) {
    const slot = await loadSlot(trx, tenantId, toSlotId, c.compartment_id);
    await assertFits(trx, tenantId, c, slot, toTier ?? null);
  }
  const now = new Date();
  const row = await trx.updateTable('seal_yard_moves').set({
    status: 'done', completed_at: now, completed_by: actorId, assigned_to: move.assigned_to ?? actorId,
    accepted_at: move.accepted_at ?? now, to_slot_id: toSlotId, to_tier: toTier ?? null, updated_at: now,
  }).where('tenant_id', '=', tenantId).where('id', '=', moveId).where('status', 'in', ['planned', 'accepted'])
    .returningAll().executeTakeFirst();
  if (!row) throw new YardMoveError('This move changed while you were completing it.');
  await trx.updateTable('seal_containers').set({
    yard_slot_id: toSlotId, yard_tier: toSlotId ? toTier ?? null : null, position_confirmed_at: now,
  }).where('tenant_id', '=', tenantId).where('id', '=', c.id).execute();
  return row;
}

export async function abortMove(trx: Trx, tenantId: string, actorId: string, moveId: string, reason: string) {
  const row = await trx.updateTable('seal_yard_moves').set({
    status: 'aborted', aborted_at: new Date(), abort_reason: reason, completed_by: actorId, updated_at: new Date(),
  }).where('tenant_id', '=', tenantId).where('id', '=', moveId).where('status', 'in', ['planned', 'accepted'])
    .returningAll().executeTakeFirst();
  if (!row) {
    const exists = await trx.selectFrom('seal_yard_moves').select('status').where('tenant_id', '=', tenantId).where('id', '=', moveId).executeTakeFirst();
    if (!exists) throw new YardMoveError('Move not found.', 404);
    throw new YardMoveError(`This move is already ${exists.status}.`);
  }
  return row;
}

/** A clerk placing a box directly (small yards): recorded as a move planned and done in one step. */
export async function directMove(trx: Trx, tenantId: string, actorId: string, containerId: string, toSlotId: string | null, toTier?: number | null) {
  const c = await loadContainer(trx, tenantId, containerId);
  if (!c.gate_in_at) throw new YardMoveError('Gate the container in before placing it in the yard.');
  if (c.gate_out_at) throw new YardMoveError('This container has already gated out.');
  const open = await trx.selectFrom('seal_yard_moves').select('id')
    .where('tenant_id', '=', tenantId).where('container_id', '=', c.id).where('status', 'in', ['planned', 'accepted']).executeTakeFirst();
  if (open) throw new YardMoveError('This container has an open move in the queue. Complete or abort it instead.');
  if (toSlotId) {
    const slot = await loadSlot(trx, tenantId, toSlotId, c.compartment_id);
    await assertFits(trx, tenantId, c, slot, toTier ?? null);
  }
  const now = new Date();
  const move = await trx.insertInto('seal_yard_moves').values({
    tenant_id: tenantId, compartment_id: c.compartment_id, container_id: c.id, move_type: 'direct',
    from_slot_id: c.yard_slot_id, from_tier: c.yard_tier, to_slot_id: toSlotId, to_tier: toTier ?? null,
    status: 'done', requested_by: actorId, assigned_to: actorId, accepted_at: now, completed_by: actorId, completed_at: now,
  }).returningAll().executeTakeFirstOrThrow();
  await trx.updateTable('seal_containers').set({
    yard_slot_id: toSlotId, yard_tier: toSlotId ? toTier ?? null : null, position_confirmed_at: now,
  }).where('tenant_id', '=', tenantId).where('id', '=', c.id).execute();
  return move;
}
