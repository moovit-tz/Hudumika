// HuduFreight operations: shared rules and response shapes for the dashboard, route planner,
// dock schedule and dispatch. Pure functions only; both apps import them.

/** Load utilisation is measured cargo weight ÷ rated payload. Unknown inputs are never 0%. */
export type CargoUtilisation =
  | { state: 'known'; pct: number; weightKg: number; capacityKg: number }
  | { state: 'missing_weight' | 'missing_capacity' | 'missing_both'; pct: null; weightKg: number | null; capacityKg: number | null };

export function cargoUtilisation(weightKg: number | null | undefined, capacityKg: number | null | undefined): CargoUtilisation {
  const w = weightKg == null || !Number.isFinite(Number(weightKg)) ? null : Number(weightKg);
  const c = capacityKg == null || !Number.isFinite(Number(capacityKg)) || Number(capacityKg) <= 0 ? null : Number(capacityKg);
  if (w == null && c == null) return { state: 'missing_both', pct: null, weightKg: null, capacityKg: null };
  if (w == null) return { state: 'missing_weight', pct: null, weightKg: null, capacityKg: c };
  if (c == null) return { state: 'missing_capacity', pct: null, weightKg: w, capacityKg: null };
  return { state: 'known', pct: Math.round((w / c) * 1000) / 10, weightKg: w, capacityKg: c };
}

/** One dashboard figure, with everything needed to interpret and verify it. */
export interface OpsMetric<T = number> {
  value: T | null;
  unit: string;
  /** Plain-language definition: which records, which period. */
  definition: string;
  /** Destination register with the SAME filter (relative app URL), or null if none. */
  drill: string | null;
  /** When the figure is "unavailable" rather than zero, why. */
  unavailable?: 'no_integration' | 'no_permission' | 'failed' | null;
}

export const TRIP_VIEWS = ['scheduled_today', 'awaiting_departure', 'in_progress', 'late', 'completed_today'] as const;
export type TripView = (typeof TRIP_VIEWS)[number];

export interface OpsSummary {
  asOf: string;
  timezone: string;
  localDate: string;
  scope: string;
  trips: Record<TripView, OpsMetric> & { onTimePct: OpsMetric };
  vehicles: {
    total: OpsMetric; moving: OpsMetric; stopped: OpsMetric; stale: OpsMetric; neverObserved: OpsMetric;
    lastObservationAt: string | null; freshMinutes: number; staleAfterMinutes: number;
  };
  docks: { appointmentsToday: OpsMetric; waiting: OpsMetric; atDock: OpsMetric; blockedDoors: OpsMetric; doorsConfigured: OpsMetric };
  maintenanceDue: OpsMetric;
  openAlerts: OpsMetric;
  fuel30d: { cost: number; litres: number; fills: number; currency: string | null; definition: string; drill: string };
  documentsExpiring: OpsMetric;
}

/** Telemetry freshness, shared by the dashboard figures and the vehicle register filter. */
export const TELEMETRY_FRESH_MINUTES = 15;
export const TELEMETRY_STALE_AFTER_MINUTES = 120;
export type TelemetryState = 'moving' | 'stopped' | 'stale' | 'none';
export function telemetryState(pos: { recorded_at: string | Date; speed?: number | null } | null | undefined, now = Date.now()): TelemetryState {
  if (!pos) return 'none';
  const age = (now - +new Date(pos.recorded_at)) / 60000;
  if (age > TELEMETRY_STALE_AFTER_MINUTES) return 'stale';
  if (age <= TELEMETRY_FRESH_MINUTES && Number(pos.speed ?? 0) > 3) return 'moving';
  return 'stopped';
}

