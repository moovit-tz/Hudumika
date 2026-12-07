import { validateSealReferences } from '../middleware/seal-references.js';
import { registerSealLotEditing } from './seal-lot-edit.routes.js';
import { registerSealCounts } from './seal-counts.routes.js';
import { requireEntitlement, tenantHasEntitlement } from '../middleware/entitlement.js';
import { rateBandsSchema } from '../lib/tiered-rate.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SEAL_FACILITY_TYPES, SEAL_FACILITY_FUNCTIONS, sealFacilityInfo, sealFacilityFunctionProblem } from '@hudumika/types';
import { withTenant } from '../db/client.js';
import { sql } from 'kysely';
import { recordGateEvent } from '../services/seal-gate-visit.service.js';
import { DockError } from '../services/dock-schedule.service.js';
import { LOT_ALERTS, LOT_ALERT_LABELS, lotAlertCounts, lotAlertPredicate, clampWindow, type LotAlert } from '../services/seal-lot-alerts.service.js';
import { SealService, InvalidSealMovement, IllegalCustomsTransition, BondHeadroomExceeded, DgSegregationViolation, LotNotFound } from '../services/seal.service.js';
import { toDateParam } from '../utils/dates.js';
import { FacilityRuleError, loadFacility, checkContainerGateIn, checkDestuffing } from '../services/seal-facility.service.js';
import {
  CUSTOMS_STATUS_ENTRY_POINTS, CUSTOMS_STATUSES, legalNextCustomsStatuses, validateContainerNumber, type CustomsStatus,
} from '@hudumika/types';

// Real values — DB CHECK constraints (106_seal_bonded_warehouse.sql,
// 107_seal_gate_and_bond.sql, 120/121_seal_sorting/fulfillment_centre.sql).
const WAREHOUSE_TYPES = SEAL_FACILITY_TYPES;
// Facility profile fields (migration 928); validated against the type in resolveFacilityProfile.
const facilityProfileFields = {
  functions: z.array(z.enum(SEAL_FACILITY_FUNCTIONS)).max(20).optional(),
  custodyScope: z.enum(['common_user', 'own_goods']).optional(),
  keeperOwnerId: z.string().uuid().nullable().optional(),
  warehousingPeriodDays: z.number().int().min(1).max(3650).optional(),
  rewarehousePeriodDays: z.number().int().min(0).max(3650).optional(),
  temporaryStorageDays: z.number().int().min(1).max(365).optional(),
  approvedCapacityTeu: z.number().int().positive().nullable().optional(),
};
const ZONE_TYPES = ['receiving', 'bulk', 'pick', 'vas', 'quarantine', 'outbound', 'yard', 'sort_lane'] as const;
const LOCATION_TYPES = ['rack', 'floor', 'yard_slot', 'tank', 'dock', 'staging'] as const;
const MOVEMENT_TYPES = ['receipt', 'putaway', 'pick', 'transfer', 'adjust', 'release', 'destroy', 'status_change', 'return'] as const;
const DISCREPANCY_TYPES = ['shortage', 'overage', 'damage', 'misdescription', 'weight_variance'] as const;
const DISCREPANCY_SEVERITIES = ['minor', 'fiscal_relevant'] as const;
const DISCREPANCY_STATUSES = ['raised', 'investigating', 'resolved'] as const;
const APPOINTMENT_TYPES = ['INBOUND', 'OUTBOUND'] as const;

const compartmentCreateSchema = z.object({
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  warehouseType: z.enum(WAREHOUSE_TYPES).optional(),
  licenceNumber: z.string().max(100).optional(),
  licenceExpiry: z.string().optional(),
  customsOfficeCode: z.string().max(50).optional(),
  jurisdiction: z.string().max(10).optional(),
  defaultStorageDays: z.number().optional(),
  active: z.boolean().optional(),
  ...facilityProfileFields,
});
const compartmentPatchSchema = z.object({
  ...facilityProfileFields,
  code: z.string().trim().min(1).max(50).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  warehouseType: z.enum(WAREHOUSE_TYPES).optional(),
  licenceNumber: z.string().max(100).nullable().optional(),
  licenceExpiry: z.string().nullable().optional(),
  customsOfficeCode: z.string().max(50).nullable().optional(),
  jurisdiction: z.string().max(10).optional(),
  defaultStorageDays: z.number().optional(),
  guaranteeId: z.string().nullable().optional(),
  storageFeePerDay: z.number().optional(),
  storageFeeCurrency: z.string().max(10).optional(),
  handlingFeeFlat: z.number().optional(),
  storageFeePerCbmPerDay: z.number().optional(),
  billingMethod: z.string().max(50).optional(),
  freeDays: z.number().int().min(0).max(365).optional(),
  storageRateBands: rateBandsSchema.nullable().optional(),
  liftFee: z.number().min(0).optional(),
  geofenceId: z.string().nullable().optional(),
  active: z.boolean().optional(),
  logoUrl: z.string().nullable().optional(),
});
const zoneCreateSchema = z.object({
  compartmentId: z.string().min(1),
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  zoneType: z.enum(ZONE_TYPES).optional(),
});
const locationCreateSchema = z.object({
  compartmentId: z.string().min(1),
  zoneId: z.string().min(1),
  code: z.string().trim().min(1).max(50),
  locationType: z.enum(LOCATION_TYPES).optional(),
  capacityUnits: z.number().optional(),
  floorLevel: z.number().optional(),
  maxStackTiers: z.number().optional(),
  gridRow: z.number().nullable().optional(),
  gridCol: z.number().nullable().optional(),
  lengthM: z.number().nullable().optional(),
  widthM: z.number().nullable().optional(),
  heightM: z.number().nullable().optional(),
});
const locationPatchSchema = z.object({
  floorLevel: z.number().optional(),
  maxStackTiers: z.number().optional(),
  gridRow: z.number().nullable().optional(),
  gridCol: z.number().nullable().optional(),
  capacityUnits: z.number().optional(),
  lengthM: z.number().nullable().optional(),
  widthM: z.number().nullable().optional(),
  heightM: z.number().nullable().optional(),
});
const lotCreateSchema = z.object({
  compartmentId: z.string().min(1),
  ownerId: z.string().min(1),
  productId: z.string().max(64).optional(),
  description: z.string().trim().min(1).max(2000),
  customsStatus: z.enum(CUSTOMS_STATUSES as unknown as readonly [CustomsStatus, ...CustomsStatus[]]),
  qty: z.number().finite().positive(),
  uom: z.string().min(1).max(20),
  hsCode: z.string().max(20).optional(),
  countryOfOrigin: z.string().max(2).optional(),
  entryReference: z.string().max(200).optional(),
  locationId: z.string().optional(),
  customsValue: z.number().optional(),
  currency: z.string().max(10).optional(),
  warehousedOn: z.string().optional(),
  expiresOn: z.string().optional(),
  batch: z.string().max(100).optional(),
  dutyAtRisk: z.number().optional(),
  taxAtRisk: z.number().optional(),
  bondOverrideReason: z.string().max(1000).optional(),
  isDangerousGoods: z.boolean().optional(),
  unNumber: z.string().max(20).optional(),
  imdgClass: z.string().max(20).optional(),
  requiresReefer: z.boolean().optional(),
  reeferSetpointC: z.number().optional(),
  stackTier: z.number().optional(),
  volumeCbm: z.number().nullable().optional(),
  grossWeightKg: z.number().nullable().optional(),
  destinationLabel: z.string().max(200).nullable().optional(),
});
const movementCreateSchema = z.object({
  movementType: z.enum(MOVEMENT_TYPES).optional(),
  toLocationId: z.string().optional(),
  stackTier: z.number().optional(),
  qtyDelta: z.number().finite().optional(),
  toCustomsStatus: z.enum(CUSTOMS_STATUSES as unknown as readonly [CustomsStatus, ...CustomsStatus[]]).optional(),
  entryReference: z.string().max(200).nullable().optional(),
  reasonCode: z.string().max(100).optional(),
  reference: z.string().max(200).nullable().optional(),
});
const guaranteeCreateSchema = z.object({
  reference: z.string().trim().min(1).max(200),
  faceValue: z.number().positive(),
  currency: z.string().min(1).max(10),
  effectiveFrom: z.string().min(1),
  expiresOn: z.string().min(1),
  instrumentType: z.string().max(50).optional(),
  issuer: z.string().max(200).nullable().optional(),
});
const consignmentCreateSchema = z.object({
  compartmentId: z.string().min(1),
  ownerId: z.string().min(1),
  transportDocType: z.string().max(20).nullable().optional(),
  transportDocNumber: z.string().max(100).nullable().optional(),
  expectedArrival: z.string().nullable().optional(),
  goodsDescription: z.string().max(2000).nullable().optional(),
});
const containerCreateSchema = z.object({
  containerNumber: z.string().trim().min(1).max(20),
  containerSize: z.string().max(20).optional(),
  loadStatus: z.enum(['full', 'empty']).optional(),
});
const gateInSchema = z.object({
  grossWeightKg: z.number().nullable().nullable().optional(),
  tareWeightKg: z.number().nullable().nullable().optional(),
  vgmWeightKg: z.number().nullable().nullable().optional(),
  sealNumber: z.string().max(50).nullable().optional(),
  loadStatus: z.enum(['full', 'empty']).optional(),
});
// Per-line shape only — SealService.receiveLot does the real per-line
// validation (bond headroom, DG segregation, legal customs-status entry).
const devanTallyLineSchema = z.object({
  discrepancy: z.any().nullable().optional(),
  discrepancyType: z.enum(DISCREPANCY_TYPES).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  hsCode: z.string().max(20).nullable().optional(),
  countryOfOrigin: z.string().max(2).nullable().optional(),
  customsStatus: z.enum(CUSTOMS_STATUSES as unknown as readonly [CustomsStatus, ...CustomsStatus[]]).nullable().optional(),
  entryReference: z.string().max(200).nullable().optional(),
  locationId: z.string().nullable().optional(),
  qty: z.number().nullable().optional(),
  uom: z.string().max(20).nullable().optional(),
  customsValue: z.number().nullable().optional(),
  currency: z.string().max(10).nullable().optional(),
  dutyAtRisk: z.number().nullable().optional(),
  taxAtRisk: z.number().nullable().optional(),
  bondOverrideReason: z.string().max(1000).nullable().optional(),
}).passthrough();
const devanTallySchema = z.object({ lines: z.array(devanTallyLineSchema).min(1) });
const discrepancyPatchSchema = z.object({
  status: z.enum(DISCREPANCY_STATUSES),
  resolutionNote: z.string().max(2000).optional(),
});
const appointmentCreateSchema = z.object({
  compartmentId: z.string().uuid(), appointmentType: z.enum(APPOINTMENT_TYPES),
  scheduledAt: z.string().datetime({offset:true}), consignmentId: z.string().uuid().nullable().optional(),
  reference: z.string().max(200).nullable().optional(), vehiclePlate: z.string().trim().max(40).nullable().optional(),
  driverName: z.string().trim().max(200).nullable().optional(), notes: z.string().max(5000).nullable().optional(),
}).strict();
const appointmentPatchSchema = appointmentCreateSchema.omit({compartmentId:true}).partial().extend({
  status: z.enum(['SCHEDULED','CHECKED_IN','AT_DOCK','COMPLETED','CANCELLED','NO_SHOW']).optional(),
}).strict();

function sendSealError(reply: any, err: any) {
  if (err instanceof FacilityRuleError) return reply.status(err.httpStatus).send({ error: err.message });
  return reply.status(500).send({ error: err?.message ?? 'Unexpected error' });
}

export function bondHeadroomResponse(err: BondHeadroomExceeded) {
  return {
    type: 'https://hudumika.tz/errors/bond-headroom-exceeded',
    title: 'Bond headroom exceeded',
    status: 422,
    detail: err.message,
    guarantee_reference: err.guaranteeReference,
    face_value: err.faceValue,
    currently_at_risk: err.currentlyAtRisk,
    requested_at_risk: err.requestedAtRisk,
    shortfall: err.shortfall,
    currency: err.currency,
    remedies: ['increase_guarantee', 'clear_stock_for_home_use', 'request_override'],
  };
}

export function stableJson(value: any): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter(k => k !== 'computedAt').sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function daysRemaining(expiresOn: Date | string | null): number | null {
  if (!expiresOn) return null;
  const ms = new Date(expiresOn).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
}

