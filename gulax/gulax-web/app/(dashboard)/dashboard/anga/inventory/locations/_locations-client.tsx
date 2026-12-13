"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { MapPin, Plus, ArrowLeft } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

type Location = {
  id: string
  warehouse: string
  zone: string | null
  rack: string | null
  shelf: string | null
  bin: string | null
  customsZone: string
  isActive: boolean
}

const EMPTY_FORM = { warehouse: "Main", zone: "", rack: "", shelf: "", bin: "", customsZone: "DUTY_PAID" }

export function AngaLocations({ initialLocations, canManage }: { initialLocations: Location[]; canManage: boolean }) {
  const router = useRouter()
  const [locations, setLocations] = useState(initialLocations)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const res = await fetch("/api/anga/locations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    })
    if (res.ok) {
      const created = await res.json()
      setLocations(l => [created, ...l])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add location.")
    }
    setSaving(false)
  }

  return (
    <>
      <Header title="Aviation Parts — Locations" />
      <main className="g-main">
        <Link href="/dashboard/anga/inventory" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
          <ArrowLeft size={14} /> Back to Inventory
        </Link>
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Bin <span className="jc-page-title-accent">Locations</span>.</h2>
            <p className="jc-page-sub">{locations.length} location{locations.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> Add Location
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Warehouse</label>
                  <input className="g-input" value={form.warehouse} onChange={e => setForm(f => ({ ...f, warehouse: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Zone</label>
                  <input className="g-input" value={form.zone} onChange={e => setForm(f => ({ ...f, zone: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Rack</label>
                  <input className="g-input" value={form.rack} onChange={e => setForm(f => ({ ...f, rack: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Shelf</label>
                  <input className="g-input" value={form.shelf} onChange={e => setForm(f => ({ ...f, shelf: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Bin</label>
                  <input className="g-input" value={form.bin} onChange={e => setForm(f => ({ ...f, bin: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Customs Zone</label>
                  <select className="g-select" value={form.customsZone} onChange={e => setForm(f => ({ ...f, customsZone: e.target.value }))}>
                    <option value="DUTY_PAID">Duty-paid</option>
                    <option value="BONDED">Bonded</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>{saving ? "Saving…" : "Add Location"}</button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {locations.length === 0 ? (
            <div className="g-empty">
              <MapPin size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No locations yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Warehouse</th><th>Zone</th><th>Rack</th><th>Shelf</th><th>Bin</th><th>Customs Zone</th>{canManage && <th><span className="sr-only">Actions</span></th>}</tr></thead>
                <tbody>
                  {locations.map(l => (
                    <tr key={l.id}>
                      <td style={{ fontWeight: 600 }}>{l.warehouse}</td>
                      <td>{l.zone ?? "—"}</td>
                      <td>{l.rack ?? "—"}</td>
                      <td>{l.shelf ?? "—"}</td>
                      <td>{l.bin ?? "—"}</td>
                      <td><span className={`g-badge ${l.customsZone === "BONDED" ? "g-badge-orange" : "g-badge-blue"}`}>{l.customsZone === "BONDED" ? "Bonded" : "Duty-paid"}</span></td>
                      {canManage && (
                        <td style={{ whiteSpace: "nowrap" }}>
                          <Link href={`/dashboard/anga/inventory/locations/${l.id}/edit`} className="g-btn g-btn-ghost g-btn-sm">Edit</Link>
                          <DeleteRecordButton endpoint={`/api/anga/locations/${l.id}`} confirmText="Delete this bin location?"
                            onDone={() => setLocations(list => list.filter(x => x.id !== l.id))} />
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
