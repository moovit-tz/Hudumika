import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listBranches } from "@/lib/data/branches"
import { getWashServices, getVisit } from "@/lib/data/yard"
import { WashBooking } from "./wash-booking"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Book a wash",
  description: "Book a wash management for Gulax Yard zones, parking slots, and hourly wash bays.",
  index: false,
})

export default async function WashPage({ searchParams }: { searchParams: Promise<{ branch?: string; visit?: string; reg?: string }> }) {
  const sp = await searchParams
  const branches = await listBranches()
  const branch = branches.find(b => b.id === sp.branch) ?? branches[0]
  const services = branch ? await getWashServices(branch.id) : []
  const visit = sp.visit && /^[0-9a-f-]{36}$/i.test(sp.visit) ? await getVisit(sp.visit).catch(() => null) : null
  return (
    <>
      <Header title="Book a wash" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href={`/dashboard/yard${branch ? `?branch=${branch.id}` : ""}`} className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Yard</Link>
          <h2 className="jc-page-title">Book a wash</h2>
          <p className="jc-page-sub">{visit ? `For visit ${visit.visit.visit_number} (${visit.visit.registration}); it is billed with the visit.` : "A stand-alone wash is billed on its own when it is finished."}</p>
        </div></div></div>
        {!branch ? <p>Add a branch first.</p> : services.length === 0
          ? <div className="g-card g-empty"><div className="g-empty-title">No wash services yet</div><p className="g-empty-desc">A manager adds wash services and lanes in Yard ▸ Setup.</p></div>
          : <WashBooking branchId={branch.id} services={services} visit={visit ? { id: visit.visit.id, registration: visit.visit.registration, customer_id: visit.customer?.id ?? null, customer_name: visit.customer?.name ?? null } : null} defaultReg={sp.reg ?? ""} />}
      </main>
    </>
  )
}
