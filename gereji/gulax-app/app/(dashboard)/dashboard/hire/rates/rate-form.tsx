"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"

type Asset = { id: string; label: string; hours: boolean }

/** Set or replace one unit's rate for one basis (manager only; Hudumika checks the role). */
export function RateForm({ assets, currency }: { assets: Asset[]; currency: string }) {
  const router = useRouter()
  const [assetId, setAssetId] = useState(assets[0]?.id ?? "")
  const [basis, setBasis] = useState("day")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const hours = assets.find(a => a.id === assetId)?.hours ?? false
  const unit = basis === "day" ? "day" : "hour"

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setMsg(null)
    const f = new FormData(e.currentTarget)
    const n = (k: string) => (f.get(k) === "" || f.get(k) == null ? undefined : Number(f.get(k)))
    const r = await fetch("/api/hire/rates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      asset_id: assetId, basis, currency: String(f.get("currency") || currency).toUpperCase(), rate: n("rate"), minimum_units: n("minimum_units") ?? 0,
      rounding: f.get("rounding"), grace_minutes: n("grace_minutes") ?? 0, late_rate: n("late_rate"), deposit_amount: n("deposit_amount") ?? 0,
    }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? "Couldn't save the rate" }); return }
    setMsg({ ok: true, text: "Saved. New hires use this rate." }); router.refresh()
  }

  if (assets.length === 0) return <div className="g-card" style={{ padding: 16 }}>Add the equipment under Fleet &amp; Equipment first; anything there can be hired out.</div>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 16 }} aria-label="Set a hire rate">
      <strong>Set a rate</strong>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Unit</span>
        <select className="g-input" value={assetId} onChange={e => setAssetId(e.target.value)}>{assets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Charged</span>
        <select className="g-input" value={basis} onChange={e => setBasis(e.target.value)}>
          <option value="day">By the day</option><option value="elapsed_hour">By the hour (clock time out)</option>
          {hours && <option value="meter_hour">By meter hour (hours run)</option>}
        </select></label>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 140px), 1fr))" }}>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Rate per {unit}</span><input name="rate" type="number" min="0" step="0.01" required className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Currency</span><input name="currency" defaultValue={currency} maxLength={3} className="g-input" style={{ textTransform: "uppercase" }} /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Minimum {unit}s</span><input key={`min-${basis}`} name="minimum_units" type="number" min="0" step="0.5" defaultValue={basis === "day" ? 1 : 0} className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Late rate per {unit}</span><input name="late_rate" type="number" min="0" step="0.01" placeholder="Same as rate" className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Grace (minutes)</span><input key={`grace-${basis}`} name="grace_minutes" type="number" min="0" max="1440" defaultValue={basis === "day" ? 60 : 15} className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Deposit</span><input name="deposit_amount" type="number" min="0" step="0.01" defaultValue={0} className="g-input" /></label>
      </div>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Part {unit}s</span>
        <select key={`round-${basis}`} name="rounding" className="g-input" defaultValue={basis === "day" ? "half_up" : "up"}>
          <option value="up">Round up to a whole {unit}</option><option value="half_up">Round up to the half {unit}</option><option value="exact">Charge exactly</option>
        </select></label>
      {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</span>}
      <button className="g-btn g-btn-primary" disabled={busy || !assetId}>{busy ? "Saving…" : "Save rate"}</button>
    </form>
  )
}
