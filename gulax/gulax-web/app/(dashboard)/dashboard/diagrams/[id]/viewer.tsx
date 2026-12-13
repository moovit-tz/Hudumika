"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, usePathname } from "next/navigation"
import { ArrowLeft, ArrowUpLeft, Search, CheckCircle2, XCircle, HelpCircle, ImageOff, FileText, Package, BookOpen, Pencil, ChevronRight, Car } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import type { DiagramDetail, DiagramPart } from "@/lib/data/diagrams"
import { DiagramCanvas, artworkSrc, type Region } from "../_canvas"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

const FIT: Record<DiagramPart["fitment"], { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  fits: { label: "Fits this model", cls: "g-badge-green", Icon: CheckCircle2 },
  does_not_fit: { label: "Does not fit this model", cls: "g-badge-red", Icon: XCircle },
  unconfirmed: { label: "Fit not confirmed for this model", cls: "g-badge-yellow", Icon: HelpCircle },
  no_model_selected: { label: "Choose a model to check fit", cls: "g-badge-gray", Icon: HelpCircle },
}

type ModelHit = { id: string; make: string; model: string; generation: string | null; market: string; prod_year_from: number | null; prod_year_to: number | null }

export function DiagramViewer({ detail, canEdit }: { detail: DiagramDetail; canEdit: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const { format } = useCurrency()
  const { diagram: d, hotspots, model, parent } = detail
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [modelQ, setModelQ] = useState("")
  const [models, setModels] = useState<ModelHit[]>([])
  const regions = hotspots as unknown as Region[]
  const sel = hotspots.find(h => h.id === selected) ?? null

  // Search-to-highlight: region label, assembly or any mapped part number / name.
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return new Set<string>()
    return new Set(hotspots.filter(h => [h.label, h.assembly_name, ...h.parts.flatMap(p => [p.oem_pn, p.sku, p.name])].some(v => v?.toLowerCase().includes(q))).map(h => h.id))
  }, [query, hotspots])

  useEffect(() => {
    if (modelQ.trim().length < 2) return
    const t = setTimeout(async () => {
      const r = await fetch(`/api/catalog/models?q=${encodeURIComponent(modelQ.trim())}&asset_class=${d.asset_class}&limit=8`)
      if (r.ok) setModels((await r.json()).models)
    }, 250)
    return () => clearTimeout(t)
  }, [modelQ, d.asset_class])

  const recordUse = (p: DiagramPart, usedFor: "estimate" | "order") =>
    fetch(`/api/diagrams/${d.id}/uses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hotspot_id: sel?.id, part_id: p.part_id, used_for: usedFor, reference_id: `diagram:${d.code}:rev${d.revision}` }) }).catch(() => {})

  return (
    <>
      <div className="jc-page-head"><div className="jc-page-head-inner">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <Link href="/dashboard/diagrams" className="g-btn g-btn-ghost g-btn-sm"><ArrowLeft size={15} /> Diagrams</Link>
            {parent && <Link href={`/dashboard/diagrams/${parent.id}${model ? `?model=${model.id}` : ""}`} className="g-btn g-btn-outline g-btn-sm"><ArrowUpLeft size={15} /> Back to {parent.title}</Link>}
          </div>
          <h1 className="jc-page-title" style={{ fontSize: "clamp(20px, 2vw, 25px)" }}>{d.title}</h1>
          <p className="jc-page-sub">
            {d.is_generic ? <span className="g-badge g-badge-yellow" style={{ marginRight: 8 }}>Generic diagram: not model-specific</span> : <span className="g-badge g-badge-green" style={{ marginRight: 8 }}>Model-specific</span>}
            rev {d.revision}{d.status !== "published" ? ` (${d.status})` : ""} · {d.rights_label}
          </p>
        </div>
        <div className="jc-page-actions">
          {canEdit && <Link href={`/dashboard/diagrams/${d.id}/edit`} className="g-btn g-btn-outline"><Pencil size={15} /> {d.status === "published" ? "New revision" : "Edit draft"}</Link>}
          {canEdit && d.status === "draft" && <DeleteRecordButton endpoint={`/api/diagrams/${d.id}`} label="Discard draft" size="md" confirmText={`Discard draft revision ${d.revision}? Its regions go with it.`} doneHref="/dashboard/diagrams" />}
          {canEdit && d.status === "published" && <DeleteRecordButton endpoint={`/api/diagrams/${d.id}/archive`} method="POST" label="Withdraw" size="md" confirmText="Withdraw this diagram? It stops appearing for new work; quotes and jobs that used it keep it." />}
        </div>
      </div></div>

      <div className="dg-workspace">
        <div style={{ display: "grid", gap: 12, minWidth: 0 }}>
          <DiagramCanvas src={artworkSrc(d)} alt={d.title} regions={regions} selectedId={selected} highlighted={hits} onSelect={setSelected} />
          <p className="g-td-sm" style={{ margin: 0 }}>Drag to move, pinch or scroll to zoom. Every region is also listed beside the drawing.</p>
        </div>

        <aside className="dg-sheet" style={{ display: "grid", gap: 12 }}>
          <section className="g-card" aria-labelledby="dg-model">
            <div className="g-card-header"><h2 id="dg-model"><Car size={15} style={{ verticalAlign: "-2px" }} /> Model</h2>
              {model && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => router.replace(pathname)}>Clear</button>}</div>
            {model ? <p style={{ margin: 0, fontWeight: 700 }}>{model.make} {model.model}{model.generation ? ` ${model.generation}` : ""} <span className="g-td-sm">· {model.market}</span></p> : (
              <div style={{ position: "relative" }}>
                <input className="g-input" value={modelQ} onChange={e => { setModelQ(e.target.value); if (e.target.value.trim().length < 2) setModels([]) }} placeholder="Find the vehicle model to check fit" aria-label="Find a model" />
                {models.length > 0 && (
                  <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "calc(100% + 6px)" }}>
                    {models.map(m => (
                      <button key={m.id} type="button" role="option" aria-selected="false" className="g-dropdown-item" style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
                        onClick={() => { setModels([]); router.replace(`${pathname}?model=${m.id}`) }}>
                        <strong>{m.make} {m.model}</strong> <span className="g-td-sm">{m.generation ?? ""} {m.prod_year_from ? `${m.prod_year_from}–${m.prod_year_to ?? ""}` : ""} · {m.market}</span>
                      </button>))}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="g-card" aria-labelledby="dg-list">
            <div className="g-card-header"><h2 id="dg-list">Regions</h2><span className="g-td-muted">{hotspots.length}</span></div>
            <div style={{ position: "relative", marginBottom: 10 }}>
              <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: 14, color: "var(--g-text-muted)" }} />
              <input className="g-input" value={query} onChange={e => setQuery(e.target.value)} placeholder="Highlight: name or part number" aria-label="Highlight regions" style={{ paddingLeft: 34 }} />
            </div>
            <div className="dg-regions">
              {hotspots.map(h => (
                <button key={h.id} type="button" className={`dg-region-btn${hits.has(h.id) ? " is-hit" : ""}`} aria-pressed={h.id === selected} onClick={() => setSelected(h.id === selected ? null : h.id)}>
                  <span>{h.label}</span><span className="g-td-sm">{h.parts.length ? `${h.parts.length} part${h.parts.length > 1 ? "s" : ""}` : h.child ? "opens" : ""}</span>
                </button>
              ))}
            </div>
          </section>

          {sel && (
            <section className="g-card" aria-labelledby="dg-sel" aria-live="polite">
              <div className="g-card-header"><h2 id="dg-sel">{sel.label}</h2></div>
              <p className="g-td-sm" style={{ marginTop: 0 }}>{sel.assembly_name}{sel.notes ? ` · ${sel.notes}` : ""}</p>
              {sel.child && <Link href={`/dashboard/diagrams/${sel.child.id}${model ? `?model=${model.id}` : ""}`} className="g-btn g-btn-outline" style={{ width: "100%", marginBottom: 10 }}>Open {sel.child.title} <ChevronRight size={15} /></Link>}
              {sel.parts.length === 0 ? (
                <p className="g-td-muted" style={{ margin: 0 }}>{d.is_generic ? "This generic region has no parts mapped. Search the catalogue for the vehicle's model to find its parts." : "No parts mapped to this region yet."}</p>
              ) : (
                <div style={{ display: "grid", gap: 10 }}>
                  {sel.parts.map(p => {
                    const f = FIT[p.fitment]
                    return (
                      <div key={p.part_id + (p.position ?? "")} className="ins-dr" style={{ display: "grid", gap: 8 }}>
                        <div style={{ display: "flex", gap: 10 }}>
                          {p.image_url
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={p.image_url} alt={p.name} width={64} height={64} style={{ borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />
                            : <span className="g-empty-icon" style={{ width: 64, height: 64, flexShrink: 0 }} title="No photo of this part"><ImageOff size={18} /></span>}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800 }}>{p.name}</div>
                            <div className="g-td-sm g-mono">{p.oem_pn}{p.brand ? ` · ${p.brand}` : ""}{Number(p.quantity) !== 1 ? ` · ×${Number(p.quantity)}` : ""}{p.position ? ` · ${p.position}` : ""}</div>
                          </div>
                        </div>
                        <span className={`g-badge ${f.cls}`} style={{ justifySelf: "start" }}><f.Icon size={13} /> {f.label}</span>
                        {p.fitment_evidence && <span className="g-td-sm">Evidence: {p.fitment_evidence}</span>}
                        {d.is_generic && p.fitment !== "fits" && <span className="g-td-sm">A generic diagram does not confirm fit; check the model before quoting.</span>}
                        {p.superseded_by_id && <span className="g-badge g-badge-yellow" style={{ justifySelf: "start" }}>Superseded: order its replacement</span>}
                        <div className="g-td-sm">{p.product_id ? `${p.on_hand} in stock · ${format(Number(p.sale_price ?? p.list_price))}` : `Not stocked · list ${format(Number(p.list_price))}`}</div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {p.product_id && p.fitment !== "does_not_fit" && <Link href={`/dashboard/estimates/new?productId=${encodeURIComponent(p.product_id)}${model ? `&model=${model.id}` : ""}`} onClick={() => recordUse(p, "estimate")} className="g-btn g-btn-primary g-btn-sm"><FileText size={14} /> Quote</Link>}
                          {p.product_id && <Link href={`/dashboard/parts/${encodeURIComponent(p.product_id)}`} className="g-btn g-btn-outline g-btn-sm"><Package size={14} /> Stock</Link>}
                          <Link href={`/dashboard/catalogue/parts/${p.part_id}`} className="g-btn g-btn-ghost g-btn-sm"><BookOpen size={14} /> Catalogue</Link>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </>
  )
}
