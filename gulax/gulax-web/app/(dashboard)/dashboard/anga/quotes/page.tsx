import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { AngaQuotes } from "./_quotes-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Quotes",
  description: "Aviation Parts — Quotes workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaQuotesPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [quotes, items, customers, rfqs, ws] = await Promise.all([
    angaGet<AngaRow[]>("/quotes"), angaGet<AngaRow[]>("/quote-items"), angaGet<AngaRow[]>("/customers"), angaGet<AngaRow[]>("/rfqs"), getWorkspace(),
  ])
  const company = { currency: currencyFor(ws.company?.country) }
  const canManage = can(session.user.role, "manage:anga")

  return (
    <AngaQuotes
      initialQuotes={quotes}
      initialItems={items}
      customers={customers}
      rfqs={rfqs}
      baseCurrency={company?.currency ?? "USD"}
      canManage={canManage}
    />
  )
}
