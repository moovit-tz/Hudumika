import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getReport, CLAIM_STATUS } from "@/lib/data/insurance-market"
import { buildPageMetadata } from "@/lib/seo"
import { ReportPages } from "./report-pages"

export const metadata = buildPageMetadata({
  title: "Insurance marketplace reports",
  description: "Insurance marketplace reports for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

const DAY = /^\d{4}-\d{2}-\d{2}$/

export default async function InsuranceReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams
  const from = sp.from && DAY.test(sp.from) ? sp.from : undefined
  const to = sp.to && DAY.test(sp.to) ? sp.to : undefined
  const report = await getReport({ from, to })
  return <>
    <Header title="Insurance marketplace reports" />
    <main className="g-main">
      <Link href="/dashboard/insurance/market" className="g-btn g-btn-ghost"><ArrowLeft size={15} /> Marketplace</Link>
      <ReportPages key={`${from}-${to}`} report={report} claimLabels={Object.fromEntries(Object.entries(CLAIM_STATUS).map(([key, [label]]) => [key, label]))} from={from} to={to} />
    </main>
  </>
}
