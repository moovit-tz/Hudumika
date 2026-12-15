import { Bike, Car, Cog, Construction, Container, Plane, Puzzle, Sailboat, Ship, Shovel, Tractor, Truck, Zap, type LucideIcon } from "lucide-react"

/** Provenance tiers as the catalogue shows them. A scan or an import never makes a part "verified genuine". */
export const TIER_BADGE: Record<string, { label: string; cls: string; help: string }> = {
  verified_genuine: { label: "Verified genuine", cls: "g-badge-green", help: "Checked against manufacturer evidence by a named verifier." },
  supplier_declared: { label: "Supplier declared", cls: "g-badge-blue", help: "The supplier says it is genuine; not independently verified." },
  approved_alternative: { label: "Approved alternative", cls: "g-badge-purple", help: "A non-OEM part approved for this use." },
  remanufactured: { label: "Remanufactured", cls: "g-badge-yellow", help: "Rebuilt to specification." },
  unverified: { label: "Unverified", cls: "g-badge-gray", help: "No provenance evidence recorded." },
  suspect: { label: "Suspect", cls: "g-badge-red", help: "Flagged as possibly counterfeit; do not fit." },
}

/** The badge for one part. "Verified genuine" with nobody named as the verifier is only a claim, and says so. */
export function tierOf(p: { provenance_tier: string; provenance_issuer?: string | null }) {
  if (p.provenance_tier === "verified_genuine" && !p.provenance_issuer) {
    return { label: "Genuine, no proof", cls: "g-badge-gray", help: "Marked as genuine, but no one is recorded as having checked it." }
  }
  return TIER_BADGE[p.provenance_tier] ?? { label: p.provenance_tier, cls: "g-badge-gray", help: "" }
}

/** Every asset class Hudumika accepts, with the icon that stands in when there's no photo. */
export const CLASS_ICON: Record<string, LucideIcon> = {
  car: Car, motorcycle: Bike, commercial: Truck, trailer: Container, tractor: Tractor, implement: Shovel, plant: Construction,
  boat: Ship, yacht: Sailboat, aircraft: Plane, generator: Zap, engine: Cog, component: Puzzle,
}
export const CLASSES = Object.keys(CLASS_ICON)
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
