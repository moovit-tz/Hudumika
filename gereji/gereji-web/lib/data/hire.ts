import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Hire of the workspace's own assets by elapsed hour, meter hour or day (Hudumika
 * /v1/gereji/hire, migration 962). Deposits are held as a liability (2180) and applied or
 * refunded at settlement; the charge is one FinOps invoice.
 */
export type HireBasis = "elapsed_hour" | "meter_hour" | "day"
export const BASIS_LABEL: Record<HireBasis, string> = { elapsed_hour: "By the hour", meter_hour: "By meter hour", day: "By the day" }
export const ROUNDING_LABEL: Record<string, string> = { up: "Round up to whole units", half_up: "Round up to the half unit", exact: "Exact" }
export type HireRate = {
  id: string; asset_id: string; asset_name: string; permanent_code: string; asset_class: string; meter_type: string; basis: HireBasis
  rate: number; currency: string; minimum_units: number; rounding: string; grace_minutes: number; late_rate: number; deposit_amount: number
}
export type HireContractRow = {
  id: string; contract_number: string; status: string; basis: HireBasis; rate: number; currency: string; agreed_start: string; agreed_end: string
  out_at: string | null; returned_at: string | null; deposit_required: number; deposit_held: number; charge_total: number | null; invoice_id: string | null
  asset_id: string; asset_name: string; permanent_code: string; customer_name: string; overdue: boolean
}
export type HireLine = { kind: "hire" | "late"; units: number; unit: string; rate: number; amount: number; explanation: string }
export type HireDetail = {
  contract: HireContractRow & {
    customer_id: string; minimum_units: number; rounding: string; grace_minutes: number; late_rate: number; out_meter: number | null; return_meter: number | null
    deposit_applied: number; deposit_refunded: number; return_condition: string | null; notes: string | null
  }
  asset: { id: string; permanent_code: string; name: string; asset_class: string; meter_type: string; current_meter: number }
  customer: { id: string; name: string; phone: string | null }
  events: { kind: string; detail: Record<string, unknown>; amount: number | null; journal_id: string | null; created_at: string; actor_name: string | null }[]
  invoice: { id: string; invoice_number: string; status: string; received: number } | null
  charges: { lines: HireLine[]; damage: { id: string; description: string; amount: string | number; decision: "charge" | "waive"; reason: string | null }[]; total: number | null } | { error: string } | null
}
export const HIRE_STATUS: Record<string, [string, string]> = {
  reserved: ["Reserved", "g-badge-yellow"], out: ["Out", "g-badge-blue"], returned: ["Returned · to settle", "g-badge-yellow"],
  settled: ["Settled", "g-badge-green"], cancelled: ["Cancelled", "g-badge-gray"],
}
export const listHireRates = (assetId?: string) => hudumika.get<{ rates: HireRate[] }>("/v1/gereji/hire/rates", { asset_id: assetId }).then(r => r.rates)
export const listHireContracts = (status?: string) => hudumika.get<{ contracts: HireContractRow[] }>("/v1/gereji/hire/contracts", { status }).then(r => r.contracts)
export const getHireContract = (id: string) => hudumika.get<HireDetail>(`/v1/gereji/hire/contracts/${id}`)