function mapLot(row: any) {
  return {
    id: row.id,
    compartmentId: row.compartment_id,
    ownerId: row.owner_id,
    ownerName: row.owner_name ?? undefined,
    shipmentCaseId: row.shipment_case_id,
    productId: row.product_id ?? null,
    updatedAt: row.updated_at,
    description: row.description,
    hsCode: row.hs_code,
    countryOfOrigin: row.country_of_origin,
    marksAndNumbers: row.marks_and_numbers,
    customsStatus: row.customs_status as CustomsStatus,
    entryReference: row.entry_reference,
    procedureCode: row.procedure_code,
    currentLocationId: row.current_location_id,
    currentLocationCode: row.current_location_code ?? undefined,
    qtyOnHand: Number(row.qty_on_hand),
    qtyAllocated: Number(row.qty_allocated),
    uom: row.uom,
    customsValue: row.customs_value != null ? Number(row.customs_value) : null,
    currency: row.currency,
    dutyAtRisk: Number(row.duty_at_risk),
    taxAtRisk: Number(row.tax_at_risk),
    batch: row.batch,
    serial: row.serial,
    expiryDate: row.expiry_date,
    warehousedOn: row.warehoused_on,
    expiresOn: row.expires_on,
    daysRemaining: daysRemaining(row.expires_on),
    rewarehouseCount: row.rewarehouse_count ?? 0,
    rewarehouseReference: row.rewarehouse_reference ?? null,
    isDangerousGoods: !!row.is_dangerous_goods,
    unNumber: row.un_number,
    imdgClass: row.imdg_class,
    requiresReefer: !!row.requires_reefer,
    reeferSetpointC: row.reefer_setpoint_c != null ? Number(row.reefer_setpoint_c) : null,
    stackTier: row.stack_tier ?? 1,
    volumeCbm: row.volume_cbm != null ? Number(row.volume_cbm) : null,
    grossWeightKg: row.gross_weight_kg != null ? Number(row.gross_weight_kg) : null,
    destinationLabel: row.destination_label ?? null,
    createdAt: row.created_at,
    legalNextStatuses: legalNextCustomsStatuses(row.customs_status as CustomsStatus),
  };
}

function mapMovement(row: any) {
  return {
    id: row.id,
    occurredAt: row.occurred_at,
    actorType: row.actor_type,
    movementType: row.movement_type,
    lotId: row.lot_id,
    fromLocationId: row.from_location_id,
    toLocationId: row.to_location_id,
    qtyDelta: Number(row.qty_delta),
    fromCustomsStatus: row.from_customs_status,
    toCustomsStatus: row.to_customs_status,
    entryReference: row.entry_reference,
    reasonCode: row.reason_code,
    reference: row.reference,
    hash: row.hash,
  };
}

/**
 * Works out the facility profile to store. Changing the type without sending
 * functions resets them to the new type's defaults, so a warehouse turned
 * into an ECD does not keep bonded storage. Returns an error message or the
 * columns to write.
 */
async function resolveFacilityProfile(trx: any, tenantId: string, b: Record<string, any>, existing?: { warehouse_type: string; functions: string[]; custody_scope: string; keeper_owner_id: string | null }) {
  const type = b.warehouseType ?? existing?.warehouse_type ?? 'public_bonded';
  const typeChanged = !!existing && b.warehouseType !== undefined && b.warehouseType !== existing.warehouse_type;
  const info = sealFacilityInfo(type);
  const functions: string[] = b.functions ?? (existing && !typeChanged && existing.functions.length ? existing.functions : info.defaults);
  const problem = sealFacilityFunctionProblem(type, functions);
  if (problem) return { error: problem };
  const custody = b.custodyScope ?? (existing && !typeChanged ? existing.custody_scope : info.custody);
  const keeper = b.keeperOwnerId === undefined ? existing?.keeper_owner_id ?? null : b.keeperOwnerId;
  if (keeper && !await trx.selectFrom('customers').select('id').where('tenant_id', '=', tenantId).where('id', '=', keeper).executeTakeFirst()) {
    return { error: 'Warehouse keeper not found in your customers.' };
  }
  return { values: {
    functions: [...new Set(functions)], custody_scope: custody, keeper_owner_id: keeper,
    warehousing_period_days: b.warehousingPeriodDays, rewarehouse_period_days: b.rewarehousePeriodDays,
    temporary_storage_days: b.temporaryStorageDays, approved_capacity_teu: b.approvedCapacityTeu,
  } };
}

