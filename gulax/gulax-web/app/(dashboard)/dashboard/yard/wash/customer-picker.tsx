"use client"

import { useEffect, useState } from "react"
import { UserPlus } from "lucide-react"

export type PickedCustomer = { id: string; name: string }
type Hit = { id: string; name: string; phone: string | null }

/** Find a customer by name or phone, or add the one you typed. */
export function CustomerPicker({ value, onChange, label, startName = "", startPhone = "" }: {
  value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void; label: string; startName?: string; startPhone?: string
}) {
  const [q, setQ] = useState(startName)
  const [phone, setPhone] = useState(startPhone)
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const term = q.trim()

  useEffect(() => {
    if (term.length < 2) return
    let gone = false
    const t = setTimeout(async () => {
      const r = await fetch(`/api/customers?q=${encodeURIComponent(term)}`).catch(() => null)
      const d = r?.ok ? await r.json() : []
      if (!gone) setHits((Array.isArray(d) ? d : d.customers ?? []).slice(0, 4))
    }, 250)
    return () => { gone = true; clearTimeout(t) }
  }, [term])

  async function add() {
    setBusy(true); setError("")
    const r = await fetch("/api/customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: term, phone: phone.trim() || undefined }) }).catch(() => null)
    const d = await r?.json().catch(() => null)
    setBusy(false)
    if (!r?.ok || !d?.id) { setError(d?.error ?? "Couldn't add the customer"); return }
    onChange({ id: d.id, name: d.name ?? term })
  }

  if (value) return (
    <div className="wsh-picked"><span>{label}</span><strong>{value.name}</strong><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => onChange(null)}>Change</button></div>
  )
  return (
    <div className="wsh-picker">
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>
        <input className="g-input" value={q} onChange={e => { setQ(e.target.value); setHits(null) }} placeholder="Name or phone" autoComplete="off" /></label>
      {term.length >= 2 && hits && (
        <div className="wsh-hits">
          {hits.map(c => <button key={c.id} type="button" onClick={() => onChange({ id: c.id, name: c.name })}><strong>{c.name}</strong><span>{c.phone ?? ""}</span></button>)}
          <div className="wsh-new">
            <input className="g-input" value={phone} onChange={e => setPhone(e.target.value)} placeholder="Phone" inputMode="tel" aria-label="New customer's phone" />
            <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={add}><UserPlus size={14} /> {busy ? "Adding…" : `Add “${term.slice(0, 24)}”`}</button>
          </div>
        </div>
      )}
      {error && <span role="alert" className="wsh-err">{error}</span>}
    </div>
  )
}
