"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, ChevronLeft, ChevronRight, KeyRound, Plus, Tags, X } from "lucide-react"
import { ImportButton } from "@/components/import/import-dialog"
import { useRouter } from "next/navigation"
import { PageBanner } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import {
  BASIS_LABEL,
  HIRE_STATUS,
  type HireContractRow,
  type HireRate,
} from "@/lib/data/hire-labels"
import { NewHireDialog } from "./new/new-hire-form"
import "./hire.css"
import "./hire-pages.css"

type FilterKey = "all" | "reserved" | "out" | "returned" | "settled" | "cancelled"

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "reserved", label: "Reserved" },
  { key: "out", label: "Out" },
  { key: "returned", label: "To settle" },
  { key: "settled", label: "Settled" },
  { key: "cancelled", label: "Cancelled" },
]

function fmtWindow(s: string | null) {
  if (!s) return "—"
  return new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

export default function HireClient({
  contracts,
  rates,
  currency,
  initialStatus,
  customers,
  openNew,
}: {
  contracts: HireContractRow[]
  rates: HireRate[]
  currency: string
  initialStatus?: string
  customers: { id: string; name: string }[]
  /** Opened from /dashboard/hire/new (and ?asset= to preselect the unit). */
  openNew?: { asset?: string }
}) {
  const router = useRouter()
  const startFilter: FilterKey =
    initialStatus && FILTERS.some(f => f.key === initialStatus) ? (initialStatus as FilterKey) : "all"

  const [filter, setFilter] = useState<FilterKey>(startFilter)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(6)
  const tableAreaRef = useRef<HTMLDivElement | null>(null)
  const [newHire, setNewHire] = useState<{ asset?: string } | null>(null)
  // Opened after mount: the popup is a portal into document.body, which the server doesn't have.
  useEffect(() => {
    if (!openNew) return
    setNewHire(openNew)
    window.history.replaceState(null, "", window.location.pathname)
  }, [openNew])

  useEffect(() => {
    function onFilter(e: Event) {
      setSearch(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
  }, [])

  useEffect(() => {
    const el = tableAreaRef.current
    if (!el) return
    const measure = () => {
      const h = el.clientHeight
      if (!h) return
      setPageSize(Math.max(4, Math.floor((h - 46) / 54)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener("resize", measure)
    return () => { ro.disconnect(); window.removeEventListener("resize", measure) }
  }, [])

  const stats = useMemo(() => {
    const out = contracts.filter(c => c.status === "out")
    const overdue = contracts.filter(c => c.overdue)
    const reserved = contracts.filter(c => c.status === "reserved")
    const toSettle = contracts.filter(c => c.status === "returned")
    const depositsHeld = contracts
      .filter(c => !["settled", "cancelled"].includes(c.status))
      .reduce((s, c) => s + Number(c.deposit_held || 0), 0)
    const rateUnits = new Set(rates.map(r => r.asset_id)).size
    return { out, overdue, reserved, toSettle, depositsHeld, rateUnits }
  }, [contracts, rates])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return contracts.filter(c => {
      if (filter !== "all" && c.status !== filter) return false
      if (!q) return true
      return (
        c.contract_number.toLowerCase().includes(q) ||
        c.asset_name.toLowerCase().includes(q) ||
        c.permanent_code.toLowerCase().includes(q) ||
        c.customer_name.toLowerCase().includes(q)
      )
    })
  }, [contracts, filter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)
  const recentRates = rates.slice(0, 5)

  return (
    <main className="kb-page">
      <div className="jc-viewport-shell hr-viewport">
        <PageBanner
          title="Equipment Hire"
          crumb="Hire"
          badge={`${contracts.length} Contracts`}
          actions={
            <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <ImportButton kind="equipment" label="Import equipment" onImported={() => router.refresh()} />
              <Link href="/dashboard/hire/rates" className="g-btn g-btn-outline">
                <Tags size={14} /> Rate cards
              </Link>
              <button type="button" className="g-btn g-btn-primary jc-new-btn" aria-haspopup="dialog" onClick={() => setNewHire({})}>
                <Plus size={15} /> New hire
              </button>
            </div>
          }
        />

        {/* Equipment Hire Metrics Well */}
        <section className="g-card hr-summary-card" aria-label="Equipment hire summary">
          <div className="hr-summary-grid">
            <div className="hr-stat-cell">
              <span className="hr-stat-label">Currently out</span>
              <span className="hr-stat-val">{stats.out.length} units</span>
              <span className="hr-stat-sub">
                {stats.overdue.length > 0 ? `${stats.overdue.length} overdue` : `${stats.reserved.length} reserved upcoming`}
              </span>
            </div>
            <div className="hr-stat-cell">
              <span className="hr-stat-label">Awaiting settlement</span>
              <span className="hr-stat-val">{stats.toSettle.length} contracts</span>
              <span className="hr-stat-sub">Returned &amp; ready to invoice</span>
            </div>
            <div className="hr-stat-cell">
              <span className="hr-stat-label">Deposits held</span>
              <span className="hr-stat-val">{formatCurrency(stats.depositsHeld, currency)}</span>
              <span className="hr-stat-sub">Held in FinOps GL 2180</span>
            </div>
            <div className="hr-stat-cell">
              <span className="hr-stat-label">Rate cards</span>
              <span className="hr-stat-val">{rates.length} active</span>
              <span className="hr-stat-sub">{stats.rateUnits} hireable asset{stats.rateUnits === 1 ? "" : "s"}</span>
            </div>
          </div>
        </section>

        {/* Main Workspace Split */}
        <div className="hr-grid">
          {/* Left: Paginated Hire Contracts Ledger */}
          <section className="g-card hr-table-card" aria-label="Equipment hire contracts ledger">
            <div className="hr-card-bar">
              <div className="hr-bar-left">
                <h2 className="hr-card-title">Hire ledger ({filtered.length})</h2>
                {search.trim() && (
                  <span className="hr-search-pill">
                    <span>&ldquo;{search.trim()}&rdquo;</span>
                    <button
                      type="button"
                      className="hr-search-clear"
                      onClick={() => setSearch("")}
                      aria-label="Clear search query"
                    >
                      <X size={11} />
                    </button>
                  </span>
                )}
              </div>

              <div className="hr-tabs" role="tablist" aria-label="Filter hire contracts">
                {FILTERS.map(f => (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.key}
                    className={`hr-tab${filter === f.key ? " is-active" : ""}`}
                    onClick={() => { setFilter(f.key); setPage(1) }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div ref={tableAreaRef} className="hr-table-area">
              {slice.length === 0 ? (
                <div className="g-empty" style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
                  <span className="g-empty-icon"><KeyRound size={22} /></span>
                  <div className="g-empty-title">
                    {search || filter !== "all" ? "No matching hire contracts" : "No hires yet"}
                  </div>
                  <p className="g-empty-desc">
                    Configure a hire rate card on a fleet or workshop unit, then open a contract with a security deposit.
                  </p>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    {(search || filter !== "all") && (
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        onClick={() => { setFilter("all"); setSearch("") }}
                      >
                        Clear filter
                      </button>
                    )}
                    <Link href="/dashboard/hire/rates" className="g-btn g-btn-outline g-btn-sm">
                      <Tags size={14} /> Rate cards
                    </Link>
                    <button type="button" className="g-btn g-btn-primary g-btn-sm" aria-haspopup="dialog" onClick={() => setNewHire({})}>
                      <Plus size={14} /> New hire
                    </button>
                  </div>
                </div>
              ) : (
                <table className="hr-table">
                  <colgroup>
                    <col style={{ width: "14%" }} />
                    <col style={{ width: "22%" }} />
                    <col style={{ width: "19%" }} />
                    <col style={{ width: "17%" }} />
                    <col style={{ width: "14%" }} />
                    <col style={{ width: "14%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>No.</th>
                      <th>Unit</th>
                      <th>Customer</th>
                      <th>Terms &amp; Window</th>
                      <th style={{ textAlign: "right" }}>Deposit</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slice.map(c => {
                      const badge = HIRE_STATUS[c.status] ?? [c.status, "g-badge-gray"]
                      return (
                        <tr key={c.id}>
                          <td>
                            <Link href={`/dashboard/hire/${c.id}`} className="g-mono hr-link">
                              {c.contract_number}
                            </Link>
                            {c.invoice_id && (
                              <div className="hr-sub">
                                <Link href={`/dashboard/invoices/${c.invoice_id}`} style={{ color: "inherit", textDecoration: "none" }}>
                                  View invoice
                                </Link>
                              </div>
                            )}
                          </td>
                          <td>
                            <Link href={`/dashboard/assets/${c.asset_id}`} className="hr-link">
                              {c.asset_name}
                            </Link>
                            <div className="hr-sub g-mono">{c.permanent_code}</div>
                          </td>
                          <td>
                            <span style={{ fontWeight: 600 }}>{c.customer_name}</span>
                            {c.overdue && (
                              <div className="hr-sub" style={{ color: "var(--st-red, #b91c1c)", fontWeight: 700 }}>
                                Overdue return
                              </div>
                            )}
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{formatCurrency(c.rate, c.currency)} · {BASIS_LABEL[c.basis]?.replace("By the ", "").replace("By ", "") ?? c.basis}</div>
                            <div className="hr-sub">{fmtWindow(c.agreed_start)} → {fmtWindow(c.agreed_end)}</div>
                          </td>
                          <td style={{ textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {c.deposit_required > 0 ? (
                              <>
                                <div>{formatCurrency(c.deposit_held, c.currency)}</div>
                                <div className="hr-sub">of {formatCurrency(c.deposit_required, c.currency)}</div>
                              </>
                            ) : (
                              <span className="hr-sub">—</span>
                            )}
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

            <div className="hr-pager">
              <span>
                {filtered.length === 0
                  ? "0 contracts"
                  : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)} of ${filtered.length}`}
              </span>
              {totalPages > 1 && (
                <div className="hr-pager-btns">
                  <button
                    type="button"
                    className="hr-pag-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <span>{safePage} / {totalPages}</span>
                  <button
                    type="button"
                    className="hr-pag-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    aria-label="Next page"
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Right: Rate Cards & Settlement Policy Rail */}
          <aside className="g-card hr-side-card" aria-label="Hire rate cards and terms">
            <div className="hr-card-bar">
              <h2 className="hr-card-title">Rate cards</h2>
              <Link
                href="/dashboard/hire/rates"
                className="hr-link"
                style={{ fontSize: 12, color: "var(--g-text-muted)", display: "inline-flex", alignItems: "center", gap: 3 }}
              >
                Manage <ArrowUpRight size={13} />
              </Link>
            </div>

            <div className="hr-side-body">
              <div className="hr-channel-box">
                <div className="hr-channel-title">
                  <span>Terms &amp; Pricing</span>
                  <span className="hr-sub">{rates.length} active</span>
                </div>
                <p className="hr-channel-desc">
                  Each hire locks the unit&apos;s rate at issue so rate changes never reprice active contracts.
                </p>
                <div className="hr-channel-actions">
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" aria-haspopup="dialog" onClick={() => setNewHire({})}>
                    <Plus size={13} /> New hire
                  </button>
                  <Link href="/dashboard/hire/rates" className="g-btn g-btn-outline g-btn-sm">
                    Rate cards
                  </Link>
                </div>
              </div>

              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--g-text-muted)" }}>
                Active asset rates ({rates.length})
              </div>

              <div className="hr-rate-list">
                {recentRates.length === 0 ? (
                  <p className="hr-sub" style={{ whiteSpace: "normal", margin: 0 }}>
                    No hire rates configured yet. Add one on a spare or fleet unit.
                  </p>
                ) : (
                  recentRates.map(r => (
                    <Link key={r.id} href={`/dashboard/hire/rates?edit=${r.id}`} className="hr-rate-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {r.asset_name}
                        </div>
                        <div className="hr-sub g-mono">
                          {r.permanent_code} · {BASIS_LABEL[r.basis]?.replace("By the ", "").replace("By ", "") ?? r.basis}
                        </div>
                      </div>
                      <span style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {formatCurrency(r.rate, r.currency)}
                      </span>
                    </Link>
                  ))
                )}
              </div>

              <div className="hr-gl-note">
                Deposits are held in FinOps GL 2180 until return settlement and final invoicing.
              </div>
            </div>
          </aside>
        </div>
      </div>
      {newHire && <NewHireDialog rates={rates} customers={customers} preselect={newHire.asset} onClose={() => setNewHire(null)} />}
    </main>
  )
}
