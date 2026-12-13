import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listCustomers } from "@/lib/data/customers"
import { listVehicles } from "@/lib/data/vehicles"
import { listApplications } from "@/lib/data/finance-market"
import { NewRequest } from "./new-request"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "New quote request",
  description: "New quote request workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

export default async function NewInsuranceRequestPage({ searchParams }: { searchParams: Promise<{ vehicle?: string; application?: string }> }) {
  const sp = await searchParams
  const [customers, vehicles, applications] = await Promise.all([
    listCustomers(), listVehicles(), listApplications().catch(() => []),
  ])
  return (
    <>
      <Header title="New quote request" />
      <main className="g-main">
        <Link href="/dashboard/insurance/market" className="g-btn g-btn-ghost" style={{ marginBottom: 8 }}><ArrowLeft size={15} /> Insurance marketplace</Link>
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h2 className="jc-page-title">New <span className="jc-page-title-accent">quote request</span></h2>
          <p className="jc-page-sub">What you already hold about the customer and the vehicle is carried forward. Nothing goes to an insurer until the customer consents on the next screen.</p>
        </div></div></div>
        <NewRequest
          customers={customers.map(c => ({ id: c.id, name: c.name }))}
          vehicles={vehicles.map(v => ({ id: v.id, label: `${v.plate} · ${[v.make, v.model, v.year].filter(Boolean).join(" ")}`, customerId: v.customerId }))}
          applications={applications.filter(a => a.mine && !["withdrawn", "expired", "closed"].includes(a.status)).map(a => ({ id: a.id, label: `${a.application_number} · ${a.applicant_name} · ${a.vehicle_description}` }))}
          preset={{ vehicle: sp.vehicle, application: sp.application }}
        />
      </main>
    </>
  )
}
