"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Upload, Play, Undo2, Globe, FileSpreadsheet } from "lucide-react"

type Imp = { id: string; kind: string; source_name: string; territory: string; status: string; rows_total: number; rows_inserted: number; rows_updated: number; rows_unchanged: number; rows_rejected: number; created_at: string; applied_at: string | null; rolled_back_at: string | null; license_terms: string }
type Preview = { batch_id: string; kind: string; rows_total: number; will_insert: number; will_update: number; unchanged: number; rejected: number; errors: { row: number; errors: string[] }[]; sample: Record<string, unknown>[]; requests?: number; failed_requests?: number }

const FIELDS: Record<string, string[]> = {
  models: ["asset_class", "make", "model", "generation", "market", "prod_year_from", "prod_year_to", "trim", "engine_code", "transmission", "drivetrain", "body_type", "vin_rule", "source_record_id"],
  parts: ["sku", "oem_pn", "name", "brand", "asset_class", "category", "unit", "pack_size", "list_price", "currency", "supersedes_pn", "aftermarket_refs", "kit_components", "serial_controlled", "lot_controlled", "provenance_tier", "provenance_issuer", "source_record_id", "image_url", "image_rights", "image_attribution", "image_exact"],
  fitment: ["part_ref", "make", "model", "generation", "market", "engine_code", "year_from", "year_to", "serial_from", "serial_to", "fits", "evidence"],
}
const STATUS: Record<string, string> = { preview: "g-badge-blue", completed: "g-badge-green", rolled_back: "g-badge-gray", failed: "g-badge-red" }

function headerOf(csv: string): string[] {
  const line = csv.replace(/^﻿/, "").split(/\r?\n/)[0] ?? ""
  return line.split(",").map(h => h.replace(/^"|"$/g, "").trim()).filter(Boolean)
}
const guess = (h: string, fields: string[]) => {
  const n = h.toLowerCase().replace(/[\s-]+/g, "_")
  return fields.includes(n) ? n : ({ part_number: "oem_pn", part_no: "oem_pn", pn: "oem_pn", description: "name", price: "list_price", year: "prod_year_from", from: "prod_year_from", to: "prod_year_to", engine: "engine_code" } as Record<string, string>)[n] ?? "-"
}

