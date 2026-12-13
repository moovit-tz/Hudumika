import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaSuppliers } from "./_suppliers-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Suppliers",
  description: "Aviation Parts — Suppliers workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaSuppliersPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [suppliers, certifications] = await Promise.all([angaGet<AngaRow[]>("/suppliers"), angaGet<AngaRow[]>("/supplier-certifications")])
  const canManage = can(session.user.role, "manage:anga")

  return <AngaSuppliers initialSuppliers={suppliers} initialCertifications={certifications} canManage={canManage} />
}
