import { listVehicles } from "@/lib/data/vehicles"
import { VehiclesClient, type VehicleItem } from "./_vehicles-client"

export const metadata = { title: "Vehicles" }

export default async function VehiclesPage() {
  const list: VehicleItem[] = await listVehicles()

  return (
    <main className="veh-page-shell">
      <VehiclesClient vehicles={list} />
    </main>
  )
}
