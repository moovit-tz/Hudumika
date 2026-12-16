import { listUnits } from "@/lib/data/vehicles"
import { activeIndustry } from "@/lib/data/industry"
import { VehiclesClient, type VehicleItem } from "./_vehicles-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Vehicles",
  description: "Vehicles workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function VehiclesPage() {
  const industry = await activeIndustry()
  // Equipment is here when it belongs to a customer or has been in for work; the workspace's own sits under Fleet & Equipment.
  const list: VehicleItem[] = (await listUnits({ industry })).filter(u => u.recordId || u.customerId)

  return (
    <main className="veh-page-shell">
      <VehiclesClient key={industry ?? "all"} vehicles={list} />
    </main>
  )
}
