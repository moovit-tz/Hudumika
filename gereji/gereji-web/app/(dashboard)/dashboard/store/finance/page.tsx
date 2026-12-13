import { listLoans } from "@/lib/data/financing"
import { listApplications } from "@/lib/data/finance-market"
import { FinanceClient } from "./_finance-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Asset finance",
  description: "Asset finance workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function FinanceOverviewPage() {
  const [loans, marketApps] = await Promise.all([
    listLoans().catch(() => []),
    listApplications().catch(() => []),
  ])
  const currency = loans[0]?.currency ?? marketApps[0]?.currency ?? "TZS"
  return <FinanceClient loans={loans} marketApps={marketApps} currency={currency} />
}
