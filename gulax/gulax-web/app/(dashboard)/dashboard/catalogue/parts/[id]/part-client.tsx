"use client"

/** One catalogue part as a single card: head · figures · Fitment / Stock / Provenance / Photos tabs. */

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Check, ChevronLeft, ChevronRight, FileText, ImageOff, MapPin, Package, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { TIER_BADGE } from "../../_shared"
import "./part.css"

type Part = {
  id: string; oem_pn: string; name: string; brand: string | null; category: string; list_price: string | number; currency: string
  provenance_tier: string; provenance_issuer?: string | null; source_name: string | null; source_url?: string | null
  aftermarket_refs?: string[]; serial_controlled?: boolean; lot_controlled?: boolean; revision?: number; effective_date?: string | null
}
type Fit = {
  fits: boolean; engine_code: string | null; year_from: number | null; year_to: number | null; serial_from: string | null; serial_to: string | null
  evidence_note: string | null; evidence_source: string | null; model_id: string; make: string; model: string; generation: string | null; market: string
}
type Data = {
  part: Part
  images: { id: string; url: string; depicts_exact_item: boolean; source: string; rights: string; attribution: string | null }[]
  superseded_by: { id: string; oem_pn: string; name: string } | null
  supersedes: { id: string; oem_pn: string; name: string }[]
  fitment: Fit[]
  product: { id: string; code: string; name: string; sale_price: string; unit: string; status: string } | null
  stock: { location_id: string; location: string; on_hand: number }[]
}
type Tab = "fitment" | "stock" | "provenance" | "photos"

const ROW_H = 60
const HEAD_H = 40
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

function useFitRows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), measured: h > 0 }
}

