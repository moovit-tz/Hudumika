"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

type Account = { code: string; name: string }
type Props = { id: string; status: string; basis: string; currency: string; agreedEnd: string; manager: boolean; accounts: Account[]; depositDue: number; meter: number }
type Panel = "" | "deposit" | "out" | "extend" | "return" | "damage" | "settle" | "cancel"
const TITLE: Record<Exclude<Panel, "">, string> = {
  deposit: "Take deposit", out: "Hand over", extend: "Extend the hire", return: "Check in the return",
  damage: "Record damage", settle: "Settle and invoice", cancel: "Cancel the hire",
}
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** Every step of a hire. Hudumika enforces the order, the roles and the money; this only asks. */
export function HireActions({ id, status, basis, currency, agreedEnd, manager, accounts, depositDue, meter }: Props) {
  const router = useRouter()
  const [panel, setPanel] = useState<Panel>("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [key, setKey] = useState(() => crypto.randomUUID())
  const meterHire = basis === "meter_hour"
  useEffect(() => {
    if (!panel) return
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) { setPanel(""); setError("") } }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [panel, busy])

  async function send(path: string, body: Record<string, unknown>) {
    setBusy(true); setError("")
    const r = await fetch(`/api/hire/contracts/${id}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Something went wrong"); return }
    setPanel(""); setKey(crypto.randomUUID()); router.refresh()
  }
  const f = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); return new FormData(e.currentTarget) }
  const num = (v: FormDataEntryValue | null) => (v === null || v === "" ? undefined : Number(v))
  const iso = (v: FormDataEntryValue | null) => (v ? new Date(String(v)).toISOString() : undefined)
  const account = (name: string, label: string) => (
    <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>
      <select name={name} className="g-input" defaultValue={accounts.some(a => a.code === "1010") ? "1010" : accounts[0]?.code}>
        {accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>)
  const actionsRow = (label: string) => (
    <span style={{ display: "flex", gap: 8 }}>
      <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Working…" : label}</button>
      <button type="button" className="g-btn g-btn-ghost" onClick={() => { setPanel(""); setError("") }}>Cancel</button>
    </span>)
  const box = { display: "grid", gap: 10, padding: 16 } as const

  const buttons: [Panel, string, boolean][] = [
    ["deposit", depositDue > 0 ? `Take deposit (${currency} ${depositDue.toLocaleString()} due)` : "Take more deposit", status === "reserved" || status === "out"],
    ["out", "Hand over", status === "reserved"],
    ["extend", "Extend", status === "reserved" || status === "out"],
    ["return", "Check in return", status === "out"],
    ["damage", "Record damage", status === "out" || status === "returned"],
    ["settle", "Settle and invoice", status === "returned"],
    ["cancel", "Cancel", status === "reserved"],
  ]
  if (!buttons.some(b => b[2])) return null
  // The step that moves the hire forward is the one that stands out.
  const next: Panel = status === "reserved" ? (depositDue > 0 ? "deposit" : "out") : status === "out" ? "return" : status === "returned" ? "settle" : ""

  return (
    <div role="group" aria-label="Hire actions" style={{ display: "contents" }}>
        {buttons.filter(b => b[2]).map(([p, label]) => (
          <button key={p} type="button" className={`g-btn ${p === next ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`} aria-haspopup="dialog" onClick={() => { setPanel(p); setError("") }}>{label}</button>))}

      {panel && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) { setPanel(""); setError("") } }}>
          <div className="g-modal hire-modal" role="dialog" aria-modal="true" aria-label={TITLE[panel]}>
            <div className="g-modal-header">
              <div className="g-modal-title">{TITLE[panel]}</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={() => { setPanel(""); setError("") }}><X size={15} /></button>
            </div>
            <div className="g-modal-body">
      {panel === "deposit" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("deposit", { amount: num(d.get("amount")), received_into: d.get("into"), reference: d.get("reference") || undefined, request_key: key }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount ({currency})</span><NumberInput name="amount" min="0.01" step="0.01" required defaultValue={depositDue || undefined} className="g-input" /></label>
                  {account("into", "Received into")}
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Receipt number</span><input name="reference" maxLength={100} className="g-input" /></label>
                  <p className="g-td-sm" style={{ margin: 0 }}>Held as a liability until settlement; it is not income.</p>
                  {actionsRow("Record deposit")}
                </form>)}

              {panel === "out" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("out", { out_at: iso(d.get("at")), out_meter: num(d.get("meter")), without_deposit_reason: d.get("why") || undefined }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Handed over at</span><input name="at" type="datetime-local" required defaultValue={localInput(new Date())} className="g-input" /></label>
                  {meterHire && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Hour meter now</span><NumberInput name="meter" min="0" step="0.1" required defaultValue={meter} className="g-input" /></label>}
                  {depositDue > 0 && manager && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Release without the full deposit because…</span><input name="why" maxLength={500} className="g-input" /></label>}
                  {depositDue > 0 && !manager && <p className="g-td-sm" style={{ margin: 0, color: "var(--st-red)" }}>{currency} {depositDue.toLocaleString()} of the deposit is still due; only a manager can release it without.</p>}
                  {actionsRow("Hand over")}
                </form>)}

              {panel === "extend" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("extend", { agreed_end: iso(d.get("end")), reason: d.get("reason") }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">New end</span><input name="end" type="datetime-local" required defaultValue={localInput(new Date(new Date(agreedEnd).getTime() + 86400000))} className="g-input" /></label>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Why</span><input name="reason" required minLength={3} maxLength={500} className="g-input" /></label>
                  {actionsRow("Extend")}
                </form>)}

              {panel === "return" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("return", { returned_at: iso(d.get("at")), return_meter: num(d.get("meter")), condition: d.get("condition") || undefined }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Returned at</span><input name="at" type="datetime-local" required defaultValue={localInput(new Date())} className="g-input" /></label>
                  {meterHire && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Hour meter now</span><NumberInput name="meter" min="0" step="0.1" required className="g-input" /></label>}
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Condition</span><textarea name="condition" rows={2} maxLength={2000} className="g-input" /></label>
                  {actionsRow("Check in")}
                </form>)}

              {panel === "damage" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("damage", { description: d.get("description"), amount: num(d.get("amount")) ?? 0, decision: d.get("decision"), reason: d.get("reason") || undefined }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">What&apos;s damaged</span><input name="description" required minLength={3} maxLength={1000} className="g-input" /></label>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Repair cost ({currency})</span><NumberInput name="amount" min="0" step="0.01" required className="g-input" /></label>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Decision</span>
                    <select name="decision" className="g-input" defaultValue="charge"><option value="charge">Charge the customer</option>{manager && <option value="waive">Waive (manager)</option>}</select></label>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Reason (required to waive)</span><input name="reason" maxLength={500} className="g-input" /></label>
                  {actionsRow("Record")}
                </form>)}

              {panel === "settle" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("settle", { refund_to: d.get("refund_to") }) }}>
                  <p style={{ margin: 0 }}>Issues one invoice for the hire, any late return and charged damage, applies the held deposit to it, and refunds whatever deposit is left.</p>
                  {account("refund_to", "Refund any remaining deposit from")}
                  {actionsRow("Settle")}
                </form>)}

              {panel === "cancel" && (
                <form style={box} onSubmit={e => { const d = f(e); void send("cancel", { reason: d.get("reason"), refund_to: d.get("refund_to") }) }}>
                  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Why</span><input name="reason" required minLength={3} maxLength={500} className="g-input" /></label>
                  {account("refund_to", "Refund the deposit from")}
                  {actionsRow("Cancel hire")}
                </form>)}

              {error && <div role="alert" style={{ color: "var(--st-red)", padding: "0 16px 12px" }}>{error}</div>}
            </div>
          </div>
        </div>, document.body)}
    </div>
  )
}
