import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Insurance marketplace (Hudumika /v1/gereji/insurance-market). A distributor (dealer, workshop, broker)
 * asks verified insurers for quotes with the customer's consent; the customer accepts one quote
 * version; the insurer binds and issues into its own book; claims run through assessment, the
 * workshop's job card and invoice, and settlement. See docs/gereji/INSURANCE_MARKETPLACE.md.
 */
export const ASSET_CLASSES = ["car", "motorcycle", "three_wheeler", "truck", "bus", "trailer", "plant", "generator", "marine", "aircraft", "agricultural", "compressor", "other"] as const
export const COVER_LABEL: Record<string, string> = { comprehensive: "Comprehensive", tpft: "Third party, fire and theft", tpo: "Third party only", act_only: "Act only" }
export const DOC_LABEL: Record<string, string> = {
  national_id: "National ID", driving_licence: "Driving licence", logbook: "Logbook", valuation_report: "Valuation report", inspection_photos: "Inspection photos",
  proposal_form: "Proposal form", police_abstract: "Police abstract", damage_photos: "Damage photos", repair_estimate: "Repair estimate", assessor_report: "Assessor's report",
  repair_invoice: "Repair invoice", release_note: "Release note", certificate: "Certificate", other: "Other",
}
export const REQUEST_STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "g-badge-gray"], submitted: ["With insurers", "g-badge-yellow"], accepted: ["Quote accepted", "g-badge-blue"], bound: ["Policy delivered", "g-badge-green"],
  withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}
