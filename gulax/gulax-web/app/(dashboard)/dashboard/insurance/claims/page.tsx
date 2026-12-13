import { listClaims } from "@/lib/data/insurance"
import { Header } from "@/components/layout/header"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { Plus, FileText } from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"

const STATUS_LABELS: Record<string, string> = {
  lodged: "Lodged", inspecting: "Inspecting", approved: "Approved",
  rejected: "Rejected", settled: "Settled",
}
const STATUS_COLORS: Record<string, string> = {
  lodged: "g-badge-yellow", inspecting: "g-badge-blue",
  approved: "g-badge-green", rejected: "g-badge-red", settled: "g-badge-gray",
}
const INCIDENT_LABELS: Record<string, string> = {
  accident: "Accident", theft: "Theft", fire: "Fire",
  vandalism: "Vandalism", flood: "Flood", other: "Other",
}

export const metadata = buildPageMetadata({
  title: "Insurance Claims",
  description: "Track workshop repair claims from incident intake and assessment through settlement.",
  index: false,
})

export default async function ClaimsPage() {
  const currency = await getCurrency()
  const rows = await listClaims()

  return (
    <>
      <Header title="Claims" badge={`${rows.length} ${rows.length === 1 ? "claim" : "claims"}`} />
      <main className="g-main">
        <div className="g-page-header">
          <div className="g-page-actions">
            <Link href="/dashboard/insurance/claims/new" className="g-btn g-btn-primary">
              <Plus size={15} /> Lodge Claim
            </Link>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="g-empty-state">
            <FileText size={40} className="g-empty-icon" />
            <h3>No claims yet</h3>
            <p>Lodge a claim when a vehicle is involved in an incident covered by insurance.</p>
            <Link href="/dashboard/insurance/claims/new" className="g-btn g-btn-primary">+ Lodge Claim</Link>
          </div>
        ) : (
          <div className="g-card">
            <table className="g-table">
              <thead>
                <tr>
                  <th>Claim No.</th>
                  <th>Vehicle</th>
                  <th>Customer</th>
                  <th>Incident</th>
                  <th>Date</th>
                  <th>Est. Cost</th>
                  <th>Approved</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ claim, vehicle, customer }) => (
                  <tr key={claim.id}>
                    <td>
                      <Link href={`/dashboard/insurance/claims/${claim.id}`} className="g-link">
                        {claim.claimNo}
                      </Link>
                    </td>
                    <td>{vehicle ? `${vehicle.make} ${vehicle.model} · ${vehicle.plate}` : "—"}</td>
                    <td>{customer?.name ?? "—"}</td>
                    <td>{INCIDENT_LABELS[claim.incidentType] ?? claim.incidentType}</td>
                    <td>{claim.incidentDate ? formatDate(claim.incidentDate) : "—"}</td>
                    <td>{claim.estimatedCost ? formatCurrency(claim.estimatedCost, currency) : "—"}</td>
                    <td>{claim.approvedAmount ? formatCurrency(claim.approvedAmount, currency) : "—"}</td>
                    <td><span className={`g-badge ${STATUS_COLORS[claim.status] ?? "g-badge-gray"}`}>{STATUS_LABELS[claim.status] ?? claim.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
