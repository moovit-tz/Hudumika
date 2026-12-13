"use client"

import { useState, useTransition } from "react"
import { sendReport } from "./actions"
import { NumberInput } from "@/components/ui/number-input"

export function ContractorReport({ token }: { token: string }) {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // One key per form, so resending after a network hiccup can't file the report twice.
  const [key, setKey] = useState(() => crypto.randomUUID())
  return (
    <form className="g-card" style={{ display: "grid", gap: 10, padding: 16 }} onSubmit={e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); const form = e.currentTarget
      start(async () => {
        const r = await sendReport(token, { summary: String(f.get("summary")), hours: f.get("hours") ? Number(f.get("hours")) : undefined, charge: Number(f.get("charge")),
          invoice_ref: f.get("ref") ? String(f.get("ref")) : undefined, report_key: key })
        if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
        setMsg({ ok: true, text: "Sent. The workshop will review it." }); setKey(crypto.randomUUID()); form.reset()
      })
    }}>
      <strong>Report your work</strong>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">What you did and found</span><textarea name="summary" required minLength={5} rows={4} maxLength={4000} className="g-input" /></label>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))" }}>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Hours</span><NumberInput name="hours" min="0" step="0.25" className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Your charge</span><NumberInput name="charge" min="0" step="0.01" required className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Your invoice number</span><input name="ref" maxLength={100} className="g-input" /></label>
      </div>
      {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</span>}
      <div><button className="g-btn g-btn-primary" disabled={pending}>{pending ? "Sending…" : "Send report"}</button></div>
    </form>
  )
}
