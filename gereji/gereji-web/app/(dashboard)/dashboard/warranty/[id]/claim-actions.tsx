"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

type Props = { id: string; status: string; claimed: number; approved: number | null; currency: string; accounts: { code: string; name: string }[] }

/** Review a claim, then record what was actually recovered (posts to the books). */
export function ClaimActions({ id, status, claimed, approved, currency, accounts }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function go(method: "PATCH" | "POST", path: string, body: unknown) {
    setBusy(true); setError("")
    const r = await fetch(`/api/warranty/${id}/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Something went wrong"); return }
    router.refresh()
  }
  const box = { display: "grid", gap: 10, padding: 16 } as const

  if (status === "submitted") return (
    <section className="g-card" style={box}><span>Start reviewing this claim once it has been sent to the supplier.</span>
      <div><button className="g-btn g-btn-primary" disabled={busy} onClick={() => go("PATCH", "review", { status: "under_review" })}>Mark under review</button></div>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}</section>)

  if (status === "under_review") return (
    <form className="g-card" style={box} onSubmit={e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); const amt = Number(f.get("approved_amount"))
      const decision = String(f.get("decision"))
      void go("PATCH", "review", decision === "rejected" ? { status: "rejected", notes: f.get("notes") || undefined }
        : { status: amt >= claimed ? "approved" : "partially_approved", approved_amount: amt, notes: f.get("notes") || undefined })
    }}>
      <strong>Supplier&apos;s answer</strong>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Decision</span>
        <select name="decision" className="g-input" defaultValue="approved"><option value="approved">Accepted (fully or in part)</option><option value="rejected">Rejected</option></select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount they accepted ({currency})</span><NumberInput name="approved_amount" min="0" step="0.01" defaultValue={claimed} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Notes</span><input name="notes" maxLength={2000} className="g-input" /></label>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Saving…" : "Record answer"}</button></div>
    </form>)

  if (status === "approved" || status === "partially_approved") return (
    <form className="g-card" style={box} onSubmit={e => {
      e.preventDefault(); const f = new FormData(e.currentTarget)
      void go("POST", "settle", { recovered_amount: Number(f.get("amount")), received_into: f.get("into"), recovered_on: f.get("on") || undefined, reference: f.get("reference") || undefined })
    }}>
      <strong>Record the recovery</strong>
      <p className="g-td-sm" style={{ margin: 0 }}>When the money (or credit note) arrives. It is posted as cash in and a reduction of direct costs, and lowers the vehicle&apos;s lifetime cost in its service record if it is in your own fleet.</p>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount received ({currency}), up to {(approved ?? claimed).toLocaleString()}</span>
        <NumberInput name="amount" min="0.01" max={approved ?? claimed} step="0.01" required defaultValue={approved ?? claimed} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Received into</span>
        <select name="into" className="g-input" defaultValue={accounts.some(a => a.code === "1010") ? "1010" : accounts[0]?.code}>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Date received</span><input name="on" type="date" max={new Date().toISOString().slice(0, 10)} defaultValue={new Date().toISOString().slice(0, 10)} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Remittance or credit-note number</span><input name="reference" maxLength={120} className="g-input" /></label>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Posting…" : "Record recovery"}</button></div>
    </form>)

  return null
}
