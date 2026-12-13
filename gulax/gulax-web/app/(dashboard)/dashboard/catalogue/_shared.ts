/** Provenance tiers as the catalogue shows them. A scan or an import never makes a part "verified genuine". */
export const TIER_BADGE: Record<string, { label: string; cls: string; help: string }> = {
  verified_genuine: { label: "Verified genuine", cls: "g-badge-green", help: "Checked against manufacturer evidence by a named verifier." },
  supplier_declared: { label: "Supplier declared", cls: "g-badge-blue", help: "The supplier says it is genuine; not independently verified." },
  approved_alternative: { label: "Approved alternative", cls: "g-badge-purple", help: "A non-OEM part approved for this use." },
  remanufactured: { label: "Remanufactured", cls: "g-badge-yellow", help: "Rebuilt to specification." },
  unverified: { label: "Unverified", cls: "g-badge-gray", help: "No provenance evidence recorded." },
  suspect: { label: "Suspect", cls: "g-badge-red", help: "Flagged as possibly counterfeit; do not fit." },
}
