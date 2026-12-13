"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { ArrowLeft, Plus, FileText, Link2, Printer, Pencil } from "lucide-react"
import { ACCEPTED_CERTIFICATE_TYPES } from "@/lib/anga/certificate-gate"

type Unit = {
  id: string
  partId: string
  serial: string | null
  lotNumber: string | null
  quantity: number
  condition: string
  ownership: string
  customsStatus: string
  availability: string
  locationId: string | null
  tsnHours: number | null
  csnCycles: number | null
  tsoHours: number | null
  csoCycles: number | null
  notes: string | null
}

type Part = { id: string; pn: string; description: string | null; rotable: boolean; certificateRequired: boolean } | null
type Location = { id: string; warehouse: string; zone: string | null; rack: string | null; bin: string | null }

type Certificate = {
  id: string
  type: string
  issuingAuthority: string | null
  formNumber: string | null
  issueDate: Date | string | null
  expiryDate: Date | string | null
  documentUrl: string | null
}

type TraceLink = {
  id: string
  sequence: number
  fromParty: string | null
  toParty: string | null
  hopType: string | null
  occurredAt: Date | string | null
  documentUrl: string | null
}

const EMPTY_CERT = { type: "FAA_8130_3", issuingAuthority: "", formNumber: "", issueDate: "", expiryDate: "", documentUrl: "" }
const EMPTY_HOP = { fromParty: "", toParty: "", hopType: "TRANSFER", occurredAt: "", documentUrl: "", notes: "" }

function locationLabel(l: Location) {
  return [l.warehouse, l.zone, l.rack, l.bin].filter(Boolean).join(" / ")
}

function isExpired(d: Date | string | null) {
  return d ? new Date(d).getTime() < Date.now() : false
}

