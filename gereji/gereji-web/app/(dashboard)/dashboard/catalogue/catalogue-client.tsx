"use client"

/**
 * Catalogue (/dashboard/catalogue) as one card filling the screen:
 * figures · tabs + search/filters · list paged to fit · pager.
 * Search runs on the server (the URL keeps q / cls / year / scan); paging is local.
 */

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookOpen, Boxes, ChevronLeft, ChevronRight, Database, Globe, ImageOff, Layers, ScanLine, Search, Upload, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { TIER_BADGE } from "./_shared"
import "./catalogue.css"

type Model = {
  id: string; asset_class: string; make: string; model: string; generation: string | null; market: string
  prod_year_from: number | null; prod_year_to: number | null; engine_code: string | null; fitting_parts?: number; thumbnail?: string | null
}
type Part = {
  id: string; oem_pn: string; name: string; brand: string | null; list_price: string | number; currency: string
  provenance_tier: string; superseded_by_id: string | null; product_id: string | null; fits_models?: number
}
type Stats = { models: number; classes: number; parts: number; stocked: number; markets: number; topMarkets: string; sources: number }
type Query = { q: string; scan: string; cls: string; year: string }

const CLASSES = ["car", "motorcycle", "commercial", "trailer", "tractor", "implement", "plant", "boat", "yacht", "aircraft", "generator", "engine", "component"]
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

