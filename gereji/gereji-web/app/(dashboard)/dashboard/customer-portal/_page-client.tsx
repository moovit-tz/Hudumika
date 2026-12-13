"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { Bell, CalendarCheck, FileCheck2, Printer, ShieldCheck } from "lucide-react"

function twoDaysFromNowIso(): string {
  return new Date(Date.now() + 2 * 86_400_000).toISOString()
}

interface PortalData {
  assets: Array<{
    id: string; permanent_code: string; name: string; industry_key: string;
    registration_or_hull?: string; current_meter: number; meter_type: string;
  }>
  service_cards: Array<{
    id: string; card_number: string; asset_id: string; provider_name: string;
    service_date: string; meter_reading: number; meter_unit: string;
    components_serviced: Array<{ name?: string; status?: string }>
    parts_fitted: Array<{ name?: string; part_number?: string; quantity?: number }>
    findings?: string
    deferred_work: Array<{ title?: string; reason?: string }>
    next_due_summary: Array<Record<string, unknown>>
    signed_off_name?: string
  }>
  due_items: Array<{
    id: string; asset_id: string; title: string; status: string;
    due_reason?: string; next_due_at?: string | null; next_due_meter?: number | null; meter_unit?: string;
  }>
  reminders: Array<{
    id: string; asset_id: string; customer_id: string; reminder_kind: string;
    trigger_reason: string; sent_by_name?: string; delivery_state: string;
  }>
  bookings: Array<{
    id: string; booking_number: string; asset_id: string; status: string
    preferred_date?: string | null; booking_channel?: string
    acting_staff_name?: string | null; acting_staff_role?: string | null
    service_contact_name?: string | null; service_contact_phone?: string | null
    customer_instructions?: string | null; approval_state?: string
    customer_estimate_total: number; currency: string; estimate_status: string
    requested_tasks?: Array<{ title: string }>
  }>
}

