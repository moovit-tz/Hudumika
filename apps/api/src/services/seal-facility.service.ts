import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import {
  sealFacilityInfo, sealFacilityFunctions, sealNonWarehousableReason,
  SEAL_FACILITY_FUNCTION_INFO, type SealFacilityFunction, type SealFacilityTypeInfo,
} from '@hudumika/types';
import { containerTeu } from './seal-yard.service.js';
import { toDateParam } from '../utils/dates.js';

// Facility rules (migration 928). The facility's licence category and its
// functions decide what SEAL lets happen there. Every rule here cites the
// source it comes from in packages/types/src/seal-facility.ts.

type Trx = Transaction<Database>;

export class FacilityRuleError extends Error {
  constructor(message: string, public httpStatus = 422) { super(message); this.name = 'FacilityRuleError'; }
}

export interface Facility {
  id: string;
  name: string;
  type: string;
  info: SealFacilityTypeInfo;
  functions: Set<SealFacilityFunction>;
  customsControlled: boolean;
  custodyScope: string;
  keeperOwnerId: string | null;
  warehousingPeriodDays: number;
  rewarehousePeriodDays: number;
  temporaryStorageDays: number;
  approvedCapacityTeu: number | null;
}

export async function loadFacility(trx: Trx, tenantId: string, compartmentId: string): Promise<Facility> {
  const c = await trx.selectFrom('seal_compartments')
    .select(['id', 'name', 'warehouse_type', 'functions', 'custody_scope', 'keeper_owner_id', 'warehousing_period_days',
      'rewarehouse_period_days', 'temporary_storage_days', 'approved_capacity_teu'])
    .where('tenant_id', '=', tenantId).where('id', '=', compartmentId).executeTakeFirst();
  if (!c) throw new FacilityRuleError('Warehouse not found in this workspace.', 404);
  const info = sealFacilityInfo(c.warehouse_type);
  return {
    id: c.id, name: c.name, type: c.warehouse_type, info,
    functions: new Set(sealFacilityFunctions(c.warehouse_type, c.functions)),
    customsControlled: info.customsControlled,
    custodyScope: c.custody_scope, keeperOwnerId: c.keeper_owner_id,
    warehousingPeriodDays: c.warehousing_period_days, rewarehousePeriodDays: c.rewarehouse_period_days,
    temporaryStorageDays: c.temporary_storage_days, approvedCapacityTeu: c.approved_capacity_teu,
  };
}

const label = (f: SealFacilityFunction) => SEAL_FACILITY_FUNCTION_INFO[f].label.toLowerCase();

function requireFunction(f: Facility, ...anyOf: SealFacilityFunction[]) {
  if (anyOf.some(fn => f.functions.has(fn))) return;
  throw new FacilityRuleError(`${f.name} (${f.info.short}) is not set up for ${anyOf.map(label).join(' or ')}. Change its functions on the warehouse page if it is licensed for this.`);
}

/** Checks a lot receipt against the facility and returns the expiry to store. */
export function checkLotReceipt(f: Facility, input: {
  customsStatus: string; ownerId: string; hsCode?: string | null; isDangerousGoods?: boolean;
  warehousedOn: Date; expiresOn?: string | null;
}): Date | null {
  requireFunction(f, 'goods_storage', 'vehicle_storage');
  const foreign = input.customsStatus !== 'DOMESTIC';
  if (foreign && !f.customsControlled) {
    throw new FacilityRuleError(`${f.name} is a ${f.info.label.toLowerCase()}, not a customs-controlled facility, so it can only hold duty-paid or local goods.`);
  }
  if (foreign) requireFunction(f, 'bonded_storage', 'temporary_storage');
  if (f.custodyScope === 'own_goods') {
    if (!f.keeperOwnerId) throw new FacilityRuleError(`${f.name} only holds the warehouse keeper’s own goods. Set the keeper on the warehouse page first.`);
    if (input.ownerId !== f.keeperOwnerId) throw new FacilityRuleError(`${f.name} only holds the warehouse keeper’s own goods. Other owners’ goods belong in a public facility.`);
  }
  if (foreign && f.functions.has('bonded_storage')) {
    const prohibited = sealNonWarehousableReason(input.hsCode);
    if (prohibited) throw new FacilityRuleError(prohibited);
  }
  if (input.isDangerousGoods && !f.functions.has('dangerous_goods')) {
    throw new FacilityRuleError(`${f.name} is not licensed for dangerous goods. Turn on dangerous goods for this facility only if it holds that licence.`);
  }
  if (input.expiresOn) return new Date(input.expiresOn);
  if (!foreign) return null;
  // Bonded: six months (EACCMA s.57). Uncleared cargo with no bond: 21 days
  // before it must go to a customs warehouse.
  const days = f.functions.has('bonded_storage') ? f.warehousingPeriodDays : f.temporaryStorageDays;
  return new Date(input.warehousedOn.getTime() + days * 86400000);
}

