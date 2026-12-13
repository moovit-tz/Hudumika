"use client"

/**
 * My work (/dashboard/fundi): the signed-in technician's or fundi's own work.
 *  - Bookings assigned to them (gereji-api scopes this to the signed-in user with ?mine=1).
 *  - Job cards where they are the technician, and tasks assigned to them or that
 *    they follow (/api/my-work, scoped to the signed-in user by the API).
 * One card filling the screen: figures · tabs + search · list paged to fit · pager.
 * A booking opens in a popup with its actions; a job card opens its own page.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { NumberInput } from "@/components/ui/number-input"
import { Modal } from "../suppliers/supplier-popup"
import { Bell, CalendarClock, Check, CheckCircle, ChevronLeft, ChevronRight, ClipboardList, ListChecks, Pencil, Plus, Search, Sun, Wrench, X } from "lucide-react"
import "../suppliers/suppliers.css"
import "./my-work.css"

interface Booking {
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
  preferred_date?: string | null
  booking_channel?: string
  acting_staff_name?: string | null
  acting_staff_role?: string | null
  service_contact_name?: string | null
  service_contact_phone?: string | null
  service_location_type?: string
  branch_name?: string | null
  mobile_site_address?: string | null
  customer_instructions?: string | null
  customer_estimate_total: number | string
  currency: string
  requested_tasks: Array<{ title: string; service_item_id?: string }>
}

interface JobCardRow {
  id: string; number: string; status: string; priority: string; reported_fault: string | null
  bay_number: string | null; received_at: string; completed_at: string | null; delivered_at: string | null
  next_service_date: string | null; registration: string | null; make: string | null; model: string | null; customer_name: string | null
}

interface TaskRow {
  id: string; title: string; due: string | null; status: string; priority: string; completed: boolean
  completed_at: string | null; subject_type: string | null; from_name: string | null
  relation: "assignee" | "follower"; recurring: boolean
}

/** Mirrors gereji-api TRANSITION_FROM / EDITABLE_STATUSES so only legal buttons show. */
const EDITABLE = ["requested", "assigned", "accepted", "rescheduled"]
const CANCELLABLE = ["requested", "assigned", "accepted", "in_inspection", "estimated", "approved", "rescheduled"]
const CLOSED = ["completed", "partially_completed", "cancelled", "declined"]
const JOB_DONE = ["ready", "delivered", "cancelled"]

type TaskOutcome = "completed" | "deferred" | "not_done"
const OUTCOME_LABEL: Record<TaskOutcome, string> = { completed: "Done", deferred: "Deferred", not_done: "Not done" }
type PartRow = { name: string; part_number: string; quantity: string }
const EMPTY_PART: PartRow = { name: "", part_number: "", quantity: "1" }

type Tab = "today" | "upcoming" | "done" | "tasks"
type WorkItem =
  | { kind: "booking"; id: string; key: string; number: string; title: string; sub: string; customer: string | null; when: string | null; status: string; bucket: Exclude<Tab, "tasks">; late: boolean; b: Booking }
  | { kind: "job"; id: string; key: string; number: string; title: string; sub: string; customer: string | null; when: string | null; status: string; bucket: Exclude<Tab, "tasks">; late: boolean }

const ROW_H = 60
const HEAD_H = 40
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
const fmtDay = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")
const fmtWhen = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "No date")
const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime() }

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

