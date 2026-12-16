import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listUnits } from "@/lib/data/vehicles"
import { activeIndustry, workspaceIndustries } from "@/lib/data/industry"
import { unitWords, withArticle } from "@/lib/units"
import { NewClaimForm } from "./new-claim-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "New warranty claim",
  description: "New warranty claim workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function NewWarrantyClaimPage({ searchParams }: { searchParams: Promise<{ vehicle?: string; job?: string }> }) {
  const { vehicle, job } = await searchParams
  const [industry, industries] = await Promise.all([activeIndustry(), workspaceIndustries()])
  // Opened for a particular unit: never filter it out.
  const vehicles = await listUnits({ industry: vehicle ? undefined : industry })
  const words = unitWords(vehicle ? null : industry, industries)
  return (
    <>
      <Header title="New warranty claim" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/warranty" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Warranty</Link>
          <h2 className="jc-page-title">New <span className="jc-page-title-accent">claim</span></h2>
        </div></div></div>
        {vehicles.length === 0
          ? <div className="g-card g-empty"><div className="g-empty-title">No {words.many} yet</div><p className="g-empty-desc">A claim is raised against {withArticle(words.one)}; add it first.</p></div>
          : <NewClaimForm unitLabel={words.One} vehicles={vehicles.map(v => ({ id: v.id, equipment: !v.recordId, label: [v.plate, [v.make, v.model].filter(Boolean).join(" ") || v.assetName].filter(Boolean).join(" · ") }))} preselect={vehicle} jobCardId={job} />}
      </main>
    </>
  )
}
