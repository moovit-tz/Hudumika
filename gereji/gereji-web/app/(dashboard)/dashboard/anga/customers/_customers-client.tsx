"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { UserCircle, Plus } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

type AngaCustomer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  currency: string
  paymentTermsDays: number | null
  taxId: string | null
}

const EMPTY_FORM = {
  name: "", email: "", phone: "", address: "", currency: "USD",
  paymentTermsDays: "", taxId: "",
  escalationContactName: "", escalationContactPhone: "", escalationContactEmail: "",
}

export function AngaCustomers({ initialCustomers, canManage }: { initialCustomers: AngaCustomer[]; canManage: boolean }) {
  const router = useRouter()
  const [customers, setCustomers] = useState(initialCustomers)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = { ...form, paymentTermsDays: form.paymentTermsDays ? Number(form.paymentTermsDays) : null }
    const res = await fetch("/api/anga/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setCustomers(c => [created, ...c])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add customer.")
    }
    setSaving(false)
  }

  return (
    <>
      <Header title="Aviation Parts — Customers" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Airline <span className="jc-page-title-accent">Customers</span>.</h2>
            <p className="jc-page-sub">{customers.length} customer{customers.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> Add Customer
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">Add Customer</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Customer Name *</label>
                  <input className="g-input" required placeholder="Precision Air" value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Email</label>
                  <input className="g-input" type="email" value={form.email}
                    onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Phone</label>
                  <input className="g-input" value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Address</label>
                  <input className="g-input" value={form.address}
                    onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Currency</label>
                  <input className="g-input" value={form.currency}
                    onChange={e => setForm(f => ({ ...f, currency: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Payment Terms (days)</label>
                  <NumberInput className="g-input" min="0" value={form.paymentTermsDays}
                    onChange={e => setForm(f => ({ ...f, paymentTermsDays: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Tax ID / VAT / TIN</label>
                  <input className="g-input" value={form.taxId}
                    onChange={e => setForm(f => ({ ...f, taxId: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">24/7 Escalation Contact</label>
                  <input className="g-input" placeholder="Name" value={form.escalationContactName}
                    onChange={e => setForm(f => ({ ...f, escalationContactName: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Escalation Phone</label>
                  <input className="g-input" value={form.escalationContactPhone}
                    onChange={e => setForm(f => ({ ...f, escalationContactPhone: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Escalation Email</label>
                  <input className="g-input" type="email" value={form.escalationContactEmail}
                    onChange={e => setForm(f => ({ ...f, escalationContactEmail: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Add Customer"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {customers.length === 0 ? (
            <div className="g-empty">
              <UserCircle size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No customers yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Currency</th><th>Terms</th><th>Tax ID</th></tr></thead>
                <tbody>
                  {customers.map(c => (
                    <tr key={c.id}>
                      <td><a href={`/dashboard/anga/customers/${c.id}`} style={{ fontWeight: 600 }}>{c.name}</a></td>
                      <td>{c.email ?? "—"}</td>
                      <td>{c.phone ?? "—"}</td>
                      <td>{c.currency}</td>
                      <td>{c.paymentTermsDays != null ? `${c.paymentTermsDays}d` : "—"}</td>
                      <td style={{ color: "var(--g-text-muted)" }}>{c.taxId ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
