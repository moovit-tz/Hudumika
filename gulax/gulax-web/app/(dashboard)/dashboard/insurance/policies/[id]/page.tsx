import { getPolicy } from "@/lib/data/insurance"
import { Header } from "@/components/layout/header"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { notFound } from "next/navigation"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Shield, AlertTriangle, Plus, Edit } from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"

const COVER_LABELS: Record<string, string> = {
  comprehensive: "Comprehensive", tpft: "Third Party Fire & Theft",
  tpo: "Third Party Only", act_only: "Act Only",
}
const ADDON_LABELS: Record<string, string> = {
  zero_dep: "Zero Depreciation", excess_prot: "Excess Protector", towing: "Emergency Towing",
  windscreen: "Windscreen Cover", pvt: "Political Violence & Terrorism",
  personal_acc: "Personal Accident", passenger_li: "Passenger Liability", loss_of_use: "Loss of Use",
}
const CLAIM_STATUS_COLORS: Record<string, string> = {
  lodged: "g-badge-yellow", inspecting: "g-badge-blue",
  approved: "g-badge-green", rejected: "g-badge-red", settled: "g-badge-gray",
}

export const metadata = buildPageMetadata({
  title: "Policy Details",
  description: "Inspect policy cover limits, endorsements, renewal schedule, and linked claims.",
  index: false,
})

