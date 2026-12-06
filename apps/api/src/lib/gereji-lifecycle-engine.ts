/**
 * Pure domain calculation engines for Gereji Service-Centre & Asset-Lifecycle Platform.
 * Zero DB or HTTP dependencies so every invariant is deterministically unit-testable.
 */

export interface FuelLogEntry {
  logged_at: string | Date;
  meter_reading: number;
  litres: number;
  total_cost: number;
  full_tank: boolean;
  load_kw?: number | null;
  operating_hours_delta?: number | null;
}

export interface FuelPeriodSummary {
  distance_or_hours: number;
  litres: number;
  consumption_rate: number | null; // L/100km for road, L/hr for machinery/gen
  unit: 'L/100km' | 'L/hr';
  litres_per_kwh: number | null;
  incomplete_fills: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface FuelDeteriorationReport {
  baseline: FuelPeriodSummary;
  current: FuelPeriodSummary;
  change_percent: number | null;
  excess_litres: number;
  estimated_excess_cost: number;
  status: 'normal' | 'deterioration_observed' | 'insufficient_data';
  note: string;
}

export function computeFuelPeriod(
  entries: FuelLogEntry[],
  meterType: 'km' | 'miles' | 'engine_hours' | 'hydraulic_hours' | 'flight_hours' | 'cycles',
): FuelPeriodSummary {
  const unit: 'L/100km' | 'L/hr' = meterType === 'km' || meterType === 'miles' ? 'L/100km' : 'L/hr';
  const sorted = [...entries].sort((a, b) => new Date(a.logged_at).getTime() - new Date(b.logged_at).getTime());
  const incomplete_fills = sorted.filter((e) => !e.full_tank).length;

  if (sorted.length < 2 && unit === 'L/100km') {
    return {
      distance_or_hours: 0,
      litres: sorted.reduce((s, e) => s + Number(e.litres), 0),
      consumption_rate: null,
      unit,
      litres_per_kwh: null,
      incomplete_fills,
      confidence: 'low',
    };
  }

  let span = 0;
  let litres = 0;
  let totalKwh = 0;

  if (unit === 'L/100km') {
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    span = Math.max(0, Number(last.meter_reading) - Number(first.meter_reading));
    // Litres consumed across intervals after the baseline fill
    litres = sorted.slice(1).reduce((s, e) => s + Number(e.litres), 0);
  } else {
    span = sorted.reduce((s, e) => s + Number(e.operating_hours_delta ?? 0), 0);
    if (span === 0 && sorted.length >= 2) {
      span = Math.max(0, Number(sorted[sorted.length - 1].meter_reading) - Number(sorted[0].meter_reading));
    }
    litres = sorted.reduce((s, e) => s + Number(e.litres), 0);
    totalKwh = sorted.reduce(
      (s, e) => s + (e.load_kw && e.operating_hours_delta ? Number(e.load_kw) * Number(e.operating_hours_delta) : 0),
      0,
    );
  }

  const consumption_rate =
    span > 0
      ? Number((unit === 'L/100km' ? (litres / span) * 100 : litres / span).toFixed(2))
      : null;

  const litres_per_kwh = totalKwh > 0 ? Number((litres / totalKwh).toFixed(4)) : null;
  const confidence: 'high' | 'medium' | 'low' =
    span <= 0 ? 'low' : incomplete_fills === 0 ? 'high' : incomplete_fills <= 1 ? 'medium' : 'low';

  return {
    distance_or_hours: Number(span.toFixed(2)),
    litres: Number(litres.toFixed(2)),
    consumption_rate,
    unit,
    litres_per_kwh,
    incomplete_fills,
    confidence,
  };
}

export function compareFuelPeriods(
  baselineEntries: FuelLogEntry[],
  currentEntries: FuelLogEntry[],
  meterType: 'km' | 'miles' | 'engine_hours' | 'hydraulic_hours' | 'flight_hours' | 'cycles',
  avgUnitFuelPrice = 3200,
): FuelDeteriorationReport {
  const baseline = computeFuelPeriod(baselineEntries, meterType);
  const current = computeFuelPeriod(currentEntries, meterType);

  if (baseline.consumption_rate === null || current.consumption_rate === null || baseline.consumption_rate <= 0) {
    return {
      baseline,
      current,
      change_percent: null,
      excess_litres: 0,
      estimated_excess_cost: 0,
      status: 'insufficient_data',
      note: 'Insufficient comparable full-tank readings to evaluate deterioration.',
    };
  }

  const change_percent = Number(
    (((current.consumption_rate - baseline.consumption_rate) / baseline.consumption_rate) * 100).toFixed(2),
  );
  const expectedLitres =
    current.unit === 'L/100km'
      ? (baseline.consumption_rate * current.distance_or_hours) / 100
      : baseline.consumption_rate * current.distance_or_hours;
  const excess_litres = Number(Math.max(0, current.litres - expectedLitres).toFixed(2));
  const estimated_excess_cost = Number((excess_litres * avgUnitFuelPrice).toFixed(2));

  const isDeteriorating = change_percent >= 10;
  return {
    baseline,
    current,
    change_percent,
    excess_litres,
    estimated_excess_cost,
    status: isDeteriorating ? 'deterioration_observed' : 'normal',
    note: isDeteriorating
      ? `Observed ${change_percent}% consumption rise (${excess_litres} excess litres). Inspect injectors, filters, tyre pressure or load profile before confirming fault diagnosis.`
      : 'Consumption within expected operating band.',
  };
}

export interface AssetCostEntry {
  category: string;
  amount: number;
  fx_rate?: number;
  excludes_from_tco?: boolean;
}

export function computeLifetimeTco(entries: AssetCostEntry[], matchedUsageUnits: number | null) {
  let gross_operating_cost = 0;
  let recoveries_and_disposal = 0;
  let excluded_cashflows = 0;
  const by_category: Record<string, number> = {};

  for (const e of entries) {
    const amt = Number(e.amount) * Number(e.fx_rate ?? 1);
    const isExcluded = Boolean(e.excludes_from_tco) || e.category === 'deposit' || e.category === 'loan_principal';
    if (isExcluded) {
      excluded_cashflows += amt;
      continue;
    }
    by_category[e.category] = Number(((by_category[e.category] ?? 0) + amt).toFixed(2));
    if (e.category === 'recovery' || e.category === 'disposal') {
      recoveries_and_disposal += amt;
    } else {
      gross_operating_cost += amt;
    }
  }

  const net_tco = Number((gross_operating_cost - recoveries_and_disposal).toFixed(2));
  const cost_per_unit =
    matchedUsageUnits && matchedUsageUnits > 0 ? Number((net_tco / matchedUsageUnits).toFixed(2)) : null;

  return {
    gross_operating_cost: Number(gross_operating_cost.toFixed(2)),
    recoveries_and_disposal: Number(recoveries_and_disposal.toFixed(2)),
    net_tco,
    excluded_cashflows: Number(excluded_cashflows.toFixed(2)),
    cost_per_unit,
    by_category,
  };
}

export interface CalcLine {
  kind: 'labour' | 'part' | 'consumable' | 'subcontract' | 'travel' | 'parking' | 'wash' | 'rental';
  description: string;
  part_id?: string | null;
  sku?: string | null;
  quantity: number;
  unit_price: number | null; // null explicitly marks missing price
  discount_pct?: number;
  tax_rate_pct?: number;
  price_source?: string;
}

export function computeCalcTotals(lines: CalcLine[]) {
  let subtotal = 0;
  let tax_total = 0;
  let missing_price_count = 0;

  const computed = lines.map((l) => {
    if (l.unit_price === null || l.unit_price === undefined) {
      missing_price_count++;
      return { ...l, line_net: 0, line_tax: 0, line_total: 0, price_missing: true };
    }
    const gross = l.quantity * l.unit_price;
    const disc = gross * ((l.discount_pct ?? 0) / 100);
    const net = gross - disc;
    const tax = net * ((l.tax_rate_pct ?? 18) / 100);
    subtotal += net;
    tax_total += tax;
    return {
      ...l,
      line_net: Number(net.toFixed(2)),
      line_tax: Number(tax.toFixed(2)),
      line_total: Number((net + tax).toFixed(2)),
      price_missing: false,
    };
  });

  return {
    lines: computed,
    subtotal: Number(subtotal.toFixed(2)),
    tax_total: Number(tax_total.toFixed(2)),
    grand_total: Number((subtotal + tax_total).toFixed(2)),
    missing_price_count,
  };
}

export function computeParkingFee(params: {
  minutesParked: number;
  graceMinutes: number;
  tariffPerHour: number;
  overnightRate: number;
  waived?: boolean;
}): number {
  if (params.waived) return 0;
  if (params.minutesParked <= params.graceMinutes) return 0;
  const billableMinutes = params.minutesParked - params.graceMinutes;
  const hours = Math.ceil(billableMinutes / 60);
  if (hours >= 12 && params.overnightRate > 0) {
    const days = Math.ceil(hours / 24);
    return Number((days * params.overnightRate).toFixed(2));
  }
  return Number((hours * params.tariffPerHour).toFixed(2));
}

export function summarizeBatchRecall(
  lots: { status: string; shop_name: string; quantity_on_hand: number; provenance_tier: string; installed_asset_id?: string | null; buyer_label?: string | null }[],
) {
  const by_status: Record<string, number> = {};
  const by_provenance: Record<string, number> = {};
  let total_units = 0;
  let anonymous_sales = 0;
  let installed_assets = 0;
  let in_transit = 0;
  let independent_counters = new Set<string>();

  for (const lot of lots) {
    const qty = Number(lot.quantity_on_hand || 1);
    total_units += qty;
    by_status[lot.status] = (by_status[lot.status] ?? 0) + qty;
    by_provenance[lot.provenance_tier] = (by_provenance[lot.provenance_tier] ?? 0) + qty;
    if (lot.status === 'in_transit') in_transit += qty;
    if (lot.installed_asset_id || lot.status === 'installed') installed_assets += qty;
    if (lot.status === 'sold' && (!lot.buyer_label || lot.buyer_label.toLowerCase().includes('anonymous'))) {
      anonymous_sales += qty;
    }
    if (lot.shop_name) independent_counters.add(lot.shop_name);
  }

  return {
    total_units,
    by_status,
    by_provenance,
    installed_assets,
    in_transit,
    anonymous_sales,
    counters_affected: Array.from(independent_counters),
  };
}
