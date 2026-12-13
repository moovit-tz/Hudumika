import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  compareFuelPeriods,
  computeCalcTotals,
  computeFuelPeriod,
  computeLifetimeTco,
  computeParkingFee,
  summarizeBatchRecall,
} from '../lib/gereji-lifecycle-engine.js';

// Was a bare script (no Vitest suite), so `vitest run` reported it as a failed file (review 2026-12-12).
it('Gulax lifecycle engine: fuel, TCO, parking, calculator and batch-recall maths (20 assertions)', () => {

// 1. Journey J: 10.0 -> 12.5 L/100km over 4,000 km = +25% rise & 100 excess litres
const baseFuel = [
  { logged_at: '2026-01-01T08:00:00Z', meter_reading: 10000, litres: 50, total_cost: 160000, full_tank: true },
  { logged_at: '2026-02-01T08:00:00Z', meter_reading: 14000, litres: 400, total_cost: 1280000, full_tank: true },
];
const currFuel = [
  { logged_at: '2026-03-01T08:00:00Z', meter_reading: 14000, litres: 50, total_cost: 160000, full_tank: true },
  { logged_at: '2026-04-01T08:00:00Z', meter_reading: 18000, litres: 500, total_cost: 1600000, full_tank: true },
];
const cmp = compareFuelPeriods(baseFuel, currFuel, 'km', 3200);
assert.equal(cmp.baseline.consumption_rate, 10.0);
assert.equal(cmp.current.consumption_rate, 12.5);
assert.equal(cmp.change_percent, 25);
assert.equal(cmp.excess_litres, 100);
assert.equal(cmp.estimated_excess_cost, 320000);
assert.equal(cmp.status, 'deterioration_observed');
assert.equal(cmp.current.confidence, 'high');

// Incomplete fills lower confidence
const partialFuel = computeFuelPeriod(
  [
    { logged_at: '2026-03-01T08:00:00Z', meter_reading: 14000, litres: 30, total_cost: 96000, full_tank: false },
    { logged_at: '2026-03-15T08:00:00Z', meter_reading: 15000, litres: 40, total_cost: 128000, full_tank: false },
  ],
  'km',
);
assert.equal(partialFuel.incomplete_fills, 2);
assert.equal(partialFuel.confidence, 'low');

// Generator L/hr & L/kWh efficiency
const genFuel = computeFuelPeriod(
  [
    { logged_at: '2026-05-01T08:00:00Z', meter_reading: 1000, litres: 40, total_cost: 128000, full_tank: true, load_kw: 100, operating_hours_delta: 2 },
  ],
  'engine_hours',
);
assert.equal(genFuel.consumption_rate, 20);
assert.equal(genFuel.litres_per_kwh, 0.2);

// 2. Journey I/J: Lifetime TCO excludes deposits & loan principal
const tco = computeLifetimeTco(
  [
    { category: 'acquisition', amount: 100_000_000 },
    { category: 'fuel', amount: 20_000_000 },
    { category: 'recovery', amount: 5_000_000 },
    { category: 'deposit', amount: 4_000_000 },
    { category: 'loan_principal', amount: 40_000_000 },
  ],
  100_000,
);
assert.equal(tco.net_tco, 115_000_000);
assert.equal(tco.excluded_cashflows, 44_000_000);
assert.equal(tco.cost_per_unit, 1150);

// 3. Journey H: Quick Cost Calculator flags missing prices explicitly
const calc = computeCalcTotals([
  { kind: 'part', description: 'Rotor', quantity: 2, unit_price: 340000, tax_rate_pct: 18 },
  { kind: 'part', description: 'Unpriced Boot', quantity: 1, unit_price: null },
]);
assert.equal(calc.subtotal, 680000);
assert.equal(calc.tax_total, 122400);
assert.equal(calc.grand_total, 802400);
assert.equal(calc.missing_price_count, 1);

// 4. Journey D: Parking tariff grace period, hourly, overnight & waiver
assert.equal(computeParkingFee({ minutesParked: 15, graceMinutes: 15, tariffPerHour: 2000, overnightRate: 25000 }), 0);
assert.equal(computeParkingFee({ minutesParked: 135, graceMinutes: 15, tariffPerHour: 2000, overnightRate: 25000 }), 4000);
assert.equal(computeParkingFee({ minutesParked: 900, graceMinutes: 15, tariffPerHour: 2000, overnightRate: 25000 }), 25000);
assert.equal(computeParkingFee({ minutesParked: 900, graceMinutes: 15, tariffPerHour: 2000, overnightRate: 25000, waived: true }), 0);

// 5. Journey F: Batch recall accounting across counters, transit, installed & anonymous buyers
const recall = summarizeBatchRecall([
  { status: 'available', shop_name: 'Dar Counter', quantity_on_hand: 4, provenance_tier: 'verified_genuine' },
  { status: 'available', shop_name: 'Arusha Counter', quantity_on_hand: 3, provenance_tier: 'supplier_declared' },
  { status: 'in_transit', shop_name: 'Transit Van', quantity_on_hand: 2, provenance_tier: 'verified_genuine' },
  { status: 'installed', shop_name: 'Workshop', quantity_on_hand: 2, provenance_tier: 'verified_genuine', installed_asset_id: 'ast-1' },
  { status: 'sold', shop_name: 'Dar Counter', quantity_on_hand: 1, provenance_tier: 'supplier_declared', buyer_label: 'Anonymous Cash Buyer' },
]);
assert.equal(recall.total_units, 12);
assert.equal(recall.in_transit, 2);
assert.equal(recall.installed_assets, 2);
assert.equal(recall.anonymous_sales, 1);
assert.equal(recall.by_provenance.verified_genuine, 8);
assert.equal(recall.by_provenance.supplier_declared, 4);

});
