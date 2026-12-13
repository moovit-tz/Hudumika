import { listVehicles } from "@/lib/data/vehicles"
import { VehiclesClient, type VehicleItem } from "./_vehicles-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Vehicles",
  description: "Vehicles workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function VehiclesPage() {
  const list: VehicleItem[] = await listVehicles()

  return (
    <main className="veh-page-shell">
      <VehiclesClient vehicles={list} />
    </main>
  )
}
