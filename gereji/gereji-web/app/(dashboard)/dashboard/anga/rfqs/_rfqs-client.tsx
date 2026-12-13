"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Header } from "@/components/layout/header"
import { ClipboardList, Plus, ChevronDown, ChevronRight, AlertTriangle, Pencil } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

type Rfq = {
  id: string
  number: string
  customerId: string | null
  source: string
  status: string
  aircraftReg: string | null
  requiredBy: Date | string | null
  aogFlag: boolean
  notes: string | null
  createdAt: Date | string
}

type RfqItem = {
  id: string
  rfqId: string
  partId: string | null
  pnFreeText: string | null
  quantity: number
  conditionAcceptable: string | null
}

type Customer = { id: string; name: string }

type LineForm = { pnFreeText: string; quantity: string; conditionAcceptable: string }

const EMPTY_LINE: LineForm = { pnFreeText: "", quantity: "1", conditionAcceptable: "" }
const EMPTY_HEADER = { customerId: "", source: "phone", aircraftReg: "", requiredBy: "", aogFlag: false, notes: "" }

const SOURCE_LABEL: Record<string, string> = {
  portal: "Portal", email: "Email", whatsapp: "WhatsApp", phone: "Phone", marketplace: "Marketplace",
}
const STATUS_BADGE: Record<string, string> = {
  new: "g-badge-blue", sourcing: "g-badge-orange", quoted: "g-badge-green", closed: "g-badge-gray", cancelled: "g-badge-red",
}

function urgencyRank(r: Rfq): number {
  if (r.aogFlag) return 0
  if (r.requiredBy) return 1
  return 2
}