export function ImportWorkspace({ initialImports, canManage }: { initialImports: Imp[]; canManage: boolean }) {
  const router = useRouter()
  const [imports, setImports] = useState(initialImports)
  const [undoing, setUndoing] = useState<string | null>(null)
  const [kind, setKind] = useState<"models" | "parts" | "fitment">("parts")
  const [csv, setCsv] = useState("")
  const [fileName, setFileName] = useState("")
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [source, setSource] = useState({ name: "", license: "", territory: "Tanzania", source_url: "", effective_date: "" })
  const [market, setMarket] = useState("Tanzania")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [vpic, setVpic] = useState({ makes: "Toyota, Nissan, Isuzu", from: String(new Date().getFullYear() - 10), to: String(new Date().getFullYear()) })
  const headers = useMemo(() => headerOf(csv), [csv])

  async function post(path: string, body?: unknown) {
    setError("")
    const res = await fetch(`/api/catalog/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setError(d.error ?? "That didn't work"); return null }
    return d
  }
  async function refresh() {
    const r = await fetch("/api/catalog/imports"); if (r.ok) setImports((await r.json()).imports); router.refresh()
  }

  return (
    <div className="est-grid">
      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)" }}>{error}</div>}

        {preview ? (
          <section className="g-card" aria-labelledby="pv">
            <div className="g-card-header"><h2 id="pv">Preview: {preview.kind}</h2><span className="g-badge g-badge-blue">Not written yet</span></div>
            <div className="bld-kpi-grid" style={{ marginBottom: 12 }}>
              <div className="bld-kpi-card"><div className="bld-kpi-head">New</div><div className="bld-kpi-val">{preview.will_insert}</div></div>
              <div className="bld-kpi-card"><div className="bld-kpi-head">Changed</div><div className="bld-kpi-val">{preview.will_update}</div></div>
              <div className="bld-kpi-card"><div className="bld-kpi-head">Unchanged</div><div className="bld-kpi-val">{preview.unchanged}</div></div>
              <div className="bld-kpi-card"><div className="bld-kpi-head">Rejected</div><div className="bld-kpi-val" style={{ color: preview.rejected ? "var(--st-red)" : undefined }}>{preview.rejected}</div></div>
            </div>
            {preview.requests != null && <p className="g-td-sm">{preview.requests} requests to NHTSA vPIC, {preview.failed_requests} failed.</p>}
            {preview.errors.length > 0 && (
              <details open style={{ marginBottom: 12 }}><summary style={{ cursor: "pointer", fontWeight: 700, minHeight: 32 }}>Rows that won&apos;t be imported ({preview.rejected})</summary>
                <div className="ins-detail-rows" style={{ marginTop: 8, maxHeight: 260, overflowY: "auto" }}>
                  {preview.errors.map(e => <div key={e.row} className="ins-dr"><span className="ins-dr-k">Row {e.row}</span><span className="ins-dr-v" style={{ textAlign: "left" }}>{e.errors.join("; ")}</span></div>)}
                </div></details>
            )}
            {preview.sample.length > 0 && (
              <div className="g-table-wrap" style={{ padding: 0, maxHeight: 320, overflow: "auto" }}><table className="g-table">
                <thead><tr>{Object.keys(preview.sample[0]).filter(k => !["source_record_id"].includes(k)).slice(0, 8).map(k => <th key={k}>{k.replace(/_/g, " ")}</th>)}</tr></thead>
                <tbody>{preview.sample.map((r, i) => <tr key={i}>{Object.entries(r).filter(([k]) => k !== "source_record_id").slice(0, 8).map(([k, v]) => <td key={k}>{Array.isArray(v) ? v.join("; ") : String(v ?? "—")}</td>)}</tr>)}</tbody>
              </table></div>
            )}
            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button type="button" className="g-btn g-btn-primary" disabled={!!busy || !canManage || preview.will_insert + preview.will_update === 0}
                onClick={async () => { setBusy("apply"); const d = await post(`imports/${preview.batch_id}/apply`); setBusy(null); if (d) { setPreview(null); await refresh() } }}>
                <Play size={15} /> Apply {preview.will_insert + preview.will_update} change{preview.will_insert + preview.will_update === 1 ? "" : "s"}</button>
              <button type="button" className="g-btn g-btn-ghost" onClick={() => setPreview(null)}>Back</button>
            </div>
          </section>
        ) : (
          <>
            <section className="g-card" aria-labelledby="csv-h">
              <div className="g-card-header"><h2 id="csv-h"><FileSpreadsheet size={16} style={{ verticalAlign: "-2px" }} /> Supplier or manufacturer file</h2></div>
              <div className="st-grid-2">
                <div className="g-form-group"><label className="g-label" htmlFor="ik">What the file contains</label>
                  <select id="ik" className="g-select" value={kind} onChange={e => { setKind(e.target.value as typeof kind); setMapping({}) }}>
                    <option value="parts">Parts (numbers, prices, cross-refs, images)</option><option value="models">Models (make, model, years, engine)</option><option value="fitment">Fitment (which part fits which model)</option>
                  </select></div>
                <div className="g-form-group"><label className="g-label" htmlFor="if">CSV file</label>
                  <input id="if" className="g-input" type="file" accept=".csv,text/csv" onChange={async e => {
                    const f = e.target.files?.[0]; if (!f) return
                    if (f.size > 20_000_000) return setError("Files over 20 MB: split them into batches")
                    const text = await f.text(); setCsv(text); setFileName(f.name)
                    setMapping(Object.fromEntries(headerOf(text).map(h => [h, guess(h, FIELDS[kind])])))
                  }} /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="sn">Source name</label><input id="sn" className="g-input" value={source.name} onChange={e => setSource(s => ({ ...s, name: e.target.value }))} placeholder="e.g. CFAO Motors price list Dec 2026" /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="st">Territory</label><input id="st" className="g-input" value={source.territory} onChange={e => setSource(s => ({ ...s, territory: e.target.value }))} /></div>
                <div className="g-form-group st-full"><label className="g-label" htmlFor="sl">Licence / usage terms</label><input id="sl" className="g-input" value={source.license} onChange={e => setSource(s => ({ ...s, license: e.target.value }))} placeholder="What the supplier permits you to do with this data" /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="su">Source link (optional)</label><input id="su" className="g-input" value={source.source_url} onChange={e => setSource(s => ({ ...s, source_url: e.target.value }))} placeholder="https://" /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="se">Effective date</label><input id="se" className="g-input" type="date" value={source.effective_date} onChange={e => setSource(s => ({ ...s, effective_date: e.target.value }))} /></div>
                {kind === "models" && <div className="g-form-group"><label className="g-label" htmlFor="sm">Market (when the file has none)</label><input id="sm" className="g-input" value={market} onChange={e => setMarket(e.target.value)} /></div>}
              </div>

              {headers.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div className="st-subsec st-mb12">Columns in {fileName}</div>
                  <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                    <thead><tr><th>Column in file</th><th>Goes to</th></tr></thead>
                    <tbody>{headers.map(h => (
                      <tr key={h}><td>{h}</td><td>
                        <select className="g-select" aria-label={`Map ${h}`} value={mapping[h] ?? "-"} onChange={e => setMapping(m => ({ ...m, [h]: e.target.value }))}>
                          <option value="-">Ignore</option>{FIELDS[kind].map(f => <option key={f} value={f}>{f.replace(/_/g, " ")}</option>)}
                        </select></td></tr>))}</tbody>
                  </table></div>
                </div>
              )}
              <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                <button type="button" className="g-btn g-btn-primary" disabled={!!busy || !csv || !canManage}
                  onClick={async () => {
                    setBusy("preview")
                    const d = await post("imports/preview", {
                      kind, csv, mapping, default_market: kind === "models" ? market : undefined,
                      source: { name: source.name.trim(), license: source.license.trim(), territory: source.territory.trim(), ...(source.source_url ? { source_url: source.source_url } : {}), ...(source.effective_date ? { effective_date: source.effective_date } : {}) },
                    })
                    setBusy(null); if (d) { setPreview(d); refresh() }
                  }}><Upload size={15} /> {busy === "preview" ? "Checking…" : "Preview"}</button>
              </div>
            </section>

            <section className="g-card" aria-labelledby="vp-h">
              <div className="g-card-header"><h2 id="vp-h"><Globe size={16} style={{ verticalAlign: "-2px" }} /> NHTSA vPIC (US-market models)</h2></div>
              <p className="g-td-sm" style={{ marginTop: 0 }}>Public-domain US government data: makes, models and the model years each was sold in the US. It is not East African specification data; import local variants from your supplier files.</p>
              <div className="st-grid-2">
                <div className="g-form-group st-full"><label className="g-label" htmlFor="vm">Makes (comma separated, up to 10)</label><input id="vm" className="g-input" value={vpic.makes} onChange={e => setVpic(v => ({ ...v, makes: e.target.value }))} /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="vf">From year</label><input id="vf" className="g-input" inputMode="numeric" value={vpic.from} onChange={e => setVpic(v => ({ ...v, from: e.target.value }))} /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="vt">To year</label><input id="vt" className="g-input" inputMode="numeric" value={vpic.to} onChange={e => setVpic(v => ({ ...v, to: e.target.value }))} /></div>
              </div>
              <button type="button" className="g-btn g-btn-outline" disabled={!!busy || !canManage} onClick={async () => {
                setBusy("vpic")
                const d = await post("sources/vpic/preview", { makes: vpic.makes.split(",").map(s => s.trim()).filter(Boolean), year_from: Number(vpic.from), year_to: Number(vpic.to) })
                setBusy(null); if (d) { setPreview(d); refresh() }
              }}><Globe size={15} /> {busy === "vpic" ? "Fetching from NHTSA…" : "Preview from vPIC"}</button>
            </section>
          </>
        )}
      </div>

      <aside className="g-card" style={{ padding: 0, alignSelf: "start" }} aria-labelledby="hist-h">
        <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="hist-h">History</h2></div>
        {imports.length === 0 ? <p className="g-td-muted" style={{ padding: "0 20px 18px" }}>No imports yet.</p> : (
          <div style={{ display: "grid", gap: 8, padding: "0 14px 14px" }}>
            {imports.map(i => (
              <div key={i.id} className="ins-dr" style={{ display: "grid", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong>{i.source_name}</strong><span className={`g-badge ${STATUS[i.status] ?? "g-badge-gray"}`}>{i.status.replace("_", " ")}</span></div>
                <span className="g-td-sm">{i.kind} · {new Date(i.created_at).toLocaleString("en-GB")}</span>
                <span className="g-td-sm">{i.rows_inserted} new · {i.rows_updated} changed · {i.rows_unchanged} same · {i.rows_rejected} rejected</span>
                {i.status === "completed" && i.kind !== "images" && canManage && (
                  undoing === i.id
                    ? <div role="group" aria-label="Confirm undo" style={{ display: "grid", gap: 6 }}>
                        <span className="g-td-sm">Records this import added are removed and records it changed go back.</span>
                        <span style={{ display: "flex", gap: 6 }}>
                          <button type="button" className="g-btn g-btn-danger g-btn-sm" disabled={!!busy} onClick={async () => { setBusy(i.id); const d = await post(`imports/${i.id}/rollback`); setBusy(null); setUndoing(null); if (d) refresh() }}>{busy === i.id ? "Undoing…" : "Undo import"}</button>
                          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setUndoing(null)}>Keep it</button>
                        </span>
                      </div>
                    : <button type="button" className="g-btn g-btn-ghost g-btn-sm" style={{ justifySelf: "start" }} disabled={!!busy} onClick={() => setUndoing(i.id)}>
                        <Undo2 size={14} /> Undo</button>
                )}
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  )
}
