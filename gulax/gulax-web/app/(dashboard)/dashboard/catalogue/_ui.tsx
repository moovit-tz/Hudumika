"use client"

/** Pieces every catalogue screen shares: how much fits in the space, and the pager. Nothing here scrolls. */

import { useCallback, useEffect, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

/** The size of an element's content box, kept up to date. */
export function useBox() {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const ref = useCallback((n: HTMLElement | null) => setEl(n), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, ...box, measured: box.h > 0 }
}

/** One page of a list, clamped so it's never past the end. */
export function pageOf<T>(all: T[], per: number, page: number) {
  const size = Math.max(1, per)
  const pages = Math.max(1, Math.ceil(all.length / size))
  const pg = Math.min(page, pages - 1)
  const from = pg * size
  return { items: all.slice(from, from + size), pages, pg, from, to: Math.min(all.length, from + size) }
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null
  return (
    <div className="cpd-pager">
      <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
    </div>
  )
}
