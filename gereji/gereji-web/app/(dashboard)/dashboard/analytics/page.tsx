import { Header } from "@/components/layout/header"
import { AnalyticsClient } from "./analytics-client"
import { getCurrency } from "@/lib/get-currency"
import { getAnalytics } from "@/lib/data/analytics"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Analytics",
  description: "Analytics workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})


export default async function AnalyticsPage() {
  const currency = await getCurrency()
  const a = await getAnalytics(6)

  return (
    <>
      <Header title="Analytics" />
      <main className="g-main">
        <div className="jc-page-head" style={{ marginBottom: 24 }}>
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Business <span className="jc-page-title-accent">analytics</span></h2>
            <p className="jc-page-sub">Performance overview · Last 6 months</p>
          </div>
        </div>
        {a.isEmpty && (
          <div className="g-alert" role="status" style={{ background: "var(--st-blue-bg)", color: "var(--st-blue)", marginBottom: 16 }}>
            No job cards or invoices yet. These charts fill in from your real work as soon as there is some.
          </div>
        )}
        <AnalyticsClient
          kpis={a.kpis}
          monthlyRevenue={a.monthlyRevenue}
          statusCounts={a.statusCounts}
          mechanics={a.mechanics}
          invoiceStats={a.invoiceStats}
          currency={currency}
        />
      </main>
    </>
  )
}
