"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** Record a generator load test with its operating context (Hudumika keeps tests append-only). */
export function LoadTestForm({ assetId }: { assetId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  if (!open) return <div style={{ marginTop: 10 }}><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>Record a load test</button></div>
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const n = (k: string) => (f.get(k) === "" || f.get(k) == null ? undefined : Number(f.get(k)))
    const r = await fetch(`/api/specialist/assets/${assetId}/load-tests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      tested_at: new Date(String(f.get("at"))).toISOString(), rated_kw: n("rated"), load_kw: n("load"), duration_minutes: n("minutes"), fuel_litres: n("fuel"),
      voltage_v: n("volts"), frequency_hz: n("hz"), meter_start: n("m0"), meter_end: n("m1"), meter_source: f.get("source"), result: f.get("result"), notes: f.get("notes") || undefined,
    }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Couldn't record the test"); return }
    setOpen(false); router.refresh()
  }
  const field = (name: string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span><NumberInput name={name} className="g-input" step="any" min="0" {...extra} /></label>)
  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 10, marginTop: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))" }}>
      <label className="g-form-group" style={{ margin: 0, gridColumn: "1 / -1" }}><span className="g-label">Tested at</span><input name="at" type="datetime-local" required defaultValue={localInput(new Date())} className="g-input" /></label>
      {field("rated", "Rated kW", { required: true })}{field("load", "Load applied kW", { required: true })}{field("minutes", "Duration (min)", { required: true })}
      {field("fuel", "Fuel used (L)")}{field("volts", "Voltage")}{field("hz", "Frequency (Hz)")}{field("m0", "Hour meter at start")}{field("m1", "Hour meter at end")}
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Readings from</span>
        <select name="source" className="g-input"><option value="controller">Controller</option><option value="hour_meter">Hour meter</option><option value="telemetry">Telemetry</option><option value="manual">Manual</option></select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Result</span>
        <select name="result" className="g-input"><option value="pass">Pass</option><option value="fail">Fail</option></select></label>
      <label className="g-form-group" style={{ margin: 0, gridColumn: "1 / -1" }}><span className="g-label">Notes</span><input name="notes" maxLength={2000} className="g-input" /></label>
      {error && <span role="alert" style={{ color: "var(--st-red)", gridColumn: "1 / -1" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8, gridColumn: "1 / -1" }}>
        <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Saving…" : "Save test"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}
