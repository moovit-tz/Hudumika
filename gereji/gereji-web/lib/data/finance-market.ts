import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Vehicle-finance marketplace (Hudumika /v1/gereji/finance-market). The dealer originates an application with the
 * customer's consent; verified lenders it is authorised with review it and make offers; one accepted offer becomes an
 * agreement that the lender pays out from its own lending ledger. See docs/gereji/FINANCE_MARKETPLACE.md.
 */
export const CONSENT_TEXT_VERSION = "gereji-finance-consent-2026-12"
export const ASSET_CLASSES = ["car", "motorcycle", "three_wheeler", "truck", "bus", "trailer", "plant", "generator", "marine", "aircraft", "agricultural", "compressor", "other"] as const
export const DOC_KINDS = ["national_id", "driving_licence", "payslip", "bank_statement", "proforma_invoice", "guarantor_id", "insurance_certificate", "deposit_receipt", "other"] as const
export const DOC_LABEL: Record<string, string> = {
  national_id: "National ID", driving_licence: "Driving licence", payslip: "Payslip", bank_statement: "Bank statement", proforma_invoice: "Proforma invoice",
  guarantor_id: "Guarantor's ID", insurance_certificate: "Insurance certificate", deposit_receipt: "Deposit receipt", other: "Other",
}

export type AppRow = {
  id: string; application_number: string; applicant_name: string; vehicle_description: string; currency: string; cash_price: number; requested_amount: number
  status: string; created_at: string; mine: boolean; open_offers: number; agreement_stage: string | null; next_actor: string | null
}
export type Share = { id: string; provider_tenant_id: string; lender_name: string | null; product_name: string; product_version: number; status: string; document_kinds: string[]; insurance_required: boolean; info_request: string | null; decision_note: string | null }
export type Offer = {
  id: string; share_id: string; provider_tenant_id: string; version: number; kind: "indicative" | "approved"; status: string; currency: string
  cash_price: number; deposit: number; amount_financed: number; term_months: number; rate_pct: number; rate_method: string; frequency: string
  fees: number; instalment: number; balloon: number; total_interest: number; total_repayment: number; conditions: string[] | null; valid_until: string
}
export type Agreement = {
  id: string; agreement_number: string; stage: string; provider_tenant_id: string; origin_tenant_id: string; offer_id: string
  deposit_evidence: string | null; insurance_evidence: { insurer?: string; policy_number?: string; valid_to?: string } | null
  disbursement_reference: string | null; dealer_received_at: string | null; handed_over_at: string | null; released_at: string | null; lender_loan_id: string | null
}
export type AppDetail = {
  application: { customer_id: string; vehicle_identifier: string | null; monthly_income: number | null; employment: string | null; applicant_id_number: string | null; guarantor_name: string | null; guarantor_phone: string | null; consent_given_at: string | null; consent_text_version: string | null; asset_class: string; requested_term_months: number; vehicle_description: string; applicant_name: string; id: string; application_number: string; status: string; currency: string; cash_price: number; deposit: number; requested_amount: number }
  viewer: "dealer" | "lender"; shares: Share[]; offers: Offer[]; agreement: Agreement | null
  documents: { id: string; kind: string; file_name: string; file_ref: string; created_at: string }[]
  events: { kind: string; detail: Record<string, unknown>; next_actor: string | null; actor_tenant_id: string; created_at: string }[]
  next_actor: string | null
}
export type Provider = { id: string; provider_tenant_id: string; display_name: string; kind: string; licence_ref: string | null; status: string; verification_status: string; contact_email: string | null; contact_phone: string | null }
export type Product = {
  id: string; product_key: string; version: number; name: string; currency: string; status: string; min_amount: number; max_amount: number
  min_term_months: number; max_term_months: number; rate_pct: number; rate_method: string; frequency: string; min_deposit_pct: number; max_balloon_pct: number; asset_classes: string[]
}
export type DealerAuth = { id: string; provider_tenant_id: string; dealer_tenant_id: string; dealer_name: string; lender_name: string | null; status: string; max_amount: number | null; currency: string }

const M = "/v1/gereji/finance-market"
export const listApplications = () => hudumika.get<{ applications: AppRow[] }>(`${M}/applications`).then(r => r.applications)
export const getApplication = (id: string) => hudumika.get<AppDetail>(`${M}/applications/${id}`)
export const getProvider = () => hudumika.get<{ provider: Provider | null }>(`${M}/provider`).then(r => r.provider)
export const listProducts = () => hudumika.get<{ products: Product[] }>(`${M}/products`).then(r => r.products)
export const listDealerAuths = () => hudumika.get<{ authorisations: DealerAuth[] }>(`${M}/dealers`).then(r => r.authorisations)

export const APP_STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "g-badge-gray"], submitted: ["With lenders", "g-badge-yellow"], offer_accepted: ["Offer accepted", "g-badge-blue"], funded: ["Paid out", "g-badge-blue"],
  handed_over: ["Handed over", "g-badge-green"], closed: ["Paid off", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}
export const STAGE_LABEL: Record<string, string> = {
  contracted: "Contracted: conditions outstanding", conditions_met: "Conditions met: awaiting payout", disbursed: "Paid out to the dealer", dealer_received: "Dealer received the money",
  handed_over: "Vehicle handed over", repaying: "Repaying", paid_off: "Paid off", released: "Ownership released", cancelled: "Cancelled", disbursement_failed: "Payout failed",
}
