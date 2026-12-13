"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"
import { fm } from "../_call"

const label = (s: string) => s.replace(/_/g, " ").replace(/^./, c => c.toUpperCase())

export function NewApplicationForm({ customers, assetClasses, defaults = {} }: { customers: { id: string; name: string }[]; assetClasses: string[]; defaults?: { cash_price?: string; deposit?: string; term?: string; currency?: string } }) {
  const router = useRouter()
  const key = useRef(crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError("")
    const f = new FormData(e.currentTarget)
    const num = (k: string) => (f.get(k) === "" || f.get(k) === null ? undefined : Number(f.get(k)))
    const str = (k: string) => (String(f.get(k) ?? "").trim() || undefined)
    const price = num("cash_price") ?? 0, deposit = num("deposit") ?? 0
    if (deposit >= price) return setError("The deposit must be less than the price")
    setBusy(true)
    try {
      const d = await fm<{ id: string }>("POST", "applications", {
        customer_id: str("customer_id"), vehicle_description: str("vehicle_description"), vehicle_identifier: str("vehicle_identifier"), asset_class: str("asset_class"),
        currency: str("currency"), cash_price: price, deposit, requested_term_months: num("term"), applicant_id_number: str("applicant_id_number"),
        monthly_income: num("monthly_income"), employment: str("employment"), guarantor_name: str("guarantor_name"), guarantor_phone: str("guarantor_phone"), request_key: key.current,
      })
      router.push(`/dashboard/store/finance/market/${d.id}`)
    } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  const field = (name: string, text: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{text}</span><input name={name} className="g-input" {...props} /></label>
  )
  return (
    <form onSubmit={submit} className="g-card" style={{ padding: 20, display: "grid", gap: 14, maxWidth: 760 }}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Customer (the borrower)</span>
        <select name="customer_id" className="g-input" required defaultValue=""><option value="" disabled>Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {field("vehicle_description", "Vehicle", { required: true, minLength: 3, maxLength: 300, placeholder: "2019 Toyota Hilux 2.4 D-4D" })}
        {field("vehicle_identifier", "Chassis / registration", { maxLength: 80 })}
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Kind of asset</span>
          <select name="asset_class" className="g-input" defaultValue="car">{assetClasses.map(a => <option key={a} value={a}>{label(a)}</option>)}</select></label>
      </div>
      <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {field("currency", "Currency", { required: true, defaultValue: defaults.currency ?? "TZS", pattern: "[A-Za-z]{3}", maxLength: 3 })}
        {field("cash_price", "Cash price", { required: true, type: "number", min: "1", step: "any", defaultValue: defaults.cash_price })}
        {field("deposit", "Deposit", { required: true, type: "number", min: "0", step: "any", defaultValue: defaults.deposit ?? "0" })}
        {field("term", "Term wanted (months)", { required: true, type: "number", min: "1", max: "360", step: "1", defaultValue: defaults.term ?? "36" })}
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <legend className="g-label" style={{ marginBottom: 8 }}>About the applicant (shared only with lenders the customer consents to)</legend>
        {field("applicant_id_number", "National ID number", { maxLength: 60 })}
        {field("monthly_income", "Monthly income", { type: "number", min: "1", step: "any" })}
        {field("employment", "Employer or business", { maxLength: 200 })}
        {field("guarantor_name", "Guarantor", { maxLength: 200 })}
        {field("guarantor_phone", "Guarantor's phone", { maxLength: 40 })}
      </fieldset>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}><Save size={15} /> {busy ? "Saving…" : "Save draft"}</button></div>
    </form>
  )
}
