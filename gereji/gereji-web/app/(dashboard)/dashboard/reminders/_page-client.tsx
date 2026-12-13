"use client"

import { useEffect, useState } from "react"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { Bell, Mail, Play, Plus, RefreshCw } from "lucide-react"

export default function RemindersPage() {
  const [reminders, setReminders] = useState<any[]>([])
  const [captured, setCaptured] = useState<any[]>([])
  const [summary, setSummary] = useState<any>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  async function load() {
    setErr("")
    const res = await fetch("/api/gereji-v2/reminders")
    if (res.ok) {
      const d = await res.json()
      setReminders(d.reminders ?? [])
      setCaptured(d.local_comms_capture ?? [])
      setSummary(d.summary ?? null)
    } else {
      setErr("Could not load service reminders.")
    }
  }

  useEffect(() => { load() }, [])

  async function runEval() {
    setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/reminders/run-evaluation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg(
        `Evaluated ${d.evaluated} due items: ${d.accepted_count ?? 0} accepted, ${d.delivered_count ?? 0} delivered, ${d.queued_count ?? 0} queued, ${d.suppressed_count ?? 0} suppressed, ${d.failed_count ?? 0} failed, ${d.deduplicated_count ?? 0} deduplicated.`
      )
      await load()
    } else {
      setErr(d.error ?? "Evaluation failed")
    }
  }

  async function retryReminder(id: string) {
    setMsg(""); setErr(""); setRetryingId(id)
    try {
      const res = await fetch(`/api/gereji-v2/reminders/${id}/retry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
      const d = await res.json().catch(() => ({}))
      if (res.ok) {
        const st = d.reminder?.delivery_state ?? "updated"
        setMsg(`Reminder retried (${st}).`)
        await load()
      } else {
        setErr(d.error ?? "Retry failed")
      }
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <>
      <Header title="Actionable Service Reminders" />
      <main className="g-main" style={{ display: "grid", gap: 18 }}>
        {msg && <div className="g-alert" style={{ background: "rgba(255,153,0,0.14)", border: "1px solid rgba(255,153,0,0.4)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

        {summary && (
          <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
            {[
              { label: "Total Records", val: summary.total_count ?? 0 },
              { label: "Evaluated", val: summary.evaluated_count ?? 0 },
              { label: "Suppressed", val: summary.suppressed_count ?? 0 },
              { label: "Queued", val: summary.queued_count ?? 0 },
              { label: "Accepted", val: summary.accepted_count ?? 0 },
              { label: "Delivered", val: summary.delivered_count ?? 0 },
              { label: "Failed / Blocked", val: summary.failed_count ?? 0 },
              { label: "Local Capture", val: summary.captured_local_count ?? 0 },
            ].map((k) => (
              <div key={k.label} className="g-card" style={{ padding: 12 }}>
                <div style={{ fontSize: 11, color: "var(--g-text-muted)", fontWeight: 600 }}>{k.label}</div>
                <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{k.val}</div>
              </div>
            ))}
          </section>
        )}

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Bell size={18} /> Service Reminders ({reminders.length})</h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/dashboard/reminders/new" className="g-btn g-btn-sm g-btn-outline"><Plus size={13} /> Send a reminder</Link>
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={runEval}>
              <Play size={13} /> Run Due-Schedule Evaluation
            </button>
            </div>
          </div>
          <div className="g-table-wrap">
            <table className="g-table">
              <thead><tr><th>Asset</th><th>Customer</th><th>Kind</th><th>Trigger Reason</th><th>Channel / State</th><th>Action</th></tr></thead>
              <tbody>
                {reminders.map((r) => {
                  const canRetry = ["failed", "not_sent_no_provider", "not_sent_allowance_used"].includes(r.delivery_state)
                  return (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/dashboard/assets/${r.asset_id}`} className="g-link" style={{ fontWeight: 700 }}>
                          {r.asset_name}
                        </Link>
                        <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>{r.permanent_code}</div>
                      </td>
                      <td>
                        {r.customer_id && r.customer_name ? (
                          <Link href={`/dashboard/customers/${r.customer_id}`} className="g-link">{r.customer_name}</Link>
                        ) : (
                          r.customer_name
                        )}
                      </td>
                      <td><span className="g-badge">{r.reminder_kind}</span></td>
                      <td>
                        {r.trigger_reason}
                        {r.last_error && <div style={{ fontSize: 11, color: "#b91c1c", marginTop: 2 }}>{r.last_error}</div>}
                      </td>
                      <td>
                        <code>{r.channel}</code> · <span className="g-badge">{r.delivery_state}</span>
                        {Number(r.retry_count ?? 0) > 0 && <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>retries: {r.retry_count}</div>}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <Link
                            href={`/dashboard/bookings?action=new&customerId=${r.customer_id ?? ""}&assetId=${r.asset_id ?? ""}&reminderId=${r.id}&serviceItemId=${r.asset_service_item_id ?? ""}&task=${encodeURIComponent(r.trigger_reason ?? "")}`}
                            className="g-btn g-btn-xs g-btn-primary"
                          >
                            Book for customer
                          </Link>
                          {canRetry && (
                            <button
                              type="button"
                              className="g-btn g-btn-xs g-btn-outline"
                              disabled={retryingId === r.id}
                              onClick={() => retryReminder(r.id)}
                            >
                              <RefreshCw size={12} /> {retryingId === r.id ? "Retrying…" : "Retry"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {reminders.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--g-text-muted)" }}>No reminders yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Mail size={18} /> Local Demo Comms Capture ({captured.length})</h2>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {captured.map((c) => (
              <div key={c.id} className="g-card" style={{ padding: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--g-text-muted)" }}>
                  <span><strong>{c.channel.toUpperCase()}</strong> → {c.recipient}</span>
                  <span>{new Date(c.captured_at).toLocaleString()}</span>
                </div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>{c.subject}</div>
                <div style={{ fontSize: 13, marginTop: 2 }}>{c.body}</div>
              </div>
            ))}
            {captured.length === 0 && <div className="g-td-muted">No local communications captured yet.</div>}
          </div>
        </section>
      </main>
    </>
  )
}
