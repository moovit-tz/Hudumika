import { listPolicies } from "@/lib/data/insurance"
import { Header } from "@/components/layout/header"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { Plus, Shield } from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"

const COVER_LABELS: Record<string, string> = {
  comprehensive: "Comprehensive", tpft: "TPFT", tpo: "Third Party", act_only: "Act Only",
}
const COVER_COLORS: Record<string, string> = {
  comprehensive: "ins-badge-comp", tpft: "ins-badge-tpft", tpo: "ins-badge-tpo", act_only: "ins-badge-act",
}
const STATUS_COLORS: Record<string, string> = {
  active: "g-badge-green", expired: "g-badge-gray", cancelled: "g-badge-red",
}

export const metadata = buildPageMetadata({
  title: "Insurance Policies",
  description: "Browse and track vehicle, premises, liability, and equipment insurance policies.",
  index: false,
})

export default async function PoliciesPage() {
  const currency = await getCurrency()
  const rows = await listPolicies()

  const now = new Date()

  return (
    <>
      <Header title="Policies" badge={`${rows.length} ${rows.length === 1 ? "policy" : "policies"}`} />
      <main className="g-main">
        <div className="g-page-header">
          <div className="g-page-actions">
            <Link href="/dashboard/insurance/policies/new" className="g-btn g-btn-primary">
              <Plus size={15} /> New Policy
            </Link>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="g-empty-state">
            <Shield size={40} className="g-empty-icon" />
            <h3>No policies yet</h3>
            <p>Add vehicle insurance policies to track cover, renewals and expiry dates.</p>
            <Link href="/dashboard/insurance/policies/new" className="g-btn g-btn-primary">+ New Policy</Link>
          </div>
        ) : (
          <div className="g-card">
            <table className="g-table">
              <thead>
                <tr>
                  <th>Policy No.</th>
                  <th>Vehicle</th>
                  <th>Customer</th>
                  <th>Insurer</th>
                  <th>Cover</th>
                  <th>Sum Insured</th>
                  <th>Expiry</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ policy, vehicle, customer }) => {
                  const expired = policy.expiryDate && policy.expiryDate < now
                  const expiring = !expired && policy.expiryDate &&
                    policy.expiryDate.getTime() - now.getTime() < 30 * 86400000
                  return (
                    <tr key={policy.id}>
                      <td>
                        <Link href={`/dashboard/insurance/policies/${policy.id}`} className="g-link">
                          {policy.policyNo}
                        </Link>
                      </td>
                      <td>{vehicle ? `${vehicle.make} ${vehicle.model} · ${vehicle.plate}` : "—"}</td>
                      <td>{customer?.name ?? "—"}</td>
                      <td>{policy.insurer}</td>
                      <td><span className={`ins-cover-badge ${COVER_COLORS[policy.coverType] ?? ""}`}>{COVER_LABELS[policy.coverType] ?? policy.coverType}</span></td>
                      <td>{policy.sumInsured ? formatCurrency(policy.sumInsured, currency) : "—"}</td>
                      <td className={expired ? "ins-expired-date" : expiring ? "ins-expiring-date" : ""}>
                        {policy.expiryDate ? formatDate(policy.expiryDate) : "—"}
                      </td>
                      <td><span className={`g-badge ${STATUS_COLORS[policy.status] ?? "g-badge-gray"}`}>{policy.status}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
