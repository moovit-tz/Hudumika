import { getClaim } from "@/lib/data/insurance"
import { Header } from "@/components/layout/header"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ClaimActions } from "./claim-actions"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { buildPageMetadata } from "@/lib/seo"

const STATUS_STEPS = ["lodged","inspecting","approved","settled"] as const
const STATUS_COLORS: Record<string, string> = {
  lodged: "g-badge-yellow", inspecting: "g-badge-blue",
  approved: "g-badge-green", rejected: "g-badge-red", settled: "g-badge-gray",
}
const INCIDENT_LABELS: Record<string, string> = {
  accident: "Accident", theft: "Theft", fire: "Fire",
  vandalism: "Vandalism", flood: "Flood", other: "Other",
}

export const metadata = buildPageMetadata({
  title: "Claim Details",
  description: "Review assessment findings, workshop repair authorization, and interim/final settlements.",
  index: false,
})

export default async function ClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currency = await getCurrency()

  const row = await getClaim(id)
  if (!row) notFound()
  const { claim, policy, vehicle, customer } = row
  const linkedJob = claim.jobCardId ? { id: claim.jobCardId, number: claim.jobCardNumber ?? "Job card", status: (claim.jobCardStatus ?? "").replace(/_/g, " ") } : null

  const stepIdx = STATUS_STEPS.indexOf(claim.status as (typeof STATUS_STEPS)[number])

  return (
    <>
      <Header title={claim.claimNo} />
      <main className="g-main">
        <div className="g-page-header">
          <div className="g-page-actions">
            <span className={`g-badge ${STATUS_COLORS[claim.status] ?? "g-badge-gray"}`} style={{ fontSize: 13, padding: "5px 12px" }}>
              {claim.status}
            </span>
            <Link href="/dashboard/insurance/claims" className="g-btn g-btn-ghost g-btn-sm">← Claims</Link>
            {["lodged", "inspecting"].includes(claim.status) && (
              <DeleteRecordButton endpoint={`/api/insurance/claims/${claim.id}`} method="PATCH" body={{ status: "closed" }}
                label="Withdraw" askReason confirmText="Withdraw this claim?" />
            )}
          </div>
        </div>

        {/* Progress tracker */}
        {claim.status !== "rejected" && (
          <div className="ins-claim-steps">
            {STATUS_STEPS.map((step, i) => (
              <div key={step} className={`ins-step ${i <= stepIdx ? "ins-step-done" : ""} ${i === stepIdx ? "ins-step-active" : ""}`}>
                <div className="ins-step-dot">{i < stepIdx ? "✓" : i + 1}</div>
                <div className="ins-step-label">{step}</div>
                {i < STATUS_STEPS.length - 1 && <div className="ins-step-line" />}
              </div>
            ))}
          </div>
        )}

        <div className="ins-detail-grid">
          {/* Claim info */}
          <div className="g-card">
            <div className="ins-card-hdr"><span className="ins-card-title">Claim Details</span></div>
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Claim Number</span><span className="ins-dr-v">{claim.claimNo}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Incident Type</span><span className="ins-dr-v">{INCIDENT_LABELS[claim.incidentType] ?? claim.incidentType}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Incident Date</span><span className="ins-dr-v">{claim.incidentDate ? formatDate(claim.incidentDate) : "—"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Estimated Cost</span><span className="ins-dr-v">{claim.estimatedCost ? formatCurrency(claim.estimatedCost, currency) : "—"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Approved Amount</span>
                <span className="ins-dr-v ins-approved-amt">{claim.approvedAmount ? formatCurrency(claim.approvedAmount, currency) : "Pending"}</span>
              </div>
              {claim.adjustorName && <div className="ins-dr"><span className="ins-dr-k">Loss Adjustor</span><span className="ins-dr-v">{claim.adjustorName}</span></div>}
              {claim.inspectedAt && <div className="ins-dr"><span className="ins-dr-k">Inspected</span><span className="ins-dr-v">{formatDate(claim.inspectedAt)}</span></div>}
              {claim.settledAt && <div className="ins-dr"><span className="ins-dr-k">Settled</span><span className="ins-dr-v">{formatDate(claim.settledAt)}</span></div>}
            </div>
            {claim.description && (
              <div className="ins-claim-desc">
                <div className="ins-dr-k">Incident Description</div>
                <p className="ins-notes-text">{claim.description}</p>
              </div>
            )}
          </div>

          {/* Right column */}
          <div className="ins-right-col">
            {/* Policy */}
            {policy && (
              <div className="g-card">
                <div className="ins-card-hdr"><span className="ins-card-title">Policy</span></div>
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Policy No.</span>
                    <Link href={`/dashboard/insurance/policies/${policy.id}`} className="g-link ins-dr-v">{policy.policyNo}</Link>
                  </div>
                  <div className="ins-dr"><span className="ins-dr-k">Insurer</span><span className="ins-dr-v">{policy.insurer}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Cover</span><span className="ins-dr-v">{policy.coverType}</span></div>
                </div>
              </div>
            )}
            {/* Vehicle */}
            {vehicle && (
              <div className="g-card">
                <div className="ins-card-hdr"><span className="ins-card-title">Vehicle</span></div>
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Plate</span><span className="ins-dr-v">{vehicle.plate}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Vehicle</span><span className="ins-dr-v">{vehicle.make} {vehicle.model}</span></div>
                </div>
              </div>
            )}
            {/* Linked job card */}
            {linkedJob ? (
              <div className="g-card">
                <div className="ins-card-hdr"><span className="ins-card-title">Job Card</span></div>
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Job No.</span>
                    <Link href={`/dashboard/jobcards/${linkedJob.id}`} className="g-link ins-dr-v">{linkedJob.number}</Link>
                  </div>
                  <div className="ins-dr"><span className="ins-dr-k">Status</span><span className="ins-dr-v">{linkedJob.status}</span></div>
                </div>
              </div>
            ) : null}

            {/* Actions */}
            <ClaimActions claim={claim} />
          </div>
        </div>

        {claim.notes && (
          <div className="g-card">
            <div className="ins-card-hdr"><span className="ins-card-title">Notes</span></div>
            <p className="ins-notes-text">{claim.notes}</p>
          </div>
        )}
      </main>
    </>
  )
}
