"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Banknote, HandCoins, Undo2 } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

type Account = { code: string; name: string }

async function post(path: string, body: unknown) {
  const r = await fetch(`/api/financing/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "Something went wrong")
  return d
}
const today = () => new Date().toISOString().slice(0, 10)

function AccountSelect({ name, label, accounts, defaultCode = "1010" }: { name: string; label: string; accounts: Account[]; defaultCode?: string }) {
  return (
    <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>
      <select name={name} className="g-input" defaultValue={accounts.some(a => a.code === defaultCode) ? defaultCode : accounts[0]?.code}>
        {accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
      </select></label>
  )
}

/** Pays out an approved loan. Posts Dr 1140 Loans Receivable / Cr the chosen account. */
export function DisburseLoan({ id, amount, currency, accounts, foreign }: { id: string; amount: string; currency: string; accounts: Account[]; foreign: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    try {
      await post(`${id}/disburse`, { paid_from: f.get("paid_from"), disbursed_on: f.get("disbursed_on"), reference: f.get("reference") || undefined,
        exchange_rate: foreign ? Number(f.get("exchange_rate")) : undefined })
      router.refresh()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className="g-btn g-btn-primary" onClick={() => setOpen(true)}><Banknote size={15} /> Pay out</button>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 16, maxWidth: 420 }}>
      <strong>Pay out {amount}</strong>
      <AccountSelect name="paid_from" label="Paid from" accounts={accounts} />
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Payout date</span><input type="date" name="disbursed_on" defaultValue={today()} max={today()} required className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Transfer or cheque reference</span><input name="reference" maxLength={100} className="g-input" /></label>
      {foreign && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Exchange rate used (1 {currency} = ? in your books&apos; currency)</span><NumberInput name="exchange_rate" min="0" step="any" required className="g-input" /></label>}
      <p className="g-td-sm" style={{ margin: 0 }}>Posts to the ledger: Loans Receivable up, the chosen account down. The repayment schedule is dated from this payout.</p>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}>
        <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Paying out…" : "Confirm payout"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}

/** Records money received against the loan. Interest is settled before principal, oldest instalment first. */
export function RecordRepayment({ id, suggested, currency, accounts, foreign }: { id: string; suggested: number | null; currency: string; accounts: Account[]; foreign: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // One key per form: a resubmission after a timeout replays instead of recording twice.
  const [key] = useState(() => `GJ-${crypto.randomUUID().slice(0, 13)}`)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    try {
      await post(`${id}/repayments`, { amount: Number(f.get("amount")), payment_date: f.get("payment_date"), payment_method: f.get("payment_method") || undefined,
        reference: String(f.get("reference") || key), received_into: f.get("received_into"), exchange_rate: foreign ? Number(f.get("exchange_rate")) : undefined })
      setOpen(false); router.refresh()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className="g-btn g-btn-primary" onClick={() => setOpen(true)}><HandCoins size={15} /> Record repayment</button>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 16, maxWidth: 420 }}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount received ({currency})</span><NumberInput name="amount" min="0.01" step="0.01" required defaultValue={suggested ?? undefined} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Date received</span><input type="date" name="payment_date" defaultValue={today()} max={today()} required className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Method</span>
        <select name="payment_method" className="g-input" defaultValue="mobile_money"><option value="cash">Cash</option><option value="mobile_money">Mobile money</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option></select></label>
      <AccountSelect name="received_into" label="Received into" accounts={accounts} />
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Receipt or transaction number</span><input name="reference" maxLength={100} placeholder={key} className="g-input" /></label>
      {foreign && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Exchange rate used (1 {currency} = ?)</span><NumberInput name="exchange_rate" min="0" step="any" required className="g-input" /></label>}
      <p className="g-td-sm" style={{ margin: 0 }}>Interest is settled before principal, oldest instalment first. Anything beyond the full balance is held as a credit for the customer.</p>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}>
        <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Recording…" : "Record"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}

export function ReverseRepayment({ id }: { id: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function go() {
    setBusy(true); setError("")
    try { await post(`repayments/${id}/reverse`, { reason }); router.refresh() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(true)}><Undo2 size={13} /> Reverse</button>
  return (
    <span style={{ display: "grid", gap: 6, minWidth: 220 }}>
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Why (e.g. cheque bounced)" aria-label="Reason for reversing" className="g-input" />
      <span style={{ display: "flex", gap: 6 }}>
        <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || reason.trim().length < 3} onClick={go}>{busy ? "Reversing…" : "Confirm"}</button>
        <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </span>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
    </span>
  )
}

export function RefundCredit({ id, amount, accounts }: { id: string; amount: string; accounts: Account[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    try { await post(`credits/${id}/refund`, { paid_from: f.get("paid_from"), reference: f.get("reference") || undefined }); router.refresh() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>Refund {amount}</button>
  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 8 }}>
      <AccountSelect name="paid_from" label="Refund from" accounts={accounts} />
      <input name="reference" maxLength={200} placeholder="Refund reference" aria-label="Refund reference" className="g-input" />
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
      <span style={{ display: "flex", gap: 6 }}>
        <button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Refunding…" : "Confirm refund"}</button>
        <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}
