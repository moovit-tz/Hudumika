import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { AngaCustomerDetail } from "./_customer-detail-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Customer",
  description: "Aviation Parts — Customer workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }

export const dynamic = "force-dynamic"

export default async function AngaCustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const { id } = await params
  const customer = await angaGet<AngaRow>(`/customers/${encodeURIComponent(id)}`).catch(or404)
  const fleet = await angaGet<AngaRow[]>(`/customers/${encodeURIComponent(id)}/aircraft`)
  const canManage = can(session.user.role, "manage:anga")

  return <AngaCustomerDetail customer={customer} initialFleet={fleet} canManage={canManage} />
}
