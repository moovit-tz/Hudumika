import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Warranty claims against suppliers/manufacturers (Hudumika /v1/gulax/warranty). Settling posts the recovery (migration 963). */
export type WarrantyClaim = {
  id: string; claim_number: string; vehicle_id: string; job_card_id: string | null; claim_type: "parts" | "labour" | "both"
  status: "submitted" | "under_review" | "approved" | "partially_approved" | "rejected" | "settled" | "withdrawn"
  description: string; claimed_amount: string | number; approved_amount: string | number | null; currency: string
  supplier_name: string | null; supplier_ref: string | null; warranty_start: string | null; warranty_end: string | null
  reviewed_at: string | null; settled_at: string | null; notes: string | null; created_at: string
  recovered_amount: string | number | null; recovered_on: string | null; recovered_into: string | null; recovery_reference: string | null
  recovery_journal_id: string | null; recovery_asset_cost_id: string | null
}
export const WARRANTY_STATUS: Record<WarrantyClaim["status"], [string, string]> = {
  submitted: ["Submitted", "g-badge-yellow"], under_review: ["Under review", "g-badge-yellow"], approved: ["Approved", "g-badge-green"],
  partially_approved: ["Partly approved", "g-badge-green"], rejected: ["Rejected", "g-badge-red"], settled: ["Recovered", "g-badge-blue"], withdrawn: ["Withdrawn", "g-badge-gray"],
}
export const listWarrantyClaims = (industry?: string) => hudumika.get<{ claims: WarrantyClaim[] }>("/v1/gulax/warranty", { industry }).then(r => r.claims)
export const getWarrantyClaim = (id: string) => hudumika.get<WarrantyClaim>(`/v1/gulax/warranty/${id}`)
