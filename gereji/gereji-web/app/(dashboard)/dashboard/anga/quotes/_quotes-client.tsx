"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Header } from "@/components/layout/header"
import { FileText, Plus, ChevronDown, ChevronRight, Clock, Copy, Pencil } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { NumberInput } from "@/components/ui/number-input"

type Quote = {
  id: string
  number: string
  rfqId: string | null
  customerId: string | null
  version: number
  previousVersionId: string | null
  status: string
  currency: string
  fxRate: number | null
  fxBufferPercent: number
  validUntil: Date | string | null
  subtotalMinor: number
  marginTotalMinor: number
  totalMinor: number
  notes: string | null
  createdAt: Date | string
}

type QuoteItem = {
  id: string
  quoteId: string
  pnFreeText: string | null
  description: string | null
  quantity: number
  partCostMinor: number
  freightMinor: number
  dutyVatMinor: number
  clearanceFeeMinor: number
  handlingMinor: number
  marginPercent: number
  lineCostMinor: number
  marginMinor: number
  sellPriceMinor: number
}

type Customer = { id: string; name: string }
type Rfq = { id: string; number: string }

type LineForm = {
  pnFreeText: string; description: string; quantity: string
  partCostMinor: string; freightMinor: string; dutyVatMinor: string; clearanceFeeMinor: string; handlingMinor: string
  marginPercent: string
}

const EMPTY_LINE: LineForm = {
  pnFreeText: "", description: "", quantity: "1",
  partCostMinor: "0", freightMinor: "0", dutyVatMinor: "0", clearanceFeeMinor: "0", handlingMinor: "0",
  marginPercent: "0",
}

const STATUS_BADGE: Record<string, string> = {
  draft: "g-badge-gray", issued: "g-badge-blue", accepted: "g-badge-green",
  declined: "g-badge-red", expired: "g-badge-orange", superseded: "g-badge-gray",
}

function toMajor(minor: number) {
  return minor / 100
}

