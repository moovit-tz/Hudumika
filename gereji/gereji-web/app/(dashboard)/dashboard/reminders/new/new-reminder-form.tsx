"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Send } from "lucide-react"

type Option = { id: string; label: string; customer_id: string; owner: string }

export function NewReminderForm({ assets }: { assets: Option[] }) {
  const router = useRouter()
  const [assetId, setAssetId] = useState("")
  const [reason, setReason] = useState("")
  const [channel, setChannel] = useState("in_app")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const asset = assets.find(a => a.id === assetId)

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!asset) return setErr("Choose the asset")
    setBusy(true); setErr("")
    const res = await fetch("/api/gereji-v2/reminders/manual", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_id: asset.id, customer_id: asset.customer_id, reason: reason.trim(), channel, dedupe_key: `manual:${asset.id}:${new Date().toISOString().slice(0, 10)}:${reason.trim().slice(0, 40)}` }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return setErr(d.error ?? d.details?.[0]?.message ?? "Couldn't send the reminder")
    router.push("/dashboard/reminders"); router.refresh()
  }

  return (
    <form onSubmit={send} className="g-card" style={{ maxWidth: 720, display: "grid", gap: 14 }}>
      <Link href="/dashboard/reminders" className="g-btn g-btn-ghost g-btn-sm" style={{ justifySelf: "start" }}><ArrowLeft size={15} /> Reminders</Link>
      {err && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)" }}>{err}</div>}
      {assets.length === 0 && <p className="g-td-muted">No active asset has an owner on file, so there is nobody to remind. Set an owner on the equipment's service record first.</p>}
      <div className="g-form-group"><label className="g-label" htmlFor="rm-a">Asset</label>
        <select id="rm-a" className="g-select" required value={assetId} onChange={e => setAssetId(e.target.value)}>
          <option value="">Choose…</option>{assets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        {asset && <span className="g-td-muted" style={{ fontSize: 12 }}>Goes to {asset.owner || "the owner"}</span>}
      </div>
      <div className="g-form-group"><label className="g-label" htmlFor="rm-c">Channel</label>
        <select id="rm-c" className="g-select" value={channel} onChange={e => setChannel(e.target.value)}>
          <option value="in_app">In the app</option><option value="email">Email</option><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option>
        </select>
      </div>
      <div className="g-form-group"><label className="g-label" htmlFor="rm-r">Message</label>
        <textarea id="rm-r" className="g-input" rows={4} required minLength={3} maxLength={400} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Your 10,000 km service is due" />
      </div>
      <button type="submit" className="g-btn g-btn-primary" disabled={busy || !asset || reason.trim().length < 3} style={{ justifySelf: "start" }}><Send size={15} /> {busy ? "Sending…" : "Send reminder"}</button>
    </form>
  )
}
