"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

export function NewClaimForm({ vehicles, unitLabel, preselect, jobCardId }: { vehicles: { id: string; label: string; equipment: boolean }[]; unitLabel: string; preselect?: string; jobCardId?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const opt = (k: string) => (f.get(k) ? String(f.get(k)) : undefined)
    const r = await fetch("/api/warranty", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      [vehicles.find(v => v.id === f.get("vehicle_id"))?.equipment ? "asset_id" : "vehicle_id"]: f.get("vehicle_id"), job_card_id: jobCardId && /^[0-9a-f-]{36}$/i.test(jobCardId) ? jobCardId : undefined, claim_type: f.get("claim_type"),
      description: f.get("description"), claimed_amount: Number(f.get("claimed_amount")), supplier_name: opt("supplier_name"), supplier_ref: opt("supplier_ref"),
      warranty_start: opt("warranty_start"), warranty_end: opt("warranty_end"), notes: opt("notes"),
    }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setBusy(false); setError(d.error ?? d.message ?? "Couldn't raise the claim"); return }
    router.push(`/dashboard/warranty/${d.id}`)
  }
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 12, padding: 16, maxWidth: 640 }}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{unitLabel}</span>
        <select name="vehicle_id" className="g-input" required defaultValue={vehicles.some(v => v.id === preselect) ? preselect : ""}>
          <option value="" disabled>Choose…</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">What failed</span><textarea name="description" required rows={3} maxLength={2000} className="g-input" /></label>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))" }}>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Covers</span>
          <select name="claim_type" className="g-input" defaultValue="both"><option value="parts">Parts</option><option value="labour">Labour</option><option value="both">Parts and labour</option></select></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount claimed</span><NumberInput name="claimed_amount" min="0.01" step="0.01" required className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Claimed from</span><input name="supplier_name" maxLength={200} placeholder="Supplier or manufacturer" className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Their reference</span><input name="supplier_ref" maxLength={120} className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Warranty from</span><input name="warranty_start" type="date" className="g-input" /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Warranty until</span><input name="warranty_end" type="date" className="g-input" /></label>
      </div>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Notes</span><textarea name="notes" rows={2} maxLength={2000} className="g-input" /></label>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Raising…" : "Raise claim"}</button></div>
    </form>
  )
}