export default function CatalogueClient({ tab, query, models, parts, stats }: { tab: "models" | "parts"; query: Query; models: Model[]; parts: Part[]; stats: Stats }) {
  const router = useRouter()
  const fit = useFitRows()
  const [page, setPage] = useState(0)
  const [text, setText] = useState(tab === "parts" && query.scan ? query.scan : query.q)
  const [exact, setExact] = useState(Boolean(query.scan))
  const [cls, setCls] = useState(query.cls)
  const [year, setYear] = useState(query.year)

  // A new server result (new search or tab) starts on page 1.
  useEffect(() => { setPage(0) }, [models, parts])

  const go = (next: Partial<Query> & { tab?: "models" | "parts" }) => {
    const t = next.tab ?? tab
    const p = new URLSearchParams({ tab: t })
    const v = { q: "", scan: "", cls: "", year: "", ...next }
    if (t === "models") { if (v.q) p.set("q", v.q); if (v.cls) p.set("cls", v.cls); if (v.year) p.set("year", v.year) }
    else if (v.scan) p.set("scan", v.scan)
    else if (v.q) p.set("q", v.q)
    router.push(`/dashboard/catalogue?${p.toString()}`)
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (tab === "models") go({ q: t, cls, year: year.replace(/\D/g, "") })
    else go(exact ? { scan: t } : { q: t })
  }
  const switchTab = (t: "models" | "parts") => { if (t === tab) return; setText(""); setExact(false); setCls(""); setYear(""); go({ tab: t }) }
  const clear = () => { setText(""); setCls(""); setYear(""); setExact(false); go({}) }
  const filtered = Boolean(query.q || query.scan || query.cls || query.year)

  const total = tab === "models" ? models.length : parts.length
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(total / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per

  return (
    <>
      <Header title="Catalogue" actions={<Link href="/dashboard/catalogue/imports" className="g-btn g-btn-primary g-btn-sm"><Upload size={14} /> Import</Link>} />
      <main className="g-main ctl-main">
        <section className="g-card ctl" aria-label="Catalogue">
          <div className="ctl-stats">
            <button type="button" className="ctl-stat" onClick={() => switchTab("models")}>
              <span className="ctl-stat-ic"><Layers size={16} /></span><span><strong>{stats.models.toLocaleString("en-GB")}</strong><small>Models · {stats.classes} asset classes</small></span>
            </button>
            <button type="button" className="ctl-stat" onClick={() => switchTab("parts")}>
              <span className="ctl-stat-ic"><Boxes size={16} /></span><span><strong>{stats.parts.toLocaleString("en-GB")}</strong><small>Parts · {stats.stocked.toLocaleString("en-GB")} stocked here</small></span>
            </button>
            <Link href="/dashboard/catalogue/coverage" className="ctl-stat">
              <span className="ctl-stat-ic"><Globe size={16} /></span><span><strong>{stats.markets}</strong><small>Markets{stats.topMarkets ? ` · ${stats.topMarkets}` : ""}</small></span>
            </Link>
            <Link href="/dashboard/catalogue/coverage" className="ctl-stat">
              <span className="ctl-stat-ic"><Database size={16} /></span><span><strong>{stats.sources}</strong><small>Sources, each with its licence</small></span>
            </Link>
          </div>

          <form className="ctl-toolbar" onSubmit={submit} role="search">
            <div className="ctl-seg" role="tablist" aria-label="Catalogue">
              <button type="button" role="tab" aria-selected={tab === "models"} className={tab === "models" ? "is-on" : ""} onClick={() => switchTab("models")}>Models</button>
              <button type="button" role="tab" aria-selected={tab === "parts"} className={tab === "parts" ? "is-on" : ""} onClick={() => switchTab("parts")}>Parts</button>
            </div>
            <label className="ctl-search">
              {tab === "parts" && exact ? <ScanLine size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
              <input value={text} onChange={e => setText(e.target.value)} autoComplete="off"
                placeholder={tab === "models" ? "Make or model, e.g. Land Cruiser 79" : exact ? "Scan or type the exact part number" : "Part number, name or cross-reference"}
                aria-label={tab === "models" ? "Search models" : exact ? "Exact part number" : "Search parts"} />
              {text && <button type="button" onClick={() => setText("")} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {tab === "models" ? (
              <>
                <select className="ctl-filter" value={cls} onChange={e => setCls(e.target.value)} aria-label="Asset class">
                  <option value="">All classes</option>
                  {CLASSES.map(c => <option key={c} value={c}>{cap(c)}</option>)}
                </select>
                <input className="ctl-filter ctl-year" value={year} onChange={e => setYear(e.target.value)} inputMode="numeric" maxLength={4} placeholder="Year" aria-label="Year" />
              </>
            ) : (
              <div className="ctl-seg ctl-seg-sm" role="radiogroup" aria-label="Search type">
                <button type="button" role="radio" aria-checked={!exact} className={!exact ? "is-on" : ""} onClick={() => setExact(false)}>Search</button>
                <button type="button" role="radio" aria-checked={exact} className={exact ? "is-on" : ""} onClick={() => setExact(true)}><ScanLine size={13} /> Exact number</button>
              </div>
            )}
            <button type="submit" className="g-btn g-btn-primary g-btn-sm">Find</button>
            {filtered && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={clear}>Clear</button>}
            <nav className="ctl-links" aria-label="More catalogue tools">
              <Link href="/dashboard/catalogue/coverage" className="g-btn g-btn-ghost g-btn-sm" title="Coverage"><Globe size={14} /><span>Coverage</span></Link>
            </nav>
          </form>

          <div ref={fit.ref} className="ctl-body">
            {total === 0 ? (
              <div className="ctl-empty">
                {tab === "models" ? <BookOpen size={28} aria-hidden="true" /> : <ScanLine size={28} aria-hidden="true" />}
                <span>
                  {tab === "models"
                    ? (filtered ? "No models match." : "No models yet. Import a supplier or manufacturer file, or pull US-market models from NHTSA vPIC.")
                    : query.scan ? `No part with number “${query.scan}”. A scan only confirms the number on the box; it doesn't prove the part is genuine.`
                    : filtered ? "No parts match." : "No parts yet."}
                </span>
                {!filtered && <Link href="/dashboard/catalogue/imports" className="g-btn g-btn-primary g-btn-sm"><Upload size={14} /> Import</Link>}
              </div>
            ) : fit.measured && (tab === "models" ? (
              <table className="g-table ctl-table ctl-t-models">
                <thead><tr><th>Model</th><th className="ctl-col-hide-sm">Generation · years · engine</th><th className="ctl-col-hide-md">Class</th><th className="ctl-col-hide-md">Market</th><th>Parts that fit</th></tr></thead>
                <tbody>
                  {models.slice(from, from + per).map(m => (
                    <tr key={m.id} className="ctl-row" tabIndex={0} aria-label={`Open ${m.make} ${m.model}`}
                      onClick={() => router.push(`/dashboard/catalogue/models/${m.id}`)} onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/catalogue/models/${m.id}`) }}>
                      <td>
                        <span className="ctl-model">
                          <span className="ctl-thumb">
                            {m.thumbnail
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={m.thumbnail} alt="" loading="lazy" />
                              : <ImageOff size={16} aria-hidden="true" />}
                          </span>
                          <span className="ctl-two"><strong>{m.make} {m.model}</strong><small>{cap(m.asset_class)} · {m.market}</small></span>
                        </span>
                      </td>
                      <td className="ctl-col-hide-sm g-td-muted">{[m.generation, m.prod_year_from && `${m.prod_year_from}–${m.prod_year_to ?? "now"}`, m.engine_code].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="ctl-col-hide-md"><span className="ctl-chip">{cap(m.asset_class)}</span></td>
                      <td className="ctl-col-hide-md g-td-muted">{m.market}</td>
                      <td>{m.fitting_parts ? <strong>{m.fitting_parts.toLocaleString("en-GB")}</strong> : <span className="g-td-muted">None yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="g-table ctl-table ctl-t-parts">
                <thead><tr><th>Part</th><th className="ctl-col-hide-sm">Part number</th><th className="ctl-col-hide-md">Fits</th><th className="num ctl-col-hide-sm">List price</th><th>Provenance</th><th className="ctl-col-hide-md">In stock</th></tr></thead>
                <tbody>
                  {parts.slice(from, from + per).map(p => {
                    const tier = TIER_BADGE[p.provenance_tier]
                    return (
                      <tr key={p.id} className="ctl-row" tabIndex={0} aria-label={`Open ${p.name}`}
                        onClick={() => router.push(`/dashboard/catalogue/parts/${p.id}`)} onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/catalogue/parts/${p.id}`) }}>
                        <td><span className="ctl-two"><strong>{p.name}</strong><small>{[p.brand, p.superseded_by_id ? "Superseded" : null].filter(Boolean).join(" · ") || "—"}</small></span></td>
                        <td className="ctl-col-hide-sm g-mono">{p.oem_pn}</td>
                        <td className="ctl-col-hide-md g-td-muted">{p.fits_models ? `${p.fits_models} model${p.fits_models === 1 ? "" : "s"}` : "—"}</td>
                        <td className="num ctl-col-hide-sm">{formatCurrency(Number(p.list_price), p.currency)}</td>
                        <td><span className={`g-badge ${tier?.cls ?? "g-badge-gray"}`} title={tier?.help}>{tier?.label ?? cap(p.provenance_tier)}</span></td>
                        <td className="ctl-col-hide-md">{p.product_id ? "Yes" : <span className="g-td-muted">No</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ))}
          </div>

          <footer className="ctl-foot">
            <span>{total === 0 ? `0 ${tab}` : `${from + 1}–${Math.min(total, from + per)} of ${total}${total >= 200 ? "+ (refine the search to narrow it)" : ""}`}</span>
            {pages > 1 && (
              <div className="ctl-pager">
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
