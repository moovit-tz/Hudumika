import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { SealService, DgSegregationViolation } from './seal.service.js';

/**
 * SEAL putaway, reslotting and pick waves (migration 959).
 * Putaway options explain every exclusion and every missing measurement; ranking uses only inputs
 * that exist (free space, grid distance to the nearest dock door, how often the product is picked).
 * The movement is posted by SealService.recordMovement after a person confirms, and eligibility is
 * re-checked at that moment. Waves reuse the reservations fulfillment orders already hold.
 */
type Trx = Transaction<Database>;
export class SlottingError extends Error { constructor(public statusCode: number, message: string, public details?: unknown) { super(message); } }
const STORAGE_TYPES = ['rack', 'floor', 'staging'];
const PICKABLE_CUSTOMS = ['FOREIGN_DUTY_PAID', 'DOMESTIC'];
const n = (v: unknown) => (v == null ? null : Number(v));

async function lotRow(trx: Trx, tenantId: string, id: string) {
  const l = await trx.selectFrom('seal_lots').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
  if (!l) throw new SlottingError(404, 'Lot not found');
  return l;
}

async function locationsWithLoad(trx: Trx, tenantId: string, compartmentId: string) {
  const locs = await trx.selectFrom('seal_locations as l').leftJoin('seal_zones as z', j => j.onRef('z.id', '=', 'l.zone_id').on('z.tenant_id', '=', tenantId))
    .select(['l.id', 'l.code', 'l.location_type', 'l.max_weight_kg', 'l.capacity_units', 'l.volume_cbm', 'l.grid_row', 'l.grid_col', 'l.blocked_reason', 'l.is_pickable', 'z.zone_type', 'z.name as zone_name'])
    .where('l.tenant_id', '=', tenantId).where('l.compartment_id', '=', compartmentId).execute();
  const load = await trx.selectFrom('seal_lots').select(['current_location_id'])
    .select(sql<number>`count(*)::int`.as('lots')).select(sql<number>`coalesce(sum(gross_weight_kg),0)::float8`.as('kg')).select(sql<number>`coalesce(sum(volume_cbm),0)::float8`.as('cbm'))
    .select(sql<number>`count(*) filter (where gross_weight_kg is null)::int`.as('unweighed')).select(sql<number>`count(*) filter (where volume_cbm is null)::int`.as('unmeasured'))
    .where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId).where('qty_on_hand', '>', '0' as any).where('current_location_id', 'is not', null)
    .groupBy('current_location_id').execute();
  const byLoc = new Map(load.map(r => [r.current_location_id!, r]));
  const doors = locs.filter(l => l.location_type === 'dock' && l.grid_row != null && l.grid_col != null);
  return locs.map(l => {
    const used = byLoc.get(l.id);
    const dist = l.grid_row != null && l.grid_col != null && doors.length
      ? Math.min(...doors.map(d => Math.abs(d.grid_row! - l.grid_row!) + Math.abs(d.grid_col! - l.grid_col!))) : null;
    return { ...l, lots: Number(used?.lots ?? 0), kg: Number(used?.kg ?? 0), cbm: Number(used?.cbm ?? 0), unweighed: Number(used?.unweighed ?? 0), unmeasured: Number(used?.unmeasured ?? 0), doorDistance: dist };
  });
}

async function picksOfProduct(trx: Trx, tenantId: string, lot: { product_id: string | null; description: string; compartment_id: string }) {
  const r = await sql<{ n: number }>`select count(*)::int as n from seal_movements m join seal_lots l on l.id = m.lot_id and l.tenant_id = m.tenant_id
    where m.tenant_id = ${tenantId} and m.movement_type = 'pick' and m.occurred_at > now() - interval '90 days' and l.compartment_id = ${lot.compartment_id}
      and ${lot.product_id ? sql`l.product_id = ${lot.product_id}` : sql`lower(l.description) = lower(${lot.description})`}`.execute(trx);
  return Number(r.rows[0]?.n ?? 0);
}

