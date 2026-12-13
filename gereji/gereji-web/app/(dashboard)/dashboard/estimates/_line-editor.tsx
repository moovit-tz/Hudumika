"use client"

import "./line-editor.css"

import { useEffect, useRef, useState } from "react"
import { Plus, Trash2, Search, Package, Wrench, Hammer } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"
import { NumberInput } from "@/components/ui/number-input"
import "./line-editor.css"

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
type ServiceHit = { id: string; service_code: string; category: string; industry_key: string; name: string; line_type: "labour" | "sublet" | "other"; unit_label: string; currency: string; default_price: number }

type ToolHit = { id: string; asset_id: string; asset_name: string; permanent_code: string; basis: "elapsed_hour" | "meter_hour" | "day"; rate: number; currency: string; minimum_units: number; deposit_amount: number }
const BASIS_LABEL: Record<ToolHit["basis"], string> = { day: "day", elapsed_hour: "hour", meter_hour: "meter hour" }

const TYPE_LABEL: Record<DraftLine["line_type"], string> = { labour: "Labour", part: "Part", sublet: "Sublet", misc: "Other" }
export const newLine = (t: DraftLine["line_type"] = "labour"): DraftLine => ({ key: crypto.randomUUID(), line_type: t, description: "", quantity: 1, unit_price: "" })

