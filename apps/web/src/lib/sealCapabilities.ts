/**
 * Capability flags for SEAL facilities.
 *
 * What a facility is and may do comes from the shared catalogue in
 * @hudumika/types (seal-facility.ts): a licence category (`warehouse_type`)
 * plus the functions it is licensed for. The API enforces those rules; these
 * flags only decide what the UI offers, so a general warehouse never shows
 * bond headroom and an ECD never shows destuffing.
 */
import {
  SEAL_FACILITY_TYPES, SEAL_FACILITY_TYPE_INFO, sealFacilityInfo, sealFacilityFunctions,
  type SealFacilityType, type SealFacilityFunction,
} from '@hudumika/types';

export type WarehouseType = SealFacilityType;
export const WAREHOUSE_TYPES = SEAL_FACILITY_TYPES;

/** Human-readable label for each facility type, used in selects and badges. */
export const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, string> = Object.fromEntries(
  SEAL_FACILITY_TYPES.map(t => [t, SEAL_FACILITY_TYPE_INFO[t].label]),
) as Record<WarehouseType, string>;

/** Types with no customs overlay and full product-catalogue linkage. */
export const STANDARD_TYPES = new Set<WarehouseType>(
  SEAL_FACILITY_TYPES.filter(t => !SEAL_FACILITY_TYPE_INFO[t].customsControlled),
);

export interface SealCapabilities {
  /** Show ex-warehouse entries, customs status progression, bond headroom. */
  customs: boolean;
  /** Show guarantees and the bond headroom check at receive time. */
  guarantees: boolean;
  /** Show examinations. */
  examinations: boolean;
  /** Show DG fields on lot forms. */
  dangerousGoods: boolean;
  /** Link lots to catalogue SKUs. */
  productLink: boolean;
  /** Show POS / FinOps / BOM stock-deduction integration settings. */
  integrations: boolean;
  /** The facility handles containers at all (gate, yard slots, yard moves). */
  containers: boolean;
  /** The facility holds empties for shipping lines (ECD stock report). */
  emptyDepot: boolean;
  /** Cargo can be stripped out of containers here. */
  destuffing: boolean;
  /** Goods are stored as lots here. */
  goods: boolean;
}

export interface FacilityLike { warehouse_type: string; functions?: string[] | null }

export function facilityFunctions(f: FacilityLike): SealFacilityFunction[] {
  return sealFacilityFunctions(f.warehouse_type, f.functions);
}

/** Capability flags for one facility. Accepts a type string for older callers. */
export function getSealCapabilities(facility: string | FacilityLike): SealCapabilities {
  const f: FacilityLike = typeof facility === 'string' ? { warehouse_type: facility } : facility;
  const info = sealFacilityInfo(f.warehouse_type);
  const fn = new Set(facilityFunctions(f));
  const bonded = info.customsControlled;
  return {
    customs: bonded,
    guarantees: bonded && fn.has('bonded_storage'),
    examinations: bonded && fn.has('customs_examination'),
    dangerousGoods: true,
    productLink: !bonded,
    integrations: !bonded,
    containers: fn.has('laden_containers') || fn.has('empty_containers') || fn.has('destuffing'),
    emptyDepot: fn.has('empty_containers'),
    destuffing: fn.has('destuffing'),
    goods: fn.has('goods_storage') || fn.has('vehicle_storage'),
  };
}

/**
 * The union of capabilities across a tenant's facilities, used by the shell
 * to decide which nav sections to show.
 */
export function getTenantSealCapabilities(facilities: (string | FacilityLike)[]): SealCapabilities {
  const caps = facilities.map(getSealCapabilities);
  const any = (k: keyof SealCapabilities) => caps.some(c => c[k]);
  return {
    customs: any('customs'), guarantees: any('guarantees'), examinations: any('examinations'),
    dangerousGoods: true, productLink: any('productLink'), integrations: any('integrations'),
    containers: any('containers'), emptyDepot: any('emptyDepot'), destuffing: any('destuffing'), goods: any('goods'),
  };
}