export const STAGE: Record<string, [string, string]> = {
  accepted: ["Accepted: awaiting the insurer", "g-badge-yellow"], bound: ["Bound: awaiting issue", "g-badge-blue"], issued: ["Issued", "g-badge-green"],
  delivered: ["In force, delivered", "g-badge-green"], declined: ["Declined by insurer", "g-badge-red"], issuance_failed: ["Issuance failed", "g-badge-red"],
  cancelled: ["Cancelled", "g-badge-gray"], lapsed: ["Lapsed", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}
export const COLLECTION: Record<string, [string, string]> = {
  unpaid: ["Unpaid", "g-badge-gray"], partial: ["Part paid", "g-badge-yellow"], collected: ["Paid", "g-badge-green"], refund_due: ["Refund owed", "g-badge-red"], refunded: ["Refunded", "g-badge-gray"],
}
export const CLAIM_STATUS: Record<string, [string, string]> = {
  reported: ["Reported", "g-badge-yellow"], evidence_requested: ["Evidence requested", "g-badge-yellow"], assessing: ["Being assessed", "g-badge-blue"],
  authorised: ["Repair authorised", "g-badge-blue"], in_repair: ["In repair", "g-badge-blue"], invoiced: ["Invoiced", "g-badge-blue"], settled: ["Settled", "g-badge-green"],
  disputed: ["Disputed", "g-badge-red"], denied: ["Denied", "g-badge-red"], closed: ["Closed", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"],
}
export const ACTOR: Record<string, string> = { distributor: "Distributor", insurer: "Insurer", workshop: "Workshop", customer: "Customer" }

export type Addon = { key: string; label: string; rate_pct?: number; flat?: number; premium?: number }
export type RequestRow = {
  id: string; request_number: string; source?: string; holder_name: string; asset_description: string; asset_class: string; sum_insured: number; currency: string
  cover_type: string; status: string; created_at: string; insurers?: number; open_quotes?: number; binding_stage: string | null; share_id?: string; share_status?: string; distributor_name?: string
}
export type Share = { id: string; product_id: string; provider_tenant_id: string; insurer_name: string | null; product_name: string; product_version: number; status: string; document_kinds: string[]; info_request: string | null; decision_note: string | null }
export type Quote = {
  id: string; share_id: string; provider_tenant_id: string; version: number; status: string; currency: string; sum_insured: number; cover_type: string; cover_start: string; cover_end: string
  base_premium: number; addons: Addon[]; addons_premium: number; levy: number; policy_fee: number; total_payable: number; excess_pct: number; excess_min: number
  limits: { label: string; amount: number }[]; exclusions: string[]; terms_text: string; conditions: string[]; valid_until: string
}
export type Money = { id: string; kind: string; amount: number; commission: number; currency: string; reference: string; occurred_on: string; recorded_by_tenant: string; journal_id: string | null; mine: boolean; acknowledged: boolean }
export type Endorsement = { id: string; seq: number; kind: string; effective_date: string; changes: Record<string, unknown>; premium_delta: number; status: string; note: string | null }
export type ClaimRow = {
  id: string; claim_ref: string; status: string; claimed_amount: number; approved_amount: number | null; excess_amount: number | null; insurer_payable: number | null
  insurer_settled: number; customer_payable: number | null; customer_settled: number
}
export type Binding = {
  id: string; binding_number: string; quote_id: string; provider_tenant_id: string; origin_tenant_id: string; stage: string; collector: "insurer" | "distributor"; payment_terms: string
  premium_due: number; premium_collected: number; premium_refunded: number; premium_remitted: number; commission_pct: number; commission_settled: number; collection_status: string
  policy_number: string | null; certificate_ref: string | null; cover_start: string; cover_end: string; issuance_error: string | null; decision_note: string | null
  renewed_by_request_id: string | null; refund_owed: number; next: { actor: string | null; action: string }
  endorsements: Endorsement[]; money: Money[]; claims: ClaimRow[]
}
export type RequestDetail = {
  request: {
    id: string; request_number: string; source: string; customer_id: string; holder_name: string; holder_phone: string | null; holder_email: string | null; holder_id_number: string | null
    asset_class: string; asset_description: string; asset_identifier: string | null; asset_year: number | null; use_type: string; sum_insured: number; currency: string; cover_type: string
    cover_start: string; finance_application_id: string | null; interested_party: string | null; renewal_of_binding_id: string | null; consent_given_at: string | null; status: string
  }
  role: "distributor" | "insurer"; shares: Share[]; quotes: Quote[]; bindings: Binding[]
  documents: { id: string; kind: string; file_name: string; file_ref: string; created_at: string }[]
  events: { kind: string; detail: Record<string, unknown>; next_actor: string | null; actor_tenant_id: string; created_at: string }[]
}
export type ClaimDetail = {
  claim: ClaimRow & {
    binding_id: string; incident_date: string; incident_type: string; description: string; location: string | null; police_ref: string | null; assessor_name: string | null
    assessed_amount: number | null; assessment_note: string | null; authorisation_ref: string | null; job_card_id: string | null; repair_invoice_id: string | null; invoiced_amount: number | null
    dispute_note: string | null; denial_reason: string | null
  }
  role: "insurer" | "workshop" | "distributor"; is_workshop: boolean
  policy: { binding_number?: string; policy_number?: string; cover_start?: string; cover_end?: string; holder_name?: string; holder_phone?: string | null; asset_description?: string; asset_identifier?: string | null; excess_pct?: number; excess_min?: number; cover_type?: string; currency?: string; insurer_name?: string | null }
  documents: { id: string; kind: string; file_name: string; file_ref: string; created_at: string }[]
  money: { id: string; kind: string; amount: number; currency: string; reference: string; occurred_on: string }[]
  events: { kind: string; detail: Record<string, unknown>; next_actor: string | null; created_at: string }[]
  reconciliation: { claimed: number; approved: number | null; excess: number; invoiced: number | null; insurer_payable: number; insurer_outstanding: number; customer_payable: number; customer_outstanding: number; balanced: boolean; issues: string[] }
}
export type ClaimListRow = ClaimRow & { binding_number: string | null; policy_number: string | null; holder_name: string | null; asset_description: string | null; insurer_name: string | null; my_role: string; created_at: string }
export type Provider = { id: string; provider_tenant_id: string; jurisdictions: string[]; display_name: string; kind: string; licence_ref: string | null; status: string; verification_status: string; verification_note: string | null; contact_email: string | null; contact_phone: string | null }
export type Product = {
  id: string; product_key: string; version: number; name: string; line: string; cover_type: string; currency: string; status: string; asset_classes: string[]
  min_sum_insured: number; max_sum_insured: number; base_rate_pct: number; min_premium: number; policy_fee: number; levy_pct: number; excess_pct: number; excess_min: number
  addons: Addon[]; exclusions: string[]; term_months: number; quote_valid_days: number
}
export type DistributorAuth = { id: string; provider_tenant_id: string; distributor_tenant_id: string; distributor_name: string; insurer_name: string | null; role: string; commission_pct: number; may_collect_premium: boolean; status: string }

const M = "/v1/gereji/insurance-market"
export const listRequests = () => hudumika.get<{ originated: RequestRow[]; received: RequestRow[] }>(`${M}/requests`)
export const getRequest = (id: string) => hudumika.get<RequestDetail>(`${M}/requests/${id}`)
export const listClaims = () => hudumika.get<{ claims: ClaimListRow[] }>(`${M}/claims`).then(r => r.claims)
export const getClaim = (id: string) => hudumika.get<ClaimDetail>(`${M}/claims/${id}`)
export const getProvider = () => hudumika.get<{ provider: Provider | null }>(`${M}/provider`).then(r => r.provider)
export const listProducts = () => hudumika.get<{ products: Product[] }>(`${M}/products`).then(r => r.products)
export const listDistributors = () => hudumika.get<{ authorisations: DistributorAuth[] }>(`${M}/distributors`).then(r => r.authorisations)
export type Report = {
  as_insurer: { written: { collector: string; currency: string; policies: number; premium: number; net_collected: number; remitted: number; commission_settled: number }[]; remittance_due: { distributor: string; currency: string; outstanding: number }[] }
  as_distributor: { sold: { currency: string; policies: number; premium: number; commission_earned: number; premium_held_for_insurers: number }[] }
  flows: { kind: string; currency: string; n: number; amount: number; commission: number }[]
  refunds_owed: { binding_number: string; owed: number; holder: string }[]
  claims: { status: string; n: number; claimed: number; approved: number; excess: number; insurer_payable: number; insurer_settled: number; customer_payable: number; customer_settled: number }[]
  ledger: { accounts: { code: string; name: string; balance: number }[]; unposted_movements: unknown[]; mismatched_journals: unknown[]; reconciled: boolean }
}
export const getReport = (q: { from?: string; to?: string }) => hudumika.get<Report>(`${M}/reports`, Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, string>)
