/**
 * Hire-reservation double-booking check — see docs/prd/ANGA-PartsOS-PRD.md M7.5. Pure, no I/O.
 * Standing in for the PostgreSQL exclusion constraint the PRD asks for (SQLite has neither
 * the feature nor a range type — see this sprint's plan notes / ADR-0001's tenancy tradeoff
 * for the same kind of substitution).
 *
 * End dates are exclusive: [d1, d5) and [d5, d10) do NOT overlap — a unit returned in the
 * morning can go back out the same day. This is a deliberate choice, not an edge-case bug.
 */
export type DateInterval = {
  startDate: Date
  endDate: Date
}

export function intervalsOverlap(a: DateInterval, b: DateInterval): boolean {
  return a.startDate.getTime() < b.endDate.getTime() && b.startDate.getTime() < a.endDate.getTime()
}

export function hasConflictingReservation(candidate: DateInterval, existingActive: DateInterval[]): boolean {
  return existingActive.some(r => intervalsOverlap(candidate, r))
}
