import { notFound } from "next/navigation"
import { getClaim, listClaims } from "@/lib/data/insurance"
import { getJobCard } from "@/lib/data/job-cards"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"
import ClaimView from "./claim-view"

export const metadata = buildPageMetadata({
  title: "Claim Details",
  description: "Review assessment findings, workshop repair authorization, and interim/final settlements.",
  index: false,
})

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null)

export default async function ClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [currency, row] = await Promise.all([getCurrency(), getClaim(id)])
  if (!row) notFound()
  const { claim, policy, vehicle, customer } = row

  const [job, history] = await Promise.all([
    claim.jobCardId ? getJobCard(claim.jobCardId).catch(() => null) : Promise.resolve(null),
    claim.vehicleId ? listClaims({ vehicleId: claim.vehicleId }).catch(() => []) : Promise.resolve([]),
  ])

  return (
    <ClaimView
      currency={claim.currency || currency}
      claim={{
        id: claim.id, claimNo: claim.claimNo, status: claim.status, incidentType: claim.incidentType,
        incidentDate: iso(claim.incidentDate), description: claim.description, estimatedCost: claim.estimatedCost,
        approvedAmount: claim.approvedAmount, inspectedAt: iso(claim.inspectedAt), settledAt: iso(claim.settledAt),
        adjustorName: claim.adjustorName, notes: claim.notes, denialReason: claim.denialReason, createdAt: iso(claim.createdAt),
      }}
      policy={policy}
      vehicle={vehicle}
      customer={customer}
      job={job ? {
        id: job.job.id, number: job.job.number, status: job.job.status, description: job.job.description,
        items: job.items.map(i => ({ id: i.id, type: i.type, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, total: i.total, approved: i.approved })),
        totals: job.totals,
      } : claim.jobCardId ? { id: claim.jobCardId, number: claim.jobCardNumber ?? "Job card", status: claim.jobCardStatus ?? "", description: null, items: [], totals: null } : null}
      history={history.filter(h => h.claim.id !== claim.id).map(h => ({
        id: h.claim.id, claimNo: h.claim.claimNo, status: h.claim.status, incidentType: h.claim.incidentType,
        incidentDate: iso(h.claim.incidentDate), estimatedCost: h.claim.estimatedCost, approvedAmount: h.claim.approvedAmount,
      }))}
    />
  )
}
