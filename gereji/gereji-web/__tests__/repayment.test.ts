import { describe, it, expect } from "vitest"
import { repaymentPlan, amortisingPayment } from "@/lib/repayment"

/** Quote calculator ▸ pay over time (lib/repayment.ts). */
describe("repaymentPlan", () => {
  it("reducing balance: standard amortising instalment, schedule repays the principal exactly", () => {
    const p = repaymentPlan({ price: 1_200_000, deposit: 200_000, ratePa: 18, months: 12, method: "reducing" })
    expect(p.principal).toBe(1_000_000)
    // 1,000,000 at 1.5%/month over 12 months ≈ 91,680.
    expect(p.instalment).toBe(Math.round(amortisingPayment(1_000_000, 0.015, 12)))
    expect(p.instalment).toBe(91680)
    expect(p.schedule).toHaveLength(12)
    expect(p.schedule.at(-1)!.balance).toBe(0)
    expect(p.schedule.reduce((s, r) => s + r.principal, 0)).toBe(1_000_000)
    expect(p.totalPayable).toBe(200_000 + 1_000_000 + p.totalInterest)
  })

  it("flat rate: interest on the full principal for the whole term", () => {
    const p = repaymentPlan({ price: 1_000_000, deposit: 0, ratePa: 18, months: 12, method: "flat" })
    expect(p.totalInterest).toBe(180_000)
    expect(p.instalment).toBe(98_333)
    expect(p.schedule.reduce((s, r) => s + r.payment, 0)).toBe(1_180_000)
    expect(p.schedule.at(-1)!.balance).toBe(0)
    // A flat 18% costs about the same as ~32% on a reducing balance.
    expect(p.effectiveRatePa).toBeGreaterThan(31)
    expect(p.effectiveRatePa).toBeLessThan(34)
  })

  it("zero interest splits evenly; the fee is paid up front", () => {
    const p = repaymentPlan({ price: 600_000, deposit: 0, ratePa: 0, months: 6, method: "reducing", feePct: 2 })
    expect(p.instalment).toBe(100_000)
    expect(p.totalInterest).toBe(0)
    expect(p.fee).toBe(12_000)
    expect(p.upfront).toBe(12_000)
    expect(p.totalPayable).toBe(612_000)
  })

  it("a deposit at or above the price leaves nothing to finance", () => {
    const p = repaymentPlan({ price: 500_000, deposit: 600_000, ratePa: 20, months: 6, method: "reducing" })
    expect(p.principal).toBe(0)
    expect(p.instalment).toBe(0)
  })

  it("keeps decimals for currencies that use them", () => {
    const p = repaymentPlan({ price: 1000, deposit: 0, ratePa: 12, months: 3, method: "reducing", decimals: 2 })
    expect(p.instalment).toBeCloseTo(340.02, 2)
    expect(p.schedule.at(-1)!.balance).toBe(0)
  })
})