export default function MyWorkPage({ canBook }: { canBook: boolean }) {
  const router = useRouter()
  const [bookings, setBookings] = useState<Booking[] | null>(null)
  const [jobs, setJobs] = useState<JobCardRow[]>([])
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [loadErr, setLoadErr] = useState("")
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [tab, setTab] = useState<Tab>("today")
  const [taskFilter, setTaskFilter] = useState<"assignee" | "follower">("assignee")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const fit = useFitRows()

  const load = useCallback(async () => {
    setLoadErr("")
    const [b, w] = await Promise.all([
      fetch("/api/gereji-v2/bookings?mine=1").then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) })),
      fetch("/api/my-work").then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) })),
    ])
    setBookings(b.ok ? (b.d.bookings ?? []) : [])
    if (w.ok) { setJobs(w.d.jobCards ?? []); setTasks(w.d.tasks ?? []) }
    if (!b.ok || !w.ok) setLoadErr((!b.ok ? b.d.error : w.d.error) ?? "Some of your work could not be loaded.")
  }, [])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const today = startOfToday()
  const tomorrow = today + 86400000

  const work = useMemo<WorkItem[]>(() => {
    const out: WorkItem[] = []
    for (const b of bookings ?? []) {
      const t = b.preferred_date ? new Date(b.preferred_date).getTime() : null
      const closed = CLOSED.includes(b.status)
      const bucket = closed ? "done" : t !== null && t >= tomorrow ? "upcoming" : "today"
      out.push({
        kind: "booking", id: b.id, key: `b-${b.id}`, number: b.booking_number,
        title: b.asset_name ?? "Asset", sub: b.registration_or_hull ?? b.permanent_code ?? b.industry_key,
        customer: b.customer_name ?? null, when: b.preferred_date ?? null, status: b.status, bucket,
        late: !closed && t !== null && t < today, b,
      })
    }
    for (const j of jobs) {
      const done = JOB_DONE.includes(j.status)
      out.push({
        kind: "job", id: j.id, key: `j-${j.id}`, number: j.number,
        title: [j.make, j.model].filter(Boolean).join(" ") || "Vehicle", sub: [j.registration, j.bay_number ? `Bay ${j.bay_number}` : null].filter(Boolean).join(" · "),
        customer: j.customer_name, when: done ? (j.delivered_at ?? j.completed_at ?? j.received_at) : j.received_at,
        status: j.status, bucket: done ? "done" : "today", late: false,
      })
    }
    return out
  }, [bookings, jobs, today, tomorrow])

  const counts = {
    today: work.filter(w => w.bucket === "today").length,
    upcoming: work.filter(w => w.bucket === "upcoming").length,
    done: work.filter(w => w.bucket === "done").length,
    tasks: tasks.filter(t => !t.completed).length,
  }
  const late = work.filter(w => w.late).length

  const q = search.trim().toLowerCase()
  const hit = (vals: (string | null | undefined)[]) => !q || vals.some(v => (v ?? "").toLowerCase().includes(q))
  const workRows = useMemo(() => {
    if (tab === "tasks") return []
    const rows = work.filter(w => w.bucket === tab && hit([w.number, w.title, w.sub, w.customer]))
    const ts = (w: WorkItem) => (w.when ? new Date(w.when).getTime() : 0)
    return rows.sort((a, b) => tab === "done" ? ts(b) - ts(a) : (Number(b.late) - Number(a.late)) || ts(a) - ts(b))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work, tab, q])
  const taskRows = useMemo(() => tasks
    .filter(t => t.relation === taskFilter && hit([t.title, t.from_name]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
    , [tasks, taskFilter, q])

  const total = tab === "tasks" ? taskRows.length : workRows.length
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(total / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const reset = (fn: () => void) => { fn(); setPage(0) }

  async function tickTask(t: TaskRow) {
    const done = !t.completed
    setTasks(prev => prev.map(x => x.id === t.id ? { ...x, completed: done } : x))
    const r = await fetch(`/api/my-work/tasks/${t.id}/done`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done }) })
    if (!r.ok) {
      const d = await r.json().catch(() => ({}))
      setTasks(prev => prev.map(x => x.id === t.id ? { ...x, completed: !done } : x))
      setToast({ text: d.error ?? "Could not update the task", err: true })
    }
  }

  const TABS: { v: Tab; l: string; n: number }[] = [
    { v: "today", l: "Now", n: counts.today },
    { v: "upcoming", l: "Upcoming", n: counts.upcoming },
    { v: "done", l: "Done", n: counts.done },
    { v: "tasks", l: "Tasks", n: counts.tasks },
  ]
  const open = openId ? (bookings ?? []).find(b => b.id === openId) ?? null : null

  return (
    <>
      <Header
        title="My work"
        actions={canBook ? <Link href="/dashboard/fundi/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> New booking</Link> : undefined}
      />
      <main className="g-main mw-main">
        <section className="g-card mw" aria-label="My work">
          <div className="mw-stats">
            <button type="button" className={`mw-stat${late ? " is-warn" : ""}`} onClick={() => reset(() => setTab("today"))}>
              <span className="mw-stat-ic"><Sun size={16} /></span><span><strong>{counts.today}</strong><small>{late ? `On now · ${late} late` : "On now"}</small></span>
            </button>
            <button type="button" className="mw-stat" onClick={() => reset(() => setTab("upcoming"))}>
              <span className="mw-stat-ic"><CalendarClock size={16} /></span><span><strong>{counts.upcoming}</strong><small>Booked ahead</small></span>
            </button>
            <button type="button" className="mw-stat" onClick={() => reset(() => { setTab("tasks"); setTaskFilter("assignee") })}>
              <span className="mw-stat-ic"><ListChecks size={16} /></span><span><strong>{tasks.filter(t => !t.completed && t.relation === "assignee").length}</strong><small>Tasks for me</small></span>
            </button>
            <button type="button" className="mw-stat" onClick={() => reset(() => { setTab("tasks"); setTaskFilter("follower") })}>
              <span className="mw-stat-ic"><Bell size={16} /></span><span><strong>{tasks.filter(t => !t.completed && t.relation === "follower").length}</strong><small>Tagged on</small></span>
            </button>
          </div>

          <div className="mw-toolbar">
            <div className="mw-seg" role="tablist" aria-label="View">
              {TABS.map(t => (
                <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => reset(() => setTab(t.v))}>
                  {t.l}<span className="mw-count">{t.n}</span>
                </button>
              ))}
            </div>
            {tab === "tasks" && (
              <div className="mw-seg mw-seg-sm" role="radiogroup" aria-label="Tasks shown">
                {([["assignee", "Assigned"], ["follower", "Tagged"]] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={taskFilter === v} className={taskFilter === v ? "is-on" : ""} onClick={() => reset(() => setTaskFilter(v))}>{l}</button>
                ))}
              </div>
            )}
            <label className="mw-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))} placeholder={tab === "tasks" ? "Search tasks" : "Search number, vehicle or customer"} aria-label="Search my work" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
          </div>

          <div ref={fit.ref} className="mw-body">
            {bookings === null ? (
              <div className="mw-empty"><span>Loading your work…</span></div>
            ) : total === 0 ? (
              <div className="mw-empty">
                {tab === "tasks" ? <ListChecks size={28} aria-hidden="true" /> : <Wrench size={28} aria-hidden="true" />}
                <span>{loadErr || (q ? "Nothing matches."
                  : tab === "today" ? "Nothing assigned to you right now."
                  : tab === "upcoming" ? "No bookings ahead for you."
                  : tab === "done" ? "Nothing finished in the last 60 days."
                  : taskFilter === "assignee" ? "No tasks assigned to you." : "You're not tagged on any task.")}</span>
              </div>
            ) : fit.measured && (tab === "tasks" ? (
              <table className="g-table mw-table mw-t-task">
                <thead><tr><th><span className="g-sr-only">Done</span></th><th>Task</th><th>From</th><th>Due</th><th>Priority</th></tr></thead>
                <tbody>
                  {taskRows.slice(from, from + per).map(t => {
                    const lateTask = !t.completed && t.due && new Date(t.due).getTime() < today
                    return (
                      <tr key={t.id}>
                        <td>
                          <button type="button" className={`mw-check${t.completed ? " is-on" : ""}`} onClick={() => tickTask(t)}
                            disabled={t.relation !== "assignee" || t.recurring} aria-pressed={t.completed}
                            aria-label={t.completed ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`}
                            title={t.relation !== "assignee" ? "Only the person it is assigned to can tick it off" : t.recurring ? "A repeating task is finished in Tasks" : undefined}>
                            <Check size={14} />
                          </button>
                        </td>
                        <td><span className="mw-two"><strong className={t.completed ? "mw-done-title" : ""}>{t.title}</strong><small>{t.subject_type ? cap(t.subject_type) : t.relation === "follower" ? "You're tagged" : "Assigned to you"}</small></span></td>
                        <td className="g-td-muted mw-col-cust">{t.from_name ?? "—"}</td>
                        <td className={lateTask ? "mw-late" : "g-td-muted"}>{t.due ? fmtDay(t.due) : "—"}</td>
                        <td><span className="g-badge g-badge-gray">{cap(t.priority || "none")}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <table className="g-table mw-table mw-t-work">
                <thead><tr><th>Work</th><th>Vehicle / asset</th><th className="mw-col-cust">Customer</th><th>{tab === "done" ? "Finished" : "When"}</th><th>Status</th></tr></thead>
                <tbody>
                  {workRows.slice(from, from + per).map(w => {
                    const go = () => (w.kind === "booking" ? setOpenId(w.id) : router.push(`/dashboard/jobcards/${w.id}`))
                    return (
                      <tr key={w.key} className="mw-row" tabIndex={0} aria-label={`Open ${w.kind === "booking" ? "booking" : "job card"} ${w.number}`}
                        onClick={go} onKeyDown={e => { if (e.key === "Enter") go() }}>
                        <td>
                          <span className="mw-kind">
                            <span className="mw-kind-ic" aria-hidden="true">{w.kind === "booking" ? <CalendarClock size={15} /> : <Wrench size={15} />}</span>
                            <span className="mw-two"><strong className="g-mono">{w.number}</strong><small>{w.kind === "booking" ? "Booking" : "Job card"}</small></span>
                          </span>
                        </td>
                        <td><span className="mw-two"><strong className="is-light">{w.title}</strong><small className="g-mono">{w.sub}</small></span></td>
                        <td className="mw-col-cust g-td-muted">{w.customer ?? "—"}</td>
                        <td className={w.late ? "mw-late" : "g-td-muted"}>{w.kind === "booking" && !w.when ? "No date" : w.kind === "booking" ? fmtWhen(w.when) : fmtDay(w.when)}{w.late ? " · late" : ""}</td>
                        <td><span className="g-badge g-badge-gray">{cap(w.status)}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ))}
            {toast && (
              <div className={`mw-toast${toast.err ? " is-err" : ""}`} role="status">
                <span>{toast.text}</span>
                <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
          </div>

          <footer className="mw-foot">
            <span>{total === 0 ? "0 items" : `${from + 1}–${Math.min(total, from + per)} of ${total}`}</span>
            {pages > 1 && (
              <div className="mw-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {open && (
        <BookingPopup
          b={open}
          onClose={() => setOpenId(null)}
          onChanged={async (text, err) => { setToast({ text, err }); if (!err) await load() }}
        />
      )}
    </>
  )
}

/** One booking with every action the fundi can take on it. */
function BookingPopup({ b, onClose, onChanged }: { b: Booking; onClose: () => void; onChanged: (text: string, err?: boolean) => Promise<void> | void }) {
  const [panel, setPanel] = useState<"none" | "estimate" | "card">("none")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [estimate, setEstimate] = useState("")
  const [findings, setFindings] = useState("")
  const [outcomes, setOutcomes] = useState<Record<number, TaskOutcome>>(() => {
    const init: Record<number, TaskOutcome> = {}
    if (b.status === "completed") (b.requested_tasks ?? []).forEach((_, i) => { init[i] = "completed" })
    return init
  })
  const [deferReasons, setDeferReasons] = useState<Record<number, string>>({})
  const [parts, setParts] = useState<PartRow[]>([])
  const tasks = b.requested_tasks ?? []

  async function post(url: string, body: unknown) {
    setBusy(true); setErr("")
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    return { ok: res.ok, d }
  }

  async function transition(action: string, extra: Record<string, unknown> = {}) {
    const { ok, d } = await post(`/api/gereji-v2/bookings/${b.id}/transition`, { action, ...extra })
    if (ok) { await onChanged(`${b.booking_number}: ${action.replace(/_/g, " ")}.`); onClose() }
    else setErr(d.error ?? "Action failed")
    return ok
  }

  async function sendEstimate() {
    const amount = Number(estimate)
    if (!(amount > 0)) { setErr("Enter the estimate amount."); return }
    await transition("send_estimate", { customer_estimate_total: amount })
  }

  async function issueServiceCard() {
    if (!findings.trim()) { setErr("Write what you found and did."); return }
    const unset = tasks.findIndex((_, i) => !outcomes[i])
    if (unset >= 0) { setErr(`Choose what happened to “${tasks[unset].title}”.`); return }
    const noReason = tasks.findIndex((_, i) => outcomes[i] === "deferred" && !deferReasons[i]?.trim())
    if (noReason >= 0) { setErr(`Say why “${tasks[noReason].title}” was deferred.`); return }
    if (b.status === "completed" && tasks.some((_, i) => outcomes[i] !== "completed")) {
      setErr("This booking was signed off as fully done. If some work was deferred, sign it off as Partly done instead."); return
    }
    if (b.status === "partially_completed" && tasks.length > 0 && tasks.every((_, i) => outcomes[i] === "completed")) {
      setErr("This booking was signed off as partly done, so at least one task should be deferred or not done."); return
    }
    const badPart = parts.find(p => (p.name.trim() || p.part_number.trim()) && !(Number(p.quantity) > 0))
    if (badPart) { setErr(`Enter a quantity for ${badPart.name || badPart.part_number}.`); return }
    const { ok, d } = await post("/api/gereji-v2/service-cards", {
      asset_id: b.asset_id,
      customer_id: b.customer_id,
      booking_id: b.id,
      components_serviced: tasks.map((t, i) => ({ name: t.title, status: outcomes[i], ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) })),
      deferred_work: tasks.flatMap((t, i) => outcomes[i] === "deferred"
        ? [{ title: t.title, reason: deferReasons[i].trim(), ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) }]
        : []),
      parts_fitted: parts
        .filter(p => p.name.trim() || p.part_number.trim())
        .map(p => ({ name: p.name.trim() || p.part_number.trim(), part_number: p.part_number.trim() || null, quantity: Number(p.quantity) })),
      findings: findings.trim(),
    })
    if (ok) { await onChanged(`Service card ${d.card?.card_number ?? ""} issued to the customer.`); onClose() }
    else setErr(d.error ?? "Could not issue the service card")
  }

  async function remind() {
    const { ok, d } = await post("/api/gereji-v2/reminders/manual", {
      asset_id: b.asset_id,
      customer_id: b.customer_id,
      reason: `Follow-up service reminder for ${b.asset_name ?? "your asset"} (${b.booking_number})`,
      channel: "in_app",
      dedupe_key: `manual:${b.id}:${new Date().toISOString().slice(0, 10)}`,
    })
    if (ok) await onChanged(d.deduplicated ? "A reminder was already sent today." : "Reminder sent to the customer.")
    else setErr(d.error ?? "Could not send the reminder")
  }

  const location = b.service_location_type === "mobile_site" ? (b.mobile_site_address ? `Mobile · ${b.mobile_site_address}` : null) : b.branch_name
  const footer = (
    <div className="mw-actions">
      {["requested", "assigned", "rescheduled"].includes(b.status) && <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={() => transition("accept")}>Accept</button>}
      {b.status === "accepted" && <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={() => transition("inspect")}>Start inspection</button>}
      {["accepted", "in_inspection"].includes(b.status) && <button type="button" className="g-btn g-btn-sm g-btn-outline" disabled={busy} onClick={() => { setPanel("estimate"); setErr("") }}>Send estimate</button>}
      {["approved", "accepted", "in_inspection"].includes(b.status) && <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={busy} onClick={() => transition("start_work")}>Start work</button>}
      {b.status === "in_progress" && (
        <>
          <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={() => transition("complete")}><CheckCircle size={13} /> Sign off</button>
          <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={busy} onClick={() => transition("partial_complete")}>Partly done</button>
        </>
      )}
      {["completed", "partially_completed"].includes(b.status) && <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={() => { setPanel("card"); setErr("") }}><ClipboardList size={13} /> Issue service card</button>}
      {!CLOSED.includes(b.status) && <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={busy} onClick={remind}><Bell size={13} /> Remind</button>}
      {EDITABLE.includes(b.status) && <Link href={`/dashboard/fundi/${b.id}/edit`} className="g-btn g-btn-sm g-btn-ghost"><Pencil size={13} /> Edit</Link>}
      {CANCELLABLE.includes(b.status) && (
        <DeleteRecordButton endpoint={`/api/gereji-v2/bookings/${b.id}/transition`} method="POST" body={{ action: "cancel" }}
          label="Cancel" askReason confirmText="Cancel this booking?" onDone={async () => { await onChanged(`${b.booking_number} cancelled.`); onClose() }} />
      )}
    </div>
  )

  return (
    <Modal title={`${b.booking_number} · ${cap(b.status)}`} onClose={onClose} footer={footer} wide>
      <div style={{ display: "grid", gap: 14 }}>
        {panel === "none" && (
          <dl className="mw-facts">
            <div><dt>Asset</dt><dd><Link href={`/dashboard/assets/${b.asset_id}`} className="g-link">{b.asset_name ?? "Asset"}</Link> <span className="g-td-muted">{b.registration_or_hull ?? b.permanent_code ?? ""}</span></dd></div>
            <div><dt>Customer</dt><dd>{b.customer_name ? <Link href={`/dashboard/customers/${b.customer_id}`} className="g-link">{b.customer_name}</Link> : "—"}{b.customer_phone ? ` · ${b.customer_phone}` : ""}</dd></div>
            <div><dt>When</dt><dd>{fmtWhen(b.preferred_date ?? null)}</dd></div>
            <div><dt>Where</dt><dd>{location ?? "—"}</dd></div>
            {b.service_contact_name && <div><dt>Contact on site</dt><dd>{b.service_contact_name}{b.service_contact_phone ? ` · ${b.service_contact_phone}` : ""}</dd></div>}
            {b.acting_staff_name && <div><dt>Booked by</dt><dd>{b.acting_staff_name}{b.booking_channel ? ` (${b.booking_channel.replace(/_/g, " ")})` : ""}</dd></div>}
            {Number(b.customer_estimate_total) > 0 && <div><dt>Estimate</dt><dd>{b.currency} {Number(b.customer_estimate_total).toLocaleString("en-GB")}</dd></div>}
            {tasks.length > 0 && <div className="is-full"><dt>Work asked for</dt><dd>{tasks.map(t => t.title).join(" · ")}</dd></div>}
            {b.customer_instructions && <div className="is-full"><dt>Instructions</dt><dd>{b.customer_instructions}</dd></div>}
          </dl>
        )}

        {panel === "estimate" && (
          <div className="mw-panel">
            <label className="g-label" htmlFor={`est-${b.id}`} style={{ margin: 0 }}>Estimate for the customer ({b.currency})</label>
            <NumberInput id={`est-${b.id}`} className="g-input" min={0} step="any" value={estimate} onChange={e => setEstimate(e.target.value)} autoFocus />
            <div className="mw-actions">
              <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={sendEstimate}>Send estimate</button>
              <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setPanel("none")}>Back</button>
            </div>
          </div>
        )}

        {panel === "card" && (
          <div className="mw-panel">
            {tasks.length > 0 && (
              <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 6 }}>
                <legend className="g-label" style={{ marginBottom: 4 }}>What happened to each task</legend>
                {tasks.map((t, i) => (
                  <div key={i} style={{ display: "grid", gap: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 13, flex: "1 1 140px", minWidth: 0 }}>{t.title}</span>
                      <div role="radiogroup" aria-label={`Outcome for ${t.title}`} style={{ display: "inline-flex", gap: 4 }}>
                        {(Object.keys(OUTCOME_LABEL) as TaskOutcome[]).map(o => (
                          <button key={o} type="button" role="radio" aria-checked={outcomes[i] === o}
                            className={`g-btn g-btn-sm ${outcomes[i] === o ? "g-btn-primary" : "g-btn-ghost"}`}
                            onClick={() => setOutcomes(prev => ({ ...prev, [i]: o }))}>
                            {OUTCOME_LABEL[o]}
                          </button>
                        ))}
                      </div>
                    </div>
                    {outcomes[i] === "deferred" && (
                      <input className="g-input" aria-label={`Why ${t.title} was deferred`} placeholder="Why it was deferred, and when it is due"
                        value={deferReasons[i] ?? ""} onChange={e => setDeferReasons(prev => ({ ...prev, [i]: e.target.value }))} />
                    )}
                  </div>
                ))}
              </fieldset>
            )}
            <span className="g-label" style={{ margin: 0 }}>Parts fitted</span>
            {parts.map((p, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1.4fr) 72px auto", gap: 4 }}>
                <input className="g-input" aria-label="Part name" placeholder="Part" value={p.name}
                  onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                <input className="g-input" aria-label="Part number or serial" placeholder="Part no. / serial" value={p.part_number}
                  onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, part_number: e.target.value } : x))} />
                <NumberInput className="g-input" aria-label="Quantity" min={0} step="any" value={p.quantity}
                  onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" aria-label="Remove part" onClick={() => setParts(prev => prev.filter((_, j) => j !== i))}><X size={13} /></button>
              </div>
            ))}
            <button type="button" className="g-btn g-btn-sm g-btn-ghost" style={{ justifySelf: "start" }} onClick={() => setParts(prev => [...prev, { ...EMPTY_PART }])}><Plus size={13} /> Add part</button>
            <label className="g-label" htmlFor={`find-${b.id}`} style={{ margin: 0 }}>Findings and work done</label>
            <textarea id={`find-${b.id}`} className="g-textarea" rows={3} value={findings} onChange={e => setFindings(e.target.value)} />
            <div className="mw-actions">
              <button type="button" className="g-btn g-btn-sm g-btn-primary" disabled={busy} onClick={issueServiceCard}>Issue card</button>
              <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setPanel("none")}>Back</button>
            </div>
          </div>
        )}

        {err && <div className="g-alert" role="alert" style={{ background: "color-mix(in srgb, var(--st-red, #b02840) 12%, transparent)", color: "var(--st-red, #b02840)" }}>{err}</div>}
      </div>
    </Modal>
  )
}
