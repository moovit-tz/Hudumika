import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { DockError, doorsOf } from './dock-schedule.service.js';

/**
 * SEAL gate visits own the PHYSICAL truth (migration 956): a truck arriving, a door actually
 * occupied, cargo handled, the door freed and the truck leaving. Each is its own event with its own
 * time and actor; none is inferred from a booking. Repeating an event that already happened is a
 * no-op (safe retry), never a second timestamp. Customs release and goods receipt are not here.
 */
type Trx = Transaction<Database>;
export const GATE_EVENTS = ['arrive', 'dock', 'start_handling', 'finish_handling', 'undock', 'depart', 'no_show'] as const;
export type GateEvent = (typeof GATE_EVENTS)[number];

export async function recordGateEvent(trx: Trx, tenantId: string, actorId: string, visitId: string, e: { event: GateEvent; doorId?: string | null; at?: string | null; allowUnknownDoor?: boolean }) {
  const v = await trx.selectFrom('seal_appointments').selectAll().where('tenant_id', '=', tenantId).where('id', '=', visitId).forUpdate().executeTakeFirst();
  if (!v) throw new DockError(404, 'Gate visit not found');
  const at = e.at ? new Date(e.at) : new Date();
  if (Number.isNaN(at.getTime())) throw new DockError(400, 'Give a valid time');
  if (at.getTime() > Date.now() + 5 * 60000) throw new DockError(400, 'A physical event cannot be in the future');
  const closed = ['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(v.status);
  const set: Record<string, unknown> = {};
  const done = (cond: unknown) => !!cond;

  switch (e.event) {
    case 'arrive':
      if (done(v.arrived_at)) return { visit: v, replayed: true };
      if (closed) throw new DockError(409, `This visit is ${v.status.toLowerCase().replace('_', ' ')}`);
      Object.assign(set, { arrived_at: at, arrived_by: actorId, status: 'CHECKED_IN' });
      break;
    case 'dock': {
      if (done(v.docked_at) && !v.undocked_at && (!e.doorId || e.doorId === v.dock_location_id)) return { visit: v, replayed: true };
      if (!v.arrived_at) throw new DockError(409, 'Record the truck arriving at the gate first');
      if (v.gate_out_at || closed) throw new DockError(409, 'This truck has already left');
      if (v.docked_at && !v.undocked_at) throw new DockError(409, 'The truck is already on a door; record it leaving that door first');
      const door = e.doorId ?? (v.dock_appointment_id
        ? (await trx.selectFrom('warehouse_dock_appointments').select('door_location_id').where('tenant_id', '=', tenantId).where('id', '=', v.dock_appointment_id).executeTakeFirst())?.door_location_id
        : null);
      // The older status-only flow (PATCH status AT_DOCK) never named a door; it still records the
      // time on the dock, with the door left as "not recorded" rather than guessed.
      if (!door && !e.allowUnknownDoor) throw new DockError(400, 'Choose the door the truck is on (no door is booked for it)');
      if (door) {
        const d = (await doorsOf(trx, tenantId, v.compartment_id)).find(x => x.id === door);
        if (!d) throw new DockError(400, 'That door is not a dock door at this facility');
        if (d.blocked_reason) throw new DockError(409, `Door ${d.code} is blocked: ${d.blocked_reason}`);
      }
      Object.assign(set, { docked_at: at, docked_by: actorId, dock_location_id: door ?? null, undocked_at: null, status: 'AT_DOCK' });
      break;
    }
    case 'start_handling':
      if (done(v.handling_started_at)) return { visit: v, replayed: true };
      if (!v.docked_at || v.undocked_at) throw new DockError(409, 'Cargo is handled while the truck is on a door');
      Object.assign(set, { handling_started_at: at });
      break;
    case 'finish_handling':
      if (done(v.handling_completed_at)) return { visit: v, replayed: true };
      if (!v.handling_started_at) throw new DockError(409, 'Record handling starting first');
      if (at < new Date(v.handling_started_at)) throw new DockError(400, 'Handling cannot finish before it started');
      Object.assign(set, { handling_completed_at: at });
      break;
    case 'undock':
      if (done(v.undocked_at)) return { visit: v, replayed: true };
      if (!v.docked_at) throw new DockError(409, 'The truck was never recorded on a door');
      if (at < new Date(v.docked_at)) throw new DockError(400, 'It cannot leave the door before it arrived on it');
      Object.assign(set, { undocked_at: at, status: 'CHECKED_IN' });
      break;
    case 'depart':
      if (done(v.gate_out_at)) return { visit: v, replayed: true };
      if (!v.arrived_at) throw new DockError(409, 'The truck was never recorded arriving');
      if (v.docked_at && !v.undocked_at) throw new DockError(409, 'Record the truck leaving the door first');
      Object.assign(set, { gate_out_at: at, departed_by: actorId, status: 'COMPLETED' });
      break;
    case 'no_show':
      if (v.status === 'NO_SHOW') return { visit: v, replayed: true };
      if (v.arrived_at) throw new DockError(409, 'The truck arrived; it is not a no-show');
      Object.assign(set, { status: 'NO_SHOW' });
      break;
  }
  const updated = await trx.updateTable('seal_appointments').set(set).where('tenant_id', '=', tenantId).where('id', '=', visitId).returningAll().executeTakeFirstOrThrow();
  return { visit: updated, replayed: false };
}
