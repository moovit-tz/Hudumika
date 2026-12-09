/**
 * Loan repayment schedule: pure (tests: tests/loan-schedule.test.ts).
 *
 * The one implementation behind both the lending ledger (finance_loan_schedule, written on
 * disbursement) and the financing marketplace's offers, so an offer's instalment is exactly what
 * the borrower is later billed.
 *
 *   frequency  'monthly' (default) or 'weekly'. A weekly loan has round(term_months × 52 / 12)
 *              instalments at a weekly rate of annual / 52.
 *   balloon    an amount left to the final instalment (0 by default). It is part of the principal:
 *              interest still accrues on it.
 *   flat       interest = principal × annual rate × years, spread evenly; principal less the
 *              balloon spread evenly; the last instalment also carries the balloon.
 *   reducing   annuity on (principal − PV(balloon)); each instalment's interest is on the balance;
 *              the last instalment clears whatever remains, balloon included.
 * Every instalment is rounded to the cent and the last one absorbs rounding, so principal sums
 * exactly to the amount lent.
 */

export type Frequency = 'monthly' | 'weekly';
export type RateMethod = 'flat' | 'reducing_balance' | 'compound';
export interface ScheduleTerms {
  principal: number | string;
  interest_rate: number | string;       // annual %, e.g. 18
  term_months: number;
  interest_method: RateMethod | string;
  frequency?: Frequency | string | null;
  balloon_amount?: number | string | null;
}
export interface ScheduleRow { instalment_no: number; due_date: string; principal_due: number; interest_due: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function instalmentCount(termMonths: number, frequency: Frequency | string | null | undefined) {
  return frequency === 'weekly' ? Math.max(1, Math.round((termMonths * 52) / 12)) : termMonths;
}

export function scheduleRows(t: ScheduleTerms, start: Date): ScheduleRow[] {
  const principal = r2(Number(t.principal));
  const rate = Number(t.interest_rate) / 100;
  const weekly = t.frequency === 'weekly';
  const n = instalmentCount(t.term_months, t.frequency);
  const periodRate = rate / (weekly ? 52 : 12);
  const balloon = r2(Number(t.balloon_amount ?? 0));
  if (!(principal > 0)) throw new Error('The amount lent must be positive');
  if (!(n >= 1)) throw new Error('The term must be at least one instalment');
  if (balloon < 0 || balloon >= principal) throw new Error('The balloon must be less than the amount lent');
  const dueOn = (i: number) => {
    const d = new Date(start);
    if (weekly) d.setUTCDate(d.getUTCDate() + 7 * i); else d.setUTCMonth(d.getUTCMonth() + i);
    return d.toISOString().slice(0, 10);
  };
  const rows: ScheduleRow[] = [];
  if (t.interest_method === 'flat') {
    const totalInterest = r2(principal * rate * (t.term_months / 12));
    const each = r2((principal - balloon) / n);
    const interestEach = r2(totalInterest / n);
    let paid = 0, interestPaid = 0;
    for (let i = 1; i <= n; i++) {
      const last = i === n;
      const p = last ? r2(principal - paid) : each;
      const it = last ? r2(totalInterest - interestPaid) : interestEach;
      paid = r2(paid + p); interestPaid = r2(interestPaid + it);
      rows.push({ instalment_no: i, due_date: dueOn(i), principal_due: p, interest_due: it });
    }
  } else {
    const pvBalloon = periodRate > 0 ? balloon / Math.pow(1 + periodRate, n) : balloon;
    const amortised = principal - pvBalloon;
    const pmt = periodRate > 0 ? (amortised * periodRate) / (1 - Math.pow(1 + periodRate, -n)) : amortised / n;
    let balance = principal;
    for (let i = 1; i <= n; i++) {
      const interestDue = r2(balance * periodRate);
      const principalDue = i === n ? r2(balance) : r2(pmt - interestDue);
      rows.push({ instalment_no: i, due_date: dueOn(i), principal_due: principalDue, interest_due: interestDue });
      balance = r2(balance - principalDue);
    }
  }
  return rows;
}

/** What a borrower sees on an offer: the regular instalment, the final one, and the totals. */
export function scheduleSummary(t: ScheduleTerms, fees = 0, start = new Date('2026-01-01T00:00:00Z')) {
  const rows = scheduleRows(t, start);
  const totalInterest = r2(rows.reduce((s, r) => s + r.interest_due, 0));
  const first = rows[0], last = rows[rows.length - 1];
  return {
    instalment: r2(first.principal_due + first.interest_due),
    final_instalment: r2(last.principal_due + last.interest_due),
    instalment_count: rows.length,
    total_interest: totalInterest,
    fees: r2(fees),
    total_repayment: r2(Number(t.principal) + totalInterest + fees),
    rows,
  };
}
