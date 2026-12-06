import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaCustomers } from "./_customers-client"

export const metadata = { title: "Aviation Parts — Customers" }
export const dynamic = "force-dynamic"

export default async function AngaCustomersPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const customers = await angaGet<AngaRow[]>("/customers")
  const canManage = can(session.user.role, "manage:anga")

  return <AngaCustomers initialCustomers={customers} canManage={canManage} />
}