export default function CustomerPortalPage() {
  const [data, setData] = useState<PortalData | null>(null)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  async function load() {
    setErr("")
    const res = await fetch("/api/gereji-v2/customer-portal")
    if (res.ok) setData(await res.json())
    else setErr("Unable to load your digital service cards.")
  }

  useEffect(() => {
    let active = true
    fetch("/api/gereji-v2/customer-portal")
      .then(async (res) => {
        if (!active) return
        if (res.ok) setData(await res.json())
        else setErr("Unable to load your digital service cards.")
      })
      .catch(() => {
        if (active) setErr("Unable to load your digital service cards.")
      })
    return () => { active = false }
  }, [])

  async function bookFromReminder(r: PortalData["reminders"][number]) {
    setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: r.customer_id,
        asset_id: r.asset_id,
        source_reminder_id: r.id,
        requested_tasks: [{ title: r.trigger_reason }],
        preferred_date: twoDaysFromNowIso(),
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg(`Booking ${d.booking?.booking_number ?? ""} created from your reminder.`)
      await load()
    } else {
      setErr(d.error ?? "Could not create booking")
    }
  }

  async function decideBookingEstimate(bookingId: string, action: "approve_estimate" | "decline_estimate") {
    setMsg(""); setErr("")
    const res = await fetch(`/api/gereji-v2/bookings/${bookingId}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg(`Estimate ${action === "approve_estimate" ? "approved" : "declined"}.`)
      await load()
    } else {
      setErr(d.error ?? "Could not update approval")
    }
  }

  return (
    <>
      <Header title="Customer Digital Service Cards" />
      <main className="g-main" style={{ display: "grid", gap: 18 }}>
        {msg && <div className="g-alert" style={{ background: "rgba(255,153,0,0.14)", border: "1px solid rgba(255,153,0,0.4)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Bell size={18} /> Active Reminders &amp; Next Due</h2>
            <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => window.print()}>
              <Printer size={13} /> Print Service Report
            </button>
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            {(data?.reminders ?? []).map((r) => (
              <div key={r.id} className="g-card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <span className="g-badge" style={{ marginRight: 8 }}>{r.reminder_kind}</span>
                  <strong>{r.trigger_reason}</strong>
                  {r.sent_by_name && <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Sent by {r.sent_by_name}</div>}
                </div>
                <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => bookFromReminder(r)}>
                  <CalendarCheck size={13} /> Book Service Now
                </button>
              </div>
            ))}
            {(data?.reminders ?? []).length === 0 && (
              <div className="g-td-muted">No active reminders at the moment.</div>
            )}
          </div>
        </section>

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><CalendarCheck size={18} /> Service Bookings &amp; Approvals ({data?.bookings.length ?? 0})</h2>
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            {(data?.bookings ?? []).map((b) => {
              const asset = data?.assets.find((a) => a.id === b.asset_id)
              return (
                <div key={b.id} className="g-card" style={{ padding: 12, display: "grid", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <span>
                      <code>{b.booking_number}</code> ·{" "}
                      <Link href={`/dashboard/assets/${b.asset_id}`} style={{ fontWeight: 700, color: "inherit" }}>
                        {asset?.name ?? b.asset_id}
                      </Link>
                    </span>
                    <span style={{ display: "inline-flex", gap: 6 }}>
                      <span className="g-badge">{b.status.replace(/_/g, " ")}</span>
                      {b.booking_channel && <span className="g-badge g-badge-gray">{b.booking_channel.replace(/_/g, " ")}</span>}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>
                    {b.preferred_date ? `Slot: ${new Date(b.preferred_date).toLocaleString()} · ` : ""}
                    {b.acting_staff_name ? `Requested by: ${b.acting_staff_name} · ` : ""}
                    {b.service_contact_name ? `Contact: ${b.service_contact_name}${b.service_contact_phone ? ` (${b.service_contact_phone})` : ""} · ` : ""}
                    Approval: {(b.approval_state ?? "none").replace(/_/g, " ")}
                  </div>
                  {b.customer_instructions && <div style={{ fontSize: 13 }}><strong>Instructions:</strong> {b.customer_instructions}</div>}
                  {b.estimate_status === "sent" && (
                    <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                      <span style={{ fontSize: 13 }}>Estimate: <strong>{b.currency} {Number(b.customer_estimate_total).toLocaleString()}</strong></span>
                      <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => decideBookingEstimate(b.id, "approve_estimate")}>Approve estimate</button>
                      <button type="button" className="g-btn g-btn-sm g-btn-outline" onClick={() => decideBookingEstimate(b.id, "decline_estimate")}>Decline</button>
                    </div>
                  )}
                </div>
              )
            })}
            {(data?.bookings ?? []).length === 0 && (
              <div className="g-td-muted">No bookings yet.</div>
            )}
          </div>
        </section>

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><FileCheck2 size={18} /> Digital Service Cards ({data?.service_cards.length ?? 0})</h2>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 14 }}>
            {(data?.service_cards ?? []).map((c) => {
              const asset = data?.assets.find((a) => a.id === c.asset_id)
              const done = (c.components_serviced ?? []).filter((x) => x?.status === "completed").map((x) => x.name ?? String(x))
              const notDone = (c.components_serviced ?? []).filter((x) => x?.status === "not_done").map((x) => x.name ?? String(x))
              return (
                <article key={c.id} className="g-card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <code>{c.card_number}</code>
                    <span className="g-badge" style={{ background: "rgba(140, 138, 132,0.14)", color: "#3f434b" }}>
                      <ShieldCheck size={11} /> Signed by {c.signed_off_name ?? "Provider"}
                    </span>
                  </div>
                  <strong>
                    <Link href={`/dashboard/assets/${c.asset_id}`} style={{ color: "inherit" }}>
                      {asset?.name ?? c.asset_id} {asset?.registration_or_hull ? `(${asset.registration_or_hull})` : ""}
                    </Link>
                  </strong>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>
                    Provider: {c.provider_name} · Date: {new Date(c.service_date).toLocaleDateString()} · Meter: {Number(c.meter_reading ?? 0).toLocaleString()} {c.meter_unit}
                  </div>
                  {done.length > 0 && <div style={{ fontSize: 13 }}><strong>Work done:</strong> {done.join(", ")}</div>}
                  {notDone.length > 0 && <div style={{ fontSize: 13 }}><strong>Not done:</strong> {notDone.join(", ")}</div>}
                  {c.parts_fitted?.length > 0 && (
                    <div style={{ fontSize: 13 }}>
                      <strong>Parts fitted:</strong>{" "}
                      {c.parts_fitted.map((p) => `${p.name ?? String(p)}${p.part_number ? ` (${p.part_number})` : ""}${Number(p.quantity) > 1 ? ` ×${Number(p.quantity)}` : ""}`).join(", ")}
                    </div>
                  )}
                  {c.findings && <div style={{ fontSize: 13 }}><strong>Findings:</strong> {c.findings}</div>}
                  {c.deferred_work?.length > 0 && (
                    <div style={{ fontSize: 12, color: "#9a5800", background: "rgba(255,153,0,0.10)", padding: "6px 8px", borderRadius: 8 }}>
                      <strong>Deferred / Follow-up:</strong>{" "}
                      {c.deferred_work.map((d) => (d.title ?? String(d)) + (d.reason ? ` — ${d.reason}` : "")).join("; ")}
                    </div>
                  )}
                </article>
              )
            })}
            {(data?.service_cards ?? []).length === 0 && (
              <div className="g-td-muted">No digital service cards issued yet.</div>
            )}
          </div>
        </section>
      </main>
    </>
  )
}
