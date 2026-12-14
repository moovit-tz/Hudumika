"use client"

/**
 * Reminders: one card that fills the screen, for every industry the workspace serves.
 *  - Service due: maintenance reminders from the due-schedule (any asset: car, generator, boat…).
 *  - Hire returns: hired-out equipment due back or overdue, with one-tap reminders.
 *  - Outbox: every SMS / email / in-app message the workspace sent (service, bookings, hire).
 * Lists page to fit the space; nothing scrolls. Theme tokens only.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { EQUIPMENT_TYPES } from "@/lib/equipment-types"
import {
  AlertTriangle, Bell, CalendarClock, ChevronLeft, ChevronRight, Inbox, Mail, MessageSquare, Play, Plus, RefreshCw, Search, Smartphone, Truck, X,
} from "lucide-react"
import { NewReminderDialog, type ReminderAsset } from "./new/new-reminder-form"
import "./reminders.css"

type Tab = "service" | "hire" | "outbox"
interface ServiceReminder {
  id: string; asset_id: string; asset_name: string; permanent_code: string; industry_key?: string | null
  customer_id: string | null; customer_name: string | null; reminder_kind: string; trigger_reason: string
  channel: string; delivery_state: string; last_error?: string | null; retry_count?: number; created_at: string; asset_service_item_id?: string | null
}
interface Captured { id: string; channel: string; recipient: string; subject: string; body: string; captured_at: string; reminder_id: string | null; action_links?: Record<string, unknown> | null }
interface HireRow {
  id: string; contract_number: string; status: string; agreed_start: string; agreed_end: string; out_at: string | null
  asset_id: string; asset_name: string; permanent_code: string; industry_key?: string | null
  customer_name: string; customer_phone?: string | null; customer_email?: string | null; overdue: boolean
}

const ROW_H = 62
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
const industryLabel = (k?: string | null) => (k ? EQUIPMENT_TYPES.find(t => t.key === k)?.label ?? cap(k) : "Other")
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")
const NOT_SENT = ["failed", "not_sent_no_provider", "not_sent_allowance_used"]
const STATE_LABEL: Record<string, string> = {
  captured_local: "In outbox", delivered: "Delivered", accepted: "Accepted", queued: "Queued", sent: "Sent", suppressed: "Opted out",
  failed: "Failed", not_sent_no_provider: "Not sent: no provider", not_sent_allowance_used: "Not sent: allowance used", evaluated: "Checked", cancelled: "Cancelled",
}
const sourceOf = (c: Captured) => (c.action_links?.source === "hire" ? "hire" : c.reminder_id ? "service" : "booking")

function useFit(rowH: number) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor(h / rowH)) }
}

function hireDue(h: HireRow): { label: string; tone: "due" | "soon" | "ok" } {
  const ms = new Date(h.agreed_end).getTime() - Date.now()
  if (h.status === "reserved") return { label: `Starts ${fmt(h.agreed_start)}`, tone: "ok" }
  if (ms < 0) return { label: `Overdue since ${fmt(h.agreed_end)}`, tone: "due" }
  if (ms < 86_400_000) return { label: `Due back ${fmt(h.agreed_end)}`, tone: "soon" }
  return { label: `Due back ${fmt(h.agreed_end)}`, tone: "ok" }
}

export default function RemindersPage({ assets }: { assets: ReminderAsset[] }) {
  const [reminders, setReminders] = useState<ServiceReminder[] | null>(null)
  const [captured, setCaptured] = useState<Captured[]>([])
  const [hires, setHires] = useState<HireRow[]>([])
  const [tab, setTab] = useState<Tab>("service")
  const [industry, setIndustry] = useState("all")
  const [channel, setChannel] = useState("all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [openMsg, setOpenMsg] = useState<Captured | null>(null)
  const [sending, setSending] = useState(false)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("send") !== "1") return
    setSending(true)
    window.history.replaceState(null, "", window.location.pathname)
  }, [])
  const fit = useFit(ROW_H)

  const load = useCallback(async () => {
    const [r, h] = await Promise.all([
      fetch("/api/gulax-v2/reminders").then(async x => ({ ok: x.ok, d: await x.json().catch(() => ({})) })),
      fetch("/api/hire/contracts").then(async x => ({ ok: x.ok, d: await x.json().catch(() => ({})) })),
    ])
    if (r.ok) { setReminders(r.d.reminders ?? []); setCaptured(r.d.local_comms_capture ?? []) }
    else { setReminders([]); setToast({ text: "Could not load reminders.", err: true }) }
    setHires(h.ok ? (h.d.contracts ?? []).filter((c: HireRow) => c.status === "out" || c.status === "reserved") : [])
  }, [])
  useEffect(() => { void load() }, [load])

  const say = (text: string, err?: boolean) => setToast({ text, err })

  async function post(key: string, url: string, body: unknown = {}) {
    setBusy(key)
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    setBusy(null)
    return { ok: r.ok, d }
  }

  async function runServiceCheck() {
    const { ok, d } = await post("eval", "/api/gulax-v2/reminders/run-evaluation")
    if (!ok) return say(d.error ?? "The due check failed", true)
    say(`Checked ${d.evaluated} due items: ${(d.reminders ?? []).length} reminded, ${d.deduplicated_count ?? 0} already reminded, ${d.suppressed_count ?? 0} opted out${d.failed_count ? `, ${d.failed_count} not sent` : ""}.`)
    await load()
  }
  async function remindAllHires() {
    const { ok, d } = await post("hire-all", "/api/hire/reminders/run", { within_hours: 24 })
    if (!ok) return say(d.error ?? "Couldn't send hire reminders", true)
    say(d.checked === 0 ? "Nothing is due back in the next 24 hours." : `${d.reminded} reminded · ${d.deduplicated} already reminded today${d.no_contact ? ` · ${d.no_contact} with no phone or email` : ""}.`)
    await load()
  }
  async function remindHire(h: HireRow) {
    const { ok, d } = await post(h.id, `/api/hire/contracts/${h.id}/remind`)
    if (!ok) return say(d.error ?? "Couldn't send the reminder", true)
    if (d.deduplicated) say(`${h.contract_number}: already reminded today.`)
    else if (!d.sent?.length) say(`${h.contract_number}: nobody to tell (${(d.skipped ?? []).join("; ")}).`, true)
    else say(`${h.contract_number}: ${d.kind === "overdue" ? "late-return" : "due-back"} reminder sent by ${d.sent.map((s: { channel: string }) => s.channel.toUpperCase()).join(" and ")}.`)
    await load()
  }
  async function retry(r: ServiceReminder) {
    const { ok, d } = await post(r.id, `/api/gulax-v2/reminders/${r.id}/retry`)
    if (!ok) return say(d.error ?? "Retry failed", true)
    say(`Retried: ${STATE_LABEL[d.reminder?.delivery_state] ?? "updated"}.`)
    await load()
  }

  const needle = q.trim().toLowerCase()
  const svc = useMemo(() => (reminders ?? []).filter(r =>
    (industry === "all" || (r.industry_key ?? "other") === industry) &&
    (!needle || `${r.asset_name} ${r.permanent_code} ${r.customer_name ?? ""} ${r.trigger_reason}`.toLowerCase().includes(needle))), [reminders, industry, needle])
  const hire = useMemo(() => hires.filter(h =>
    (industry === "all" || (h.industry_key ?? "other") === industry) &&
    (!needle || `${h.contract_number} ${h.asset_name} ${h.permanent_code} ${h.customer_name}`.toLowerCase().includes(needle)))
    .sort((a, b) => new Date(a.agreed_end).getTime() - new Date(b.agreed_end).getTime()), [hires, industry, needle])
  const outbox = useMemo(() => captured.filter(c =>
    (channel === "all" || c.channel === channel) &&
    (!needle || `${c.recipient} ${c.subject} ${c.body}`.toLowerCase().includes(needle))), [captured, channel, needle])

  const industries = useMemo(() => {
    const keys = new Set<string>()
    for (const r of reminders ?? []) keys.add(r.industry_key ?? "other")
    for (const h of hires) keys.add(h.industry_key ?? "other")
    return [...keys].sort((a, b) => industryLabel(a).localeCompare(industryLabel(b)))
  }, [reminders, hires])

  const list: unknown[] = tab === "service" ? svc : tab === "hire" ? hire : outbox
  const pages = Math.max(1, Math.ceil(list.length / fit.rows))
  const pg = Math.min(page, pages - 1)
  const slice = <T,>(xs: T[]) => xs.slice(pg * fit.rows, pg * fit.rows + fit.rows)
  const reset = (fn: () => void) => { fn(); setPage(0) }

  const overdue = hires.filter(h => h.status === "out" && new Date(h.agreed_end).getTime() < Date.now()).length
  const dueSoon = hires.filter(h => h.status === "out" && hireDue(h).tone === "soon").length
  const notSent = (reminders ?? []).filter(r => NOT_SENT.includes(r.delivery_state)).length
  const today = new Date().toDateString()
  const sentToday = captured.filter(c => new Date(c.captured_at).toDateString() === today).length

  const TABS: Array<[Tab, string, number, React.ReactNode]> = [
    ["service", "Service due", svc.length, <CalendarClock key="s" size={14} />],
    ["hire", "Hire returns", hire.length, <Truck key="h" size={14} />],
    ["outbox", "Outbox", outbox.length, <Inbox key="o" size={14} />],
  ]

  return (
    <>
      <Header title="Reminders" />
      <main className="g-main rmx-main">
        <section className="g-card rmx">
          <div className="rmx-stats">
            <button type="button" className="rmx-stat" onClick={() => reset(() => setTab("service"))}>
              <span className="rmx-stat-ic"><CalendarClock size={17} /></span><span><strong>{(reminders ?? []).length}</strong><small>Service reminders</small></span>
            </button>
            <button type="button" className={`rmx-stat${overdue ? " is-warn" : ""}`} onClick={() => reset(() => setTab("hire"))}>
              <span className="rmx-stat-ic"><AlertTriangle size={17} /></span><span><strong>{overdue}</strong><small>Hires overdue{dueSoon ? ` · ${dueSoon} due today` : ""}</small></span>
            </button>
            <button type="button" className="rmx-stat" onClick={() => reset(() => setTab("outbox"))}>
              <span className="rmx-stat-ic"><Inbox size={17} /></span><span><strong>{sentToday}</strong><small>Messages today</small></span>
            </button>
            <button type="button" className={`rmx-stat${notSent ? " is-warn" : ""}`} onClick={() => reset(() => setTab("service"))}>
              <span className="rmx-stat-ic"><X size={17} /></span><span><strong>{notSent}</strong><small>Not sent</small></span>
            </button>
          </div>

          <div className="rmx-bar">
            <div className="rmx-tabs" role="tablist" aria-label="Reminders">
              {TABS.map(([t, l, n, ic]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => reset(() => setTab(t))}>
                  {ic} {l} <span className="rmx-count">{n}</span>
                </button>
              ))}
            </div>
            <label className="rmx-search">
              <Search size={15} aria-hidden="true" />
              <input value={q} onChange={e => reset(() => setQ(e.target.value))} placeholder="Search asset, customer, message" aria-label="Search reminders" />
              {q && <button type="button" onClick={() => reset(() => setQ(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {tab === "outbox" ? (
              <select className="g-input rmx-select" aria-label="Channel" value={channel} onChange={e => reset(() => setChannel(e.target.value))}>
                <option value="all">All channels</option><option value="sms">SMS</option><option value="email">Email</option><option value="in_app">In the app</option><option value="whatsapp">WhatsApp</option>
              </select>
            ) : (
              <select className="g-input rmx-select" aria-label="Industry" value={industry} onChange={e => reset(() => setIndustry(e.target.value))}>
                <option value="all">All industries</option>
                {industries.map(k => <option key={k} value={k}>{industryLabel(k)}</option>)}
              </select>
            )}
            <div className="rmx-acts">
              {tab === "service" && (
                <>
                  <button type="button" className="g-btn g-btn-sm g-btn-outline" aria-haspopup="dialog" onClick={() => setSending(true)}><Plus size={14} /> Send a reminder</button>
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy === "eval"} onClick={runServiceCheck}><Play size={14} /> {busy === "eval" ? "Checking…" : "Run due check"}</button>
                </>
              )}
              {tab === "hire" && (
                <>
                  <Link href="/dashboard/hire" className="g-btn g-btn-sm g-btn-outline">Open Hire</Link>
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy === "hire-all"} onClick={remindAllHires}><Bell size={14} /> {busy === "hire-all" ? "Sending…" : "Remind all due"}</button>
                </>
              )}
            </div>
          </div>

          <div className="rmx-list" ref={fit.ref}>
            {tab === "service" && slice(svc).map(r => (
              <div key={r.id} className="rmx-row">
                <span className={`rmx-ic${r.reminder_kind === "overdue" ? " is-warn" : ""}`}><CalendarClock size={15} /></span>
                <span className="rmx-two">
                  <strong>{r.trigger_reason}</strong>
                  <small>
                    <Link href={`/dashboard/assets/${r.asset_id}`}>{r.asset_name}</Link> · {industryLabel(r.industry_key)}
                    {r.customer_name ? <> · {r.customer_id ? <Link href={`/dashboard/customers/${r.customer_id}`}>{r.customer_name}</Link> : r.customer_name}</> : null}
                  </small>
                </span>
                <span className="rmx-meta">
                  <span className="g-badge">{cap(r.reminder_kind)}</span>
                  <small title={r.last_error ?? undefined}>{r.channel === "in_app" ? "In the app" : r.channel.toUpperCase()} · <span className={NOT_SENT.includes(r.delivery_state) ? "rmx-bad" : ""}>{STATE_LABEL[r.delivery_state] ?? cap(r.delivery_state)}</span></small>
                </span>
                <span className="rmx-row-acts">
                  {NOT_SENT.includes(r.delivery_state) && (
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={busy === r.id} onClick={() => retry(r)} aria-label={`Retry reminder for ${r.asset_name}`}><RefreshCw size={13} /></button>
                  )}
                  <Link className="g-btn g-btn-sm g-btn-outline"
                    href={`/dashboard/bookings?action=new&customerId=${r.customer_id ?? ""}&assetId=${r.asset_id}&reminderId=${r.id}&serviceItemId=${r.asset_service_item_id ?? ""}&task=${encodeURIComponent(r.trigger_reason ?? "")}`}>
                    Book
                  </Link>
                </span>
              </div>
            ))}

            {tab === "hire" && slice(hire).map(h => {
              const due = hireDue(h)
              return (
                <div key={h.id} className="rmx-row">
                  <span className={`rmx-ic${due.tone === "due" ? " is-warn" : due.tone === "soon" ? " is-soon" : ""}`}><Truck size={15} /></span>
                  <span className="rmx-two">
                    <strong><Link href={`/dashboard/hire/${h.id}`}>{h.contract_number}</Link> · {h.asset_name}</strong>
                    <small>{h.customer_name} · {industryLabel(h.industry_key)}{h.customer_phone ? ` · ${h.customer_phone}` : ""}</small>
                  </span>
                  <span className="rmx-meta">
                    <span className={`g-badge${due.tone === "due" ? " g-badge-red" : ""}`}>{h.status === "out" ? (due.tone === "due" ? "Overdue" : "Out") : "Reserved"}</span>
                    <small className={due.tone === "due" ? "rmx-bad" : ""}>{due.label}</small>
                  </span>
                  <span className="rmx-row-acts">
                    {h.status === "out" && (
                      <button type="button" className="g-btn g-btn-sm g-btn-outline" disabled={busy === h.id} onClick={() => remindHire(h)}><Bell size={13} /> {busy === h.id ? "Sending…" : "Remind"}</button>
                    )}
                  </span>
                </div>
              )
            })}

            {tab === "outbox" && slice(outbox).map(c => (
              <button key={c.id} type="button" className="rmx-row is-btn" onClick={() => setOpenMsg(c)}>
                <span className="rmx-ic">{c.channel === "email" ? <Mail size={15} /> : c.channel === "sms" ? <Smartphone size={15} /> : <MessageSquare size={15} />}</span>
                <span className="rmx-two">
                  <strong>{c.subject}</strong>
                  <small>{c.body}</small>
                </span>
                <span className="rmx-meta">
                  <span className="g-badge">{cap(sourceOf(c))}</span>
                  <small>{c.channel === "in_app" ? "In the app" : c.channel.toUpperCase()} to {c.recipient} · {fmt(c.captured_at)}</small>
                </span>
              </button>
            ))}

            {reminders !== null && list.length === 0 && (
              <div className="rmx-empty">
                <span className="rmx-empty-art" aria-hidden="true">{tab === "hire" ? <Truck size={40} /> : tab === "outbox" ? <Inbox size={40} /> : <Bell size={40} />}</span>
                <strong>{tab === "service" ? "No service reminders" : tab === "hire" ? "Nothing out on hire" : "No messages yet"}</strong>
                <span>
                  {tab === "service" ? "Run the due check to remind owners whose machines are due for service, in any industry."
                    : tab === "hire" ? "Hired-out equipment shows here with its return time, so you can remind the customer before it is late."
                      : "Every SMS, email and in-app message the workshop sends is kept here."}
                </span>
              </div>
            )}
            {reminders === null && <div className="rmx-empty"><span>Loading…</span></div>}
          </div>

          <div className="rmx-foot">
            <span>{tab === "outbox" ? "No SMS or email service is connected yet: messages wait here exactly as they would be sent." : `${list.length} ${tab === "hire" ? "hire" : "reminder"}${list.length === 1 ? "" : "s"}`}</span>
            {pages > 1 && (
              <div className="rmx-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg <= 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
              </div>
            )}
          </div>

          {toast && (
            <div className={`rmx-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
              <span>{toast.text}</span>
              <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
            </div>
          )}
        </section>
      </main>

      {sending && (
        <NewReminderDialog assets={assets} onClose={() => setSending(false)}
          onSent={state => { setSending(false); say(`Reminder saved: ${STATE_LABEL[state] ?? "sent"}.`); setTab("service"); void load() }} />
      )}
      {openMsg && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setOpenMsg(null) }}>
          <div className="g-modal rmx-modal" role="dialog" aria-modal="true" aria-label={openMsg.subject}>
            <div className="g-modal-header">
              <div className="g-modal-title">{openMsg.channel === "email" ? <Mail size={16} /> : <Smartphone size={16} />} {openMsg.subject}</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpenMsg(null)} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body">
              <dl className="rmx-dl">
                <div><dt>Channel</dt><dd>{openMsg.channel === "in_app" ? "In the app" : openMsg.channel.toUpperCase()}</dd></div>
                <div><dt>To</dt><dd>{openMsg.recipient}</dd></div>
                <div><dt>When</dt><dd>{fmt(openMsg.captured_at)}</dd></div>
                <div><dt>About</dt><dd>{cap(sourceOf(openMsg))}{typeof openMsg.action_links?.contract_number === "string" ? ` · ${openMsg.action_links.contract_number}` : ""}</dd></div>
              </dl>
              <pre className="rmx-body">{openMsg.body}</pre>
              <p className="g-td-sm" style={{ margin: 0 }}>Kept in the outbox. No SMS or email service is connected, so this was not delivered to the customer&apos;s phone or inbox.</p>
            </div>
            <div className="g-modal-footer">
              {typeof openMsg.action_links?.contract_id === "string" && <Link href={`/dashboard/hire/${openMsg.action_links.contract_id}`} className="g-btn g-btn-outline g-btn-sm">Open hire</Link>}
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setOpenMsg(null)}>Close</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  )
}
