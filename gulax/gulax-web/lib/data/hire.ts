import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import {
  BASIS_LABEL,
  ROUNDING_LABEL,
  HIRE_STATUS,
  type HireBasis,
  type HireRate,
  type HireContractRow,
} from "./hire-labels"

export { BASIS_LABEL, ROUNDING_LABEL, HIRE_STATUS }
export type { HireBasis, HireRate, HireContractRow }

/**
 * Hire of the workspace's own assets by elapsed hour, meter hour or day (Hudumika
 * /v1/gulax/hire, migration 962). Deposits are held as a liability (2180) and applied or
 * refunded at settlement; the charge is one FinOps invoice.
 */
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

export const listHireRates = (assetId?: string, industry?: string) => hudumika.get<{ rates: HireRate[] }>("/v1/gulax/hire/rates", { asset_id: assetId, industry }).then(r => r.rates)
export const listHireContracts = (status?: string, industry?: string) => hudumika.get<{ contracts: HireContractRow[] }>("/v1/gulax/hire/contracts", { status, industry }).then(r => r.contracts)
export const getHireContract = (id: string) => hudumika.get<HireDetail>(`/v1/gulax/hire/contracts/${id}`)
