"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { PackageCheck, Plus, ChevronDown, ChevronRight, Check, ShieldAlert, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

type Receipt = {
  id: string
  supplierId: string | null
  poReference: string | null
  receivedAt: Date | string
  notes: string | null
}

type Line = {
  id: string
  receiptId: string
  stockUnitId: string
  inspectionOutcome: string
  inspectionNotes: string | null
  putawayLocationId: string | null
}

type StockUnit = {
  id: string
  partId: string
  serial: string | null
  lotNumber: string | null
  quantity: number
  condition: string
  availability: string
}

type Supplier = { id: string; name: string }
type Part = { id: string; pn: string }
type Location = { id: string; warehouse: string; zone: string | null; rack: string | null; bin: string | null }

type LineForm = { partId: string; serial: string; lotNumber: string; quantity: string; condition: string }

const EMPTY_LINE: LineForm = { partId: "", serial: "", lotNumber: "", quantity: "1", condition: "NE" }
const OUTCOME_BADGE: Record<string, string> = {
  pending: "g-badge-gray", accepted: "g-badge-green", quarantined: "g-badge-orange", rejected: "g-badge-red",
}

function locationLabel(l: Location) {
  return [l.warehouse, l.zone, l.rack, l.bin].filter(Boolean).join(" / ")
}

