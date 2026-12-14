"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { KeyRound, X } from "lucide-react"
import type { HireRate } from "@/lib/data/hire-labels"

const BASIS: Record<string, string> = { elapsed_hour: "By the hour", meter_hour: "By meter hour", day: "By the day" }
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** Popup: reserve a unit for an agreed period. The unit can't be booked twice for the same time. */
export function NewHireDialog({ rates, customers, preselect, onClose }: { rates: HireRate[]; customers: { id: string; name: string }[]; preselect?: string; onClose: () => void }) {
  const router = useRouter()
  const units = useMemo(() => [...new Map(rates.map(r => [r.asset_id, `${r.permanent_code} · ${r.asset_name}`])).entries()], [rates])
  const [assetId, setAssetId] = useState(preselect && units.some(([id]) => id === preselect) ? preselect : units[0]?.[0] ?? "")
  const options = rates.filter(r => r.asset_id === assetId)
  const [basis, setBasis] = useState(options[0]?.basis ?? "day")
  const rate = options.find(r => r.basis === basis) ?? options[0]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // One key per form, so a retried submit can't create a second contract.
  const [key] = useState(() => crypto.randomUUID())
  const [now] = useState(() => { const d = new Date(); d.setMinutes(0, 0, 0); return d })

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const r = await fetch("/api/hire/contracts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      asset_id: assetId, basis: rate?.basis, customer_id: f.get("customer_id"),
      agreed_start: new Date(String(f.get("start"))).toISOString(), agreed_end: new Date(String(f.get("end"))).toISOString(),
      notes: f.get("notes") || undefined, request_key: key,
    }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setBusy(false); setError(d.error ?? "Couldn't reserve the unit"); return }
    router.push(`/dashboard/hire/${d.id}`)
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal hcx-modal" role="dialog" aria-modal="true" aria-labelledby="hcx-new-t" onSubmit={submit}>
        <div className="g-modal-header">
          <div className="g-modal-title" id="hcx-new-t"><KeyRound size={16} /> New hire</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body">
          {rates.length === 0 ? <p style={{ margin: 0 }}>No unit has a hire rate yet. <Link href="/dashboard/hire/rates">Set a rate card</Link> first.</p> : (<>
            <div className="hcx-fields">
              <label className="g-form-group is-wide" style={{ margin: 0 }}><span className="g-label">Unit</span>
                <select className="g-input" value={assetId} onChange={e => { setAssetId(e.target.value); setBasis(rates.find(r => r.asset_id === e.target.value)?.basis ?? "day") }}>
                  {units.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Charged</span>
                <select className="g-input" value={rate?.basis} onChange={e => setBasis(e.target.value as HireRate["basis"])}>
                  {options.map(o => <option key={o.basis} value={o.basis}>{BASIS[o.basis]}</option>)}</select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Customer</span>
                <select name="customer_id" className="g-input" required defaultValue=""><option value="" disabled>Choose…</option>
                  {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">From</span><input name="start" type="datetime-local" required defaultValue={localInput(now)} className="g-input" /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Until</span><input name="end" type="datetime-local" required defaultValue={localInput(new Date(now.getTime() + 86400000))} className="g-input" /></label>
              <label className="g-form-group is-wide" style={{ margin: 0 }}><span className="g-label">Notes</span><textarea name="notes" rows={2} maxLength={2000} className="g-input" /></label>
            </div>
            {rate && <p className="g-td-sm" style={{ margin: 0 }}>
              {rate.currency} {rate.rate.toLocaleString()} per {rate.basis === "day" ? "day" : rate.basis === "meter_hour" ? "meter hour" : "hour"}
              {rate.minimum_units > 0 ? `, minimum ${rate.minimum_units}` : ""}; late {rate.currency} {rate.late_rate.toLocaleString()} per {rate.basis === "day" ? "day" : "hour"} after {rate.grace_minutes} min
              {rate.deposit_amount > 0 ? `; deposit ${rate.currency} ${rate.deposit_amount.toLocaleString()} before it goes out` : ""}.</p>}
          </>)}
          {error && <div role="alert" style={{ color: "var(--st-red)" }}>{error}</div>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="g-btn g-btn-primary g-btn-sm" disabled={busy || !rate}>{busy ? "Reserving…" : "Reserve"}</button>
        </div>
      </form>
    </div>, document.body)
}
