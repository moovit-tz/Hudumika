"use client"

/**
 * Catalogue (/dashboard/catalogue) as one card filling the screen:
 * figures · tabs + live search/filters · list paged to fit · pager.
 * Filters live in the URL (q / cls / year / market / stocked / scan) and run on
 * the server as they change; paging is local, fetching more only when needed.
 * Adding, editing and deleting happen in popups.
 */

import { useCallback, useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookOpen, Boxes, ChevronLeft, ChevronRight, Globe, Layers, Loader2, PackageCheck, Pencil, Plus, ScanLine, Search, Trash2, Upload, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import type { CatalogModel, CatalogPart } from "@/lib/data/catalog"
import { CLASS_ICON, cap, tierOf } from "./_shared"
import { DeleteDialog, ModelDialog, PartDialog } from "./catalogue-dialogs"
import "./catalogue.css"

type Tab = "models" | "parts"
type Stats = { models: number; parts: number; stocked: number; withFitment: number; modelClasses: string[]; partClasses: string[]; markets: string[] }
type Query = { q: string; scan: string; cls: string; year: string; market: string; stocked: string }
type Popup =
  | { kind: "model"; row: CatalogModel | null } | { kind: "part"; row: CatalogPart | null }
  | { kind: "delete"; what: Tab; id: string; name: string; fits: number } | null

const NONE: Query = { q: "", scan: "", cls: "", year: "", market: "", stocked: "" }
const ROW_H = 62
const HEAD_H = 52
const BATCH = 200
const num = (n: number) => n.toLocaleString("en-GB")
const years = (m: CatalogModel) => (m.prod_year_from ? `${m.prod_year_from}–${m.prod_year_to ?? "now"}` : "—")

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

function Thumb({ src, cls }: { src?: string | null; cls: string }) {
  const [broken, setBroken] = useState(false)
  const Icon = CLASS_ICON[cls] ?? Boxes
  return (
    <span className="ctl-thumb" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && !broken ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Icon size={20} strokeWidth={1.8} />}
    </span>
  )
}

