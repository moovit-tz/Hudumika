/**
 * Progressive day-band pricing shared by Demurrage (carrier detention) and
 * SEAL storage tariffs, so both price "free days, then N days at rate A,
 * then M days at rate B" the same way.
 *
 * Days are counted from 1. `freeDays` come first and cost nothing; band
 * `from_day`/`to_day` count chargeable days after the free days. Days past
 * the last band use the last band's rate.
 */
import { z } from 'zod';

export interface RateBand { from_day: number; to_day: number; daily_rate: number; daily_rate_40?: number }

/** Bands must start at day 1 and run on without gaps or overlaps. */
export const rateBandsSchema = z.array(z.object({
  from_day: z.number().int().min(1), to_day: z.number().int().min(1), daily_rate: z.number().finite().min(0),
  /** 40/45 ft rate for per-container tariffs; daily_rate is the 20 ft rate. */
  daily_rate_40: z.number().finite().min(0).optional(),
})).min(1).max(50).superRefine((bands, ctx) => {
  let next = 1;
  for (const b of [...bands].sort((a, c) => a.from_day - c.from_day)) {
    if (b.from_day !== next || b.to_day < b.from_day) {
      ctx.addIssue({ code: 'custom', message: 'Day bands must start at day 1 and run on without gaps or overlaps.' });
      return;
    }
    next = b.to_day + 1;
  }
});

export interface BandCharge { from_day: number; to_day: number; days: number; daily_rate: number; amount: number }

function round2(n: number) { return Math.round(n * 100) / 100; }

/** Rate for chargeable day `n` (1-based, after free days). */
export function bandRate(n: number, bands: RateBand[]): number {
  const sorted = [...bands].sort((a, b) => a.from_day - b.from_day);
  for (const b of sorted) if (n >= b.from_day && n <= b.to_day) return b.daily_rate;
  return sorted.length ? sorted[sorted.length - 1].daily_rate : 0;
}

/**
 * Charge for the elapsed days `fromDay..toDay` (inclusive, 1-based from the
 * start of the stay), with `freeDays` free at the start. Returns the total and
 * one entry per band actually used, so an invoice line can show its basis.
 */
export function chargeDayRange(fromDay: number, toDay: number, freeDays: number, bands: RateBand[]): { amount: number; chargeableDays: number; breakdown: BandCharge[] } {
  const breakdown: BandCharge[] = [];
  if (toDay < fromDay || !bands.length) return { amount: 0, chargeableDays: 0, breakdown };
  const first = Math.max(fromDay, freeDays + 1) - freeDays; // first chargeable day index
  const last = toDay - freeDays;
  if (last < first) return { amount: 0, chargeableDays: 0, breakdown };
  for (let n = first; n <= last; n++) {
    const rate = bandRate(n, bands);
    const cur = breakdown[breakdown.length - 1];
    if (cur && cur.daily_rate === rate && cur.to_day === n - 1) { cur.to_day = n; cur.days++; }
    else breakdown.push({ from_day: n, to_day: n, days: 1, daily_rate: rate, amount: 0 });
  }
  for (const b of breakdown) b.amount = round2(b.days * b.daily_rate);
  // Total from unrounded band amounts, so it matches a single multiply-and-round.
  return { amount: round2(breakdown.reduce((s, b) => s + b.days * b.daily_rate, 0)), chargeableDays: last - first + 1, breakdown };
}
