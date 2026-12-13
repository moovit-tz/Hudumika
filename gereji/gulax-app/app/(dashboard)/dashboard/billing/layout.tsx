import { requirePermission } from "@/lib/require-permission"
import { Header } from "@/components/layout/header"
import { BillingNav } from "./_billing-nav"

export const metadata = { title: "Billing & Subscription" }

export default async function BillingLayout({ children }: { children: React.ReactNode }) {
  await requirePermission("view:billing")
  return (
    <>
      <Header title="Billing & Subscription" />
      <BillingNav />
      {children}
    </>
  )
}
