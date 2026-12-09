import { it, expect } from 'vitest';
import { scheduleRows, scheduleSummary, instalmentCount } from '../lib/loan-schedule.js';

const start = new Date('2026-12-01T00:00:00Z');
const sum = (rows: { principal_due: number }[]) => Math.round(rows.reduce((s, r) => s + r.principal_due, 0) * 100) / 100;

it('flat monthly: equal instalments, interest on the full amount, principal sums exactly', () => {
  const rows = scheduleRows({ principal: 1200000, interest_rate: 12, term_months: 12, interest_method: 'flat' }, start);
  expect(rows).toHaveLength(12);
  expect(rows[0]).toMatchObject({ due_date: '2027-01-01', principal_due: 100000, interest_due: 12000 });
  expect(sum(rows)).toBe(1200000);
});

it('reducing monthly: a level annuity whose interest falls as the balance does', () => {
  const s = scheduleSummary({ principal: 10000000, interest_rate: 18, term_months: 36, interest_method: 'reducing_balance' });
  expect(s.instalment).toBeCloseTo(361523.94, 1);           // standard annuity at 1.5% a month
  expect(s.rows[0].interest_due).toBe(150000);
  expect(s.rows[35].interest_due).toBeLessThan(6000);
  expect(sum(s.rows)).toBe(10000000);
});

it('weekly: 52 a year at a weekly rate, due every 7 days', () => {
  expect(instalmentCount(12, 'weekly')).toBe(52);
  const rows = scheduleRows({ principal: 520000, interest_rate: 0, term_months: 12, interest_method: 'flat', frequency: 'weekly' }, start);
  expect(rows).toHaveLength(52);
  expect(rows[0]).toMatchObject({ due_date: '2026-12-08', principal_due: 10000 });
  expect(rows[1].due_date).toBe('2026-12-15');
});

it('balloon: a smaller regular instalment and the balloon in the last one; interest still accrues on it', () => {
  const plain = scheduleSummary({ principal: 10000000, interest_rate: 18, term_months: 36, interest_method: 'reducing_balance' });
  const ball = scheduleSummary({ principal: 10000000, interest_rate: 18, term_months: 36, interest_method: 'reducing_balance', balloon_amount: 3000000 });
  expect(ball.instalment).toBeLessThan(plain.instalment);
  expect(ball.final_instalment).toBeGreaterThan(3000000);
  expect(ball.total_interest).toBeGreaterThan(plain.total_interest);
  expect(sum(ball.rows)).toBe(10000000);
  const flat = scheduleRows({ principal: 1000000, interest_rate: 10, term_months: 10, interest_method: 'flat', balloon_amount: 500000 }, start);
  expect(flat[0].principal_due).toBe(50000); expect(flat[9].principal_due).toBe(550000);
});

it('fees are part of the total cost but not the amount lent; impossible terms are refused', () => {
  const s = scheduleSummary({ principal: 1000000, interest_rate: 0, term_months: 10, interest_method: 'flat' }, 25000);
  expect(s.total_repayment).toBe(1025000);
  expect(() => scheduleRows({ principal: 100, interest_rate: 1, term_months: 1, interest_method: 'flat', balloon_amount: 100 }, start)).toThrow();
  expect(() => scheduleRows({ principal: 0, interest_rate: 1, term_months: 1, interest_method: 'flat' }, start)).toThrow();
});