export async function putawayOptions(trx: Trx, tenantId: string, lotId: string) {
  const lot = await lotRow(trx, tenantId, lotId);
  const locs = await locationsWithLoad(trx, tenantId, lot.compartment_id);
  const picks = await picksOfProduct(trx, tenantId, lot);
  const lotKg = n(lot.gross_weight_kg), lotCbm = n(lot.volume_cbm);
  const missing: string[] = [];
  if (lotKg == null) missing.push('lot gross weight');
  if (lotCbm == null) missing.push('lot volume');
  const options = [];
  for (const l of locs) {
    const excluded: string[] = [], unchecked: string[] = [], warnings: string[] = [];
    if (!STORAGE_TYPES.includes(l.location_type)) excluded.push(`${l.location_type.replace('_', ' ')} is not a storage location`);
    if (l.blocked_reason) excluded.push(`blocked: ${l.blocked_reason}`);
    if (l.zone_type === 'quarantine' && !['SEIZED', 'ABANDONED'].includes(lot.customs_status)) excluded.push('quarantine zone (only for held stock)');
    if (l.capacity_units != null && l.lots >= l.capacity_units) excluded.push(`full: ${l.lots} of ${l.capacity_units} slots used`);
    if (l.max_weight_kg != null) {
      if (lotKg == null || l.unweighed) unchecked.push('weight limit (weight not recorded)');
      else if (l.kg + lotKg > Number(l.max_weight_kg)) excluded.push(`weight: ${l.kg + lotKg} kg over the ${Number(l.max_weight_kg)} kg limit`);
    } else unchecked.push('weight limit (not recorded for the location)');
    if (l.volume_cbm != null) {
      if (lotCbm == null || l.unmeasured) unchecked.push('volume (not recorded)');
      else if (l.cbm + lotCbm > Number(l.volume_cbm)) excluded.push(`volume: ${(l.cbm + lotCbm).toFixed(2)} m³ over ${Number(l.volume_cbm)} m³`);
    } else unchecked.push('volume (not recorded for the location)');
    if (lot.is_dangerous_goods) {
      try { await SealService.checkDgSegregation(trx, tenantId, l.id, { isDangerousGoods: lot.is_dangerous_goods, imdgClass: lot.imdg_class }, lot.id); }
      catch (e) { if (e instanceof DgSegregationViolation) excluded.push(`dangerous goods: class ${e.classA} may not share with class ${e.classB}`); else throw e; }
    }
    if (lot.requires_reefer) warnings.push('temperature control is not recorded for storage locations; confirm the location keeps the cargo cold');
    const free = l.capacity_units ? 1 - l.lots / l.capacity_units : l.volume_cbm && lotCbm != null && !l.unmeasured ? 1 - l.cbm / Number(l.volume_cbm) : null;
    const inputs = {
      freeShare: free == null ? null : Math.round(free * 100) / 100,
      doorDistanceCells: l.doorDistance,
      productPicks90d: picks,
      pickZone: l.zone_type === 'pick',
    };
    // Explainable score: each part is shown. Fast movers favour pick zones and short distances.
    const parts = {
      space: free == null ? 0 : Math.round(free * 40),
      proximity: l.doorDistance == null ? 0 : Math.max(0, 30 - l.doorDistance * 3),
      movement: picks >= 5 ? (l.zone_type === 'pick' ? 20 : 0) : (l.zone_type === 'bulk' ? 10 : 0),
      staging: l.location_type === 'staging' ? -15 : 0,
    };
    options.push({ locationId: l.id, code: l.code, zone: l.zone_name, zoneType: l.zone_type, eligible: excluded.length === 0, excluded, unchecked, warnings, inputs,
      score: excluded.length ? null : parts.space + parts.proximity + parts.movement + parts.staging, scoreParts: parts });
  }
  options.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.score ?? 0) - (a.score ?? 0) || a.code.localeCompare(b.code));
  return {
    lot: { id: lot.id, description: lot.description, currentLocationId: lot.current_location_id, customsStatus: lot.customs_status, isDangerousGoods: lot.is_dangerous_goods, requiresReefer: lot.requires_reefer },
    missingMeasurements: missing, productPicks90d: picks, options,
    method: 'Score = free space (up to 40) + closeness to a dock door on the plan (up to 30, needs grid positions) + pick-frequency fit (up to 20) − 15 for staging. A suggestion only: a person confirms.',
  };
}