export function AngaStockUnitDetail({ unit, part, locations, initialCertificates, initialTraceChain, canManage, canQuality }: {
  unit: Unit
  part: Part
  locations: Location[]
  initialCertificates: Certificate[]
  initialTraceChain: TraceLink[]
  canManage: boolean
  canQuality: boolean
}) {
  const router = useRouter()
  const [certificates, setCertificates] = useState(initialCertificates)
  const [traceChain, setTraceChain] = useState(initialTraceChain)
  const [showCertForm, setShowCertForm] = useState(false)
  const [showHopForm, setShowHopForm] = useState(false)
  const [certForm, setCertForm] = useState(EMPTY_CERT)
  const [hopForm, setHopForm] = useState(EMPTY_HOP)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const location = unit.locationId ? locations.find(l => l.id === unit.locationId) : null

  async function addCertificate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const res = await fetch(`/api/anga/stock-units/${unit.id}/certificates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...certForm,
        issueDate: certForm.issueDate || null,
        expiryDate: certForm.expiryDate || null,
        documentUrl: certForm.documentUrl || null,
      }),
    })
    if (res.ok) {
      const created = await res.json()
      setCertificates(c => [created, ...c])
      setCertForm(EMPTY_CERT)
      setShowCertForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add certificate.")
    }
    setSaving(false)
  }

  async function addHop(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const res = await fetch(`/api/anga/stock-units/${unit.id}/trace-chain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...hopForm, occurredAt: hopForm.occurredAt || null, documentUrl: hopForm.documentUrl || null }),
    })
    if (res.ok) {
      const created = await res.json()
      setTraceChain(t => [...t, created].sort((a, b) => a.sequence - b.sequence))
      setHopForm(EMPTY_HOP)
      setShowHopForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add trace hop.")
    }
    setSaving(false)
  }

  return (
    <>
      <Header title={part?.pn ?? "Stock Unit"} />
      <main className="g-main">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <Link href="/dashboard/anga/inventory" className="g-btn g-btn-ghost g-btn-sm" style={{ display: "inline-flex" }}>
            <ArrowLeft size={14} /> Back to Inventory
          </Link>
          {canManage && <Link href={`/dashboard/anga/inventory/${unit.id}/edit`} className="g-btn g-btn-outline"><Pencil size={15} /> Edit details</Link>}
          <Link href={`/dashboard/anga/inventory/${unit.id}/ata106`} className="g-btn g-btn-outline">
            <Printer size={14} /> ATA 106 Print View
          </Link>
        </div>

        {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}

        <div className="g-card" style={{ marginBottom: 20 }}>
          <div className="g-card-header"><span className="g-card-title">Unit Summary</span></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 16, fontSize: 13 }}>
            <div><div style={{ color: "var(--g-text-muted)" }}>PN</div><div style={{ fontFamily: "monospace", fontWeight: 600 }}>{part?.pn ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Serial / Lot</div><div style={{ fontFamily: "monospace" }}>{unit.serial ?? unit.lotNumber ?? "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Quantity</div><div>{unit.quantity}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Location</div><div>{location ? locationLabel(location) : "—"}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Condition</div><div><span className="g-badge g-badge-blue">{unit.condition}</span></div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Ownership</div><div>{unit.ownership}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Customs</div><div>{unit.customsStatus}</div></div>
            <div><div style={{ color: "var(--g-text-muted)" }}>Availability</div><div><span className="g-badge g-badge-green">{unit.availability}</span></div></div>
            {part?.certificateRequired && (
              <div style={{ gridColumn: "1/-1" }}><span className="g-badge g-badge-orange">Certificate required to ship</span></div>
            )}
            {part?.rotable && (
              <div style={{ gridColumn: "1/-1", color: "var(--g-text-muted)" }}>
                TSN: {unit.tsnHours ?? "—"}h · CSN: {unit.csnCycles ?? "—"} cycles · TSO: {unit.tsoHours ?? "—"}h · CSO: {unit.csoCycles ?? "—"} cycles
              </div>
            )}
          </div>
        </div>

        <div className="g-card" style={{ marginBottom: 20 }}>
          <div className="g-card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="g-card-title">Certificates</span>
            {canManage && (
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setShowCertForm(v => !v)}>
                <Plus size={13} /> Add Certificate
              </button>
            )}
          </div>

          {showCertForm && canManage && (
            <form onSubmit={addCertificate} style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--g-border, #eee)" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 12 }}>
                <select className="g-select" value={certForm.type} onChange={e => setCertForm(f => ({ ...f, type: e.target.value }))}>
                  {ACCEPTED_CERTIFICATE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <input className="g-input" placeholder="Issuing authority" value={certForm.issuingAuthority}
                  onChange={e => setCertForm(f => ({ ...f, issuingAuthority: e.target.value }))} />
                <input className="g-input" placeholder="Form number" value={certForm.formNumber}
                  onChange={e => setCertForm(f => ({ ...f, formNumber: e.target.value }))} />
                <div>
                  <label className="g-label">Issue date</label>
                  <input className="g-input" type="date" value={certForm.issueDate} onChange={e => setCertForm(f => ({ ...f, issueDate: e.target.value }))} />
                </div>
                <div>
                  <label className="g-label">Expiry date</label>
                  <input className="g-input" type="date" value={certForm.expiryDate} onChange={e => setCertForm(f => ({ ...f, expiryDate: e.target.value }))} />
                </div>
                <input className="g-input" placeholder="Document URL (optional)" value={certForm.documentUrl}
                  onChange={e => setCertForm(f => ({ ...f, documentUrl: e.target.value }))} />
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>{saving ? "Saving…" : "Add"}</button>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setShowCertForm(false)}>Cancel</button>
              </div>
            </form>
          )}

          {certificates.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>No certificates on file.</div>
          ) : (
            <table className="g-table">
              <thead><tr><th>Type</th><th>Issuing Authority</th><th>Form #</th><th>Issued</th><th>Expiry</th><th>Doc</th></tr></thead>
              <tbody>
                {certificates.map(c => (
                  <tr key={c.id}>
                    <td style={{ fontFamily: "monospace", fontWeight: 600 }}>{c.type}</td>
                    <td>{c.issuingAuthority ?? "—"}</td>
                    <td>{c.formNumber ?? "—"}</td>
                    <td>{c.issueDate ? new Date(c.issueDate).toLocaleDateString() : "—"}</td>
                    <td>
                      {c.expiryDate ? new Date(c.expiryDate).toLocaleDateString() : "No expiry"}
                      {isExpired(c.expiryDate) && <span className="g-badge g-badge-red" style={{ marginLeft: 6 }}>Expired</span>}
                    </td>
                    <td>{c.documentUrl ? <a href={c.documentUrl} target="_blank" rel="noreferrer"><Link2 size={13} /></a> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="g-card">
          <div className="g-card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="g-card-title">Trace Chain</span>
            {canManage && (
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setShowHopForm(v => !v)}>
                <Plus size={13} /> Add Hop
              </button>
            )}
          </div>

          {showHopForm && canManage && (
            <form onSubmit={addHop} style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--g-border, #eee)" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 12 }}>
                <input className="g-input" placeholder="From (e.g. OEM: Honeywell)" value={hopForm.fromParty}
                  onChange={e => setHopForm(f => ({ ...f, fromParty: e.target.value }))} />
                <input className="g-input" placeholder="To" value={hopForm.toParty}
                  onChange={e => setHopForm(f => ({ ...f, toParty: e.target.value }))} />
                <select className="g-select" value={hopForm.hopType} onChange={e => setHopForm(f => ({ ...f, hopType: e.target.value }))}>
                  <option value="OEM_RELEASE">OEM Release</option>
                  <option value="TRANSFER">Transfer</option>
                  <option value="REPAIR_RETURN">Repair Return</option>
                </select>
                <div>
                  <label className="g-label">Date</label>
                  <input className="g-input" type="date" value={hopForm.occurredAt} onChange={e => setHopForm(f => ({ ...f, occurredAt: e.target.value }))} />
                </div>
                <input className="g-input" placeholder="Document URL (optional)" value={hopForm.documentUrl}
                  onChange={e => setHopForm(f => ({ ...f, documentUrl: e.target.value }))} />
                <input className="g-input" placeholder="Notes" value={hopForm.notes} onChange={e => setHopForm(f => ({ ...f, notes: e.target.value }))} />
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>{saving ? "Saving…" : "Add"}</button>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setShowHopForm(false)}>Cancel</button>
              </div>
            </form>
          )}

          {traceChain.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>No trace chain recorded.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {traceChain.map((hop, i) => (
                <div key={hop.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                  <span className="g-badge g-badge-gray">{i + 1}</span>
                  <FileText size={13} style={{ opacity: 0.5 }} />
                  <strong>{hop.fromParty ?? "?"}</strong> → <strong>{hop.toParty ?? "?"}</strong>
                  <span className="g-badge g-badge-blue">{hop.hopType}</span>
                  {hop.occurredAt && <span style={{ color: "var(--g-text-muted)" }}>{new Date(hop.occurredAt).toLocaleDateString()}</span>}
                  {hop.documentUrl && <a href={hop.documentUrl} target="_blank" rel="noreferrer"><Link2 size={13} /></a>}
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </>
  )
}