/** A foreign lot may not be transferred into a facility that cannot hold it. */
export function checkLotTransferIn(f: Facility, lot: { customs_status: string; owner_id: string; is_dangerous_goods: boolean; hs_code: string | null }) {
  requireFunction(f, 'goods_storage', 'vehicle_storage');
  if (lot.customs_status !== 'DOMESTIC' && !f.customsControlled) {
    throw new FacilityRuleError(`${f.name} is not customs-controlled. Goods still under customs control can only move to a bonded or customs facility.`);
  }
  if (f.custodyScope === 'own_goods' && f.keeperOwnerId && lot.owner_id !== f.keeperOwnerId) {
    throw new FacilityRuleError(`${f.name} only holds the warehouse keeper’s own goods.`);
  }
  if (lot.is_dangerous_goods && !f.functions.has('dangerous_goods')) {
    throw new FacilityRuleError(`${f.name} is not licensed for dangerous goods.`);
  }
}

export async function yardTeu(trx: Trx, tenantId: string, compartmentId: string, excludeContainerId?: string): Promise<number> {
  let q = trx.selectFrom('seal_containers as c').innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
    .select(['c.id', 'c.container_size'])
    .where('c.tenant_id', '=', tenantId).where('k.compartment_id', '=', compartmentId)
    .where('c.gate_in_at', 'is not', null).where('c.gate_out_at', 'is', null);
  if (excludeContainerId) q = q.where('c.id', '!=', excludeContainerId);
  const rows = await q.execute();
  return rows.reduce((s, r) => s + containerTeu(r.container_size), 0);
}

/** Gate-in check: the facility handles this kind of box and has room for it. */
export async function checkContainerGateIn(trx: Trx, tenantId: string, f: Facility, container: { id: string; container_size: string }, loadStatus: 'full' | 'empty') {
  if (loadStatus === 'empty') requireFunction(f, 'empty_containers');
  else requireFunction(f, 'laden_containers', 'destuffing');
  if (f.approvedCapacityTeu) {
    const used = await yardTeu(trx, tenantId, f.id, container.id);
    const teu = containerTeu(container.container_size);
    if (used + teu > f.approvedCapacityTeu) {
      throw new FacilityRuleError(`${f.name} is at its approved holding capacity (${used} of ${f.approvedCapacityTeu} TEU in the yard). It cannot take this ${teu}-TEU box.`, 409);
    }
  }
}

export function checkDestuffing(f: Facility) {
  requireFunction(f, 'destuffing');
}

/**
 * Gate-out (migration 928). A full box leaving a customs facility needs the
 * customs release reference; an empty leaving a depot needs the booking or
 * release order it was issued against. An open yard move must be finished
 * first so the box's last position is recorded.
 */