/** Post the putaway after re-checking that the chosen location is still eligible. One movement. */
export async function confirmPutaway(trx: Trx, tenantId: string, actorId: string, lotId: string, b: { locationId: string; expectedFromLocationId: string | null }) {
  const lot = await trx.selectFrom('seal_lots').select(['current_location_id']).where('tenant_id', '=', tenantId).where('id', '=', lotId).forUpdate().executeTakeFirst();
  if (!lot) throw new SlottingError(404, 'Lot not found');
  if (lot.current_location_id === b.locationId) return { replayed: true };
  if ((lot.current_location_id ?? null) !== (b.expectedFromLocationId ?? null)) throw new SlottingError(409, 'The lot was moved since you looked. Review the options again.', { code: 'stale' });
  const opts = await putawayOptions(trx, tenantId, lotId);
  const chosen = opts.options.find(o => o.locationId === b.locationId);
  if (!chosen) throw new SlottingError(400, 'That location is not in this facility');
  if (!chosen.eligible) throw new SlottingError(409, `No longer eligible: ${chosen.excluded.join('; ')}`, { code: 'ineligible' });
  const mv = await SealService.recordMovement(trx, tenantId, { actorId, movementType: lot.current_location_id ? 'transfer' : 'putaway', lotId, fromLocationId: lot.current_location_id, toLocationId: b.locationId, reasonCode: 'putaway_suggestion' });
  return { replayed: false, movement: mv };
}

/** Fast-moving lots stored far from the doors, with a nearer eligible place. Needs plan positions. */
export async function reslotSuggestions(trx: Trx, tenantId: string, compartmentId: string) {
  const locs = await locationsWithLoad(trx, tenantId, compartmentId);
  if (!locs.some(l => l.location_type === 'dock' && l.grid_row != null) || !locs.some(l => STORAGE_TYPES.includes(l.location_type) && l.grid_row != null)) {
    return { period: '90 days', suggestions: [], missing: 'Dock doors and storage locations need positions on the facility plan to measure distance.' };
  }
  const movers = await sql<{ lot_id: string; picks: number }>`select m.lot_id, count(*)::int as picks from seal_movements m join seal_lots l on l.id = m.lot_id and l.tenant_id = m.tenant_id
    where m.tenant_id = ${tenantId} and l.compartment_id = ${compartmentId} and m.movement_type = 'pick' and m.occurred_at > now() - interval '90 days' and l.qty_on_hand > 0
    group by m.lot_id having count(*) >= 3 order by count(*) desc limit 20`.execute(trx);
  const dismissed = new Set((await trx.selectFrom('seal_reslot_decisions').select('lot_id').where('tenant_id', '=', tenantId).where('created_at', '>', new Date(Date.now() - 30 * 86400000)).execute()).map(r => r.lot_id));
  const out = [];
  for (const m of movers.rows) {
    if (dismissed.has(m.lot_id)) continue;
    const lot = await lotRow(trx, tenantId, m.lot_id);
    const here = locs.find(l => l.id === lot.current_location_id);
    if (!here || here.doorDistance == null) continue;
    const hereDistance = here.doorDistance;
    const opts = await putawayOptions(trx, tenantId, lot.id);
    const better = opts.options.filter(o => o.eligible && o.locationId !== here.id && o.inputs.doorDistanceCells != null && o.inputs.doorDistanceCells < hereDistance)
      .sort((a, b) => a.inputs.doorDistanceCells! - b.inputs.doorDistanceCells!)[0];
    if (!better) continue;
    const saved = hereDistance - better.inputs.doorDistanceCells!;
    out.push({ lotId: lot.id, description: lot.description, picks90d: m.picks, from: { id: here.id, code: here.code, doorDistanceCells: hereDistance },
      to: { id: better.locationId, code: better.code, doorDistanceCells: better.inputs.doorDistanceCells },
      rationale: `${m.picks} picks in 90 days from a location ${hereDistance} grid cells from the nearest door; ${better.code} is ${better.inputs.doorDistanceCells}.`,
      expectedEffect: `About ${saved * 2 * m.picks} fewer grid cells walked per 90 days at the same pick rate (out and back).` });
  }
  return { period: '90 days', suggestions: out, missing: null };
}

export async function decideReslot(trx: Trx, tenantId: string, actorId: string, b: { lotId: string; toLocationId: string; decision: 'accepted' | 'dismissed'; evidence: unknown; note?: string | null }) {
  const lot = await lotRow(trx, tenantId, b.lotId);
  let movementId: string | null = null;
  if (b.decision === 'accepted') {
    const r = await confirmPutaway(trx, tenantId, actorId, b.lotId, { locationId: b.toLocationId, expectedFromLocationId: lot.current_location_id });
    movementId = (r as any).movement?.id ?? null;
  }
  return trx.insertInto('seal_reslot_decisions').values({ tenant_id: tenantId, lot_id: b.lotId, from_location_id: lot.current_location_id, to_location_id: b.toLocationId,
    decision: b.decision, evidence: JSON.stringify(b.evidence ?? {}) as any, note: b.note ?? null, movement_id: movementId, actor_id: actorId }).returningAll().executeTakeFirstOrThrow();
}

