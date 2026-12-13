"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { PenSquare, Save, Send, Trash2, Plus, Search, GitBranch, Upload } from "lucide-react"
import type { DiagramDetail } from "@/lib/data/diagrams"
import { DiagramCanvas, artworkSrc, type Region, type Shape } from "../../_canvas"
import { NumberInput } from "@/components/ui/number-input"

type EPart = { part_id: string; name: string; oem_pn: string; role: "assembly" | "component" | "consumable" | "fastener"; quantity: number; position: string }
type ERegion = Region & { assembly_name: string; child_diagram_code: string; notes: string; parts: EPart[] }
type PartHit = { id: string; name: string; oem_pn: string; brand: string | null }
type ModelHit = { id: string; make: string; model: string; generation: string | null; market: string }

export function StartRevision({ id }: { id: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <div className="g-card" style={{ maxWidth: 640 }}>
      <p style={{ marginTop: 0 }}>Published revisions are never edited: completed quotes and jobs may cite them. Start a new revision as a draft copy, change it, then publish it.</p>
      {error && <p role="alert" style={{ color: "var(--st-red)" }}>{error}</p>}
      <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
        setBusy(true)
        const r = await fetch(`/api/diagrams/${id}/revise`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
        const d = await r.json().catch(() => ({}))
        setBusy(false)
        if (!r.ok) return setError(d.error ?? "Couldn't start a revision")
        router.push(`/dashboard/diagrams/${d.diagram.id}/edit`)
      }}><GitBranch size={15} /> Start revision</button>
    </div>
  )
}

