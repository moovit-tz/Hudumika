import { listPolicies, listClaims, OPEN_CLAIM_STAGES } from "@/lib/data/insurance"
import { Header } from "@/components/layout/header"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { Shield, FileText, AlertTriangle, CheckCircle, Clock, Plus, TrendingUp, Calendar } from "lucide-react"

const COVER_LABELS: Record<string, string> = {
  comprehensive: "Comprehensive",
  tpft: "3rd Party Fire & Theft",
  tpo: "Third Party Only",
  act_only: "Act Only",
}
const COVER_COLORS: Record<string, string> = {
  comprehensive: "ins-badge-comp", tpft: "ins-badge-tpft",
  tpo: "ins-badge-tpo", act_only: "ins-badge-act",
}
const CLAIM_STATUS_COLORS: Record<string, string> = {
  lodged: "g-badge-yellow", inspecting: "g-badge-blue",
  approved: "g-badge-green", rejected: "g-badge-red",
  settled: "g-badge-gray",
}

export default async function InsuranceDashboardPage() {
  const currency = await getCurrency()
  const now = new Date()
  const in30days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  // Real motor policies and claims from Hudumika: an empty workspace shows
  // empty states, never sample records.
  const [policies, claims] = await Promise.all([listPolicies(), listClaims()])
  const active = policies.filter(r => r.policy.status === "active")
  const expiring = active.filter(r => r.policy.expiryDate && r.policy.expiryDate >= now && r.policy.expiryDate < in30days)
  const activePolicies = active.length
  const expiringSoon = expiring.length
  const openClaims = claims.filter(r => OPEN_CLAIM_STAGES.includes(r.claim.stage)).length
  const premiumTotal = active.reduce((t, r) => t + (r.policy.premium ?? 0), 0)
  const claimsTotal = claims.filter(r => r.claim.stage === "settled").reduce((t, r) => t + (r.claim.approvedAmount ?? 0), 0)

  const recentPolicies = policies.slice(0, 5)
  const recentClaims = claims.slice(0, 5)
  const expiringPolicies = [...expiring].sort((a, b) => a.policy.expiryDate!.getTime() - b.policy.expiryDate!.getTime()).slice(0, 5)

  return (
    <>
      <Header title="Insurance" />
      <main className="g-main">

        {/* Quick actions */}
        <div className="ins-quick-actions">
          <Link href="/dashboard/insurance/policies/new" className="ins-quick-btn ins-qb-primary">
            <Plus size={15} /> New Policy
          </Link>
          <Link href="/dashboard/insurance/claims/new" className="ins-quick-btn ins-qb-danger">
            <AlertTriangle size={15} /> Lodge Claim
          </Link>
          <Link href="/dashboard/insurance/quote" className="ins-quick-btn ins-qb-outline">
            <TrendingUp size={15} /> Get Quote
          </Link>
          <Link href="/dashboard/insurance/insurers" className="ins-quick-btn ins-qb-outline">
            <Shield size={15} /> Insurers
          </Link>
          <Link href="/dashboard/insurance/market" className="ins-quick-btn ins-qb-outline">
            <FileText size={15} /> Marketplace
          </Link>
        </div>

        {/* Stats */}
        <div className="ins-stats-grid">
          <div className="ins-stat-card">
            <div className="ins-stat-icon ins-si-blue"><Shield size={20} /></div>
            <div className="ins-stat-body">
              <div className="ins-stat-val">{activePolicies}</div>
              <div className="ins-stat-label">Active Policies</div>
            </div>
          </div>
          <div className={`ins-stat-card${expiringSoon > 0 ? " ins-stat-warn" : ""}`}>
            <div className={`ins-stat-icon${expiringSoon > 0 ? " ins-si-orange" : " ins-si-gray"}`}><Calendar size={20} /></div>
            <div className="ins-stat-body">
              <div className="ins-stat-val">{expiringSoon}</div>
              <div className="ins-stat-label">Expiring in 30 days</div>
            </div>
          </div>
          <div className={`ins-stat-card${openClaims > 0 ? " ins-stat-warn" : ""}`}>
            <div className={`ins-stat-icon${openClaims > 0 ? " ins-si-red" : " ins-si-gray"}`}><AlertTriangle size={20} /></div>
            <div className="ins-stat-body">
              <div className="ins-stat-val">{openClaims}</div>
              <div className="ins-stat-label">Open Claims</div>
            </div>
          </div>
          <div className="ins-stat-card">
            <div className="ins-stat-icon ins-si-green"><TrendingUp size={20} /></div>
            <div className="ins-stat-body">
              <div className="ins-stat-val">{formatCurrency(Number(premiumTotal ?? 0), currency)}</div>
              <div className="ins-stat-label">Premium Portfolio</div>
            </div>
          </div>
        </div>

        <div className="ins-two-col">

          {/* Left column */}
          <div className="ins-col">

            {/* Expiring soon */}
            {expiringPolicies.length > 0 && (
              <div className="g-card ins-alert-card">
                <div className="ins-card-hdr">
                  <Clock size={15} className="ins-hdr-icon ins-hdr-icon-warn" />
                  <span className="ins-card-title">Expiring Soon</span>
                  <span className="ins-badge-count ins-bc-warn">{expiringPolicies.length}</span>
                </div>
                {expiringPolicies.map(({ policy, vehicle, customer }) => {
                  const daysLeft = policy.expiryDate
                    ? Math.ceil((policy.expiryDate.getTime() - now.getTime()) / 86400000)
                    : null
                  return (
                    <Link key={policy.id} href={`/dashboard/insurance/policies/${policy.id}`} className="ins-list-row">
                      <div className="ins-row-main">
                        <div className="ins-row-title">{vehicle ? `${vehicle.make} ${vehicle.model}` : policy.policyNo}</div>
                        <div className="ins-row-sub">{vehicle?.plate} · {customer?.name ?? "—"}</div>
                      </div>
                      <div className="ins-row-right">
                        <div className="ins-days-badge" data-urgent={daysLeft !== null && daysLeft <= 7 ? "true" : "false"}>
                          {daysLeft !== null ? `${daysLeft}d left` : "—"}
                        </div>
                        <div className="ins-row-insurer">{policy.insurer}</div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}

            {/* Recent policies */}
            <div className="g-card">
              <div className="ins-card-hdr">
                <Shield size={15} className="ins-hdr-icon" />
                <span className="ins-card-title">Recent Policies</span>
                <Link href="/dashboard/insurance/policies" className="ins-card-link">View all →</Link>
              </div>
              {recentPolicies.length === 0 ? (
                <div className="ins-empty">No policies yet. <Link href="/dashboard/insurance/policies/new">Add one →</Link></div>
              ) : recentPolicies.map(({ policy, vehicle, customer }) => (
                <Link key={policy.id} href={`/dashboard/insurance/policies/${policy.id}`} className="ins-list-row">
                  <div className="ins-row-main">
                    <div className="ins-row-title">{policy.policyNo}</div>
                    <div className="ins-row-sub">{vehicle ? `${vehicle.make} ${vehicle.model} · ${vehicle.plate}` : "—"}</div>
                  </div>
                  <div className="ins-row-right">
                    <span className={`ins-cover-badge ${COVER_COLORS[policy.coverType] ?? ""}`}>
                      {COVER_LABELS[policy.coverType] ?? policy.coverType}
                    </span>
                    <div className="ins-row-insurer">{policy.insurer}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          {/* Right column */}
          <div className="ins-col">

            {/* Recent claims */}
            <div className="g-card">
              <div className="ins-card-hdr">
                <FileText size={15} className="ins-hdr-icon" />
                <span className="ins-card-title">Recent Claims</span>
                <Link href="/dashboard/insurance/claims" className="ins-card-link">View all →</Link>
              </div>
              {recentClaims.length === 0 ? (
                <div className="ins-empty">No claims yet.</div>
              ) : recentClaims.map(({ claim, vehicle, customer }) => (
                <Link key={claim.id} href={`/dashboard/insurance/claims/${claim.id}`} className="ins-list-row">
                  <div className="ins-row-main">
                    <div className="ins-row-title">{claim.claimNo} · {claim.incidentType}</div>
                    <div className="ins-row-sub">{vehicle ? `${vehicle.make} ${vehicle.model} · ${vehicle.plate}` : "—"} · {customer?.name ?? "—"}</div>
                  </div>
                  <div className="ins-row-right">
                    <span className={`g-badge ${CLAIM_STATUS_COLORS[claim.status] ?? "g-badge-gray"}`}>{claim.status}</span>
                    {claim.estimatedCost ? <div className="ins-row-amount">{formatCurrency(claim.estimatedCost, currency)}</div> : null}
                  </div>
                </Link>
              ))}
            </div>

            {/* Claims settled */}
            <div className="g-card ins-settled-card">
              <div className="ins-settled-icon"><CheckCircle size={28} /></div>
              <div className="ins-settled-label">Total Claims Settled</div>
              <div className="ins-settled-val">{formatCurrency(Number(claimsTotal ?? 0), currency)}</div>
            </div>

          </div>
        </div>

      </main>
    </>
  )
}