// ── Pick waves ───────────────────────────────────────────────────────────────────────
async function waveCandidates(trx: Trx, tenantId: string, compartmentId: string, orderIds?: string[]) {
  const rows = await trx.selectFrom('seal_fulfillment_lines as fl')
    .innerJoin('seal_fulfillment_orders as o', j => j.onRef('o.id', '=', 'fl.order_id').on('o.tenant_id', '=', tenantId))
    .innerJoin('seal_lots as l', j => j.onRef('l.id', '=', 'fl.lot_id').on('l.tenant_id', '=', tenantId))
    .leftJoin('seal_locations as loc', j => j.onRef('loc.id', '=', 'l.current_location_id').on('loc.tenant_id', '=', tenantId))
    .leftJoin('seal_zones as z', j => j.onRef('z.id', '=', 'loc.zone_id').on('z.tenant_id', '=', tenantId))
    .leftJoin('seal_pick_wave_lines as w', j => j.onRef('w.fulfillment_line_id', '=', 'fl.id').on('w.tenant_id', '=', tenantId).on('w.active', '=', true))
    .select(['fl.id', 'fl.order_id', 'o.reference as order_number', 'fl.lot_id', 'fl.requested_qty', 'fl.picked_qty', 'l.description', 'l.customs_status', 'l.qty_on_hand', 'l.qty_allocated',
      'loc.id as location_id', 'loc.code as location_code', 'loc.grid_row', 'loc.grid_col', 'z.zone_type', 'w.wave_id'])
    .where('fl.tenant_id', '=', tenantId).where('o.compartment_id', '=', compartmentId).where('o.status', 'in', ['draft', 'picking'])
    .$if(!!orderIds?.length, q => q.where('o.id', 'in', orderIds!)).orderBy('o.created_at').orderBy('fl.id').execute() as any[];
  return rows.map(r => {
    const remaining = Number(r.requested_qty) - Number(r.picked_qty);
    const why: string[] = [];
    if (remaining <= 0) why.push('already picked');
    if (!PICKABLE_CUSTOMS.includes(r.customs_status)) why.push(r.customs_status === 'FOREIGN_DUTY_SUSPENDED' ? 'under bond: needs a customs release first' : `customs status ${r.customs_status.toLowerCase().replace(/_/g, ' ')}`);
    if (r.zone_type === 'quarantine') why.push('in quarantine');
    if (!r.location_id) why.push('no storage location (putaway first)');
    if (Number(r.qty_on_hand) < remaining) why.push('not enough stock on hand');
    if (r.wave_id) why.push('already in a live wave');
    return { lineId: r.id as string, orderId: r.order_id as string, orderNumber: r.order_number ?? null, lotId: r.lot_id as string, description: r.description as string,
      qty: remaining, locationId: r.location_id as string | null, locationCode: r.location_code as string | null, row: r.grid_row as number | null, col: r.grid_col as number | null,
      zoneType: r.zone_type as string | null, eligible: why.length === 0, excludedBecause: why };
  });
}

function sequence<T extends { locationCode: string | null; row: number | null; col: number | null }>(lines: T[], method: 'as_listed' | 'by_location') {
  if (method === 'as_listed') return [...lines];
  // Serpentine through the grid (rows ascending, columns alternating) when positions exist; else by code.
  return [...lines].sort((a, b) => a.row != null && b.row != null && a.col != null && b.col != null
    ? (a.row - b.row) || (a.row % 2 ? b.col - a.col : a.col - b.col)
    : (a.locationCode ?? '').localeCompare(b.locationCode ?? '', undefined, { numeric: true }));
}
function walkCells(lines: { row: number | null; col: number | null }[], start: { row: number; col: number } | null) {
  if (!start || lines.some(l => l.row == null || l.col == null)) return null;
  let cur = start, total = 0;
  for (const l of lines) { total += Math.abs(l.row! - cur.row) + Math.abs(l.col! - cur.col); cur = { row: l.row!, col: l.col! }; }
  return total + Math.abs(cur.row - start.row) + Math.abs(cur.col - start.col);
}

