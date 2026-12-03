/**
 * Golden tests: the FinOps landed cost engine must reproduce the workbooks the
 * user already reviewed, to the cent. Each fixture's numbers come from a
 * reference workbook (docs/landed-cost/reference/, gitignored — client
 * pricing). A mismatch is either an engine bug or a setting the fixture has to
 * state (CPF basis, VAT base, a switched-off fee) — never a code branch.
 *
 * Pure: no database, no network.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { calculate, dutySensitivity, deriveRatesFromInvoice, type LcEngineInput, type LcRateItem } from '../services/landed-cost/engine.js';
import { SEED_CARDS } from '../services/landed-cost/seed.js';
import { defaultTaxSettings } from '../services/landed-cost/settings.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'landed-cost');
const SEED = new Map(SEED_CARDS.flatMap(c => c.items).map(i => [i.code, i]));

interface Fixture {
  name: string;
  reference: string;
  input: Omit<LcEngineInput, 'rateItems'> & { rate_items: ({ seed: string } & Partial<LcRateItem>)[] };
  expected: Record<string, any>;
}

function load(file: string): { fx: Fixture; input: LcEngineInput } {
  const fx = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Fixture;
  const rateItems = fx.input.rate_items.map(({ seed, ...pin }) => {
    const base = SEED.get(seed);
    if (!base) throw new Error(`${file}: no seed item ${seed}`);
    return { ...base, ...pin } as LcRateItem;
  });
  const { rate_items: _r, ...rest } = fx.input;
  return { fx, input: { ...rest, rateItems } };
}

const close = (actual: number, expected: number, what: string, tol = 0.01) =>
  expect(Math.abs(actual - expected), `${what}: got ${actual}, expected ${expected}`).toBeLessThanOrEqual(tol);

describe('landed cost engine — golden workbooks', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.json'));

  it('has the six reference cases', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  for (const file of files) {
    it(`reproduces ${file}`, () => {
      const { fx, input } = load(file);
      const r = calculate(input);
      const e = fx.expected;
      const t = r.totals;
      for (const k of ['fob_usd', 'freight_usd', 'insurance_usd', 'cif_usd', 'tra_usd', 'landed_cost_usd', 'cash_upfront_usd', 'paid_to_agent_usd'] as const) {
        if (e[k] !== undefined) close(t[k], e[k], `${fx.name} ${k}`);
      }
      if (e.landed_cost_tzs !== undefined) close(t.landed_cost_tzs, e.landed_cost_tzs, `${fx.name} landed_cost_tzs`, 1);
      if (e.uplift_on_fob !== undefined) close(t.uplift_on_fob, e.uplift_on_fob, `${fx.name} uplift`, 1e-6);
      if (e.chargeable_kg !== undefined) close(t.chargeable_kg ?? 0, e.chargeable_kg, `${fx.name} chargeable kg`, 1e-6);
      for (const [g, v] of Object.entries(e.sections ?? {})) close(t.sections[g as keyof typeof t.sections], v as number, `${fx.name} section ${g}`);
      if (e.landed_unit_usd) e.landed_unit_usd.forEach((v: number, i: number) => close(r.items[i].landed_unit_usd, v, `${fx.name} unit ${i}`));
      if (e.average_per_unit_usd !== undefined) close(t.landed_cost_usd / r.items.reduce((s, x) => s + x.qty, 0), e.average_per_unit_usd, `${fx.name} per unit`, 0.0001);
      if (e.item_duty_tzs) e.item_duty_tzs.forEach((v: number, i: number) => close(r.items[i].duty * input.fx.tzs_per_usd, v, `${fx.name} line ${i + 1} duty TZS`, 1));
      if (e.sensitivity) {
        const s = dutySensitivity(input, Object.keys(e.sensitivity).map(Number));
        for (const row of s) close(row.landed_cost_usd, e.sensitivity[String(row.duty_rate)], `${fx.name} at ${row.duty_rate}% duty`);
      }
    });
  }

  it('shares freight and insurance by FOB, so line CIF adds up to the shipment CIF', () => {
    const { input } = load('air-multi-hs-aud.json');
    const r = calculate(input);
    close(r.items.reduce((s, i) => s + i.cif_usd, 0), r.totals.cif_usd, 'sum of line CIF', 1e-9);
    close(r.items.reduce((s, i) => s + i.fob_usd, 0), r.totals.fob_usd, 'sum of line FOB', 1e-9);
    close(r.items.reduce((s, i) => s + i.landed_total_usd, 0), r.totals.landed_cost_usd, 'sum of line landed', 1e-9);
  });

  it('never charges VAT on TAA, the deposit or TRA taxes, and always on Swissport and port lines', () => {
    const air = calculate(load('air-swissport.json').input);
    expect(air.lines.find(l => l.code === 'SP_0012')!.vat_applies).toBe(false);
    expect(air.lines.find(l => l.code === 'SP_0008')!.vat_applies).toBe(true);
    expect(air.lines.filter(l => l.group === 'TRA').every(l => !l.vat_applies)).toBe(true);
    const sea = calculate(load('sea-fcl-20ft.json').input);
    expect(sea.lines.find(l => l.code === 'SL_CONTAINER_DEPOSIT')!.vat_applies).toBe(false);
    expect(sea.lines.find(l => l.code === 'TPA_WHARFAGE')!.vat_applies).toBe(true);
    // The deposit is cash upfront, never landed cost.
    close(sea.totals.cash_upfront_usd - sea.totals.landed_cost_usd, 500, 'deposit');
  });

  it('prices a courier route without any Swissport line, even when the card has them', () => {
    const r = calculate(load('air-courier.json').input);
    expect(r.lines.some(l => l.code.startsWith('SP_'))).toBe(false);
    expect(r.lines.some(l => l.code === 'CR_HANDLING')).toBe(true);
  });

  it('marks dangerous-goods surcharges as placeholders when DG is on and no rate exists', () => {
    const { input } = load('air-swissport.json');
    const r = calculate({ ...input, shipment: { ...input.shipment, dg: true } });
    const dg = r.lines.filter(l => l.code.startsWith('SP_DG'));
    expect(dg.length).toBe(2);
    expect(dg.every(l => l.confidence === 'placeholder')).toBe(true);
    expect(r.warnings.some(w => w.includes('no rate on file'))).toBe(true);
    // Off by default.
    expect(calculate(input).lines.some(l => l.code.startsWith('SP_DG'))).toBe(false);
  });

  it('works the Swissport rates back from the reference invoice within TZS 5', () => {
    // Swissport invoice 1516200, AWB 176-69667581, 237 kg, billed at TZS 2,750/USD.
    const d = deriveRatesFromInvoice({
      billing_fx: 2750, awbs: 1, kg: 237,
      lines: [
        { code: 'SP_0008', label: 'Documentation', unit: 'per_awb', amount_tzs: 55000, vat_applies: true },
        { code: 'SP_0035', label: 'Notification', unit: 'per_awb', amount_tzs: 2750, vat_applies: true },
        { code: 'SP_0036', label: 'Handling', unit: 'per_awb', amount_tzs: 60500, vat_applies: true },
        { code: 'SP_0045', label: 'Equipment', unit: 'per_kg', amount_tzs: 73645, vat_applies: true },
        { code: 'SP_0048', label: 'Security surcharge', unit: 'per_kg', amount_tzs: 16945.5, vat_applies: true },
        { code: 'SP_0529', label: 'TANCIS data entry', unit: 'per_awb', amount_tzs: 5500, vat_applies: true },
        { code: 'SP_0012', label: 'Airport authority (TAA)', unit: 'per_kg', amount_tzs: 26070, vat_applies: false },
      ],
    });
    expect(d.invoice_taxable_tzs).toBe(214340.5);
    expect(Math.abs(d.gap_tzs)).toBeLessThanOrEqual(5);
    expect(d.lines.find(l => l.code === 'SP_0045')!.rate_usd).toBe(0.113);
    expect(d.lines.find(l => l.code === 'SP_0012')!.rate_usd).toBe(0.04);
  });

  it('takes CPF from the rule set in force on the declaration date', () => {
    expect(defaultTaxSettings('2026-06-30').cpf_rate).toBe(0.6);
    expect(defaultTaxSettings('2026-07-01').cpf_rate).toBe(1);
  });

  it('adds the TBS penalty at 15% of CIF only when switched on', () => {
    const { input } = load('sea-fcl-20ft.json');
    const off = calculate(input).totals.landed_cost_usd;
    const on = calculate({ ...input, tax: { ...input.tax, tbs_penalty: true } }).totals.landed_cost_usd;
    // 15% of CIF, plus the 5% disbursement fee charged on that payout.
    close(on - off, 45450 * 0.15 * 1.05, 'TBS penalty with disbursement fee');
  });
});
