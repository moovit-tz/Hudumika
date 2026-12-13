/**
 * Pay-over-time maths for the quote calculator: an indicative plan, not a lender's offer.
 *
 *   reducing  bank-style amortising loan: equal monthly instalments; each month's interest is
 *             charged on the balance still owed (rate ÷ 12 per month).
 *   flat      common for hire purchase / microfinance: interest = principal × annual rate × years,
 *             spread evenly; costs more than "reducing" at the same headline rate.
 *
 * Amounts are rounded to `decimals` (0 for TZS-style currencies); the last instalment absorbs the
 * rounding so the schedule always repays the principal exactly.
 */
export type RepaymentMethod = "reducing" | "flat"

export type RepaymentInput = {
  /** Price being financed (after discount and VAT). */
  price: number
  /** Paid up front. */
  deposit: number
  /** Annual interest rate in percent (e.g. 18). */
  ratePa: number
  months: number
  method: RepaymentMethod
  /** One-off arrangement fee, percent of the amount financed, paid up front. */
  feePct?: number
  decimals?: number
}

export type ScheduleRow = { month: number; payment: number; principal: number; interest: number; balance: number }

export type RepaymentPlan = {
  principal: number
  fee: number
  upfront: number
  instalment: number
  totalInterest: number
  totalPayable: number
  /** Effective annual rate: what the flat rate is equal to on a reducing balance. */
  effectiveRatePa: number
  schedule: ScheduleRow[]
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d

export function amortisingPayment(principal: number, monthlyRate: number, months: number): number {
  if (months <= 0) return principal
  if (monthlyRate === 0) return principal / months
  return (principal * monthlyRate) / (1 - (1 + monthlyRate) ** -months)
}

/** The reducing-balance annual rate that gives the same instalment (bisection; good to ~0.01%). */
function effectiveRate(principal: number, instalment: number, months: number): number {
  if (principal <= 0 || months <= 0 || instalment * months <= principal) return 0
  let lo = 0, hi = 5
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (amortisingPayment(principal, mid / 12, months) > instalment) hi = mid
    else lo = mid
  }
  return ((lo + hi) / 2) * 100
}

export function repaymentPlan(input: RepaymentInput): RepaymentPlan {
  const d = input.decimals ?? 0
  const months = Math.max(1, Math.floor(input.months))
  const principal = round(Math.max(0, input.price - Math.max(0, input.deposit)), d)
  const fee = round(principal * Math.max(0, input.feePct ?? 0) / 100, d)
  const r = Math.max(0, input.ratePa) / 100
  const schedule: ScheduleRow[] = []

  if (input.method === "flat") {
    const totalInterest = round(principal * r * (months / 12), d)
    const instalment = round((principal + totalInterest) / months, d)
    const pPart = round(principal / months, d)
    const iPart = round(totalInterest / months, d)
    let balance = principal
    for (let m = 1; m <= months; m++) {
      const last = m === months
      const principalPaid = last ? balance : pPart
      const interestPaid = last ? round(totalInterest - iPart * (months - 1), d) : iPart
      balance = round(balance - principalPaid, d)
      schedule.push({ month: m, payment: round(principalPaid + interestPaid, d), principal: principalPaid, interest: interestPaid, balance })
    }
    return {
      principal, fee, upfront: round(Math.max(0, input.deposit) + fee, d), instalment, totalInterest,
      totalPayable: round(input.deposit + fee + principal + totalInterest, d),
      effectiveRatePa: round(effectiveRate(principal, (principal + totalInterest) / months, months), 2), schedule,
    }
  }

  const mr = r / 12
  const instalment = round(amortisingPayment(principal, mr, months), d)
  let balance = principal
  let totalInterest = 0
  for (let m = 1; m <= months; m++) {
    const interest = round(balance * mr, d)
    const last = m === months
    const principalPaid = last ? balance : round(Math.min(balance, instalment - interest), d)
    balance = round(balance - principalPaid, d)
    totalInterest = round(totalInterest + interest, d)
    schedule.push({ month: m, payment: round(principalPaid + interest, d), principal: principalPaid, interest, balance })
  }
  return {
    principal, fee, upfront: round(Math.max(0, input.deposit) + fee, d), instalment, totalInterest,
    totalPayable: round(input.deposit + fee + principal + totalInterest, d), effectiveRatePa: round(input.ratePa, 2), schedule,
  }
}
