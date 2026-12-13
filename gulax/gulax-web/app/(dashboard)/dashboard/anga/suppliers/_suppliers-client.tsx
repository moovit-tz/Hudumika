"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { Truck, Plus } from "lucide-react"
import Link from "next/link"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

type Supplier = {
  id: string
  name: string
  contactEmail: string | null
  contactPhone: string | null
  approvalStatus: string
  approvalScope: string | null
  approvalExpiry: Date | string | null
}

type Certification = {
  id: string
  supplierId: string
  type: string
  reference: string | null
  expiry: Date | string | null
}

const EMPTY_FORM = { name: "", contactEmail: "", contactPhone: "", approvalScope: "", approvalStatus: "pending", approvalExpiry: "" }

const STATUS_BADGE: Record<string, string> = {
  approved: "g-badge-green",
  pending:  "g-badge-gray",
  expired:  "g-badge-orange",
  rejected: "g-badge-red",
}

export function AngaSuppliers({ initialSuppliers, initialCertifications, canManage }: {
  initialSuppliers: Supplier[]
  initialCertifications: Certification[]
  canManage: boolean
}) {
  const router = useRouter()
  const [suppliers, setSuppliers] = useState(initialSuppliers)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [savingId, setSavingId] = useState<string | null>(null)

  const certsBySupplier = useMemo(() => {
    const map: Record<string, Certification[]> = {}
    for (const c of initialCertifications) (map[c.supplierId] ??= []).push(c)
    return map
  }, [initialCertifications])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = { ...form, approvalExpiry: form.approvalExpiry || null }
    const res = await fetch("/api/anga/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setSuppliers(s => [created, ...s])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add supplier.")
    }
    setSaving(false)
  }

  async function updateStatus(id: string, approvalStatus: string) {
    setSavingId(id)
    const res = await fetch(`/api/anga/suppliers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalStatus }),
    })
    if (res.ok) {
      const updated = await res.json()
      setSuppliers(list => list.map(s => (s.id === id ? updated : s)))
      router.refresh()
    }
    setSavingId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — Suppliers" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Approved <span className="jc-page-title-accent">Vendor List</span>.</h2>
            <p className="jc-page-sub">{suppliers.length} supplier{suppliers.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> Add Supplier
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">Add Supplier</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Supplier Name *</label>
                  <input className="g-input" required placeholder="AeroParts Ltd" value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Contact Email</label>
                  <input className="g-input" type="email" value={form.contactEmail}
                    onChange={e => setForm(f => ({ ...f, contactEmail: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Contact Phone</label>
                  <input className="g-input" value={form.contactPhone}
                    onChange={e => setForm(f => ({ ...f, contactPhone: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Approval Scope</label>
                  <input className="g-input" placeholder="Rotables, consumables" value={form.approvalScope}
                    onChange={e => setForm(f => ({ ...f, approvalScope: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Approval Status</label>
                  <select className="g-select" value={form.approvalStatus}
                    onChange={e => setForm(f => ({ ...f, approvalStatus: e.target.value }))}>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Approval Expiry</label>
                  <input className="g-input" type="date" value={form.approvalExpiry}
                    onChange={e => setForm(f => ({ ...f, approvalExpiry: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Add Supplier"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {suppliers.length === 0 ? (
            <div className="g-empty">
              <Truck size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No suppliers yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Name</th><th>Contact</th><th>Scope</th><th>Status</th><th>Expiry</th><th>Certifications</th>{canManage && <th>Actions</th>}</tr></thead>
                <tbody>
                  {suppliers.map(s => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>{s.name}</td>
                      <td>{s.contactEmail ?? s.contactPhone ?? "—"}</td>
                      <td>{s.approvalScope ?? "—"}</td>
                      <td><span className={`g-badge ${STATUS_BADGE[s.approvalStatus] ?? "g-badge-gray"}`}>{s.approvalStatus}</span></td>
                      <td style={{ color: "var(--g-text-muted)" }}>{s.approvalExpiry ? new Date(s.approvalExpiry).toLocaleDateString() : "—"}</td>
                      <td>
                        {(certsBySupplier[s.id] ?? []).length === 0
                          ? <span style={{ color: "var(--g-text-muted)" }}>—</span>
                          : (certsBySupplier[s.id] ?? []).map(c => (
                              <span key={c.id} className="g-badge g-badge-blue" style={{ marginRight: 6 }}>{c.type}</span>
                            ))}
                      </td>
                      {canManage && (
                        <td>
                          <select
                            className="g-select"
                            style={{ fontSize: 12, padding: "4px 8px" }}
                            value={s.approvalStatus}
                            disabled={savingId === s.id}
                            onChange={e => updateStatus(s.id, e.target.value)}
                          >
                            <option value="pending">Pending</option>
                            <option value="approved">Approved</option>
                            <option value="expired">Expired</option>
                            <option value="rejected">Rejected</option>
                          </select>
                          <div style={{ display: "flex", gap: 4, marginTop: 4, flexWrap: "wrap" }}>
                            <Link href={`/dashboard/anga/suppliers/${s.id}/edit`} className="g-btn g-btn-ghost g-btn-sm">Edit</Link>
                            <DeleteRecordButton endpoint={`/api/anga/suppliers/${s.id}`} confirmText={`Delete ${s.name}?`}
                              onDone={() => setSuppliers(list => list.filter(x => x.id !== s.id))} />
                          </div>
                        </td>
                      )}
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
