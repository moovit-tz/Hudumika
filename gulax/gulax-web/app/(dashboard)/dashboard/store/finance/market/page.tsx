import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { businessHome } from "@/lib/business"
import { hudumika } from "@/lib/hudumika/client"
import { getWorkspace } from "@/lib/data/workspace"
import { listApplications } from "@/lib/data/finance-market"
import { FinanceMarketClient, type SalesRecord } from "./_finance-market-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance marketplace",
  description: "Compare loans from verified lenders and apply with your own sales record.",
  index: false,
})

export default async function FinanceMarketPage() {
  const [session, ws] = await Promise.all([auth(), getWorkspace()])
  const type = ws.business.type
  // A lender's applications are on its own desk.
  if (type === "finance") redirect(businessHome(type))
  const canApply = can(session?.user.role ?? "", "manage:finance") && type !== "insurance"
  const [apps, records] = await Promise.all([
    listApplications(),
    canApply ? hudumika.get<{ summaries: SalesRecord[] }>("/v1/gulax/finance-market/sales-summaries").then(r => r.summaries).catch(() => []) : Promise.resolve([]),
  ])
  return (
    <>
      <Header title="Finance marketplace" />
      <main className="g-main isx-main"><FinanceMarketClient apps={apps.filter(a => a.mine)} records={records} canApply={canApply} dealer={type === "dealer"} /></main>
    </>
  )
}
