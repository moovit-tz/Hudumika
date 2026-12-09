import { describe, it, expect } from "vitest"
import { computeQuoteLine, computeQuoteTotals } from "@/lib/anga/quote-costing"

describe("computeQuoteLine", () => {
  it("sums cost components into lineCostMinor", () => {
    const r = computeQuoteLine({ partCostMinor: 10000, freightMinor: 2000, dutyVatMinor: 1500, clearanceFeeMinor: 500, handlingMinor: 300, marginPercent: 0 })
    expect(r.lineCostMinor).toBe(14300)
  })

  it("applies 0% margin (sellPrice equals lineCost)", () => {
    const r = computeQuoteLine({ partCostMinor: 10000, freightMinor: 0, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 0 })
    expect(r.marginMinor).toBe(0)
    expect(r.sellPriceMinor).toBe(10000)
  })

  it("applies 15% margin correctly", () => {
    const r = computeQuoteLine({ partCostMinor: 10000, freightMinor: 0, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 15 })
    expect(r.marginMinor).toBe(1500)
    expect(r.sellPriceMinor).toBe(11500)
  })

  it("rounds margin at an uneven percentage (33%) without losing minor units", () => {
    const r = computeQuoteLine({ partCostMinor: 999, freightMinor: 0, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 33 })
    // 999 * 0.33 = 329.67 -> rounds to 330
    expect(r.marginMinor).toBe(330)
    expect(r.sellPriceMinor).toBe(1329)
  })

  it("handles an all-zero-cost line", () => {
    const r = computeQuoteLine({ partCostMinor: 0, freightMinor: 0, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 20 })
    expect(r.lineCostMinor).toBe(0)
    expect(r.marginMinor).toBe(0)
    expect(r.sellPriceMinor).toBe(0)
  })

  it("sellPriceMinor always equals lineCostMinor + marginMinor (no independent total)", () => {
    const cases = [
      { partCostMinor: 12345, freightMinor: 678, dutyVatMinor: 90, clearanceFeeMinor: 12, handlingMinor: 3, marginPercent: 7 },
      { partCostMinor: 500000, freightMinor: 25000, dutyVatMinor: 80000, clearanceFeeMinor: 15000, handlingMinor: 5000, marginPercent: 12.5 },
      { partCostMinor: 1, freightMinor: 1, dutyVatMinor: 1, clearanceFeeMinor: 1, handlingMinor: 1, marginPercent: 99 },
    ]
    for (const input of cases) {
      const r = computeQuoteLine(input)
      expect(r.sellPriceMinor).toBe(r.lineCostMinor + r.marginMinor)
    }
  })
})

describe("computeQuoteTotals", () => {
  it("sums multiple lines and the total equals the sum of sell prices", () => {
    const lines = [
      computeQuoteLine({ partCostMinor: 10000, freightMinor: 2000, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 10 }),
      computeQuoteLine({ partCostMinor: 5000, freightMinor: 500, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 0, marginPercent: 20 }),
    ]
    const totals = computeQuoteTotals(lines)
    expect(totals.subtotalMinor).toBe(lines[0].lineCostMinor + lines[1].lineCostMinor)
    expect(totals.marginTotalMinor).toBe(lines[0].marginMinor + lines[1].marginMinor)
    expect(totals.totalMinor).toBe(lines[0].sellPriceMinor + lines[1].sellPriceMinor)
    expect(totals.totalMinor).toBe(totals.subtotalMinor + totals.marginTotalMinor)
  })

  it("returns zeros for an empty quote", () => {
    const totals = computeQuoteTotals([])
    expect(totals).toEqual({ subtotalMinor: 0, marginTotalMinor: 0, totalMinor: 0 })
  })
})
