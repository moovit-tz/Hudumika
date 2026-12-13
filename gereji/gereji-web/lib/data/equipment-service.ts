import "server-only"
import { gulaxApi } from "@/lib/hudumika/gulax-api"

/** One machine's service plan items, as evaluated by gereji-api (what is due, and why). */
export type ScheduleItem = {
  id: string; component_id?: string | null; task_code: string; title: string; meter_unit: string; requires_sign_off: boolean
  interval_days: number | null; interval_meter: string | number | null
  evaluated: { status: "ok" | "due_soon" | "due" | "overdue" | string; due_reason: string; next_due_at: string | null; next_due_meter: number | null; meter_is_stale: boolean; days_since_meter: number | null }
}

export type ServiceCard = {
  id: string; card_number: string; service_date: string; provider_name: string | null; meter_reading: string | null; meter_unit: string | null
  components_serviced: { name?: string; status?: string }[]; parts_fitted: { name?: string; part_number?: string | null; quantity?: number }[]
  deferred_work: { title?: string; reason?: string }[]; findings: string | null; signed_off_name: string | null; booking_id: string | null
}

/** Due items, most urgent first; null when the service side can't be reached (the page says so instead of "nothing due"). */
export async function getSchedule(assetId: string): Promise<ScheduleItem[] | null> {
  try {
    const d = await gulaxApi.get<{ schedule: ScheduleItem[] }>(`/v1/gulax/service-plans/assets/${encodeURIComponent(assetId)}/schedule`)
    const rank: Record<string, number> = { overdue: 0, due: 1, due_soon: 2 }
    return [...(d.schedule ?? [])].sort((a, b) => (rank[a.evaluated?.status] ?? 3) - (rank[b.evaluated?.status] ?? 3))
  } catch {
    return null
  }
}

export async function listServiceCards(assetId: string): Promise<ServiceCard[] | null> {
  try {
    return (await gulaxApi.get<{ cards: ServiceCard[] }>(`/v1/gulax/assets/${encodeURIComponent(assetId)}/service-cards`)).cards ?? []
  } catch {
    return null
  }
}