export function AngaQuotes({ initialQuotes, initialItems, customers, rfqs, baseCurrency, canManage }: {
  initialQuotes: Quote[]
  initialItems: QuoteItem[]
  customers: Customer[]
  rfqs: Rfq[]
  baseCurrency: string
  canManage: boolean
}) {
  const router = useRouter()
  const [quotes, setQuotes] = useState(initialQuotes)
  const [items, setItems] = useState(initialItems)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [header, setHeader] = useState({
    customerId: "", rfqId: "", currency: baseCurrency, fxRate: "", fxBufferPercent: "0", validUntil: "", notes: "",
  })
  const [lines, setLines] = useState<LineForm[]>([{ ...EMPTY_LINE }])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [savingId, setSavingId] = useState<string | null>(null)

  const customerName = useMemo(() => {
    const map: Record<string, string> = {}
    for (const c of customers) map[c.id] = c.name
    return map
  }, [customers])

  const itemsByQuote = useMemo(() => {
    const map: Record<string, QuoteItem[]> = {}
    for (const it of items) (map[it.quoteId] ??= []).push(it)
    return map
  }, [items])

  const sorted = useMemo(
    () => [...quotes].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [quotes],
  )

  function updateLine(i: number, patch: Partial<LineForm>) {
    setLines(ls => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = {
      customerId: header.customerId || null,
      rfqId: header.rfqId || null,
      currency: header.currency,
      fxRate: header.currency !== baseCurrency && header.fxRate ? Number(header.fxRate) : null,
      fxBufferPercent: Number(header.fxBufferPercent) || 0,
      validUntil: header.validUntil || null,
      notes: header.notes || null,
      items: lines
        .filter(l => l.pnFreeText.trim())
        .map(l => ({
          pnFreeText: l.pnFreeText,
          description: l.description || null,
          quantity: Number(l.quantity) || 1,
          partCostMinor: Math.round(Number(l.partCostMinor) * 100) || 0,
          freightMinor: Math.round(Number(l.freightMinor) * 100) || 0,
          dutyVatMinor: Math.round(Number(l.dutyVatMinor) * 100) || 0,
          clearanceFeeMinor: Math.round(Number(l.clearanceFeeMinor) * 100) || 0,
          handlingMinor: Math.round(Number(l.handlingMinor) * 100) || 0,
          marginPercent: Number(l.marginPercent) || 0,
        })),
    }
    const res = await fetch("/api/anga/quotes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setQuotes(q => [created, ...q])
      setHeader({ customerId: "", rfqId: "", currency: baseCurrency, fxRate: "", fxBufferPercent: "0", validUntil: "", notes: "" })
      setLines([{ ...EMPTY_LINE }])
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to create quote.")
    }
    setSaving(false)
  }

  async function updateStatus(id: string, status: string) {
    setSavingId(id)
    const res = await fetch(`/api/anga/quotes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    if (res.ok) {
      const updated = await res.json()
      setQuotes(list => list.map(q => (q.id === id ? updated : q)))
      router.refresh()
    }
    setSavingId(null)
  }

  async function newVersion(id: string) {
    setSavingId(id)
    const res = await fetch(`/api/anga/quotes/${id}/version`, { method: "POST" })
    if (res.ok) {
      router.refresh()
      window.location.reload()
    }
    setSavingId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — Quotes" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Quotes<span className="jc-page-title-accent">.</span></h2>
            <p className="jc-page-sub">{quotes.length} quote{quotes.length === 1 ? "" : "s"}</p>
          </div>
          {canManage && (
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> New Quote
              </button>
            </div>
          )}
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">New Quote</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Customer</label>
                  <select className="g-select" value={header.customerId}
                    onChange={e => setHeader(h => ({ ...h, customerId: e.target.value }))}>
                    <option value="">— None —</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Linked RFQ</label>
                  <select className="g-select" value={header.rfqId}
                    onChange={e => setHeader(h => ({ ...h, rfqId: e.target.value }))}>
                    <option value="">— None —</option>
                    {rfqs.map(r => <option key={r.id} value={r.id}>{r.number}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Currency</label>
                  <input className="g-input" value={header.currency}
                    onChange={e => setHeader(h => ({ ...h, currency: e.target.value.toUpperCase() }))} />
                </div>
                {header.currency !== baseCurrency && (
                  <>
                    <div className="g-form-group">
                      <label className="g-label">FX Rate (1 {header.currency} = ? {baseCurrency})</label>
                      <NumberInput className="g-input" step="0.0001" value={header.fxRate}
                        onChange={e => setHeader(h => ({ ...h, fxRate: e.target.value }))} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">FX Buffer %</label>
                      <NumberInput className="g-input" step="0.1" value={header.fxBufferPercent}
                        onChange={e => setHeader(h => ({ ...h, fxBufferPercent: e.target.value }))} />
                    </div>
                  </>
                )}
                <div className="g-form-group">
                  <label className="g-label">Valid Until</label>
                  <input className="g-input" type="date" value={header.validUntil}
                    onChange={e => setHeader(h => ({ ...h, validUntil: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Notes</label>
                  <input className="g-input" value={header.notes}
                    onChange={e => setHeader(h => ({ ...h, notes: e.target.value }))} />
                </div>
              </div>

              <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
                Line items ({header.currency} amounts, major units — e.g. 125.50)
              </div>
              {lines.map((line, i) => (
                <div key={i} className="g-card" style={{ marginBottom: 10, padding: 12 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 2fr 1fr", gap: 8, marginBottom: 8 }}>
                    <input className="g-input" placeholder="PN" value={line.pnFreeText}
                      onChange={e => updateLine(i, { pnFreeText: e.target.value })} />
                    <input className="g-input" placeholder="Description" value={line.description}
                      onChange={e => updateLine(i, { description: e.target.value })} />
                    <NumberInput className="g-input" min="1" placeholder="Qty" value={line.quantity}
                      onChange={e => updateLine(i, { quantity: e.target.value })} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 }}>
                    <NumberInput className="g-input" step="0.01" placeholder="Part cost" value={line.partCostMinor}
                      onChange={e => updateLine(i, { partCostMinor: e.target.value })} />
                    <NumberInput className="g-input" step="0.01" placeholder="Freight" value={line.freightMinor}
                      onChange={e => updateLine(i, { freightMinor: e.target.value })} />
                    <NumberInput className="g-input" step="0.01" placeholder="Duty/VAT" value={line.dutyVatMinor}
                      onChange={e => updateLine(i, { dutyVatMinor: e.target.value })} />
                    <NumberInput className="g-input" step="0.01" placeholder="Clearance" value={line.clearanceFeeMinor}
                      onChange={e => updateLine(i, { clearanceFeeMinor: e.target.value })} />
                    <NumberInput className="g-input" step="0.01" placeholder="Handling" value={line.handlingMinor}
                      onChange={e => updateLine(i, { handlingMinor: e.target.value })} />
                    <NumberInput className="g-input" step="0.1" placeholder="Margin %" value={line.marginPercent}
                      onChange={e => updateLine(i, { marginPercent: e.target.value })} />
                  </div>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" style={{ marginTop: 8 }}
                    onClick={() => setLines(ls => ls.filter((_, idx) => idx !== i))} disabled={lines.length === 1}>
                    Remove line
                  </button>
                </div>
              ))}
              <button type="button" className="g-btn g-btn-outline g-btn-sm" style={{ marginBottom: 16 }}
                onClick={() => setLines(ls => [...ls, { ...EMPTY_LINE }])}>
                <Plus size={13} /> Add Line
              </button>

              <div style={{ display: "flex", gap: 10 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Create Quote"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {sorted.length === 0 ? (
            <div className="g-empty">
              <FileText size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No quotes yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th></th><th>Number</th><th>Customer</th><th>Ver.</th><th>Currency</th><th>Total</th><th>Valid Until</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead>
                <tbody>
                  {sorted.map(q => {
                    const isExpired = q.validUntil ? new Date(q.validUntil).getTime() < Date.now() : false
                    return (
                      <Fragment key={q.id}>
                        <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(x => (x === q.id ? null : q.id))}>
                          <td style={{ width: 20 }}>{expanded === q.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                          <td style={{ fontFamily: "monospace", fontWeight: 600 }}>{q.number}</td>
                          <td>{q.customerId ? (customerName[q.customerId] ?? "—") : "—"}</td>
                          <td>v{q.version}</td>
                          <td>{q.currency}</td>
                          <td style={{ fontWeight: 600 }}>{formatCurrency(toMajor(q.totalMinor), q.currency)}</td>
                          <td style={{ color: "var(--g-text-muted)" }}>
                            {q.validUntil ? new Date(q.validUntil).toLocaleDateString() : "—"}
                            {isExpired && q.status === "issued" && (
                              <span className="g-badge g-badge-orange" style={{ marginLeft: 6 }}><Clock size={10} style={{ verticalAlign: -1 }} /> Expired</span>
                            )}
                          </td>
                          <td><span className={`g-badge ${STATUS_BADGE[q.status] ?? "g-badge-gray"}`}>{q.status}</span></td>
                          {canManage && (
                            <td onClick={e => e.stopPropagation()} style={{ display: "flex", gap: 6 }}>
                              <select className="g-select" style={{ fontSize: 12, padding: "4px 8px" }}
                                value={q.status} disabled={savingId === q.id}
                                onChange={e => updateStatus(q.id, e.target.value)}>
                                <option value="draft">Draft</option>
                                <option value="issued">Issued</option>
                                <option value="accepted">Accepted</option>
                                <option value="declined">Declined</option>
                                <option value="expired">Expired</option>
                              </select>
                              <button type="button" className="g-btn g-btn-outline g-btn-sm" title="Create new version"
                                disabled={savingId === q.id} onClick={() => newVersion(q.id)}>
                                <Copy size={12} />
                              </button>
                              {q.status === "draft" && <>
                                <Link href={`/dashboard/anga/quotes/${q.id}/edit`} className="g-btn g-btn-ghost g-btn-sm" aria-label={`Edit ${q.number}`}><Pencil size={12} /></Link>
                                <DeleteRecordButton endpoint={`/api/anga/quotes/${q.id}`} label="Delete" confirmText={`Delete draft ${q.number}? Its lines go with it.`} />
                              </>}
                            </td>
                          )}
                        </tr>
                        {expanded === q.id && (
                          <tr>
                            <td colSpan={canManage ? 9 : 8} style={{ background: "var(--g-hover)", padding: 16 }}>
                              {q.notes && <div style={{ marginBottom: 10, fontSize: 13 }}><strong>Notes:</strong> {q.notes}</div>}
                              {q.fxRate && (
                                <div style={{ marginBottom: 10, fontSize: 13 }}>
                                  <strong>FX:</strong> 1 {q.currency} = {q.fxRate} {baseCurrency} (+{q.fxBufferPercent}% buffer)
                                </div>
                              )}
                              {(itemsByQuote[q.id] ?? []).length === 0 ? (
                                <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>No line items.</div>
                              ) : (
                                <table className="g-table">
                                  <thead><tr><th>PN</th><th>Description</th><th>Qty</th><th>Line Cost</th><th>Margin %</th><th>Sell Price</th></tr></thead>
                                  <tbody>
                                    {(itemsByQuote[q.id] ?? []).map(it => (
                                      <tr key={it.id}>
                                        <td style={{ fontFamily: "monospace" }}>{it.pnFreeText ?? "—"}</td>
                                        <td>{it.description ?? "—"}</td>
                                        <td>{it.quantity}</td>
                                        <td>{formatCurrency(toMajor(it.lineCostMinor), q.currency)}</td>
                                        <td>{it.marginPercent}%</td>
                                        <td style={{ fontWeight: 600 }}>{formatCurrency(toMajor(it.sellPriceMinor), q.currency)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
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