export default function PartClient({ d }: { d: Data }) {
  const router = useRouter()
  const p = d.part
  const tier = TIER_BADGE[p.provenance_tier] ?? { label: cap(p.provenance_tier), cls: "g-badge-gray", help: "" }
  const onHand = d.stock.reduce((s, x) => s + x.on_hand, 0)
  const [tab, setTab] = useState<Tab>("fitment")
  const [page, setPage] = useState(0)
  const fit = useFitRows()

  const per = fit.rows
  const pages = Math.max(1, Math.ceil(d.fitment.length / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per

  const TABS: { v: Tab; l: string; n?: number }[] = [
    { v: "fitment", l: "Fitment", n: d.fitment.length },
    { v: "stock", l: "Stock", n: d.product ? onHand : undefined },
    { v: "provenance", l: "Provenance" },
    { v: "photos", l: "Photos", n: d.images.length },
  ]

  return (
    <>
      <Header title={p.name} />
      <main className="g-main cpd-main">
        <section className="g-card cpd" aria-label={p.name}>
          <div className="cpd-head">
            <Link href="/dashboard/catalogue?tab=parts" className="cpd-back" aria-label="Back to the parts catalogue"><ArrowLeft size={17} /></Link>
            <span className="cpd-avatar" aria-hidden="true">{(p.brand || p.name || "PT").slice(0, 2).toUpperCase()}</span>
            <div className="cpd-title">
              <div className="cpd-title-row">
                <h2>{p.name}</h2>
                <span className={`g-badge ${tier.cls}`} title={tier.help}>{tier.label}</span>
                {p.brand && <span className="g-badge g-badge-gray">{p.brand}</span>}
              </div>
              <div className="cpd-meta">
                <span><Package size={13} aria-hidden="true" /> OEM # <span className="g-mono">{p.oem_pn}</span></span>
                <span>{p.category}</span>
                {d.product && <span>Selling {formatCurrency(Number(d.product.sale_price), p.currency)}</span>}
              </div>
            </div>
            {d.product && (
              <div className="cpd-actions">
                <Link href="/dashboard/estimates/new" className="g-btn g-btn-outline g-btn-sm"><FileText size={14} /> Quote it</Link>
                <Link href={`/dashboard/parts/${encodeURIComponent(d.product.id)}`} className="g-btn g-btn-primary g-btn-sm"><Package size={14} /> Stock &amp; sell</Link>
              </div>
            )}
          </div>

          {d.superseded_by && (
            <div className="cpd-warn" role="status">
              Replaced by <Link href={`/dashboard/catalogue/parts/${d.superseded_by.id}`}>{d.superseded_by.oem_pn} · {d.superseded_by.name}</Link>. Order the newer part.
            </div>
          )}

          <div className="cpd-stats">
            <div className="cpd-stat"><small>List price</small><strong>{formatCurrency(Number(p.list_price), p.currency)}</strong></div>
            <div className="cpd-stat"><small>On hand</small><strong>{d.product ? `${onHand} ${d.product.unit}` : "Not stocked"}</strong></div>
            <div className="cpd-stat"><small>Fits</small><strong>{d.fitment.filter(f => f.fits).length} model{d.fitment.filter(f => f.fits).length === 1 ? "" : "s"}</strong></div>
            <div className="cpd-stat"><small>Provenance</small><strong>Revision {p.revision ?? 1}</strong></div>
          </div>

          <div className="cpd-tabs" role="tablist" aria-label="Part information">
            {TABS.map(t => (
              <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => { setTab(t.v); setPage(0) }}>
                {t.l}{t.n !== undefined && <span className="cpd-count">{t.n}</span>}
              </button>
            ))}
          </div>

          {tab === "fitment" && (
            <div ref={fit.ref} className="cpd-body" role="tabpanel">
              {d.fitment.length === 0 ? (
                <div className="cpd-empty"><strong>No fitment recorded</strong><span>Confirm it fits the vehicle before selling or fitting.</span></div>
              ) : fit.measured && (
                <table className="cpd-table">
                  <thead><tr><th>Model</th><th className="cpd-col-market">Market</th><th>Applies to</th><th className="cpd-col-evidence">Evidence</th></tr></thead>
                  <tbody>
                    {d.fitment.slice(from, from + per).map((f, i) => (
                      <tr key={`${f.model_id}-${from + i}`} className="cpd-row" tabIndex={0} aria-label={`Open ${f.make} ${f.model}`}
                        onClick={() => router.push(`/dashboard/catalogue/models/${f.model_id}`)} onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/catalogue/models/${f.model_id}`) }}>
                        <td>
                          <span className="cpd-model">
                            <span className={`cpd-fit${f.fits ? "" : " is-no"}`} title={f.fits ? "Fits" : "Does not fit"}>{f.fits ? <Check size={14} /> : <X size={14} />}</span>
                            <span className="cpd-two"><strong>{f.make} {f.model}</strong><small>{[f.generation, f.fits ? "Fits" : "Does not fit"].filter(Boolean).join(" · ")}</small></span>
                          </span>
                        </td>
                        <td className="cpd-col-market">{f.market}</td>
                        <td><span className="cpd-clip">{[f.year_from && `${f.year_from}–${f.year_to ?? "now"}`, f.engine_code, f.serial_from && `S/N ${f.serial_from}–${f.serial_to ?? ""}`].filter(Boolean).join(" · ") || "All"}</span></td>
                        <td className="cpd-col-evidence"><span className="cpd-clip" title={`${f.evidence_note ?? ""}${f.evidence_source ? ` (${f.evidence_source})` : ""}`}>{f.evidence_note ?? "—"}{f.evidence_source ? ` (${f.evidence_source})` : ""}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === "stock" && (
            <div className="cpd-body is-pad" role="tabpanel">
              {!d.product ? (
                <div className="cpd-empty"><Package size={28} aria-hidden="true" /><strong>Not stocked here</strong><span>Link it to a product in Parts to sell, quote or issue it.</span></div>
              ) : (
                <>
                  <p className="cpd-lede">Stocked as <strong>{d.product.name}</strong> ({d.product.code}) · selling price {formatCurrency(Number(d.product.sale_price), p.currency)}</p>
                  {d.stock.length === 0 ? <p className="cpd-lede">None on hand at any location.</p> : (
                    <div className="cpd-rows">
                      {d.stock.map(s => <div key={s.location_id} className="cpd-kv"><span><MapPin size={13} aria-hidden="true" /> {s.location}</span><span>{s.on_hand} {d.product!.unit}</span></div>)}
                      <div className="cpd-kv"><span>Total</span><span>{onHand} {d.product.unit}</span></div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "provenance" && (
            <div className="cpd-body is-pad" role="tabpanel">
              <p className="cpd-lede"><span className={`g-badge ${tier.cls}`}>{tier.label}</span> {tier.help}</p>
              <div className="cpd-rows">
                <div className="cpd-kv"><span>Declared by</span><span>{p.provenance_issuer ?? "—"}</span></div>
                <div className="cpd-kv"><span>Source</span><span>{p.source_url ? <a href={p.source_url} target="_blank" rel="noreferrer">{p.source_name}</a> : p.source_name ?? "—"}</span></div>
                <div className="cpd-kv"><span>Effective</span><span>{p.effective_date ? new Date(p.effective_date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</span></div>
                <div className="cpd-kv"><span>Revision</span><span>{p.revision ?? 1}</span></div>
                <div className="cpd-kv"><span>Tracked by</span><span>{[p.serial_controlled && "Serial number", p.lot_controlled && "Lot"].filter(Boolean).join(" + ") || "Not tracked"}</span></div>
                {(p.aftermarket_refs?.length ?? 0) > 0 && <div className="cpd-kv"><span>Cross-references</span><span className="g-mono">{p.aftermarket_refs!.join(", ")}</span></div>}
                {d.supersedes.length > 0 && (
                  <div className="cpd-kv"><span>Replaces</span><span>{d.supersedes.map((s, i) => <span key={s.id}>{i > 0 ? ", " : ""}<Link href={`/dashboard/catalogue/parts/${s.id}`}>{s.oem_pn}</Link></span>)}</span></div>
                )}
              </div>
            </div>
          )}

          {tab === "photos" && (
            <div className="cpd-body is-pad" role="tabpanel">
              {d.images.length === 0 ? (
                <div className="cpd-empty"><ImageOff size={28} aria-hidden="true" /><strong>No photo of this part</strong><span>There's no licensed photo for this part number. Check the box label against the part number before fitting.</span></div>
              ) : (
                <div className="cpd-gallery">
                  {d.images.map(i => (
                    <figure key={i.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={i.url} alt={`${p.name}${i.depicts_exact_item ? "" : " (representative)"}`} loading="lazy" />
                      <figcaption>{i.depicts_exact_item ? "This exact part" : "Representative image"} · {i.rights}{i.attribution ? ` · ${i.attribution}` : ""} · {i.source}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </div>
          )}

          <footer className="cpd-foot">
            <span>
              {tab === "fitment" ? (d.fitment.length === 0 ? "0 models" : `${from + 1}–${Math.min(d.fitment.length, from + per)} of ${d.fitment.length} models`)
                : tab === "stock" ? (d.product ? `${d.stock.length} location${d.stock.length === 1 ? "" : "s"}` : "Not stocked")
                : tab === "photos" ? `${d.images.length} photo${d.images.length === 1 ? "" : "s"}` : `Source: ${p.source_name ?? "—"}`}
            </span>
            {tab === "fitment" && pages > 1 && (
              <div className="cpd-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>
    </>
  )
}
