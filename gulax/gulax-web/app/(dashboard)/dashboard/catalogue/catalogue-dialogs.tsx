"use client"

/** Catalogue popups: add/edit a model, add/edit a part, confirm a delete. Hudumika checks the role and the values. */

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Boxes, CircleAlert, Layers, Trash2, X, type LucideIcon } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"
import type { CatalogModel, CatalogPart } from "@/lib/data/catalog"
import { CLASSES, TIER_BADGE, cap } from "./_shared"

export async function send(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<string | null> {
  const r = await fetch(`/api/catalog/${path}`, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null)
  if (!r) return "Couldn't reach Gulax. Check your connection and try again."
  if (r.ok) return null
  const d = await r.json().catch(() => ({}))
  return (d.details?.[0]?.message ? `${d.error}: ${d.details[0].message}` : d.error) ?? "Something went wrong. Try again."
}

export function Dialog({ title, Icon, submit, danger, wide, onClose, onSubmit, children }: {
  title: string; Icon: LucideIcon; submit: string; danger?: boolean; wide?: boolean; onClose: () => void
  onSubmit: (f: FormData) => Promise<string | null>; children: React.ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])
  return createPortal(
    <div className="g-modal-backdrop ctl-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className={`g-modal ctl-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="ctl-dlg-t"
        onSubmit={async e => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          setBusy(true); setError("")
          const err = await onSubmit(f)
          setBusy(false)
          if (err) setError(err)
        }}>
        <div className="g-modal-header">
          <div className="g-modal-title" id="ctl-dlg-t"><Icon size={17} aria-hidden="true" /> {title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body">{children}{error && <div className="ctl-dlg-err" role="alert">{error}</div>}</div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose} autoFocus={danger}>Cancel</button>
          <button className={`g-btn g-btn-sm ${danger ? "g-btn-danger" : "g-btn-primary"}`} disabled={busy}>{busy ? (danger ? "Working…" : "Saving…") : submit}</button>
        </div>
      </form>
    </div>, document.body)
}

export const F = ({ label, span, wide, children }: { label: string; span?: 2; wide?: boolean; children: React.ReactNode }) => (
  <label className={`ctl-f${span ? ` is-${span}` : ""}${wide ? " csp-full" : ""}`}><span className="g-label">{label}</span>{children}</label>
)
export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null
export const num = (f: FormData, k: string) => { const t = str(f, k); return t === null ? null : Number(t) }
const ClassSelect = ({ value }: { value: string }) => (
  <select name="asset_class" className="g-select" defaultValue={value}>{CLASSES.map(c => <option key={c} value={c}>{cap(c)}</option>)}</select>
)

export function ModelDialog({ row, markets, onClose, onSaved }: { row: CatalogModel | null; markets: string[]; onClose: () => void; onSaved: (t: string) => void }) {
  const yearProps = { className: "g-input", inputMode: "numeric" as const, maxLength: 4, pattern: "[0-9]{4}", title: "A four-digit year" }
  return (
    <Dialog wide title={row ? `Edit ${row.make} ${row.model}` : "Add a model"} Icon={Layers} submit={row ? "Save changes" : "Add model"} onClose={onClose} onSubmit={async f => {
      const body = {
        asset_class: str(f, "asset_class"), make: str(f, "make") ?? "", model: str(f, "model") ?? "", generation: str(f, "generation"), market: str(f, "market") ?? "",
        prod_year_from: num(f, "prod_year_from"), prod_year_to: num(f, "prod_year_to"), engine_code: str(f, "engine_code"), trim: str(f, "trim"),
        transmission: str(f, "transmission"), drivetrain: str(f, "drivetrain"), body_type: str(f, "body_type"),
      }
      const err = await send(row ? `models/${row.id}` : "models", row ? "PATCH" : "POST", body)
      if (!err) onSaved(`${body.make} ${body.model} ${row ? "saved" : "added"}.`)
      return err
    }}>
      <div className="ctl-fields">
        <F label="Class"><ClassSelect value={row?.asset_class ?? "car"} /></F>
        <F label="Make"><input name="make" className="g-input" required maxLength={120} defaultValue={row?.make} placeholder="Toyota" autoFocus={!row} /></F>
        <F label="Model"><input name="model" className="g-input" required maxLength={160} defaultValue={row?.model} placeholder="Hilux" /></F>
        <F label="Generation"><input name="generation" className="g-input" maxLength={120} defaultValue={row?.generation ?? ""} placeholder="AN120" /></F>
        <F label="First year made"><input name="prod_year_from" {...yearProps} defaultValue={row?.prod_year_from ?? ""} /></F>
        <F label="Last year made"><input name="prod_year_to" {...yearProps} defaultValue={row?.prod_year_to ?? ""} placeholder="Blank if still made" /></F>
        <F label="Market"><input name="market" className="g-input" required maxLength={120} list="ctl-markets" defaultValue={row?.market ?? (markets.length === 1 ? markets[0] : "")} placeholder="East Africa" /></F>
        <F label="Engine"><input name="engine_code" className="g-input" maxLength={120} defaultValue={row?.engine_code ?? ""} placeholder="1GD-FTV" /></F>
        <F label="Transmission"><input name="transmission" className="g-input" maxLength={120} defaultValue={row?.transmission ?? ""} placeholder="6AT" /></F>
        <F label="Drivetrain"><input name="drivetrain" className="g-input" maxLength={120} defaultValue={row?.drivetrain ?? ""} placeholder="4WD" /></F>
        <F label="Body"><input name="body_type" className="g-input" maxLength={120} defaultValue={row?.body_type ?? ""} placeholder="Pickup" /></F>
        <F label="Trim"><input name="trim" className="g-input" maxLength={120} defaultValue={row?.trim ?? ""} placeholder="SR5" /></F>
      </div>
      <datalist id="ctl-markets">{markets.map(m => <option key={m} value={m} />)}</datalist>
    </Dialog>
  )
}

