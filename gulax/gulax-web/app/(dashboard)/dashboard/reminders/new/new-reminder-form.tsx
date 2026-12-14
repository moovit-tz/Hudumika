"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Send, X } from "lucide-react"

export type ReminderAsset = { id: string; label: string; customer_id: string; owner: string }

/** Popup on the Reminders card: one reminder to one asset's owner. */
export function NewReminderDialog({ assets, onClose, onSent }: { assets: ReminderAsset[]; onClose: () => void; onSent: (state: string) => void }) {
  const [assetId, setAssetId] = useState("")
  const [reason, setReason] = useState("")
  const [channel, setChannel] = useState("sms")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const asset = assets.find(a => a.id === assetId)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!asset) return setErr("Choose the asset")
    setBusy(true); setErr("")
    const res = await fetch("/api/gulax-v2/reminders/manual", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_id: asset.id, customer_id: asset.customer_id, reason: reason.trim(), channel, dedupe_key: `manual:${asset.id}:${new Date().toISOString().slice(0, 10)}:${reason.trim().slice(0, 40)}` }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return setErr(d.error ?? d.details?.[0]?.message ?? "Couldn't send the reminder")
    onSent(d.reminder?.delivery_state ?? d.delivery_state ?? "")
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <form onSubmit={send} className="g-modal rmx-modal" role="dialog" aria-modal="true" aria-labelledby="rm-new-title">
        <div className="g-modal-header">
          <div className="g-modal-title" id="rm-new-title"><Send size={16} /> Send a reminder</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="g-modal-body" style={{ display: "grid", gap: 14 }}>
          {err && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)" }}>{err}</div>}
          {assets.length === 0 && <p className="g-td-muted" style={{ margin: 0 }}>No active asset has an owner on file, so there is nobody to remind. Set an owner on the equipment first.</p>}
          <div className="g-form-group"><label className="g-label" htmlFor="rm-a">Asset</label>
            <select id="rm-a" className="g-select" required value={assetId} onChange={e => setAssetId(e.target.value)}>
              <option value="">Choose…</option>{assets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
            {asset && <span className="g-td-muted" style={{ fontSize: 12 }}>Goes to {asset.owner || "the owner"}</span>}
          </div>
          <div className="g-form-group"><label className="g-label" htmlFor="rm-c">Channel</label>
            <select id="rm-c" className="g-select" value={channel} onChange={e => setChannel(e.target.value)}>
              <option value="sms">SMS</option><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="in_app">In the app</option>
            </select>
          </div>
          <div className="g-form-group"><label className="g-label" htmlFor="rm-r">Message</label>
            <textarea id="rm-r" className="g-input" rows={4} required minLength={3} maxLength={400} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Your 10,000 km service is due" />
          </div>
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !asset || reason.trim().length < 3}><Send size={14} /> {busy ? "Sending…" : "Send reminder"}</button>
        </div>
      </form>
    </div>, document.body)
}
