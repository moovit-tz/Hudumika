/**
 * Quote cost build-up — see docs/prd/ANGA-PartsOS-PRD.md M5.4. Pure, no I/O.
 * All *Minor fields are integer minor units (ADR-0001 decision 3) — never floats.
 * The quote total is always the sum of line sell prices, computed here, never a
 * separately-entered figure that could drift from its components.
 */
export type QuoteLineInput = {
  partCostMinor: number
  freightMinor: number
  dutyVatMinor: number
  clearanceFeeMinor: number
  handlingMinor: number
  marginPercent: number
}

export type QuoteLineTotals = {
  lineCostMinor: number
  marginMinor: number
  sellPriceMinor: number
}

export function computeQuoteLine(input: QuoteLineInput): QuoteLineTotals {
  const lineCostMinor = Math.round(
    input.partCostMinor + input.freightMinor + input.dutyVatMinor + input.clearanceFeeMinor + input.handlingMinor,
  )
  const marginMinor = Math.round(lineCostMinor * (input.marginPercent / 100))
  const sellPriceMinor = lineCostMinor + marginMinor
  return { lineCostMinor, marginMinor, sellPriceMinor }
}

export type QuoteTotals = {
  subtotalMinor: number
  marginTotalMinor: number
  totalMinor: number
}

export function computeQuoteTotals(lines: QuoteLineTotals[]): QuoteTotals {
  const subtotalMinor = lines.reduce((sum, l) => sum + l.lineCostMinor, 0)
  const marginTotalMinor = lines.reduce((sum, l) => sum + l.marginMinor, 0)
  const totalMinor = lines.reduce((sum, l) => sum + l.sellPriceMinor, 0)
  return { subtotalMinor, marginTotalMinor, totalMinor }
}
