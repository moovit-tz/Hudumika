"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"

type B = { batch_no: string; held: boolean; onHand: number; provenance: string }

export function OpenRecallForm({ item, batches }: { item: { id: string; name: string; sku: string }; batches: B[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const picked = f.getAll("batch").map(String)
    const typed = String(f.get("other") ?? "").split(",").map(s => s.trim()).filter(Boolean)
    const r = await fetch("/api/stock-trace/recalls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      item_id: item.id, batch_nos: [...new Set([...picked, ...typed])], issuer: f.get("issuer"), issuer_reference: f.get("ref") || undefined,
      reason: f.get("reason"), severity: f.get("severity"), remedy: f.get("remedy") || undefined,
    }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setBusy(false); setError(d.error ?? "Couldn't open the recall"); return }
    router.push(`/dashboard/recalls/${d.recall.id}`)
  }
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 12, padding: 16, maxWidth: 720 }}>
      <strong>{item.name} <span className="g-mono g-td-sm">{item.sku}</span></strong>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 6 }}>
        <legend className="g-label">Recalled batches</legend>
        {batches.length === 0 && <span className="g-td-sm">No batches on record for this part; type the batch numbers from the notice below.</span>}
        {batches.map(b => (
          <label key={b.batch_no || "none"} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input type="checkbox" name="batch" value={b.batch_no} disabled={!b.batch_no} />
            <span className="g-mono">{b.batch_no || "(no batch)"}</span>
            <span className="g-td-sm">{b.onHand} on hand · {b.provenance}{b.held ? " · already on hold" : ""}</span>
          </label>))}
      </fieldset>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Other batch numbers on the notice (comma-separated)</span><input name="other" className="g-input g-mono" /></label>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))" }}>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Recalled by</span><input name="issuer" required minLength={2} maxLength={200} placeholder="Manufacturer or supplier" className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Their notice number</span><input name="ref" maxLength={200} className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Kind</span>
          <select name="severity" className="g-input" defaultValue="safety"><option value="safety">Safety</option><option value="quality">Quality</option><option value="regulatory">Regulatory</option><option value="precautionary">Precautionary</option></select></label>
      </div>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Why</span><textarea name="reason" required minLength={5} rows={2} maxLength={2000} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Remedy offered</span><textarea name="remedy" rows={2} maxLength={2000} placeholder="e.g. free replacement and fitting" className="g-input" /></label>
      <p className="g-td-sm" style={{ margin: 0 }}>Opening it immediately stops these batches being sold or fitted at every counter, online and in the workshop.</p>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Opening…" : "Open recall"}</button></div>
    </form>
  )
}
