import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { Header } from "@/components/layout/header"
import { HudumikaError } from "@/lib/hudumika/client"
import { getEstimate } from "@/lib/data/estimates"
import { EstimateClient, ESTIMATE_BADGE } from "./estimate-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Estimate",
  description: "Estimate workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const estimate = await getEstimate(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  const badge = ESTIMATE_BADGE[estimate.status]
  return (
    <>
      <Header title={`${estimate.estimate_number} rev ${estimate.revision}`} />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <Link href="/dashboard/estimates" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Estimates</Link>
              <h2 className="jc-page-title">{estimate.estimate_number} <span className="jc-page-title-accent">rev {estimate.revision}</span></h2>
              <p className="jc-page-sub">
                {estimate.kind === "supplementary" ? "Supplementary estimate · " : ""}
                {badge?.label ?? estimate.status}
                {estimate.valid_until ? ` · valid until ${new Date(estimate.valid_until).toLocaleDateString("en-GB")}` : ""}
                {estimate.parent_job_card_id ? <> · for <Link className="g-link" href={`/dashboard/jobcards/${estimate.parent_job_card_id}`}>its job card</Link></> : null}
              </p>
            </div>
            <div className="jc-page-actions">
              <Link href={`/dashboard/vehicles/${estimate.vehicle_id}`} className="g-btn g-btn-outline">Vehicle</Link>
              {estimate.customer_id && <Link href={`/dashboard/customers/${estimate.customer_id}`} className="g-btn g-btn-outline">Customer</Link>}
            </div>
          </div>
        </div>
        {estimate.notes && <div className="g-card" style={{ marginBottom: 16 }}><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{estimate.notes}</p></div>}
        <EstimateClient estimate={estimate} canManage={can(session.user.role, "manage:jobcards")} />
      </main>
    </>
  )
}
