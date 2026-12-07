/**
 * Gereji hire pricing: pure, no I/O (tests: tests/gereji-hire-pricing.test.ts).
 *
 * A contract snapshots its terms when it is created, so a later rate change never reprices it:
 *   basis          'elapsed_hour' (clock hours out), 'meter_hour' (return − out meter), 'day' (24 h)
 *   rate           per unit of the basis
 *   minimum_units  charged even when used less (minimum period)
 *   rounding       'up' (whole units), 'half_up' (to the next half unit), 'exact' (to 0.01 unit)
 *   grace_minutes  late return within this is not late; also forgiven on the used time
 *   late_rate      per late unit (hour for hour bases, day for the day basis) after agreed_end + grace
 *
 * Usage inside the agreed period (or, for meter hire, the meter hours) is charged at `rate`;
 * time beyond agreed_end + grace is charged additionally at `late_rate`. Late time is measured
 * by the clock for every basis, because a unit kept late is unavailable whether or not it ran.
 */

export type HireBasis = 'elapsed_hour' | 'meter_hour' | 'day';
export type HireRounding = 'up' | 'half_up' | 'exact';

export interface HireTerms {
  basis: HireBasis;
  rate: number;
  minimum_units: number;
  rounding: HireRounding;
  grace_minutes: number;
  late_rate: number;
}

export interface HireUsage {
  agreed_start: Date;
  agreed_end: Date;
  out_at: Date;
  returned_at: Date;
  out_meter?: number | null;
  return_meter?: number | null;
}

export interface HireChargeLine { kind: 'hire' | 'late'; units: number; unit: string; rate: number; amount: number; explanation: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const HOUR = 3_600_000;

export function roundUnits(units: number, rounding: HireRounding): number {
  if (units <= 0) return 0;
  const tiny = 1e-9;   // so 2.0000000001 from float division doesn't become 3
  if (rounding === 'up') return Math.ceil(units - tiny);
  if (rounding === 'half_up') return Math.ceil(units * 2 - tiny) / 2;
  return r2(units);
}

export function unitLabel(basis: HireBasis): { unit: string; lateUnit: string; ms: number } {
  return basis === 'day' ? { unit: 'day', lateUnit: 'day', ms: 24 * HOUR } : { unit: basis === 'meter_hour' ? 'meter hour' : 'hour', lateUnit: 'hour', ms: HOUR };
}

export class HirePricingError extends Error {}

/** The charge for one finished hire. Throws HirePricingError for impossible inputs. */
export function priceHire(t: HireTerms, u: HireUsage): { lines: HireChargeLine[]; total: number; used_units: number; late_units: number } {
  if (!(t.rate >= 0) || !(t.late_rate >= 0) || !(t.minimum_units >= 0) || !(t.grace_minutes >= 0)) throw new HirePricingError('Rates, minimum and grace must not be negative');
  if (u.agreed_end <= u.agreed_start) throw new HirePricingError('The agreed end must be after the agreed start');
  if (u.returned_at < u.out_at) throw new HirePricingError('The return time is before the time it went out');
  const { unit, lateUnit, ms } = unitLabel(t.basis);
  const grace = t.grace_minutes * 60_000;

  // Billable span inside the agreed period: from going out to the earlier of return and agreed end.
  const lateFrom = u.agreed_end.getTime() + grace;
  let used: number;
  if (t.basis === 'meter_hour') {
    if (u.out_meter == null || u.return_meter == null) throw new HirePricingError('Meter hire needs both the out and the return meter readings');
    if (u.return_meter < u.out_meter) throw new HirePricingError('The return meter reading is lower than the out reading; record a meter replacement first');
    used = u.return_meter - u.out_meter;
  } else {
    const end = Math.min(u.returned_at.getTime(), u.agreed_end.getTime());
    // Time after the agreed end is never "used" time: it is either forgiven (within grace) or late.
    used = Math.max(0, end - u.out_at.getTime()) / ms;
  }
  const usedUnits = Math.max(t.minimum_units, roundUnits(used, t.rounding));
  const lines: HireChargeLine[] = [];
  lines.push({
    kind: 'hire', units: usedUnits, unit, rate: t.rate, amount: r2(usedUnits * t.rate),
    explanation: usedUnits > roundUnits(used, t.rounding) ? `Minimum ${t.minimum_units} ${unit}${t.minimum_units === 1 ? '' : 's'} (used ${r2(used)})` : `${r2(used)} ${unit}${used === 1 ? '' : 's'} used, rounded ${t.rounding === 'exact' ? 'to the cent' : t.rounding === 'half_up' ? 'up to the half' : 'up'}`,
  });

  let lateUnits = 0;
  if (u.returned_at.getTime() > lateFrom) {
    const lateMs = u.returned_at.getTime() - u.agreed_end.getTime();   // grace only decides *whether* it's late
    const lateMsUnit = t.basis === 'day' ? 24 * HOUR : HOUR;
    lateUnits = roundUnits(lateMs / lateMsUnit, t.rounding);
    if (lateUnits > 0) lines.push({ kind: 'late', units: lateUnits, unit: lateUnit, rate: t.late_rate, amount: r2(lateUnits * t.late_rate),
      explanation: `Returned ${r2(lateMs / lateMsUnit)} ${lateUnit}${lateUnits === 1 ? '' : 's'} after the agreed end (grace ${t.grace_minutes} min)` });
  }
  return { lines, total: r2(lines.reduce((s, l) => s + l.amount, 0)), used_units: usedUnits, late_units: lateUnits };
}
