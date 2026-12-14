"use client"

/**
 * The service record's tab shell and a paged table, so the page never scrolls.
 * Panels and rows are rendered on the server and handed in as React nodes.
 */
import { useCallback, useEffect, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

export type AssetTab = { id: string; label: string; count?: number; content: React.ReactNode }

export function AssetTabs({ tabs, initial }: { tabs: AssetTab[]; initial?: string }) {
  const [tab, setTab] = useState(() => (initial && tabs.some(t => t.id === initial) ? initial : tabs[0]?.id))
  const active = tabs.find(t => t.id === tab) ?? tabs[0]
  return (
    <>
      <div className="psp-tabs" role="tablist" aria-label="Service record">
        {tabs.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === active?.id} className={t.id === active?.id ? "is-on" : ""} onClick={() => setTab(t.id)}>
            {t.label}{t.count !== undefined && <span className="psp-count">{t.count}</span>}
          </button>
        ))}
      </div>
      <div className="psp-body" role="tabpanel" aria-label={active?.label}>
        {active?.content}
      </div>
    </>
  )
}

/** Rows that fit the panel's height, with a pager; `rows` are server-rendered <tr>s. */
export function PagedRows({ head, rows, empty, noun, rowH = 52, headH = 38 }: {
  head: React.ReactNode; rows: React.ReactNode[]; empty: React.ReactNode; noun: string; rowH?: number; headH?: number
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  const [page, setPage] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const per = Math.max(1, Math.floor((h - headH) / rowH))
  const pages = Math.max(1, Math.ceil(rows.length / per))
  const pg = Math.min(page, pages - 1)
  return (
    <div className="psp-paged">
      <div ref={ref} className="psp-paged-area">
        {rows.length === 0 ? <div className="psp-empty">{empty}</div> : h > 0 && (
          <table className="psp-table">
            <thead>{head}</thead>
            <tbody>{rows.slice(pg * per, pg * per + per)}</tbody>
          </table>
        )}
      </div>
      <div className="psp-pager-row">
        <span>{rows.length === 0 ? `0 ${noun}` : `${pg * per + 1}–${Math.min(rows.length, pg * per + per)} of ${rows.length} ${noun}`}</span>
        {pages > 1 && (
          <div className="psp-pager">
            <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
            <span>{pg + 1} / {pages}</span>
            <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
          </div>
        )}
      </div>
    </div>
  )
}
