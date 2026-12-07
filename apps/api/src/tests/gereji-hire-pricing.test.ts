import { it, expect } from 'vitest';
import { priceHire, roundUnits, HirePricingError, type HireTerms } from '../lib/gereji-hire-pricing.js';

const at = (s: string) => new Date(`2026-12-0${s}Z`);
const hourly: HireTerms = { basis: 'elapsed_hour', rate: 25000, minimum_units: 4, rounding: 'up', grace_minutes: 15, late_rate: 40000 };
const daily: HireTerms = { basis: 'day', rate: 180000, minimum_units: 1, rounding: 'half_up', grace_minutes: 60, late_rate: 220000 };
const meter: HireTerms = { basis: 'meter_hour', rate: 30000, minimum_units: 2, rounding: 'exact', grace_minutes: 0, late_rate: 50000 };

it('rounds units as agreed', () => {
  expect(roundUnits(2.0000000001, 'up')).toBe(2);
  expect(roundUnits(2.1, 'up')).toBe(3);
  expect(roundUnits(2.1, 'half_up')).toBe(2.5);
  expect(roundUnits(2.6, 'half_up')).toBe(3);
  expect(roundUnits(2.123, 'exact')).toBe(2.12);
  expect(roundUnits(0, 'up')).toBe(0);
});

it('hourly hire: partial hour rounds up; the minimum applies to a short hire', () => {
  const p = priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T17:00:00'), out_at: at('1T08:10:00'), returned_at: at('1T13:40:00') });
  expect(p.used_units).toBe(6);                       // 5h30 → 6
  expect(p.total).toBe(150000);
  const short = priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T17:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T09:00:00') });
  expect(short.used_units).toBe(4); expect(short.lines[0].explanation).toMatch(/Minimum 4/);
});

it('late return: within grace is free; beyond it, late time is charged from the agreed end', () => {
  const inGrace = priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T17:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T17:14:00') });
  expect(inGrace.late_units).toBe(0); expect(inGrace.total).toBe(9 * 25000);
  const late = priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T17:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T18:20:00') });
  expect(late.late_units).toBe(2);                    // 1h20 late → 2 hours at the late rate
  expect(late.total).toBe(9 * 25000 + 2 * 40000);
});

it('daily hire with half-day rounding and a late day', () => {
  const p = priceHire(daily, { agreed_start: at('1T09:00:00'), agreed_end: at('4T09:00:00'), out_at: at('1T09:00:00'), returned_at: at('3T15:00:00') });
  expect(p.used_units).toBe(2.5); expect(p.total).toBe(450000);
  const late = priceHire(daily, { agreed_start: at('1T09:00:00'), agreed_end: at('2T09:00:00'), out_at: at('1T09:00:00'), returned_at: at('3T08:00:00') });
  expect(late.used_units).toBe(1);
  expect(late.late_units).toBe(1);                    // 23 h late → 1 day (half_up of 0.96)
  expect(late.total).toBe(180000 + 220000);
});

it('meter hire charges meter hours, with a minimum, and refuses a meter that went backwards', () => {
  const p = priceHire(meter, { agreed_start: at('1T08:00:00'), agreed_end: at('2T08:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T20:00:00'), out_meter: 1520.4, return_meter: 1527.15 });
  expect(p.used_units).toBe(6.75); expect(p.total).toBe(202500);
  const idle = priceHire(meter, { agreed_start: at('1T08:00:00'), agreed_end: at('2T08:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T20:00:00'), out_meter: 100, return_meter: 100.5 });
  expect(idle.used_units).toBe(2);
  expect(() => priceHire(meter, { agreed_start: at('1T08:00:00'), agreed_end: at('2T08:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T20:00:00'), out_meter: 100, return_meter: 90 })).toThrow(HirePricingError);
  expect(() => priceHire(meter, { agreed_start: at('1T08:00:00'), agreed_end: at('2T08:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T20:00:00') })).toThrow(HirePricingError);
});

it('refuses impossible times', () => {
  expect(() => priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T07:00:00'), out_at: at('1T08:00:00'), returned_at: at('1T09:00:00') })).toThrow(HirePricingError);
  expect(() => priceHire(hourly, { agreed_start: at('1T08:00:00'), agreed_end: at('1T17:00:00'), out_at: at('1T10:00:00'), returned_at: at('1T09:00:00') })).toThrow(HirePricingError);
});
