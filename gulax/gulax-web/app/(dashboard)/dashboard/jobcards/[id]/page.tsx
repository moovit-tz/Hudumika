import { getJobCard, listIssuedParts } from "@/lib/data/job-cards"
import { listWarrantyClaims } from "@/lib/data/warranty"
import { listAssets, getPassport } from "@/lib/data/assets"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { ShareLinks } from "@/components/share-links"
import { STAGE_LABEL } from "@/lib/data/job-status"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { JobCardWorkspace } from "./job-card-workspace"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Job Card Details",
  description: "Manage inspection checklist, labour items, issued parts, technician notes, and billing.",
  index: false,
})

export default async function JobCardDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = await getJobCard(id)
  if (!detail) notFound()

  const { job, vehicle: v, customer: c, items: workItems, totals, invoice } = detail
  const lookupWarnings: string[] = []

  const issued = await listIssuedParts(job.id).catch(err => {
    lookupWarnings.push(`Issued parts lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
    return []
  })

  const role = (await auth())?.user.role
  const canShare = role === "owner" || role === "admin" || role === "super_admin"

  const [claims, passport] = await Promise.all([
    listWarrantyClaims()
      .then(cs => cs.filter(cl => cl.vehicle_id === job.vehicleId && !["rejected", "settled"].includes(cl.status)))
      .catch(err => {
        lookupWarnings.push(`Warranty lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
        return []
      }),
    job.vehicleId
      ? listAssets()
          .then(as => as.find(a => a.vehicle_record_id === job.vehicleId))
          .then(a => (a ? getPassport(a.id) : null))
          .catch(err => {
            lookupWarnings.push(`Asset passport lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
            return null
          })
      : Promise.resolve(null),
  ])

  return (
    <>
      <Header
        title={`Job Card ${job.number}`}
        badge={STAGE_LABEL[job.stage] ?? job.stage}
        actions={
          <Link href="/dashboard/jobcards" className="g-btn g-btn-outline">
            <ArrowLeft size={14} /> All Job Cards
          </Link>
        }
      />
      <main className="g-main">
        <JobCardWorkspace
          job={{
            id: job.id, number: job.number, stage: job.stage, priority: job.priority, checkinAt: String(job.checkinAt),
            mileageIn: job.mileageIn ?? null, description: job.description ?? null, diagnosis: job.diagnosis ?? null,
            checkinItems: job.checkinItems ?? null, fuelLevel: job.fuelLevel ?? null, scratchMap: job.scratchMap ?? null,
            inspection: job.inspection ?? null,
            vehicleId: job.vehicleId ?? undefined,
          }}
          vehicle={v ? { id: v.id, plate: v.plate, make: v.make, model: v.model, year: v.year ?? null, industry: v.industry, meterType: v.meterType } : null}
          equipment={passport ? { id: passport.asset.id, code: passport.asset.permanent_code, name: passport.asset.name } : null}
          customer={c ? { id: c.id, name: c.name, phone: c.phone ?? null, email: c.email ?? null } : null}
          items={workItems}
          totals={{ labour: totals.labour, parts: totals.parts }}
          invoice={invoice ? { number: invoice.number, status: invoice.status } : null}
          issued={issued}
          claims={claims.map(cl => ({ id: cl.id, label: `${cl.claim_number} · ${cl.description}` }))}
          components={(passport?.components ?? [])
            .filter(cm => !cm.removed_at)
            .map(cm => ({ id: cm.id, label: `${cm.position_code} · ${cm.component_name} (${cm.serial_number})` }))}
          warnings={lookupWarnings}
          canEdit={can(role ?? "", "manage:jobcards")}
          reportShareSlot={canShare ? <ShareLinks kind="job_report" targetId={job.id} /> : undefined}
          shareSlot={canShare && job.stage !== "delivered" && job.stage !== "cancelled" ? <ShareLinks kind="contractor_job" targetId={job.id} /> : undefined}
        />
      </main>
    </>
  )
}
