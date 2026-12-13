"use client"

import { useEffect, useRef, useState } from "react"
import { Plus, Trash2, Search, Package } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"

export type DraftLine = {
  key: string
  line_type: "labour" | "part" | "sublet" | "misc"
  description: string
  quantity: number
  unit_price: number | ""
  product_id?: string
  part_number?: string
  catalogue_price?: number | null
}

type PartHit = { id: string; name: string; sku: string | null; brand: string | null; sellPrice: number; quantity: number; unit: string }

const TYPE_LABEL: Record<DraftLine["line_type"], string> = { labour: "Labour", part: "Part", sublet: "Sublet", misc: "Other" }
export const newLine = (t: DraftLine["line_type"] = "labour"): DraftLine => ({ key: crypto.randomUUID(), line_type: t, description: "", quantity: 1, unit_price: "" })

/** Catalogue part search: type a name or part number, pick a result. */
function PartPicker({ onPick }: { onPick: (p: PartHit) => void }) {
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<PartHit[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { currency } = useCurrency()

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    if (q.trim().length < 2) return
    timer.current = setTimeout(async () => {
      setBusy(true)
      try {
        const r = await fetch(`/api/parts?q=${encodeURIComponent(q.trim())}`)
        setHits(r.ok ? (await r.json() as PartHit[]).slice(0, 8) : [])
        setOpen(true)
      } finally { setBusy(false) }
    }, 250)
  }, [q])

  return (
    <div style={{ position: "relative", flex: "1 1 260px", minWidth: 0 }}>
      <div style={{ position: "relative" }}>
        <Search size={15} style={{ position: "absolute", left: 12, top: 14, color: "var(--g-text-muted)" }} aria-hidden="true" />
        <input className="g-input" value={q} onChange={e => { setQ(e.target.value); if (e.target.value.trim().length < 2) setHits([]) }} onFocus={() => hits.length && setOpen(true)}
          placeholder="Add a catalogue part: name or part number" aria-label="Search catalogue parts" style={{ paddingLeft: 34 }} />
      </div>
      {open && q.trim().length >= 2 && (
        <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + 6px)", maxHeight: 320, overflowY: "auto" }}>
          {busy && <div className="g-dropdown-item g-td-muted">Searching…</div>}
          {!busy && hits.length === 0 && <div className="g-dropdown-item g-td-muted">No parts match. Add it in Parts first, or type it as a manual line.</div>}
          {hits.map(h => (
            <button key={h.id} type="button" role="option" aria-selected="false" className="g-dropdown-item"
              onClick={() => { onPick(h); setQ(""); setOpen(false) }}
              style={{ display: "flex", width: "100%", gap: 10, alignItems: "center", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}>
              <Package size={16} aria-hidden="true" />
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong>{h.name}</strong>
                <span className="g-td-muted" style={{ display: "block", fontSize: 12 }}>{h.sku ?? "no part number"}{h.brand ? ` · ${h.brand}` : ""} · {h.quantity} {h.unit} in stock</span>
              </span>
              <strong>{formatCurrency(h.sellPrice, currency)}</strong>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function LineEditor({ lines, onChange, taxPct }: { lines: DraftLine[]; onChange: (l: DraftLine[]) => void; taxPct: number | null }) {
  const { currency } = useCurrency()
  const set = (key: string, patch: Partial<DraftLine>) => onChange(lines.map(l => (l.key === key ? { ...l, ...patch } : l)))
  const subtotal = lines.reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.quantity) || 0), 0)
  const tax = taxPct ? Math.round(subtotal * taxPct) / 100 : 0

  return (
    <div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <PartPicker onPick={p => onChange([...lines.filter(l => l.description || l.unit_price !== ""), {
          key: crypto.randomUUID(), line_type: "part", description: p.name, quantity: 1, unit_price: p.sellPrice,
          product_id: p.id, part_number: p.sku ?? undefined, catalogue_price: p.sellPrice,
        }])} />
        <button type="button" className="g-btn g-btn-outline" onClick={() => onChange([...lines, newLine("labour")])}><Plus size={15} /> Labour</button>
        <button type="button" className="g-btn g-btn-outline" onClick={() => onChange([...lines, newLine("sublet")])}><Plus size={15} /> Sublet</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => onChange([...lines, newLine("misc")])}><Plus size={15} /> Other</button>
      </div>

      <div className="g-table-wrap" style={{ padding: 0 }}>
        <table className="g-table">
          <thead><tr><th>Type</th><th>Description</th><th style={{ width: 96 }}>Qty</th><th style={{ width: 150 }}>Unit price</th><th>Total</th><th aria-label="Remove" /></tr></thead>
          <tbody>
            {lines.map(l => {
              const total = (Number(l.unit_price) || 0) * (Number(l.quantity) || 0)
              const differs = l.catalogue_price != null && l.unit_price !== "" && Number(l.unit_price) !== l.catalogue_price
              return (
                <tr key={l.key}>
                  <td>
                    {l.product_id
                      ? <span className="g-badge g-badge-blue" title={l.part_number ?? undefined}>Part{l.part_number ? ` · ${l.part_number}` : ""}</span>
                      : <select className="g-select" aria-label="Line type" value={l.line_type} onChange={e => set(l.key, { line_type: e.target.value as DraftLine["line_type"] })}>
                          {(["labour", "part", "sublet", "misc"] as const).map(t => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                        </select>}
                  </td>
                  <td style={{ minWidth: 220 }}>
                    <input className="g-input" aria-label="Description" value={l.description} onChange={e => set(l.key, { description: e.target.value })} placeholder={l.line_type === "labour" ? "e.g. Replace front brake pads" : "Description"} />
                  </td>
                  <td><input className="g-input" aria-label="Quantity" type="number" min="0.01" step="0.01" value={l.quantity} onChange={e => set(l.key, { quantity: Number(e.target.value) })} /></td>
                  <td>
                    <input className="g-input" aria-label="Unit price" type="number" min="0" step="0.01" value={l.unit_price} onChange={e => set(l.key, { unit_price: e.target.value === "" ? "" : Number(e.target.value) })} placeholder="Price" />
                    {differs && <div className="g-td-sm" style={{ marginTop: 4 }}>Catalogue {formatCurrency(l.catalogue_price!, currency)}</div>}
                    {l.unit_price === "" && <div className="g-td-sm" style={{ marginTop: 4, color: "var(--st-amber)" }}>Price missing</div>}
                  </td>
                  <td style={{ fontWeight: 700 }}>{formatCurrency(total, currency)}</td>
                  <td>
                    <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${l.description || "line"}`} onClick={() => onChange(lines.filter(x => x.key !== l.key))}><Trash2 size={15} /></button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div style={{ display: "grid", gap: 6, justifyContent: "end", marginTop: 12, fontVariantNumeric: "tabular-nums" }}>
        <div style={{ display: "flex", gap: 24, justifyContent: "space-between" }}><span className="g-td-muted">Subtotal</span><strong>{formatCurrency(subtotal, currency)}</strong></div>
        <div style={{ display: "flex", gap: 24, justifyContent: "space-between" }}><span className="g-td-muted">VAT {taxPct != null ? `(${taxPct}%)` : "(workspace default)"}</span><strong>{taxPct != null ? formatCurrency(tax, currency) : "on save"}</strong></div>
        <div style={{ display: "flex", gap: 24, justifyContent: "space-between", fontSize: 18 }}><span>Total</span><strong>{formatCurrency(subtotal + tax, currency)}</strong></div>
      </div>
    </div>
  )
}

export const toLineInput = (l: DraftLine) => ({
  line_type: l.line_type, description: l.description.trim(), quantity: Number(l.quantity),
  ...(l.unit_price === "" ? {} : { unit_price: Number(l.unit_price) }),
  ...(l.product_id ? { product_id: l.product_id } : {}), ...(l.part_number ? { part_number: l.part_number } : {}),
})
