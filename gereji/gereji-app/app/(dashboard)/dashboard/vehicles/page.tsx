import { Header } from "@/components/layout/header"
import { Plus } from "lucide-react"
import { listVehicles } from "@/lib/data/vehicles"
import { VehiclesClient, type VehicleItem } from "./_vehicles-client"
import { Glyph } from "@/components/ui/glyph"

export const metadata = { title: "Vehicles" }

export default async function VehiclesPage() {
  const list: VehicleItem[] = await listVehicles()
  const rows = list

  return (
    <>
      <Header title="Vehicles" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">Your <span className="jc-page-title-accent">Vehicles</span>.</h1>
            <p className="jc-page-sub">{list.length} {list.length === 1 ? "Vehicle" : "Vehicles"} Registered</p>
          </div>
          <div className="jc-page-actions">
            <a href="/dashboard/vehicles/new" className="g-btn g-btn-primary jc-new-btn">
              <Plus size={15} /> Add Vehicle
            </a>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <div className="v-empty-icon"><Glyph name="Car" size={28} /></div>
              <div className="g-empty-title">No vehicles yet</div>
              <div className="g-empty-desc">Add your first vehicle to start managing service history</div>
              <a href="/dashboard/vehicles/new" className="g-btn g-btn-primary v-empty-btn">
                <Plus size={14} /> Add Vehicle
              </a>
            </div>
          </div>
        ) : (
          <VehiclesClient vehicles={list} />
        )}
      </main>
    </>
  )
}
