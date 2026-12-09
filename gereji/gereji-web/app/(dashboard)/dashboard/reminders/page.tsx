"use client"

import { useEffect, useState } from "react"
import { Header } from "@/components/layout/header"
import { Bell, Mail, Play } from "lucide-react"

export default function RemindersPage() {
  const [reminders, setReminders] = useState<any[]>([])
  const [captured, setCaptured] = useState<any[]>([])
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  async function load() {
    setErr("")
    const res = await fetch("/api/gereji-v2/reminders")
    if (res.ok) {
      const d = await res.json()
      setReminders(d.reminders ?? [])
      setCaptured(d.local_comms_capture ?? [])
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
      setMsg(`Evaluated ${d.evaluated} due items: ${d.sent_count} sent, ${d.deduplicated_count} deduplicated, ${d.suppressed_count} suppressed.`)
      await load()
    } else {
      setErr(d.error ?? "Evaluation failed")
    }
  }

  return (
    <>
      <Header title="Actionable Service Reminders" />
      <main className="g-main" style={{ display: "grid", gap: 18 }}>
        {msg && <div className="g-alert" style={{ background: "rgba(255,153,0,0.14)", border: "1px solid rgba(255,153,0,0.4)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Bell size={18} /> Service Reminders ({reminders.length})</h2>
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={runEval}>
              <Play size={13} /> Run Due-Schedule Evaluation
            </button>
          </div>
          <div className="g-table-wrap">
            <table className="g-table">
              <thead><tr><th>Asset</th><th>Customer</th><th>Kind</th><th>Trigger Reason</th><th>Channel / State</th></tr></thead>
              <tbody>
                {reminders.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.asset_name}</strong> <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>{r.permanent_code}</div></td>
                    <td>{r.customer_name}</td>
                    <td><span className="g-badge">{r.reminder_kind}</span></td>
                    <td>{r.trigger_reason}</td>
                    <td><code>{r.channel}</code> · <span className="g-badge">{r.delivery_state}</span></td>
                  </tr>
                ))}
                {reminders.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--g-text-muted)" }}>No reminders yet.</td></tr>}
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
