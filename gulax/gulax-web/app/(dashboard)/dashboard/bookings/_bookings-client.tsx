"use client"

/**
 * Bookings (/dashboard/bookings): the workshop's booking desk.
 * One card filling the screen: figures · tabs + search · list paged to fit · pager.
 * A booking opens in a popup (Details · Messages · History) with its desk actions:
 * assign a technician, reschedule, record the customer's answer to an estimate, cancel.
 * "New booking" is a four-step popup: Customer → Work → When & where → Extras & check.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import { IndustryTag } from "@/components/industry/industry-select"
import { useIndustry } from "@/lib/industry-context"
import { unitWords } from "@/lib/units"
import { NumberInput } from "@/components/ui/number-input"
import { formatCurrency } from "@/lib/utils"
import {
  AlertTriangle, Bell, CalendarClock, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, History,
  ClipboardList, Phone, Play, Plus, Search, Sun, UserCheck, UserX, X,
} from "lucide-react"
import { IssueServiceCard } from "@/components/service-card/service-card"
import "./bookings.css"

interface AssistedContext {
  tenant_id: string
  customers: Array<{ id: string; name: string; phone: string | null; email: string | null }>
  assets: Array<{ id: string; name: string; permanent_code: string; registration_or_hull: string | null; industry_key: string; owner_customer_id: string | null }>
  components: Array<{ id: string; component_name: string; position_code: string | null; serial_number: string | null }>
  due_items: Array<{ id: string; title: string; task_code: string; status: string; next_due_at: string | null; next_due_meter: number | null; component_scope: string | null }>
  open_bookings: Array<{ id: string; booking_number: string; status: string; preferred_date: string | null; primary_service_item_id: string | null; acting_staff_name: string | null; booking_channel: string | null }>
  fleet_approvers: Array<{ fleet_rep_user_id: string; approver_name: string; approver_email: string; approver_role: string }>
  industries: Array<{ industry_key: string; display_name: string }>
  branches: Array<{ id: string; code: string; name: string }>
  providers: Array<{ id: string; name: string; email: string; role: string; profile_type: string | null }>
  services: Array<{ id: string; service_code: string; category: string; name: string; default_price: number; currency: string; unit_label: string }>
  compatible_parts: Array<{ id: string; sku: string; name: string; serial_number: string | null; stock_quantity: number; sale_price: number; currency: string }>
  eligible_rentals: Array<{ id: string; sku: string; name: string; serial_number: string | null; rental_daily_rate: number; deposit_amount: number; currency: string }>
}

interface BookingRow {
  id: string
  booking_number: string
  customer_id: string
  customer_name?: string
  customer_phone?: string | null
  asset_id: string
  asset_name?: string
  permanent_code?: string
  registration_or_hull?: string | null
  industry_key: string
  status: string
  preferred_date: string | null
  slot_end_at: string | null
  booking_channel?: string
  acting_staff_role?: string | null
  acting_staff_name?: string | null
  service_location_type?: string
  branch_name?: string | null
  mobile_site_address?: string | null
  assigned_provider_id?: string | null
  assigned_provider_name?: string | null
  service_contact_name?: string | null
  service_contact_phone?: string | null
  financial_approver_name?: string | null
  approval_state?: string
  customer_estimate_total: number
  currency: string
  customer_instructions?: string | null
  staff_only_notes?: string | null
  requested_tasks?: Array<{ title: string; service_item_id?: string }>
  asset_meter?: number | string | null
  asset_meter_unit?: string | null
  reserved_parts?: Array<{ name: string; quantity: number }>
  reserved_rentals?: Array<{ name: string; daily_rate: number }>
  notification_log?: Array<{ recipient_kind: string; channel: string; delivery_state: string; recipient_label: string }>
}

interface AuditEntry {
  id: string; action: string; actor_role: string; actor_name: string | null; actor_scope: string
  channel: string | null; reason: string | null; created_at: string
}

const CHANNEL_LABEL: Record<string, string> = {
  customer_self_service: "Self-service", reminder_link: "Reminder link", phone: "Phone call",
  walk_in: "Walk-in", workshop_admin: "Workshop desk", platform_support: "Platform support",
}
const CLOSED = ["completed", "partially_completed", "cancelled", "declined"]
const ASSIGNABLE = ["requested", "assigned", "accepted", "rescheduled"]
const RESCHEDULABLE = ["requested", "assigned", "accepted", "rescheduled", "estimated", "approved"]
const CANCELLABLE = ["requested", "assigned", "accepted", "in_inspection", "estimated", "approved", "rescheduled"]
const STATUS_BADGE: Record<string, string> = {
  requested: "g-badge-yellow", assigned: "g-badge-blue", accepted: "g-badge-blue", in_inspection: "g-badge-blue",
  estimated: "g-badge-orange", approved: "g-badge-blue", in_progress: "g-badge-blue", rescheduled: "g-badge-yellow",
  completed: "g-badge-gray", partially_completed: "g-badge-gray", cancelled: "g-badge-red", declined: "g-badge-red",
}

type Tab = "today" | "upcoming" | "action" | "closed" | "all"
const ROW_H = 60
const HEAD_H = 40
const DAY = 86_400_000
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
const fmtWhen = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "No time set")
const fmtTime = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime() }

function defaultLocalDatetime() {
  const d = new Date(Date.now() + DAY)
  d.setMinutes(0, 0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
const toLocalInput = (iso: string | null) => {
  if (!iso) return defaultLocalDatetime()
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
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

function Modal({ title, onClose, children, footer, wide, tabs, fixed }: {
  title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; tabs?: React.ReactNode; fixed?: boolean
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])
  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal bkx-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Booking"}>
        <div className="g-modal-header">
          <div className="g-modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        {tabs}
        <div className={`bkx-modal-body${fixed ? " is-fixed" : ""}`}>{children}</div>
        {footer && <div className="g-modal-footer">{footer}</div>}
      </div>
    </div>
  )
}

export default function BookingsClient() {
  const sp = useSearchParams()
  const initNew = sp.get("action") === "new" || Boolean(sp.get("customerId") || sp.get("assetId") || sp.get("reminderId") || sp.get("serviceItemId"))

  const [bookings, setBookings] = useState<BookingRow[] | null>(null)
  const [loadErr, setLoadErr] = useState("")
  const [tab, setTab] = useState<Tab>("today")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(initNew)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const fit = useFitRows()

  const load = useCallback(async () => {
    const res = await fetch("/api/gulax-v2/bookings")
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setLoadErr(d.error || "Could not load bookings"); setBookings(prev => prev ?? []); return }
    setLoadErr(""); setBookings(d.bookings ?? [])
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4500)
    return () => clearTimeout(t)
  }, [toast])

  const today = startOfToday()
  const tomorrow = today + DAY
  const info = useCallback((b: BookingRow) => {
    const t = b.preferred_date ? new Date(b.preferred_date).getTime() : null
    const closed = CLOSED.includes(b.status)
    return {
      closed,
      isToday: !closed && t !== null && t >= today && t < tomorrow,
      upcoming: !closed && t !== null && t >= tomorrow,
      late: !closed && t !== null && t < today,
      unassigned: !closed && !b.assigned_provider_name,
      waiting: b.status === "estimated",
    }
  }, [today, tomorrow])

  const { active: industry } = useIndustry()
  const all = useMemo(() => (bookings ?? []).filter(b => !industry || b.industry_key === industry), [bookings, industry])
  const counts = useMemo(() => {
    const c = { today: 0, upcoming: 0, action: 0, closed: 0, all: all.length, unassigned: 0, waiting: 0, late: 0 }
    for (const b of all) {
      const i = info(b)
      if (i.isToday) c.today++
      if (i.upcoming) c.upcoming++
      if (i.closed) c.closed++
      if (i.unassigned) c.unassigned++
      if (i.waiting) c.waiting++
      if (i.late) c.late++
      if (i.unassigned || i.waiting || i.late || b.status === "requested") c.action++
    }
    return c
  }, [all, info])

  const q = search.trim().toLowerCase()
  const rows = useMemo(() => {
    const list = all.filter(b => {
      const i = info(b)
      if (tab === "today" && !i.isToday) return false
      if (tab === "upcoming" && !i.upcoming) return false
      if (tab === "closed" && !i.closed) return false
      if (tab === "action" && !(i.unassigned || i.waiting || i.late || b.status === "requested")) return false
      if (!q) return true
      return [b.booking_number, b.customer_name, b.customer_phone, b.asset_name, b.registration_or_hull, b.assigned_provider_name, b.acting_staff_name]
        .some(v => (v ?? "").toLowerCase().includes(q))
    })
    const ts = (b: BookingRow) => (b.preferred_date ? new Date(b.preferred_date).getTime() : Number.MAX_SAFE_INTEGER)
    return tab === "closed" || tab === "all" ? list.sort((a, b) => ts(b) - ts(a)) : list.sort((a, b) => ts(a) - ts(b))
  }, [all, tab, q, info])

  const per = fit.rows
  const pages = Math.max(1, Math.ceil(rows.length / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const reset = (fn: () => void) => { fn(); setPage(0) }

  const TABS: { v: Tab; l: string; n: number }[] = [
    { v: "today", l: "Today", n: counts.today },
    { v: "upcoming", l: "Upcoming", n: counts.upcoming },
    { v: "action", l: "Needs action", n: counts.action },
    { v: "closed", l: "Closed", n: counts.closed },
    { v: "all", l: "All", n: counts.all },
  ]
  const open = openId ? (bookings ?? []).find(b => b.id === openId) ?? null : null
  const notify = async (text: string, err?: boolean) => { setToast({ text, err }); if (!err) await load() }

  return (
    <>
      <Header
        title="Bookings"
        actions={<button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> New booking</button>}
      />
      <main className="g-main bkx-main">
        <section className="g-card bkx" aria-label="Bookings">
          <div className="bkx-stats">
            <button type="button" className="bkx-stat" onClick={() => reset(() => setTab("today"))}>
              <span className="bkx-stat-ic"><Sun size={16} /></span><span><strong>{counts.today}</strong><small>Booked for today</small></span>
            </button>
            <button type="button" className={`bkx-stat${counts.unassigned ? " is-warn" : ""}`} onClick={() => reset(() => setTab("action"))}>
              <span className="bkx-stat-ic"><UserX size={16} /></span><span><strong>{counts.unassigned}</strong><small>No technician yet</small></span>
            </button>
            <button type="button" className={`bkx-stat${counts.waiting ? " is-warn" : ""}`} onClick={() => reset(() => setTab("action"))}>
              <span className="bkx-stat-ic"><Clock size={16} /></span><span><strong>{counts.waiting}</strong><small>Waiting on customer</small></span>
            </button>
            <button type="button" className={`bkx-stat${counts.late ? " is-warn" : ""}`} onClick={() => reset(() => setTab("action"))}>
              <span className="bkx-stat-ic"><AlertTriangle size={16} /></span><span><strong>{counts.late}</strong><small>Past their time</small></span>
            </button>
          </div>

          <div className="bkx-toolbar">
            <div className="bkx-seg" role="tablist" aria-label="View">
              {TABS.map(t => (
                <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => reset(() => setTab(t.v))}>
                  {t.l}<span className="bkx-count">{t.n}</span>
                </button>
              ))}
            </div>
            <label className="bkx-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))} placeholder="Search booking, customer, phone, vehicle or technician" aria-label="Search bookings" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
          </div>

          <div ref={fit.ref} className="bkx-body">
            {bookings === null ? (
              <div className="bkx-empty"><span>Loading bookings…</span></div>
            ) : rows.length === 0 ? (
              <div className="bkx-empty">
                <CalendarClock size={28} aria-hidden="true" />
                <span>{loadErr || (q ? "Nothing matches."
                  : tab === "today" ? "Nothing booked for today."
                  : tab === "upcoming" ? "Nothing booked ahead."
                  : tab === "action" ? "Nothing needs you right now."
                  : tab === "closed" ? "No closed bookings yet." : "No bookings yet.")}</span>
                {!q && !loadErr && (tab === "today" || tab === "all") && (
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> New booking</button>
                )}
              </div>
            ) : fit.measured && (
              <table className="g-table bkx-table">
                <thead>
                  <tr><th>Booking</th><th className="bkx-col-cust">Customer</th><th className="bkx-col-asset">Vehicle / asset</th><th>When</th><th className="bkx-col-tech">Technician</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {rows.slice(from, from + per).map(b => {
                    const i = info(b)
                    const tasks = (b.requested_tasks ?? []).map(t => t.title).join(", ")
                    return (
                      <tr key={b.id} className="bkx-row" tabIndex={0} aria-label={`Open booking ${b.booking_number}`}
                        onClick={() => setOpenId(b.id)} onKeyDown={e => { if (e.key === "Enter") setOpenId(b.id) }}>
                        <td><span className="bkx-two"><strong className="g-mono">{b.booking_number}</strong><small>{CHANNEL_LABEL[b.booking_channel ?? ""] ?? cap(b.booking_channel ?? "Booking")}</small></span></td>
                        <td className="bkx-col-cust"><span className="bkx-two"><strong className="is-light">{b.customer_name ?? "—"}</strong><small>{b.service_contact_name ? `Contact: ${b.service_contact_name}` : b.customer_phone ?? ""}</small></span></td>
                        <td className="bkx-col-asset"><span className="bkx-two"><strong className="is-light">{b.asset_name ?? "—"}</strong><small>{[b.registration_or_hull ?? b.permanent_code, tasks].filter(Boolean).join(" · ")}</small> <IndustryTag industry={b.industry_key} /></span></td>
                        <td>
                          <span className="bkx-two">
                            <strong className={i.late ? "bkx-late" : "is-light"}>{b.preferred_date ? (i.isToday ? `Today ${fmtTime(b.preferred_date)}` : fmtWhen(b.preferred_date)) : "No time set"}</strong>
                            <small>{i.late ? "Past its time · " : ""}{b.service_location_type === "mobile_site" ? "At customer's site" : b.branch_name ?? "Workshop"}</small>
                          </span>
                        </td>
                        <td className="bkx-col-tech">{b.assigned_provider_name ? <span className="is-light">{b.assigned_provider_name}</span> : <span className="bkx-none">Not assigned</span>}</td>
                        <td><span className={`g-badge ${STATUS_BADGE[b.status] ?? "g-badge-gray"}`}>{b.status === "estimated" ? "Estimate sent" : cap(b.status)}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {toast && (
              <div className={`bkx-toast${toast.err ? " is-err" : ""}`} role="status">
                <span>{toast.text}</span>
                <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
          </div>

          <footer className="bkx-foot">
            <span>{rows.length === 0 ? "0 bookings" : `${from + 1}–${Math.min(rows.length, from + per)} of ${rows.length}`}</span>
            {pages > 1 && (
              <div className="bkx-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {open && <BookingPopup b={open} onClose={() => setOpenId(null)} notify={notify} />}
      {createOpen && (
        <NewBooking
          sp={sp}
          onClose={() => setCreateOpen(false)}
          onCreated={async (num) => { setToast({ text: `Booking ${num} created.` }); await load() }}
        />
      )}
    </>
  )
}

/* ── One booking ─────────────────────────────────────────────────────────── */

