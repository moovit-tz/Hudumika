"use client"

import { useState, useTransition } from "react"
import { Plus, Pencil } from "lucide-react"
import { addListing, updateListing, type ListingInput } from "./actions"
import { NumberInput } from "@/components/ui/number-input"

export type Listing = {
  id: string; name: string; part_number: string | null; brand: string | null; category: string | null; description: string | null
  condition: ListingInput["condition"]; unit_price: number; currency: string; available_qty: number | null; lead_time_days: number | null
  is_active: boolean; updated_at: string
}

const CONDITIONS: [ListingInput["condition"], string][] = [["new", "New"], ["oem", "Genuine (OEM)"], ["aftermarket", "Aftermarket"], ["used", "Used"], ["refurbished", "Refurbished"]]
const money = (n: number, c: string) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: c, maximumFractionDigits: 2 }).format(n) } catch { return `${c} ${n.toLocaleString()}` } }
const intOrNull = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === "" ? null : Number(v))

export function PriceList({ token, currency, listings }: { token: string; currency: string; listings: Listing[] }) {
  const [editing, setEditing] = useState<string | "new" | "">(listings.length === 0 ? "new" : "")
  const [pending, start] = useTransition()
  const [error, setError] = useState("")

  function save(e: React.FormEvent<HTMLFormElement>, id?: string) {
    e.preventDefault(); setError("")
    const f = new FormData(e.currentTarget)
    const input: ListingInput = {
      name: String(f.get("name") ?? ""), part_number: String(f.get("part_number") ?? ""), brand: String(f.get("brand") ?? ""),
      category: String(f.get("category") ?? ""), description: String(f.get("description") ?? ""),
      condition: String(f.get("condition")) as ListingInput["condition"], unit_price: Number(f.get("unit_price")),
      available_qty: intOrNull(f.get("available_qty")), lead_time_days: intOrNull(f.get("lead_time_days")),
    }
    start(async () => {
      const r = id ? await updateListing(token, id, input) : await addListing(token, input)
      if (!r.ok) setError(r.error); else setEditing("")
    })
  }
  function setActive(id: string, is_active: boolean) {
    setError("")
    start(async () => { const r = await updateListing(token, id, { is_active }); if (!r.ok) setError(r.error) })
  }

  const form = (l?: Listing) => (
    <form onSubmit={e => save(e, l?.id)} className="g-card" style={{ display: "grid", gap: 10, padding: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))" }}>
      <label className="g-form-group" style={{ margin: 0, gridColumn: "1 / -1" }}><span className="g-label">Part name</span><input name="name" required minLength={2} maxLength={200} defaultValue={l?.name} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Part number</span><input name="part_number" maxLength={80} defaultValue={l?.part_number ?? ""} className="g-input g-mono" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Brand</span><input name="brand" maxLength={80} defaultValue={l?.brand ?? ""} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Category</span><input name="category" maxLength={80} defaultValue={l?.category ?? ""} placeholder="e.g. Brakes" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Condition</span>
        <select name="condition" defaultValue={l?.condition ?? "new"} className="g-input">{CONDITIONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Unit price ({currency})</span><NumberInput name="unit_price" required min={0} step="0.01" defaultValue={l?.unit_price} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Quantity available</span><NumberInput name="available_qty" min={0} step={1} defaultValue={l?.available_qty ?? ""} placeholder="Leave blank if unsure" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Lead time (days)</span><NumberInput name="lead_time_days" min={0} max={365} step={1} defaultValue={l?.lead_time_days ?? ""} placeholder="0 = same day" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0, gridColumn: "1 / -1" }}><span className="g-label">Notes for the garage</span><textarea name="description" maxLength={2000} rows={2} defaultValue={l?.description ?? ""} className="g-input" /></label>
      <span style={{ display: "flex", gap: 8, gridColumn: "1 / -1" }}>
        <button className="g-btn g-btn-primary" disabled={pending}>{pending ? "Saving…" : l ? "Save changes" : "Add part"}</button>
        {(l || listings.length > 0) && <button type="button" className="g-btn g-btn-ghost" onClick={() => setEditing("")}>Cancel</button>}
      </span>
    </form>
  )

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {error && <div role="alert" className="g-card" style={{ padding: "10px 14px", color: "var(--st-red)", background: "var(--st-red-bg)" }}>{error}</div>}
      {editing === "new" ? form() : <div><button type="button" className="g-btn g-btn-primary" onClick={() => setEditing("new")}><Plus size={15} /> Add a part</button></div>}
      {listings.length > 0 && (
        <div className="g-card g-table-wrap" style={{ padding: 0 }}>
          <table className="g-table">
            <thead><tr><th>Part</th><th>Condition</th><th style={{ textAlign: "right" }}>Price</th><th style={{ textAlign: "right" }}>Available</th><th>Lead time</th><th>Status</th><th /></tr></thead>
            <tbody>{listings.map(l => editing === l.id ? (
              <tr key={l.id}><td colSpan={7} style={{ padding: 12 }}>{form(l)}</td></tr>
            ) : (
              <tr key={l.id} style={l.is_active ? undefined : { opacity: 0.6 }}>
                <td>{l.name}<div className="g-td-sm g-mono">{[l.part_number, l.brand].filter(Boolean).join(" · ") || "No part number"}</div></td>
                <td className="g-td-sm">{CONDITIONS.find(c => c[0] === l.condition)?.[1]}</td>
                <td style={{ textAlign: "right" }}>{money(l.unit_price, l.currency)}</td>
                <td style={{ textAlign: "right" }}>{l.available_qty ?? "—"}</td>
                <td className="g-td-sm">{l.lead_time_days == null ? "—" : l.lead_time_days === 0 ? "Same day" : `${l.lead_time_days} d`}</td>
                <td><span className={`g-badge ${l.is_active ? "g-badge-green" : "g-badge-gray"}`}>{l.is_active ? "Offered" : "Not offered"}</span></td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setEditing(l.id)} aria-label={`Edit ${l.name}`}><Pencil size={13} /> Edit</button>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={pending} onClick={() => setActive(l.id, !l.is_active)}>{l.is_active ? "Stop offering" : "Offer again"}</button>
                </td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