export async function planWave(trx: Trx, tenantId: string, compartmentId: string, orderIds?: string[]) {
  const fac = await trx.selectFrom('seal_compartments').select(['id', 'functions', 'warehouse_type']).where('tenant_id', '=', tenantId).where('id', '=', compartmentId).executeTakeFirst();
  if (!fac) throw new SlottingError(404, 'Facility not found');
  const lines = await waveCandidates(trx, tenantId, compartmentId, orderIds);
  const eligible = lines.filter(l => l.eligible);
  const door = await trx.selectFrom('seal_locations').select(['grid_row', 'grid_col']).where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId)
    .where('location_type', '=', 'dock').where('grid_row', 'is not', null).orderBy('sort_order').executeTakeFirst();
  const start = door ? { row: door.grid_row!, col: door.grid_col! } : null;
  const current = sequence(eligible, 'as_listed'), better = sequence(eligible, 'by_location');
  const cur = walkCells(current, start), alt = walkCells(better, start);
  const missing: string[] = [];
  if (!start) missing.push('a dock door with a position on the plan (the walk starts and ends there)');
  if (eligible.some(l => l.row == null)) missing.push(`plan positions for ${[...new Set(eligible.filter(l => l.row == null).map(l => l.locationCode ?? 'unlocated'))].join(', ')}`);
  return {
    eligible: better.map((l, i) => ({ ...l, sequence: i + 1 })), excluded: lines.filter(l => !l.eligible),
    asListed: current.map(l => l.lineId), byLocation: better.map(l => l.lineId),
    walk: cur != null && alt != null ? { unit: 'grid cells on the facility plan (round trip from the first dock door)', asListed: cur, byLocation: alt, saved: cur - alt } : null,
    missingForWalk: missing.length ? missing : null,
  };
}

export async function createWave(trx: Trx, tenantId: string, actorId: string, b: { requestKey: string; compartmentId: string; lineIds: string[]; method: 'as_listed' | 'by_location' }) {
  const again = await trx.selectFrom('seal_pick_waves').selectAll().where('tenant_id', '=', tenantId).where('request_key', '=', b.requestKey).executeTakeFirst();
  if (again) return { wave: again, replayed: true };
  const plan = await planWave(trx, tenantId, b.compartmentId);
  const chosen = plan.eligible.filter(l => b.lineIds.includes(l.lineId));
  const notOk = b.lineIds.filter(id => !chosen.some(c => c.lineId === id));
  if (notOk.length) throw new SlottingError(409, 'Some lines can no longer be picked in a wave', { lines: plan.excluded.filter(x => notOk.includes(x.lineId)) });
  if (!chosen.length) throw new SlottingError(400, 'Choose at least one line');
  const ordered = sequence(chosen, b.method);
  const n = Number((await trx.selectFrom('seal_pick_waves').select(sql<number>`count(*)::int + 1`.as('n')).where('tenant_id', '=', tenantId).executeTakeFirstOrThrow()).n);
  const wave = await trx.insertInto('seal_pick_waves').values({ tenant_id: tenantId, compartment_id: b.compartmentId, wave_number: `WAVE-${String(n).padStart(4, '0')}`,
    sequence_method: b.method, estimated_cells: b.method === 'by_location' ? plan.walk?.byLocation ?? null : plan.walk?.asListed ?? null, request_key: b.requestKey, created_by: actorId })
    .returningAll().executeTakeFirstOrThrow();
  // The partial unique index refuses a line already in another live wave, even under concurrency.
  await trx.insertInto('seal_pick_wave_lines').values(ordered.map((l, i) => ({ tenant_id: tenantId, wave_id: wave.id, fulfillment_line_id: l.lineId, lot_id: l.lotId,
    location_id: l.locationId, qty: String(l.qty), pick_sequence: i + 1 }))).execute();
  return { wave, replayed: false };
}

