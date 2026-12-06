"use client"

import { useState, useEffect } from "react"
import { MapPin, Plus, Pencil, Trash2, Check, X, Star, Phone, Building2 } from "lucide-react"

type Location = {
  id: string; name: string; address: string | null; phone: string | null; isDefault: boolean
}

export default function LocationsPage() {
  const [locations, setLocations] = useState<Location[]>([])
  const [loading, setLoading]     = useState(true)
  const [showAdd, setShowAdd]     = useState(false)
  const [editId, setEditId]       = useState<string | null>(null)
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState("")

  // form state
  const [fname, setFname]     = useState("")
  const [faddr, setFaddr]     = useState("")
  const [fphone, setFphone]   = useState("")
  const [fdefault, setFdefault] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const data = await fetch("/api/locations").then(r => r.json())
      setLocations(Array.isArray(data) ? data : [])
    } catch {}
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  function openAdd() {
    setFname(""); setFaddr(""); setFphone(""); setFdefault(locations.length === 0)
    setEditId(null); setError(""); setShowAdd(true)
  }

  function openEdit(l: Location) {
    setFname(l.name); setFaddr(l.address ?? ""); setFphone(l.phone ?? ""); setFdefault(l.isDefault)
    setEditId(l.id); setError(""); setShowAdd(true)
  }

  function cancelForm() { setShowAdd(false); setEditId(null); setError("") }

  async function handleSave() {
    if (!fname.trim()) { setError("Name is required"); return }
    setSaving(true); setError("")
    try {
      const url  = editId ? `/api/locations/${editId}` : "/api/locations"
      const method = editId ? "PATCH" : "POST"
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: fname, address: faddr, phone: fphone, isDefault: fdefault }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? "Failed to save"); return }
      await load()
      cancelForm()
    } catch { setError("Network error") }
    finally { setSaving(false) }
  }

  async function handleDelete(id: string) {
    if (!confirm("Remove this branch?")) return
    const res = await fetch(`/api/locations/${id}`, { method: "DELETE" })
    if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Couldn't remove this branch")
    await load()
  }

  async function setDefault(id: string) {
    await fetch(`/api/locations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: true }),
    })
    await load()
  }

  return (
    <main className="g-main">
      <div className="st-form-wrap">

        {/* Header */}
        <div className="loc-pg-head">
          <div>
            <h1 className="st-sec-title">Locations</h1>
            <p className="st-sec-desc">Manage your garage branches and service centres.</p>
          </div>
          {!showAdd && (
            <button type="button" className="btn btn-primary" onClick={openAdd}>
              <Plus size={15} /> Add Location
            </button>
          )}
        </div>
        <div className="st-divider" />

        {/* Add / Edit form */}
        {showAdd && (
          <div className="loc-form-card">
            <div className="loc-form-title">{editId ? "Edit Location" : "New Location"}</div>
            <div className="st-form-field">
              <label className="st-form-label"><Building2 size={13} /> Location Name</label>
              <input className="st-form-input" type="text" value={fname} onChange={e => setFname(e.target.value)} placeholder="e.g. Main Branch, Westside Garage" required />
            </div>
            <div className="st-form-field">
              <label className="st-form-label"><MapPin size={13} /> Address</label>
              <input className="st-form-input" type="text" value={faddr} onChange={e => setFaddr(e.target.value)} placeholder="Physical address (optional)" />
            </div>
            <div className="st-form-field">
              <label className="st-form-label"><Phone size={13} /> Phone</label>
              <input className="st-form-input" type="tel" value={fphone} onChange={e => setFphone(e.target.value)} placeholder="Contact number (optional)" />
            </div>
            <label className="loc-check-label">
              <input type="checkbox" checked={fdefault} onChange={e => setFdefault(e.target.checked)} />
              Set as default location
            </label>
            {error && <div className="st-form-error">{error}</div>}
            <div className="loc-form-actions">
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? "Saving…" : editId ? "Save Changes" : "Add Location"}
              </button>
              <button type="button" className="btn btn-outline" onClick={cancelForm}>Cancel</button>
            </div>
          </div>
        )}

        {/* List */}
        {loading ? (
          <div className="loc-loading">Loading locations…</div>
        ) : locations.length === 0 ? (
          <div className="loc-empty">
            <MapPin size={36} />
            <div>No locations yet</div>
            <div className="loc-empty-sub">Add your first branch or service centre to get started.</div>
          </div>
        ) : (
          <div className="loc-list">
            {locations.map(l => (
              <div key={l.id} className="loc-item">
                <div className="loc-item-icon"><MapPin size={18} /></div>
                <div className="loc-item-info">
                  <div className="loc-item-name">
                    {l.name}
                    {l.isDefault && <span className="loc-default-tag"><Star size={11} /> Default</span>}
                  </div>
                  {l.address && <div className="loc-item-addr">{l.address}</div>}
                  {l.phone && <div className="loc-item-phone"><Phone size={11} /> {l.phone}</div>}
                </div>
                <div className="loc-item-actions">
                  {!l.isDefault && (
                    <button type="button" className="loc-act-btn" onClick={() => setDefault(l.id)} title="Set as default">
                      <Star size={15} />
                    </button>
                  )}
                  <button type="button" className="loc-act-btn" onClick={() => openEdit(l)} title="Edit">
                    <Pencil size={15} />
                  </button>
                  <button type="button" className="loc-act-btn loc-act-danger" onClick={() => handleDelete(l.id)} title="Remove">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

      </div>
    </main>
  )
}
