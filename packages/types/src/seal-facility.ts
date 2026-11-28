/**
 * SEAL facility profiles: what kind of place a warehouse or yard is, and what
 * it is licensed to do. Shared by the API (which enforces it) and the web app
 * (which only offers what applies).
 *
 * A facility has ONE licence category (`warehouse_type`) and a SET of
 * functions. The category says who licenses it and whether customs controls
 * it; the functions say which operations are allowed there. Combinations such
 * as "ICD with a CFS" are an ICD with stuffing/destuffing switched on, not a
 * separate type.
 *
 * Sources the defaults and limits come from:
 * - Tanzania, SUMATRA (now TASAC) Dry Port Regulations 2016 (GN 198): two
 *   dry-port licence categories, Inland Clearance Depot and Empty Container
 *   Depot (reg 6); the operations each may perform (reg 7); operate within
 *   approved holding capacity (reg 15(1)(l)); an ICD also needs a customs
 *   licence under EACCMA (reg 12(2)(a)), an ECD does not.
 * - Kenya, Merchant Shipping (Maritime Service Providers) Regulations 2011,
 *   First Schedule paras 3 and 5: CFS services and empty container depot
 *   services, including daily container-movement reports to shipping lines.
 * - EAC Customs Management Act 2004 s.57 and URA Warehousing Manual (2022):
 *   bonded warehouse categories, six months' warehousing plus three months'
 *   re-warehousing, then auction; transit sheds are not under the warehousing
 *   regime; EACCMR reg 64 goods that cannot be warehoused.
 */

export const SEAL_FACILITY_TYPES = [
  // Customs-controlled: goods under bond
  'public_bonded', 'private_bonded', 'motor_vehicle_bond', 'manufacture_under_bond',
  'free_zone', 'duty_free_retail', 'excise',
  // Customs-controlled: container and cargo facilities
  'icd', 'cfs', 'virtual_icd', 'transit_shed',
  // Not customs-controlled
  'ecd', 'container_yard', 'open_yard',
  'standard_warehouse', 'sorting_centre', 'fulfillment_centre',
] as const;
export type SealFacilityType = typeof SEAL_FACILITY_TYPES[number];

export const SEAL_FACILITY_FUNCTIONS = [
  'goods_storage',        // goods kept as lots on floor, racks or yard locations
  'bonded_storage',       // goods kept duty-suspended under the warehousing regime
  'temporary_storage',    // uncleared import cargo awaiting a customs entry
  'customs_examination',  // customs examines cargo on site
  'laden_containers',     // receive, store and deliver full containers
  'empty_containers',     // receive, store and issue empties for shipping lines
  'destuffing',           // strip import cargo out of containers
  'stuffing',             // load export cargo into containers
  'vehicle_storage',      // motor vehicles / Ro-Ro units
  'container_repair',     // inspection, damage estimates and repair of boxes
  'dangerous_goods',      // licensed to hold IMDG dangerous goods
] as const;
export type SealFacilityFunction = typeof SEAL_FACILITY_FUNCTIONS[number];

export type SealCustodyScope = 'common_user' | 'own_goods';

export interface SealFacilityTypeInfo {
  label: string;
  short: string;
  group: 'Bonded warehouses' | 'Customs container facilities' | 'Container yards' | 'General warehouses and yards';
  customsControlled: boolean;
  /** Functions switched on when the type is chosen. */
  defaults: SealFacilityFunction[];
  /** Functions this type may never carry. */
  forbidden?: SealFacilityFunction[];
  custody: SealCustodyScope;
  /** One line for the type picker. */
  hint: string;
  /** Licences the operator usually holds; drives the licence checklist. */
  licences: string[];
}

const CUSTOMS_ONLY: SealFacilityFunction[] = ['bonded_storage', 'temporary_storage', 'customs_examination'];

