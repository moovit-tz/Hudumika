"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Pencil, X } from "lucide-react"
import { equipmentType } from "@/lib/equipment-types"

type Props = { asset: { id: string; industry_key: string | null; make: string | null; model: string | null; year: number | null; station_name: string | null; specs: Record<string, string | number> } }

/** Popup editor for make/model/year, location and the industry's spec fields (PATCH merges specs). */
export function EditSpecs({ asset }: Props) {
  const router = useRouter()
  const t = equipmentType(asset.industry_key)
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ make: "", model: "", year: "", station_name: "" })
  const [specs, setSpecs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  function openIt() {
    setF({ make: asset.make ?? "", model: asset.model ?? "", year: asset.year ? String(asset.year) : "", station_name: asset.station_name ?? "" })
    setSpecs(Object.fromEntries(t.specs.map(s => [s.key, asset.specs[s.key] != null ? String(asset.specs[s.key]) : ""])))
    setErr(""); setOpen(true)
  }
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [open, close])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const yr = f.year.trim() ? Number(f.year) : null
    if (yr !== null && !(Number.isInteger(yr) && yr >= 1900 && yr <= 2100)) return setErr("Enter the year as four digits")
    const out: Record<string, string | number | null> = {}
    for (const s of t.specs) {
      const raw = (specs[s.key] ?? "").trim()
      if (!raw) { if (asset.specs[s.key] != null) out[s.key] = null; continue }
      if (s.kind === "number") {
        const n = Number(raw.replace(/,/g, ""))
        if (!Number.isFinite(n) || n < 0) return setErr(`${s.label} must be a number`)
        out[s.key] = n
      } else out[s.key] = raw
    }
    setBusy(true); setErr("")
    const res = await fetch(`/api/assets/${asset.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ make: f.make.trim() || null, model: f.model.trim() || null, model_year: yr, station_name: f.station_name.trim() || null, specs: out }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) { const d = await res?.json().catch(() => ({})); return setErr(d?.error ?? "Couldn't save") }
    setOpen(false); router.refresh()
  }

  return (
    <>
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={openIt}><Pencil size={13} /> Edit</button>
      {open && (
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
          <form className="g-modal" role="dialog" aria-modal="true" aria-label={`${t.singular} details`} onSubmit={save}
            style={{ display: "flex", flexDirection: "column", maxHeight: "calc(100dvh - 48px)", maxWidth: 620 }}>
            <div className="g-modal-header" style={{ padding: "16px 18px" }}>
              <div className="g-modal-title">{t.singular} details</div>
              <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={close} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body" style={{ padding: 18, overflowY: "auto" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
                {([["make", "Make", t.makePlaceholder], ["model", "Model", t.modelPlaceholder], ["year", "Year", "e.g. 2019"], ["station_name", t.locationLabel, t.locationPlaceholder]] as const).map(([k, label, ph]) => (
                  <div key={k} className="g-form-group" style={{ marginBottom: 0 }}>
                    <label className="g-label" htmlFor={`es-${k}`}>{label}</label>
                    <input id={`es-${k}`} className="g-input" value={f[k]} placeholder={ph} inputMode={k === "year" ? "numeric" : undefined}
                      onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} />
                  </div>
                ))}
                {t.specs.map(s => (
                  <div key={s.key} className="g-form-group" style={{ marginBottom: 0 }}>
                    <label className="g-label" htmlFor={`es-${s.key}`}>{s.label}{s.unit ? ` (${s.unit})` : ""}</label>
                    {s.kind === "select" ? (
                      <select id={`es-${s.key}`} className="g-select" value={specs[s.key] ?? ""} onChange={e => setSpecs(p => ({ ...p, [s.key]: e.target.value }))}>
                        <option value="">Not recorded</option>{s.options!.map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input id={`es-${s.key}`} className="g-input" value={specs[s.key] ?? ""} placeholder={s.placeholder}
                        inputMode={s.kind === "number" ? "decimal" : undefined} onChange={e => setSpecs(p => ({ ...p, [s.key]: e.target.value }))} />
                    )}
                  </div>
                ))}
              </div>
              {err && <p role="alert" style={{ color: "#b91c1c", margin: "12px 0 0" }}>{err}</p>}
            </div>
            <div className="g-modal-footer" style={{ padding: "14px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={close}>Cancel</button>
              <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Saving…" : "Save details"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
