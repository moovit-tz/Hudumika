"use client"

import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { Banknote, Plus, ShieldCheck, AlertTriangle, CheckCircle2, FileText, ChevronDown, ChevronUp } from "lucide-react"

type LoanAgreement = {
  id: string
  refNo: string
  customer: string
  asset: string
  lender: string
  principal: number
  deposit: number
  interestRatePct: number
  tenorMonths: number
  monthlyInstalment: number
  paidPrincipal: number
  arrears: number
  collateralStatus: "lien_active" | "released"
  consentRecorded: boolean
  status: "pending" | "approved" | "active" | "arrears" | "settled"
  nextDueDate: string
}

const STATUS_BADGE: Record<LoanAgreement["status"], string> = {
  pending: "g-badge-yellow",
  approved: "g-badge-blue",
  active: "g-badge-green",
  arrears: "g-badge-red",
  settled: "g-badge-gray",
}

export default function FinanceLoansPage() {
  const [loans, setLoans] = useState<LoanAgreement[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>("all")
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/finance/loans")
      .then(r => r.json())
      .then(d => {
        const list: LoanAgreement[] = d.loans ?? []
        setLoans(list)
        if (list.length > 0) setExpandedId(list[0].id)
      })
      .finally(() => setLoading(false))
  }, [])

  const filtered = filter === "all" ? loans : loans.filter((l) => l.status === filter)

  const totalPrincipal = loans.reduce((s, l) => s + l.principal, 0)
  const activeCount = loans.filter((l) => l.status === "active").length
  const totalArrears = loans.reduce((s, l) => s + l.arrears, 0)
  const pendingCount = loans.filter((l) => l.status === "pending").length

  async function updateLoan(id: string, patch: Partial<LoanAgreement>, msg: string) {
    const res = await fetch(`/api/finance/loans/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const { loan } = await res.json()
      setLoans((prev) => prev.map((l) => (l.id === id ? loan : l)))
      setNotice(msg)
    }
  }

  return (
    <>
      <Header title="Loan Applications" />
      <main className="g-main">
        <div className="jc-page-head" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">Financing <span className="jc-page-title-accent">Applications</span>.</h1>
            <p className="jc-page-sub">
              Restricted-access vehicle &amp; equipment finance agreements — lender consent, amortization, arrears &amp; collateral release
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Link href="/dashboard/store/finance" className="g-btn g-btn-outline" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>
              Finance Overview
            </Link>
            <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary" style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Plus size={15} /> New Application
            </Link>
          </div>
        </div>

        {notice && (
          <div className="g-demo-banner" role="status">
            <span><strong>Asset Finance:</strong> {notice}</span>
            <button type="button" className="g-btn g-btn-outline" style={{ padding: "4px 10px" }} onClick={() => setNotice(null)}>Dismiss</button>
          </div>
        )}

        <div className="bld-kpi-grid">
          <div className="bld-kpi-card">
            <div className="bld-kpi-head"><span>Total Financed Principal</span><Banknote size={15} /></div>
            <div className="bld-kpi-val">TZS {(totalPrincipal / 1_000_000).toFixed(0)}M</div>
            <div className="bld-kpi-foot"><span>Excluded from Lifetime TCO</span></div>
          </div>
          <div className="bld-kpi-card">
            <div className="bld-kpi-head"><span>Active Agreements</span><CheckCircle2 size={15} /></div>
            <div className="bld-kpi-val">{activeCount}</div>
            <div className="bld-kpi-foot"><span>{loans.length} total agreements</span></div>
          </div>
          <div className="bld-kpi-card">
            <div className="bld-kpi-head"><span>Pending Review</span><FileText size={15} /></div>
            <div className="bld-kpi-val">{pendingCount}</div>
            <div className="bld-kpi-foot"><span>Awaiting credit sign-off</span></div>
          </div>
          <div className="bld-kpi-card">
            <div className="bld-kpi-head"><span>Arrears Balance</span><AlertTriangle size={15} /></div>
            <div className="bld-kpi-val" style={{ color: totalArrears > 0 ? "#b45309" : undefined }}>
              TZS {(totalArrears / 1_000_000).toFixed(1)}M
            </div>
            <div className="bld-kpi-foot"><span>{totalArrears > 0 ? "1 account overdue" : "All current"}</span></div>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          {[
            { id: "all", label: `All (${loans.length})` },
            { id: "pending", label: `Pending (${pendingCount})` },
            { id: "active", label: `Active (${activeCount})` },
            { id: "settled", label: `Settled (${loans.filter((l) => l.status === "settled").length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`g-btn ${filter === tab.id ? "g-btn-primary" : "g-btn-outline"}`}
              style={{ minHeight: 40, padding: "0 14px" }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="g-card">
          <div className="g-table-wrap">
            <table className="g-table">
              <thead>
                <tr>
                  <th>Agreement</th>
                  <th>Customer &amp; Asset</th>
                  <th>Lender</th>
                  <th>Principal / Monthly</th>
                  <th>Status &amp; Collateral</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => {
                  const pctPaid = l.principal > 0 ? Math.min(100, Math.round((l.paidPrincipal / l.principal) * 100)) : 0
                  const isExp = expandedId === l.id
                  return (
                    <Fragment key={l.id}>
                      <tr style={{ cursor: "pointer" }} onClick={() => setExpandedId(isExp ? null : l.id)}>
                        <td>
                          <div className="g-mono" style={{ fontWeight: 700 }}>{l.refNo}</div>
                          <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>{l.tenorMonths} mo · {l.interestRatePct}% p.a.</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{l.customer}</div>
                          <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{l.asset}</div>
                        </td>
                        <td style={{ fontSize: 13 }}>{l.lender}</td>
                        <td className="g-mono">
                          <div style={{ fontWeight: 700 }}>TZS {l.principal.toLocaleString()}</div>
                          <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>{l.monthlyInstalment.toLocaleString()} / mo</div>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <span className={`g-badge ${STATUS_BADGE[l.status]}`}>{l.status}</span>
                            <span className={`g-badge ${l.collateralStatus === "released" ? "g-badge-green" : "g-badge-gray"}`}>
                              {l.collateralStatus === "released" ? "Collateral Released" : "Lien Active"}
                            </span>
                          </div>
                          {l.arrears > 0 && (
                            <div style={{ fontSize: 11.5, color: "var(--st-amber)", fontWeight: 600, marginTop: 4 }}>
                              Arrears: TZS {l.arrears.toLocaleString()}
                            </div>
                          )}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            {l.status === "pending" && (
                              <button
                                type="button"
                                className="g-btn g-btn-primary"
                                style={{ minHeight: 36, padding: "0 12px" }}
                                onClick={() => updateLoan(l.id, { status: "active", nextDueDate: "2027-01-15" }, `Approved & activated ${l.refNo}.`)}
                              >
                                Approve
                              </button>
                            )}
                            {l.status === "active" && (
                              <button
                                type="button"
                                className="g-btn g-btn-outline"
                                style={{ minHeight: 36, padding: "0 12px" }}
                                onClick={() => updateLoan(l.id, { status: "settled", paidPrincipal: l.principal, arrears: 0, collateralStatus: "released", nextDueDate: "Paid in full" }, `Settled ${l.refNo} and released collateral lien.`)}
                              >
                                Settle &amp; Release
                              </button>
                            )}
                            <button
                              type="button"
                              className="g-btn g-btn-outline"
                              style={{ minWidth: 36, minHeight: 36, padding: 0, display: "grid", placeItems: "center" }}
                              onClick={() => setExpandedId(isExp ? null : l.id)}
                              aria-label="Toggle schedule"
                            >
                              {isExp ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExp && (
                        <tr>
                          <td colSpan={6} style={{ background: "rgba(255,253,245,0.65)", padding: 18 }}>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, alignItems: "center" }}>
                              <div>
                                <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--g-text-muted)", textTransform: "uppercase" }}>Principal Repayment Progress</div>
                                <div className="bld-usage-track" style={{ marginTop: 8 }}>
                                  <div className="bld-usage-fill" style={{ width: `${pctPaid}%` }} />
                                </div>
                                <div style={{ fontSize: 12, marginTop: 6 }}>
                                  <strong className="g-mono">{pctPaid}%</strong> repaid (TZS {l.paidPrincipal.toLocaleString()} of {l.principal.toLocaleString()})
                                </div>
                              </div>
                              <div style={{ fontSize: 12.5 }}>
                                <div><strong>Borrower Consent:</strong> {l.consentRecorded ? "Verified & Signed" : "Pending"}</div>
                                <div><strong>Upfront Deposit:</strong> <span className="g-mono">TZS {l.deposit.toLocaleString()}</span></div>
                                <div><strong>Next Instalment:</strong> {l.nextDueDate}</div>
                              </div>
                              <div style={{ fontSize: 12, color: "var(--g-text-muted)", display: "flex", gap: 8, alignItems: "flex-start" }}>
                                <ShieldCheck size={16} color="#b86b00" style={{ flexShrink: 0, marginTop: 2 }} />
                                <span>Interest &amp; arrangement fees flow into Asset Lifetime TCO; principal repayments &amp; deposits are tracked separately so acquisition cost is never double-counted.</span>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </>
  )
}