export const SEAL_FACILITY_TYPE_INFO: Record<SealFacilityType, SealFacilityTypeInfo> = {
  public_bonded: {
    label: 'Public bonded warehouse', short: 'Public bond', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage', 'customs_examination'], custody: 'common_user',
    hint: 'Any importer’s goods, held duty-suspended for up to 6 months plus 3 months re-warehousing.',
    licences: ['Customs bonded warehouse licence'],
  },
  private_bonded: {
    label: 'Private bonded warehouse', short: 'Private bond', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage', 'customs_examination'], custody: 'own_goods',
    hint: 'Only the warehouse keeper’s own goods, duty-suspended.',
    licences: ['Customs bonded warehouse licence'],
  },
  motor_vehicle_bond: {
    label: 'Motor vehicle bond (car bond)', short: 'Car bond', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['vehicle_storage', 'bonded_storage', 'customs_examination'], custody: 'common_user',
    hint: 'Uncustomed motor vehicles. Switch custody to own goods for a dealer’s private car bond.',
    licences: ['Customs bonded warehouse licence (motor vehicles)'],
  },
  manufacture_under_bond: {
    label: 'Manufacture under bond', short: 'MUB', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage'], custody: 'own_goods',
    hint: 'Duty-suspended raw materials used by a licensed bonded factory.',
    licences: ['Manufacture under bond licence'],
  },
  free_zone: {
    label: 'Free zone / EPZ warehouse', short: 'Free zone', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage'], custody: 'own_goods',
    hint: 'Goods inside a free or export processing zone.',
    licences: ['Free zone / EPZ licence'],
  },
  duty_free_retail: {
    label: 'Duty-free shop warehouse', short: 'Duty free', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage'], custody: 'own_goods',
    hint: 'Stock sold to departing travellers.',
    licences: ['Duty-free shop licence'],
  },
  excise: {
    label: 'Excise warehouse', short: 'Excise', group: 'Bonded warehouses', customsControlled: true,
    defaults: ['goods_storage', 'bonded_storage'], custody: 'own_goods',
    hint: 'Excisable goods held before excise duty is paid.',
    licences: ['Excise licence'],
  },
  icd: {
    label: 'Inland Clearance/Container Depot (ICD)', short: 'ICD', group: 'Customs container facilities', customsControlled: true,
    defaults: ['laden_containers', 'empty_containers', 'temporary_storage', 'customs_examination', 'destuffing', 'stuffing', 'goods_storage'],
    custody: 'common_user',
    hint: 'Port-extension or shipper-nominated depot. Switch off stuffing/destuffing if there is no CFS on site.',
    licences: ['Customs ICD licence', 'Dry port licence (ICD)'],
  },
  cfs: {
    label: 'Container Freight Station (CFS)', short: 'CFS', group: 'Customs container facilities', customsControlled: true,
    defaults: ['laden_containers', 'destuffing', 'stuffing', 'goods_storage', 'temporary_storage', 'customs_examination'],
    custody: 'common_user',
    hint: 'Strips and stuffs containers and holds the cargo until customs releases it.',
    licences: ['Customs CFS licence', 'Maritime service provider / dry port licence'],
  },
  virtual_icd: {
    label: 'Virtual ICD (inland clearance at premises)', short: 'Virtual ICD', group: 'Customs container facilities', customsControlled: true,
    defaults: ['laden_containers', 'destuffing', 'goods_storage', 'temporary_storage', 'customs_examination'], custody: 'own_goods',
    hint: 'Containers cleared and stripped at the importer’s own premises.',
    licences: ['Customs approval for clearance at premises'],
  },
  transit_shed: {
    label: 'Transit shed', short: 'Transit shed', group: 'Customs container facilities', customsControlled: true,
    defaults: ['goods_storage', 'temporary_storage', 'customs_examination'], forbidden: ['bonded_storage'],
    custody: 'common_user',
    hint: 'Uncleared cargo waiting for entry. Not a bonded warehouse.',
    licences: ['Customs transit shed licence'],
  },
  ecd: {
    label: 'Empty Container Depot (ECD)', short: 'ECD', group: 'Container yards', customsControlled: false,
    defaults: ['empty_containers', 'container_repair'], forbidden: ['laden_containers', 'destuffing', ...CUSTOMS_ONLY],
    custody: 'common_user',
    hint: 'Holds, inspects, repairs and issues empty boxes for shipping lines, and reports stock to them.',
    licences: ['Dry port licence (ECD)'],
  },
  container_yard: {
    label: 'Container yard (non-bonded)', short: 'Container yard', group: 'Container yards', customsControlled: false,
    defaults: ['laden_containers', 'empty_containers'], custody: 'common_user',
    hint: 'Domestic or already-cleared containers, chassis parking and staging.',
    licences: ['Business licence'],
  },
  open_yard: {
    label: 'Open storage yard', short: 'Open yard', group: 'General warehouses and yards', customsControlled: false,
    defaults: ['goods_storage', 'vehicle_storage'], custody: 'common_user',
    hint: 'Steel, machinery, vehicles and other cargo stored in the open.',
    licences: ['Business licence'],
  },
  standard_warehouse: {
    label: 'General warehouse', short: 'Warehouse', group: 'General warehouses and yards', customsControlled: false,
    defaults: ['goods_storage', 'destuffing'], custody: 'common_user',
    hint: 'Duty-paid or local goods, including boxes stripped at the dock.',
    licences: ['Business licence'],
  },
  sorting_centre: {
    label: 'Sorting centre', short: 'Sorting', group: 'General warehouses and yards', customsControlled: false,
    defaults: ['goods_storage'], custody: 'common_user',
    hint: 'Parcels sorted to destination lanes.',
    licences: ['Business licence'],
  },
  fulfillment_centre: {
    label: 'Fulfilment centre', short: 'Fulfilment', group: 'General warehouses and yards', customsControlled: false,
    defaults: ['goods_storage', 'destuffing'], custody: 'common_user',
    hint: 'Pick, pack and ship orders.',
    licences: ['Business licence'],
  },
};

