import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Yard, visits and wash (Hudumika /v1/gulax/yard). Shapes are the API's (snake_case). */
export type Space = {
  id: string; branch_id: string; zone: string; code: string; space_type: string; size_class: string; active: boolean; blocked_reason: string | null
  visit_id: string | null; occupant: string | null; visit_number: string | null; reserved_for: string | null; next_reservation_at: string | null
}
export type BoardVisit = {
  id: string; visit_number: string; branch_id?: string; branch_name?: string | null
  customer_id?: string | null; vehicle_id?: string | null
  registration: string; size_class?: string | null
  driver_name?: string | null; driver_phone?: string | null
  vehicle_make?: string | null; vehicle_model?: string | null; vehicle_year?: number | null; vehicle_color?: string | null
  customer_name: string | null; customer_phone?: string | null; customer_email?: string | null
  job_card_id: string | null; job_reference?: string | null
  space_code: string | null; space_type: string | null; space_zone?: string | null
  status: string; next_action: string | null; arrived_at: string; keys_holder: string | null
  hours_on_site: number; open_holds: number
  hourly_rate?: number; currency?: string; parking_due?: number; washes_due?: number; job_due?: number; billable_total?: number
}
export type Board = {
  occupancy: { space_type: string; total: number; occupied: number; blocked: number; reserved: number }[]
  on_site: BoardVisit[]; overstays: BoardVisit[]; uncollected: BoardVisit[]
  arrivals: { id: string; visit_number: string; registration: string; expected_at: string | null; arrival_type: string; customer_name: string | null }[]
  washes_today: { id: string; registration: string; starts: string; ends: string; status: string; service: string; lane: string }[]
}
export type ParkingCharge = { minutes_on_site: number; chargeable_minutes: number; billed_hours: number; hourly_total: number; nights: number; overnight_total: number; lost_ticket_fee: number; total: number; waived: boolean; lines: string[] }
export type VisitDetail = {
  visit: {
    id: string; visit_number: string; branch_id: string; registration: string; size_class: string; status: string; next_action: string | null
    arrival_type: string; booking_ref: string | null; driver_name: string | null; driver_phone: string | null; arrived_at: string | null; collected_at: string | null
    collected_by_name: string | null; keys_holder: string | null; handover_acknowledged: boolean; parking_waived: boolean; waiver_reason: string | null
    invoice_id: string | null; job_card_id: string | null; customer_id: string | null; vehicle_id: string | null; current_space_id: string | null; expected_at: string | null
  }
  branch: { id: string; name: string }
  customer: { id: string; name: string; phone: string | null } | null
  job_card: { id: string; status: string; reference: string; invoice_id: string | null } | null
  movements: { id: string; moved_at: string; from_code: string | null; to_code: string | null; to_type: string | null; moved_by_name: string | null; notes: string | null }[]
  keys: { id: string; action: string; holder: string; key_tag: string | null; at: string; recorded_by_name: string | null; note: string | null }[]
  photos: { id: string; stage: string; url: string; note: string | null; at: string }[]
  holds: { id: string; reason: string; placed_at: string; cleared_at: string | null; clear_note: string | null }[]
  washes: { id: string; service: string; starts: string; ends: string; status: string; price: string; package_id: string | null; invoice_id: string | null }[]
  tariff: { name: string; currency: string } | null
  parking: ParkingCharge | null
}
const Y = "/v1/gulax/yard"
export const getBoard = (branchId: string) => hudumika.get<Board>(`${Y}/board`, { branch_id: branchId })
export const getSpaces = (branchId: string) => hudumika.get<{ spaces: Space[] }>(`${Y}/spaces`, { branch_id: branchId }).then(r => r.spaces)
export const getVisit = (id: string) => hudumika.get<VisitDetail>(`${Y}/visits/${id}`)
export const getTariffs = (branchId: string) => hudumika.get<{ tariffs: { id: string; name: string; currency: string; grace_minutes: number; hourly_rate: string; daily_cap: string | null; overnight_fee: string; overnight_cutoff: string; lost_ticket_fee: string; effective_from: string; effective_to: string | null }[] }>(`${Y}/tariffs`, { branch_id: branchId }).then(r => r.tariffs)
export const getWashServices = (branchId?: string) => hudumika.get<{ services: { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }[] }>(`${Y}/wash/services`, { branch_id: branchId }).then(r => r.services)
