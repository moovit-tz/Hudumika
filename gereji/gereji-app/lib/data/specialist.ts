import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Specialist workshops (Hudumika /v1/gereji, migration 966). */
export type SyncConflict = {
  id: string; op_id: string; device_id: string; op_type: "meter_reading" | "part_issue" | "job_line" | "asset_event"; job_card_id: string | null; asset_id: string | null
  captured_at: string; payload: Record<string, unknown>; result: { error?: string; message?: string } | null; created_at: string; submitted_by_name: string | null
}
export type LoadTest = {
  id: string; tested_at: string; rated_kw: number; load_kw: number; duration_minutes: number; fuel_litres: number | null; voltage_v: string | null; frequency_hz: string | null
  meter_source: string; result: "pass" | "fail"; notes: string | null; tested_by_name: string | null; load_pct: number; energy_kwh: number
  litres_per_hour: number | null; litres_per_kwh: number | null; meter_hours: number | null
}
export type LoadComparison = { from: string; to: string; load_pct: [number, number]; litres_per_kwh: [number, number]; change_pct: number }
export type ComponentHistory = {
  component: { id: string; component_name: string; position_code: string; serial_number: string; hours_since_new: number }
  lines: { id: string; description: string; quantity: number; rate: number; charge_to: string; job_reference: string; job_card_id: string; work_date: string; invoice_id: string | null }[]
  totals: { lines: number; charged_to_customer: number; not_charged: number }; note: string
}
export const listSyncConflicts = () => hudumika.get<{ conflicts: SyncConflict[] }>("/v1/gereji/field-sync/conflicts").then(r => r.conflicts)
export const getLoadTests = (assetId: string) => hudumika.get<{ tests: LoadTest[]; comparisons: LoadComparison[] }>(`/v1/gereji/assets/${assetId}/load-tests`)
export const getComponentHistory = (assetId: string, componentId: string) => hudumika.get<ComponentHistory>(`/v1/gereji/assets/${assetId}/components/${componentId}/service-history`)

export type ComponentJobRow = { id: string; job_number: string; work_type: string; work_scope: string; status: string; created_at: string; serial: string | null; condition: string; pn: string; part_description: string | null; open_findings: number }
export type AngaUnit = { id: string; serial: string | null; condition: string; pn: string; description: string | null }
export type CertifyingStaff = { id: string; user_id: string; name: string; authorisation_ref: string; release_types: string[]; ata_chapters: string[]; valid_from: string; valid_to: string; revoked_at: string | null }
export type ComponentJobDetail = {
  job: ComponentJobRow & { stock_unit_id: string; performed_by: string | null; work_completed_at: string | null; ata_chapter: string | null }
  findings: { id: string; description: string; status: string; rectification: string | null; created_at: string; closed_at: string | null }[]
  release_attempts: { id: string; release_type: string; outcome: "released" | "blocked"; reasons: string[]; authorisation_ref: string | null; created_at: string; attempted_by_name: string | null }[]
}
export const listComponentJobs = () => hudumika.get<{ jobs: ComponentJobRow[]; units: AngaUnit[] }>("/v1/gereji/anga/component-jobs")
export const getComponentJob = (id: string) => hudumika.get<ComponentJobDetail>(`/v1/gereji/anga/component-jobs/${id}`)
export const listCertifyingStaff = () => hudumika.get<{ staff: CertifyingStaff[]; users: { id: string; name: string }[] }>("/v1/gereji/anga/certifying-staff")
