import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaInventory } from "./_inventory-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Inventory",
  description: "Aviation Parts — Inventory workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaInventoryPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [units, parts, locations] = await Promise.all([angaGet<AngaRow[]>("/stock-units"), angaGet<AngaRow[]>("/parts"), angaGet<AngaRow[]>("/locations")])
  const canManage = can(session.user.role, "manage:anga")

  return <AngaInventory initialUnits={units} parts={parts} locations={locations} canManage={canManage} />
}
