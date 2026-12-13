import { listPolicies, listClaims, OPEN_CLAIM_STAGES } from "@/lib/data/insurance"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"
import InsuranceClient, { type PolicyItem, type ClaimItem } from "./insurance-client"

export const metadata = buildPageMetadata({
  title: "Insurance Overview",
  description: "Monitor active motor and workshop policies, renewals, claims, and Cover marketplace activity.",
  index: false,
})

export default async function InsuranceDashboardPage() {
  const currency = await getCurrency()
  // Real motor policies and claims from Hudumika: an empty workspace shows empty states, never sample records.
  const [policies, claims] = await Promise.all([listPolicies(), listClaims()])

  const policyItems: PolicyItem[] = policies.map(({ policy, vehicle, customer }) => ({
    id: policy.id, no: policy.policyNo, insurer: policy.insurer, cover: policy.coverType, status: policy.status,
    premium: policy.premium, currency: policy.currency || currency, expiry: policy.expiryDate?.toISOString() ?? null,
    vehicle: vehicle ? [vehicle.make, vehicle.model].filter(Boolean).join(" ") : null, plate: vehicle?.plate ?? null,
    customer: customer?.name ?? policy.holderName ?? null, openClaims: policy.openClaimCount,
  }))
  const claimItems: ClaimItem[] = claims.map(({ claim, policy, vehicle, customer }) => ({
    id: claim.id, no: claim.claimNo, type: claim.incidentType, status: claim.status, open: OPEN_CLAIM_STAGES.includes(claim.stage),
    settled: claim.stage === "settled", amount: claim.approvedAmount ?? claim.estimatedCost, approved: claim.approvedAmount,
    currency: claim.currency || currency, date: (claim.incidentDate ?? claim.createdAt)?.toISOString() ?? null,
    vehicle: vehicle ? [vehicle.make, vehicle.model].filter(Boolean).join(" ") : null, plate: vehicle?.plate ?? null,
    customer: customer?.name ?? null, insurer: policy?.insurer ?? null, policyNo: policy?.policyNo ?? null,
  }))

  return <InsuranceClient policies={policyItems} claims={claimItems} currency={currency} />
}
