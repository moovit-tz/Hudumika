"use client"

import { useEffect, useState } from "react"
import { Header } from "@/components/layout/header"
import { Bell, CalendarCheck, FileCheck2, Printer, ShieldCheck } from "lucide-react"

interface PortalData {
  assets: Array<{
    id: string; permanent_code: string; name: string; industry_key: string;
    registration_or_hull?: string; current_meter: number; meter_type: string;
  }>
  service_cards: Array<{
    id: string; card_number: string; asset_id: string; provider_name: string;
    service_date: string; meter_reading: number; meter_unit: string;
    components_serviced: any[]; parts_fitted: any[]; findings?: string;
    deferred_work: any[]; next_due_summary: any[]; signed_off_name?: string;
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
    id: string; booking_number: string; asset_id: string; status: string;
    customer_estimate_total: number; currency: string; estimate_status: string;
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

  useEffect(() => { load() }, [])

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
        preferred_date: new Date(Date.now() + 2 * 86_400_000).toISOString(),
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
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><FileCheck2 size={18} /> Digital Service Cards ({data?.service_cards.length ?? 0})</h2>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 14 }}>
            {(data?.service_cards ?? []).map((c) => {
              const asset = data?.assets.find((a) => a.id === c.asset_id)
              return (
                <article key={c.id} className="g-card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <code>{c.card_number}</code>
                    <span className="g-badge" style={{ background: "rgba(16,185,129,0.14)", color: "#047857" }}>
                      <ShieldCheck size={11} /> Signed by {c.signed_off_name ?? "Provider"}
                    </span>
                  </div>
                  <strong>{asset?.name ?? c.asset_id} {asset?.registration_or_hull ? `(${asset.registration_or_hull})` : ""}</strong>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>
                    Provider: {c.provider_name} · Date: {new Date(c.service_date).toLocaleDateString()} · Meter: {Number(c.meter_reading ?? 0).toLocaleString()} {c.meter_unit}
                  </div>
                  {c.findings && <div style={{ fontSize: 13 }}><strong>Findings:</strong> {c.findings}</div>}
                  {c.deferred_work?.length > 0 && (
                    <div style={{ fontSize: 12, color: "#9a5800", background: "rgba(255,153,0,0.10)", padding: "6px 8px", borderRadius: 8 }}>
                      <strong>Deferred / Follow-up:</strong> {c.deferred_work.map((d: any) => d.title ?? String(d)).join(", ")}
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
