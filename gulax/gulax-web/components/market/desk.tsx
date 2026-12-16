"use client"

/**
 * The marketplaces' one-card page: head · figures · tabs · a body that fits the screen · foot.
 * Lists page to fit instead of scrolling. Used by both marketplaces, both desks and the application pages.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react"
import "./desk.css"

const ROW_H = 60
const HEAD_H = 40

export function useSize() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, ...size }
}

export function DeskHead({ back, backLabel, icon, title, sub, badges, children }: { back?: string; backLabel?: string; icon?: ReactNode; title: ReactNode; sub?: ReactNode; badges?: ReactNode; children?: ReactNode }) {
  return (
    <div className="isx-head">
      {back && <Link href={back} className="isx-back" aria-label={backLabel ?? "Back"}><ArrowLeft size={17} /></Link>}
      {icon && <span className="isx-head-ic" aria-hidden="true">{icon}</span>}
      <div className="isx-head-title">
        <div className="isx-head-row"><h2>{title}</h2>{badges}</div>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="isx-head-acts">{children}</div>}
    </div>
  )
}

export type DeskTab<T extends string = string> = { v: T; l: string; n?: number }
export function DeskTabs<T extends string>({ tabs, value, onChange, label, children }: { tabs: DeskTab<T>[]; value: T; onChange: (v: T) => void; label: string; children?: ReactNode }) {
  return (
    <div className="isx-toolbar">
      <div className="isx-tabs" role="tablist" aria-label={label}>
        {tabs.map(t => (
          <button key={t.v} type="button" role="tab" aria-selected={value === t.v} className={value === t.v ? "is-on" : ""} onClick={() => onChange(t.v)}>
            {t.l}{t.n !== undefined && <span className="isx-count">{t.n}</span>}
          </button>
        ))}
      </div>
      {children && <div className="isx-tool-acts">{children}</div>}
    </div>
  )
}

export function DeskPager({ from, to, total, page, pages, setPage, children }: { from: number; to: number; total: number; page: number; pages: number; setPage: (p: number) => void; children?: ReactNode }) {
  return (
    <footer className="isx-foot">
      <span>{total === 0 ? "Nothing yet" : `${from}–${to} of ${total}`}</span>
      {children}
      {pages > 1 && (
        <div className="isx-pager">
          <button type="button" onClick={() => setPage(page - 1)} disabled={page === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
          <span>{page + 1} / {pages}</span>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      )}
    </footer>
  )
}

export function DeskEmpty({ art, title, text, children }: { art?: "finance" | "insurance" | "marketplace" | "gms" | "admin"; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="isx-empty">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {art && <img className="isx-art" src={`/work-areas/${art}.webp`} width={400} height={300} alt="" decoding="async" />}
      <strong>{title}</strong><span>{text}</span>{children}
    </div>
  )
}

export type Column<R> = { head: string; cell: (r: R) => ReactNode; cls?: string }
/** A table paged to the height it is given, with its own footer. Fills the card under the tabs. */
export function DeskTable<R>({ rows, columns, rowKey, href, empty, foot }: { rows: R[]; columns: Column<R>[]; rowKey: (r: R) => string; href?: (r: R) => string; empty: ReactNode; foot?: ReactNode }) {
  const { ref, h } = useSize()
  const [page, setPage] = useState(0)
  const per = Math.max(1, Math.floor((h - HEAD_H) / ROW_H))
  const pages = Math.max(1, Math.ceil(rows.length / per))
  const pg = Math.min(page, pages - 1)
  return (
    <>
      <div ref={ref} className="isx-body" role="tabpanel">
        {rows.length === 0 ? empty : h > 0 && (
          <table className="isx-table">
            <thead><tr>{columns.map(c => <th key={c.head} className={c.cls}>{c.head}</th>)}</tr></thead>
            <tbody>{rows.slice(pg * per, pg * per + per).map(r => (
              <tr key={rowKey(r)}>{columns.map((c, i) => <td key={c.head} className={c.cls}>{i === 0 && href ? <Link href={href(r)} className="isx-rowlink">{c.cell(r)}</Link> : c.cell(r)}</td>)}</tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <DeskPager from={pg * per + 1} to={Math.min(rows.length, pg * per + per)} total={rows.length} page={pg} pages={pages} setPage={setPage}>{foot}</DeskPager>
    </>
  )
}

export const Two = ({ a, b }: { a: ReactNode; b?: ReactNode }) => <span className="isx-two"><strong>{a}</strong>{b != null && b !== "" && <small>{b}</small>}</span>
export const Badge = ({ v }: { v?: [string, string] | null }) => (v ? <span className={`g-badge ${v[1]}`}>{v[0]}</span> : null)

/** Tabs around panels a server page has already rendered. */
export function DeskPanels({ label, panels, start, foot }: { label: string; panels: { v: string; l: string; n?: number; node: ReactNode }[]; start?: string; foot?: ReactNode }) {
  const [tab, setTab] = useState(start ?? panels[0].v)
  const cur = panels.find(p => p.v === tab) ?? panels[0]
  return (
    <>
      <DeskTabs label={label} tabs={panels.map(({ v, l, n }) => ({ v, l, n }))} value={cur.v} onChange={setTab} />
      <div className="isx-body is-pad" role="tabpanel" key={cur.v}>{cur.node}</div>
      {foot && <footer className="isx-foot">{foot}</footer>}
    </>
  )
}