export const SEAL_FACILITY_FUNCTION_INFO: Record<SealFacilityFunction, { label: string; hint: string }> = {
  goods_storage: { label: 'Goods storage', hint: 'Lots on floor, racks or yard locations' },
  bonded_storage: { label: 'Bonded storage', hint: 'Duty-suspended goods under the warehousing regime' },
  temporary_storage: { label: 'Uncleared cargo', hint: 'Import cargo held until a customs entry is lodged' },
  customs_examination: { label: 'Customs examination', hint: 'Officers examine cargo on site' },
  laden_containers: { label: 'Full containers', hint: 'Receive, store and deliver laden boxes' },
  empty_containers: { label: 'Empty containers', hint: 'Hold and issue empties for shipping lines' },
  destuffing: { label: 'Destuffing', hint: 'Strip import cargo out of containers' },
  stuffing: { label: 'Stuffing', hint: 'Load export cargo into containers' },
  vehicle_storage: { label: 'Vehicles', hint: 'Motor vehicles and Ro-Ro units' },
  container_repair: { label: 'Inspection and repair', hint: 'Survey, damage estimates and box repair' },
  dangerous_goods: { label: 'Dangerous goods', hint: 'Licensed to hold IMDG cargo' },
};

/** Statutory or customary time limits, in days. Facilities can override them. */
export const SEAL_FACILITY_LIMIT_DEFAULTS = {
  /** EACCMA s.57: six months from the date warehoused. */
  warehousingPeriodDays: 180,
  /** EACCMA s.57: one further period of three months with written permission. */
  rewarehousePeriodDays: 90,
  /** EACCMA: cargo not entered within 21 days goes to a customs warehouse. */
  temporaryStorageDays: 21,
} as const;

export function sealFacilityInfo(type: string): SealFacilityTypeInfo {
  return SEAL_FACILITY_TYPE_INFO[type as SealFacilityType] ?? SEAL_FACILITY_TYPE_INFO.standard_warehouse;
}

export function isCustomsControlledFacility(type: string): boolean {
  return sealFacilityInfo(type).customsControlled;
}

/** The functions a facility effectively has: what was saved, else the type's defaults. */
export function sealFacilityFunctions(type: string, saved?: readonly string[] | null): SealFacilityFunction[] {
  const list = saved && saved.length ? saved : sealFacilityInfo(type).defaults;
  return list.filter((f): f is SealFacilityFunction => (SEAL_FACILITY_FUNCTIONS as readonly string[]).includes(f));
}

/** Returns the problem with a function set for a type, or null when it is valid. */
export function sealFacilityFunctionProblem(type: string, functions: readonly string[]): string | null {
  const info = sealFacilityInfo(type);
  if (!functions.length) return 'Choose at least one function for this facility.';
  const unknown = functions.filter(f => !(SEAL_FACILITY_FUNCTIONS as readonly string[]).includes(f));
  if (unknown.length) return `Unknown function: ${unknown.join(', ')}.`;
  if (!info.customsControlled) {
    const customs = functions.filter(f => CUSTOMS_ONLY.includes(f as SealFacilityFunction));
    if (customs.length) return `${info.label} is not under customs control, so it cannot have ${customs.map(f => SEAL_FACILITY_FUNCTION_INFO[f as SealFacilityFunction].label.toLowerCase()).join(' or ')}.`;
  }
  const forbidden = functions.filter(f => info.forbidden?.includes(f as SealFacilityFunction));
  if (forbidden.length) return `${info.label} cannot have ${forbidden.map(f => SEAL_FACILITY_FUNCTION_INFO[f as SealFacilityFunction].label.toLowerCase()).join(' or ')}.`;
  if (functions.includes('destuffing') && !functions.includes('goods_storage')) return 'Destuffing needs goods storage for the cargo that comes out of the box.';
  return null;
}

/** HS prefixes EACCMR reg 64 says cannot be warehoused (arms, ammunition, explosives, fireworks). */
export const SEAL_NON_WAREHOUSABLE_HS: { prefix: string; label: string }[] = [
  { prefix: '93', label: 'arms and ammunition' },
  { prefix: '3601', label: 'propellent powders' },
  { prefix: '3602', label: 'prepared explosives' },
  { prefix: '3603', label: 'detonators and fuses' },
  { prefix: '3604', label: 'fireworks' },
];

export function sealNonWarehousableReason(hsCode?: string | null): string | null {
  const hs = (hsCode ?? '').replace(/\D/g, '');
  if (!hs) return null;
  const hit = SEAL_NON_WAREHOUSABLE_HS.find(h => hs.startsWith(h.prefix));
  return hit ? `HS ${hsCode} is ${hit.label}, which cannot be warehoused (EACCMR reg 64).` : null;
}

export const SEAL_LICENCE_AUTHORITIES = ['TRA', 'TASAC', 'KRA', 'KPA', 'KMA', 'URA', 'RRA', 'ZRA', 'Fire and rescue', 'OSHA', 'Environment', 'Local authority', 'Other'] as const;