export function AngaRfqs({ initialRfqs, initialItems, customers, canManage }: {
  initialRfqs: Rfq[]
  initialItems: RfqItem[]
  customers: Customer[]
  canManage: boolean
}) {
  const router = useRouter()
  const [rfqs, setRfqs] = useState(initialRfqs)
  const [items, setItems] = useState(initialItems)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [header, setHeader] = useState(EMPTY_HEADER)
  const [lines, setLines] = useState<LineForm[]>([{ ...EMPTY_LINE }])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [savingId, setSavingId] = useState<string | null>(null)

  const customerName = useMemo(() => {
    const map: Record<string, string> = {}
    for (const c of customers) map[c.id] = c.name
    return map
  }, [customers])

  const itemsByRfq = useMemo(() => {
    const map: Record<string, RfqItem[]> = {}
    for (const it of items) (map[it.rfqId] ??= []).push(it)
    return map
  }, [items])

  const sorted = useMemo(() => {
    return [...rfqs].sort((a, b) => {
      const r = urgencyRank(a) - urgencyRank(b)
      if (r !== 0) return r
      const ta = a.requiredBy ? new Date(a.requiredBy).getTime() : Infinity
      const tb = b.requiredBy ? new Date(b.requiredBy).getTime() : Infinity
      if (ta !== tb) return ta - tb
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [rfqs])

  function updateLine(i: number, patch: Partial<LineForm>) {
    setLines(ls => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = {
      ...header,
      customerId: header.customerId || null,
      requiredBy: header.requiredBy || null,
      items: lines
        .filter(l => l.pnFreeText.trim())
        .map(l => ({ pnFreeText: l.pnFreeText, quantity: Number(l.quantity) || 1, conditionAcceptable: l.conditionAcceptable || null })),
    }
    const res = await fetch("/api/anga/rfqs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setRfqs(r => [created, ...r])
      setHeader(EMPTY_HEADER)
      setLines([{ ...EMPTY_LINE }])
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to create RFQ.")
    }
    setSaving(false)
  }

  async function updateStatus(id: string, status: string) {
    setSavingId(id)
    const res = await fetch(`/api/anga/rfqs/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    if (res.ok) {
      const updated = await res.json()
      setRfqs(list => list.map(r => (r.id === id ? updated : r)))
      router.refresh()
    }
    setSavingId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — RFQ Queue" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">RFQ <span className="jc-page-title-accent">Queue</span>.</h2>
            <p className="jc-page-sub">{rfqs.length} request{rfqs.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> New RFQ
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">New RFQ</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Customer</label>
                  <select className="g-select" value={header.customerId}
                    onChange={e => setHeader(h => ({ ...h, customerId: e.target.value }))}>
                    <option value="">— Unmatched / phone-in —</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Source</label>
                  <select className="g-select" value={header.source}
                    onChange={e => setHeader(h => ({ ...h, source: e.target.value }))}>
                    {Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Aircraft Reg</label>
                  <input className="g-input" placeholder="5H-PWF" value={header.aircraftReg}
                    onChange={e => setHeader(h => ({ ...h, aircraftReg: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Required By</label>
                  <input className="g-input" type="date" value={header.requiredBy}
                    onChange={e => setHeader(h => ({ ...h, requiredBy: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 22 }}>
                  <input type="checkbox" className="njc-check-input" checked={header.aogFlag}
                    onChange={e => setHeader(h => ({ ...h, aogFlag: e.target.checked }))} />
                  <label style={{ fontSize: 13 }}>AOG — aircraft on ground</label>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Notes</label>
                  <input className="g-input" value={header.notes}
                    onChange={e => setHeader(h => ({ ...h, notes: e.target.value }))} />
                </div>
              </div>

              <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>Line items</div>
              {lines.map((line, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 10, marginBottom: 8 }}>
                  <input className="g-input" placeholder="PN (e.g. AN960-10)" value={line.pnFreeText}
                    onChange={e => updateLine(i, { pnFreeText: e.target.value })} />
                  <NumberInput className="g-input" min="1" placeholder="Qty" value={line.quantity}
                    onChange={e => updateLine(i, { quantity: e.target.value })} />
                  <input className="g-input" placeholder="Condition (SV,OH)" value={line.conditionAcceptable}
                    onChange={e => updateLine(i, { conditionAcceptable: e.target.value })} />
                  <button type="button" className="g-btn g-btn-outline g-btn-sm"
                    onClick={() => setLines(ls => ls.filter((_, idx) => idx !== i))} disabled={lines.length === 1}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className="g-btn g-btn-outline g-btn-sm" style={{ marginBottom: 16 }}
                onClick={() => setLines(ls => [...ls, { ...EMPTY_LINE }])}>
                <Plus size={13} /> Add Line
              </button>

              <div style={{ display: "flex", gap: 10 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Create RFQ"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {sorted.length === 0 ? (
            <div className="g-empty">
              <ClipboardList size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No RFQs yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th></th><th>Number</th><th>Customer</th><th>Source</th><th>Aircraft</th><th>Required By</th><th>Status</th>{canManage && <th>Update</th>}</tr></thead>
                <tbody>
                  {sorted.map(r => (
                    <Fragment key={r.id}>
                      <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(x => (x === r.id ? null : r.id))}>
                        <td style={{ width: 20 }}>{expanded === r.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                        <td style={{ fontFamily: "monospace", fontWeight: 600 }}>
                          {r.aogFlag && <AlertTriangle size={13} color="var(--st-red)" style={{ marginRight: 6, verticalAlign: -2 }} />}
                          {r.number}
                        </td>
                        <td>{r.customerId ? (customerName[r.customerId] ?? "—") : "—"}</td>
                        <td>{SOURCE_LABEL[r.source] ?? r.source}</td>
                        <td>{r.aircraftReg ?? "—"}</td>
                        <td style={{ color: "var(--g-text-muted)" }}>{r.requiredBy ? new Date(r.requiredBy).toLocaleDateString() : "—"}</td>
                        <td><span className={`g-badge ${STATUS_BADGE[r.status] ?? "g-badge-gray"}`}>{r.status}</span></td>
                        {canManage && (
                          <td onClick={e => e.stopPropagation()} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <Link href={`/dashboard/anga/rfqs/${r.id}/edit`} className="g-btn g-btn-ghost g-btn-sm" aria-label={`Edit ${r.number}`}><Pencil size={12} /></Link>
                            <DeleteRecordButton endpoint={`/api/anga/rfqs/${r.id}`} label="Delete" confirmText={`Delete ${r.number}? An RFQ that already has quotes or an AOG case is kept; cancel it instead.`} />
                            <select className="g-select" style={{ fontSize: 12, padding: "4px 8px" }}
                              value={r.status} disabled={savingId === r.id}
                              onChange={e => updateStatus(r.id, e.target.value)}>
                              <option value="new">New</option>
                              <option value="sourcing">Sourcing</option>
                              <option value="quoted">Quoted</option>
                              <option value="closed">Closed</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                          </td>
                        )}
                      </tr>
                      {expanded === r.id && (
                        <tr>
                          <td colSpan={canManage ? 8 : 7} style={{ background: "var(--g-hover)", padding: 16 }}>
                            {r.notes && <div style={{ marginBottom: 10, fontSize: 13 }}><strong>Notes:</strong> {r.notes}</div>}
                            {(itemsByRfq[r.id] ?? []).length === 0 ? (
                              <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>No line items.</div>
                            ) : (
                              <table className="g-table">
                                <thead><tr><th>PN</th><th>Qty</th><th>Condition Acceptable</th></tr></thead>
                                <tbody>
                                  {(itemsByRfq[r.id] ?? []).map(it => (
                                    <tr key={it.id}>
                                      <td style={{ fontFamily: "monospace" }}>{it.pnFreeText ?? "—"}</td>
                                      <td>{it.quantity}</td>
                                      <td>{it.conditionAcceptable ?? "—"}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
