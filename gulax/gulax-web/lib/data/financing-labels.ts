/** Loan status labels. Plain data (no server imports) for server pages and client components; lib/data/financing.ts re-exports it. */
export const LOAN_STATUS: Record<string, [string, string]> = {
  pending: ["Awaiting approval", "g-badge-yellow"], approved: ["Approved", "g-badge-green"], disbursed: ["Disbursed", "g-badge-blue"], active: ["Active", "g-badge-blue"],
  arrears: ["In arrears", "g-badge-red"], restructured: ["Restructured", "g-badge-gray"], closed: ["Closed", "g-badge-gray"], written_off: ["Written off", "g-badge-red"],
}
