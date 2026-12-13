"use client"

/**
 * Customers (/dashboard/customers) as one card filling the screen:
 * figures · tabs + search · list paged to fit · pager. No page scrolling.
 * Gulax and the CRM share the same customer records; the CRM columns (type,
 * status, account officer, open deals, last CRM activity, tags) come from the
 * CRM, and every row links to the customer's CRM record.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Briefcase, CalendarPlus, ChevronLeft, ChevronRight, ExternalLink, Mail, Plus, Search, Users, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import "./customers.css"

type Customer = { id: string; name: string; email: string | null; phone: string | null; address: string | null; createdAt: string | null }
type Crm = {
  id: string; category: string | null; account_status: string | null; contact_name: string | null; preferred_channel: string | null
  ref_code: string | null; officer_name: string | null; open_deals: number; open_value: number; deal_currency: string | null
  last_activity_at: string | null; last_activity_type: string | null; tags: { name: string; color: string }[] | null
}
type Tab = "all" | "new" | "deals" | "missing"
type Sort = "name" | "newest" | "activity"

const ROW_H = 60
const HEAD_H = 40
const DAY = 86_400_000
const CATEGORY: Record<string, string> = { sme: "SME", corporate: "Corporate", individual: "Individual", government: "Government", ngo: "NGO" }
const ACTIVITY: Record<string, string> = {
  call: "Call", email: "Email", meeting: "Meeting", note: "Note", stage_change: "Deal moved", created: "Added",
  owner_change: "Officer changed", task_added: "Task added", task_done: "Task done",
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ").toLowerCase() : s)
const fmtDay = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?"
function ago(d: string, now: number) {
  const days = Math.floor((now - new Date(d).getTime()) / DAY)
  if (days <= 0) return "today"
  if (days === 1) return "yesterday"
  if (days < 30) return `${days} days ago`
  if (days < 365) return `${Math.floor(days / 30)} mo ago`
  return `${Math.floor(days / 365)} yr ago`
}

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

export default function CustomersClient({ customers, crm, crmUrl }: { customers: Customer[]; crm: Crm[] | null; crmUrl: string | null }) {
  const router = useRouter()
  const fit = useFitRows()
  const [now] = useState(() => Date.now())
  const [tab, setTab] = useState<Tab>("all")
  const [sort, setSort] = useState<Sort>("name")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)

  const byId = useMemo(() => new Map((crm ?? []).map(c => [c.id, c])), [crm])
  const isNew = useCallback((c: Customer) => c.createdAt != null && now - new Date(c.createdAt).getTime() <= 30 * DAY, [now])
  const missing = (c: Customer) => !c.phone && !c.email
  const deals = useCallback((c: Customer) => byId.get(c.id)?.open_deals ?? 0, [byId])

  const counts = useMemo(() => {
    const withDeals = customers.filter(c => deals(c) > 0)
    const value = withDeals.reduce((s, c) => s + (byId.get(c.id)?.open_value ?? 0), 0)
    const currency = withDeals.map(c => byId.get(c.id)?.deal_currency).find(Boolean) ?? "TZS"
    return {
      all: customers.length, new: customers.filter(isNew).length, missing: customers.filter(missing).length,
      deals: withDeals.length, value, currency,
    }
  }, [customers, isNew, deals, byId])

  const q = search.trim().toLowerCase()
  const qDigits = q.replace(/\D/g, "")
  const rows = useMemo(() => {
    const list = customers.filter(c => {
      if (tab === "new" && !isNew(c)) return false
      if (tab === "missing" && !missing(c)) return false
      if (tab === "deals" && deals(c) === 0) return false
      if (!q) return true
      const x = byId.get(c.id)
      return [c.name, c.email, c.address, x?.contact_name, x?.officer_name, x?.ref_code, ...(x?.tags ?? []).map(t => t.name)].some(v => (v ?? "").toLowerCase().includes(q))
        || (qDigits.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(qDigits))
    })
    const t = (d: string | null | undefined) => (d ? new Date(d).getTime() : 0)
    if (sort === "name") return list.sort((a, b) => a.name.localeCompare(b.name))
    if (sort === "newest") return list.sort((a, b) => t(b.createdAt) - t(a.createdAt))
    return list.sort((a, b) => t(byId.get(b.id)?.last_activity_at) - t(byId.get(a.id)?.last_activity_at))
  }, [customers, tab, q, qDigits, sort, isNew, deals, byId])

  const per = fit.rows
  const pages = Math.max(1, Math.ceil(rows.length / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const reset = (fn: () => void) => { fn(); setPage(0) }
  const open = (id: string) => router.push(`/dashboard/customers/${id}`)

  const TABS: { v: Tab; l: string; n: number }[] = [
    { v: "all", l: "All", n: counts.all },
    { v: "new", l: "New this month", n: counts.new },
    { v: "deals", l: "Open deals", n: counts.deals },
    { v: "missing", l: "No contact", n: counts.missing },
  ]

  return (
    <>
      <Header
        title="Customers"
        actions={<>
          {crmUrl && <a href={crmUrl} className="g-btn g-btn-ghost g-btn-sm" target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open CRM</a>}
          <Link href="/dashboard/customers/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add customer</Link>
        </>}
      />
      <main className="g-main cus-main">
        <section className="g-card cus" aria-label="Customers">
          <div className="cus-stats">
            <button type="button" className="cus-stat" onClick={() => reset(() => setTab("all"))}>
              <span className="cus-stat-ic"><Users size={16} /></span><span><strong>{counts.all.toLocaleString("en-GB")}</strong><small>Customers, shared with the CRM</small></span>
            </button>
            <button type="button" className="cus-stat" onClick={() => reset(() => { setTab("new"); setSort("newest") })}>
              <span className="cus-stat-ic"><CalendarPlus size={16} /></span><span><strong>{counts.new}</strong><small>Joined in the last 30 days</small></span>
            </button>
            <button type="button" className="cus-stat" onClick={() => reset(() => setTab("deals"))} disabled={!crm}>
              <span className="cus-stat-ic"><Briefcase size={16} /></span>
              <span><strong>{crm ? (counts.value > 0 ? formatCurrency(counts.value, counts.currency) : counts.deals) : "—"}</strong><small>{crm ? `Open CRM deals · ${counts.deals} customer${counts.deals === 1 ? "" : "s"}` : "CRM details unavailable"}</small></span>
            </button>
            <button type="button" className={`cus-stat${counts.missing ? " is-warn" : ""}`} onClick={() => reset(() => setTab("missing"))}>
              <span className="cus-stat-ic"><Mail size={16} /></span><span><strong>{counts.missing}</strong><small>No phone or email</small></span>
            </button>
          </div>

          <div className="cus-toolbar">
            <div className="cus-seg" role="tablist" aria-label="Customers shown">
              {TABS.map(t => (
                <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => reset(() => setTab(t.v))}>
                  {t.l}<span className="cus-count">{t.n}</span>
                </button>
              ))}
            </div>
            <label className="cus-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))} placeholder="Search name, phone, email, officer or tag" aria-label="Search customers" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
            <div className="cus-seg cus-seg-sm" role="radiogroup" aria-label="Sort">
              {([["name", "A–Z"], ["newest", "Newest"], ["activity", "Last contact"]] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={sort === v} className={sort === v ? "is-on" : ""} onClick={() => reset(() => setSort(v))}>{l}</button>
              ))}
            </div>
          </div>

          <div ref={fit.ref} className="cus-body">
            {rows.length === 0 ? (
              <div className="cus-empty">
                <Users size={28} aria-hidden="true" />
                <span>{q ? "Nothing matches." : tab === "new" ? "No one joined in the last 30 days." : tab === "deals" ? "No customer has an open CRM deal." : tab === "missing" ? "Every customer has a phone or email." : "No customers yet."}</span>
                {!q && tab === "all" && <Link href="/dashboard/customers/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add customer</Link>}
              </div>
            ) : fit.measured && (
              <table className="g-table cus-table">
                <thead>
                  <tr>
                    <th>Customer</th><th>Phone</th><th className="cus-col-type">Type</th><th className="cus-col-officer">Account officer</th>
                    <th className="cus-col-deals">Open deals</th><th className="cus-col-act">Last CRM contact</th><th><span className="g-sr-only">CRM</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(from, from + per).map(c => {
                    const x = byId.get(c.id)
                    const tags = x?.tags ?? []
                    const sub = x?.contact_name ? `Contact: ${x.contact_name}` : c.email ?? (isNew(c) ? "New this month" : `Since ${fmtDay(c.createdAt)}`)
                    return (
                      <tr key={c.id} className="cus-row" tabIndex={0} aria-label={`Open ${c.name}`} onClick={() => open(c.id)} onKeyDown={e => { if (e.key === "Enter") open(c.id) }}>
                        <td>
                          <span className="cus-who">
                            <span className="cus-avatar" aria-hidden="true">{initials(c.name)}</span>
                            <span className="cus-two">
                              <strong>{c.name}{x?.ref_code ? <span className="cus-ref"> {x.ref_code}</span> : null}</strong>
                              <small>
                                {tags.slice(0, 2).map(t => <span key={t.name} className="cus-tag"><i style={{ background: t.color }} aria-hidden="true" />{t.name}</span>)}
                                {tags.length > 2 && <span className="cus-tag">+{tags.length - 2}</span>}
                                {sub}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td>{c.phone ? <a className="cus-tel" href={`tel:${c.phone}`} onClick={e => e.stopPropagation()}>{c.phone}</a> : <span className="g-td-muted">—</span>}</td>
                        <td className="cus-col-type">
                          <span className="cus-two">
                            <strong className="is-light">{x?.category ? CATEGORY[x.category] ?? cap(x.category) : "—"}</strong>
                            <small>{x?.account_status && x.account_status !== "Active" ? <span className="cus-status-off">{x.account_status}</span> : x?.account_status ?? ""}</small>
                          </span>
                        </td>
                        <td className="cus-col-officer g-td-muted"><span className="cus-clip">{x?.officer_name ?? "—"}</span></td>
                        <td className="cus-col-deals">
                          {x && x.open_deals > 0
                            ? <span className="cus-two"><strong className="is-light">{x.open_deals}</strong><small>{formatCurrency(x.open_value, x.deal_currency ?? "TZS")}</small></span>
                            : <span className="g-td-muted">—</span>}
                        </td>
                        <td className="cus-col-act">
                          {x?.last_activity_at
                            ? <span className="cus-two"><strong className="is-light">{ACTIVITY[x.last_activity_type ?? ""] ?? cap(x.last_activity_type ?? "Activity")}</strong><small>{ago(x.last_activity_at, now)}</small></span>
                            : <span className="g-td-muted">None yet</span>}
                        </td>
                        <td className="cus-col-crm">
                          {crmUrl && (
                            <a className="cus-crm" href={`${crmUrl}/${c.id}`} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} aria-label={`Open ${c.name} in the CRM`} title="Open in the CRM">
                              <ExternalLink size={14} />
                            </a>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          <footer className="cus-foot">
            <span>
              {rows.length === 0 ? "0 customers" : `${from + 1}–${Math.min(rows.length, from + per)} of ${rows.length.toLocaleString("en-GB")}`}
              {!crm && " · CRM details couldn't be loaded"}
            </span>
            {pages > 1 && (
              <div className="cus-pager">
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