/** Priced industry service catalog picker: search or pick any active service. */
function ServicePicker({ onPick }: { onPick: (s: ServiceHit) => void }) {
  const [q, setQ] = useState("")
  const [all, setAll] = useState<ServiceHit[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const { currency } = useCurrency()

  function ensureLoaded() {
    if (all.length > 0 || busy) return
    setBusy(true)
    fetch("/api/gereji-v2/services?active_only=true")
      .then(r => (r.ok ? r.json() : { services: [] }))
      .then((d: { services?: ServiceHit[] }) => {
        setAll(d.services ?? [])
      })
      .finally(() => setBusy(false))
  }

  const s = q.trim().toLowerCase()
  const hits = !s
    ? all.slice(0, 10)
    : all.filter(x =>
        x.name.toLowerCase().includes(s) ||
        x.service_code.toLowerCase().includes(s) ||
        x.category.toLowerCase().includes(s) ||
        x.industry_key.toLowerCase().includes(s),
      ).slice(0, 12)

  return (
    <div style={{ position: "relative", flex: "1 1 260px", minWidth: 0 }}>
      <div className="le-search">
        <Wrench size={15} className="le-ic" aria-hidden="true" />
        <input
          className="g-input"
          value={q}
          onFocus={() => { setOpen(true); ensureLoaded() }}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={e => { setQ(e.target.value); setOpen(true); ensureLoaded() }}
          placeholder="Add a priced service: e.g. detailing, scan, oil, paint"
          aria-label="Search priced services"
         
        />
      </div>
      {open && (
        <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + 6px)", maxHeight: 320, overflowY: "auto" }}>
          {busy && <div className="g-dropdown-item g-td-muted">Loading priced services…</div>}
          {!busy && hits.length === 0 && (
            <div className="g-dropdown-item g-td-muted">No matching services found in Services &amp; Pricing.</div>
          )}
          {hits.map(h => (
            <button
              key={h.id}
              type="button"
              role="option"
              aria-selected="false"
              className="g-dropdown-item"
              onMouseDown={e => { e.preventDefault(); onPick(h); setQ(""); setOpen(false) }}
              style={{ display: "flex", width: "100%", gap: 10, alignItems: "center", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
            >
              <Wrench size={16} aria-hidden="true" />
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong>{h.name}</strong>
                <span className="g-td-muted" style={{ display: "block", fontSize: 12 }}>{h.category} · {h.service_code} · per {h.unit_label}</span>
              </span>
              <strong>{formatCurrency(h.default_price, h.currency || currency)}</strong>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Tools and equipment for hire (Hire ▸ rate cards): a line at the hire rate, for the minimum period. */
function ToolPicker({ onPick }: { onPick: (t: ToolHit) => void }) {
  const [q, setQ] = useState("")
  const [all, setAll] = useState<ToolHit[] | null>(null)
  const [open, setOpen] = useState(false)
  function ensureLoaded() {
    if (all) return
    fetch("/api/hire/rates").then(r => (r.ok ? r.json() : { rates: [] })).then((d: { rates?: ToolHit[] }) => setAll(d.rates ?? [])).catch(() => setAll([]))
  }
  const s = q.trim().toLowerCase()
  const hits = (all ?? []).filter(t => !s || t.asset_name.toLowerCase().includes(s) || t.permanent_code.toLowerCase().includes(s)).slice(0, 12)
  return (
    <div style={{ position: "relative", flex: "1 1 220px", minWidth: 0 }}>
      <div className="le-search">
        <Hammer size={15} className="le-ic" aria-hidden="true" />
        <input className="g-input" value={q} onFocus={() => { setOpen(true); ensureLoaded() }} onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={e => { setQ(e.target.value); setOpen(true); ensureLoaded() }} placeholder="Add a tool or equipment hire" aria-label="Search tools and equipment for hire" />
      </div>
      {open && (
        <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + 6px)", maxHeight: 320, overflowY: "auto" }}>
          {all === null && <div className="g-dropdown-item g-td-muted">Loading hire rates…</div>}
          {all !== null && hits.length === 0 && <div className="g-dropdown-item g-td-muted">{all.length === 0 ? "No hire rates set yet. Add them under Hire ▸ Rates." : "No tool matches."}</div>}
          {hits.map(h => (
            <button key={h.id} type="button" role="option" aria-selected="false" className="g-dropdown-item"
              onMouseDown={e => { e.preventDefault(); onPick(h); setQ(""); setOpen(false) }}
              style={{ display: "flex", width: "100%", gap: 10, alignItems: "center", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}>
              <Hammer size={16} aria-hidden="true" />
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong>{h.asset_name}</strong>
                <span className="g-td-muted" style={{ display: "block", fontSize: 12 }}>{h.permanent_code} · per {BASIS_LABEL[h.basis]}{h.minimum_units > 0 ? ` · minimum ${h.minimum_units}` : ""}{h.deposit_amount > 0 ? ` · deposit ${formatCurrency(h.deposit_amount, h.currency)}` : ""}</span>
              </span>
              <strong>{formatCurrency(h.rate, h.currency)}</strong>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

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
      <div className="le-search">
        <Search size={15} className="le-ic" aria-hidden="true" />
        <input className="g-input" value={q} onChange={e => { setQ(e.target.value); if (e.target.value.trim().length < 2) setHits([]) }} onFocus={() => hits.length && setOpen(true)}
          placeholder="Add a catalogue part: name or part number" aria-label="Search catalogue parts" />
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

export function LineEditor({ lines, onChange, taxPct, allowTools = false, showTotals = true }: {
  lines: DraftLine[]; onChange: (l: DraftLine[]) => void; taxPct: number | null
  /** Offer tool / equipment hire from the hire rate cards (the quote calculator). */
  allowTools?: boolean
  /** Hide the built-in subtotal/VAT/total when the page shows its own (the quote calculator). */
  showTotals?: boolean
}) {
  const { currency } = useCurrency()
  const set = (key: string, patch: Partial<DraftLine>) => onChange(lines.map(l => (l.key === key ? { ...l, ...patch } : l)))
  const subtotal = lines.reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.quantity) || 0), 0)
  const tax = taxPct ? Math.round(subtotal * taxPct) / 100 : 0

  return (
    <div className="est-editor">
      <div className="le-bar">
        <ServicePicker onPick={s => onChange([...lines.filter(l => l.description || l.unit_price !== ""), {
          key: crypto.randomUUID(),
          line_type: s.line_type === "other" ? "misc" : s.line_type,
          description: s.name,
          quantity: 1,
          unit_price: s.default_price,
          catalogue_price: s.default_price,
        }])} />
        <PartPicker onPick={p => onChange([...lines.filter(l => l.description || l.unit_price !== ""), {
          key: crypto.randomUUID(), line_type: "part", description: p.name, quantity: 1, unit_price: p.sellPrice,
          product_id: p.id, part_number: p.sku ?? undefined, catalogue_price: p.sellPrice,
        }])} />
        {allowTools && <ToolPicker onPick={t => onChange([...lines.filter(l => l.description || l.unit_price !== ""), {
          key: crypto.randomUUID(), line_type: "misc", description: `Hire: ${t.asset_name} (per ${BASIS_LABEL[t.basis]})`,
          quantity: t.minimum_units > 0 ? t.minimum_units : 1, unit_price: t.rate, catalogue_price: t.rate,
        }])} />}
        <div className="le-adds" role="group" aria-label="Add a line by hand">
          <button type="button" onClick={() => onChange([...lines, newLine("labour")])}><Plus size={14} /> Labour</button>
          <button type="button" onClick={() => onChange([...lines, newLine("sublet")])}><Plus size={14} /> Sublet</button>
          <button type="button" onClick={() => onChange([...lines, newLine("misc")])}><Plus size={14} /> Other</button>
        </div>
      </div>

      <div className="g-table-wrap est-lines-wrap" style={{ padding: 0 }}>
        <table className="est-lines-table">
          <colgroup>
            <col style={{ width: 128 }} />
            <col />
            <col style={{ width: 84 }} />
            <col style={{ width: 144 }} />
            <col style={{ width: 122 }} />
            <col style={{ width: 46 }} />
          </colgroup>
          <thead><tr><th>Type</th><th>Description</th><th className="is-num">Qty</th><th className="is-num">Unit price</th><th className="is-num">Total</th><th aria-label="Remove" /></tr></thead>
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
                  <td>
                    <input className="g-input" aria-label="Description" value={l.description} onChange={e => set(l.key, { description: e.target.value })} placeholder={l.line_type === "labour" ? "e.g. Replace front brake pads" : "Description"} />
                  </td>
                  <td className="is-num"><NumberInput className="g-input" aria-label="Quantity" min="0.01" step="0.01" value={l.quantity} onChange={e => set(l.key, { quantity: Number(e.target.value) })} /></td>
                  <td className="is-num">
                    <NumberInput className="g-input" aria-label="Unit price" min="0" step="0.01" value={l.unit_price} onChange={e => set(l.key, { unit_price: e.target.value === "" ? "" : Number(e.target.value) })} placeholder="Price" />
                    {differs && <div className="g-td-sm" style={{ marginTop: 4 }}>Catalogue {formatCurrency(l.catalogue_price!, currency)}</div>}
                    {l.unit_price === "" && <div className="g-td-sm" style={{ marginTop: 4, color: "var(--st-amber)" }}>Price missing</div>}
                  </td>
                  <td className="is-num est-line-total">{formatCurrency(total, currency)}</td>
                  <td>
                    <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${l.description || "line"}`} onClick={() => onChange(lines.filter(x => x.key !== l.key))}><Trash2 size={15} /></button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {showTotals && (
        <div className="est-totals-bar">
          <div className="est-totals-item"><span>Subtotal</span><strong>{formatCurrency(subtotal, currency)}</strong></div>
          <div className="est-totals-item"><span>VAT {taxPct != null ? `(${taxPct}%)` : "(workspace default)"}</span><strong>{taxPct != null ? formatCurrency(tax, currency) : "On save"}</strong></div>
          <div className="est-totals-item is-grand"><span>Total</span><strong>{formatCurrency(subtotal + tax, currency)}</strong></div>
        </div>
      )}
    </div>
  )
}

export const toLineInput = (l: DraftLine) => ({
  line_type: l.line_type, description: l.description.trim(), quantity: Number(l.quantity),
  ...(l.unit_price === "" ? {} : { unit_price: Number(l.unit_price) }),
  ...(l.product_id ? { product_id: l.product_id } : {}), ...(l.part_number ? { part_number: l.part_number } : {}),
})