export async function gateOutContainer(trx: Trx, tenantId: string, actorId: string, containerId: string, input: {
  releaseReference?: string | null; vehicleReg?: string | null; driverName?: string | null; sealNumber?: string | null;
}) {
  const c = await trx.selectFrom('seal_containers as c').innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
    .select(['c.id', 'c.container_number', 'c.gate_in_at', 'c.gate_out_at', 'c.load_status', 'c.consignment_id', 'k.compartment_id'])
    .where('c.tenant_id', '=', tenantId).where('c.id', '=', containerId).forUpdate().executeTakeFirst();
  if (!c) throw new FacilityRuleError('Container not found.', 404);
  if (!c.gate_in_at) throw new FacilityRuleError('This container has not gated in.', 409);
  if (c.gate_out_at) throw new FacilityRuleError('This container has already gated out.', 409);
  const f = await loadFacility(trx, tenantId, c.compartment_id);
  const ref = input.releaseReference?.trim() || null;
  if (!ref && c.load_status === 'full' && f.customsControlled) {
    throw new FacilityRuleError('Enter the customs release reference. A full container cannot leave a customs facility without one.');
  }
  if (!ref && c.load_status === 'empty' && f.functions.has('empty_containers')) {
    throw new FacilityRuleError('Enter the booking or release order this empty is issued against.');
  }
  const openMove = await trx.selectFrom('seal_yard_moves').select('id')
    .where('tenant_id', '=', tenantId).where('container_id', '=', c.id).where('status', 'in', ['planned', 'accepted']).executeTakeFirst();
  if (openMove) throw new FacilityRuleError('Finish or abort this container’s open yard move first.', 409);
  const row = await trx.updateTable('seal_containers').set({
    gate_out_at: new Date(), release_reference: ref, gate_out_vehicle_reg: input.vehicleReg?.trim() || null,
    gate_out_driver_name: input.driverName?.trim() || null, gate_out_seal_number: input.sealNumber?.trim() || null, gate_out_by: actorId,
  }).where('tenant_id', '=', tenantId).where('id', '=', c.id).returningAll().executeTakeFirstOrThrow();
  const inYard = await trx.selectFrom('seal_containers').select('id').where('tenant_id', '=', tenantId)
    .where('consignment_id', '=', c.consignment_id).where('gate_out_at', 'is', null).executeTakeFirst();
  return { container: row, consignmentCleared: !inYard };
}

/** One further warehousing period with written permission (EACCMA s.57). */
export async function rewarehouseLot(trx: Trx, tenantId: string, lotId: string, approvalReference: string) {
  const lot = await trx.selectFrom('seal_lots').select(['id', 'compartment_id', 'customs_status', 'expires_on', 'warehoused_on', 'rewarehouse_count', 'qty_on_hand'])
    .where('tenant_id', '=', tenantId).where('id', '=', lotId).forUpdate().executeTakeFirst();
  if (!lot) throw new FacilityRuleError('Lot not found.', 404);
  if (lot.customs_status !== 'FOREIGN_DUTY_SUSPENDED') throw new FacilityRuleError('Only goods still under bond are re-warehoused.');
  if (Number(lot.qty_on_hand) <= 0) throw new FacilityRuleError('This lot has nothing left in the warehouse.');
  const f = await loadFacility(trx, tenantId, lot.compartment_id);
  if (!f.functions.has('bonded_storage')) throw new FacilityRuleError(`${f.name} is not a bonded warehouse. Uncleared cargo must be entered or moved to a customs warehouse, not re-warehoused.`);
  // s.57 proviso: further periods only for spirits in bulk, duty-free shops
  // and new vehicles of approved assemblers and dealers.
  const furtherAllowed = ['duty_free_retail', 'excise', 'motor_vehicle_bond'].includes(f.type);
  if (lot.rewarehouse_count >= 1 && !furtherAllowed) throw new FacilityRuleError('This lot has already been re-warehoused once. A further period is only allowed for duty-free, excise and motor vehicle bonds.');
  if (!f.rewarehousePeriodDays) throw new FacilityRuleError(`${f.name} has no re-warehousing period set.`);
  const base = lot.expires_on ? new Date(lot.expires_on) : new Date((lot.warehoused_on ? new Date(lot.warehoused_on) : new Date()).getTime() + f.warehousingPeriodDays * 86400000);
  const expires = new Date(base.getTime() + f.rewarehousePeriodDays * 86400000);
  return trx.updateTable('seal_lots').set({ expires_on: expires, rewarehouse_count: lot.rewarehouse_count + 1, rewarehouse_reference: approvalReference, updated_at: new Date() })
    .where('tenant_id', '=', tenantId).where('id', '=', lot.id).returningAll().executeTakeFirstOrThrow();
}

const DAY = 86400000;

/** YYYY-MM-DD in an IANA zone (the facility's local calendar day). */
export function localDate(timezone: string, at = new Date()): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); }
  catch { return at.toISOString().slice(0, 10); }
}

