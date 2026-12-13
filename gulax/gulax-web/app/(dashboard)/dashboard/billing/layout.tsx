import "./billing.css"
import { requirePermission } from "@/lib/require-permission"
import { Header } from "@/components/layout/header"
import { BillingNav } from "./_billing-nav"
import { getWorkspace } from "@/lib/data/workspace"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"

export const metadata = { title: "Billing & Subscription" }

export default async function BillingLayout({ children }: { children: React.ReactNode }) {
  await requirePermission("view:billing")
  const workspace = await getWorkspace().catch(() => ({ company: null, user: null }))
  const portalBase = hudumikaWebUrl()
  const hudumikaBillingUrl = portalBase ? `${portalBase}/workspace/billing` : ""

  return (
    <>
      <Header title="Billing & Subscription" />
      <BillingNav
        planName={workspace.company?.plan}
        companyName={workspace.company?.name}
        hudumikaBillingUrl={hudumikaBillingUrl}
      />
      {children}
    </>
  )
}