export async function sealRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  // Production-readiness audit HUD-0024/0031: bonded-warehouse operations
  // (compartments, lots, consignments, containers) had no role check beyond
  // the entitlement gate — reachable by a CUSTOMER-role portal account.
  // Proven live via the same probe as HUD-0028/0029/0031's other entries.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  // ── Dashboard ──────────────────────────────────────────────────────────
  fastify.get('/dashboard', async (request: any, reply) => {
    try {
      const { compartment_id } = request.query as { compartment_id?: string };
      return await withTenant(request.user.tenant_id, async (trx) => {
        // Total compartment count is always tenant-wide context, regardless
        // of which single compartment the switcher has scoped everything
        // else to — "how many warehouses do I have" doesn't change meaning.
        const compartmentCount = (await trx.selectFrom('seal_compartments').select(({ fn }) => fn.count<number>('id').as('n')).where('tenant_id', '=', request.user.tenant_id).where('active', '=', true).executeTakeFirst())?.n ?? 0;

        let byStatusQuery = trx.selectFrom('seal_lots').select(({ fn }) => ['customs_status', fn.count<number>('id').as('count')]).where('tenant_id', '=', request.user.tenant_id).groupBy('customs_status');
        let expiringSoonQuery = trx.selectFrom('seal_lots').select(({ fn }) => fn.count<number>('id').as('n'))
          .where('tenant_id', '=', request.user.tenant_id)
          .where('expires_on', 'is not', null)
          .where('expires_on', '<=', toDateParam(new Date(Date.now() + 30 * 86400000)))
          .where('customs_status', '=', 'FOREIGN_DUTY_SUSPENDED');
        let lotCountQuery = trx.selectFrom('seal_lots').select(({ fn }) => fn.count<number>('id').as('n')).where('tenant_id', '=', request.user.tenant_id);
        if (compartment_id) {
          byStatusQuery = byStatusQuery.where('compartment_id', '=', compartment_id);
          expiringSoonQuery = expiringSoonQuery.where('compartment_id', '=', compartment_id);
          lotCountQuery = lotCountQuery.where('compartment_id', '=', compartment_id);
        }

        const [byStatus, expiringSoon, lotCount] = await Promise.all([
          byStatusQuery.execute(), expiringSoonQuery.executeTakeFirst(), lotCountQuery.executeTakeFirst(),
        ]);
        return {
          compartmentCount: Number(compartmentCount),
          lotCount: Number(lotCount?.n ?? 0),
          expiringSoonCount: Number(expiringSoon?.n ?? 0),
          byStatus: byStatus.map(r => ({ status: r.customs_status, count: Number(r.count) })),
        };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Metrics (Increment 8) ───────────────────────────────────────────────
  // Every number here is reconstructed from real stored rows — lot rows,
  // location capacity, and the seal_movements ledger — the same discipline
  // the duty engine and stock-account report already follow. No fabricated
  // "AI insight" text: if a narrative is ever added on top of this, it must
  // summarize these numbers only (the fake advice card once shipped in the
  // zone heat-grid was removed for exactly this reason, see Seal.css history).
  fastify.get('/metrics', async (request: any, reply) => {
    try {
      const { compartment_id } = request.query as { compartment_id?: string };
      const cutoff = new Date(Date.now() - 30 * 86400000);

      const [compartments, lots, locations, recentMovements, lastMovementByLot] = await withTenant(request.user.tenant_id, trx => Promise.all([
        (() => {
          let q = trx.selectFrom('seal_compartments').select(['id', 'code', 'name']).where('tenant_id', '=', request.user.tenant_id).where('active', '=', true).orderBy('code');
          if (compartment_id) q = q.where('id', '=', compartment_id);
          return q.execute();
        })(),
        (() => {
          let q = trx.selectFrom('seal_lots').select(['id', 'compartment_id', 'warehoused_on', 'qty_on_hand', 'customs_status', 'expires_on', 'current_location_id']).where('tenant_id', '=', request.user.tenant_id);
          if (compartment_id) q = q.where('compartment_id', '=', compartment_id);
          return q.execute();
        })(),
        (() => {
          let q = trx.selectFrom('seal_locations').select(['id', 'compartment_id', 'capacity_units', 'max_stack_tiers']).where('tenant_id', '=', request.user.tenant_id);
          if (compartment_id) q = q.where('compartment_id', '=', compartment_id);
          return q.execute();
        })(),
        (() => {
          let q = trx.selectFrom('seal_movements')
            .innerJoin('seal_lots', 'seal_lots.id', 'seal_movements.lot_id')
            .select(['seal_movements.occurred_at', 'seal_movements.movement_type'])
            .where('seal_movements.tenant_id', '=', request.user.tenant_id)
            .where('seal_movements.occurred_at', '>=', cutoff)
            .where('seal_movements.movement_type', 'in', ['receipt', 'release']);
          if (compartment_id) q = q.where('seal_lots.compartment_id', '=', compartment_id);
          return q.execute();
        })(),
        trx.selectFrom('seal_movements').select(({ fn }) => ['lot_id', fn.max('occurred_at').as('last_at')]).where('tenant_id', '=', request.user.tenant_id).groupBy('lot_id').execute(),
      ]));
      if (compartment_id && compartments.length === 0) return reply.status(404).send({ error: 'Compartment not found' });

      const lastMovementAt = new Map(lastMovementByLot.map(m => [m.lot_id, m.last_at]));
      const now = Date.now();

      function isFlagged(l: typeof lots[number]): boolean {
        return l.customs_status === 'SEIZED' || l.customs_status === 'ABANDONED' ||
          (l.expires_on != null && new Date(l.expires_on).getTime() - now <= 30 * 86400000);
      }
      // A lot's storage duration: still on hand → time since it arrived;
      // fully exited (qty_on_hand = 0) → time between arrival and its last
      // ledger touch (the movement that took it to zero, or a later
      // compensating one) — never a guess, always a real timestamp pair.
      function durationDays(l: typeof lots[number]): number | null {
        if (!l.warehoused_on) return null;
        const start = new Date(l.warehoused_on).getTime();
        const end = Number(l.qty_on_hand) > 0 ? now : (lastMovementAt.get(l.id)?.getTime() ?? now);
        return Math.max(0, (end - start) / 86400000);
      }

      const lotsByLocation = new Map<string, number>();
      for (const l of lots) {
        if (!l.current_location_id) continue;
        lotsByLocation.set(l.current_location_id, (lotsByLocation.get(l.current_location_id) ?? 0) + 1);
      }

      interface Group { compartmentId: string; code: string; name: string; lotCount: number; flaggedLotCount: number; durations: number[]; totalSlots: number; occupiedSlots: number; }
      const groups = new Map<string, Group>();
      for (const c of compartments) groups.set(c.id, { compartmentId: c.id, code: c.code, name: c.name, lotCount: 0, flaggedLotCount: 0, durations: [], totalSlots: 0, occupiedSlots: 0 });
      for (const l of lots) {
        const g = groups.get(l.compartment_id);
        if (!g) continue;
        g.lotCount++;
        if (isFlagged(l)) g.flaggedLotCount++;
        const d = durationDays(l);
        if (d != null) g.durations.push(d);
      }
      for (const loc of locations) {
        const g = groups.get(loc.compartment_id);
        if (!g) continue;
        g.totalSlots += loc.capacity_units * loc.max_stack_tiers;
        g.occupiedSlots += lotsByLocation.get(loc.id) ?? 0;
      }

      const byCompartment = [...groups.values()].map(g => ({
        compartmentId: g.compartmentId, code: g.code, name: g.name,
        lotCount: g.lotCount, flaggedLotCount: g.flaggedLotCount,
        occupancyPct: g.totalSlots > 0 ? Math.min(100, Math.round((g.occupiedSlots / g.totalSlots) * 100)) : 0,
        avgStorageDurationDays: g.durations.length > 0 ? Math.round((g.durations.reduce((s, d) => s + d, 0) / g.durations.length) * 10) / 10 : null,
      }));

      const totalSlots = byCompartment.reduce((s, c) => s + (groups.get(c.compartmentId)?.totalSlots ?? 0), 0);
      const occupiedSlots = byCompartment.reduce((s, c) => s + (groups.get(c.compartmentId)?.occupiedSlots ?? 0), 0);
      const allDurations = lots.map(durationDays).filter((d): d is number => d != null);

      // Daily received/released counts for the last 30 days, reconstructed
      // straight from the movement ledger — zero-filled so gaps read as
      // "nothing happened," not as missing data.
      const dayBuckets = new Map<string, { received: number; released: number }>();
      for (let i = 29; i >= 0; i--) {
        const d = new Date(now - i * 86400000).toISOString().slice(0, 10);
        dayBuckets.set(d, { received: 0, released: 0 });
      }
      for (const m of recentMovements) {
        const day = new Date(m.occurred_at).toISOString().slice(0, 10);
        const bucket = dayBuckets.get(day);
        if (!bucket) continue;
        if (m.movement_type === 'receipt') bucket.received++;
        else if (m.movement_type === 'release') bucket.released++;
      }

      return {
        scope: compartment_id ? 'compartment' : 'all',
        lotCount: lots.length,
        flaggedLotCount: lots.filter(isFlagged).length,
        occupancyPct: totalSlots > 0 ? Math.min(100, Math.round((occupiedSlots / totalSlots) * 100)) : 0,
        avgStorageDurationDays: allDurations.length > 0 ? Math.round((allDurations.reduce((s, d) => s + d, 0) / allDurations.length) * 10) / 10 : null,
        dailyActivity: [...dayBuckets.entries()].map(([date, v]) => ({ date, received: v.received, released: v.released })),
        byCompartment,
      };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // Read-only proxy onto Tracking's shared, subject-agnostic `geofences`
  // table (039_geofences.sql) so a SEAL-only user (no Tracking entitlement)
  // can still pick which real geofence a compartment corresponds to. No
  // geofencing math lives here — just tenant-scoped visibility.
  fastify.get('/geofences', async (request: any, reply) => {
    try {
      const rows = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('geofences').select(['id', 'name', 'zone_type', 'center_lat', 'center_lon', 'radius_km'])
          .where('tenant_id', '=', request.user.tenant_id)
          .where('active', '=', true).orderBy('name').execute()
      );
      return rows.map(r => ({ ...r, center_lat: Number(r.center_lat), center_lon: Number(r.center_lon), radius_km: Number(r.radius_km) }));
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Compartments ───────────────────────────────────────────────────────
  fastify.get('/compartments', async (request: any, reply) => {
    try {
      return await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('active', '=', true).orderBy('code').execute()
      );
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Zone / bin occupancy heat grid (spec §10.4 S3) ──────────────────────
  // Occupancy = lots currently at a location / that location's nominal
  // capacity_units — a count-of-lots metric, not the spec's full dimensional
  // (length/width/height/weight) volume model, which is out of scope here.
  fastify.get('/compartments/:id/heat-grid', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      const [compartment, zones, locations, lots] = await withTenant(request.user.tenant_id, trx => Promise.all([
        trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst(),
        trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).orderBy('code').execute(),
        trx.selectFrom('seal_locations').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).orderBy('code').execute(),
        trx.selectFrom('seal_lots')
          .select(['id', 'current_location_id', 'customs_status', 'expires_on', 'description'])
          .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
          .execute(),
      ]));
      if (!compartment) return reply.status(404).send({ error: 'Compartment not found' });

      const lotsByLocation = new Map<string, typeof lots>();
      for (const lot of lots) {
        if (!lot.current_location_id) continue;
        const arr = lotsByLocation.get(lot.current_location_id) ?? [];
        arr.push(lot);
        lotsByLocation.set(lot.current_location_id, arr);
      }

      const now = Date.now();
      const zonesOut = zones.map(zone => ({
        id: zone.id, code: zone.code, name: zone.name, zoneType: zone.zone_type,
        locations: locations.filter(l => l.zone_id === zone.id).map(loc => {
          const here = lotsByLocation.get(loc.id) ?? [];
          const occupancyPct = loc.capacity_units > 0 ? Math.min(100, Math.round((here.length / loc.capacity_units) * 100)) : 0;
          const flagged = here.some(l =>
            l.customs_status === 'SEIZED' || l.customs_status === 'ABANDONED' ||
            (l.expires_on && new Date(l.expires_on).getTime() - now <= 30 * 86400000)
          );
          return {
            id: loc.id, code: loc.code, locationType: loc.location_type,
            lotCount: here.length, capacityUnits: loc.capacity_units, occupancyPct, flagged,
            lots: here.map(l => ({ id: l.id, description: l.description })),
          };
        }),
      }));

      const totalCapacity = locations.reduce((s, l) => s + l.capacity_units, 0);
      const totalLots = lots.filter(l => l.current_location_id).length;

      return {
        compartment: { id: compartment.id, code: compartment.code, name: compartment.name },
        overallOccupancyPct: totalCapacity > 0 ? Math.min(100, Math.round((totalLots / totalCapacity) * 100)) : 0,
        lotCount: lots.length,
        zones: zonesOut,
      };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Sorting Centre dashboard ─────────────────────────────────────────
  // A sorting-centre compartment holds the same seal_lots rows as any
  // other warehouse type — no parallel "parcel" table — just with
  // different operational expectations: hours of dwell time, not days,
  // and grouped by destination_label rather than customs status. Outbound
  // dispatch of a sorted group reuses Increment 11b's fulfillment orders
  // unchanged.
  const SORTING_DWELL_OVERDUE_HOURS = 24;
  fastify.get('/compartments/:id/sorting-dashboard', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      const { compartment, lots, receipts } = await withTenant(request.user.tenant_id, async trx => {
        const [compartment, lots] = await Promise.all([
          trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst(),
          trx.selectFrom('seal_lots')
            .select(['id', 'description', 'qty_on_hand', 'uom', 'warehoused_on', 'destination_label', 'current_location_id'])
            .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
            .where('qty_on_hand', '>', '0')
            .execute(),
        ]);
        const lotIds = lots.map(l => l.id);
        const receipts = lotIds.length > 0
          ? await trx.selectFrom('seal_movements').select(['lot_id', 'occurred_at'])
              .where('tenant_id', '=', request.user.tenant_id)
              .where('lot_id', 'in', lotIds).where('movement_type', '=', 'receipt').execute()
          : [];
        return { compartment, lots, receipts };
      });
      if (!compartment) return reply.status(404).send({ error: 'Compartment not found' });

      // warehoused_on is a DATE column (day-granularity, built for the
      // bonded-warehouse storage-billing clock) — too coarse for a sorting
      // centre's hour-level dwell time. The lot's founding 'receipt'
      // movement carries a real TIMESTAMPTZ, so that's the true arrival
      // moment used here instead.
      const receiptAt = new Map(receipts.map(r => [r.lot_id, r.occurred_at]));

      const now = Date.now();
      const dwellHours = (l: typeof lots[number]) => {
        const arrivedAt = receiptAt.get(l.id) ?? (l.warehoused_on ? new Date(l.warehoused_on) : null);
        return arrivedAt ? (now - arrivedAt.getTime()) / 3600000 : 0;
      };

      const byDestination = new Map<string, { destinationLabel: string | null; lotCount: number; oldestDwellHours: number }>();
      for (const lot of lots) {
        const key = lot.destination_label ?? '__unassigned__';
        const entry = byDestination.get(key) ?? { destinationLabel: lot.destination_label, lotCount: 0, oldestDwellHours: 0 };
        entry.lotCount++;
        entry.oldestDwellHours = Math.max(entry.oldestDwellHours, dwellHours(lot));
        byDestination.set(key, entry);
      }

      const dwells = lots.map(dwellHours);
      const overdueLots = lots.filter(l => dwellHours(l) > SORTING_DWELL_OVERDUE_HOURS);

      return {
        compartment: { id: compartment.id, code: compartment.code, name: compartment.name },
        lotCount: lots.length,
        unsortedCount: lots.filter(l => !l.destination_label).length,
        avgDwellHours: dwells.length > 0 ? Math.round((dwells.reduce((s, d) => s + d, 0) / dwells.length) * 10) / 10 : null,
        overdueCount: overdueLots.length,
        overdueThresholdHours: SORTING_DWELL_OVERDUE_HOURS,
        byDestination: [...byDestination.values()].sort((a, b) => b.oldestDwellHours - a.oldestDwellHours)
          .map(d => ({ ...d, oldestDwellHours: Math.round(d.oldestDwellHours * 10) / 10 })),
        overdueLots: overdueLots.map(l => ({
          id: l.id, description: l.description, qtyOnHand: Number(l.qty_on_hand), uom: l.uom,
          destinationLabel: l.destination_label, dwellHours: Math.round(dwellHours(l) * 10) / 10,
        })),
      };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.get('/compartments/summary', async (request: any, reply) => {
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        return trx
          .selectFrom('seal_lots')
          .select(['compartment_id', trx.fn.count<string>('id').as('lot_count')])
          .where('tenant_id', '=', request.user.tenant_id)
          .groupBy('compartment_id')
          .execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.get('/compartments/:id', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      return await withTenant(request.user.tenant_id, async trx => {
        const compartment = await trx.selectFrom('seal_compartments')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId)
          .executeTakeFirst();
        if (!compartment) return reply.status(404).send({ error: 'Compartment not found' });

        const zones = await trx.selectFrom('seal_zones')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
          .orderBy('code')
          .execute();

        const locations = await trx.selectFrom('seal_locations')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
          .orderBy('code')
          .execute();

        const lots = await trx.selectFrom('seal_lots')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
          .execute();

        return {
          compartment,
          zones,
          locations,
          lots,
          stats: {
            zoneCount: zones.length,
            locationCount: locations.length,
            lotCount: lots.length,
            totalCapacityUnits: locations.reduce((sum, l) => sum + (l.capacity_units ?? 0) * (l.max_stack_tiers ?? 1), 0),
          }
        };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/compartments', async (request: any, reply) => {
    const b = compartmentCreateSchema.parse(request.body);
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const profile = await resolveFacilityProfile(trx, request.user.tenant_id, b);
        if (profile.error) return reply.status(422).send({ error: profile.error });
        return trx.insertInto('seal_compartments').values({
          ...profile.values,
          tenant_id: request.user.tenant_id,
          code: b.code, name: b.name,
          warehouse_type: b.warehouseType ?? 'public_bonded',
          licence_number: b.licenceNumber ?? null,
          licence_expiry: b.licenceExpiry ? new Date(b.licenceExpiry) : null,
          customs_office_code: b.customsOfficeCode ?? null,
          jurisdiction: b.jurisdiction ?? 'TZ',
          default_storage_days: b.defaultStorageDays ?? 180,
          active: b.active ?? true,
        }).returningAll().executeTakeFirstOrThrow();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // HUD-0099: all three PATCH routes below crashed on a
  // wrong/stale id instead of 404ing — multi-line-chain misses this
  // arc's own sweep of this file had, ironically, listed but not actually
  // checked beyond the one line already covered by the single-line pass.
  fastify.patch('/compartments/:id', async (request: any, reply) => {
    const b = compartmentPatchSchema.parse(request.body) as Record<string, any>;
    try {
      let profileError: string | undefined;
      const updated = await withTenant(request.user.tenant_id, async trx => {
        const existing = await trx.selectFrom('seal_compartments').select(['warehouse_type', 'functions', 'custody_scope', 'keeper_owner_id'])
          .where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).executeTakeFirst();
        if (!existing) return undefined;
        const profile = await resolveFacilityProfile(trx, request.user.tenant_id, b, existing);
        if (profile.error) { profileError = profile.error; return undefined; }
        return trx.updateTable('seal_compartments').set({
          ...profile.values,
          code: b.code === undefined ? undefined : b.code,
          name: b.name === undefined ? undefined : b.name,
          warehouse_type: b.warehouseType === undefined ? undefined : b.warehouseType,
          licence_number: b.licenceNumber === undefined ? undefined : b.licenceNumber,
          licence_expiry: b.licenceExpiry === undefined ? (b.licenceExpiry === null ? null : undefined) : (b.licenceExpiry ? new Date(b.licenceExpiry) : null),
          customs_office_code: b.customsOfficeCode === undefined ? undefined : b.customsOfficeCode,
          jurisdiction: b.jurisdiction === undefined ? undefined : b.jurisdiction,
          default_storage_days: b.defaultStorageDays === undefined ? undefined : Number(b.defaultStorageDays),
          guarantee_id: b.guaranteeId === undefined ? undefined : b.guaranteeId,
          storage_fee_per_day: b.storageFeePerDay === undefined ? undefined : String(b.storageFeePerDay),
          storage_fee_currency: b.storageFeeCurrency === undefined ? undefined : b.storageFeeCurrency,
          handling_fee_flat: b.handlingFeeFlat === undefined ? undefined : String(b.handlingFeeFlat),
          storage_fee_per_cbm_per_day: b.storageFeePerCbmPerDay === undefined ? undefined : String(b.storageFeePerCbmPerDay),
          billing_method: b.billingMethod === undefined ? undefined : b.billingMethod,
          free_days: b.freeDays === undefined ? undefined : b.freeDays,
          storage_rate_bands: b.storageRateBands === undefined ? undefined : (b.storageRateBands === null ? null : JSON.stringify(b.storageRateBands)),
          lift_fee: b.liftFee === undefined ? undefined : String(b.liftFee),
          geofence_id: b.geofenceId === undefined ? undefined : b.geofenceId,
          active: b.active === undefined ? undefined : b.active,
          logo_url: b.logoUrl === undefined ? undefined : b.logoUrl,
          updated_at: new Date(),
        }).where('id', '=', request.params.id)
          .where('tenant_id', '=', request.user.tenant_id).returningAll().executeTakeFirst();
      });
      if (profileError) return reply.status(422).send({ error: profileError });
      if (!updated) return reply.status(404).send({ error: 'Compartment not found' });
      return updated;
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/compartments/:id/duplicate', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      return await withTenant(request.user.tenant_id, async trx => {
        const original = await trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst();
        if (!original) return reply.status(404).send({ error: 'Compartment not found' });

        const newCode = `${original.code}-COPY-${Math.floor(1000 + Math.random() * 9000)}`;
        const newName = `${original.name} (Copy)`;

        const newCompartment = await trx.insertInto('seal_compartments').values({
          tenant_id: request.user.tenant_id,
          code: newCode,
          name: newName,
          warehouse_type: original.warehouse_type,
          licence_number: original.licence_number ? `${original.licence_number}-COPY` : null,
          licence_expiry: original.licence_expiry,
          customs_office_code: original.customs_office_code,
          jurisdiction: original.jurisdiction,
          default_storage_days: original.default_storage_days,
          storage_fee_per_day: original.storage_fee_per_day,
          storage_fee_currency: original.storage_fee_currency,
          handling_fee_flat: original.handling_fee_flat,
          storage_fee_per_cbm_per_day: original.storage_fee_per_cbm_per_day,
          billing_method: original.billing_method,
          functions: original.functions, custody_scope: original.custody_scope, keeper_owner_id: original.keeper_owner_id,
          warehousing_period_days: original.warehousing_period_days, rewarehouse_period_days: original.rewarehouse_period_days,
          temporary_storage_days: original.temporary_storage_days, approved_capacity_teu: original.approved_capacity_teu,
          active: true,
        }).returningAll().executeTakeFirstOrThrow();

        // Clone zones
        const originalZones = await trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).execute();
        for (const z of originalZones) {
          await trx.insertInto('seal_zones').values({
            tenant_id: request.user.tenant_id,
            compartment_id: newCompartment.id,
            code: z.code,
            name: z.name,
            zone_type: z.zone_type,
          }).execute();
        }

        return newCompartment;
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/compartments/:id/toggle-status', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      return await withTenant(request.user.tenant_id, async trx => {
        const original = await trx.selectFrom('seal_compartments').select(['id', 'active']).where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst();
        if (!original) return reply.status(404).send({ error: 'Compartment not found' });

        return await trx.updateTable('seal_compartments')
          .set({ active: !original.active, updated_at: new Date() })
          .where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId)
          .returningAll()
          .executeTakeFirstOrThrow();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.delete('/compartments/:id', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      return await withTenant(request.user.tenant_id, async trx => {
        // Soft delete / deactivate
        await trx.updateTable('seal_compartments')
          .set({ active: false, updated_at: new Date() })
          .where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId)
          .execute();
        return { success: true, message: 'Compartment deleted' };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Zones ──────────────────────────────────────────────────────────────
  fastify.get('/zones', async (request: any, reply) => {
    try {
      const { compartment_id } = request.query as { compartment_id?: string };
      return await withTenant(request.user.tenant_id, trx => {
        let q = trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).orderBy('code');
        if (compartment_id) q = q.where('compartment_id', '=', compartment_id);
        return q.execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/zones', async (request: any, reply) => {
    const b = zoneCreateSchema.parse(request.body);
    try {
      return await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_zones').values({
          tenant_id: request.user.tenant_id,
          compartment_id: b.compartmentId, code: b.code, name: b.name,
          zone_type: b.zoneType ?? 'bulk',
        }).returningAll().executeTakeFirstOrThrow()
      );
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Locations ──────────────────────────────────────────────────────────
  fastify.get('/locations', async (request: any, reply) => {
    try {
      const { zone_id, compartment_id } = request.query as { zone_id?: string; compartment_id?: string };
      return await withTenant(request.user.tenant_id, trx => {
        let q = trx.selectFrom('seal_locations').selectAll().where('tenant_id', '=', request.user.tenant_id).orderBy('code');
        if (zone_id) q = q.where('zone_id', '=', zone_id);
        if (compartment_id) q = q.where('compartment_id', '=', compartment_id);
        return q.execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/locations', async (request: any, reply) => {
    const b = locationCreateSchema.parse(request.body);
    try {
      return await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_locations').values({
          tenant_id: request.user.tenant_id,
          compartment_id: b.compartmentId, zone_id: b.zoneId, code: b.code,
          location_type: b.locationType ?? 'rack',
          capacity_units: b.capacityUnits ?? 10,
          floor_level: b.floorLevel ?? 0,
          max_stack_tiers: b.maxStackTiers ?? 1,
          grid_row: b.gridRow ?? null,
          grid_col: b.gridCol ?? null,
          length_m: b.lengthM != null ? String(b.lengthM) : null,
          width_m: b.widthM != null ? String(b.widthM) : null,
          height_m: b.heightM != null ? String(b.heightM) : null,
        }).returningAll().executeTakeFirstOrThrow()
      );
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // Layout planning: reposition a location on the floor grid, change its
  // floor/mezzanine level, or adjust how many vertical tiers it holds.
  fastify.patch('/locations/:id', async (request: any, reply) => {
    const b = locationPatchSchema.parse(request.body);
    try {
      const patch: any = {};
      if (b.floorLevel !== undefined) patch.floor_level = b.floorLevel;
      if (b.maxStackTiers !== undefined) patch.max_stack_tiers = b.maxStackTiers;
      if (b.gridRow !== undefined) patch.grid_row = b.gridRow;
      if (b.gridCol !== undefined) patch.grid_col = b.gridCol;
      if (b.capacityUnits !== undefined) patch.capacity_units = b.capacityUnits;
      if (b.lengthM !== undefined) patch.length_m = b.lengthM != null ? String(b.lengthM) : null;
      if (b.widthM !== undefined) patch.width_m = b.widthM != null ? String(b.widthM) : null;
      if (b.heightM !== undefined) patch.height_m = b.heightM != null ? String(b.heightM) : null;
      // HUD-0100: an all-undefined body left `patch` empty, and Kysely's
      // set({}) emits `UPDATE ... SET WHERE ...` with no assignments —
      // invalid SQL, so a caller who sent no recognized field got a raw
      // 500 syntax error instead of a clean 400.
      if (Object.keys(patch).length === 0) return reply.status(400).send({ error: 'No valid fields to update' });
      const updated = await withTenant(request.user.tenant_id, trx =>
        trx.updateTable('seal_locations').set(patch).where('id', '=', request.params.id)
          .where('tenant_id', '=', request.user.tenant_id).returningAll().executeTakeFirst()
      );
      if (!updated) return reply.status(404).send({ error: 'Location not found' });
      return updated;
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.delete('/locations/:id', async (request: any, reply) => {
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const occupied = await trx.selectFrom('seal_lots')
          .select(({ fn }) => fn.count<number>('id').as('n'))
          .where('tenant_id', '=', request.user.tenant_id)
          .where('current_location_id', '=', request.params.id)
          .where('qty_on_hand', '>', '0')
          .executeTakeFirst();
        if (Number(occupied?.n ?? 0) > 0) {
          return reply.status(409).send({ error: 'This rack still has lots stored on it — move or release them before deleting it.' });
        }
        await trx.deleteFrom('seal_locations').where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).execute();
        return { success: true };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Warehouse layout: real floor plan with mezzanine levels and vertical
  // stacking tiers, built from actual lot placements (current_location_id +
  // stack_tier), not the "heat-grid" page's flat lot-count/capacity ratio.
  // grid_row/grid_col place each location on its floor's 2D plan for
  // planning/mapping; a location with no grid position yet is returned
  // separately so the UI can prompt placing it rather than silently
  // dropping it.
  fastify.get('/compartments/:id/warehouse-layout', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      const [compartment, zones, locations, lots] = await withTenant(request.user.tenant_id, trx => Promise.all([
        trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst(),
        trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).orderBy('code').execute(),
        trx.selectFrom('seal_locations').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).orderBy('code').execute(),
        trx.selectFrom('seal_lots')
          .select(['id', 'current_location_id', 'stack_tier', 'customs_status', 'description', 'qty_on_hand', 'uom', 'expires_on', 'volume_cbm'])
          .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
          .where('qty_on_hand', '>', '0')
          .execute(),
      ]));
      if (!compartment) return reply.status(404).send({ error: 'Compartment not found' });

      const lotsByLocation = new Map<string, typeof lots>();
      for (const lot of lots) {
        if (!lot.current_location_id) continue;
        const arr = lotsByLocation.get(lot.current_location_id) ?? [];
        arr.push(lot);
        lotsByLocation.set(lot.current_location_id, arr);
      }

      const floorLevels = [...new Set(locations.map(l => l.floor_level))].sort((a, b) => a - b);

      const floors = floorLevels.map(level => {
        const locsOnFloor = locations.filter(l => l.floor_level === level);
        const placed = locsOnFloor.filter(l => l.grid_row != null && l.grid_col != null);
        const unplaced = locsOnFloor.filter(l => l.grid_row == null || l.grid_col == null);

        let totalSlots = 0, occupiedSlots = 0;
        const locationsOut = locsOnFloor.map(loc => {
          const here = lotsByLocation.get(loc.id) ?? [];
          const slots = loc.capacity_units * loc.max_stack_tiers;
          totalSlots += slots;
          occupiedSlots += here.length;
          const tiers = Array.from({ length: loc.max_stack_tiers }, (_, i) => {
            const tierNum = i + 1;
            const tierLots = here.filter(l => (l.stack_tier ?? 1) === tierNum);
            return {
              tier: tierNum,
              lotCount: tierLots.length,
              capacityUnits: loc.capacity_units,
              occupancyPct: loc.capacity_units > 0 ? Math.min(100, Math.round((tierLots.length / loc.capacity_units) * 100)) : 0,
              lots: tierLots.map(l => ({ id: l.id, description: l.description, qtyOnHand: Number(l.qty_on_hand), uom: l.uom })),
            };
          });
          const occupancyPct = slots > 0 ? Math.min(100, Math.round((here.length / slots) * 100)) : 0;
          const flagged = here.some(l =>
            l.customs_status === 'SEIZED' || l.customs_status === 'ABANDONED' ||
            (l.expires_on && new Date(l.expires_on).getTime() - Date.now() <= 30 * 86400000)
          );
          const locVolumeCbm = loc.volume_cbm != null ? Number(loc.volume_cbm) : null;
          const lotVolumeCbm = here.reduce((s, l) => s + (l.volume_cbm != null ? Number(l.volume_cbm) : 0), 0);
          return {
            id: loc.id, code: loc.code, locationType: loc.location_type,
            gridRow: loc.grid_row, gridCol: loc.grid_col,
            maxStackTiers: loc.max_stack_tiers, capacityUnits: loc.capacity_units,
            lengthM: loc.length_m != null ? Number(loc.length_m) : null,
            widthM: loc.width_m != null ? Number(loc.width_m) : null,
            heightM: loc.height_m != null ? Number(loc.height_m) : null,
            volumeCbm: locVolumeCbm, lotVolumeCbm,
            volumeOccupancyPct: locVolumeCbm && locVolumeCbm > 0 ? Math.min(100, Math.round((lotVolumeCbm / locVolumeCbm) * 100)) : null,
            lotCount: here.length, totalSlots: slots, occupancyPct, flagged, tiers,
          };
        });

        const floorVolumeCapacityCbm = locationsOut.reduce((s, l) => s + (l.volumeCbm ?? 0), 0);
        const floorVolumeUsedCbm = locationsOut.reduce((s, l) => s + l.lotVolumeCbm, 0);

        return {
          floorLevel: level,
          label: level === 0 ? 'Ground Floor' : `Mezzanine ${level}`,
          totalSlots, occupiedSlots,
          occupancyPct: totalSlots > 0 ? Math.min(100, Math.round((occupiedSlots / totalSlots) * 100)) : 0,
          volumeCapacityCbm: floorVolumeCapacityCbm, volumeUsedCbm: Math.round(floorVolumeUsedCbm * 10000) / 10000,
          placedCount: placed.length, unplacedCount: unplaced.length,
          locations: locationsOut,
        };
      });

      const grandTotalSlots = floors.reduce((s, f) => s + f.totalSlots, 0);
      const grandOccupied = floors.reduce((s, f) => s + f.occupiedSlots, 0);
      const grandVolumeCapacityCbm = floors.reduce((s, f) => s + f.volumeCapacityCbm, 0);
      const grandVolumeUsedCbm = Math.round(floors.reduce((s, f) => s + f.volumeUsedCbm, 0) * 10000) / 10000;

      return {
        compartment: { id: compartment.id, code: compartment.code, name: compartment.name },
        overallOccupancyPct: grandTotalSlots > 0 ? Math.min(100, Math.round((grandOccupied / grandTotalSlots) * 100)) : 0,
        totalSlots: grandTotalSlots, occupiedSlots: grandOccupied, remainingSlots: grandTotalSlots - grandOccupied,
        volumeCapacityCbm: grandVolumeCapacityCbm, volumeUsedCbm: grandVolumeUsedCbm,
        lotCount: lots.length,
        floors,
      };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  /**
   * POST /v1/seal/compartments/:id/populate-layout
   * Auto-populates real warehouse layout grid locations, dimensions, and zones
   */
  fastify.post('/compartments/:id/populate-layout', async (request: any, reply) => {
    try {
      const compartmentId = request.params.id;
      return await withTenant(request.user.tenant_id, async trx => {
        const compartment = await trx.selectFrom('seal_compartments').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', '=', compartmentId).executeTakeFirst();
        if (!compartment) return reply.status(404).send({ error: 'Compartment not found' });

        // Ensure zones exist
        let zones = await trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).execute();
        if (zones.length === 0) {
          const defaultZones = [
            { code: 'Z-RCV', name: 'Receiving Bay', zone_type: 'receiving' },
            { code: 'Z-BULK-A', name: 'Bulk Storage Rack A', zone_type: 'bulk' },
            { code: 'Z-BULK-B', name: 'Bulk Storage Rack B', zone_type: 'bulk' },
            { code: 'Z-PICK', name: 'Pick & Pack Area', zone_type: 'pick' },
            { code: 'Z-YARD', name: 'Yard Slot Area', zone_type: 'yard' },
          ];
          for (const z of defaultZones) {
            await trx.insertInto('seal_zones').values({
              tenant_id: request.user.tenant_id,
              compartment_id: compartmentId,
              code: z.code,
              name: z.name,
              zone_type: z.zone_type,
            }).execute();
          }
          zones = await trx.selectFrom('seal_zones').selectAll().where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId).execute();
        }

        const bulkZone = zones.find(z => z.zone_type === 'bulk') || zones[0];
        const rcvZone = zones.find(z => z.zone_type === 'receiving') || zones[0];

        // Seed 12 real grid locations
        const rackSlots = [
          { code: 'BLK-A1', zoneId: bulkZone.id, row: 1, col: 1 },
          { code: 'BLK-A2', zoneId: bulkZone.id, row: 1, col: 2 },
          { code: 'BLK-A3', zoneId: bulkZone.id, row: 1, col: 3 },
          { code: 'BLK-A4', zoneId: bulkZone.id, row: 1, col: 4 },
          { code: 'BLK-B1', zoneId: bulkZone.id, row: 2, col: 1 },
          { code: 'BLK-B2', zoneId: bulkZone.id, row: 2, col: 2 },
          { code: 'BLK-B3', zoneId: bulkZone.id, row: 2, col: 3 },
          { code: 'BLK-B4', zoneId: bulkZone.id, row: 2, col: 4 },
          { code: 'RCV-01', zoneId: rcvZone.id, row: 3, col: 1 },
          { code: 'RCV-02', zoneId: rcvZone.id, row: 3, col: 2 },
          { code: 'YRD-01', zoneId: bulkZone.id, row: 4, col: 1 },
          { code: 'YRD-02', zoneId: bulkZone.id, row: 4, col: 2 },
        ];

        for (const slot of rackSlots) {
          const existing = await trx.selectFrom('seal_locations')
            .select(['id'])
            .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', compartmentId)
            .where('code', '=', slot.code)
            .executeTakeFirst();

          if (!existing) {
            await trx.insertInto('seal_locations').values({
              tenant_id: request.user.tenant_id,
              compartment_id: compartmentId,
              zone_id: slot.zoneId,
              code: slot.code,
              location_type: 'rack',
              grid_row: slot.row,
              grid_col: slot.col,
              floor_level: 0,
              max_stack_tiers: 3,
              capacity_units: 4,
              length_m: '3.00',
              width_m: '2.00',
              height_m: '4.00',
            }).execute();
          } else {
            await trx.updateTable('seal_locations').set({
              grid_row: slot.row,
              grid_col: slot.col,
              floor_level: 0,
              max_stack_tiers: 3,
              length_m: '3.00',
              width_m: '2.00',
              height_m: '4.00',
            }).where('id', '=', existing.id).execute();
          }
        }

        return { success: true, message: 'Warehouse layout populated with 12 real grid racks and dimension data' };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Lots ───────────────────────────────────────────────────────────────
  fastify.get('/catalog-products', async (request: any) => withTenant(request.user.tenant_id, trx =>
    trx.selectFrom('products').select(['id', 'code', 'name', 'unit']).where('tenant_id', '=', request.user.tenant_id)
      .where('type', '=', 'product').where('status', '=', 'active').orderBy('name').execute()
  ));

  fastify.get('/movements', async (request: any, reply) => {
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const params = z.object({ compartment_id: z.string().uuid().optional(), before: z.string().regex(/^[1-9]\d*$/).optional(), movement_type: z.enum(MOVEMENT_TYPES).optional() }).parse(request.query);
        let query = trx.selectFrom('seal_movements').innerJoin('seal_lots', 'seal_lots.id', 'seal_movements.lot_id')
          .select(['seal_movements.id', 'seal_movements.occurred_at', 'seal_movements.movement_type', 'seal_movements.lot_id', 'seal_movements.qty_delta', 'seal_movements.reference', 'seal_movements.reason_code', 'seal_lots.description', 'seal_lots.uom'])
          .where('seal_movements.tenant_id', '=', request.user.tenant_id).where('seal_lots.tenant_id', '=', request.user.tenant_id);
        if (params.compartment_id) query = query.where('seal_lots.compartment_id', '=', params.compartment_id);
        if (params.before) query = query.where('seal_movements.id', '<', String(params.before));
        if (params.movement_type) query = query.where('seal_movements.movement_type', '=', params.movement_type);
        const rows = await query.orderBy('seal_movements.id', 'desc').limit(101).execute();
        return { rows: rows.slice(0, 100), nextCursor: rows.length > 100 ? String(rows[99].id) : null };
      });
    } catch (e: any) { return reply.code(400).send({ error: e.message }); }
  });

  fastify.get('/lots', async (request: any, reply) => {
    try {
      const { compartment_id, customs_status, q } = request.query as { compartment_id?: string; customs_status?: string; q?: string };
      const rows = await withTenant(request.user.tenant_id, trx => {
        let query = trx.selectFrom('seal_lots')
          .leftJoin('customers', 'customers.id', 'seal_lots.owner_id')
          .leftJoin('seal_locations', 'seal_locations.id', 'seal_lots.current_location_id')
          .select([
            'seal_lots.id', 'seal_lots.compartment_id', 'seal_lots.owner_id', 'customers.name as owner_name',
            'seal_lots.shipment_case_id', 'seal_lots.product_id', 'seal_lots.description', 'seal_lots.hs_code', 'seal_lots.country_of_origin',
            'seal_lots.marks_and_numbers', 'seal_lots.customs_status', 'seal_lots.entry_reference', 'seal_lots.procedure_code',
            'seal_lots.current_location_id', 'seal_locations.code as current_location_code',
            'seal_lots.qty_on_hand', 'seal_lots.qty_allocated', 'seal_lots.uom', 'seal_lots.customs_value', 'seal_lots.currency',
            'seal_lots.duty_at_risk', 'seal_lots.tax_at_risk', 'seal_lots.batch', 'seal_lots.serial', 'seal_lots.expiry_date',
            'seal_lots.warehoused_on', 'seal_lots.expires_on',
            'seal_lots.is_dangerous_goods', 'seal_lots.un_number', 'seal_lots.imdg_class',
            'seal_lots.requires_reefer', 'seal_lots.reefer_setpoint_c', 'seal_lots.stack_tier', 'seal_lots.created_at', 'seal_lots.updated_at',
            'seal_lots.volume_cbm', 'seal_lots.gross_weight_kg', 'seal_lots.destination_label',
          ])
          .where('seal_lots.tenant_id', '=', request.user.tenant_id)
          .orderBy('seal_lots.created_at', 'desc');
        if (compartment_id) query = query.where('seal_lots.compartment_id', '=', compartment_id);
        if (customs_status) query = query.where('seal_lots.customs_status', '=', customs_status);
        if (q) query = query.where('seal_lots.description', 'ilike', `%${q}%`);
        return query.execute();
      });
      return rows.map(mapLot);
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // Alert counts and the register they open share lotAlertPredicate (seal-lot-alerts.service.ts).
  fastify.get('/lot-alerts', async (request: any, reply) => {
    const q = z.object({ compartment_id: z.string().uuid().optional(), within: z.string().optional() }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'Invalid query', details: q.error.issues });
    try {
      const tenantId = request.user.tenant_id;
      return await withTenant(tenantId, async trx => ({
        ...(await lotAlertCounts(trx as any, tenantId, { compartmentId: q.data.compartment_id ?? null, windowDays: clampWindow(q.data.within) })),
        labels: LOT_ALERT_LABELS,
      }));
    } catch (err: any) { return sendSealError(reply, err); }
  });

  fastify.get('/lot-register', async (request: any, reply) => {
    const q = z.object({
      compartment_id: z.string().uuid().optional(), alert: z.enum(LOT_ALERTS).optional(), within: z.string().optional(),
      customs_status: z.string().max(40).optional(), q: z.string().max(200).optional(), in_stock: z.enum(['1', '0']).optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1), page_size: z.coerce.number().int().min(1).max(200).default(25),
    }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'Invalid query', details: q.error.issues });
    const f = q.data;
    const windowDays = clampWindow(f.within);
    const tenantId = request.user.tenant_id;
    try {
      return await withTenant(tenantId, async trx => {
        const base = () => {
          let b = trx.selectFrom('seal_lots as l')
            .innerJoin('seal_compartments as c', join => join.onRef('c.id', '=', 'l.compartment_id').on('c.tenant_id', '=', tenantId))
            .where('l.tenant_id', '=', tenantId);
          if (f.compartment_id) b = b.where('l.compartment_id', '=', f.compartment_id);
          if (f.alert) b = b.where(lotAlertPredicate(f.alert as LotAlert, windowDays));
          if (f.customs_status) b = b.where('l.customs_status', '=', f.customs_status as any);
          if (f.in_stock === '1') b = b.where('l.qty_on_hand', '>', '0' as any);
          if (f.q?.trim()) {
            const like = `%${f.q.trim()}%`;
            b = b.where(eb => eb.or([eb('l.description', 'ilike', like), eb('l.batch', 'ilike', like), eb('l.entry_reference', 'ilike', like), eb('l.hs_code', 'ilike', like)]));
          }
          return b;
        };
        const total = Number((await base().select(sql<number>`count(*)::int`.as('n')).executeTakeFirst())?.n ?? 0);
        // Alerts list the most urgent first; the plain register lists newest first.
        const order = f.alert === 'product_expired' || f.alert === 'product_expiring' ? sql`l.expiry_date asc, l.id`
          : f.alert === 'customs_overdue' || f.alert === 'customs_due' ? sql`l.expires_on asc, l.id`
          : f.alert === 'aged' ? sql`l.warehoused_on asc, l.id` : sql`l.created_at desc, l.id`;
        const rows = await base()
          .leftJoin('customers', join => join.onRef('customers.id', '=', 'l.owner_id').on('customers.tenant_id', '=', tenantId))
          .leftJoin('seal_locations', join => join.onRef('seal_locations.id', '=', 'l.current_location_id').on('seal_locations.tenant_id', '=', tenantId))
          .selectAll('l').select(['customers.name as owner_name', 'seal_locations.code as current_location_code', 'c.name as compartment_name', 'c.timezone'])
          .select(sql<number | null>`(l.expiry_date - (now() at time zone c.timezone)::date)`.as('product_days_left'))
          .select(sql<number | null>`(l.expires_on - (now() at time zone c.timezone)::date)`.as('customs_days_left'))
          .orderBy(order as any).limit(f.page_size).offset((f.page - 1) * f.page_size).execute();
        return {
          asOf: new Date().toISOString(), windowDays, alert: f.alert ?? null, alertLabel: f.alert ? LOT_ALERT_LABELS[f.alert as LotAlert] : null,
          total, page: f.page, pageSize: f.page_size,
          rows: rows.map((r: any) => ({ ...mapLot(r), compartmentName: r.compartment_name, timezone: r.timezone,
            productDaysLeft: r.product_days_left == null ? null : Number(r.product_days_left),
            customsDaysLeft: r.customs_days_left == null ? null : Number(r.customs_days_left) })),
        };
      });
    } catch (err: any) { return sendSealError(reply, err); }
  });

  await registerSealLotEditing(fastify);

  fastify.get('/lots/:id', async (request: any, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.code(404).send({error:'Lot not found.'});
    try {
      const row = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_lots')
          .leftJoin('customers', 'customers.id', 'seal_lots.owner_id')
          .leftJoin('seal_locations', 'seal_locations.id', 'seal_lots.current_location_id')
          .select([
            'seal_lots.id', 'seal_lots.compartment_id', 'seal_lots.owner_id', 'customers.name as owner_name',
            'seal_lots.shipment_case_id', 'seal_lots.product_id', 'seal_lots.description', 'seal_lots.hs_code', 'seal_lots.country_of_origin',
            'seal_lots.marks_and_numbers', 'seal_lots.customs_status', 'seal_lots.entry_reference', 'seal_lots.procedure_code',
            'seal_lots.current_location_id', 'seal_locations.code as current_location_code',
            'seal_lots.qty_on_hand', 'seal_lots.qty_allocated', 'seal_lots.uom', 'seal_lots.customs_value', 'seal_lots.currency',
            'seal_lots.duty_at_risk', 'seal_lots.tax_at_risk', 'seal_lots.batch', 'seal_lots.serial', 'seal_lots.expiry_date',
            'seal_lots.warehoused_on', 'seal_lots.expires_on',
            'seal_lots.is_dangerous_goods', 'seal_lots.un_number', 'seal_lots.imdg_class',
            'seal_lots.requires_reefer', 'seal_lots.reefer_setpoint_c', 'seal_lots.stack_tier', 'seal_lots.created_at', 'seal_lots.updated_at',
            'seal_lots.volume_cbm', 'seal_lots.gross_weight_kg', 'seal_lots.destination_label',
          ])
          .where('seal_lots.tenant_id', '=', request.user.tenant_id)
          .where('seal_lots.id', '=', request.params.id)
          .executeTakeFirst()
      );
      if (!row) return reply.status(404).send({ error: 'Lot not found' });
      return mapLot(row);
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/lots', async (request: any, reply) => {
    const b = lotCreateSchema.parse(request.body);
    try {
      if (!CUSTOMS_STATUS_ENTRY_POINTS.includes(b.customsStatus)) {
        return reply.status(422).send({ error: `A lot cannot be received directly into ${b.customsStatus}. Valid entry statuses: ${CUSTOMS_STATUS_ENTRY_POINTS.join(', ')}` });
      }
      const lot = await withTenant(request.user.tenant_id, trx =>
        SealService.receiveLot(trx, request.user.tenant_id, request.user.sub, {
          compartmentId: b.compartmentId, ownerId: b.ownerId, description: b.description, productId: b.productId,
          hsCode: b.hsCode, countryOfOrigin: b.countryOfOrigin, customsStatus: b.customsStatus,
          entryReference: b.entryReference, locationId: b.locationId, qty: Number(b.qty), uom: b.uom,
          customsValue: b.customsValue, currency: b.currency, warehousedOn: b.warehousedOn,
          expiresOn: b.expiresOn, batch: b.batch,
          dutyAtRisk: b.dutyAtRisk, taxAtRisk: b.taxAtRisk, bondOverrideReason: b.bondOverrideReason,
          isDangerousGoods: !!b.isDangerousGoods, unNumber: b.unNumber, imdgClass: b.imdgClass,
          requiresReefer: !!b.requiresReefer, reeferSetpointC: b.reeferSetpointC,
          stackTier: b.stackTier ? Number(b.stackTier) : undefined,
          volumeCbm: b.volumeCbm != null ? Number(b.volumeCbm) : null,
          grossWeightKg: b.grossWeightKg != null ? Number(b.grossWeightKg) : null,
          destinationLabel: b.destinationLabel ?? null,
        })
      );
      return mapLot(lot);
    } catch (err: any) {
      if (err instanceof BondHeadroomExceeded) return reply.status(422).send(bondHeadroomResponse(err));
      if (err instanceof DgSegregationViolation) {
        return reply.status(422).send({
          type: 'https://hudumika.tz/errors/dg-segregation-violation',
          title: 'Dangerous-goods segregation violation',
          status: 422,
          detail: err.message,
          classA: err.classA, classB: err.classB,
        });
      }
      return sendSealError(reply, err);
    }
  });

  // ── Movements ──────────────────────────────────────────────────────────
  fastify.get('/lots/:id/movements', async (request: any, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.code(404).send({error:'Lot not found.'});
    try {
      // Authorised on the lot, then every movement on it — same reasoning as
      // SealService.verifyChain. Filtering the movements by tenant instead
      // showed the owner an incomplete history of their own goods while
      // exposing individual rows to whichever tenant happened to record
      // them; this returns the whole chain to its owner and nothing at all
      // to anyone else.
      const rows = await withTenant(request.user.tenant_id, async trx => {
        const lot = await trx.selectFrom('seal_lots').select('id')
          .where('tenant_id', '=', request.user.tenant_id)
          .where('id', '=', request.params.id).executeTakeFirst();
        if (!lot) return null;
        return trx.selectFrom('seal_movements').selectAll()
          .where('lot_id', '=', request.params.id)
          .orderBy('id', 'desc')
          .execute();
      });
      if (rows === null) return reply.status(404).send({ error: 'Lot not found' });
      return rows.map(mapMovement);
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/lots/:id/movements', async (request: any, reply) => {
    const parsed = movementCreateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({error:parsed.error.issues.map(i=>i.message).join(' ')});
    const b = parsed.data;
    try {
      const movement = await withTenant(request.user.tenant_id, trx =>
        SealService.recordMovement(trx, request.user.tenant_id, {
          actorId: request.user.sub,
          movementType: b.movementType ?? 'status_change',
          lotId: request.params.id,
          toLocationId: b.toLocationId,
          stackTier: b.stackTier ? Number(b.stackTier) : undefined,
          qtyDelta: b.qtyDelta,
          toCustomsStatus: b.toCustomsStatus,
          entryReference: b.entryReference,
          reasonCode: b.reasonCode,
          reference: b.reference,
        })
      );
      return mapMovement(movement);
    } catch (err: any) {
      if (err instanceof InvalidSealMovement) return reply.status(422).send({error:err.message});
      if (err instanceof IllegalCustomsTransition) {
        return reply.status(422).send({
          type: 'https://hudumika.tz/errors/illegal-customs-transition',
          title: 'Illegal customs transition',
          status: 422,
          detail: err.message,
          from: err.from,
          to: err.to,
        });
      }
      return sendSealError(reply, err);
    }
  });

  fastify.get('/lots/:id/verify-chain', async (request: any, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.code(404).send({error:'Lot not found.'});
    try {
      return await withTenant(request.user.tenant_id, trx => SealService.verifyChain(trx, request.user.tenant_id, request.params.id));
    } catch (err: any) {
      if (err instanceof LotNotFound) return reply.status(404).send({ error: 'Lot not found' });
      return sendSealError(reply, err);
    }
  });

  // ── Guarantees & bond headroom (spec §2.4) ──────────────────────────────
  fastify.get('/guarantees', async (request: any, reply) => {
    try {
      const rows = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_guarantees').selectAll().where('tenant_id', '=', request.user.tenant_id).orderBy('created_at', 'desc').execute()
      );
      const withHeadroom = await withTenant(request.user.tenant_id, async trx =>
        Promise.all(rows.map(async g => {
          const h = await SealService.getHeadroom(trx, request.user.tenant_id, g.id);
          return { ...g, face_value: Number(g.face_value), currently_at_risk: h.currentlyAtRisk, headroom: h.headroom };
        }))
      );
      return withHeadroom;
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/guarantees', async (request: any, reply) => {
    const b = guaranteeCreateSchema.parse(request.body);
    try {
      return await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_guarantees').values({
          tenant_id: request.user.tenant_id,
          instrument_type: b.instrumentType ?? 'bank_guarantee',
          issuer: b.issuer ?? null,
          reference: b.reference,
          face_value: String(b.faceValue),
          currency: b.currency,
          effective_from: new Date(b.effectiveFrom),
          expires_on: new Date(b.expiresOn),
        }).returningAll().executeTakeFirstOrThrow()
      );
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.get('/guarantees/:id/headroom', async (request: any, reply) => {
    try {
      const h = await withTenant(request.user.tenant_id, trx => SealService.getHeadroom(trx, request.user.tenant_id, request.params.id));
      return { faceValue: h.faceValue, currentlyAtRisk: h.currentlyAtRisk, headroom: h.headroom, currency: h.currency };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Consignments (pre-arrival) ──────────────────────────────────────────
  fastify.get('/consignments', async (request: any, reply) => {
    try {
      const { status, compartment_id } = request.query as { status?: string; compartment_id?: string };
      return await withTenant(request.user.tenant_id, trx => {
        let q = trx.selectFrom('seal_consignments')
          .leftJoin('customers', 'customers.id', 'seal_consignments.owner_id')
          .select([
            'seal_consignments.id', 'seal_consignments.compartment_id', 'seal_consignments.owner_id',
            'customers.name as owner_name', 'seal_consignments.transport_doc_type', 'seal_consignments.transport_doc_number',
            'seal_consignments.status', 'seal_consignments.expected_arrival', 'seal_consignments.goods_description',
            'seal_consignments.created_at',
          ])
          .select(eb=>eb.selectFrom('seal_containers').select(({fn})=>fn.sum<string>('gross_weight_kg').as('gross')).whereRef('seal_containers.consignment_id','=','seal_consignments.id').where('seal_containers.tenant_id','=',request.user.tenant_id).as('gross_weight_kg'))
          .where('seal_consignments.tenant_id', '=', request.user.tenant_id)
          .orderBy('seal_consignments.created_at', 'desc');
        if (status) q = q.where('seal_consignments.status', '=', status);
        if (compartment_id) q=q.where('seal_consignments.compartment_id','=',compartment_id);
        return q.execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/consignments', async (request: any, reply) => {
    const b = consignmentCreateSchema.parse(request.body);
    try {
      return await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_consignments').values({
          tenant_id: request.user.tenant_id,
          compartment_id: b.compartmentId, owner_id: b.ownerId,
          transport_doc_type: b.transportDocType ?? 'BL',
          transport_doc_number: b.transportDocNumber ?? null,
          expected_arrival: b.expectedArrival ? new Date(b.expectedArrival) : null,
          goods_description: b.goodsDescription ?? null,
        }).returningAll().executeTakeFirstOrThrow()
      );
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.get('/consignments/:id', async (request: any, reply) => {
    try {
      const consignment = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_consignments')
          .leftJoin('customers', 'customers.id', 'seal_consignments.owner_id')
          .selectAll('seal_consignments')
          .select('customers.name as owner_name')
          .where('seal_consignments.tenant_id', '=', request.user.tenant_id)
          .where('seal_consignments.id', '=', request.params.id)
          .executeTakeFirst()
      );
      if (!consignment) return reply.status(404).send({ error: 'Consignment not found' });
      const containers = await withTenant(request.user.tenant_id, trx =>
        trx.selectFrom('seal_containers').selectAll().where('tenant_id', '=', request.user.tenant_id).where('consignment_id', '=', request.params.id).execute()
      );
      return { ...consignment, containers };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Container visit history ────────────────────────────────────────────
  // One row per seal_containers record (each consignment that box arrived
  // on is its own visit), newest first, joined with the HuduFreight depot
  // register entry and interchange receipts for the same box number. Depot
  // data is included only when the tenant also has HuduFreight ('tracking'),
  // which owns those tables.
  fastify.get('/containers/by-number/:number/visits', async (request: any, reply) => {
    const check = validateContainerNumber(String(request.params.number || ''));
    if (!check.valid) return reply.status(400).send({ error: check.reason ?? 'Invalid container number.' });
    const number = check.formatted.replace(/-/g, '');
    const tenantId = request.user.tenant_id;
    const withDepot = await tenantHasEntitlement(tenantId, 'tracking');
    return withTenant(tenantId, async trx => {
      const visits = await trx.selectFrom('seal_containers as c')
        .innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
        .leftJoin('customers as o', 'o.id', 'k.owner_id')
        .leftJoin('seal_yard_slots as y', 'y.id', 'c.yard_slot_id')
        .select([
          'c.id', 'c.container_size', 'c.seal_number', 'c.gate_in_at', 'c.gate_out_at', 'c.devanned_at', 'c.eir_reference', 'c.created_at',
          'k.id as consignment_id', 'k.transport_doc_type', 'k.transport_doc_number', 'k.status as consignment_status',
          'o.name as owner_name', 'y.code as yard_slot_code',
        ])
        .where('c.tenant_id', '=', tenantId)
        .where('c.container_number', '=', number)
        .orderBy('c.created_at', 'desc')
        .execute();
      const lots = visits.length
        ? await trx.selectFrom('seal_lots')
            .select(['id', 'description', 'hs_code', 'qty_on_hand', 'uom', 'customs_status', 'source_container_id'])
            .where('tenant_id', '=', tenantId)
            .where('source_container_id', 'in', visits.map(v => v.id))
            .orderBy('created_at').execute()
        : [];
      const depot = withDepot
        ? await trx.selectFrom('depot_equipment')
            .select(['id', 'equipment_type', 'condition', 'status', 'location', 'owner_carrier', 'last_movement_at'])
            .where('tenant_id', '=', tenantId).where('equipment_number', '=', number).executeTakeFirst()
        : undefined;
      const interchanges = withDepot
        ? await trx.selectFrom('equipment_interchange_receipts')
            .select(['id', 'direction', 'party_name', 'condition_at_interchange', 'damage_notes', 'seal_number', 'vehicle_reg', 'reference_number', 'occurred_at', 'subject_type', 'subject_id'])
            .where('tenant_id', '=', tenantId).where('equipment_number', '=', number)
            .orderBy('occurred_at', 'desc').limit(100).execute()
        : [];
      return {
        containerNumber: number,
        visits: visits.map(v => ({ ...v, lots: lots.filter(l => l.source_container_id === v.id), inYard: !!v.gate_in_at && !v.gate_out_at })),
        depot: depot ?? null,
        interchanges,
        depotIncluded: withDepot,
      };
    });
  });

  // ── Containers: add to a consignment, gate-in, gate-out, devan/tally ───
  fastify.post('/consignments/:id/containers', async (request: any, reply) => {
    const b = containerCreateSchema.parse(request.body);
    try {
      const check = validateContainerNumber(b.containerNumber || '');
      if (!check.valid) {
        return reply.status(422).send({ error: `Invalid container number: ${check.reason}`, expectedCheckDigit: check.expectedCheckDigit });
      }
      const row = await withTenant(request.user.tenant_id, async trx => {
        const parent=await trx.selectFrom('seal_consignments').select(['id','compartment_id']).where('tenant_id','=',request.user.tenant_id).where('id','=',request.params.id).executeTakeFirst();
        if(!parent)return null;
        // Default full/empty from what the facility handles: an ECD only takes empties.
        const facility=await loadFacility(trx,request.user.tenant_id,parent.compartment_id);
        const loadStatus=b.loadStatus??(facility.functions.has('laden_containers')||facility.functions.has('destuffing')?'full':'empty');
        if(loadStatus==='empty'&&!facility.functions.has('empty_containers'))throw new FacilityRuleError(`${facility.name} does not hold empty containers.`);
        if(loadStatus==='full'&&!facility.functions.has('laden_containers')&&!facility.functions.has('destuffing'))throw new FacilityRuleError(`${facility.name} (${facility.info.short}) does not take full containers.`);
        return trx.insertInto('seal_containers').values({tenant_id:request.user.tenant_id,consignment_id:parent.id,
          container_number:check.formatted.replace(/-/g,''),container_size:b.containerSize??'40GP',load_status:loadStatus}).returningAll().executeTakeFirstOrThrow();
      });
      if(!row)return reply.code(404).send({error:'Consignment not found.'});
      return { ...row, formatted: check.formatted };
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // M2.1/M2.2/M2.3 collapsed into one call: identity is already verified at
  // POST .../containers (check digit); this captures the rest of the gate-in
  // sequence (seal, weighbridge, EIR) and advances the consignment's status.
  // Built as a normal online page — see 107_seal_gate_and_bond.sql's header
  // note on why true offline mode (spec M2.9) isn't attempted this pass.
  fastify.post('/containers/:id/gate-in',async(request:any,reply)=>{
    const parsed=gateInSchema.safeParse(request.body);
    if(!parsed.success)return reply.code(400).send({error:parsed.error.issues.map(i=>i.message).join(' ')});
    const b=parsed.data;
    if(b.grossWeightKg!=null&&b.tareWeightKg!=null&&b.tareWeightKg>b.grossWeightKg)return reply.code(400).send({error:'Tare weight cannot exceed gross weight.'});
    return withTenant(request.user.tenant_id,async trx=>{
      const container=await trx.selectFrom('seal_containers').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',request.params.id).forUpdate().executeTakeFirst();
      if(!container)return reply.code(404).send({error:'Container not found.'});
      if(container.gate_in_at)return container;
      const consignment=await trx.selectFrom('seal_consignments').select('compartment_id').where('tenant_id','=',request.user.tenant_id).where('id','=',container.consignment_id).executeTakeFirstOrThrow();
      const facility=await loadFacility(trx,request.user.tenant_id,consignment.compartment_id);
      const loadStatus=(b.loadStatus??container.load_status) as 'full'|'empty';
      try{await checkContainerGateIn(trx,request.user.tenant_id,facility,container,loadStatus);}
      catch(e){if(e instanceof FacilityRuleError)return reply.code(e.httpStatus).send({error:e.message});throw e;}
      const row=await trx.updateTable('seal_containers').set({gate_in_at:new Date(),load_status:loadStatus,seal_number:b.sealNumber??null,gross_weight_kg:b.grossWeightKg==null?null:String(b.grossWeightKg),
        tare_weight_kg:b.tareWeightKg==null?null:String(b.tareWeightKg),net_weight_kg:b.grossWeightKg!=null&&b.tareWeightKg!=null?String(b.grossWeightKg-b.tareWeightKg):null,
        vgm_weight_kg:b.vgmWeightKg==null?null:String(b.vgmWeightKg),eir_reference:`EIR-${container.id}`}).where('tenant_id','=',request.user.tenant_id).where('id','=',container.id).returningAll().executeTakeFirstOrThrow();
      await trx.updateTable('seal_consignments').set({status:'IN_YARD',updated_at:new Date()}).where('tenant_id','=',request.user.tenant_id).where('id','=',container.consignment_id).execute();
      return row;
    });
  });

  // Devanning + tally (M3): each line either becomes a real lot (via the
  // same SealService.receiveLot Increment 1 already built — so bond headroom
  // is checked here too) or is flagged as a discrepancy, per the clerk's
  // call on that specific line. Advances the consignment to DEVANNED once
  // all its containers have been devanned.
  // Registered under both names: /devan-tally is what the current UI calls
  // (post-redesign); /devan is kept as an alias so any other caller of the
  // original contract doesn't silently 404.
  async function handleDevanTally(request:any,reply:any){
    const parsed=devanTallySchema.safeParse(request.body);
    if(!parsed.success)return reply.code(400).send({error:parsed.error.issues.map(i=>i.message).join(' ')});
    try{return await withTenant(request.user.tenant_id,async trx=>{
      const container=await trx.selectFrom('seal_containers').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',request.params.id).forUpdate().executeTakeFirst();
      if(!container)return reply.code(404).send({error:'Container not found.'});
      if(!container.gate_in_at)return reply.code(409).send({error:'Gate in the container before recording its tally.'});
      if(container.devanned_at)return reply.code(409).send({error:'This container has already been tallied.'});
      const consignment=await trx.selectFrom('seal_consignments').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',container.consignment_id).forUpdate().executeTakeFirstOrThrow();
      if(container.load_status==='empty')return reply.code(409).send({error:'This container came in empty. There is nothing to tally.'});
      const facility=await loadFacility(trx,request.user.tenant_id,consignment.compartment_id);
      checkDestuffing(facility);
      // Cargo stripped in a customs facility stays under customs control until entered.
      const domestic=!facility.customsControlled;
      const results=[];
      for(const line of parsed.data.lines){
        if(line.discrepancy){
          const row=await trx.insertInto('seal_discrepancies').values({tenant_id:request.user.tenant_id,container_id:container.id,discrepancy_type:line.discrepancyType??line.discrepancy?.type??'shortage',
            severity:line.discrepancy?.severity??'minor',description:line.discrepancy?.description??line.description??'Tally discrepancy'}).returningAll().executeTakeFirstOrThrow();
          results.push({kind:'discrepancy',row});
        }else{
          const row=await SealService.receiveLot(trx,request.user.tenant_id,request.user.sub,{compartmentId:consignment.compartment_id,ownerId:consignment.owner_id,
            description:line.description||'Devanned item',hsCode:line.hsCode,countryOfOrigin:line.countryOfOrigin,customsStatus:line.customsStatus??(domestic?'DOMESTIC':'FOREIGN_DUTY_SUSPENDED'),
            entryReference:line.entryReference,locationId:line.locationId,qty:Number(line.qty),uom:line.uom??'PCS',customsValue:line.customsValue,currency:line.currency,
            dutyAtRisk:line.dutyAtRisk,taxAtRisk:line.taxAtRisk,bondOverrideReason:line.bondOverrideReason,sourceContainerId:container.id});
          results.push({kind:'lot',row});
        }
      }
      await trx.updateTable('seal_containers').set({devanned_at:new Date(),load_status:'empty'}).where('tenant_id','=',request.user.tenant_id).where('id','=',container.id).execute();
      const remaining=await trx.selectFrom('seal_containers').select('id').where('tenant_id','=',request.user.tenant_id).where('consignment_id','=',consignment.id).where('devanned_at','is',null).executeTakeFirst();
      await trx.updateTable('seal_consignments').set({status:remaining?'DEVANNING':'DEVANNED',updated_at:new Date()}).where('tenant_id','=',request.user.tenant_id).where('id','=',consignment.id).execute();
      return {results};
    });}catch(e:any){return reply.code(422).send({error:e.message});}
  }
  fastify.post('/containers/:id/devan-tally', handleDevanTally);
  fastify.post('/containers/:id/devan', handleDevanTally);

  // ── Discrepancies ────────────────────────────────────────────────────────
  fastify.get('/discrepancies', async (request: any, reply) => {
    try {
      const { container_id } = request.query as { container_id?: string };
      return await withTenant(request.user.tenant_id, trx => {
        let q = trx.selectFrom('seal_discrepancies').selectAll().where('tenant_id', '=', request.user.tenant_id).orderBy('created_at', 'desc');
        if (container_id) q = q.where('container_id', '=', container_id);
        return q.execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.patch('/discrepancies/:id', async (request: any, reply) => {
    const b = discrepancyPatchSchema.parse(request.body);
    try {
      const updated = await withTenant(request.user.tenant_id, trx =>
        trx.updateTable('seal_discrepancies').set({
          status: b.status, resolution_note: b.resolutionNote ?? null,
        }).where('id', '=', request.params.id)
          .where('tenant_id', '=', request.user.tenant_id).returningAll().executeTakeFirst()
      );
      if (!updated) return reply.status(404).send({ error: 'Discrepancy not found' });
      return updated;
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Appointments ─────────────────────────────────────────────────────────
  fastify.get('/appointments', async (request:any,reply) => {
    try {
      const params=z.object({compartment_id:z.string().uuid().optional(),from:z.string().datetime({offset:true}).optional(),to:z.string().datetime({offset:true}).optional()}).parse(request.query);
      return await withTenant(request.user.tenant_id,async trx=>{
        let q=trx.selectFrom('seal_appointments')
          .leftJoin('seal_compartments',join=>join.onRef('seal_compartments.id','=','seal_appointments.compartment_id').on('seal_compartments.tenant_id','=',request.user.tenant_id))
          .leftJoin('seal_consignments',join=>join.onRef('seal_consignments.id','=','seal_appointments.consignment_id').on('seal_consignments.tenant_id','=',request.user.tenant_id))
          .selectAll('seal_appointments').select(['seal_compartments.name as compartment_name','seal_consignments.transport_doc_number as consignment_ref'])
          .where('seal_appointments.tenant_id','=',request.user.tenant_id);
        if(params.compartment_id)q=q.where('seal_appointments.compartment_id','=',params.compartment_id);
        if(params.from)q=q.where('seal_appointments.scheduled_at','>=',new Date(params.from));
        if(params.to)q=q.where('seal_appointments.scheduled_at','<',new Date(params.to));
        return q.orderBy('seal_appointments.scheduled_at','asc').execute();
      });
    }catch(e:any){return reply.code(400).send({error:e.message});}
  });

  fastify.post('/appointments',async(request:any,reply)=>{
    const parsed=appointmentCreateSchema.safeParse(request.body);
    if(!parsed.success)return reply.code(400).send({error:parsed.error.issues.map(i=>i.message).join(' ')});
    const body=parsed.data;
    return withTenant(request.user.tenant_id,async trx=>{
      const warehouse=await trx.selectFrom('seal_compartments').select('id').where('tenant_id','=',request.user.tenant_id).where('id','=',body.compartmentId).executeTakeFirst();
      if(!warehouse)return reply.code(404).send({error:'Warehouse not found.'});
      if(body.consignmentId&&!await trx.selectFrom('seal_consignments').select('id').where('tenant_id','=',request.user.tenant_id).where('compartment_id','=',body.compartmentId).where('id','=',body.consignmentId).executeTakeFirst())return reply.code(404).send({error:'Consignment not found in this warehouse.'});
      return trx.insertInto('seal_appointments').values({tenant_id:request.user.tenant_id,compartment_id:body.compartmentId,consignment_id:body.consignmentId??null,appointment_type:body.appointmentType,
        scheduled_at:new Date(body.scheduledAt),reference:body.reference??null,vehicle_plate:body.vehiclePlate??null,driver_name:body.driverName??null,notes:body.notes??null}).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.get('/appointments/:id',async(request:any,reply)=>withTenant(request.user.tenant_id,async trx=>{
    const row=await trx.selectFrom('seal_appointments').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',request.params.id).executeTakeFirst();
    return row??reply.code(404).send({error:'Appointment not found.'});
  }));

  fastify.patch('/appointments/:id',async(request:any,reply)=>{
    const parsed=appointmentPatchSchema.safeParse(request.body);
    if(!parsed.success)return reply.code(400).send({error:parsed.error.issues.map(i=>i.message).join(' ')});
    const body=parsed.data;
    return withTenant(request.user.tenant_id,async trx=>{
      const row=await trx.selectFrom('seal_appointments').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',request.params.id).forUpdate().executeTakeFirst();
      if(!row)return reply.code(404).send({error:'Appointment not found.'});
      const transitions:Record<string,string[]>={SCHEDULED:['CHECKED_IN','CANCELLED','NO_SHOW'],CHECKED_IN:['AT_DOCK','COMPLETED','CANCELLED'],AT_DOCK:['COMPLETED','CANCELLED']};
      if(body.status&&body.status!==row.status&&!transitions[row.status]?.includes(body.status))return reply.code(409).send({error:`Cannot change ${row.status} to ${body.status}.`});
      if(body.scheduledAt&&['COMPLETED','CANCELLED','NO_SHOW'].includes(row.status))return reply.code(409).send({error:'Create a new appointment to reschedule a closed visit.'});
      // A linked visit's planned time belongs to its dock booking (HuduFreight dock schedule).
      if(body.scheduledAt&&row.dock_appointment_id)return reply.code(409).send({error:'This visit is linked to a dock booking; move the booking in the dock schedule instead.'});
      // Physical status changes are gate events (time, actor, door), never a bare status flip.
      const physical:Record<string,'arrive'|'dock'|'depart'|'no_show'>={CHECKED_IN:'arrive',AT_DOCK:'dock',COMPLETED:'depart',NO_SHOW:'no_show'};
      if(body.status&&body.status!==row.status&&physical[body.status]){
        try{
          // The status-only flow goes straight from at-dock to completed: leaving the door is recorded first, at the same moment.
          if(physical[body.status]==='depart'&&row.docked_at&&!row.undocked_at)await recordGateEvent(trx as any,request.user.tenant_id,request.user.sub,row.id,{event:'undock'});
          await recordGateEvent(trx as any,request.user.tenant_id,request.user.sub,row.id,{event:physical[body.status],allowUnknownDoor:true});}
        catch(err:any){if(err instanceof DockError)return reply.code(err.statusCode).send({error:err.message});throw err;}
        delete (body as any).status;
      }
      if(body.consignmentId&&!await trx.selectFrom('seal_consignments').select('id').where('tenant_id','=',request.user.tenant_id).where('compartment_id','=',row.compartment_id).where('id','=',body.consignmentId).executeTakeFirst())return reply.code(404).send({error:'Consignment not found in this warehouse.'});
      const patch:Record<string,unknown>={};
      for(const [field,column]of Object.entries({status:'status',appointmentType:'appointment_type',reference:'reference',consignmentId:'consignment_id',vehiclePlate:'vehicle_plate',driverName:'driver_name',notes:'notes'}))if(body[field as keyof typeof body]!==undefined)patch[column]=body[field as keyof typeof body];
      if(body.scheduledAt)patch.scheduled_at=new Date(body.scheduledAt);
      if(!Object.keys(patch).length)return trx.selectFrom('seal_appointments').selectAll().where('tenant_id','=',request.user.tenant_id).where('id','=',row.id).executeTakeFirstOrThrow();
      return trx.updateTable('seal_appointments').set(patch).where('tenant_id','=',request.user.tenant_id).where('id','=',row.id).returningAll().executeTakeFirstOrThrow();
    });
  });

  // ── Analytics ────────────────────────────────────────────────────────────
  // /metrics (line ~337) is the per-compartment heat-grid route. This endpoint
  // is the platform-wide warehouse health summary for the Analytics page.
  fastify.get('/analytics', async (request: any, reply) => {
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const tid = request.user.tenant_id;

        const [
          lotsResult, consignmentsResult, examsResult, transfersResult,
          expiredResult, nearExpiryResult,
        ] = await Promise.all([
          trx.selectFrom('seal_lots').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid).executeTakeFirst(),
          trx.selectFrom('seal_consignments').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid).executeTakeFirst(),
          trx.selectFrom('seal_examinations').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid).where('status', 'not in', ['COMPLETED','WAIVED']).executeTakeFirst(),
          trx.selectFrom('seal_stock_transfers').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid).where('status', 'not in', ['COMPLETED','CANCELLED']).executeTakeFirst(),
          // Lots past expiry
          trx.selectFrom('seal_lots').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid)
            .where('expires_on', '<', new Date().toISOString().slice(0, 10))
            .executeTakeFirst(),
          // Lots expiring in ≤30 days
          trx.selectFrom('seal_lots').select(trx.fn.count<string>('id').as('total'))
            .where('tenant_id', '=', tid)
            .where('expires_on', '>=', new Date().toISOString().slice(0, 10))
            .where('expires_on', '<=', new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
            .executeTakeFirst(),
        ]);

        // Movement activity last 30 days
        const movementsActivity = await trx
          .selectFrom('seal_movements')
          .select([
            sql<string>`DATE(occurred_at)`.as('date'),
            trx.fn.count<string>('id').as('count'),
          ])
          .where('tenant_id', '=', tid)
          .where('occurred_at', '>=', new Date(Date.now() - 30 * 86400000))
          .groupBy(sql`DATE(occurred_at)`)
          .orderBy('date', 'asc')
          .execute();

        // Lot status breakdown
        const statusBreakdown = await trx
          .selectFrom('seal_lots')
          .select(['customs_status', trx.fn.count<string>('id').as('count')])
          .where('tenant_id', '=', tid)
          .groupBy('customs_status')
          .orderBy('count', 'desc')
          .execute();

        return {
          totals: {
            lots:          parseInt(lotsResult?.total         ?? '0'),
            consignments:  parseInt(consignmentsResult?.total ?? '0'),
            pendingExams:  parseInt(examsResult?.total        ?? '0'),
            activeTransfers: parseInt(transfersResult?.total  ?? '0'),
            expiredLots:   parseInt(expiredResult?.total      ?? '0'),
            nearExpiryLots: parseInt(nearExpiryResult?.total  ?? '0'),
          },
          movementsActivity,
          statusBreakdown,
        };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  // ── Cycle Counts ─────────────────────────────────────────────────────────
  await registerSealCounts(fastify);

  fastify.get('/stock-transfers', async (request: any, reply) => {
    const { status, compartment_id } = request.query as { status?: string; compartment_id?: string };
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        let q = trx.selectFrom('seal_stock_transfers')
          .leftJoin('users', join => join
            .onRef('users.id', '=', 'seal_stock_transfers.requested_by')
            .on('users.tenant_id', '=', request.user.tenant_id))
          .selectAll('seal_stock_transfers')
          .select('users.name as requested_by_name')
          .where('seal_stock_transfers.tenant_id', '=', request.user.tenant_id)
          .orderBy('seal_stock_transfers.created_at', 'desc');
        if (status) q = q.where('seal_stock_transfers.status', '=', status);
        if (compartment_id) {
          q = q.where(eb => eb.or([
            eb('seal_stock_transfers.from_compartment_id', '=', compartment_id),
            eb('seal_stock_transfers.to_compartment_id', '=', compartment_id),
          ]));
        }
        return q.execute();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.post('/stock-transfers', async (request: any, reply) => {
    const b = request.body as {
      fromCompartmentId?: string;
      toCompartmentId?: string;
      fromZone?: string;
      toZone?: string;
      expectedAt?: string;
      notes?: string;
      lines: Array<{ lotId: string; qtyRequested: number; notes?: string }>;
    };
    if (!Array.isArray(b.lines) || b.lines.length === 0) {
      return reply.status(400).send({ error: 'At least one transfer line is required.' });
    }
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        if (!b.fromCompartmentId || !b.toCompartmentId) throw new Error('Choose source and destination warehouses.');
        const warehouses = await trx.selectFrom('seal_compartments').select('id').where('tenant_id', '=', request.user.tenant_id)
          .where('id', 'in', [b.fromCompartmentId, b.toCompartmentId]).execute();
        if (![b.fromCompartmentId, b.toCompartmentId].every(id => warehouses.some(w => w.id === id))) throw new Error('Warehouse not found.');
        if (new Set(b.lines.map(l => l.lotId)).size !== b.lines.length) throw new Error('Each lot can appear only once.');
        for (const line of b.lines) {
          const lot = await trx.selectFrom('seal_lots').select(['id', 'compartment_id', 'qty_on_hand', 'qty_allocated'])
            .where('tenant_id', '=', request.user.tenant_id).where('id', '=', line.lotId).executeTakeFirst();
          if (!lot || lot.compartment_id !== b.fromCompartmentId) throw new Error('Lot not found in the source warehouse.');
          if (!Number.isFinite(line.qtyRequested) || line.qtyRequested <= 0 || line.qtyRequested !== Number(lot.qty_on_hand)) throw new Error('Transfers move whole lots. Requested quantity must equal the current on-hand quantity.');
          if (Number(lot.qty_allocated) > 0) throw new Error('Allocated lots cannot be transferred.');
        }
        const { randomUUID } = await import('crypto');
        const id = randomUUID() as string;
        const year = new Date().getFullYear();
        const seq = Math.floor(Math.random() * 90000) + 10000;
        const ref = `TRF-${year}-${seq}`;
        const transfer = await trx.insertInto('seal_stock_transfers').values({
          id,
          tenant_id: request.user.tenant_id,
          transfer_ref: ref,
          status: 'PENDING_APPROVAL',
          from_compartment_id: b.fromCompartmentId ?? null,
          to_compartment_id: b.toCompartmentId ?? null,
          from_zone: b.fromZone ?? null,
          to_zone: b.toZone ?? null,
          requested_by: request.user.sub,
          expected_at: b.expectedAt ? new Date(b.expectedAt) : null,
          notes: b.notes ?? null,
        }).returningAll().executeTakeFirstOrThrow();
        const lines = await trx.insertInto('seal_transfer_lines').values(
          b.lines.map(l => ({
            id: randomUUID() as string,
            transfer_id: id,
            lot_id: l.lotId,
            qty_requested: String(l.qtyRequested),
            notes: l.notes ?? null,
          }))
        ).returningAll().execute();
        return { ...transfer, lines };
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

  fastify.get('/stock-transfers/:id', async (request: any, reply) => {
    const { id } = request.params as { id: string };
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const transfer = await trx.selectFrom('seal_stock_transfers').selectAll()
          .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
          .executeTakeFirstOrThrow();
        const lines = await trx.selectFrom('seal_transfer_lines')
          .selectAll().where('transfer_id', '=', id).execute();
        const lotIds = lines.map(l => l.lot_id);
        const lots = lotIds.length > 0
          ? await trx.selectFrom('seal_lots').selectAll().where('tenant_id', '=', request.user.tenant_id).where('id', 'in', lotIds).execute()
          : [];
        const lotsById = Object.fromEntries(lots.map(l => [l.id, l]));
        // Names for the people and facilities, so the page never shows raw ids.
        const userIds = [transfer.requested_by, transfer.approved_by, transfer.executed_by].filter(Boolean) as string[];
        const users = userIds.length ? await trx.selectFrom('users').select(['id', 'name']).where('tenant_id', '=', request.user.tenant_id).where('id', 'in', userIds).execute() : [];
        const compIds = [transfer.from_compartment_id, transfer.to_compartment_id].filter(Boolean) as string[];
        const comps = compIds.length ? await trx.selectFrom('seal_compartments').select(['id', 'name']).where('tenant_id', '=', request.user.tenant_id).where('id', 'in', compIds).execute() : [];
        const userName = (uid: string | null) => users.find(u => u.id === uid)?.name ?? null;
        const compName = (cid: string | null) => comps.find(c => c.id === cid)?.name ?? null;
        return {
          ...transfer,
          requested_by_name: userName(transfer.requested_by), approved_by_name: userName(transfer.approved_by), executed_by_name: userName(transfer.executed_by),
          from_compartment_name: compName(transfer.from_compartment_id), to_compartment_name: compName(transfer.to_compartment_id),
          lines: lines.map(l => ({ ...l, lot: lotsById[l.lot_id] ?? null })),
        };
      });
    } catch (err: any) {
      return reply.status(404).send({ error: 'Transfer not found.' });
    }
  });

  fastify.patch('/stock-transfers/:id', async (request: any, reply) => {
    const { id } = request.params as { id: string };
    const { action } = request.body as { action: 'approve' | 'execute' | 'cancel' };
    try {
      return await withTenant(request.user.tenant_id, async trx => {
        const transfer = await trx.selectFrom('seal_stock_transfers').selectAll()
          .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
          .forUpdate().executeTakeFirstOrThrow();
        let newStatus = transfer.status;
        const updates: Record<string, unknown> = {};
        if (action === 'approve' && ['DRAFT', 'PENDING_APPROVAL'].includes(transfer.status)) {
          newStatus = 'APPROVED';
          updates.approved_by = request.user.sub;
          updates.approved_at = new Date();
        } else if (action === 'execute' && ['APPROVED', 'IN_PROGRESS'].includes(transfer.status as string)) {
          if (!transfer.to_compartment_id) throw new Error('Destination warehouse is required.');
          let targetLocation: string | null = null;
          if (transfer.to_zone) {
            const zone = await trx.selectFrom('seal_zones').select('id').where('tenant_id', '=', request.user.tenant_id)
              .where('compartment_id', '=', transfer.to_compartment_id).where('code', '=', transfer.to_zone).executeTakeFirst();
            if (!zone) throw new Error('Destination zone code not found.');
            const location = await trx.selectFrom('seal_locations').select('id').where('tenant_id', '=', request.user.tenant_id).where('zone_id', '=', zone.id).orderBy('code').executeTakeFirst();
            if (!location) throw new Error('Destination zone has no locations.');
            targetLocation = location.id;
          }
          const lines = await trx.selectFrom('seal_transfer_lines').innerJoin('seal_lots', 'seal_lots.id', 'seal_transfer_lines.lot_id')
            .select(['seal_transfer_lines.id', 'seal_transfer_lines.lot_id', 'seal_transfer_lines.qty_requested', 'seal_lots.qty_on_hand', 'seal_lots.qty_allocated', 'seal_lots.compartment_id'])
            .where('transfer_id', '=', transfer.id).where('seal_lots.tenant_id', '=', request.user.tenant_id).orderBy('seal_lots.id').forUpdate('seal_lots').execute();
          if (!lines.length) throw new Error('No transfer lines.');
          for (const line of lines) {
            if (line.compartment_id !== transfer.from_compartment_id || Number(line.qty_requested) !== Number(line.qty_on_hand) || Number(line.qty_allocated) > 0) throw new Error('Lot stock changed or is allocated. Cancel and create a fresh whole-lot transfer.');
            await SealService.recordMovement(trx, request.user.tenant_id, { actorId: request.user.sub, lotId: line.lot_id, movementType: 'transfer', qtyDelta: 0,
              toCompartmentId: transfer.to_compartment_id, toLocationId: targetLocation, reference: transfer.transfer_ref, reasonCode: 'WAREHOUSE_TRANSFER' });
            await trx.updateTable('seal_transfer_lines').set({ qty_actual: line.qty_requested }).where('id', '=', line.id).where('transfer_id', '=', transfer.id).execute();
          }
          newStatus = 'COMPLETED';
          updates.executed_by = request.user.sub;
          updates.executed_at = new Date();
        } else if (action === 'cancel' && !['COMPLETED', 'CANCELLED'].includes(transfer.status as string)) {
          newStatus = 'CANCELLED';
        } else {
          return reply.status(400).send({ error: `Cannot ${action} a transfer in status ${transfer.status}.` });
        }
        updates.status = newStatus;
        updates.updated_at = new Date();
        return trx.updateTable('seal_stock_transfers').set(updates)
          .where('tenant_id', '=', request.user.tenant_id).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      });
    } catch (err: any) {
      return sendSealError(reply, err);
    }
  });

}
