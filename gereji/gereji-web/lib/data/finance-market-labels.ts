/**
 * Finance marketplace status and stage labels. Plain data with no server imports, so both server
 * pages and client components can use it; lib/data/finance-market.ts re-exports it.
 */
export const APP_STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "g-badge-gray"], submitted: ["With lenders", "g-badge-yellow"], offer_accepted: ["Offer accepted", "g-badge-blue"], funded: ["Paid out", "g-badge-blue"],
  handed_over: ["Handed over", "g-badge-green"], closed: ["Paid off", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}
export const STAGE_LABEL: Record<string, string> = {
  contracted: "Contracted: conditions outstanding", conditions_met: "Conditions met: awaiting payout", disbursed: "Paid out to the dealer", dealer_received: "Dealer received the money",
  handed_over: "Vehicle handed over", repaying: "Repaying", paid_off: "Paid off", released: "Ownership released", cancelled: "Cancelled", disbursement_failed: "Payout failed",
}