/** Release once: re-check every line (holds, customs, stock), move orders to picking and create the pick tasks. */
export async function releaseWave(trx: Trx, tenantId: string, actorId: string, waveId: string) {
  const w = await trx.selectFrom('seal_pick_waves').selectAll().where('tenant_id', '=', tenantId).where('id', '=', waveId).forUpdate().executeTakeFirst();
  if (!w) throw new SlottingError(404, 'Wave not found');
  if (w.status === 'released') return { wave: w, replayed: true };
  if (w.status !== 'planned') throw new SlottingError(409, `A ${w.status} wave cannot be released`);
  const lines = await trx.selectFrom('seal_pick_wave_lines as wl').innerJoin('seal_lots as l', j => j.onRef('l.id', '=', 'wl.lot_id').on('l.tenant_id', '=', tenantId))
    .leftJoin('seal_locations as loc', j => j.onRef('loc.id', '=', 'l.current_location_id').on('loc.tenant_id', '=', tenantId))
    .leftJoin('seal_zones as z', j => j.onRef('z.id', '=', 'loc.zone_id').on('z.tenant_id', '=', tenantId))
    .innerJoin('seal_fulfillment_lines as fl', j => j.onRef('fl.id', '=', 'wl.fulfillment_line_id').on('fl.tenant_id', '=', tenantId))
    .select(['wl.id', 'wl.qty', 'wl.pick_sequence', 'wl.fulfillment_line_id', 'fl.order_id', 'l.id as lot_id', 'l.description', 'l.customs_status', 'l.qty_on_hand', 'l.current_location_id', 'loc.code', 'z.zone_type'])
    .where('wl.tenant_id', '=', tenantId).where('wl.wave_id', '=', waveId).orderBy('wl.pick_sequence').execute();
  const blocked = lines.filter(l => !PICKABLE_CUSTOMS.includes(l.customs_status) || l.zone_type === 'quarantine' || Number(l.qty_on_hand) < Number(l.qty) || !l.current_location_id);
  if (blocked.length) throw new SlottingError(409, 'Some stock in this wave is now on hold or short; nothing was released', { lines: blocked.map(b => ({ lot: b.description, customs: b.customs_status, zone: b.zone_type, onHand: b.qty_on_hand, qty: b.qty })) });
  for (const l of lines) {
    const task = await trx.insertInto('seal_tasks').values({ tenant_id: tenantId, compartment_id: w.compartment_id, lot_id: l.lot_id, title: `${w.wave_number} #${l.pick_sequence}: pick ${Number(l.qty)} × ${l.description} at ${l.code}`,
      priority: 'medium', status: 'open', created_by: actorId } as any).returning('id').executeTakeFirstOrThrow();
    await trx.updateTable('seal_pick_wave_lines').set({ task_id: task.id }).where('tenant_id', '=', tenantId).where('id', '=', l.id).execute();
  }
  await trx.updateTable('seal_fulfillment_orders').set({ status: 'picking' } as any).where('tenant_id', '=', tenantId).where('id', 'in', [...new Set(lines.map(l => l.order_id))]).where('status', '=', 'draft').execute();
  const wave = await trx.updateTable('seal_pick_waves').set({ status: 'released', released_by: actorId, released_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', waveId).returningAll().executeTakeFirstOrThrow();
  return { wave, replayed: false };
}

export async function getWave(trx: Trx, tenantId: string, waveId: string) {
  const w = await trx.selectFrom('seal_pick_waves').selectAll().where('tenant_id', '=', tenantId).where('id', '=', waveId).executeTakeFirst();
  if (!w) throw new SlottingError(404, 'Wave not found');
  const lines = await trx.selectFrom('seal_pick_wave_lines as wl').innerJoin('seal_fulfillment_lines as fl', j => j.onRef('fl.id', '=', 'wl.fulfillment_line_id').on('fl.tenant_id', '=', tenantId))
    .innerJoin('seal_lots as l', j => j.onRef('l.id', '=', 'wl.lot_id').on('l.tenant_id', '=', tenantId)).leftJoin('seal_locations as loc', j => j.onRef('loc.id', '=', 'wl.location_id').on('loc.tenant_id', '=', tenantId))
    .select(['wl.id', 'wl.pick_sequence', 'wl.qty', 'wl.task_id', 'fl.order_id', 'fl.picked_qty', 'fl.requested_qty', 'l.description', 'loc.code'])
    .where('wl.tenant_id', '=', tenantId).where('wl.wave_id', '=', waveId).orderBy('wl.pick_sequence').execute();
  const done = lines.every(l => Number(l.picked_qty) >= Number(l.requested_qty));
  return { wave: w, lines, actual: { linesPicked: lines.filter(l => Number(l.picked_qty) >= Number(l.requested_qty)).length, lines: lines.length, complete: done } };
}