type Panel = "none" | "assign" | "reschedule" | "cancel"

function BookingPopup({ b, onClose, notify }: { b: BookingRow; onClose: () => void; notify: (text: string, err?: boolean) => Promise<void> }) {
  const [view, setView] = useState<"details" | "messages" | "history">("details")
  const [panel, setPanel] = useState<Panel>("none")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [audit, setAudit] = useState<AuditEntry[] | null>(null)
  const [providers, setProviders] = useState<AssistedContext["providers"] | null>(null)
  const [providerId, setProviderId] = useState(b.assigned_provider_id ?? "")
  const [at, setAt] = useState(() => toLocalInput(b.preferred_date))
  const [reason, setReason] = useState("")
  const [issuing, setIssuing] = useState(false)

  useEffect(() => {
    if (view !== "history" || audit) return
    fetch(`/api/gulax-v2/bookings/${b.id}/audit`).then(async r => {
      const d = await r.json().catch(() => ({}))
      if (r.ok) setAudit(d.audit ?? []); else { setAudit([]); setErr(d.error || "Could not load the history") }
    })
  }, [view, audit, b.id])

  useEffect(() => {
    if (panel !== "assign" || providers) return
    fetch(`/api/gulax-v2/bookings/assisted-context?customer_id=${encodeURIComponent(b.customer_id)}`).then(async r => {
      const d = await r.json().catch(() => ({}))
      setProviders(r.ok ? (d.providers ?? []) : [])
      if (!r.ok) setErr(d.error || "Could not load technicians")
    })
  }, [panel, providers, b.customer_id])

  async function act(action: string, extra: Record<string, unknown>, done: string) {
    setBusy(true); setErr("")
    const res = await fetch(`/api/gulax-v2/bookings/${b.id}/transition`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setErr(d.error || "That didn't work"); return }
    await notify(done)
    onClose()
  }

  function submitPanel(e: React.FormEvent) {
    e.preventDefault()
    if (panel === "assign") {
      if (!providerId) { setErr("Choose a technician."); return }
      const name = providers?.find(p => p.id === providerId)?.name ?? "the technician"
      void act("assign", { assigned_provider_id: providerId }, `${b.booking_number} assigned to ${name}.`)
    } else if (panel === "reschedule") {
      if (!at) { setErr("Choose the new time."); return }
      const start = new Date(at)
      const length = b.preferred_date && b.slot_end_at ? new Date(b.slot_end_at).getTime() - new Date(b.preferred_date).getTime() : 60 * 60_000
      void act("reschedule", {
        preferred_date: start.toISOString(), slot_end_at: new Date(start.getTime() + Math.max(length, 15 * 60_000)).toISOString(),
        reason: reason.trim() || "Moved by the workshop",
      }, `${b.booking_number} moved to ${fmtWhen(start.toISOString())}.`)
    } else if (panel === "cancel") {
      if (!reason.trim()) { setErr("Say why it's being cancelled."); return }
      void act("cancel", { reason: reason.trim() }, `${b.booking_number} cancelled. Reserved parts and equipment were released.`)
    }
  }

  const tasks = b.requested_tasks ?? []
  const where = b.service_location_type === "mobile_site" ? `At customer's site · ${b.mobile_site_address ?? ""}` : b.branch_name ?? "Workshop"
  const notes = b.notification_log ?? []

  const footer = panel !== "none" ? (
    <>
      <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setPanel("none"); setErr("") }} disabled={busy}>Back</button>
      <button type="submit" form="bkx-panel-form" className={`g-btn g-btn-sm ${panel === "cancel" ? "g-btn-danger" : "g-btn-primary"}`} disabled={busy}>
        {busy ? "Saving…" : panel === "assign" ? "Assign" : panel === "reschedule" ? "Move booking" : "Cancel booking"}
      </button>
    </>
  ) : (
    <>
      <div className="bkx-foot-left">
        {CANCELLABLE.includes(b.status) && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setPanel("cancel"); setReason(""); setView("details") }}>Cancel booking</button>}
      </div>
      {b.status === "estimated" && (
        <>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => act("decline_estimate", { reason: "Customer declined" }, `${b.booking_number}: customer declined the estimate.`)}>Customer declined</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => act("approve_estimate", {}, `${b.booking_number}: estimate approved.`)}><Check size={14} /> Customer approved</button>
        </>
      )}
      {["assigned", "rescheduled"].includes(b.status) && b.assigned_provider_id && (
        <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => act("accept", {}, `${b.booking_number}: accepted for ${b.assigned_provider_name ?? "the technician"}.`)}><Check size={14} /> Accept job</button>
      )}
      {["accepted", "in_inspection", "approved"].includes(b.status) && (
        <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => act("start_work", {}, `${b.booking_number}: work started.`)}><Play size={14} /> Start work</button>
      )}
      {b.status === "in_progress" && (
        <>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => act("partial_complete", {}, `${b.booking_number}: signed off as partly done.`)}>Partly done</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => act("complete", {}, `${b.booking_number}: work signed off.`)}><CheckCircle2 size={14} /> Sign off</button>
        </>
      )}
      {["completed", "partially_completed"].includes(b.status) && (
        <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => { setErr(""); setIssuing(true) }}><ClipboardList size={14} /> Issue service card</button>
      )}
      {RESCHEDULABLE.includes(b.status) && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setPanel("reschedule"); setReason(""); setView("details") }}><Clock size={14} /> Reschedule</button>}
      {ASSIGNABLE.includes(b.status) && (
        <button type="button" className={`g-btn g-btn-sm ${b.assigned_provider_name ? "g-btn-outline" : "g-btn-primary"}`} onClick={() => { setPanel("assign"); setView("details") }}>
          <UserCheck size={14} /> {b.assigned_provider_name ? "Change technician" : "Assign technician"}
        </button>
      )}
    </>
  )

  return (
    <Modal
      title={<>{b.booking_number}<span className={`g-badge ${STATUS_BADGE[b.status] ?? "g-badge-gray"}`}>{b.status === "estimated" ? "Estimate sent" : cap(b.status)}</span></>}
      onClose={onClose}
      fixed
      tabs={panel === "none" ? (
        <div className="bkx-tabs" role="tablist" aria-label="Booking">
          {([["details", "Details"], ["messages", `Messages${notes.length ? ` (${notes.length})` : ""}`], ["history", "History"]] as const).map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "is-on" : ""} onClick={() => setView(v)}>{l}</button>
          ))}
        </div>
      ) : undefined}
      footer={footer}
    >
      {panel !== "none" ? (
        <form id="bkx-panel-form" onSubmit={submitPanel} className="bkx-panel">
          {panel === "assign" && (
            <>
              <div className="bkx-panel-title">Who does this job?</div>
              {providers === null ? <span className="g-td-muted">Loading technicians…</span> : providers.length === 0 ? (
                <span className="g-td-muted">No technicians or fundis in this workspace yet. Add them under Team.</span>
              ) : (
                <div className="bkx-picks" role="radiogroup" aria-label="Technician">
                  {providers.map(p => (
                    <button key={p.id} type="button" role="radio" aria-checked={providerId === p.id} className={`bkx-pick${providerId === p.id ? " is-on" : ""}`} onClick={() => setProviderId(p.id)}>
                      <span><strong>{p.name}</strong><small>{cap(p.profile_type ?? p.role.toLowerCase())}</small></span>
                      <span className="bkx-pick-tick"><Check size={13} /></span>
                    </button>
                  ))}
                </div>
              )}
              <span className="g-td-muted" style={{ fontSize: 12.5 }}>They get a notice, and the job shows in their My work. A clash with another of their bookings is refused.</span>
            </>
          )}
          {panel === "reschedule" && (
            <>
              <div className="bkx-panel-title">Move {b.booking_number}</div>
              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="bkx-rs-at">New time</label>
                <input id="bkx-rs-at" type="datetime-local" className="g-input" required value={at} onChange={e => setAt(e.target.value)} />
              </div>
              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="bkx-rs-why">Why (optional)</label>
                <input id="bkx-rs-why" className="g-input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Customer asked to move it" />
              </div>
              <span className="g-td-muted" style={{ fontSize: 12.5 }}>The customer is told about the new time.</span>
            </>
          )}
          {panel === "cancel" && (
            <>
              <div className="bkx-panel-title">Cancel {b.booking_number}?</div>
              <span className="g-td-muted" style={{ fontSize: 13 }}>Reserved parts and equipment are released, the customer is told, and any maintenance it was for stays due.</span>
              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="bkx-cn-why">Why it&apos;s cancelled</label>
                <input id="bkx-cn-why" className="g-input" required value={reason} onChange={e => setReason(e.target.value)} placeholder="Customer cancelled by phone" autoFocus />
              </div>
            </>
          )}
        </form>
      ) : view === "details" ? (
        <dl className="bkx-facts">
          <div><dt>Customer</dt><dd><Link href={`/dashboard/customers/${b.customer_id}`}>{b.customer_name ?? "Customer"}</Link>{b.customer_phone ? <> · <a href={`tel:${b.customer_phone}`}>{b.customer_phone}</a></> : null}</dd></div>
          <div><dt>{unitWords(b.industry_key).One}</dt><dd><Link href={`/dashboard/assets/${b.asset_id}`}>{b.asset_name ?? "Asset"}</Link> <span className="g-td-muted">{b.registration_or_hull ?? b.permanent_code ?? ""}</span></dd></div>
          <div><dt>When</dt><dd>{fmtWhen(b.preferred_date)}{b.slot_end_at ? ` – ${fmtTime(b.slot_end_at)}` : ""}</dd></div>
          <div><dt>Where</dt><dd>{where}</dd></div>
          <div><dt>Technician</dt><dd>{b.assigned_provider_name ?? <span className="bkx-none">Not assigned</span>}</dd></div>
          <div><dt>Booked</dt><dd>{CHANNEL_LABEL[b.booking_channel ?? ""] ?? cap(b.booking_channel ?? "—")}{b.acting_staff_name ? ` by ${b.acting_staff_name}` : ""}</dd></div>
          {b.service_contact_name && <div><dt>Contact on the day</dt><dd><Phone size={12} aria-hidden="true" /> {b.service_contact_name}{b.service_contact_phone ? <> · <a href={`tel:${b.service_contact_phone}`}>{b.service_contact_phone}</a></> : null}</dd></div>}
          {(Number(b.customer_estimate_total) > 0 || b.financial_approver_name) && (
            <div><dt>Estimate</dt><dd>{Number(b.customer_estimate_total) > 0 ? formatCurrency(Number(b.customer_estimate_total), b.currency || "TZS") : "—"}{b.financial_approver_name ? ` · approves: ${b.financial_approver_name}` : ""}{b.approval_state && b.approval_state !== "none" ? ` · ${cap(b.approval_state)}` : ""}</dd></div>
          )}
          <div className="is-full"><dt>Work asked for</dt><dd>{tasks.length ? tasks.map(t => t.title).join(" · ") : "General service"}</dd></div>
          {(b.reserved_parts?.length || b.reserved_rentals?.length) ? (
            <div className="is-full"><dt>Held for this job</dt><dd>{[...(b.reserved_parts ?? []).map(p => `${p.name} ×${p.quantity}`), ...(b.reserved_rentals ?? []).map(r => `${r.name} (hire)`)].join(" · ")}</dd></div>
          ) : null}
          {b.customer_instructions && <div className="is-full"><dt>Instructions (customer sees these)</dt><dd>{b.customer_instructions}</dd></div>}
          {b.staff_only_notes && <div className="is-full"><dt>Staff notes (private)</dt><dd>{b.staff_only_notes}</dd></div>}
        </dl>
      ) : view === "messages" ? (
        notes.length === 0 ? <span className="g-td-muted">No messages sent for this booking yet.</span> : (
          <div>
            {notes.map((n, i) => (
              <div key={i} className="bkx-line">
                <span className="bkx-line-ic"><Bell size={14} /></span>
                <div><strong>{cap(n.recipient_kind)}</strong> · {n.recipient_label}<small>{cap(n.channel)} · {cap(n.delivery_state)}</small></div>
              </div>
            ))}
          </div>
        )
      ) : audit === null ? <span className="g-td-muted">Loading history…</span> : audit.length === 0 ? <span className="g-td-muted">Nothing recorded yet.</span> : (
        <div>
          {audit.map(a => (
            <div key={a.id} className="bkx-line">
              <span className="bkx-line-ic"><History size={14} /></span>
              <div>
                <strong>{cap(a.action)}</strong>
                <small>{a.actor_name ?? "System"} · {cap(a.actor_role.toLowerCase())}{a.channel ? ` · ${cap(a.channel)}` : ""} · {new Date(a.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                {a.reason && <small>“{a.reason}”</small>}
              </div>
            </div>
          ))}
        </div>
      )}
      {err && <div className="bkx-alert" role="alert">{err}</div>}
      {issuing && (
        <IssueServiceCard b={b} onClose={() => setIssuing(false)}
          onIssued={async (no) => { setIssuing(false); await notify(`Service card ${no} issued. The customer sees it in their portal.`); onClose() }} />
      )}
    </Modal>
  )
}

