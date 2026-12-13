import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaRfqs } from "./_rfqs-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — RFQ Queue",
  description: "Aviation Parts — RFQ Queue workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaRfqsPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [rfqs, items, customers] = await Promise.all([angaGet<AngaRow[]>("/rfqs"), angaGet<AngaRow[]>("/rfq-items"), angaGet<AngaRow[]>("/customers")])
  const canManage = can(session.user.role, "manage:anga")

  return <AngaRfqs initialRfqs={rfqs} initialItems={items} customers={customers} canManage={canManage} />
}