export function DiagramEditor({ detail }: { detail: DiagramDetail }) {
  const router = useRouter()
  const d = detail.diagram
  const [regions, setRegions] = useState<ERegion[]>(() => detail.hotspots.map(h => ({
    ...(h as unknown as Region), assembly_name: h.assembly_name, child_diagram_code: h.child_diagram_code ?? "", notes: h.notes ?? "",
    parts: h.parts.map(p => ({ part_id: p.part_id, name: p.name, oem_pn: p.oem_pn, role: p.role as EPart["role"], quantity: Number(p.quantity), position: p.position ?? "" })),
  })))
  const [meta, setMeta] = useState({ title: d.title, view_type: d.view_type, is_generic: d.is_generic, rights_label: d.rights_label, rights_source: d.rights_source ?? "", notes: d.notes ?? "" })
  const [applies, setApplies] = useState<{ model_id: string; label: string }[]>(() => (d.applies_to ?? []).map(a => ({ model_id: a.model_id, label: a.model_id.slice(0, 8) })))
  const [artwork, setArtwork] = useState<{ artwork_kind: string; artwork_svg: string; artwork_url: string | null }>({ artwork_kind: d.artwork_kind, artwork_svg: d.artwork_svg, artwork_url: d.artwork_url })
  const [artChanged, setArtChanged] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [partQ, setPartQ] = useState(""); const [partHits, setPartHits] = useState<PartHit[]>([])
  const [modelQ, setModelQ] = useState(""); const [modelHits, setModelHits] = useState<ModelHit[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const sel = regions.find(r => r.id === selected) ?? null

  useEffect(() => {
    if (partQ.trim().length < 2) return
    const t = setTimeout(async () => { const r = await fetch(`/api/catalog/parts?q=${encodeURIComponent(partQ.trim())}&limit=8`); if (r.ok) setPartHits((await r.json()).parts) }, 250)
    return () => clearTimeout(t)
  }, [partQ])
  useEffect(() => {
    if (modelQ.trim().length < 2) return
    const t = setTimeout(async () => { const r = await fetch(`/api/catalog/models?q=${encodeURIComponent(modelQ.trim())}&limit=8`); if (r.ok) setModelHits((await r.json()).models) }, 250)
    return () => clearTimeout(t)
  }, [modelQ])

  const patchSel = (p: Partial<ERegion>) => setRegions(rs => rs.map(r => (r.id === selected ? { ...r, ...p } as ERegion : r)))

  function addRegion(c: { x: number; y: number; w: number; h: number }) {
    const n = regions.length + 1
    let key = `R${n}`; while (regions.some(r => r.region_key === key)) key = `${key}X`
    const r: ERegion = { id: `new-${crypto.randomUUID()}`, region_key: key, label: `Region ${n}`, assembly_name: "", child_diagram_code: "", notes: "", parts: [], shape_type: "rect", coords_rel: c } as ERegion
    setRegions(rs => [...rs, r]); setSelected(r.id); setDrawing(false)
  }

  async function save(): Promise<boolean> {
    setBusy("save"); setMsg(null)
    const body: Record<string, unknown> = { ...meta, rights_source: meta.rights_source || null, notes: meta.notes || null, applies_to: meta.is_generic ? [] : applies.map(a => ({ model_id: a.model_id })) }
    if (artChanged) { if (artwork.artwork_kind === "svg") body.artwork_svg = artwork.artwork_svg; else body.artwork_url = artwork.artwork_url }
    const m = await fetch(`/api/diagrams/${d.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const md = await m.json().catch(() => ({}))
    if (!m.ok) { setBusy(null); setMsg({ ok: false, text: md.error ?? "Couldn't save the details" }); return false }
    const missing = regions.find(r => !r.label.trim() || !r.assembly_name.trim())
    if (missing) { setBusy(null); setMsg({ ok: false, text: `Give region ${missing.region_key} a label and an assembly name` }); setSelected(missing.id); return false }
    const hs = regions.map((r, i) => ({
      region_key: r.region_key, label: r.label.trim(), assembly_name: r.assembly_name.trim(), child_diagram_code: r.child_diagram_code.trim() || null, notes: r.notes.trim() || null, z_order: i,
      shape_type: r.shape_type, coords_rel: (r as Shape).coords_rel,
      parts: r.parts.map(p => ({ part_id: p.part_id, role: p.role, quantity: p.quantity, position: p.position.trim() || null })),
    }))
    const h = await fetch(`/api/diagrams/${d.id}/hotspots`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hotspots: hs }) })
    const hd = await h.json().catch(() => ({}))
    setBusy(null)
    if (!h.ok) { setMsg({ ok: false, text: hd.error ?? (hd.details?.[0]?.message ? `Regions: ${hd.details[0].message}` : "Couldn't save the regions") }); return false }
    setArtChanged(false); setMsg({ ok: true, text: `Saved ${hd.regions} regions` }); return true
  }

  return (
    <div className="dg-workspace">
      <div style={{ display: "grid", gap: 12, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className={`g-btn ${drawing ? "g-btn-primary" : "g-btn-outline"}`} aria-pressed={drawing} onClick={() => setDrawing(v => !v)}><PenSquare size={15} /> {drawing ? "Drag on the drawing to add a region" : "Draw a region"}</button>
          <button type="button" className="g-btn g-btn-outline" disabled={!!busy} onClick={save}><Save size={15} /> {busy === "save" ? "Saving…" : "Save draft"}</button>
          <button type="button" className="g-btn g-btn-primary" disabled={!!busy} onClick={async () => {
            if (!(await save())) return
            setBusy("publish")
            const r = await fetch(`/api/diagrams/${d.id}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
            const x = await r.json().catch(() => ({}))
            setBusy(null)
            if (!r.ok) return setMsg({ ok: false, text: x.error ?? "Couldn't publish" })
            router.push(`/dashboard/diagrams/${d.id}`); router.refresh()
          }}><Send size={15} /> Publish revision {d.revision}</button>
          {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)", fontWeight: 600, fontSize: 13 }}>{msg.text}</span>}
        </div>
        <DiagramCanvas src={artworkSrc(artwork)} alt={meta.title} regions={regions} selectedId={selected} onSelect={setSelected} drawMode={drawing} onDraw={addRegion} />
        <section className="g-card" aria-labelledby="ed-meta">
          <div className="g-card-header"><h2 id="ed-meta">Diagram details</h2></div>
          <div className="st-grid-2">
            <div className="g-form-group st-full"><label className="g-label" htmlFor="ed-title">Title</label><input id="ed-title" className="g-input" value={meta.title} onChange={e => setMeta(m => ({ ...m, title: e.target.value }))} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ed-view">View</label><input id="ed-view" className="g-input" value={meta.view_type} onChange={e => setMeta(m => ({ ...m, view_type: e.target.value }))} placeholder="exterior, engine_bay, hull…" /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ed-gen">Applies to</label>
              <select id="ed-gen" className="g-select" value={meta.is_generic ? "generic" : "specific"} onChange={e => setMeta(m => ({ ...m, is_generic: e.target.value === "generic" }))}>
                <option value="generic">Generic: any model (never confirms fit)</option><option value="specific">Specific models (choose below)</option></select></div>
            {!meta.is_generic && (
              <div className="g-form-group st-full">
                <label className="g-label" htmlFor="ed-mq">Models this diagram is drawn for</label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {applies.map(a => <button key={a.model_id} type="button" className="g-badge g-badge-blue" style={{ cursor: "pointer", border: 0 }} onClick={() => setApplies(xs => xs.filter(x => x.model_id !== a.model_id))} aria-label={`Remove ${a.label}`}>{a.label} ✕</button>)}
                </div>
                <div style={{ position: "relative" }}>
                  <input id="ed-mq" className="g-input" value={modelQ} onChange={e => { setModelQ(e.target.value); if (e.target.value.trim().length < 2) setModelHits([]) }} placeholder="Search the catalogue models" />
                  {modelHits.length > 0 && <div className="g-dropdown" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "calc(100% + 6px)" }}>
                    {modelHits.map(m => <button key={m.id} type="button" className="g-dropdown-item" style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
                      onClick={() => { setApplies(xs => xs.some(x => x.model_id === m.id) ? xs : [...xs, { model_id: m.id, label: `${m.make} ${m.model}${m.generation ? ` ${m.generation}` : ""} (${m.market})` }]); setModelHits([]); setModelQ("") }}>
                      {m.make} {m.model} {m.generation ?? ""} <span className="g-td-sm">{m.market}</span></button>)}
                  </div>}
                </div>
              </div>
            )}
            <div className="g-form-group st-full"><label className="g-label" htmlFor="ed-rights">Rights / licence of the artwork</label><input id="ed-rights" className="g-input" value={meta.rights_label} onChange={e => setMeta(m => ({ ...m, rights_label: e.target.value }))} placeholder="e.g. Licensed from …, or Own drawing" /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ed-src">Artwork source</label><input id="ed-src" className="g-input" value={meta.rights_source} onChange={e => setMeta(m => ({ ...m, rights_source: e.target.value }))} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ed-art">Replace artwork (SVG, PNG, JPEG)</label>
              <input id="ed-art" className="g-input" type="file" accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp" onChange={async e => {
                const f = e.target.files?.[0]; if (!f) return
                if (f.type === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg")) {
                  setArtwork({ artwork_kind: "svg", artwork_svg: await f.text(), artwork_url: null }); setArtChanged(true)
                } else {
                  const fd = new FormData(); fd.append("file", f); fd.append("field", "diagram")
                  const r = await fetch("/api/settings/logo", { method: "POST", body: fd }); const x = await r.json().catch(() => ({}))
                  if (!r.ok) return setMsg({ ok: false, text: x.error ?? "Upload failed" })
                  setArtwork({ artwork_kind: "image", artwork_svg: "", artwork_url: x.url }); setArtChanged(true)
                }
              }} /></div>
          </div>
          <p className="g-td-sm" style={{ margin: 0 }}><Upload size={12} style={{ verticalAlign: "-1px" }} /> Regions are stored as positions on the drawing, so replacing the artwork with a different layout means checking the regions again.</p>
        </section>
      </div>

      <aside className="dg-sheet" style={{ display: "grid", gap: 12 }}>
        <section className="g-card" aria-labelledby="ed-regions">
          <div className="g-card-header"><h2 id="ed-regions">Regions</h2><span className="g-td-muted">{regions.length}</span></div>
          <div className="dg-regions">
            {regions.map(r => <button key={r.id} type="button" className="dg-region-btn" aria-pressed={r.id === selected} onClick={() => setSelected(r.id)}><span>{r.label}</span><span className="g-td-sm">{r.region_key}</span></button>)}
            {regions.length === 0 && <p className="g-td-muted" style={{ margin: 0 }}>Choose “Draw a region”, then drag a box over the drawing.</p>}
          </div>
        </section>
        {sel && (
          <section className="g-card" aria-labelledby="ed-sel">
            <div className="g-card-header"><h2 id="ed-sel">{sel.region_key}</h2>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => { setRegions(rs => rs.filter(r => r.id !== sel.id)); setSelected(null) }}><Trash2 size={14} /> Delete</button></div>
            <div className="g-form-group"><label className="g-label" htmlFor="rk">Key</label><input id="rk" className="g-input" value={sel.region_key} onChange={e => patchSel({ region_key: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="rl">Label</label><input id="rl" className="g-input" value={sel.label} onChange={e => patchSel({ label: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ra">Assembly</label><input id="ra" className="g-input" value={sel.assembly_name} onChange={e => patchSel({ assembly_name: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="rc">Opens diagram (code)</label><input id="rc" className="g-input" value={sel.child_diagram_code} onChange={e => patchSel({ child_diagram_code: e.target.value })} placeholder="e.g. GEN-CAR-ENGINE" /></div>
            <div className="st-subsec st-mb12">Parts in this region</div>
            <div style={{ display: "grid", gap: 8, marginBottom: 10 }}>
              {sel.parts.map((p, i) => (
                <div key={p.part_id + i} className="ins-dr" style={{ display: "grid", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong>{p.name}</strong>
                    <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${p.name}`} onClick={() => patchSel({ parts: sel.parts.filter((_, j) => j !== i) })}><Trash2 size={14} /></button></div>
                  <span className="g-td-sm g-mono">{p.oem_pn}</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <select className="g-select" aria-label="Role" value={p.role} onChange={e => patchSel({ parts: sel.parts.map((x, j) => j === i ? { ...x, role: e.target.value as EPart["role"] } : x) })}>
                      {["component", "assembly", "consumable", "fastener"].map(r => <option key={r} value={r}>{r}</option>)}</select>
                    <NumberInput className="g-input" aria-label="Quantity" min="0.001" step="any" value={p.quantity} style={{ width: 90 }} onChange={e => patchSel({ parts: sel.parts.map((x, j) => j === i ? { ...x, quantity: Number(e.target.value) } : x) })} />
                    <input className="g-input" aria-label="Position" value={p.position} placeholder="Position" onChange={e => patchSel({ parts: sel.parts.map((x, j) => j === i ? { ...x, position: e.target.value } : x) })} />
                  </div>
                </div>
              ))}
            </div>
            <div style={{ position: "relative" }}>
              <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: 14, color: "var(--g-text-muted)" }} />
              <input className="g-input" value={partQ} onChange={e => { setPartQ(e.target.value); if (e.target.value.trim().length < 2) setPartHits([]) }} placeholder="Add a catalogue part" aria-label="Add a catalogue part" style={{ paddingLeft: 34 }} />
              {partHits.length > 0 && <div className="g-dropdown" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "calc(100% + 6px)" }}>
                {partHits.map(h => <button key={h.id} type="button" className="g-dropdown-item" style={{ display: "flex", gap: 8, width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
                  onClick={() => { patchSel({ parts: [...sel.parts, { part_id: h.id, name: h.name, oem_pn: h.oem_pn, role: "component", quantity: 1, position: "" }] }); setPartHits([]); setPartQ("") }}>
                  <Plus size={14} /> <span>{h.name} <span className="g-td-sm g-mono">{h.oem_pn}</span></span></button>)}
              </div>}
            </div>
            <p className="g-td-sm" style={{ marginBottom: 0 }}>Mapping a part to a region does not confirm it fits a model. Fit comes from the catalogue&apos;s fitment records.</p>
          </section>
        )}
      </aside>
    </div>
  )
}
