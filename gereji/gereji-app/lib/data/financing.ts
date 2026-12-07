import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Asset-finance applications (Hudumika /v1/gereji/financing, on FinOps lending records).
 * Disbursement and repayments post to Hudumika's general ledger: disbursement Dr 1140 Loans
 * Receivable / Cr the cash or bank account; repayment Dr the account / Cr 1140 (principal),
 * 4610 Loan Interest Income (interest) and 2150 (any overpayment).
 */
export type Loan = {
  id: string; loan_number: string; borrower_name: string; principal: number; interest_rate: number; interest_method: string; term_months: number
  currency: string; status: string; collateral_desc: string | null; guarantor_name: string | null; created_at: string; approved_at: string | null
  approved_by_name: string | null; customer_id: string; customer_name: string | null; customer_phone: string | null
  disbursed_at?: string | null; disbursed_from_account?: string | null; disbursement_reference?: string | null; disbursed_by_name?: string | null
  maturity_date?: string | null
  specifications: { source?: string; asset_id?: string | null; item?: string; price?: number; deposit?: number }
}
export type ScheduleRow = {
  instalment_no: number; due_date: string; principal_due: number; interest_due: number; total_due: number; balance_after?: number; status?: string
  principal_paid?: number; interest_paid?: number
}
export type Repayment = {
  id: string; amount: number; principal_part: number; interest_part: number; payment_date: string; payment_method: string | null; reference: string | null
  received_into_account: string | null; journal_id: string | null; reversed_at: string | null; reversal_reason: string | null; received_by_name: string | null
}
export type LoanCredit = { id: string; amount: number; status: "held" | "refunded" | "cancelled"; source_repayment_id: string; refunded_at: string | null; refund_reference: string | null }
export type LoanDetail = {
  loan: Loan; asset: { id: string; permanent_code: string; name: string; registration_or_hull: string | null } | null
  schedule: { stored: boolean; rows: ScheduleRow[]; total_interest?: number; total_payable?: number; first_instalment?: number }
  repayments: Repayment[]; credits: LoanCredit[]
  balance: { principal_outstanding: number; interest_outstanding: number; overdue: number; next_due: { due_date: string; amount: number } | null } | null
}
export const LOAN_STATUS: Record<string, [string, string]> = {
  pending: ["Awaiting approval", "g-badge-yellow"], approved: ["Approved", "g-badge-green"], disbursed: ["Disbursed", "g-badge-blue"], active: ["Active", "g-badge-blue"],
  arrears: ["In arrears", "g-badge-red"], restructured: ["Restructured", "g-badge-gray"], closed: ["Closed", "g-badge-gray"], written_off: ["Written off", "g-badge-red"],
}
export const listLoans = (status?: string) => hudumika.get<{ loans: Loan[] }>("/v1/gereji/financing", { status }).then(r => r.loans)
export const getLoan = (id: string) => hudumika.get<LoanDetail>(`/v1/gereji/financing/${id}`)
/** Cash and bank accounts (codes 10xx) money can be paid from or received into. */
export const getMoneyAccounts = () => hudumika.get<{ accounts: { code: string; name: string }[]; reporting_currency: string }>("/v1/gereji/financing/money-accounts")
