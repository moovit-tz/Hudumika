"use client"

import { useCallback, useEffect, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

/** Measures the list area so it can be paged to exactly what fits: no scrolling anywhere. */
export function useFit() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [box, setBox] = useState({ h: 0, w: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBox({ h: Math.floor(e.contentRect.height), w: Math.floor(e.contentRect.width) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, ...box }
}

/** Slices a list into pages; the page index is clamped when the list or the page size shrinks. */
export function usePaged<T>(items: T[], per: number) {
  const [page, setPage] = useState(0)
  const size = Math.max(1, per)
  const pages = Math.max(1, Math.ceil(items.length / size))
  const pg = Math.min(page, pages - 1)
  return { slice: items.slice(pg * size, pg * size + size), page: pg, pages, setPage }
}

export function Pager({ page, pages, setPage, label }: { page: number; pages: number; setPage: (n: number) => void; label: string }) {
  if (pages <= 1) return null
  return (
    <span className="hcx-pager">
      <button type="button" aria-label={`Previous page of ${label}`} disabled={page <= 0} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" aria-label={`Next page of ${label}`} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
    </span>
  )
}
