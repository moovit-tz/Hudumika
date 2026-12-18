import { Header } from "@/components/layout/header"
import { AnalyticsClient } from "./analytics-client"
import { getCurrency } from "@/lib/get-currency"
import { getAnalytics, getDeepAnalytics } from "@/lib/data/analytics"
import { getWorkspace } from "@/lib/data/workspace"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Analytics",
  description: "Analytics workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

const PERIODS = [3, 6, 12] as const

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ months?: string }> }) {
  const sp = await searchParams
  const months = PERIODS.find(p => String(p) === sp.months) ?? 6
  const industry = undefined /* Not filtered by the industry selector: this list covers the whole business. */
  const [currency, a, deep, ws] = await Promise.all([
    getCurrency(), getAnalytics(months, industry), getDeepAnalytics(months, industry), getWorkspace().catch(() => null),
  ])
  return (
    <>
      <Header title="Analytics" />
      <main className="g-main anx-main">
        <AnalyticsClient
          months={months}
          periods={[...PERIODS]}
          workshop={ws?.company?.name ?? "Workshop"}
          kpis={a.kpis}
          monthly={a.monthly}
          statusCounts={a.statusCounts}
          mechanics={a.mechanics}
          invoiceStats={a.invoiceStats}
          invoiceCount={a.invoiceCount}
          isEmpty={a.isEmpty}
          deep={deep}
          currency={currency}
        />
      </main>
    </>
  )
}
