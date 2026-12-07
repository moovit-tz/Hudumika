import { apiFetch } from './api.js';

/** Shared by the HuduFreight dock schedule pages and the SEAL door panel. */
export interface Door { id: string; code: string; zone_name: string | null; dock_direction: 'inbound' | 'outbound' | 'both' | null; reefer_power: boolean; dock_equipment: string[]; blocked_reason: string | null }
export interface Booking {
  id: string; door_location_id: string | null; appointment_type: 'INBOUND' | 'OUTBOUND'; scheduled_at: string; planned_end_at: string | null; status: string;
  reference: string | null; revision: number; requires_reefer: boolean; trip_id: string | null; consignment_ref: string | null; plate_number: string | null; vehicle_name: string | null;
  origin: string | null; destination: string | null; eta_at: string | null; eta_updated_at: string | null; eta_source: string | null;
  gate_visit_id: string | null; arrived_at: string | null; docked_at: string | null; undocked_at: string | null; gate_out_at: string | null; occupied_door_id: string | null;
  lateMinutes: number | null; unmapped: boolean; unknownDuration: boolean; dock_number: string | null; original_scheduled_at: string | null;
}

/** Where the truck physically is, from SEAL gate events (never from the booking). */
export function physicalState(b: Pick<Booking, 'arrived_at' | 'docked_at' | 'undocked_at' | 'gate_out_at' | 'gate_visit_id'>) {
  if (!b.gate_visit_id) return { label: 'No gate visit linked', tone: 'gray' as const };
  if (b.gate_out_at) return { label: 'Departed', tone: 'gray' as const };
  if (b.docked_at && !b.undocked_at) return { label: 'On the door', tone: 'success' as const };
  if (b.undocked_at) return { label: 'Off the door, on site', tone: 'info' as const };
  if (b.arrived_at) return { label: 'At the gate, waiting', tone: 'warning' as const };
  return { label: 'Not arrived', tone: 'gray' as const };
}

export interface Alternative { doorId: string; doorCode: string; start: string; end: string; waitMinutes: number; reeferPower: boolean }
export interface ConflictDetails { code?: string; clashes?: { kind: string; start: string; end: string; label: string }[]; alternatives?: Alternative[]; closures?: { start: string; end: string; reason: string }[] }

/** apiFetch attaches the API's JSON error body as `.body`; conflicts carry their details there. */
export async function postWithDetails<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string; details?: ConflictDetails }> {
  try { return { ok: true, data: await apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }) }; }
  catch (e: any) { return { ok: false, status: e.status ?? 0, error: e.message, details: e.body?.details ?? e.details }; }
}