export default async function PolicyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currency = await getCurrency()

  const found = await getPolicy(id)
  if (!found) notFound()
  const { policy, vehicle, customer } = found.row
  const claims = found.claims

  const now = new Date()
  const isExpired  = policy.expiryDate && policy.expiryDate < now
  const daysLeft   = policy.expiryDate
    ? Math.ceil((policy.expiryDate.getTime() - now.getTime()) / 86400000)
    : null
  const isExpiring = !isExpired && daysLeft !== null && daysLeft <= 30

  let addons: string[] = []
  try { addons = JSON.parse(policy.addons ?? "[]") } catch { /**/ }

  return (
    <>
      <Header title={policy.policyNo} />
      <main className="g-main">
        <div className="g-page-header">
          <div className="g-page-actions">
            <Link href="/dashboard/insurance/policies" className="g-btn g-btn-ghost g-btn-sm">← Policies</Link>
            <Link href={`/dashboard/insurance/claims/new?policyId=${policy.id}`} className="g-btn g-btn-outline g-btn-sm">
              <AlertTriangle size={13} /> Lodge Claim
            </Link>
            <Link href={`/dashboard/insurance/policies/${policy.id}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Edit size={13} /> Edit</Link>
            {policy.status !== "cancelled" && (
              <DeleteRecordButton endpoint={`/api/insurance/policies/${policy.id}`} label="Cancel policy"
                confirmText="Cancel this policy? Its claims and payments are kept." />
            )}
          </div>
        </div>

        {isExpiring && !isExpired && (
          <div className="ins-expiry-banner">
            <AlertTriangle size={15} /> This policy expires in <strong>{daysLeft} days</strong> ({formatDate(policy.expiryDate!)}).
            <Link href="/dashboard/insurance/policies/new" className="ins-renew-link">Renew →</Link>
          </div>
        )}
        {isExpired && (
          <div className="ins-expired-banner">
            <AlertTriangle size={15} /> This policy expired on {formatDate(policy.expiryDate!)}.
            <Link href="/dashboard/insurance/policies/new" className="ins-renew-link">Renew →</Link>
          </div>
        )}

        <div className="ins-detail-grid">
          {/* Policy info */}
          <div className="g-card">
            <div className="ins-card-hdr"><Shield size={15} className="ins-hdr-icon" /><span className="ins-card-title">Policy Information</span></div>
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Policy Number</span><span className="ins-dr-v">{policy.policyNo}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Insurer</span><span className="ins-dr-v ins-dr-insurer">{policy.insurer}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Cover Type</span><span className="ins-dr-v">{COVER_LABELS[policy.coverType] ?? policy.coverType}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Sum Insured</span><span className="ins-dr-v">{policy.sumInsured ? formatCurrency(policy.sumInsured, currency) : "—"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Annual Premium</span><span className="ins-dr-v">{policy.premium ? formatCurrency(policy.premium, currency) : "—"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Start Date</span><span className="ins-dr-v">{policy.startDate ? formatDate(policy.startDate) : "—"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Expiry Date</span>
                <span className={`ins-dr-v ${isExpired ? "ins-expired-date" : isExpiring ? "ins-expiring-date" : ""}`}>
                  {policy.expiryDate ? formatDate(policy.expiryDate) : "—"}
                  {daysLeft !== null && !isExpired && <span className="ins-days-badge" data-urgent={daysLeft <= 7 ? "true" : "false"}>{daysLeft}d left</span>}
                </span>
              </div>
              <div className="ins-dr"><span className="ins-dr-k">Status</span>
                <span className={`g-badge ${policy.status === "active" ? "g-badge-green" : policy.status === "expired" ? "g-badge-gray" : "g-badge-red"}`}>{policy.status}</span>
              </div>
            </div>
          </div>

          {/* Vehicle & Customer */}
          <div className="ins-right-col">
            <div className="g-card">
              <div className="ins-card-hdr"><span className="ins-card-title">Vehicle</span></div>
              {vehicle ? (
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Plate</span><span className="ins-dr-v">{vehicle.plate}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Make / Model</span><span className="ins-dr-v">{vehicle.make} {vehicle.model}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Year</span><span className="ins-dr-v">{vehicle.year ?? "—"}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Fuel</span><span className="ins-dr-v">{vehicle.fuelType}</span></div>
                </div>
              ) : <div className="ins-empty">No vehicle linked.</div>}
            </div>

            <div className="g-card">
              <div className="ins-card-hdr"><span className="ins-card-title">Policy Holder</span></div>
              {customer ? (
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Name</span><span className="ins-dr-v">{customer.name}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Phone</span><span className="ins-dr-v">{customer.phone ?? "—"}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Email</span><span className="ins-dr-v">{customer.email ?? "—"}</span></div>
                </div>
              ) : <div className="ins-empty">No customer linked.</div>}
            </div>
          </div>
        </div>

        {/* Add-ons */}
        {addons.length > 0 && (
          <div className="g-card">
            <div className="ins-card-hdr"><span className="ins-card-title">Add-ons &amp; Extensions</span></div>
            <div className="ins-addon-chips">
              {addons.map(a => (
                <span key={a} className="ins-addon-chip">{ADDON_LABELS[a] ?? a}</span>
              ))}
            </div>
          </div>
        )}

        {/* Claims on this policy */}
        <div className="g-card">
          <div className="ins-card-hdr">
            <span className="ins-card-title">Claims ({claims.length})</span>
            <Link href={`/dashboard/insurance/claims/new?policyId=${policy.id}`} className="g-btn g-btn-outline g-btn-sm">
              <Plus size={13} /> Lodge Claim
            </Link>
          </div>
          {claims.length === 0 ? (
            <div className="ins-empty">No claims on this policy.</div>
          ) : (
            <table className="g-table">
              <thead><tr><th>Claim No.</th><th>Type</th><th>Incident Date</th><th>Est. Cost</th><th>Status</th></tr></thead>
              <tbody>
                {claims.map(({ claim }) => (
                  <tr key={claim.id}>
                    <td><Link href={`/dashboard/insurance/claims/${claim.id}`} className="g-link">{claim.claimNo}</Link></td>
                    <td>{claim.incidentType}</td>
                    <td>{claim.incidentDate ? formatDate(claim.incidentDate) : "—"}</td>
                    <td>{claim.estimatedCost ? formatCurrency(claim.estimatedCost, currency) : "—"}</td>
                    <td><span className={`g-badge ${CLAIM_STATUS_COLORS[claim.status] ?? "g-badge-gray"}`}>{claim.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {policy.notes && (
          <div className="g-card">
            <div className="ins-card-hdr"><span className="ins-card-title">Notes</span></div>
            <p className="ins-notes-text">{policy.notes}</p>
          </div>
        )}
      </main>
    </>
  )
}
