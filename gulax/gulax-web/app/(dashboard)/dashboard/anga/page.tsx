import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaCatalogue } from "./_anga-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Catalogue",
  description: "Aviation Parts — Catalogue workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const parts = await angaGet<AngaRow[]>("/parts")
  const canManage = can(session.user.role, "manage:anga")

  return <AngaCatalogue initialParts={parts} canManage={canManage} />
}
