/**
 * Dataset engine: suppression, complementary suppression, rare values,
 * dominance, filtering after suppression and currency normalisation, on
 * synthetic observations (operational purpose, so no consent lookup is
 * needed and nothing is written).
 */
import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { computeDataset, type DataPolicy, type DatasetSpec } from '../services/data-products/engine.js';
import type { Observation } from '../services/data-products/sources.js';

const policy: DataPolicy = {
  min_tenants: 3, min_records: 4, dominance_pct: 60, restricted_min_tenants: 5, rare_value_min_tenants: 3, max_preview_rows: 200, max_export_rows: 1000,
  max_period_months: 36, export_expiry_days: 30, investigation_hours: 4, identifiable_export_needs_approval: true, derived_retention_days: 400,
};
const T = Array.from({ length: 6 }, () => crypto.randomUUID());
const at = '2026-10-15T10:00:00.000Z';
const line = (tenant: string, channel: string, qty = 1, price = 1000, currency = 'USD', country = 'TZ'): Observation =>
  ({ tenant_id: tenant, at, currency, dims: { country, part_group: 'unknown', channel }, vals: { order_line: 1, sold_qty: qty, returned_qty: 0, cancelled_qty: 0, sales_value: qty * price, unit_price: price } });
const spec = (over: Partial<DatasetSpec> = {}): DatasetSpec => ({ source: 'parts_demand', measures: ['order_lines', 'sold_qty', 'sales_value_usd'], dimensions: ['country', 'channel'],
  grain: 'month', period_from: '2026-10-01', period_to: '2026-10-31', purpose: 'operational', ...over });

// web: 4 tenants × 2 lines; shop: 3 tenants × 2 lines; phone: 2 tenants (rare → "other", too few).
const base = (): Observation[] => [
  ...T.slice(0, 4).flatMap(t => [line(t, 'web'), line(t, 'web')]),
  ...T.slice(0, 3).flatMap(t => [line(t, 'shop'), line(t, 'shop')]),
  line(T[0], 'phone'), line(T[1], 'phone'),
];

describe('dataset engine', () => {
  it('suppresses small cohorts, coarsens rare values, and adds complementary suppression', async () => {
    const r = await computeDataset(spec(), policy, { observations: base() });
    const by = Object.fromEntries(r.rows.map(c => [c.dims.channel, c]));
    expect(Object.keys(by).sort()).toEqual(['other', 'shop', 'web']);           // "phone" (2 tenants) became "other"
    expect(by.other.suppressed).toBe('cohort');
    // Exactly one blank in the (period, country) margin would be recoverable from the total,
    // so the smaller published cell (shop, 6 records) is blanked too; web (8) stays.
    expect(by.shop.suppressed).toBe('complementary');
    expect(by.web.suppressed).toBe(false);
    expect(by.web.values).toMatchObject({ order_lines: 8, sold_qty: 8, sales_value_usd: 8000 });
    expect(by.other.values.sold_qty).toBeNull();
    expect(by.web.contributors).toBe('3–4');
    expect(r.quality.coarsened_to_other).toEqual({ channel: 1 });
  });

  it('blanks a cell one tenant dominates', async () => {
    const obs = [...T.slice(0, 3).flatMap(t => [line(t, 'web'), line(t, 'web')]), line(T[0], 'web', 500)];
    const r = await computeDataset(spec({ dimensions: ['country'] }), policy, { observations: obs });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].suppressed).toBe('dominance');
  });

  it('filters select from the suppressed cube and never reveal a blank cell', async () => {
    const all = await computeDataset(spec(), policy, { observations: base() });
    for (const ch of ['shop', 'other', 'web']) {
      const f = await computeDataset(spec({ filters: { channel: [ch] } }), policy, { observations: base() });
      expect(f.rows).toHaveLength(1);
      expect(f.rows[0]).toEqual(all.rows.find(c => c.dims.channel === ch));
    }
    // A narrower question on the same data (one dimension fewer) does not undo the blanks either:
    // its only cell is the margin, which already includes both blanked cells.
    const margin = await computeDataset(spec({ dimensions: ['country'] }), policy, { observations: base() });
    expect(margin.rows[0].values.sold_qty).toBe(16);
    expect(margin.rows[0].values.sold_qty! - all.rows.find(c => c.dims.channel === 'web')!.values.sold_qty!).toBe(8); // shop + other together, not separable
  });

  it('keeps unknown values visible and counts them', async () => {
    const obs = base().map((o, i) => i < 2 ? { ...o, dims: { ...o.dims, country: null } } : o);
    const r = await computeDataset(spec({ dimensions: ['country'] }), policy, { observations: obs });
    expect(r.quality.unknown_values).toEqual({ country: 2 });
    expect(r.rows.map(c => c.dims.country).sort()).toEqual(['TZ', 'unknown']);
  });

  it('converts money to USD at the month’s rate and leaves out what it cannot convert', async () => {
    const tzs = base().filter(o => o.dims.channel === 'web').map(o => ({ ...o, currency: 'TZS', vals: { ...o.vals, sales_value: 2_500_000, unit_price: 2_500_000 } }));
    const unknown = { ...line(T[0], 'web'), currency: 'XQQ' };
    const r = await computeDataset(spec({ dimensions: ['country'], measures: ['order_lines', 'sales_value_usd'] }), policy, { observations: [...tzs, unknown] });
    expect(r.quality.missing_fx_observations).toBe(1);
    const v = r.rows[0].values.sales_value_usd!;
    expect(v).toBeGreaterThan(8 * 2_500_000 / 4000);   // rate below 4000 TZS/USD
    expect(v).toBeLessThan(8 * 2_500_000 / 1500);      // and above 1500
    expect(r.rows[0].values.order_lines).toBe(9);       // the line itself still counts
  });

  it('refuses measures, dimensions and filters that are not approved for the source', async () => {
    await expect(computeDataset(spec({ measures: ['holder_name'] }), policy, { observations: [] })).rejects.toThrow(/Not approved/);
    await expect(computeDataset(spec({ filters: { part_group: ['x'] } }), policy, { observations: [] })).rejects.toThrow(/needs "part_group" as a dimension/);
    await expect(computeDataset(spec({ period_from: '2020-01-01' }), policy, { observations: [] })).rejects.toThrow(/at most 36/);
  });
});
