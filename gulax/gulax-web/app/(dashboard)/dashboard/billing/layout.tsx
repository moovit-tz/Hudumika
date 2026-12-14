import "./billing.css"
import { requirePermission } from "@/lib/require-permission"
import { Header } from "@/components/layout/header"
import { BillingNav } from "./_billing-nav"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { fetchLivePlans } from "@/lib/data/billing"
import { formatPlanName, resolvePlanSpec } from "./_plans-catalog"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"

export const metadata = { title: "Billing & Subscription" }

export default async function BillingLayout({ children }: { children: React.ReactNode }) {
  await requirePermission("view:billing")
  const workspace = await getWorkspace().catch(() => ({ company: null, user: null }))
  const currency = currencyFor(workspace.company?.country)
  const { allPlans } = await fetchLivePlans(currency)
  const livePlan = resolvePlanSpec(workspace.company?.plan, allPlans)
  const portalBase = hudumikaWebUrl()
  const hudumikaBillingUrl = portalBase ? `${portalBase}/workspace/billing` : ""

  return (
    <>
      <Header title="Billing & Subscription" />
      <BillingNav
        planName={formatPlanName(workspace.company?.plan, livePlan)}
        companyName={workspace.company?.name}
        hudumikaBillingUrl={hudumikaBillingUrl}
      />
      {children}
    </>
  )
}
