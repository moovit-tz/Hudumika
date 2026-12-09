"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Bell, CheckCircle, ClipboardList, Pencil, Plus, Wrench } from "lucide-react"

interface Booking {
  id: string
  booking_number: string
  customer_id: string
  customer_name?: string
  asset_id: string
  asset_name?: string
  permanent_code?: string
  industry_key: string
  status: string
  preferred_date?: string | null
  customer_estimate_total: number | string
  currency: string
  requested_tasks: Array<{ title: string; service_item_id?: string }>
}

/** Mirrors gereji-api TRANSITION_FROM / EDITABLE_STATUSES so only legal buttons show. */
const EDITABLE = ["requested", "assigned", "accepted", "rescheduled"]
const CANCELLABLE = ["requested", "assigned", "accepted", "in_inspection", "estimated", "approved", "rescheduled"]
const CLOSED = ["completed", "partially_completed", "cancelled", "declined"]

export default function FundiWorkspacePage() {
  const [bookings, setBookings] = useState<Booking[] | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [estimateFor, setEstimateFor] = useState<string | null>(null)
  const [estimate, setEstimate] = useState("")
  const [cardFor, setCardFor] = useState<string | null>(null)
  const [findings, setFindings] = useState("")

  async function load() {
    setErr("")
    const res = await fetch("/api/gereji-v2/bookings")
    const d = await res.json().catch(() => ({}))
    if (res.ok) setBookings(d.bookings ?? [])
    else { setBookings([]); setErr(d.error ? `Could not load bookings: ${d.error}` : "Could not load fundi assignments & bookings.") }
  }

  useEffect(() => { load() }, [])

  async function transition(id: string, action: string, extra: Record<string, unknown> = {}) {
    setMsg(""); setErr("")
    const res = await fetch(`/api/gereji-v2/bookings/${id}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) { setMsg(`Booking updated: ${action.replace(/_/g, " ")}.`); await load(); return true }
    setErr(d.error ?? "Action failed")
    return false
  }

  async function sendEstimate(b: Booking) {
    const amount = Number(estimate)
    if (!(amount > 0)) { setErr("Enter the estimate amount."); return }
    if (await transition(b.id, "send_estimate", { customer_estimate_total: amount })) { setEstimateFor(null); setEstimate("") }
  }

  async function issueServiceCard(b: Booking) {
    setMsg(""); setErr("")
    if (!findings.trim()) { setErr("Write what you found and did."); return }
    const res = await fetch("/api/gereji-v2/service-cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset_id: b.asset_id,
        customer_id: b.customer_id,
        booking_id: b.id,
        components_serviced: (b.requested_tasks ?? []).map((t) => ({ name: t.title, status: b.status === "completed" ? "completed" : "partial" })),
        findings: findings.trim(),
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) { setMsg(`Digital Service Card ${d.card?.card_number ?? ""} issued to customer.`); setCardFor(null); setFindings("") }
    else setErr(d.error ?? "Could not issue digital service card")
  }

  async function sendManualReminder(b: Booking) {
    setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/reminders/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset_id: b.asset_id,
        customer_id: b.customer_id,
        reason: `Follow-up service reminder for ${b.asset_name ?? "your asset"} (${b.booking_number})`,
        channel: "in_app",
        dedupe_key: `manual:${b.id}:${new Date().toISOString().slice(0, 10)}`,
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) setMsg(d.deduplicated ? "Reminder already sent today (deduplicated)." : "Customer reminder sent & captured.")
    else setErr(d.error ?? "Failed to send reminder")
  }

  const visible = (bookings ?? []).filter(b => showClosed || !CLOSED.includes(b.status))
  const closedCount = (bookings ?? []).filter(b => CLOSED.includes(b.status)).length

  return (
    <>
      <Header title="Fundi & Technician Workspace" />
      <main className="g-main" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Link href="/dashboard/fundi/new" className="g-btn g-btn-primary"><Plus size={14} /> New booking</Link>
          {closedCount > 0 && (
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Show closed ({closedCount})
            </label>
          )}
        </div>
        {msg && <div className="g-alert" style={{ background: "rgba(255,153,0,0.14)", border: "1px solid rgba(255,153,0,0.4)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14 }}>
          {visible.map((b) => (
            <article key={b.id} className="g-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Wrench size={15} /> {b.booking_number}</strong>
                <span className="g-badge">{b.status.replace(/_/g, " ")}</span>
              </div>
              <div style={{ fontSize: 13 }}>
                <div><strong>{b.asset_name ?? b.asset_id}</strong> ({b.permanent_code ?? b.industry_key})</div>
                {b.customer_name && <div style={{ color: "var(--g-text-muted)" }}>Customer: {b.customer_name}</div>}
                {b.preferred_date && <div style={{ color: "var(--g-text-muted)" }}>Preferred: {new Date(b.preferred_date).toLocaleString()}</div>}
                {Number(b.customer_estimate_total) > 0 && <div style={{ color: "var(--g-text-muted)" }}>Estimate: {b.currency} {Number(b.customer_estimate_total).toLocaleString()}</div>}
                {b.requested_tasks?.length > 0 && (
                  <div style={{ marginTop: 6, fontSize: 12, color: "var(--g-text-muted)" }}>
                    Tasks: {b.requested_tasks.map((t) => t.title).join(" · ")}
                  </div>
                )}
              </div>

              {estimateFor === b.id && (
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <label className="g-label" htmlFor={`est-${b.id}`} style={{ margin: 0 }}>Estimate ({b.currency})</label>
                  <input id={`est-${b.id}`} className="g-input" type="number" min={0} step="any" style={{ width: 140 }} value={estimate} onChange={e => setEstimate(e.target.value)} />
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => sendEstimate(b)}>Send</button>
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setEstimateFor(null)}>Close</button>
                </div>
              )}
              {cardFor === b.id && (
                <div style={{ display: "grid", gap: 6 }}>
                  <label className="g-label" htmlFor={`find-${b.id}`} style={{ margin: 0 }}>Findings and work done</label>
                  <textarea id={`find-${b.id}`} className="g-textarea" rows={3} value={findings} onChange={e => setFindings(e.target.value)} />
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => issueServiceCard(b)}>Issue card</button>
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setCardFor(null)}>Close</button>
                  </div>
                </div>
              )}

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto" }}>
                {["requested", "assigned", "rescheduled"].includes(b.status) && (
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => transition(b.id, "accept")}>Accept</button>
                )}
                {b.status === "accepted" && (
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => transition(b.id, "inspect")}>Start Inspection</button>
                )}
                {["accepted", "in_inspection"].includes(b.status) && (
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => { setEstimateFor(b.id); setEstimate("") }}>Send Estimate</button>
                )}
                {["approved", "accepted", "in_inspection"].includes(b.status) && (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => transition(b.id, "start_work")}>Start Work</button>
                )}
                {b.status === "in_progress" && (
                  <>
                    <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => transition(b.id, "complete")}><CheckCircle size={13} /> Sign Off</button>
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => transition(b.id, "partial_complete")}>Partly done</button>
                  </>
                )}
                {["completed", "partially_completed"].includes(b.status) && (
                  <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => { setCardFor(b.id); setFindings("") }}><ClipboardList size={13} /> Issue Service Card</button>
                )}
                {!CLOSED.includes(b.status) && (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => sendManualReminder(b)}><Bell size={13} /> Remind</button>
                )}
                {EDITABLE.includes(b.status) && (
                  <Link href={`/dashboard/fundi/${b.id}/edit`} className="g-btn g-btn-sm g-btn-ghost"><Pencil size={13} /> Edit</Link>
                )}
                {CANCELLABLE.includes(b.status) && (
                  <DeleteRecordButton
                    endpoint={`/api/gereji-v2/bookings/${b.id}/transition`} method="POST" body={{ action: "cancel" }}
                    label="Cancel" askReason confirmText="Cancel this booking?" onDone={load}
                  />
                )}
              </div>
            </article>
          ))}
          {bookings !== null && visible.length === 0 && (
            <div className="g-card" style={{ padding: 28, textAlign: "center", color: "var(--g-text-muted)" }}>
              No open bookings. Create one with <strong>New booking</strong>, or they arrive from customer reminders and service requests.
            </div>
          )}
        </div>
      </main>
    </>
  )
}
