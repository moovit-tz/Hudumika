"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"

type Preview = { rows: { instalment_no: number; due_date: string; principal_due: number; interest_due: number; total_due: number; balance_after: number }[]; total_interest: number; total_payable: number; first_instalment: number }

export function NewLoanForm({ customers, assets }: { customers: { id: string; name: string }[]; assets: { id: string; label: string; name: string }[] }) {
  const router = useRouter()
  const { format } = useCurrency()
  const [f, setF] = useState({ customer_id: "", asset_id: "", item_description: "", price: "", deposit: "", interest_rate: "", interest_method: "reducing_balance", term_months: "12", guarantor_name: "", collateral_desc: "" })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const key = useRef(crypto.randomUUID())
  const price = Number(f.price), deposit = Number(f.deposit || 0)
  const principal = Math.round((price - deposit) * 100) / 100
  const rate = Number(f.interest_rate), term = Number(f.term_months)
  const valid = price > 0 && deposit >= 0 && deposit < price && f.interest_rate.trim() !== "" && rate >= 0 && rate <= 100 && Number.isInteger(term) && term >= 1 && term <= 360

  useEffect(() => {
    if (!valid) return
    let gone = false
    const t = setTimeout(() => {
      fetch(`/api/financing/preview?principal=${principal}&interest_rate=${rate}&interest_method=${f.interest_method}&term_months=${term}`)
        .then(r => (r.ok ? r.json() : null)).then(d => { if (!gone) setPreview(d) }).catch(() => {})
    }, 250)
    return () => { gone = true; clearTimeout(t) }
  }, [valid, principal, rate, term, f.interest_method])

  const set = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }))
  async function save() {
    setError("")
    if (!f.customer_id) return setError("Choose the customer")
    if (f.item_description.trim().length < 2) return setError("Say what is being financed")
    if (!valid) return setError("Check the price, deposit, rate and term")
    setBusy(true)
    const res = await fetch("/api/financing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      customer_id: f.customer_id, asset_id: f.asset_id || null, item_description: f.item_description.trim(), price, deposit, principal,
      interest_rate: rate, interest_method: f.interest_method, term_months: term, guarantor_name: f.guarantor_name.trim() || null,
      collateral_desc: f.collateral_desc.trim() || null, request_key: key.current,
    }) })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return setError(d.error ?? d.details?.[0]?.message ?? "Couldn't save")
    router.push(`/dashboard/store/finance/loans/${d.id}`)
  }
  const input = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="g-form-group"><label className="g-label" htmlFor={`nl-${k}`}>{label}</label><input id={`nl-${k}`} className="g-input" value={f[k]} onChange={e => set(k, e.target.value)} {...extra} /></div>)

  return (
    <div className="est-grid">
      <section className="g-card" aria-labelledby="nl-a">
        <div className="g-card-header"><h2 id="nl-a">Customer and item</h2></div>
        <div className="g-form-group"><label className="g-label" htmlFor="nl-c">Customer</label>
          <select id="nl-c" className="g-select" value={f.customer_id} onChange={e => set("customer_id", e.target.value)}><option value="">Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        {assets.length > 0 && <div className="g-form-group"><label className="g-label" htmlFor="nl-as">Asset passport (optional)</label>
          <select id="nl-as" className="g-select" value={f.asset_id} onChange={e => { const a = assets.find(x => x.id === e.target.value); setF(p => ({ ...p, asset_id: e.target.value, item_description: p.item_description || a?.name || "" })) }}>
            <option value="">Not linked</option>{assets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
        {input("item_description", "What is being financed", { placeholder: "e.g. Toyota Hilux 2019, T 123 ABC" })}
        <div className="st-grid-2">
          {input("price", "Price", { inputMode: "decimal" })}
          {input("deposit", "Deposit", { inputMode: "decimal" })}
          {input("interest_rate", "Interest, % a year", { inputMode: "decimal" })}
          {input("term_months", "Term, months", { inputMode: "numeric" })}
        </div>
        <div className="g-form-group"><label className="g-label" htmlFor="nl-m">Interest method</label>
          <select id="nl-m" className="g-select" value={f.interest_method} onChange={e => set("interest_method", e.target.value)}><option value="reducing_balance">Reducing balance</option><option value="flat">Flat</option></select></div>
        {input("guarantor_name", "Guarantor (optional)")}
        {input("collateral_desc", "Security / collateral (optional)", { placeholder: "Defaults to the item financed" })}
      </section>
      <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <section className="g-card" aria-labelledby="nl-p">
          <div className="g-card-header"><h2 id="nl-p">Repayments</h2></div>
          {error && <p role="alert" style={{ color: "var(--st-red)", marginTop: 0 }}>{error}</p>}
          {valid && preview ? <>
            <div className="ins-detail-rows" style={{ marginBottom: 12 }}>
              <div className="ins-dr"><span className="ins-dr-k">Amount financed</span><span className="ins-dr-v">{format(principal)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Monthly instalment{f.interest_method === "reducing_balance" ? "" : " (equal)"}</span><span className="ins-dr-v">{format(preview.first_instalment)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Total interest</span><span className="ins-dr-v">{format(preview.total_interest)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Total to repay</span><span className="ins-dr-v"><strong>{format(preview.total_payable)}</strong></span></div>
            </div>
            <details><summary style={{ cursor: "pointer", minHeight: 32 }}>Schedule ({preview.rows.length} instalments, dated from today until it is paid out)</summary>
              <div className="g-table-wrap" style={{ padding: 0, maxHeight: 320, overflowY: "auto" }}><table className="g-table">
                <thead><tr><th>#</th><th style={{ textAlign: "right" }}>Principal</th><th style={{ textAlign: "right" }}>Interest</th><th style={{ textAlign: "right" }}>Balance</th></tr></thead>
                <tbody>{preview.rows.map(r => <tr key={r.instalment_no}><td>{r.instalment_no}</td><td style={{ textAlign: "right" }}>{format(r.principal_due)}</td><td style={{ textAlign: "right" }}>{format(r.interest_due)}</td><td style={{ textAlign: "right" }}>{format(r.balance_after)}</td></tr>)}</tbody>
              </table></div></details>
          </> : <p className="g-td-muted" style={{ marginTop: 0 }}>Enter the price, deposit, rate and term to see the repayments.</p>}
          <button type="button" className="g-btn g-btn-primary" style={{ width: "100%", marginTop: 12 }} disabled={busy} onClick={save}><Save size={15} /> {busy ? "Saving…" : "Record application"}</button>
        </section>
      </aside>
    </div>
  )
}
