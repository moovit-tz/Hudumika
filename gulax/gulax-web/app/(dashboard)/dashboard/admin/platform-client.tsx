"use client"

/** Platform desk: how Gulax is doing, who is on it, and which lenders and insurers wait for a licence check. */
import { useCallback, useEffect, useState } from "react"
import { Badge, DeskEmpty, DeskPager, DeskTable, DeskTabs, Two, useSize } from "@/components/market/desk"
import { Popup } from "@/components/market/shelf"
import { BUSINESS_LABEL, BUSINESS_TYPES, type BusinessType } from "@/lib/business"
import { formatDate } from "@/lib/utils"
import "./platform.css"

type Metrics = Record<"product_received" | "product_orders" | "marketplace_orders" | "marketplace_value" | "service_received" | "job_cards" | "loan_applications" | "loans_agreed" | "cover_requests" | "premium_received" | "impersonations", number>
type Waiting = { market: "finance" | "insurance"; id: string; display_name: string; licence_ref: string | null; kind: string; created_at: string }
type Totals = { metrics: Metrics; types: Partial<Record<BusinessType, number>>; waiting: Waiting[] }
type Workspace = { id: string; name: string; slug: string; type: BusinessType | null; orders_30: number; jobs_30: number }
type Tab = "overview" | "workspaces" | "verify"
type Kind = BusinessType | "none" | ""

