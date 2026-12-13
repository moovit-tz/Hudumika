"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { Plane, Plus, Search, Pencil } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { NumberInput } from "@/components/ui/number-input"

type AngaPart = {
  id: string
  pn: string
  description: string | null
  manufacturer: string | null
  ataChapter: string | null
  uom: string
  serialised: boolean
  rotable: boolean
  shelfLifeControlled: boolean
  exportControlled: boolean
  prohibited: boolean
  certificateRequired: boolean
  hsCode: string | null
  leadTimeDays: number | null
}

const EMPTY_FORM = {
  pn: "", description: "", manufacturer: "", cageCode: "", ataChapter: "", uom: "EA",
  serialised: false, rotable: false, shelfLifeControlled: false, exportControlled: false,
  prohibited: false, certificateRequired: false, hsCode: "", leadTimeDays: "",
}

export function AngaCatalogue({ initialParts, canManage }: { initialParts: AngaPart[]; canManage: boolean }) {
  const router = useRouter()
  const [parts, setParts] = useState(initialParts)
  const [query, setQuery] = useState("")
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const filtered = useMemo(() => {
    if (!query.trim()) return parts
    const normalized = query.toUpperCase().replace(/[^A-Z0-9]/g, "")
    return parts.filter(p =>
      p.pn.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(normalized) ||
      (p.description ?? "").toLowerCase().includes(query.toLowerCase()),
    )
  }, [parts, query])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = { ...form, leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : null }
    const res = await fetch("/api/anga/parts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setParts(p => [created, ...p])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add part. Check the PN isn't already in use.")
    }
    setSaving(false)
  }

  return (
    <>
      <Header title="Aviation Parts" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Aviation Parts <span className="jc-page-title-accent">Catalogue</span>.</h2>
            <p className="jc-page-sub">{parts.length} part{parts.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> Add Part
              </button>
            </div>
          )}
        </div>

        <div className="g-form-group" style={{ maxWidth: 360, marginBottom: 16 }}>
          <div style={{ position: "relative" }}>
            <Search size={15} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", opacity: 0.4 }} />
            <input
              className="g-input"
              style={{ paddingLeft: 34 }}
              placeholder="Search PN or description… (e.g. AN960-10)"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">Add Part to Catalogue</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Part Number (PN) *</label>
                  <input className="g-input" required placeholder="AN960-10" value={form.pn}
                    onChange={e => setForm(f => ({ ...f, pn: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Manufacturer / CAGE</label>
                  <input className="g-input" placeholder="Honeywell" value={form.manufacturer}
                    onChange={e => setForm(f => ({ ...f, manufacturer: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Description</label>
                  <input className="g-input" placeholder="Flat washer, 10mm" value={form.description}
                    onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">ATA Chapter</label>
                  <input className="g-input" placeholder="32" value={form.ataChapter}
                    onChange={e => setForm(f => ({ ...f, ataChapter: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">UOM</label>
                  <input className="g-input" placeholder="EA" value={form.uom}
                    onChange={e => setForm(f => ({ ...f, uom: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">HS Code</label>
                  <input className="g-input" placeholder="8803.30" value={form.hsCode}
                    onChange={e => setForm(f => ({ ...f, hsCode: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Lead Time (days)</label>
                  <NumberInput className="g-input" min="0" value={form.leadTimeDays}
                    onChange={e => setForm(f => ({ ...f, leadTimeDays: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1", display: "flex", gap: 20, flexWrap: "wrap" }}>
                  {([
                    ["serialised", "Serialised"],
                    ["rotable", "Rotable"],
                    ["shelfLifeControlled", "Shelf-life controlled"],
                    ["exportControlled", "Export controlled"],
                    ["prohibited", "Prohibited (hard block)"],
                    ["certificateRequired", "Certificate required to ship"],
                  ] as const).map(([key, label]) => (
                    <label key={key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                      <input type="checkbox" className="njc-check-input" checked={form[key]}
                        onChange={e => setForm(f => ({ ...f, [key]: e.target.checked }))} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Add Part"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {filtered.length === 0 ? (
            <div className="g-empty">
              <Plane size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">{parts.length === 0 ? "No parts in the catalogue yet" : "No parts match your search"}</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead>
                  <tr>
                    <th>PN</th><th>Description</th><th>Manufacturer</th><th>ATA</th><th>UOM</th><th>Flags</th>{canManage && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => (
                    <tr key={p.id}>
                      <td style={{ fontFamily: "monospace", fontWeight: 600 }}>{p.pn}</td>
                      <td>{p.description ?? "—"}</td>
                      <td>{p.manufacturer ?? "—"}</td>
                      <td style={{ color: "var(--g-text-muted)" }}>{p.ataChapter ?? "—"}</td>
                      <td>{p.uom}</td>
                      <td>
                        {p.prohibited && <span className="g-badge g-badge-red" style={{ marginRight: 6 }}>Prohibited</span>}
                        {p.serialised && <span className="g-badge g-badge-blue" style={{ marginRight: 6 }}>Serialised</span>}
                        {p.rotable && <span className="g-badge g-badge-green" style={{ marginRight: 6 }}>Rotable</span>}
                        {p.shelfLifeControlled && <span className="g-badge g-badge-orange" style={{ marginRight: 6 }}>Shelf-life</span>}
                        {p.exportControlled && <span className="g-badge g-badge-gray">Export-ctrl</span>}
                        {p.certificateRequired && <span className="g-badge g-badge-orange" style={{ marginLeft: 6 }}>Cert required</span>}
                      </td>
                      {canManage && <td><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <Link href={`/dashboard/anga/parts/${p.id}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Pencil size={13} /> Edit</Link>
                        <DeleteRecordButton endpoint={`/api/anga/parts/${p.id}`} confirmText={`Delete ${p.pn}? Parts already in stock, quotes, RFQs or receipts can't be deleted.`} />
                      </div></td>}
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
