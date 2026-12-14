"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Tag, X } from "lucide-react"
import type { HireRate } from "@/lib/data/hire-labels"
import { NumberInput } from "@/components/ui/number-input"

export type RateAsset = { id: string; label: string; hours: boolean }

/** Popup: set or replace one unit's rate for one basis (manager only; Hudumika checks the role). */
export function RateDialog({ assets, currency, editing, onClose, onSaved }: {
  assets: RateAsset[]; currency: string; editing: HireRate | null; onClose: () => void; onSaved: (text: string) => void
}) {
  const [assetId, setAssetId] = useState(editing?.asset_id ?? assets[0]?.id ?? "")
  const [basis, setBasis] = useState<string>(editing?.basis ?? "day")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const hours = assets.find(a => a.id === assetId)?.hours ?? false
  const unit = basis === "day" ? "day" : "hour"

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const n = (k: string) => (f.get(k) === "" || f.get(k) == null ? undefined : Number(f.get(k)))
    const r = await fetch("/api/hire/rates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      asset_id: assetId, basis, currency: String(f.get("currency") || currency).toUpperCase(), rate: n("rate"), minimum_units: n("minimum_units") ?? 0,
      rounding: f.get("rounding"), grace_minutes: n("grace_minutes") ?? 0, late_rate: n("late_rate"), deposit_amount: n("deposit_amount") ?? 0,
    }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setError(d.error ?? "Couldn't save the rate")
    onSaved(editing ? `Rate for ${editing.asset_name} replaced. Running hires keep their terms.` : "Rate saved. New hires use it.")
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal hcx-modal" role="dialog" aria-modal="true" aria-labelledby="hcx-rate-t" onSubmit={submit}>
        <div className="g-modal-header">
          <div className="g-modal-title" id="hcx-rate-t"><Tag size={16} /> {editing ? `Edit rate: ${editing.asset_name}` : "Add a rate"}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body">
          {assets.length === 0 ? <p style={{ margin: 0 }}>Add the equipment under Fleet &amp; Equipment first; anything there can be hired out.</p> : (
            <div className="hcx-fields">
              <label className="g-form-group is-wide" style={{ margin: 0 }}><span className="g-label">Unit</span>
                <select className="g-input" value={assetId} disabled={!!editing} onChange={e => setAssetId(e.target.value)}>{assets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Charged</span>
                <select className="g-input" value={basis} disabled={!!editing} onChange={e => setBasis(e.target.value)}>
                  <option value="day">By the day</option><option value="elapsed_hour">By the hour (clock time out)</option>
                  {(hours || basis === "meter_hour") && <option value="meter_hour">By meter hour (hours run)</option>}
                </select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Part {unit}s</span>
                <select key={`round-${basis}`} name="rounding" className="g-input" defaultValue={editing?.rounding ?? (basis === "day" ? "half_up" : "up")}>
                  <option value="up">Round up to a whole {unit}</option><option value="half_up">Round up to the half {unit}</option><option value="exact">Charge exactly</option>
                </select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Rate per {unit}</span><NumberInput name="rate" min="0" step="0.01" required className="g-input" defaultValue={editing?.rate} /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Currency</span><input name="currency" defaultValue={editing?.currency ?? currency} maxLength={3} className="g-input" style={{ textTransform: "uppercase" }} /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Minimum {unit}s</span><NumberInput key={`min-${basis}`} name="minimum_units" min="0" step="0.5" defaultValue={editing?.minimum_units ?? (basis === "day" ? 1 : 0)} className="g-input" /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Late rate per {unit}</span><NumberInput name="late_rate" min="0" step="0.01" placeholder="Same as rate" className="g-input" defaultValue={editing?.late_rate} /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Grace (minutes)</span><NumberInput key={`grace-${basis}`} name="grace_minutes" min="0" max="1440" defaultValue={editing?.grace_minutes ?? (basis === "day" ? 60 : 15)} className="g-input" /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Deposit</span><NumberInput name="deposit_amount" min="0" step="0.01" defaultValue={editing?.deposit_amount ?? 0} className="g-input" /></label>
            </div>)}
          {editing && <p className="g-td-sm" style={{ margin: 0 }}>Saving replaces this rate for new hires; running hires keep their terms.</p>}
          {error && <div role="alert" style={{ color: "var(--st-red)" }}>{error}</div>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="g-btn g-btn-primary g-btn-sm" disabled={busy || !assetId}>{busy ? "Saving…" : "Save rate"}</button>
        </div>
      </form>
    </div>, document.body)
}
