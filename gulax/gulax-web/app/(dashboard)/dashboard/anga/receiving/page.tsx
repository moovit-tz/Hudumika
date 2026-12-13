import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaReceiving } from "./_receiving-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Receiving",
  description: "Aviation Parts — Receiving workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaReceivingPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [receipts, lines, stockUnits, suppliers, parts, locations] = await Promise.all([
    angaGet<AngaRow[]>("/goods-receipts"), angaGet<AngaRow[]>("/goods-receipt-lines"), angaGet<AngaRow[]>("/stock-units"),
    angaGet<AngaRow[]>("/suppliers"), angaGet<AngaRow[]>("/parts"), angaGet<AngaRow[]>("/locations"),
  ])

  return (
    <AngaReceiving
      initialReceipts={receipts}
      initialLines={lines}
      stockUnits={stockUnits}
      suppliers={suppliers}
      parts={parts}
      locations={locations}
      canManage={can(session.user.role, "manage:anga")}
      canQuality={can(session.user.role, "manage:anga-quality")}
    />
  )
}
