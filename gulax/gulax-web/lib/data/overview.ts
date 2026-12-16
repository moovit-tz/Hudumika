import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { uiStatus, type HudumikaStage } from "./job-status"

/** The workshop overview (GMS dashboard), from Hudumika's /v1/gulax/overview. */
type ApiOverview = {
  active_jobs: number; pending_jobs: number; overdue_jobs: number; vehicles_in_bay: number; completed_today: number
  total_customers: number; total_vehicles: number; total_units?: number; low_stock_items: number
  series: { day: string; revenue: number; jobs: number; intake: number }[]
  by_status: { status: HudumikaStage; count: number }[]
}

export async function getOverview(days = 14, industry?: string) {
  const o = await hudumika.get<ApiOverview>("/v1/gulax/overview", { days, industry })
  return {
    stats: {
      activeJobs: o.active_jobs, completedToday: o.completed_today, pendingJobs: o.pending_jobs, overdueJobs: o.overdue_jobs,
      vehiclesInBay: o.vehicles_in_bay, lowPartsCount: o.low_stock_items, totalCustomers: o.total_customers, totalVehicles: o.total_units ?? o.total_vehicles,
    },
    chartData: o.series.map(p => ({
      date: p.day,
      label: new Date(p.day + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" }),
      revenue: p.revenue, jobs: p.jobs, intake: p.intake,
    })),
    // The charts speak the standalone vocabulary (pending / in progress / …).
    jobsByStatus: Object.entries(
      o.by_status.reduce<Record<string, number>>((acc, r) => { const k = uiStatus(r.status, false); acc[k] = (acc[k] ?? 0) + r.count; return acc }, {}),
    ).map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
  }
}
