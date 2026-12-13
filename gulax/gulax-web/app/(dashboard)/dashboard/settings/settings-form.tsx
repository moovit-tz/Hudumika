"use client"

import { useState } from "react"
import { NumberInput } from "@/components/ui/number-input"

type Company = {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  country: string
  currency: string
  taxRate: number
}

export function SettingsForm({ company }: { company: Company | undefined }) {
  const [loading, setLoading] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setSaved(false)
    setError("")
    const fd = new FormData(e.currentTarget)
    const body: Record<string, unknown> = Object.fromEntries(fd)
    body.taxRate = Number(body.taxRate)
    const res = await fetch("/api/settings/company", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    setLoading(false)
    if (res.ok) setSaved(true)
    else setError("Failed to save settings.")
  }

  return (
    <div className="g-card" id="company">
      <div className="g-card-header"><span className="g-card-title">Company Settings</span></div>
      {saved && <div style={{ background: "#e6f9f0", border: "1px solid #e4e1da", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-green)" }}>Settings saved successfully.</div>}
      {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
      <form onSubmit={handleSubmit}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div className="g-form-group">
            <label className="g-label">Company Name</label>
            <input className="g-input" name="name" defaultValue={company?.name} required />
          </div>
          <div className="g-form-group">
            <label className="g-label">Email</label>
            <input className="g-input" name="email" type="email" defaultValue={company?.email ?? ""} />
          </div>
          <div className="g-form-group">
            <label className="g-label">Phone</label>
            <input className="g-input" name="phone" defaultValue={company?.phone ?? ""} />
          </div>
          <div className="g-form-group">
            <label className="g-label">Currency</label>
            <select className="g-select" name="currency" defaultValue={company?.currency}>
              {["KES", "USD", "TZS", "UGX", "ZAR", "NGN", "GHS"].map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="g-form-group">
            <label className="g-label">Tax Rate (%)</label>
            <NumberInput className="g-input" name="taxRate" step="0.1" min="0" max="100" defaultValue={company?.taxRate} />
          </div>
          <div className="g-form-group">
            <label className="g-label">Country</label>
            <input className="g-input" name="country" defaultValue={company?.country} />
          </div>
          <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
            <label className="g-label">Address</label>
            <input className="g-input" name="address" defaultValue={company?.address ?? ""} />
          </div>
        </div>
        <button type="submit" className="g-btn g-btn-primary" disabled={loading}>
          {loading ? "Saving…" : "Save Changes"}
        </button>
      </form>
    </div>
  )
}
