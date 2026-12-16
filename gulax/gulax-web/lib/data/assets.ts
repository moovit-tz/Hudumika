import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Asset passports, fuel and lifetime cost (Hudumika /v1/gulax/assets, migrations 952–953). API shapes (snake_case). */
export type AssetRow = {
  id: string; permanent_code: string; asset_class: string; name: string; status: "active" | "off_road" | "disposed"
  registration_or_hull: string | null; serial_or_vin: string | null; custodian_name: string | null; ministry_agency: string | null
  branch: string | null; branch_id: string | null; owner_name: string | null; owner_customer_id: string | null; vehicle_record_id: string | null
  vehicle_registration: string | null; meter_type: string; current_meter: string; acquired_meter: string; acquired_on: string | null
  station_name: string | null; cost_centre: string | null; fitted_components: number; last_fuel_at: string | null; disposed_on: string | null
  /** Which industry it belongs to (lib/equipment-types), and its industry-specific facts under specialist_meta.specs. */
  industry_key?: string | null; specialist_meta?: { specs?: Record<string, unknown>; requires_qualified_signoff?: boolean } | null
}
export type Tco = {
  gross_operating_cost: number; recoveries_and_disposal: number; net_tco: number; excluded_cashflows: number
  cost_per_unit: number | null; by_category: Record<string, number>; usage_since_acquisition: number; unit: string
}
export type FuelPeriod = { distance_or_hours: number; litres: number; consumption_rate: number | null; unit: string; incomplete_fills: number; confidence: string }
export type Passport = {
  asset: AssetRow & { make: string | null; model: string | null; year: number | null }
  history: { id: string; event_type: string; effective_at: string; from_value: string | null; to_value: string | null; actor_name: string | null; notes: string | null; evidence_ref: string | null }[]
  components: { id: string; serial_number: string; component_name: string; position_code: string; installed_at: string; removed_at: string | null; status: string; removed_reason: string | null; hours_since_new: string; life_limit_hours: string | null }[]
  costs: { id: string; cost_date: string; category: string; amount: string; currency: string; fx_rate: string; excludes_from_tco: boolean; notes: string | null; voided_at: string | null; void_reason: string | null; created_by_name: string | null }[]
  fuel: { id: string; logged_at: string; meter_reading: string; litres: string; unit_price: string; total_cost: string; full_tank: boolean; source: string; external_ref: string | null }[]
  workshop_invoices: { id: string; invoice_number: string; status: string; bill_date: string; net: number }[]
  tco: Tco
  fuel_trend: { baseline: FuelPeriod; current: FuelPeriod; change_percent: number | null; excess_litres: number; estimated_excess_cost: number; status: string; note: string; lifetime: FuelPeriod }
  currency: string
}
export type FleetRow = {
  id: string; permanent_code: string; name: string; asset_class: string; status: string; branch: string | null; registration: string | null; industry_key?: string | null
  tco: Tco; fuel: { rate: number | null; unit: string; confidence: string; change_percent: number | null; status: string }
}

export const ASSET_CLASSES: [string, string][] = [
  ["car", "Car / light vehicle"], ["motorcycle", "Motorcycle"], ["truck", "Truck"], ["bus", "Bus"], ["trailer", "Trailer"], ["plant", "Plant / earthmoving"],
  ["generator", "Generator"], ["marine", "Boat / marine"], ["aircraft", "Aircraft"], ["agricultural", "Agricultural"], ["other", "Other"],
]
export const METER_LABEL: Record<string, string> = { km: "km", miles: "mi", engine_hours: "engine h", hydraulic_hours: "hydraulic h", flight_hours: "flight h", cycles: "cycles" }

export const listAssets = (q: { q?: string; asset_class?: string; status?: string; vehicle_id?: string; industry?: string } = {}) =>
  hudumika.get<{ assets: AssetRow[] }>("/v1/gulax/assets", q).then(r => r.assets)
export const getPassport = (id: string, asOf?: string) => hudumika.get<Passport>(`/v1/gulax/assets/${id}`, { as_of: asOf })
export const fleetTco = (q: { asset_class?: string; industry?: string } = {}) => hudumika.get<{ currency: string; rows: FleetRow[] }>("/v1/gulax/assets/tco", q)
