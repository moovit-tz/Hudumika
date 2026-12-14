import { getVehicle } from "@/lib/data/vehicles"
import { notFound } from "next/navigation"
import { VehicleProfile } from "./vehicle-profile"
import { buildPageMetadata } from "@/lib/seo"
import { auth } from "@/lib/auth"
import { listAssets } from "@/lib/data/assets"
import { getSchedule, listServiceCards } from "@/lib/data/equipment-service"
import { isAssetManager } from "../../assets/roles"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = await getVehicle(id).catch(() => null)
  return buildPageMetadata({
    title: detail ? `${detail.vehicle.plate} · ${detail.vehicle.make} ${detail.vehicle.model}` : "Vehicle",
    description: "Vehicle profile, recorded odometer mileage, linked owner, and complete workshop service history.",
    index: false,
  })
}

export default async function VehicleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [detail, session, linked] = await Promise.all([
    getVehicle(id),
    auth(),
    // The vehicle's service record in Fleet & Equipment (linked by vehicle_record_id), if one was started.
    listAssets({ vehicle_id: id }).then(r => r.find(a => a.status !== "disposed") ?? null).catch(() => undefined),
  ])
  if (!detail) notFound()
  const [schedule, cards] = linked ? await Promise.all([getSchedule(linked.id), listServiceCards(linked.id)]) : [null, null]
  const serviceRecord = linked === undefined ? undefined
    : linked ? { assetId: linked.id, industryKey: linked.industry_key ?? "cars", schedule, cards } : null

  return (
    <>
      {/* No <Header>: the profile card carries the back link, breadcrumbs and search itself. */}
      <main className="g-main">
        <VehicleProfile vehicle={detail.vehicle} customer={detail.customer} jobs={detail.jobs}
          yardVisits={detail.yardVisits} syncedNotes={detail.syncedNotes}
          serviceRecord={serviceRecord} canManage={isAssetManager(session?.user.role)} />
      </main>
    </>
  )
}
