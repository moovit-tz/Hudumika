import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listVehicles } from "@/lib/data/vehicles"
import { NewClaimForm } from "./new-claim-form"

export const metadata = { title: "New warranty claim" }

export default async function NewWarrantyClaimPage({ searchParams }: { searchParams: Promise<{ vehicle?: string; job?: string }> }) {
  const { vehicle, job } = await searchParams
  const vehicles = await listVehicles()
  return (
    <>
      <Header title="New warranty claim" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/warranty" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Warranty</Link>
          <h1 className="jc-page-title">New <span className="jc-page-title-accent">claim</span></h1>
        </div></div></div>
        {vehicles.length === 0
          ? <div className="g-card g-empty"><div className="g-empty-title">No vehicles yet</div><p className="g-empty-desc">A claim is raised against a vehicle; add the vehicle first.</p></div>
          : <NewClaimForm vehicles={vehicles.map(v => ({ id: v.id, label: `${v.plate}${v.make ? ` · ${v.make} ${v.model}` : ""}` }))} preselect={vehicle} jobCardId={job} />}
      </main>
    </>
  )
}