const PERIODS: [number, string][] = [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last year"]]
const label = (t: BusinessType) => BUSINESS_LABEL[t].name
const tzs = (n: number) => `TZS ${new Intl.NumberFormat("en", n >= 1e6 ? { notation: "compact", maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }).format(n)}`
const many = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`

async function api(path: string, init?: { method: string; body: unknown }) {
  const r = await fetch(`/api/platform-admin/${path}`, init && { method: init.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "That didn't work. Try again.")
  return d
}

export function PlatformClient({ consoleUrl }: { consoleUrl: string }) {
  const [tab, setTab] = useState<Tab>("overview")
  const [days, setDays] = useState(30)
  const [kind, setKind] = useState<Kind>("")
  const [data, setData] = useState<Totals | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(() => api(`metrics?days=${days}`).then(d => { setData(d); setError("") }, e => setError(e.message)), [days])
  useEffect(() => { void load() }, [load])

  return (
    <section className="g-card isx" aria-label="Platform">
      <DeskTabs<Tab> label="Platform" value={tab} onChange={setTab} tabs={[{ v: "overview", l: "Overview" }, { v: "workspaces", l: "Workspaces" }, { v: "verify", l: "Licence checks", n: data?.waiting.length }]}>
        {tab === "overview" && <select className="g-input" aria-label="Period" value={days} onChange={e => setDays(Number(e.target.value))}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
        <a className="g-btn g-btn-outline" href={consoleUrl} target="_blank" rel="noreferrer" title="Sign in as a customer, plans and billing">Staff console</a>
      </DeskTabs>
      {tab === "workspaces" ? <Workspaces kind={kind} setKind={setKind} onChanged={load} />
        : error ? <div className="isx-body"><DeskEmpty art="admin" title="The figures didn't load" text={error}><button type="button" className="g-btn g-btn-outline" onClick={load}>Try again</button></DeskEmpty></div>
        : !data ? <div className="isx-body" aria-busy="true" />
        : tab === "verify" ? <Verify rows={data.waiting} onDone={load} />
        : <Overview data={data} open={k => { setKind(k); setTab("workspaces") }} />}
    </section>
  )
}

function Overview({ data: { metrics: m, types }, open }: { data: Totals; open: (k: BusinessType) => void }) {
  const top = Math.max(1, ...BUSINESS_TYPES.map(t => types[t] ?? 0))
  const figs: [string, string, string][] = [
    ["Shop sales received", tzs(m.product_received), many(m.product_orders, "order")],
    ["Marketplace orders", tzs(m.marketplace_value), many(m.marketplace_orders, "order")],
    ["Garage work received", tzs(m.service_received), many(m.job_cards, "job card")],
    ["Loans agreed", tzs(m.loans_agreed), many(m.loan_applications, "application")],
    ["Insurance premiums", tzs(m.premium_received), many(m.cover_requests, "quote request")],
    ["Staff signed in as a customer", m.impersonations.toLocaleString("en"), "Every time is recorded"],
  ]
  return (
    <div className="isx-body is-pad" role="tabpanel">
      <div className="pfa">
        <div className="pfa-figs">{figs.map(([l, v, s]) => <div key={l} className="pfa-fig"><span>{l}</span><strong title={v}>{v}</strong><small>{s}</small></div>)}</div>
        <div className="pfa-who">
          <h3>Workspaces by business</h3>
          {BUSINESS_TYPES.map(t => (
            <button key={t} type="button" onClick={() => open(t)} title="Show these workspaces">
              <span>{label(t)}</span><b>{types[t] ?? 0}</b><span className="pfa-bar" aria-hidden="true"><i style={{ width: `${((types[t] ?? 0) / top) * 100}%` }} /></span>
            </button>
          ))}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/work-areas/admin.webp" width={400} height={300} alt="" decoding="async" />
        </div>
      </div>
    </div>
  )
}

function Workspaces({ kind, setKind, onChanged }: { kind: Kind; setKind: (k: Kind) => void; onChanged: () => void }) {
  const { ref, h } = useSize()
  const per = Math.min(50, Math.max(1, Math.floor((h - 40) / 60)))
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)
  const [list, setList] = useState<{ workspaces: Workspace[]; total: number } | null>(null)
  const [error, setError] = useState("")
  const [edit, setEdit] = useState<Workspace | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (h === 0) return
    let live = true
    const t = setTimeout(() => {
      const p = new URLSearchParams({ page: String(page + 1), page_size: String(per), ...(q.trim() && { q: q.trim() }), ...(kind && { type: kind }) })
      api(`workspaces?${p}`).then(d => { if (live) { setList(d); setError("") } }, e => { if (live) setError(e.message) })
    }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, page, per, kind, h, again])
  const rows = list?.workspaces ?? [], total = list?.total ?? 0
  return (
    <>
      <div className="mkt-bar">
        <input className="g-input" type="search" placeholder="Workspace name" aria-label="Search workspaces" value={q} onChange={e => { setQ(e.target.value); setPage(0) }} />
        <select className="g-input" aria-label="Kind of business" value={kind} onChange={e => { setKind(e.target.value as Kind); setPage(0) }}>
          <option value="">All businesses</option>{BUSINESS_TYPES.map(t => <option key={t} value={t}>{label(t)}</option>)}<option value="none">Not chosen yet</option>
        </select>
      </div>
      <div ref={ref} className="isx-body" role="tabpanel">
        {error ? <DeskEmpty art="admin" title="The list didn't load" text={error} /> : list && (rows.length === 0 ? <DeskEmpty art="admin" title="No workspace matches" text="Try another name or kind of business." /> : (
          <table className="isx-table">
            <thead><tr><th>Workspace</th><th>Business</th><th className="num isx-col-md">Orders, 30 days</th><th className="num isx-col-md">Jobs, 30 days</th><th className="isx-col-act" aria-label="Change" /></tr></thead>
            <tbody>{rows.slice(0, per).map(w => (
              <tr key={w.id}>
                <td><Two a={w.name} b={w.slug} /></td>
                <td>{w.type ? <span className="isx-clip" style={{ display: "block", color: "var(--g-text)" }} title={label(w.type)}>{label(w.type)}</span> : <span className="g-badge g-badge-gray">Not chosen yet</span>}</td>
                <td className="num isx-col-md">{w.orders_30}</td><td className="num isx-col-md">{w.jobs_30}</td>
                <td className="isx-col-act"><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setEdit(w)} aria-label={`Change the business of ${w.name}`}>Change</button></td>
              </tr>
            ))}</tbody>
          </table>
        ))}
      </div>
      <DeskPager from={page * per + 1} to={Math.min(total, (page + 1) * per)} total={total} page={page} pages={Math.max(1, Math.ceil(total / per))} setPage={setPage} />
      {edit && <ChangeBusiness w={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); setAgain(n => n + 1); onChanged() }} />}
    </>
  )
}

function useSave(run: () => Promise<unknown>, onDone: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return { busy, error, save: async () => { setBusy(true); setError(""); try { await run(); onDone() } catch (e) { setError((e as Error).message); setBusy(false) } } }
}
const Problem = ({ text }: { text: string }) => (text ? <span role="alert" style={{ color: "var(--st-red)" }}>{text}</span> : null)

function ChangeBusiness({ w, onClose, onDone }: { w: Workspace; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState<BusinessType | "">(w.type ?? "")
  const [reason, setReason] = useState("")
  const { busy, error, save } = useSave(() => api(`workspaces/${w.id}/business`, { method: "PUT", body: { business_type: type, reason } }), onDone)
  return (
    <Popup title={w.name} onClose={onClose} foot={<><button type="button" className="g-btn g-btn-ghost" onClick={onClose}>Cancel</button>
      <button type="button" className="g-btn g-btn-primary" disabled={busy || !type || type === w.type || reason.trim().length < 5} onClick={save}>{busy ? "Saving…" : "Change business"}</button></>}>
      <div className="pfa-form">
        <label>Kind of business<select className="g-input" value={type} onChange={e => setType(e.target.value as BusinessType)}>{!w.type && <option value="">Choose</option>}{BUSINESS_TYPES.map(t => <option key={t} value={t}>{label(t)}</option>)}</select></label>
        <label>Reason<textarea className="g-input" rows={2} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} placeholder="Why it is changing" /></label>
        <p className="mkt-tip">Their menu and pages change straight away. Nothing they have recorded is deleted.</p>
        <Problem text={error} />
      </div>
    </Popup>
  )
}

function Verify({ rows, onDone }: { rows: Waiting[]; onDone: () => void }) {
  const [open, setOpen] = useState<Waiting | null>(null)
  return (
    <>
      <DeskTable<Waiting> rows={rows} rowKey={r => r.market + r.id} empty={<DeskEmpty art="admin" title="Nobody is waiting" text="New lenders and insurers appear here before they can publish." />}
        columns={[
          { head: "Name", cell: r => <Two a={r.display_name} b={r.kind.replace(/_/g, " ")} /> },
          { head: "Market", cell: r => <Badge v={[r.market === "finance" ? "Finance" : "Insurance", "g-badge-gray"]} /> },
          { head: "Licence", cls: "isx-col-sm", cell: r => r.licence_ref ?? "None given" },
          { head: "Since", cls: "isx-col-md", cell: r => formatDate(r.created_at) },
          { head: "", cls: "isx-col-act", cell: r => <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(r)} aria-label={`Check ${r.display_name}`}>Check</button> },
        ]} />
      {open && <Check p={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onDone() }} />}
    </>
  )
}

function Check({ p, onClose, onDone }: { p: Waiting; onClose: () => void; onDone: () => void }) {
  const [decision, setDecision] = useState<"verified" | "rejected">("verified")
  const [note, setNote] = useState("")
  const { busy, error, save } = useSave(() => api(`verify/${p.market}/${p.id}`, { method: "POST", body: { decision, note } }), onDone)
  return (
    <Popup title={p.display_name} onClose={onClose} foot={<><button type="button" className="g-btn g-btn-ghost" onClick={onClose}>Cancel</button>
      <button type="button" className="g-btn g-btn-primary" disabled={busy || note.trim().length < 5} onClick={save}>{busy ? "Saving…" : decision === "verified" ? "Approve" : "Refuse"}</button></>}>
      <div className="pfa-form">
        <p className="mkt-tip">Licence: <b style={{ color: "var(--g-text)" }}>{p.licence_ref ?? "none given"}</b>. Check it with the regulator first.</p>
        <label>Decision<select className="g-input" value={decision} onChange={e => setDecision(e.target.value as "verified" | "rejected")}><option value="verified">Approve: they may publish</option><option value="rejected">Refuse: they can&apos;t publish</option></select></label>
        <label>What you checked<textarea className="g-input" rows={2} value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label>
        <Problem text={error} />
      </div>
    </Popup>
  )
}
