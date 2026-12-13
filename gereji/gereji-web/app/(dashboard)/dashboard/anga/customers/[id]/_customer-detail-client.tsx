"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { ArrowLeft, Pencil, Plane, Plus } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

type Customer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  currency: string
  paymentTermsDays: number | null
  taxId: string | null
  escalationContactName: string | null
  escalationContactPhone: string | null
  escalationContactEmail: string | null
}

type Aircraft = {
  id: string
  registration: string
  aircraftType: string | null
  msn: string | null
  base: string | null
}

const EMPTY_FORM = { registration: "", aircraftType: "", msn: "", base: "" }

export function AngaCustomerDetail({ customer, initialFleet, canManage }: {
  customer: Customer
  initialFleet: Aircraft[]
  canManage: boolean
}) {
  const router = useRouter()
  const [fleet, setFleet] = useState(initialFleet)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const res = await fetch(`/api/anga/customers/${customer.id}/aircraft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    })
    if (res.ok) {
      const created = await res.json()
      setFleet(f => [created, ...f])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add aircraft. Check the registration isn't already in use.")
    }
    setSaving(false)
  }

  return (
    <>
      <Header title={customer.name} />
      <main className="g-main">
        <Link href="/dashboard/anga/customers" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
          <ArrowLeft size={14} /> Back to Customers
        </Link>
        {canManage && (
          <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
            <Link href={`/dashboard/anga/customers/${customer.id}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Pencil size={13} /> Edit</Link>
            <DeleteRecordButton endpoint={`/api/anga/customers/${customer.id}`} doneHref="/dashboard/anga/customers" confirmText="Delete this customer?" />
          </div>
        )}

        <div className="g-card" style={{ marginBottom: 20 }}>
          <div className="g-card-header"><span className="g-card-title">Profile</span></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, fontSize: 13 }}>
            <div><div style={{ color: "var(--g-text-muted)" }}>Email</div><div>{customer.email ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Phone</div><div>{customer.phone ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Address</div><div>{customer.address ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Currency</div><div>{customer.currency}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Payment Terms</div><div>{customer.paymentTermsDays != null ? `${customer.paymentTermsDays} days` : "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Tax ID</div><div>{customer.taxId ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Escalation Contact</div><div>{customer.escalationContactName ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Escalation Phone</div><div>{customer.escalationContactPhone ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Escalation Email</div><div>{customer.escalationContactEmail ?? "—"}</div></div>
          </div>
        </div>

        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title" style={{ fontSize: 20 }}>Fleet <span className="jc-page-title-accent">Registry</span>.</h2>
            <p className="jc-page-sub">{fleet.length} aircraft</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> Add Aircraft
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Registration *</label>
                  <input className="g-input" required placeholder="5H-ABC" value={form.registration}
                    onChange={e => setForm(f => ({ ...f, registration: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Aircraft Type</label>
                  <input className="g-input" placeholder="ATR 72-600" value={form.aircraftType}
                    onChange={e => setForm(f => ({ ...f, aircraftType: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">MSN</label>
                  <input className="g-input" value={form.msn}
                    onChange={e => setForm(f => ({ ...f, msn: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Base</label>
                  <input className="g-input" placeholder="DAR" value={form.base}
                    onChange={e => setForm(f => ({ ...f, base: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Add Aircraft"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {fleet.length === 0 ? (
            <div className="g-empty">
              <Plane size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No aircraft registered</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Registration</th><th>Type</th><th>MSN</th><th>Base</th></tr></thead>
                <tbody>
                  {fleet.map(a => (
                    <tr key={a.id}>
                      <td style={{ fontFamily: "monospace", fontWeight: 600 }}>{a.registration}</td>
                      <td>{a.aircraftType ?? "—"}</td>
                      <td>{a.msn ?? "—"}</td>
                      <td>{a.base ?? "—"}</td>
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
