import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { AngaLocations } from "./_locations-client"

export const metadata = { title: "Aviation Parts — Locations" }
export const dynamic = "force-dynamic"

export default async function AngaLocationsPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const locations = await angaGet<AngaRow[]>("/locations")
  const canManage = can(session.user.role, "manage:anga")

  return <AngaLocations initialLocations={locations} canManage={canManage} />
}