/** Everything with a deadline: licences, bonded periods, uncleared cargo and boxes. */
export async function complianceReport(trx: Trx, tenantId: string, compartmentId?: string, now = new Date()) {
  const soon = new Date(now.getTime() + 30 * DAY);
  let comps = trx.selectFrom('seal_compartments').select(['id', 'name', 'code', 'warehouse_type', 'functions', 'temporary_storage_days', 'active', 'timezone'])
    .where('tenant_id', '=', tenantId).where('active', '=', true);
  if (compartmentId) comps = comps.where('id', '=', compartmentId);
  const facilities = await comps.execute();
  const ids = facilities.map(f => f.id);
  const byId = new Map(facilities.map(f => [f.id, f]));
  if (!ids.length) return { generatedAt: now.toISOString(), licences: [], missingLicences: [], lots: [], containers: [] };

  const licences = await trx.selectFrom('seal_facility_licences').selectAll()
    .where('tenant_id', '=', tenantId).where('compartment_id', 'in', ids).execute();
  const licenceRows = licences.filter(l => l.expires_on && new Date(l.expires_on) <= new Date(now.getTime() + 60 * DAY)).map(l => ({
    id: l.id, compartmentId: l.compartment_id, facility: byId.get(l.compartment_id)?.name, authority: l.authority, category: l.category,
    licenceNumber: l.licence_number, expiresOn: l.expires_on,
    state: new Date(l.expires_on!) < now ? 'expired' : 'expiring',
  }));
  const missingLicences = facilities.filter(f => !licences.some(l => l.compartment_id === f.id)).map(f => ({
    compartmentId: f.id, facility: f.name, expected: sealFacilityInfo(f.warehouse_type).licences,
  }));

  const lots = await trx.selectFrom('seal_lots as l').leftJoin('customers as o', 'o.id', 'l.owner_id')
    .select(['l.id', 'l.compartment_id', 'l.description', 'l.hs_code', 'l.entry_reference', 'l.qty_on_hand', 'l.uom', 'l.warehoused_on', 'l.expires_on',
      'l.rewarehouse_count', 'l.customs_status', 'o.name as owner_name'])
    .where('l.tenant_id', '=', tenantId).where('l.compartment_id', 'in', ids)
    .where('l.customs_status', '=', 'FOREIGN_DUTY_SUSPENDED').where('l.qty_on_hand', '>', '0')
    .where('l.expires_on', 'is not', null).where('l.expires_on', '<=', toDateParam(new Date(soon.getTime() + DAY)))
    .orderBy('l.expires_on', 'asc').limit(500).execute();
  // The 30-day window ends on the facility's local today + 30 (inclusive), as in the lot alerts.
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const lotRows = lots.filter(l => String(l.expires_on).slice(0, 10) <= addDays(localDate(byId.get(l.compartment_id)!.timezone, now), 30)).map(l => {
    const fac = byId.get(l.compartment_id)!;
    const bonded = sealFacilityFunctions(fac.warehouse_type, fac.functions).includes('bonded_storage');
    // Same rule as the lot alerts (seal-lot-alerts.service.ts): overdue only once the facility's
    // local date is past the limit date; on the limit day itself the lot is due, not overdue.
    const overdue = String(l.expires_on).slice(0, 10) < localDate(fac.timezone, now);
    return {
      id: l.id, compartmentId: l.compartment_id, facility: fac.name, description: l.description, hsCode: l.hs_code, entryReference: l.entry_reference,
      ownerName: l.owner_name, qty: Number(l.qty_on_hand), uom: l.uom, warehousedOn: l.warehoused_on, expiresOn: l.expires_on,
      rewarehouseCount: l.rewarehouse_count, regime: bonded ? 'bonded' : 'uncleared', state: overdue ? 'overdue' : 'due',
      action: bonded
        ? (l.rewarehouse_count === 0 ? 'Enter for home use or export, or re-warehouse with written permission' : 'Enter for home use or export; otherwise customs auctions it after one month’s notice')
        : 'Lodge the entry, or hand over to the customs warehouse',
    };
  });

  // Full boxes in a customs facility that nobody has destuffed or released.
  const customsIds = facilities.filter(f => sealFacilityInfo(f.warehouse_type).customsControlled).map(f => f.id);
  const containers = customsIds.length ? await trx.selectFrom('seal_containers as c').innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
    .leftJoin('customers as o', 'o.id', 'k.owner_id')
    .select(['c.id', 'c.container_number', 'c.container_size', 'c.gate_in_at', 'k.compartment_id', 'k.id as consignment_id', 'k.transport_doc_number', 'o.name as owner_name'])
    .where('c.tenant_id', '=', tenantId).where('k.compartment_id', 'in', customsIds)
    .where('c.load_status', '=', 'full').where('c.gate_in_at', 'is not', null).where('c.gate_out_at', 'is', null).where('c.devanned_at', 'is', null)
    .orderBy('c.gate_in_at', 'asc').limit(500).execute() : [];
  const containerRows = containers.map(c => {
    const fac = byId.get(c.compartment_id)!;
    const days = Math.floor((now.getTime() - new Date(c.gate_in_at!).getTime()) / DAY);
    return { id: c.id, compartmentId: c.compartment_id, facility: fac.name, containerNumber: c.container_number, size: c.container_size,
      consignmentId: c.consignment_id, blNumber: c.transport_doc_number, ownerName: c.owner_name, gateInAt: c.gate_in_at,
      daysInYard: days, limitDays: fac.temporary_storage_days, state: days >= fac.temporary_storage_days ? 'overdue' : days >= fac.temporary_storage_days - 5 ? 'due' : 'ok' };
  }).filter(c => c.state !== 'ok');

  return { generatedAt: now.toISOString(), licences: licenceRows, missingLicences, lots: lotRows, containers: containerRows };
}