export default function CatalogueClient({ tab, query, models, parts, total, stats, canManage }: {
  tab: Tab; query: Query; models: CatalogModel[]; parts: CatalogPart[]; total: number; stats: Stats; canManage: boolean
}) {
  const router = useRouter()
  const fit = useFitRows()
  const [pending, start] = useTransition()
  const [page, setPage] = useState(0)
  const [exact, setExact] = useState(Boolean(query.scan))
  const [text, setText] = useState(query.scan || query.q)
  const [year, setYear] = useState(query.year)
  const [popup, setPopup] = useState<Popup>(null)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [more, setMore] = useState<{ models: CatalogModel[]; parts: CatalogPart[] }>({ models: [], parts: [] })
  const [loadingMore, setLoadingMore] = useState(false)

  // What was last asked for, so typing is sent once and Back/Forward refills the boxes.
  const urlText = query.scan || query.q
  const sent = useRef({ text: urlText, year: query.year })
  useEffect(() => {
    if (sent.current.text !== urlText) { sent.current.text = urlText; setText(urlText) }
    if (sent.current.year !== query.year) { sent.current.year = query.year; setYear(query.year) }
    if (query.scan) setExact(true)
  }, [urlText, query.year, query.scan])

  // A refreshed result drops the extra rows; a different question also goes back to page 1.
  useEffect(() => { setMore({ models: [], parts: [] }) }, [models, parts])
  const question = `${tab}|${Object.values(query).join("|")}`
  useEffect(() => { setPage(0) }, [question])

  const go = useCallback((next: Query, t: Tab, push = false) => {
    const p = new URLSearchParams()
    if (t === "parts") p.set("tab", t)
    const keys: (keyof Query)[] = t === "models" ? ["q", "cls", "year", "market"] : next.scan ? ["scan"] : ["q", "cls", "stocked"]
    for (const k of keys) if (next[k]) p.set(k, next[k])
    sent.current = { text: (t === "parts" && next.scan) || next.q, year: t === "models" ? next.year : "" }
    const url = `/dashboard/catalogue${p.size ? `?${p}` : ""}`
    start(() => { if (push) router.push(url); else router.replace(url) })
  }, [router])

  const ask = useCallback((over: Partial<Query> = {}, asExact = exact) => {
    const t = text.trim()
    const scan = asExact && tab === "parts"
    go({ ...query, year: year.length === 4 ? year : "", q: scan ? "" : t, scan: scan ? t : "", ...over }, tab)
  }, [exact, go, query, tab, text, year])

  // Search as you type. An exact number waits for Enter (a scanner sends it), so half a number never says "no part".
  useEffect(() => {
    const yearReady = year.length === 0 || year.length === 4
    const same = text.trim() === sent.current.text && (!yearReady || year === sent.current.year)
    if (same || (exact && tab === "parts" && text.trim())) return
    const id = setTimeout(() => ask(), 300)
    return () => clearTimeout(id)
  }, [text, year, exact, tab, ask])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(id)
  }, [toast])

  const switchTo = (t: Tab, over: Partial<Query> = {}) => { setText(""); setYear(""); setExact(false); go({ ...NONE, ...over }, t, true) }
  const clear = () => { setText(""); setYear(""); setExact(false); go(NONE, tab) }
  const toggleExact = () => { const on = !exact; setExact(on); if (text.trim()) ask({}, on) }
  const filtered = Object.values(query).some(Boolean)

  const allModels = [...models, ...more.models]
  const allParts = [...parts, ...more.parts]
  const loaded = tab === "models" ? allModels.length : allParts.length
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(total / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per

  const turn = async (to: number) => {
    if (Math.min(total, (to + 1) * per) > loaded) {
      setLoadingMore(true)
      const p = new URLSearchParams({ limit: String(BATCH), offset: String(loaded) })
      if (query.q) p.set("q", query.q)
      if (query.cls) p.set("asset_class", query.cls)
      if (tab === "models" && query.year) p.set("year", query.year)
      if (tab === "models" && query.market) p.set("market", query.market)
      if (tab === "parts" && query.stocked) p.set("stocked", "1")
      const r = await fetch(`/api/catalog/${tab}?${p}`).catch(() => null)
      const d = r?.ok ? await r.json().catch(() => null) : null
      setLoadingMore(false)
      if (!d) return setToast({ text: "Couldn't load more. Try again.", err: true })
      setMore(m => (tab === "models" ? { ...m, models: [...m.models, ...d.models] } : { ...m, parts: [...m.parts, ...d.parts] }))
    }
    setPage(to)
  }

  const closePopup = useCallback(() => setPopup(null), [])
  const saved = (msg: string) => { setPopup(null); setToast({ text: msg }); start(() => router.refresh()) }
  const open = (id: string) => router.push(`/dashboard/catalogue/${tab}/${id}`)
  const rowProps = (id: string, name: string) => ({
    className: "ctl-row", tabIndex: 0, "aria-label": `Open ${name}`, onClick: () => open(id),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) open(id) },
  })
  const actions = (name: string, edit: () => void, del: () => void) => canManage && (
    <td className="ctl-acts" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={edit} aria-label={`Edit ${name}`} title="Edit"><Pencil size={15} /></button>
      <button type="button" className="is-del" onClick={del} aria-label={`Delete ${name}`} title="Delete"><Trash2 size={15} /></button>
    </td>
  )

  const classes = tab === "models" ? stats.modelClasses : stats.partClasses
  const addLabel = tab === "models" ? "Add model" : "Add part"
  const addNew = () => setPopup(tab === "models" ? { kind: "model", row: null } : { kind: "part", row: null })
  const CARDS = [
    { label: "Models", sub: `${stats.modelClasses.length} asset class${stats.modelClasses.length === 1 ? "" : "es"}`, n: stats.models, Icon: Layers, on: tab === "models", go: () => switchTo("models") },
    { label: "Parts", sub: `${stats.partClasses.length} asset class${stats.partClasses.length === 1 ? "" : "es"}`, n: stats.parts, Icon: Boxes, on: tab === "parts" && !query.stocked, go: () => switchTo("parts") },
    { label: "Stocked here", sub: `of ${num(stats.parts)} parts`, n: stats.stocked, Icon: PackageCheck, on: tab === "parts" && !!query.stocked, go: () => switchTo("parts", { stocked: "1" }) },
  ]

  return (
    <>
      <Header title="Catalogue" actions={canManage && (
        <>
          <Link href="/dashboard/catalogue/imports" className="g-btn g-btn-outline g-btn-sm"><Upload size={14} /> Import</Link>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={addNew}><Plus size={14} /> {addLabel}</button>
        </>
      )} />
      <main className="g-main ctl-main">
        <section className="g-card ctl" aria-label="Catalogue">
          <div className="ctl-stats">
            {CARDS.map(c => (
              <button key={c.label} type="button" className={`ctl-stat${c.on ? " is-on" : ""}`} aria-pressed={c.on} onClick={c.go}>
                <span className="ctl-stat-ic"><c.Icon size={17} /></span><span><strong>{num(c.n)}</strong><small>{c.label}<i> · {c.sub}</i></small></span>
              </button>
            ))}
            <Link href="/dashboard/catalogue/coverage" className="ctl-stat">
              <span className="ctl-stat-ic"><Globe size={17} /></span>
              <span><strong>{stats.models ? `${Math.round((stats.withFitment / stats.models) * 100)}%` : "—"}</strong><small>Models with parts<i> · see coverage</i></small></span>
            </Link>
          </div>

          <form className="ctl-toolbar" role="search" onSubmit={e => { e.preventDefault(); ask() }}>
            <div className="ctl-seg" role="group" aria-label="Show">
              {(["models", "parts"] as const).map(t => (
                <button key={t} type="button" aria-pressed={tab === t} className={tab === t ? "is-on" : ""} onClick={() => { if (t !== tab) switchTo(t) }}>{cap(t)}</button>
              ))}
            </div>
            <label className="ctl-search">
              {pending ? <Loader2 size={15} className="ctl-spin" aria-hidden="true" /> : exact && tab === "parts" ? <ScanLine size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
              <input value={text} onChange={e => setText(e.target.value)} autoComplete="off" maxLength={100}
                placeholder={tab === "models" ? "Make or model, e.g. Land Cruiser 79" : exact ? "Scan or type the full number, then Enter" : "Part number, name or cross-reference"}
                aria-label={tab === "models" ? "Search models" : exact ? "Exact part number" : "Search parts"} />
              {text && <button type="button" onClick={() => setText("")} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {!(exact && tab === "parts") && (
              <select className="ctl-filter" value={query.cls} onChange={e => ask({ cls: e.target.value })} aria-label="Asset class">
                <option value="">All classes</option>
                {[...new Set([...classes, query.cls].filter(Boolean))].map(c => <option key={c} value={c}>{cap(c)}</option>)}
              </select>
            )}
            {tab === "models" ? (
              <>
                {(stats.markets.length > 1 || query.market) && (
                  <select className="ctl-filter" value={query.market} onChange={e => ask({ market: e.target.value })} aria-label="Market">
                    <option value="">All markets</option>
                    {stats.markets.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
                <input className="ctl-filter ctl-year" value={year} onChange={e => setYear(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={4} placeholder="Year" aria-label="Year made" />
              </>
            ) : (
              <button type="button" className={`ctl-toggle${exact ? " is-on" : ""}`} aria-pressed={exact} onClick={toggleExact}
                title="Match the whole number only. A scan confirms the number on the box, not that the part is genuine."><ScanLine size={14} /> Exact number</button>
            )}
            {filtered && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={clear}><X size={13} /> Clear</button>}
          </form>

          <div ref={fit.ref} className={`ctl-body${pending ? " is-busy" : ""}`} aria-busy={pending}>
            {total === 0 ? (
              <div className="ctl-empty">
                <span className="ctl-empty-ic" aria-hidden="true">{tab === "models" ? <BookOpen size={34} strokeWidth={1.6} /> : <ScanLine size={34} strokeWidth={1.6} />}</span>
                <strong>{query.scan ? `No part numbered “${query.scan}”` : filtered ? `No ${tab} match` : `No ${tab} yet`}</strong>
                <span>{filtered ? "Check the spelling, or clear the filters to see everything." : `Add ${tab} one at a time, or import a supplier or manufacturer file.`}</span>
                <div>
                  {filtered && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={clear}>Clear filters</button>}
                  {canManage && <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={addNew}><Plus size={14} /> {addLabel}</button>}
                </div>
              </div>
            ) : fit.measured && (tab === "models" ? (
              <table className="g-table ctl-table">
                <thead><tr>
                  <th>Model</th><th className="c-years ctl-hide-sm">Years</th><th className="c-engine ctl-hide-md">Engine</th><th className="c-class ctl-hide-md">Class</th>
                  <th className="c-market ctl-hide-md">Market</th><th className="c-fits num">Parts that fit</th>{canManage && <th className="c-acts"><span className="ctl-sr">Actions</span></th>}
                </tr></thead>
                <tbody>
                  {allModels.slice(from, from + per).map(m => {
                    const name = `${m.make} ${m.model}`
                    return (
                      <tr key={m.id} {...rowProps(m.id, name)}>
                        <td><span className="ctl-model"><Thumb key={m.thumbnail} src={m.thumbnail} cls={m.asset_class} />
                          <span className="ctl-two"><strong title={name}>{name}</strong><small>{[m.generation, m.trim].filter(Boolean).join(" · ") || cap(m.asset_class)}</small></span></span></td>
                        <td className="ctl-hide-sm ctl-num">{years(m)}</td>
                        <td className="ctl-hide-md g-td-muted"><span className="ctl-clip" title={m.engine_code ?? undefined}>{m.engine_code ?? "—"}</span></td>
                        <td className="ctl-hide-md g-td-muted">{cap(m.asset_class)}</td>
                        <td className="ctl-hide-md g-td-muted"><span className="ctl-clip" title={m.market}>{m.market}</span></td>
                        <td className="num">{m.fitting_parts ? <span className="ctl-chip">{num(m.fitting_parts)}</span> : <span className="g-td-muted">None</span>}</td>
                        {actions(name, () => setPopup({ kind: "model", row: m }), () => setPopup({ kind: "delete", what: "models", id: m.id, name, fits: m.fitting_parts ?? 0 }))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <table className="g-table ctl-table ctl-t-parts">
                <thead><tr>
                  <th>Part</th><th className="c-pn ctl-hide-sm">Part number</th><th className="c-fitm ctl-hide-md">Fits</th><th className="c-tier ctl-hide-md">Provenance</th>
                  <th className="c-stock ctl-hide-md">Stocked</th><th className="c-price num">List price</th>{canManage && <th className="c-acts"><span className="ctl-sr">Actions</span></th>}
                </tr></thead>
                <tbody>
                  {allParts.slice(from, from + per).map(p => {
                    const tier = tierOf(p)
                    return (
                      <tr key={p.id} {...rowProps(p.id, p.name)}>
                        <td><span className="ctl-model"><Thumb key={p.thumbnail} src={p.thumbnail} cls={p.asset_class ?? ""} />
                          <span className="ctl-two"><strong title={p.name}>{p.name}</strong>
                            <small>{p.superseded_by_id && <b>Replaced · </b>}<span className="ctl-only-sm">{p.oem_pn} · </span>{[p.brand, p.category].filter(Boolean).join(" · ")}</small></span></span></td>
                        <td className="ctl-hide-sm"><span className="ctl-clip g-mono" title={p.oem_pn}>{p.oem_pn}</span></td>
                        <td className="ctl-hide-md g-td-muted">{p.fits_models ? `${p.fits_models} model${p.fits_models === 1 ? "" : "s"}` : "None"}</td>
                        <td className="ctl-hide-md"><span className={`g-badge ctl-tier ${tier.cls}`} title={tier.help}>{tier.label}</span></td>
                        <td className="ctl-hide-md">{p.product_id ? <span className="ctl-yes"><PackageCheck size={15} aria-hidden="true" /> Yes</span> : <span className="g-td-muted">No</span>}</td>
                        <td className="num ctl-num">{Number(p.list_price) > 0 ? formatCurrency(Number(p.list_price), p.currency) : <span className="g-td-muted">Not set</span>}</td>
                        {actions(p.name, () => setPopup({ kind: "part", row: p }), () => setPopup({ kind: "delete", what: "parts", id: p.id, name: p.name, fits: p.fits_models ?? 0 }))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ))}
          </div>

          <footer className="ctl-foot">
            <span role="status">{total === 0 ? `0 ${tab}` : `${num(from + 1)}–${num(Math.min(total, from + per))} of ${num(total)} ${tab}`}</span>
            {pages > 1 && (
              <div className="ctl-pager">
                <button type="button" onClick={() => turn(pg - 1)} disabled={pg === 0 || loadingMore} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{loadingMore ? <Loader2 size={14} className="ctl-spin" aria-label="Loading" /> : `${num(pg + 1)} / ${num(pages)}`}</span>
                <button type="button" onClick={() => turn(pg + 1)} disabled={pg >= pages - 1 || loadingMore} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
          {toast && <div className={`ctl-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>{toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button></div>}
        </section>
      </main>

      {popup?.kind === "model" && <ModelDialog row={popup.row} markets={stats.markets} onClose={closePopup} onSaved={saved} />}
      {popup?.kind === "part" && <PartDialog row={popup.row} onClose={closePopup} onSaved={saved} />}
      {popup?.kind === "delete" && <DeleteDialog what={popup.what} id={popup.id} name={popup.name} fits={popup.fits} onClose={closePopup} onDone={saved} />}
    </>
  )
}