// ── Dispatch ETA estimate ─────────────────────────────────────────────────────────────
// No live traffic and no road routing: distance is the straight line × a road factor, driven at a
// configured average speed, plus a fixed service time per stop. Every result says so.
export interface EtaAssumptions { averageSpeedKmh: number; roadFactor: number; serviceMinutes: number }
export interface EtaStopInput { id: string; latitude: number | null; longitude: number | null; windowStart: string | null; windowEnd: string | null }
export interface EtaStopResult { id: string; etaAt: string | null; legKm: number | null; lateMinutes: number | null; earlyMinutes: number | null; unknownReason: string | null }
export interface EtaRunResult {
  stops: EtaStopResult[]; totalKm: number | null; finishAt: string | null; returnAt: string | null; returnKm: number | null;
  missedWindows: number; anchor: { label: string; at: string }; assumptions: EtaAssumptions; method: string;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Estimated arrival at each remaining stop, in order, from an anchor (the vehicle's last fresh
 * position, the last completed stop, or the planned start). A stop without coordinates has no
 * estimate, and neither do the stops after it; a stop that arrives before its window waits.
 */
export function estimateRun(input: {
  anchor: { lat: number | null; lng: number | null; at: string; label: string };
  stops: EtaStopInput[]; depot?: { lat: number; lng: number } | null; assumptions: EtaAssumptions;
}): EtaRunResult {
  const { averageSpeedKmh, roadFactor, serviceMinutes } = input.assumptions;
  let pos = input.anchor.lat != null && input.anchor.lng != null ? { lat: input.anchor.lat, lng: input.anchor.lng } : null;
  let clock = +new Date(input.anchor.at);
  let total: number | null = 0, broken: string | null = pos ? null : 'No starting position recorded';
  let missed = 0;
  const out: EtaStopResult[] = [];
  for (const s of input.stops) {
    if (broken || s.latitude == null || s.longitude == null) {
      broken ??= `No coordinates for a stop before this one`;
      out.push({ id: s.id, etaAt: null, legKm: null, lateMinutes: null, earlyMinutes: null, unknownReason: s.latitude == null ? 'No coordinates for this stop' : broken });
      if (s.latitude == null) broken = 'No coordinates for an earlier stop';
      total = null; continue;
    }
    const km = haversineKm(pos!, { lat: s.latitude, lng: s.longitude }) * roadFactor;
    clock += (km / averageSpeedKmh) * 3600000;
    const arrive = clock;
    const ws = s.windowStart ? +new Date(s.windowStart) : null, we = s.windowEnd ? +new Date(s.windowEnd) : null;
    const early = ws != null && arrive < ws ? Math.round((ws - arrive) / 60000) : null;
    if (ws != null && arrive < ws) clock = ws;                       // waits for the window to open
    const late = we != null && arrive > we ? Math.round((arrive - we) / 60000) : null;
    if (late) missed++;
    out.push({ id: s.id, etaAt: new Date(arrive).toISOString(), legKm: Math.round(km * 10) / 10, lateMinutes: late, earlyMinutes: early, unknownReason: null });
    clock += serviceMinutes * 60000;
    if (total != null) total += km;
    pos = { lat: s.latitude, lng: s.longitude };
  }
  let returnAt: string | null = null, returnKm: number | null = null;
  if (!broken && pos && input.depot) {
    returnKm = Math.round(haversineKm(pos, input.depot) * roadFactor * 10) / 10;
    returnAt = new Date(clock + (returnKm / averageSpeedKmh) * 3600000).toISOString();
  }
  return {
    stops: out, totalKm: total == null ? null : Math.round(total * 10) / 10, finishAt: broken ? null : new Date(clock).toISOString(),
    returnAt, returnKm, missedWindows: missed, anchor: { label: input.anchor.label, at: input.anchor.at }, assumptions: input.assumptions,
    method: `Estimate: straight-line distance × ${roadFactor} at ${averageSpeedKmh} km/h, plus ${serviceMinutes} min per stop. No live traffic or road routing.`,
  };
}

export const FAILURE_REASONS = ['recipient_absent', 'refused', 'address_not_found', 'access_denied', 'damaged', 'closed', 'other'] as const;
export const FAILURE_REASON_LABELS: Record<(typeof FAILURE_REASONS)[number], string> = {
  recipient_absent: 'Recipient not available', refused: 'Refused by recipient', address_not_found: 'Address not found',
  access_denied: 'No access to the site', damaged: 'Goods damaged', closed: 'Premises closed', other: 'Other',
};

/** What a driver sees for one stop (same model for the driver link and the dispatcher's preview). */
export interface DriverStopView {
  id: string; sequence: number; kind: 'pickup' | 'drop'; address: string; contactName: string | null; contactPhone: string | null;
  windowStart: string | null; windowEnd: string | null; instructions: string | null; handling: string[]; podRequired: string;
  parcels: number | null; weightKg: number | null; reference: string | null; status: string; allowedActions: ('arrive' | 'deliver' | 'fail')[];
}
export interface DriverItineraryView {
  tripId: string; revision: number; publishedAt: string; latestRevision: number; isLatest: boolean;
  vehicle: string | null; driverName: string | null; timezone: string;
  nextStopId: string | null; stops: DriverStopView[]; acknowledgedAt: string | null; readOnly: boolean;
}
