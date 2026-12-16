"use client"

/**
 * A public marketplace shelf, the way Coverfox does it: say what you need once, every offer is priced
 * for it, tick the ones you like, compare, and send one application to all of them.
 */
import { useEffect, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Scale, X } from "lucide-react"
import { DeskEmpty, DeskPager, Two, useSize } from "./desk"
import "./action-form.css"

const CARD_W = 272, CARD_H = 222, GAP = 12

export type Offer = {
  id: string; name: string; provider: string; kind: string
  /** The price for what was asked, or why this product can't do it. */
  price: string; unit?: string; fits: boolean
  /** Three for the card; the compare table and the details popup show everything. */
  facts: [string, string][]; more: [string, string][]; lists?: { title: string; items: string[] }[]
}

export function Popup({ title, wide, onClose, children, foot }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal afm-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header"><div className="g-modal-title">{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button></div>
        <div className="afm-body">{children}</div>
        {foot && <div className="g-modal-footer afm-foot">{foot}</div>}
      </div>
    </div>, document.body)
}

export function Shelf<P extends { id: string }>({ art, needTitle, need, tip, filter, setFilter, sorts, load, view, apply, noun, nouns = `${noun}s` }: {
  art: "finance" | "insurance"; needTitle: string; need: ReactNode; tip: string; noun: string; nouns?: string
  /** Server-side filters besides search, sort and page. Changing one goes back to page one. */
  filter: Record<string, string>; setFilter?: ReactNode
  sorts: [string, string][]
  load: (query: string) => Promise<{ products: P[]; total: number }>
  view: (p: P) => Offer
  /** The apply button and its popup, for one or several picked products. Null when this user may not apply. */
  apply: ((picked: P[], label: string, done: () => void) => ReactNode) | null
}) {
  const { ref, w, h } = useSize()
  const cols = Math.max(1, Math.floor((w + GAP) / (CARD_W + GAP)))
  const per = cols * Math.max(1, Math.floor((h + GAP) / (CARD_H + GAP)))
  const [q, setQ] = useState("")
  const [sort, setSort] = useState(sorts[0][0])
  const key = JSON.stringify([filter, q.trim(), sort, per])
  const [at, setAt] = useState({ key: "", page: 0 })
  const page = at.key === key ? at.page : 0
  const [data, setData] = useState<{ products: P[]; total: number } | null>(null)
  const [error, setError] = useState("")
  const [picked, setPicked] = useState<P[]>([])
  const [shown, setShown] = useState<P | null>(null)
  const [comparing, setComparing] = useState(false)

  useEffect(() => {
    if (!h) return
    let gone = false
    const t = setTimeout(() => {
      const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), ...(q.trim() ? { q: q.trim() } : {}), sort, page: String(page + 1), page_size: String(Math.min(50, per)) })
      load(query.toString()).then(d => { if (!gone) { setData(d); setError("") } }).catch(e => { if (!gone) setError((e as Error).message) })
    }, 200)
    return () => { gone = true; clearTimeout(t) }
    // `key` holds filter, q, sort and per.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page, h > 0])

  const pages = data ? Math.max(1, Math.ceil(data.total / per)) : 1
  const toggle = (p: P) => setPicked(v => v.some(x => x.id === p.id) ? v.filter(x => x.id !== p.id) : v.length < 4 ? [...v, p] : v)
  const clear = () => { setPicked([]); setComparing(false); setShown(null) }
  const rows = comparing ? picked.map(view) : []

  return (
    <div className="mkt">
      <div className="mkt-need">
        <h3>{needTitle}</h3>
        {need}
        <p className="mkt-tip">{tip}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/work-areas/${art}.webp`} width={400} height={300} alt="" decoding="async" />
      </div>
      <div className="mkt-side">
        <div className="mkt-bar">
          <input className="g-input" type="search" placeholder={`Search ${nouns} or companies`} aria-label={`Search ${nouns}`} value={q} onChange={e => setQ(e.target.value)} />
          {setFilter}
          <div className="mkt-sort"><select className="g-input" aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>{sorts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <div ref={ref} className="mkt-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {error ? <div role="alert" className="afm-err">{error}</div>
            : data && data.products.length === 0 ? <div style={{ gridColumn: "1 / -1", height: h }}><DeskEmpty title={`No ${noun} matches`} text="Try another category or clear the search." /></div>
            : data?.products.slice(0, per).map(p => {
              const v = view(p), on = picked.some(x => x.id === p.id)
              return (
                <article key={p.id} className={`mkt-card${on ? " is-picked" : ""}`}>
                  <div className="mkt-card-top"><span className="isx-avatar" aria-hidden="true">{v.provider.slice(0, 2).toUpperCase()}</span><Two a={v.name} b={`${v.provider} · ${v.kind}`} /></div>
                  <div className={`mkt-price${v.fits ? "" : " is-out"}`}><strong>{v.price}</strong>{v.fits && v.unit && <small>{v.unit}</small>}</div>
                  <dl className="mkt-facts">{v.facts.slice(0, 3).map(([k, x]) => <div key={k}><dt>{k}</dt><dd title={x}>{x}</dd></div>)}</dl>
                  <div className="mkt-card-foot">
                    <label className="mkt-pick"><input type="checkbox" checked={on} disabled={!v.fits && !on} onChange={() => toggle(p)} /> Compare</label>
                    <span><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setShown(p)}>Details</button>
                      {apply && v.fits && apply([p], "Apply", clear)}</span>
                  </div>
                </article>
              )
            })}
        </div>
        <DeskPager from={page * per + 1} to={Math.min(data?.total ?? 0, (page + 1) * per)} total={data?.total ?? 0} page={page} pages={pages} setPage={p => setAt({ key, page: p })}>
          {picked.length > 0 && (
            <span className="mkt-picked"><b>{picked.length} picked</b>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setPicked([])}>Clear</button>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={picked.length < 2} onClick={() => setComparing(true)}><Scale size={14} /> Compare</button></span>
          )}
        </DeskPager>
      </div>

      {shown && (() => { const v = view(shown); return (
        <Popup title={v.name} onClose={() => setShown(null)} foot={apply && v.fits ? apply([shown], "Apply", clear) : undefined}>
          <dl className="mkt-detail">{([["Company", `${v.provider} · ${v.kind}`], ["For what you entered", `${v.price}${v.fits && v.unit ? ` ${v.unit}` : ""}`], ...v.facts, ...v.more] as [string, string][]).map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
          {v.lists?.filter(l => l.items.length).map(l => <div key={l.title}><strong style={{ fontSize: 13 }}>{l.title}</strong><ul className="mkt-list">{l.items.map(i => <li key={i}>{i}</li>)}</ul></div>)}
        </Popup>) })()}
      {comparing && picked.length > 1 && (
        <Popup title={`Compare ${picked.length} ${nouns}`} wide onClose={() => setComparing(false)} foot={apply ? apply(picked, `Apply to ${picked.length}`, clear) : undefined}>
          <table className="mkt-compare">
            <thead><tr><td />{rows.map(r => <th key={r.id}><Two a={r.name} b={r.provider} /></th>)}</tr></thead>
            <tbody>
              <tr><th>You pay</th>{rows.map(r => <td key={r.id}><strong>{r.price}</strong> {r.fits ? r.unit : ""}</td>)}</tr>
              {[...rows[0].facts, ...rows[0].more].map(([k], i) => <tr key={k}><th>{k}</th>{rows.map(r => <td key={r.id}>{[...r.facts, ...r.more][i]?.[1] ?? "—"}</td>)}</tr>)}
            </tbody>
          </table>
        </Popup>
      )}
    </div>
  )
}