/**
 * Empty container stock report for shipping lines (TZ Dry Port Regs 2016
 * reg 7(b)(vi); KE MSP Regs 2011 First Schedule para 5(f)): per line and
 * size, opening stock, boxes in and out that day, closing stock.
 */
export async function emptyStockReport(trx: Trx, tenantId: string, compartmentId: string, day: string) {
  const f = await loadFacility(trx, tenantId, compartmentId);
  if (!f.functions.has('empty_containers')) throw new FacilityRuleError(`${f.name} does not hold empty containers.`);
  const start = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) throw new FacilityRuleError('Use a date like 2026-11-28.', 400);
  const end = new Date(start.getTime() + DAY);
  const rows = await trx.selectFrom('seal_containers as c').innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
    .leftJoin('customers as o', 'o.id', 'k.owner_id')
    .select(['c.id', 'c.container_number', 'c.container_size', 'c.gate_in_at', 'c.gate_out_at', 'k.owner_id', 'o.name as owner_name'])
    .where('c.tenant_id', '=', tenantId).where('k.compartment_id', '=', compartmentId).where('c.load_status', '=', 'empty')
    .where('c.gate_in_at', 'is not', null).where('c.gate_in_at', '<', end)
    .where(eb => eb.or([eb('c.gate_out_at', 'is', null), eb('c.gate_out_at', '>=', start)]))
    .execute();
  const groups = new Map<string, { ownerId: string; line: string; size: string; opening: number; in: number; out: number; closing: number; inYard: string[] }>();
  for (const r of rows) {
    const key = `${r.owner_id}|${r.container_size}`;
    const g = groups.get(key) ?? { ownerId: r.owner_id, line: r.owner_name ?? 'Unknown line', size: r.container_size, opening: 0, in: 0, out: 0, closing: 0, inYard: [] };
    const gin = new Date(r.gate_in_at!); const gout = r.gate_out_at ? new Date(r.gate_out_at) : null;
    if (gin < start && (!gout || gout >= start)) g.opening++;
    if (gin >= start && gin < end) g.in++;
    if (gout && gout >= start && gout < end) g.out++;
    if (!gout || gout >= end) { g.closing++; g.inYard.push(r.container_number); }
    groups.set(key, g);
  }
  const lines = [...groups.values()].sort((a, b) => a.line.localeCompare(b.line) || a.size.localeCompare(b.size));
  return { facility: f.name, day, lines, totals: lines.reduce((t, l) => ({ opening: t.opening + l.opening, in: t.in + l.in, out: t.out + l.out, closing: t.closing + l.closing }), { opening: 0, in: 0, out: 0, closing: 0 }) };
}

