import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { uiStatus, type HudumikaStage } from "./job-status"

/** Workshop analytics from Hudumika (/v1/gulax/analytics): real records only, never sample figures. */
type Api = {
  monthly: { month: string; revenue: number; jobs: number; invoiced: number }[]
  job_status: { status: HudumikaStage; count: number }[]
  invoice_status: { status: string; count: number }[]
  technicians: { id: string; name: string | null; total: number; completed: number }[]
  customers: { total: number; new_this_month: number }
  avg_invoice_value: number; invoice_count: number
}

export async function getAnalytics(months = 6, industry?: string) {
  const a = await hudumika.get<Api>("/v1/gulax/analytics", { months, industry })
  const cur = a.monthly[a.monthly.length - 1], prev = a.monthly[a.monthly.length - 2]
  const statusCounts = a.job_status.reduce<Record<string, number>>((acc, r) => { const k = uiStatus(r.status, false); acc[k] = (acc[k] ?? 0) + r.count; return acc }, {})
  const totalJobs = a.job_status.reduce((s, r) => s + r.count, 0)
  const done = a.job_status.filter(r => r.status === "ready" || r.status === "delivered").reduce((s, r) => s + r.count, 0)
  return {
    kpis: {
      revThis: cur?.revenue ?? 0, revLast: prev?.revenue ?? 0, jobsThis: cur?.jobs ?? 0, jobsLast: prev?.jobs ?? 0,
      completionRate: totalJobs ? Math.round((done / totalJobs) * 100) : 0,
      newCustomersThis: a.customers.new_this_month, totalCustomers: a.customers.total, totalJobs, avgJobValue: a.avg_invoice_value,
    },
    monthlyRevenue: a.monthly.map(m => ({ month: m.month.slice(5), total: m.revenue })),
    monthly: a.monthly,
    invoiceCount: a.invoice_count,
    statusCounts,
    mechanics: a.technicians.map(t => ({ name: t.name ?? "Unnamed", completed: t.completed, total: t.total })),
    // FinOps statuses onto the chart's four slices; anything else is counted under its own name.
    invoiceStats: a.invoice_status.reduce<Record<string, number>>((acc, r) => {
      const k = ({ unpaid: "sent", partial: "sent", "partly paid": "sent", submitted: "sent" } as Record<string, string>)[r.status.toLowerCase()] ?? r.status.toLowerCase()
      acc[k] = (acc[k] ?? 0) + r.count; return acc
    }, {}),
    isEmpty: totalJobs === 0 && a.invoice_count === 0,
  }
}

/** The in-depth view (/v1/gulax/analytics/deep): earnings and cost by line type, best services, parts,
 *  customers and makes, turnaround, weekday load, technicians, money owed (aged) and store sales. */
export type DeepAnalytics = {
  months: number
  mix: { kind: string; billed: number; cost: number; lines: number }[]
  services: { name: string; billed: number; cost: number; times: number }[]
  parts: { name: string; billed: number; cost: number; qty: number }[]
  customers: { id: string; name: string; billed: number; jobs: number }[]
  makes: { make: string; jobs: number }[]
  turnaround: { done: number; avg_h: number | null; median_h: number | null; p90_h: number | null; open: number; open_avg_age_h: number | null } | null
  weekdays: { dow: number; jobs: number }[]
  technicians: { id: string; name: string | null; billed: number; jobs: number; done: number; avg_h: number | null }[]
  receivables: { bucket: string; owed: number; invoices: number }[]
  store: { month: string; revenue: number; orders: number }[]
}

export async function getDeepAnalytics(months = 6, industry?: string): Promise<DeepAnalytics | null> {
  try {
    return await hudumika.get<DeepAnalytics>("/v1/gulax/analytics/deep", { months, industry })
  } catch {
    return null
  }
}
