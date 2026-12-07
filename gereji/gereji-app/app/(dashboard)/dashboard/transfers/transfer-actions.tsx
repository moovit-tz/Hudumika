"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"

type Opt = { id: string; label: string }

export function DispatchForm({ items, chosen, batches, destinations }: { items: (Opt & { batchTracked: boolean })[]; chosen: string; batches: { batch_no: string; location_id: string; label: string }[]; destinations: Opt[] }) {
  const router = useRouter()
  const [source, setSource] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const from = batches[source]
  return (
    <div className="g-card" style={{ display: "grid", gap: 10, padding: 16 }}>
      <strong>Send stock to a branch</strong>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Part</span>
        <select className="g-input" value={chosen} onChange={e => router.push(e.target.value ? `/dashboard/transfers?item=${e.target.value}` : "/dashboard/transfers")}>
          <option value="">Choose…</option>{items.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</select></label>
      {chosen && (batches.length === 0 ? <span className="g-td-sm">Nothing of this part on hand to send.</span> : (
        <form style={{ display: "grid", gap: 10 }} onSubmit={async e => {
          e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setMsg(null)
          const r = await fetch("/api/stock-trace/stock-transfers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
            item_id: chosen, batch_no: from?.batch_no || undefined, qty: Number(f.get("qty")), from_location_id: from?.location_id, to_location_id: f.get("to"), request_key: key }) })
          const d = await r.json().catch(() => ({}))
          setBusy(false)
          if (!r.ok) { setMsg({ ok: false, text: d.error ?? "Couldn't send it" }); return }
          setMsg({ ok: true, text: `${d.transfer_number} is on its way.` }); setKey(crypto.randomUUID()); router.refresh()
        }}>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">From (batch · where · on hand)</span>
            <select className="g-input" value={source} onChange={e => setSource(Number(e.target.value))}>{batches.map((b, i) => <option key={i} value={i}>{b.label}</option>)}</select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">To</span>
            <select name="to" className="g-input" required>{destinations.filter(d => d.id !== from?.location_id).map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Quantity</span><input name="qty" type="number" min="0.001" step="any" required className="g-input" /></label>
          <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Sending…" : "Dispatch"}</button>
        </form>))}
      {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</span>}
    </div>
  )
}

export function ReceiveButton({ id }: { id: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <span style={{ display: "grid", gap: 4 }}>
      <span><span className="g-badge g-badge-yellow">In transit</span>{" "}
        <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={async () => {
          setBusy(true); setError("")
          const r = await fetch(`/api/stock-trace/stock-transfers/${id}/receive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
          const d = await r.json().catch(() => ({})); setBusy(false)
          if (!r.ok) { setError(d.error ?? "Couldn't receive it"); return }
          router.refresh()
        }}>{busy ? "Receiving…" : "Receive"}</button></span>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
    </span>
  )
}
