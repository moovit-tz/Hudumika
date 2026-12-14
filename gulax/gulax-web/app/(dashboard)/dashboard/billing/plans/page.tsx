import { requirePermission } from "@/lib/require-permission"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { fetchLivePlans } from "@/lib/data/billing"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Workspace Plans",
  description: "Review Gulax subscription tiers and module entitlements managed through Hudumika.",
  index: false,
})

export default async function Page() {
  await requirePermission("view:billing")
  const workspace = await getWorkspace().catch(() => ({ company: null, user: null }))
  const portalBase = hudumikaWebUrl()
  const hudumikaBillingUrl = portalBase ? `${portalBase}/workspace/billing` : ""
  const currency = currencyFor(workspace.company?.country)
  const { allPlans, currencyPlans } = await fetchLivePlans(currency)

  return (
    <PageClient
      plans={currencyPlans}
      allPlans={allPlans}
      currentPlan={workspace.company?.plan ?? null}
      companyName={workspace.company?.name ?? null}
      currency={currency}
      hudumikaBillingUrl={hudumikaBillingUrl}
    />
  )
}
