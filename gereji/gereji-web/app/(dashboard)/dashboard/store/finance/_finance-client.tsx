"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, Banknote, ChevronLeft, ChevronRight, Landmark, Plus } from "lucide-react"
import { PageBanner } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import type { Loan } from "@/lib/data/financing"
import { LOAN_STATUS } from "@/lib/data/financing-labels"
import type { AppRow } from "@/lib/data/finance-market"
import { APP_STATUS } from "@/lib/data/finance-market-labels"
import "./finance.css"

type FilterKey = "all" | "pending" | "approved" | "active" | "arrears"

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Awaiting" },
  { key: "approved", label: "Approved" },
  { key: "active", label: "Disbursed" },
  { key: "arrears", label: "Arrears" },
]

export function FinanceClient({
  loans,
  marketApps,
  currency,
}: {
  loans: Loan[]
  marketApps: AppRow[]
  currency: string
}) {
  const [filter, setFilter] = useState<FilterKey>("all")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(6)
  const tableAreaRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    function onFilter(e: Event) {
      setSearch(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gereji:filter-query", onFilter)
    return () => window.removeEventListener("gereji:filter-query", onFilter)
  }, [])

  useEffect(() => {
    const el = tableAreaRef.current
    if (!el) return
    const measure = () => {
      const h = el.clientHeight
      if (!h) return
      setPageSize(Math.max(3, Math.floor((h - 46) / 54)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener("resize", measure)
    return () => { ro.disconnect(); window.removeEventListener("resize", measure) }
  }, [])

  const stats = useMemo(() => {
    const sum = (items: Loan[]) => items.reduce((s, l) => s + Number(l.principal || 0), 0)
    const pending = loans.filter(l => l.status === "pending")
    const approved = loans.filter(l => l.status === "approved")
    const active = loans.filter(l => ["active", "disbursed"].includes(l.status))
    const arrears = loans.filter(l => l.status === "arrears")
    return { pending, approved, active, arrears, sum }
  }, [loans])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return loans.filter(l => {
      if (filter === "pending" && l.status !== "pending") return false
      if (filter === "approved" && l.status !== "approved") return false
      if (filter === "active" && !["active", "disbursed"].includes(l.status)) return false
      if (filter === "arrears" && l.status !== "arrears") return false
      if (!q) return true
      return (
        l.loan_number.toLowerCase().includes(q) ||
        (l.customer_name ?? l.borrower_name ?? "").toLowerCase().includes(q) ||
        (l.specifications.item ?? l.collateral_desc ?? "").toLowerCase().includes(q)
      )
    })
  }, [loans, filter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  const openOffers = marketApps.reduce((s, a) => s + Number(a.open_offers || 0), 0)
  const recentMarket = marketApps.slice(0, 4)

  return (
    <main className="kb-page">
      <div className="jc-viewport-shell fin-viewport">
        <PageBanner
          title="Asset finance"
          crumb="Asset finance"
          badge={`${loans.length} Loans`}
          actions={
            <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <Link href="/dashboard/store/finance/market" className="g-btn g-btn-outline">
                <Landmark size={14} /> Marketplace
              </Link>
              <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline">
                All loans
              </Link>
              <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary jc-new-btn">
                <Plus size={15} /> New application
              </Link>
            </div>
          }
        />

        {/* Portfolio Metrics Strip */}
        <section className="g-card fin-summary-card" aria-label="Asset finance portfolio summary">
          <div className="fin-summary-grid">
            <div className="fin-stat-cell">
              <span className="fin-stat-label">Active / Disbursed</span>
              <span className="fin-stat-val">{formatCurrency(stats.sum(stats.active), currency)}</span>
              <span className="fin-stat-sub">{stats.active.length} active schedules</span>
            </div>
            <div className="fin-stat-cell">
              <span className="fin-stat-label">Awaiting approval</span>
              <span className="fin-stat-val">{formatCurrency(stats.sum(stats.pending), currency)}</span>
              <span className="fin-stat-sub">{stats.pending.length} pending review</span>
            </div>
            <div className="fin-stat-cell">
              <span className="fin-stat-label">Approved to disburse</span>
              <span className="fin-stat-val">{formatCurrency(stats.sum(stats.approved), currency)}</span>
              <span className="fin-stat-sub">{stats.approved.length} approved deals</span>
            </div>
            <div className="fin-stat-cell">
              <span className="fin-stat-label">Partner marketplace</span>
              <span className="fin-stat-val">{marketApps.length} deals</span>
              <span className="fin-stat-sub">
                {stats.arrears.length > 0 ? `${stats.arrears.length} in arrears` : `${openOffers} open lender offers`}
              </span>
            </div>
          </div>
        </section>

        {/* Main Workspace Split */}
        <div className="fin-grid">
          {/* Left: Paginated FinOps Loans & Applications */}
          <section className="g-card fin-table-card" aria-label="Asset finance ledger applications">
            <div className="fin-card-bar">
              <h2 className="fin-card-title">Lending book ({filtered.length})</h2>
              <div className="fin-tabs" role="tablist" aria-label="Filter applications">
                {FILTERS.map(f => (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.key}
                    className={`fin-tab${filter === f.key ? " is-active" : ""}`}
                    onClick={() => { setFilter(f.key); setPage(1) }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div ref={tableAreaRef} className="fin-table-area">
              {slice.length === 0 ? (
                <div className="g-empty" style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
                  <span className="g-empty-icon"><Banknote size={22} /></span>
                  <div className="g-empty-title">
                    {search || filter !== "all" ? "No matching finance applications" : "No applications yet"}
                  </div>
                  <p className="g-empty-desc">
                    Record a customer&apos;s vehicle or equipment finance schedule on your books, or submit to partner lenders.
                  </p>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    {(search || filter !== "all") && (
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setFilter("all"); setSearch("") }}>
                        Clear filter
                      </button>
                    )}
                    <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary g-btn-sm">
                      <Plus size={14} /> New application
                    </Link>
                  </div>
                </div>
              ) : (
                <table className="fin-table">
                  <colgroup>
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "20%" }} />
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "21%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Loan #</th>
                      <th>Customer</th>
                      <th>Financed Asset</th>
                      <th style={{ textAlign: "right" }}>Principal</th>
                      <th>Terms</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slice.map(l => {
                      const badge = LOAN_STATUS[l.status] ?? [l.status, "g-badge-gray"]
                      const itemName = l.specifications.item ?? l.collateral_desc ?? "Vehicle / Asset"
                      return (
                        <tr key={l.id}>
                          <td>
                            <Link href={`/dashboard/store/finance/loans/${l.id}`} className="g-mono fin-link">
                              {l.loan_number}
                            </Link>
                          </td>
                          <td>
                            {l.customer_id ? (
                              <Link href={`/dashboard/customers/${l.customer_id}`} className="fin-link">
                                {l.customer_name ?? l.borrower_name}
                              </Link>
                            ) : (
                              <span style={{ fontWeight: 600 }}>{l.customer_name ?? l.borrower_name}</span>
                            )}
                            {l.customer_phone && (
                              <div className="fin-sub">
                                <a href={`tel:${l.customer_phone}`} style={{ color: "inherit", textDecoration: "none" }}>{l.customer_phone}</a>
                              </div>
                            )}
                          </td>
                          <td>
                            {l.specifications.asset_id ? (
                              <Link href={`/dashboard/assets/${l.specifications.asset_id}`} className="fin-link">
                                {itemName}
                              </Link>
                            ) : (
                              <span>{itemName}</span>
                            )}
                            {l.specifications.price != null && (
                              <div className="fin-sub">
                                Price {formatCurrency(l.specifications.price, l.currency)} · Deposit {formatCurrency(l.specifications.deposit ?? 0, l.currency)}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {formatCurrency(l.principal, l.currency)}
                          </td>
                          <td className="fin-sub">
                            {l.term_months} mo · {l.interest_rate}% {l.interest_method === "flat" ? "flat" : "red."}
                          </td>
                          <td>
                            <span className={`g-badge ${badge[1]}`}>{badge[0]}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="fin-pager">
              <span>
                {filtered.length === 0
                  ? "0 applications"
                  : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)} of ${filtered.length}`}
              </span>
              {totalPages > 1 && (
                <div className="fin-pager-btns">
                  <button type="button" className="fin-pag-btn" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} aria-label="Previous page">
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <span>{safePage} / {totalPages}</span>
                  <button type="button" className="fin-pag-btn" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))} aria-label="Next page">
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Right: Marketplace & Lending Channels */}
          <aside className="g-card fin-side-card" aria-label="Financing channels and partner deals">
            <div className="fin-card-bar">
              <h2 className="fin-card-title">Lending &amp; Marketplace</h2>
              <Link href="/dashboard/store/finance/market" className="fin-link" style={{ fontSize: 12, color: "var(--g-text-muted)", display: "inline-flex", alignItems: "center", gap: 3 }}>
                Open <ArrowUpRight size={13} />
              </Link>
            </div>

            <div className="fin-side-body">
              <div className="fin-channel-box">
                <div className="fin-channel-title">
                  <span>Partner Lenders</span>
                  <span className="fin-sub">{openOffers} offers</span>
                </div>
                <p className="fin-channel-desc">
                  Route consented vehicle or equipment deals to verified partner lenders and compare repayment offers.
                </p>
                <div className="fin-channel-actions">
                  <Link href="/dashboard/store/finance/market/new" className="g-btn g-btn-primary g-btn-sm">
                    <Plus size={13} /> Request offers
                  </Link>
                  <Link href="/dashboard/store/finance/market/lender" className="g-btn g-btn-outline g-btn-sm">
                    Lender set-up
                  </Link>
                </div>
              </div>

              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--g-text-muted)" }}>
                Recent marketplace deals ({marketApps.length})
              </div>

              <div className="fin-deal-list">
                {recentMarket.length === 0 ? (
                  <p className="fin-sub" style={{ whiteSpace: "normal", margin: 0 }}>
                    No partner marketplace deals yet.
                  </p>
                ) : (
                  recentMarket.map(a => {
                    const st = APP_STATUS[a.status] ?? [a.status, "g-badge-gray"]
                    return (
                      <Link key={a.id} href={`/dashboard/store/finance/market/${a.id}`} className="fin-deal-row">
                        <div style={{ minWidth: 0 }}>
                          <div className="g-mono" style={{ fontSize: 12.5, fontWeight: 600 }}>{a.application_number} · {a.applicant_name}</div>
                          <div className="fin-sub">{a.vehicle_description}</div>
                        </div>
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {formatCurrency(a.requested_amount, a.currency)}
                          </div>
                          <span className={`g-badge ${st[1]}`}>{st[0]}</span>
                        </div>
                      </Link>
                    )
                  })
                )}
              </div>

              <div className="fin-gl-note">
                Disbursements &amp; repayments post directly to FinOps GL accounts 1140 &amp; 4610.
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  )
}