/* ── New booking ─────────────────────────────────────────────────────────── */

const STEPS = [
  { id: "who", label: "Customer" },
  { id: "work", label: "Work" },
  { id: "when", label: "When & where" },
  { id: "extras", label: "Extras & check" },
] as const
type StepId = (typeof STEPS)[number]["id"]

function NewBooking({ sp, onClose, onCreated }: { sp: { get(name: string): string | null }; onClose: () => void; onCreated: (num: string) => Promise<void> }) {
  const [step, setStep] = useState<StepId>("who")
  const [ctx, setCtx] = useState<AssistedContext | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [custSearch, setCustSearch] = useState("")
  const [customerId, setCustomerId] = useState(() => sp.get("customerId") ?? "")
  const [assetId, setAssetId] = useState(() => sp.get("assetId") ?? "")
  const [componentId, setComponentId] = useState(() => sp.get("componentId") ?? "")
  const [serviceItemId, setServiceItemId] = useState(() => sp.get("serviceItemId") ?? "")
  const [reminderId] = useState(() => sp.get("reminderId") ?? "")
  const [customTask, setCustomTask] = useState(() => sp.get("task") ?? "")
  const [channel, setChannel] = useState<"phone" | "walk_in" | "workshop_admin">("phone")
  const [locType, setLocType] = useState<"branch" | "mobile_site">("branch")
  const [branchId, setBranchId] = useState("")
  const [mobileSite, setMobileSite] = useState("")
  const [works, setWorks] = useState<Record<string, string[]>>({})
  useEffect(() => { fetch("/api/locations/industries").then(r => r.ok ? r.json() : null).then(d => setWorks(d?.industries ?? {})).catch(() => {}) }, [])
  const [providerId, setProviderId] = useState("")
  const [slotStart, setSlotStart] = useState(defaultLocalDatetime)
  const [durationMins, setDurationMins] = useState("60")
  const [serviceIds, setServiceIds] = useState<string[]>([])
  const [partIds, setPartIds] = useState<string[]>([])
  const [rentalIds, setRentalIds] = useState<string[]>([])
  const [contactName, setContactName] = useState("")
  const [contactPhone, setContactPhone] = useState("")
  const [approverId, setApproverId] = useState("")
  const [requireConfirm, setRequireConfirm] = useState(true)
  const [deposit, setDeposit] = useState("")
  const [custNotes, setCustNotes] = useState("")
  const [staffNotes, setStaffNotes] = useState("")
  const [hasVerbal, setHasVerbal] = useState(false)
  const [verbalScope, setVerbalScope] = useState("")
  const [verbalAmount, setVerbalAmount] = useState("")
  const [receipt, setReceipt] = useState<{ booking: BookingRow; notifications: Array<Record<string, string>> } | null>(null)

  useEffect(() => {
    let active = true
    const params = new URLSearchParams()
    if (custSearch) params.set("q", custSearch)
    if (customerId) params.set("customer_id", customerId)
    if (assetId) params.set("asset_id", assetId)
    if (serviceItemId) params.set("service_item_id", serviceItemId)
    if (reminderId) params.set("reminder_id", reminderId)
    const t = setTimeout(() => {
      fetch(`/api/gulax-v2/bookings/assisted-context?${params.toString()}`).then(async res => {
        const d = (await res.json().catch(() => ({}))) as AssistedContext & { error?: string }
        if (!active) return
        if (!res.ok) { setErr(d.error || "Could not load customers"); return }
        setCtx(d)
      }).catch(() => {})
    }, custSearch ? 250 : 0)
    return () => { active = false; clearTimeout(t) }
  }, [custSearch, customerId, assetId, serviceItemId, reminderId])

  const customer = ctx?.customers.find(c => c.id === customerId) ?? null
  const asset = ctx?.assets.find(a => a.id === assetId) ?? null
  // A location set up for certain industries only takes those; one with none listed takes everything.
  const branches = (ctx?.branches ?? []).filter(b => !asset || !works[b.id]?.length || works[b.id].includes(asset.industry_key))
  const branch = branches.some(b => b.id === branchId) ? branchId : branches[0]?.id ?? ""
  const due = ctx?.due_items.find(i => i.id === serviceItemId) ?? null
  const duplicate = serviceItemId ? ctx?.open_bookings.find(b => b.primary_service_item_id === serviceItemId) ?? null : null
  const provider = ctx?.providers.find(p => p.id === providerId) ?? null
  const picked = <T extends { id: string }>(list: T[] | undefined, ids: string[]) => (list ?? []).filter(x => ids.includes(x.id))
  const toggle = (set: React.Dispatch<React.SetStateAction<string[]>>, id: string) => set(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])

  const idx = STEPS.findIndex(s => s.id === step)
  function check(id: StepId): string {
    if (id === "who") {
      if (!customerId) return "Choose the customer."
      if (!assetId) return "Choose the vehicle or asset."
    }
    if (id === "work") {
      if (!due && customTask.trim().length < 2 && serviceIds.length === 0) return "Say what needs doing: pick a due service, a priced service, or describe it."
      if (duplicate) return `That due service already has an open booking (${duplicate.booking_number}).`
    }
    if (id === "when") {
      if (!slotStart) return "Choose the time."
      if (locType === "mobile_site" && !mobileSite.trim()) return "Enter the address of the customer's site."
    }
    return ""
  }
  const firstProblem = (upTo: number) => { for (let i = 0; i <= upTo; i++) { const m = check(STEPS[i].id); if (m) return { i, m } } return null }
  function go(to: number) {
    if (to > idx) { const p = firstProblem(to - 1); if (p) { setStep(STEPS[p.i].id); setErr(p.m); return } }
    setErr(""); setStep(STEPS[to].id)
  }

  async function create() {
    const p = firstProblem(STEPS.length - 1)
    if (p) { setStep(STEPS[p.i].id); setErr(p.m); return }
    const tasks: Array<{ service_item_id?: string | null; task_code?: string; title: string }> = []
    if (due) tasks.push({ service_item_id: due.id, task_code: due.task_code, title: due.title })
    else if (customTask.trim().length >= 2) tasks.push({ service_item_id: serviceItemId || null, title: customTask.trim() })
    const start = new Date(slotStart)
    const end = new Date(start.getTime() + (Number(durationMins) || 60) * 60_000)
    setBusy(true); setErr("")
    const res = await fetch("/api/gulax-v2/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: customerId, asset_id: assetId, component_id: componentId || null,
        industry_key: asset?.industry_key ?? "cars", source_reminder_id: reminderId || null,
        primary_service_item_id: serviceItemId || null, requested_tasks: tasks, selected_service_ids: serviceIds,
        booking_channel: channel, service_location_type: locType,
        branch_id: locType === "branch" ? (branch || null) : null,
        mobile_site_address: locType === "mobile_site" ? mobileSite.trim() : null,
        preferred_date: start.toISOString(), slot_end_at: end.toISOString(),
        assigned_provider_id: providerId || null,
        service_contact_name: contactName.trim() || null, service_contact_phone: contactPhone.trim() || null,
        financial_approver_user_id: approverId || null, requires_customer_confirmation: requireConfirm,
        deposit_required: Number(deposit) || 0,
        customer_instructions: custNotes.trim() || null, staff_only_notes: staffNotes.trim() || null,
        verbal_approval: hasVerbal && verbalScope.trim() ? { scope: verbalScope.trim(), amount: Number(verbalAmount) || 0, channel: channel === "walk_in" ? "walk_in" : "phone" } : null,
        reserved_parts: partIds.map(id => ({ unit_id: id, quantity: 1 })),
        reserved_rentals: rentalIds.map(id => ({ unit_id: id })),
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setErr(`${d.error || "Could not create the booking"}${d.existing_booking?.booking_number ? ` (already open: ${d.existing_booking.booking_number})` : ""}`); return }
    setReceipt({ booking: d.booking, notifications: d.notifications ?? [] })
    await onCreated(d.booking.booking_number)
  }

  if (receipt) {
    return (
      <Modal title={<><CheckCircle2 size={17} /> Booking {receipt.booking.booking_number} created</>} onClose={onClose} wide fixed
        footer={<>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setReceipt(null); setStep("who"); setCustomerId(""); setAssetId(""); setServiceItemId(""); setCustomTask(""); setServiceIds([]); setPartIds([]); setRentalIds([]) }}>Book another</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onClose}>Done</button>
        </>}>
        <div className="bkx-review">
          <div><small>Customer</small><strong>{customer?.name ?? "—"}</strong></div>
          <div><small>Vehicle / asset</small><strong>{asset?.name ?? "—"}</strong></div>
          <div><small>When</small><strong>{fmtWhen(receipt.booking.preferred_date)}</strong></div>
          <div><small>Status</small><strong>{cap(receipt.booking.status)}{receipt.booking.approval_state && receipt.booking.approval_state !== "none" ? ` · ${cap(receipt.booking.approval_state)}` : ""}</strong></div>
        </div>
        <div>
          <div className="bkx-panel-title" style={{ marginBottom: 4 }}>Who was told</div>
          {receipt.notifications.length === 0 ? <span className="g-td-muted">No messages were needed.</span> : receipt.notifications.map((n, i) => (
            <div key={i} className="bkx-line">
              <span className="bkx-line-ic"><Bell size={14} /></span>
              <div><strong>{cap(n.recipient_kind ?? "")}</strong> · {n.recipient_label}<small>{cap(n.channel ?? "")} · {cap(n.delivery_state ?? "")}</small></div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 12, fontSize: 13 }}>
          <Link href={`/dashboard/customers/${receipt.booking.customer_id}`} className="g-link">Customer profile</Link>
          <Link href={`/dashboard/assets/${receipt.booking.asset_id}`} className="g-link">Asset passport</Link>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={<><CalendarClock size={17} /> New booking</>} onClose={onClose} wide fixed
      tabs={
        <ol className="bkx-steps">
          {STEPS.map((s, i) => (
            <li key={s.id} className={s.id === step ? "is-on" : i < idx ? "is-done" : ""} aria-current={s.id === step ? "step" : undefined}>
              <button type="button" onClick={() => go(i)}><span className="bkx-step-no">{i < idx ? <Check size={12} /> : i + 1}</span><span>{s.label}</span></button>
            </li>
          ))}
        </ol>
      }
      footer={<>
        <div className="bkx-foot-left"><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose}>Cancel</button></div>
        {idx > 0 && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => go(idx - 1)} disabled={busy}><ChevronLeft size={14} /> Back</button>}
        {idx < STEPS.length - 1
          ? <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => go(idx + 1)}>Next <ChevronRight size={14} /></button>
          : <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={create} disabled={busy}>{busy ? "Booking…" : "Create booking"}</button>}
      </>}
    >
      {step === "who" && (
        <div className="bkx-grid">
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-cust-q">Find the customer</label>
            <input id="bkx-cust-q" className="g-input" value={custSearch} onChange={e => setCustSearch(e.target.value)} placeholder="Name, phone or email" autoFocus />
          </div>
          <div className="g-form-group">
            <span className="g-label">How they reached you</span>
            <div className="bkx-seg2" role="radiogroup" aria-label="How they reached you">
              {([["phone", "Phone"], ["walk_in", "Walk-in"], ["workshop_admin", "Desk"]] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={channel === v} className={channel === v ? "is-on" : ""} onClick={() => setChannel(v)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="g-form-group">
            <span className="g-label">Customer</span>
            <div className="bkx-picks" role="radiogroup" aria-label="Customer">
              {(ctx?.customers ?? []).length === 0 ? <span className="g-td-muted" style={{ padding: 8 }}>{ctx ? "No customer matches." : "Loading…"}</span> : ctx!.customers.map(c => (
                <button key={c.id} type="button" role="radio" aria-checked={customerId === c.id} className={`bkx-pick${customerId === c.id ? " is-on" : ""}`}
                  onClick={() => { setCustomerId(c.id); setAssetId(""); setServiceItemId(""); setComponentId(""); setApproverId(""); setErr("") }}>
                  <span><strong>{c.name}</strong><small>{c.phone ?? c.email ?? "No contact"}</small></span>
                  <span className="bkx-pick-tick"><Check size={13} /></span>
                </button>
              ))}
            </div>
            <Link href="/dashboard/customers/new" className="g-link" style={{ fontSize: 12.5, marginTop: 6 }}>+ New customer</Link>
          </div>
          <div className="g-form-group">
            <span className="g-label">Vehicle / asset</span>
            <div className="bkx-picks" role="radiogroup" aria-label="Vehicle or asset">
              {!customerId ? <span className="g-td-muted" style={{ padding: 8 }}>Choose the customer first.</span>
                : (ctx?.assets ?? []).length === 0 ? <span className="g-td-muted" style={{ padding: 8 }}>No assets for this customer.</span>
                : ctx!.assets.map(a => (
                  <button key={a.id} type="button" role="radio" aria-checked={assetId === a.id} className={`bkx-pick${assetId === a.id ? " is-on" : ""}`}
                    onClick={() => { setAssetId(a.id); setServiceItemId(""); setComponentId(""); setErr("") }}>
                    <span><strong>{a.name}</strong><small>{a.registration_or_hull ?? a.permanent_code}</small></span>
                    <span className="bkx-pick-tick"><Check size={13} /></span>
                  </button>
                ))}
            </div>
            <Link href="/dashboard/assets/new" className="g-link" style={{ fontSize: 12.5, marginTop: 6 }}>+ New asset</Link>
          </div>
          {(ctx?.open_bookings?.length ?? 0) > 0 && assetId && (
            <div className="bkx-note bkx-full">
              <strong>Already booked:</strong> {ctx!.open_bookings.map(b => `${b.booking_number} (${cap(b.status)}${b.preferred_date ? `, ${new Date(b.preferred_date).toLocaleDateString("en-GB")}` : ""})`).join(" · ")}
            </div>
          )}
        </div>
      )}

      {step === "work" && (
        <div className="bkx-grid">
          {(ctx?.due_items?.length ?? 0) > 0 && (
            <div className="g-form-group">
              <label className="g-label" htmlFor="bkx-due">Maintenance that's due</label>
              <select id="bkx-due" className="g-select" value={serviceItemId} onChange={e => { setServiceItemId(e.target.value); setErr("") }}>
                <option value="">Nothing due / something else</option>
                {ctx!.due_items.map(it => <option key={it.id} value={it.id}>{it.title} ({cap(it.status)})</option>)}
              </select>
            </div>
          )}
          {(ctx?.components?.length ?? 0) > 0 && (
            <div className="g-form-group">
              <label className="g-label" htmlFor="bkx-comp">Part of the asset</label>
              <select id="bkx-comp" className="g-select" value={componentId} onChange={e => setComponentId(e.target.value)}>
                <option value="">Whole asset</option>
                {ctx!.components.map(c => <option key={c.id} value={c.id}>{c.component_name}{c.serial_number ? ` (${c.serial_number})` : ""}</option>)}
              </select>
            </div>
          )}
          {!due && (
            <div className="g-form-group bkx-full">
              <label className="g-label" htmlFor="bkx-task">What's wrong / what they want done</label>
              <input id="bkx-task" className="g-input" value={customTask} onChange={e => setCustomTask(e.target.value)} placeholder="e.g. Brakes squeal, and a 10,000 km service" />
            </div>
          )}
          {duplicate && <div className="bkx-alert bkx-full">That due service already has an open booking: {duplicate.booking_number}.</div>}
          <div className="g-form-group bkx-full">
            <span className="g-label">Priced services (optional)</span>
            <div className="bkx-picks">
              {(ctx?.services ?? []).length === 0 ? <span className="g-td-muted" style={{ padding: 8 }}>No priced services in your catalogue.</span> : ctx!.services.map(sv => (
                <button key={sv.id} type="button" aria-pressed={serviceIds.includes(sv.id)} className={`bkx-pick${serviceIds.includes(sv.id) ? " is-on" : ""}`} onClick={() => toggle(setServiceIds, sv.id)}>
                  <span><strong>{sv.name}</strong><small>{cap(sv.category)}</small></span>
                  <strong>{formatCurrency(Number(sv.default_price), sv.currency || "TZS")}</strong>
                  <span className="bkx-pick-tick"><Check size={13} /></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {step === "when" && (
        <div className="bkx-grid">
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-slot">Time</label>
            <input id="bkx-slot" type="datetime-local" className="g-input" required value={slotStart} onChange={e => setSlotStart(e.target.value)} />
          </div>
          <div className="g-form-group">
            <span className="g-label">How long</span>
            <div className="bkx-seg2" role="radiogroup" aria-label="How long">
              {([["30", "30 min"], ["60", "1 h"], ["90", "1½ h"], ["120", "2 h"], ["240", "Half day"]] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={durationMins === v} className={durationMins === v ? "is-on" : ""} onClick={() => setDurationMins(v)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="g-form-group">
            <span className="g-label">Where</span>
            <div className="bkx-seg2" role="radiogroup" aria-label="Where">
              <button type="button" role="radio" aria-checked={locType === "branch"} className={locType === "branch" ? "is-on" : ""} onClick={() => setLocType("branch")}>At the workshop</button>
              <button type="button" role="radio" aria-checked={locType === "mobile_site"} className={locType === "mobile_site" ? "is-on" : ""} onClick={() => setLocType("mobile_site")}>At their site</button>
            </div>
          </div>
          {locType === "branch" ? (
            <div className="g-form-group">
              <label className="g-label" htmlFor="bkx-branch">Branch</label>
              <select id="bkx-branch" className="g-select" value={branch} onChange={e => setBranchId(e.target.value)}>
                {branches.length === 0 && <option value="">Main workshop</option>}
                {branches.map(br => <option key={br.id} value={br.id}>{br.name}</option>)}
              </select>
            </div>
          ) : (
            <div className="g-form-group">
              <label className="g-label" htmlFor="bkx-site">Site address</label>
              <input id="bkx-site" className="g-input" required value={mobileSite} onChange={e => setMobileSite(e.target.value)} placeholder="Site, street and how to get in" />
            </div>
          )}
          <div className="g-form-group bkx-full">
            <span className="g-label">Technician (optional)</span>
            <div className="bkx-picks" role="radiogroup" aria-label="Technician">
              <button type="button" role="radio" aria-checked={providerId === ""} className={`bkx-pick${providerId === "" ? " is-on" : ""}`} onClick={() => setProviderId("")}>
                <span><strong>Assign later</strong><small>It shows under Needs action until someone is assigned</small></span>
                <span className="bkx-pick-tick"><Check size={13} /></span>
              </button>
              {(ctx?.providers ?? []).map(p => (
                <button key={p.id} type="button" role="radio" aria-checked={providerId === p.id} className={`bkx-pick${providerId === p.id ? " is-on" : ""}`} onClick={() => setProviderId(p.id)}>
                  <span><strong>{p.name}</strong><small>{cap(p.profile_type ?? p.role.toLowerCase())}</small></span>
                  <span className="bkx-pick-tick"><Check size={13} /></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {step === "extras" && (
        <div className="bkx-grid">
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-cn">Contact on the day (e.g. driver)</label>
            <input id="bkx-cn" className="g-input" value={contactName} onChange={e => setContactName(e.target.value)} placeholder="Who meets the technician" />
          </div>
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-cp">Their phone</label>
            <input id="bkx-cp" className="g-input" type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)} placeholder="+255…" />
          </div>
          {(ctx?.fleet_approvers?.length ?? 0) > 0 && (
            <div className="g-form-group bkx-full">
              <label className="g-label" htmlFor="bkx-appr">Who approves the cost (fleet)</label>
              <select id="bkx-appr" className="g-select" value={approverId} onChange={e => setApproverId(e.target.value)}>
                <option value="">The customer pays</option>
                {ctx!.fleet_approvers.map(fa => <option key={fa.fleet_rep_user_id} value={fa.fleet_rep_user_id}>{fa.approver_name} ({fa.approver_email})</option>)}
              </select>
            </div>
          )}
          {(ctx?.compatible_parts?.length ?? 0) > 0 && (
            <div className="g-form-group">
              <span className="g-label">Hold parts</span>
              <div className="bkx-picks">
                {ctx!.compatible_parts.map(pt => (
                  <button key={pt.id} type="button" aria-pressed={partIds.includes(pt.id)} className={`bkx-pick${partIds.includes(pt.id) ? " is-on" : ""}`} onClick={() => toggle(setPartIds, pt.id)}>
                    <span><strong>{pt.name}</strong><small>{pt.sku} · {pt.stock_quantity} in stock</small></span>
                    <span className="bkx-pick-tick"><Check size={13} /></span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {(ctx?.eligible_rentals?.length ?? 0) > 0 && (
            <div className="g-form-group">
              <span className="g-label">Hold equipment</span>
              <div className="bkx-picks">
                {ctx!.eligible_rentals.map(rt => (
                  <button key={rt.id} type="button" aria-pressed={rentalIds.includes(rt.id)} className={`bkx-pick${rentalIds.includes(rt.id) ? " is-on" : ""}`} onClick={() => toggle(setRentalIds, rt.id)}>
                    <span><strong>{rt.name}</strong><small>{formatCurrency(Number(rt.rental_daily_rate), rt.currency || "TZS")} a day</small></span>
                    <span className="bkx-pick-tick"><Check size={13} /></span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-cnote">Instructions (the customer sees these)</label>
            <input id="bkx-cnote" className="g-input" value={custNotes} onChange={e => setCustNotes(e.target.value)} placeholder="e.g. Bring the spare key" />
          </div>
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-snote">Staff notes (private)</label>
            <input id="bkx-snote" className="g-input" value={staffNotes} onChange={e => setStaffNotes(e.target.value)} placeholder="Only the team sees this" />
          </div>
          <div className="g-form-group">
            <label className="g-label" htmlFor="bkx-dep">Deposit to ask for</label>
            <NumberInput id="bkx-dep" min="0" className="g-input" value={deposit} onChange={e => setDeposit(e.target.value)} placeholder="0" />
          </div>
          <div className="g-form-group" style={{ alignSelf: "end", display: "grid", gap: 8 }}>
            <label className="bkx-toggle"><input type="checkbox" checked={requireConfirm} onChange={e => setRequireConfirm(e.target.checked)} /> Customer confirms before we bill</label>
            <label className="bkx-toggle"><input type="checkbox" checked={hasVerbal} onChange={e => setHasVerbal(e.target.checked)} /> They agreed a limit on the phone</label>
          </div>
          {hasVerbal && (
            <>
              <div className="g-form-group">
                <label className="g-label" htmlFor="bkx-vs">What they agreed to</label>
                <input id="bkx-vs" className="g-input" value={verbalScope} onChange={e => setVerbalScope(e.target.value)} placeholder="Diagnosis and oil service only" />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="bkx-va">Up to (TZS)</label>
                <NumberInput id="bkx-va" min="0" className="g-input" value={verbalAmount} onChange={e => setVerbalAmount(e.target.value)} placeholder="0" />
              </div>
            </>
          )}
          <div className="bkx-review bkx-full">
            <div><small>Customer</small><strong>{customer?.name ?? "—"}</strong></div>
            <div><small>Vehicle / asset</small><strong>{asset ? `${asset.name} · ${asset.registration_or_hull ?? asset.permanent_code}` : "—"}</strong></div>
            <div><small>Work</small><strong>{[due?.title ?? (customTask.trim() || null), ...picked(ctx?.services, serviceIds).map(s => s.name)].filter(Boolean).join(" · ") || "—"}</strong></div>
            <div><small>When & who</small><strong>{fmtWhen(slotStart ? new Date(slotStart).toISOString() : null)} · {provider?.name ?? "Assign later"}</strong></div>
          </div>
        </div>
      )}

      {err && <div className="bkx-alert" role="alert">{err}</div>}
    </Modal>
  )
}
