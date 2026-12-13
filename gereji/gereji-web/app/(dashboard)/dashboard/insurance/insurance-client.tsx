"use client"

/**
 * Insurance overview. One card that fills the screen: a strip of figures, then tabs
 * (Expiring soon / Policies / Claims) with one search and a list that pages to fit instead
 * of scrolling. Rows open the policy or claim. Theme colours only; badges are the standard ones.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { AlertTriangle, Calendar, CheckCircle, ChevronLeft, ChevronRight, FileText, Plus, Search, Shield, Store, TrendingUp, X } from "lucide-react"
import "./insurance.css"

export type PolicyItem = {
  id: string; no: string; insurer: string; cover: string; status: string; premium: number | null; currency: string
  expiry: string | null; vehicle: string | null; plate: string | null; customer: string | null; openClaims: number
}
export type ClaimItem = {
  id: string; no: string; type: string; status: string; open: boolean; settled: boolean; amount: number | null; approved: number | null
  currency: string; date: string | null; vehicle: string | null; plate: string | null; customer: string | null
  insurer: string | null; policyNo: string | null
}

const COVER: Record<string, string> = { comprehensive: "Comprehensive", tpft: "3rd party, fire & theft", tpo: "Third party only", act_only: "Act only" }
const CLAIM_BADGE: Record<string, string> = { lodged: "g-badge-yellow", inspecting: "g-badge-yellow", approved: "g-badge-green", rejected: "g-badge-red", settled: "g-badge-gray" }
const CLAIM_LABEL: Record<string, string> = { lodged: "Lodged", inspecting: "Inspecting", approved: "Approved", rejected: "Rejected", settled: "Settled" }
const DAY = 86400000
const ROW_H = 60
const HEAD_H = 40
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—")
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

type Tab = "expiring" | "policies" | "claims"

function useFitRows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), measured: h > 0 }
}

function daysLeft(expiry: string | null, now: number) {
  return expiry ? Math.ceil((new Date(expiry).getTime() - now) / DAY) : null
}

function PolicyStatus({ p, now }: { p: PolicyItem; now: number }) {
  const d = daysLeft(p.expiry, now)
  if (p.status === "active" && d !== null && d < 0) return <span className="g-badge g-badge-red">Lapsed</span>
  if (p.status === "active" && d !== null && d <= 30) return <span className={`g-badge ${d <= 7 ? "g-badge-red" : "g-badge-yellow"}`}>{d === 0 ? "Ends today" : `${d}d left`}</span>
  if (p.status === "active") return <span className="g-badge g-badge-green">Active</span>
  return <span className="g-badge g-badge-gray">{cap(p.status)}</span>
}

export default function InsuranceClient({ policies, claims, currency }: { policies: PolicyItem[]; claims: ClaimItem[]; currency: string }) {
  const router = useRouter()
  const [now] = useState(() => Date.now())
  const active = useMemo(() => policies.filter(p => p.status === "active"), [policies])
  const expiring = useMemo(() => active
    .filter(p => { const d = daysLeft(p.expiry, now); return d !== null && d >= 0 && d <= 30 })
    .sort((a, b) => new Date(a.expiry!).getTime() - new Date(b.expiry!).getTime()), [active, now])
  const openClaims = claims.filter(c => c.open).length
  const premium = active.reduce((t, p) => t + (p.premium ?? 0), 0)
  const settledTotal = claims.filter(c => c.settled).reduce((t, c) => t + (c.approved ?? 0), 0)

  const [tab, setTab] = useState<Tab>(expiring.length ? "expiring" : openClaims ? "claims" : "policies")
  const [search, setSearch] = useState("")
  const [policyFilter, setPolicyFilter] = useState<"active" | "all">("active")
  const [claimFilter, setClaimFilter] = useState<"open" | "all">(openClaims ? "open" : "all")
  const [page, setPage] = useState(0)
  const fit = useFitRows()

  const q = search.trim().toLowerCase()
  const policyRows = useMemo(() => {
    const hit = (vals: (string | null)[]) => !q || vals.some(v => (v ?? "").toLowerCase().includes(q))
    return (tab === "expiring" ? expiring : policyFilter === "active" ? active : policies).filter(p => hit([p.no, p.insurer, p.vehicle, p.plate, p.customer]))
  }, [tab, expiring, active, policies, policyFilter, q])
  const claimRows = useMemo(() => {
    const hit = (vals: (string | null)[]) => !q || vals.some(v => (v ?? "").toLowerCase().includes(q))
    return (claimFilter === "open" ? claims.filter(c => c.open) : claims).filter(c => hit([c.no, c.type, c.vehicle, c.plate, c.customer, c.insurer, c.policyNo]))
  }, [claims, claimFilter, q])

  const total = tab === "claims" ? claimRows.length : policyRows.length
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(total / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const reset = (fn: () => void) => { fn(); setPage(0) }

  const TABS: { v: Tab; l: string; n: number }[] = [
    { v: "expiring", l: "Expiring soon", n: expiring.length },
    { v: "policies", l: "Policies", n: policies.length },
    { v: "claims", l: "Claims", n: claims.length },
  ]

  return (
    <>
      <Header
        title="Insurance & Claims"
        actions={<>
          <Link href="/dashboard/insurance/claims/new" className="g-btn g-btn-outline g-btn-sm"><AlertTriangle size={14} /> Lodge claim</Link>
          <Link href="/dashboard/insurance/policies/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> New policy</Link>
        </>}
      />
      <main className="g-main ino-main">
        <section className="g-card ino" aria-label="Insurance">
          <div className="ino-stats">
            <div className="ino-stat"><span className="ino-stat-ic"><Shield size={16} /></span><span><strong>{active.length}</strong><small>Active policies</small></span></div>
            <button type="button" className={`ino-stat${expiring.length ? " is-warn" : ""}`} onClick={() => reset(() => setTab("expiring"))}>
              <span className="ino-stat-ic"><Calendar size={16} /></span><span><strong>{expiring.length}</strong><small>Expiring in 30 days</small></span>
            </button>
            <button type="button" className={`ino-stat${openClaims ? " is-warn" : ""}`} onClick={() => reset(() => { setTab("claims"); setClaimFilter("open") })}>
              <span className="ino-stat-ic"><AlertTriangle size={16} /></span><span><strong>{openClaims}</strong><small>Open claims</small></span>
            </button>
            <div className="ino-stat"><span className="ino-stat-ic"><TrendingUp size={16} /></span><span><strong>{formatCurrency(premium, currency)}</strong><small>Premium on active policies</small></span></div>
            <div className="ino-stat"><span className="ino-stat-ic"><CheckCircle size={16} /></span><span><strong>{formatCurrency(settledTotal, currency)}</strong><small>Claims settled</small></span></div>
          </div>

          <div className="ino-toolbar">
            <div className="ino-seg" role="tablist" aria-label="View">
              {TABS.map(t => (
                <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => reset(() => setTab(t.v))}>
                  {t.l}<span className="ino-count">{t.n}</span>
                </button>
              ))}
            </div>
            <label className="ino-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))} placeholder={tab === "claims" ? "Search claim, vehicle, customer or insurer" : "Search policy, vehicle, customer or insurer"} aria-label="Search" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {tab === "policies" && (
              <div className="ino-seg ino-seg-sm" role="radiogroup" aria-label="Policies shown">
                {([["active", "Active"], ["all", "All"]] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={policyFilter === v} className={policyFilter === v ? "is-on" : ""} onClick={() => reset(() => setPolicyFilter(v))}>{l}</button>)}
              </div>
            )}
            {tab === "claims" && (
              <div className="ino-seg ino-seg-sm" role="radiogroup" aria-label="Claims shown">
                {([["open", "Open"], ["all", "All"]] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={claimFilter === v} className={claimFilter === v ? "is-on" : ""} onClick={() => reset(() => setClaimFilter(v))}>{l}</button>)}
              </div>
            )}
            <nav className="ino-links" aria-label="More insurance tools">
              <Link href="/dashboard/insurance/quote" className="g-btn g-btn-ghost g-btn-sm" title="Get a quote"><TrendingUp size={14} /><span>Quote</span></Link>
              <Link href="/dashboard/insurance/insurers" className="g-btn g-btn-ghost g-btn-sm" title="Insurers"><Shield size={14} /><span>Insurers</span></Link>
              <Link href="/dashboard/insurance/market" className="g-btn g-btn-ghost g-btn-sm" title="Insurance marketplace"><Store size={14} /><span>Marketplace</span></Link>
            </nav>
          </div>

          <div ref={fit.ref} className="ino-body">
            {total === 0 ? (
              <div className="ino-empty">
                {tab === "claims" ? <FileText size={28} aria-hidden="true" /> : <Shield size={28} aria-hidden="true" />}
                <span>{q ? "Nothing matches."
                  : tab === "expiring" ? "No active policy ends in the next 30 days."
                  : tab === "claims" ? (claims.length ? "No open claims." : "No claims yet.")
                  : policies.length ? "No active policies." : "No policies yet."}</span>
                {!q && tab === "policies" && policies.length === 0 && <Link href="/dashboard/insurance/policies/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> New policy</Link>}
              </div>
            ) : fit.measured && (tab === "claims" ? (
              <table className="g-table ino-table ino-t-claims">
                <thead><tr><th>Claim</th><th>Vehicle</th><th className="ino-col-cust">Customer</th><th className="ino-col-ins">Insurer</th><th className="num">Amount</th><th>Status</th></tr></thead>
                <tbody>
                  {claimRows.slice(from, from + per).map(c => (
                    <tr key={c.id} className="ino-row" tabIndex={0} aria-label={`Open claim ${c.no}`} onClick={() => router.push(`/dashboard/insurance/claims/${c.id}`)}
                      onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/insurance/claims/${c.id}`) }}>
                      <td><span className="ino-two"><strong className="g-mono">{c.no}</strong><small>{cap(c.type)} · {fmtDate(c.date)}</small></span></td>
                      <td><span className="ino-two"><strong className="is-light">{c.vehicle || "—"}</strong><small className="g-mono">{c.plate ?? ""}</small></span></td>
                      <td className="ino-col-cust g-td-muted">{c.customer ?? "—"}</td>
                      <td className="ino-col-ins g-td-muted">{c.insurer ?? "—"}</td>
                      <td className="num">{c.amount != null ? <strong>{formatCurrency(c.amount, c.currency)}</strong> : <span className="g-td-muted">—</span>}</td>
                      <td><span className={`g-badge ${CLAIM_BADGE[c.status] ?? "g-badge-gray"}`}>{CLAIM_LABEL[c.status] ?? cap(c.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="g-table ino-table ino-t-pol">
                <thead><tr><th>Policy</th><th>Vehicle</th><th className="ino-col-cust">Customer</th><th className="ino-col-cover">Cover</th><th className="num ino-col-prem">Premium</th><th>{tab === "expiring" ? "Ends" : "Status"}</th></tr></thead>
                <tbody>
                  {policyRows.slice(from, from + per).map(p => (
                    <tr key={p.id} className="ino-row" tabIndex={0} aria-label={`Open policy ${p.no}`} onClick={() => router.push(`/dashboard/insurance/policies/${p.id}`)}
                      onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/insurance/policies/${p.id}`) }}>
                      <td><span className="ino-two"><strong className="g-mono">{p.no}</strong><small>{p.insurer || "—"}{p.openClaims ? ` · ${p.openClaims} open claim${p.openClaims === 1 ? "" : "s"}` : ""}</small></span></td>
                      <td><span className="ino-two"><strong className="is-light">{p.vehicle || "—"}</strong><small className="g-mono">{p.plate ?? ""}</small></span></td>
                      <td className="ino-col-cust g-td-muted">{p.customer ?? "—"}</td>
                      <td className="ino-col-cover"><span className="ino-chip">{COVER[p.cover] ?? cap(p.cover)}</span></td>
                      <td className="num ino-col-prem">{p.premium != null ? formatCurrency(p.premium, p.currency) : <span className="g-td-muted">—</span>}</td>
                      <td><span className="ino-two"><PolicyStatus p={p} now={now} />{tab === "expiring" && <small>{fmtDate(p.expiry)}</small>}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>

          <footer className="ino-foot">
            <span>{total === 0 ? "0 items" : `${from + 1}–${Math.min(total, from + per)} of ${total}`}</span>
            {pages > 1 && (
              <div className="ino-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>
    </>
  )
}
