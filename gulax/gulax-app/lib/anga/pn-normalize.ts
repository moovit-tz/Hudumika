/**
 * Part-number normalisation for search. Pure, no I/O — see docs/prd/ANGA-PartsOS-PRD.md M1.1.
 * "AN960-10" and "an960 10" must normalise to the same value.
 */
export function normalizePN(pn: string): string {
  return pn.toUpperCase().replace(/[^A-Z0-9]/g, "")
}
