import { TRUST_LEVELS, type CanonicalAssetPassport, type TrustLevel } from '@gulax/contracts';

/**
 * The passport as the mobile screens use it.
 *
 * Hudumika's GET /v1/gulax/assets/:id returns the raw asset row (snake_case: meter_type,
 * current_meter, permanent_code…). The app used to store that row as a camelCase
 * CanonicalAssetPassport, so every field read undefined and meter readings fell back to
 * 'km' — wrong for assets metered in engine/flight hours or cycles (review 2026-12-12).
 *
 * Unknowns stay unknown: meterType is null when the API doesn't say (the screen then refuses
 * to queue a reading rather than guess), and highestTrustLevel is null unless the API sends one.
 */
export const METER_UNITS = ['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles'] as const;
export type MeterUnit = (typeof METER_UNITS)[number];

export type MobilePassport = Omit<CanonicalAssetPassport, 'meterType' | 'highestTrustLevel' | 'currentMeter'> & {
  meterType: MeterUnit | null;
  currentMeter: number | null;
  highestTrustLevel: TrustLevel | null;
  registration: string | null;
  serial: string | null;
};

const LIFECYCLE: Record<string, CanonicalAssetPassport['lifecycleStatus']> = {
  active: 'active',
  off_road: 'maintenance_hold',
  maintenance_hold: 'maintenance_hold',
  quarantined: 'quarantined',
  retired: 'retired',
  disposed: 'disposed',
};

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Map Hudumika's asset row (snake_case), or an already-canonical object (camelCase), to MobilePassport. */
export function toMobilePassport(row: Record<string, unknown>): MobilePassport {
  const pick = (snake: string, camel: string) => (row[snake] !== undefined ? row[snake] : row[camel]);
  const meter = str(pick('meter_type', 'meterType'));
  const trust = str(pick('highest_trust_level', 'highestTrustLevel'));
  const status = str(pick('status', 'lifecycleStatus')) ?? 'active';
  return {
    id: String(row.id),
    permanentCode: str(pick('permanent_code', 'permanentCode')) ?? '',
    industryKey: (str(pick('industry_key', 'industryKey')) ?? 'cars') as CanonicalAssetPassport['industryKey'],
    assetClass: str(pick('asset_class', 'assetClass')) ?? '',
    name: str(row.name) ?? '',
    make: str(row.make),
    model: str(row.model),
    year: num(row.year),
    meterType: meter && (METER_UNITS as readonly string[]).includes(meter) ? (meter as MeterUnit) : null,
    currentMeter: num(pick('current_meter', 'currentMeter')),
    lifecycleStatus: LIFECYCLE[status] ?? 'active',
    highestTrustLevel: trust && (TRUST_LEVELS as readonly string[]).includes(trust) ? (trust as TrustLevel) : null,
    hasActiveEncumbrance: Boolean(pick('has_active_encumbrance', 'hasActiveEncumbrance')),
    identifiers: Array.isArray(row.identifiers) ? (row.identifiers as CanonicalAssetPassport['identifiers']) : [],
    registration: str(pick('registration_or_hull', 'registration')) ?? str(row.vehicle_registration),
    serial: str(pick('serial_or_vin', 'serial')),
    version: num(row.version) ?? undefined,
    updatedAt: str(pick('updated_at', 'updatedAt')) ?? '',
  };
}

/** Human label for a meter unit ("engine hours"). */
export const meterLabel = (u: MeterUnit) => u.replace(/_/g, ' ');