export function PartDialog({ row, onClose, onSaved }: { row: CatalogPart | null; onClose: () => void; onSaved: (t: string) => void }) {
  const [tier, setTier] = useState(row?.provenance_tier ?? "unverified")
  // Only a recorded verification can make a part "verified genuine", so it's offered only where it already stands.
  const wasVerified = row?.provenance_tier === "verified_genuine"
  return (
    <Dialog wide title={row ? `Edit ${row.name}` : "Add a part"} Icon={Boxes} submit={row ? "Save changes" : "Add part"} onClose={onClose} onSubmit={async f => {
      const body = {
        oem_pn: str(f, "oem_pn") ?? "", sku: str(f, "sku"), name: str(f, "name") ?? "", brand: str(f, "brand"), asset_class: str(f, "asset_class"), category: str(f, "category"),
        unit: str(f, "unit"), pack_size: num(f, "pack_size"), list_price: num(f, "list_price"), currency: str(f, "currency"),
        aftermarket_refs: String(f.get("refs") ?? "").split(/[,;]/).map(s => s.trim()).filter(Boolean),
        serial_controlled: f.get("serial") === "on", lot_controlled: f.get("lot") === "on",
        provenance_tier: tier, provenance_issuer: str(f, "issuer"),
      }
      const err = await send(row ? `parts/${row.id}` : "parts", row ? "PATCH" : "POST", body)
      if (!err) onSaved(`${body.name} ${row ? "saved" : "added"}.`)
      return err
    }}>
      <div className="ctl-fields">
        <F label="Part name" span={2}><input name="name" className="g-input" required maxLength={240} defaultValue={row?.name} placeholder="Front brake pad set" autoFocus={!row} /></F>
        <F label="Brand"><input name="brand" className="g-input" maxLength={120} defaultValue={row?.brand ?? ""} placeholder="Denso" /></F>
        <F label="Part number"><input name="oem_pn" className="g-input" required maxLength={120} defaultValue={row?.oem_pn} placeholder="04465-60320" /></F>
        <F label="SKU"><input name="sku" className="g-input" maxLength={120} defaultValue={row?.sku} placeholder="Same as part number" /></F>
        <F label="Other numbers"><input name="refs" className="g-input" defaultValue={row?.aftermarket_refs?.join(", ")} placeholder="Comma between each" /></F>
        <F label="Class"><ClassSelect value={row?.asset_class ?? "car"} /></F>
        <F label="Category"><input name="category" className="g-input" maxLength={120} defaultValue={row?.category} placeholder="General" /></F>
        <F label="Sold in"><input name="unit" className="g-input" maxLength={20} defaultValue={row?.unit ?? "EA"} /></F>
        <F label="List price"><NumberInput name="list_price" className="g-input" min="0" step="0.01" defaultValue={row ? Number(row.list_price) : undefined} placeholder="0" /></F>
        <F label="Currency"><input name="currency" className="g-input" required maxLength={3} pattern="[A-Za-z]{3}" title="Three letters, e.g. TZS" defaultValue={row?.currency ?? "TZS"} style={{ textTransform: "uppercase" }} /></F>
        <F label="Pack size"><NumberInput name="pack_size" className="g-input" min="1" step="1" defaultValue={row?.pack_size ?? 1} /></F>
        <F label="Provenance"><select className="g-select" value={tier} onChange={e => setTier(e.target.value)}>
          {Object.entries(TIER_BADGE).filter(([k]) => k !== "verified_genuine" || wasVerified).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select></F>
        <F label="Who says so"><input name="issuer" className="g-input" maxLength={200} defaultValue={row?.provenance_issuer ?? ""} disabled={tier === "verified_genuine"}
          placeholder={tier === "verified_genuine" ? "No one recorded" : "Supplier or manufacturer"} /></F>
        <fieldset className="ctl-f ctl-checks"><legend className="g-label">Track by</legend>
          <label><input type="checkbox" name="serial" defaultChecked={row?.serial_controlled} /> Serial number</label>
          <label><input type="checkbox" name="lot" defaultChecked={row?.lot_controlled} /> Lot</label>
        </fieldset>
      </div>
    </Dialog>
  )
}

/** A yes/no popup for anything that removes or reverses something. `run` returns an error to show, or null. */
export function ConfirmDialog({ title, submit, run, onDone, onClose, children }: {
  title: string; submit: string; run: () => Promise<string | null>; onDone: () => void; onClose: () => void; children: React.ReactNode
}) {
  return (
    <Dialog danger title={title} Icon={CircleAlert} submit={submit} onClose={onClose} onSubmit={async () => { const err = await run(); if (!err) onDone(); return err }}>
      <p className="ctl-dlg-p">{children}</p>
    </Dialog>
  )
}

export function DeleteDialog({ what, id, name, fits, onClose, onDone }: { what: "models" | "parts"; id: string; name: string; fits: number; onClose: () => void; onDone: (t: string) => void }) {
  const links = what === "models" ? `its list of ${fits} part${fits === 1 ? "" : "s"} that fit` : `its record of fitting ${fits} model${fits === 1 ? "" : "s"}`
  return (
    <Dialog danger title={`Delete ${name}?`} Icon={Trash2} submit={what === "models" ? "Delete model" : "Delete part"} onClose={onClose} onSubmit={async () => {
      const err = await send(`${what}/${id}`, "DELETE")
      if (!err) onDone(`${name} deleted.`)
      return err
    }}>
      <p className="ctl-dlg-p">This removes it from the catalogue{fits > 0 ? `, along with ${links}` : ""}. It can&apos;t be undone.</p>
    </Dialog>
  )
}