export function AngaReceiving({ initialReceipts, initialLines, stockUnits, suppliers, parts, locations, canManage, canQuality }: {
  initialReceipts: Receipt[]
  initialLines: Line[]
  stockUnits: StockUnit[]
  suppliers: Supplier[]
  parts: Part[]
  locations: Location[]
  canManage: boolean
  canQuality: boolean
}) {
  const router = useRouter()
  const [receipts, setReceipts] = useState(initialReceipts)
  const [lines, setLines] = useState(initialLines)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [header, setHeader] = useState({ supplierId: "", poReference: "", notes: "" })
  const [lineForms, setLineForms] = useState<LineForm[]>([{ ...EMPTY_LINE }])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [locationByLine, setLocationByLine] = useState<Record<string, string>>({})

  const supplierName = useMemo(() => {
    const map: Record<string, string> = {}
    for (const s of suppliers) map[s.id] = s.name
    return map
  }, [suppliers])

  const partById = useMemo(() => {
    const map: Record<string, Part> = {}
    for (const p of parts) map[p.id] = p
    return map
  }, [parts])

  const stockUnitById = useMemo(() => {
    const map: Record<string, StockUnit> = {}
    for (const u of stockUnits) map[u.id] = u
    return map
  }, [stockUnits])

  const linesByReceipt = useMemo(() => {
    const map: Record<string, Line[]> = {}
    for (const l of lines) (map[l.receiptId] ??= []).push(l)
    return map
  }, [lines])

  function updateLine(i: number, patch: Partial<LineForm>) {
    setLineForms(ls => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = {
      supplierId: header.supplierId || null,
      poReference: header.poReference || null,
      notes: header.notes || null,
      lines: lineForms
        .filter(l => l.partId)
        .map(l => ({
          partId: l.partId,
          serial: l.serial || null,
          lotNumber: l.lotNumber || null,
          quantity: Number(l.quantity) || 1,
          condition: l.condition,
        })),
    }
    const res = await fetch("/api/anga/goods-receipts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      setHeader({ supplierId: "", poReference: "", notes: "" })
      setLineForms([{ ...EMPTY_LINE }])
      setShowForm(false)
      router.refresh()
      window.location.reload()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to create receipt.")
    }
    setSaving(false)
  }

  async function inspect(receiptId: string, lineId: string, outcome: string) {
    setBusyId(lineId)
    const res = await fetch(`/api/anga/goods-receipts/${receiptId}/lines/${lineId}/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome }),
    })
    if (res.ok) { router.refresh(); window.location.reload() }
    setBusyId(null)
  }

  async function putaway(receiptId: string, lineId: string) {
    const locationId = locationByLine[lineId]
    if (!locationId) return
    setBusyId(lineId)
    const res = await fetch(`/api/anga/goods-receipts/${receiptId}/lines/${lineId}/putaway`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationId }),
    })
    if (res.ok) { router.refresh(); window.location.reload() }
    setBusyId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — Receiving" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Goods <span className="jc-page-title-accent">Receiving</span>.</h2>
            <p className="jc-page-sub">{receipts.length} receipt{receipts.length === 1 ? "" : "s"}{!canQuality && " · inspection sign-off requires QA permission"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> New Receipt
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">New Goods Receipt</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Supplier</label>
                  <select className="g-select" value={header.supplierId} onChange={e => setHeader(h => ({ ...h, supplierId: e.target.value }))}>
                    <option value="">— None —</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">PO Reference</label>
                  <input className="g-input" placeholder="No PO entity yet — free text" value={header.poReference}
                    onChange={e => setHeader(h => ({ ...h, poReference: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Notes</label>
                  <input className="g-input" value={header.notes} onChange={e => setHeader(h => ({ ...h, notes: e.target.value }))} />
                </div>
              </div>

              <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>Lines received</div>
              {lineForms.map((line, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr 1fr auto", gap: 8, marginBottom: 8, alignItems: "center" }}>
                  <select className="g-select" value={line.partId} onChange={e => updateLine(i, { partId: e.target.value })}>
                    <option value="">— Select part —</option>
                    {parts.map(p => <option key={p.id} value={p.id}>{p.pn}</option>)}
                  </select>
                  <input className="g-input" placeholder="Serial (if any)" value={line.serial} onChange={e => updateLine(i, { serial: e.target.value })} />
                  <input className="g-input" placeholder="Lot (if any)" value={line.lotNumber} onChange={e => updateLine(i, { lotNumber: e.target.value })} />
                  <NumberInput className="g-input" min="1" placeholder="Qty" value={line.quantity} onChange={e => updateLine(i, { quantity: e.target.value })} />
                  <select className="g-select" value={line.condition} onChange={e => updateLine(i, { condition: e.target.value })}>
                    <option value="NE">NE — new</option>
                    <option value="NS">NS — new surplus</option>
                    <option value="AR">AR — as removed</option>
                  </select>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={lineForms.length === 1}
                    onClick={() => setLineForms(ls => ls.filter((_, idx) => idx !== i))}>Remove</button>
                </div>
              ))}
              <button type="button" className="g-btn g-btn-outline g-btn-sm" style={{ marginBottom: 16 }}
                onClick={() => setLineForms(ls => [...ls, { ...EMPTY_LINE }])}>
                <Plus size={13} /> Add Line
              </button>

              <div style={{ display: "flex", gap: 10 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>{saving ? "Saving…" : "Create Receipt"}</button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {receipts.length === 0 ? (
            <div className="g-empty">
              <PackageCheck size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No goods receipts yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th></th><th>Received</th><th>Supplier</th><th>PO Reference</th><th>Lines</th></tr></thead>
                <tbody>
                  {receipts.map(r => {
                    const receiptLines = linesByReceipt[r.id] ?? []
                    const pendingCount = receiptLines.filter(l => l.inspectionOutcome === "pending").length
                    return (
                      <Fragment key={r.id}>
                        <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(x => (x === r.id ? null : r.id))}>
                          <td style={{ width: 20 }}>{expanded === r.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                          <td>{new Date(r.receivedAt).toLocaleDateString()}</td>
                          <td>{r.supplierId ? (supplierName[r.supplierId] ?? "—") : "—"}</td>
                          <td style={{ fontFamily: "monospace" }}>{r.poReference ?? "—"}</td>
                          <td>{receiptLines.length} line{receiptLines.length === 1 ? "" : "s"}{pendingCount > 0 && <span className="g-badge g-badge-gray" style={{ marginLeft: 6 }}>{pendingCount} pending</span>}</td>
                        </tr>
                        {expanded === r.id && (
                          <tr>
                            <td colSpan={5} style={{ background: "var(--g-hover)", padding: 16 }}>
                              {r.notes && <div style={{ marginBottom: 10, fontSize: 13 }}><strong>Notes:</strong> {r.notes}</div>}
                              <table className="g-table">
                                <thead><tr><th>PN</th><th>Serial/Lot</th><th>Qty</th><th>Condition</th><th>Availability</th><th>Inspection</th><th>Actions</th></tr></thead>
                                <tbody>
                                  {receiptLines.map(l => {
                                    const unit = stockUnitById[l.stockUnitId]
                                    const part = unit ? partById[unit.partId] : null
                                    return (
                                      <tr key={l.id}>
                                        <td style={{ fontFamily: "monospace", fontWeight: 600 }}>{part?.pn ?? "—"}</td>
                                        <td style={{ fontFamily: "monospace" }}>{unit?.serial ?? unit?.lotNumber ?? "—"}</td>
                                        <td>{unit?.quantity ?? "—"}</td>
                                        <td>{unit?.condition ?? "—"}</td>
                                        <td>{unit?.availability ?? "—"}</td>
                                        <td><span className={`g-badge ${OUTCOME_BADGE[l.inspectionOutcome] ?? "g-badge-gray"}`}>{l.inspectionOutcome}</span></td>
                                        <td>
                                          {l.inspectionOutcome === "pending" && canQuality && (
                                            <div style={{ display: "flex", gap: 4 }}>
                                              <button type="button" className="g-btn g-btn-outline g-btn-sm" title="Accept" disabled={busyId === l.id}
                                                onClick={() => inspect(r.id, l.id, "accepted")}><Check size={12} /></button>
                                              <button type="button" className="g-btn g-btn-outline g-btn-sm" title="Quarantine" disabled={busyId === l.id}
                                                onClick={() => inspect(r.id, l.id, "quarantined")}><ShieldAlert size={12} /></button>
                                              <button type="button" className="g-btn g-btn-outline g-btn-sm" title="Reject" disabled={busyId === l.id}
                                                onClick={() => inspect(r.id, l.id, "rejected")}><X size={12} /></button>
                                            </div>
                                          )}
                                          {l.inspectionOutcome === "pending" && !canQuality && (
                                            <span style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Awaiting QA</span>
                                          )}
                                          {l.inspectionOutcome === "accepted" && !l.putawayLocationId && canManage && (
                                            <div style={{ display: "flex", gap: 4 }}>
                                              <select className="g-select" style={{ fontSize: 12 }} value={locationByLine[l.id] ?? ""}
                                                onChange={e => setLocationByLine(m => ({ ...m, [l.id]: e.target.value }))}>
                                                <option value="">Bin…</option>
                                                {locations.map(loc => <option key={loc.id} value={loc.id}>{locationLabel(loc)}</option>)}
                                              </select>
                                              <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busyId === l.id || !locationByLine[l.id]}
                                                onClick={() => putaway(r.id, l.id)}>Put away</button>
                                            </div>
                                          )}
                                          {l.putawayLocationId && <span className="g-badge g-badge-green">Put away</span>}
                                        </td>
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
