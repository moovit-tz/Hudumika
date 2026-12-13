export type HireBasis = "elapsed_hour" | "meter_hour" | "day"

export const BASIS_LABEL: Record<HireBasis, string> = {
  elapsed_hour: "By the hour",
  meter_hour: "By meter hour",
  day: "By the day",
}

export const ROUNDING_LABEL: Record<string, string> = {
  up: "Round up to whole units",
  half_up: "Round up to the half unit",
  exact: "Exact",
}

export type HireRate = {
  id: string
  asset_id: string
  asset_name: string
  permanent_code: string
  asset_class: string
  meter_type: string
  basis: HireBasis
  rate: number
  currency: string
  minimum_units: number
  rounding: string
  grace_minutes: number
  late_rate: number
  deposit_amount: number
}

export type HireContractRow = {
  id: string
  contract_number: string
  status: string
  basis: HireBasis
  rate: number
  currency: string
  agreed_start: string
  agreed_end: string
  out_at: string | null
  returned_at: string | null
  deposit_required: number
  deposit_held: number
  charge_total: number | null
  invoice_id: string | null
  asset_id: string
  asset_name: string
  permanent_code: string
  customer_name: string
  overdue: boolean
}

export const HIRE_STATUS: Record<string, [string, string]> = {
  reserved: ["Reserved", "g-badge-amber"],
  out: ["Out", "g-badge-blue"],
  returned: ["To settle", "g-badge-orange"],
  settled: ["Settled", "g-badge-green"],
  cancelled: ["Cancelled", "g-badge-gray"],
}
