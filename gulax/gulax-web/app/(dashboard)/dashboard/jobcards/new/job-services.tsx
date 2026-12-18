"use client"

import { useEffect, useState } from "react"
import { Check, ChevronLeft, ChevronRight, Search, X } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"

/** A priced service from the workspace's own list (Services & pricing). */
export type Service = { id: string; category: string; name: string; line_type: "labour" | "sublet" | "other"; unit_label: string; default_price: number }
const PAGE = 6

/** Picks work from the services this industry sells. They become the job's first work lines. */
export function ServicesPopup({ industry, chosen, onDone, onClose }: { industry: string; chosen: Service[]; onDone: (s: Service[]) => void; onClose: () => void }) {
  const { format } = useCurrency()
  const [all, setAll] = useState<Service[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState(chosen)
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)

  useEffect(() => {
    let live = true
    fetch(`/api/gulax-v2/services?active_only=true&industry_key=${encodeURIComponent(industry)}`)
      .then(async r => { if (!r.ok) throw new Error(); const d = (await r.json()) as { services?: Service[] }; if (live) setAll(d.services ?? []) })
      .catch(() => { if (live) { setFailed(true); setAll([]) } })
    return () => { live = false }
  }, [industry])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const rows = (all ?? []).filter(s => words.every(w => `${s.name} ${s.category}`.toLowerCase().includes(w)))
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)), pg = Math.min(page, pages - 1)
  const has = (id: string) => picked.some(s => s.id === id)

  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal njw-svc" role="dialog" aria-modal="true" aria-label="Choose services">
        <div className="g-modal-header">
          <div className="g-modal-title">Choose services</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="g-modal-body">
          <label className="njw-units-search njw-svc-search">
            <Search size={15} aria-hidden="true" />
            <input className="g-input" type="search" autoFocus value={q} onChange={e => { setQ(e.target.value); setPage(0) }} placeholder="Search your services" aria-label="Search your services" />
          </label>
          {all === null ? <p className="njw-finder-note">Loading services…</p>
            : failed ? <p className="njw-finder-note" role="alert">Couldn&apos;t load your services. You can add the work on the job card later.</p>
            : rows.length === 0 ? <p className="njw-finder-note">{q ? `No service matches “${q}”.` : "No services priced for this yet. Add them under Services & pricing."}</p>
            : (
              <ul className="njw-svc-list">
                {rows.slice(pg * PAGE, pg * PAGE + PAGE).map(s => (
                  <li key={s.id}>
                    <button type="button" role="checkbox" aria-checked={has(s.id)} className={`njw-svc-row${has(s.id) ? " is-on" : ""}`}
                      onClick={() => setPicked(p => (has(s.id) ? p.filter(x => x.id !== s.id) : [...p, s]))}>
                      <span className="njw-svc-box">{has(s.id) && <Check size={14} />}</span>
                      <span className="njw-unit-txt"><strong>{s.name}</strong><span>{s.category}</span></span>
                      <span className="njw-svc-price">{format(Number(s.default_price))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </div>
        <div className="g-modal-footer njw-svc-foot">
          <div className="njw-unit-pager">
            {pages > 1 && <>
              <button type="button" className="gmsc-icon-btn" disabled={pg === 0} onClick={() => setPage(pg - 1)} aria-label="Previous page"><ChevronLeft size={15} /></button>
              <span>{pg + 1} of {pages}</span>
              <button type="button" className="gmsc-icon-btn" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} aria-label="Next page"><ChevronRight size={15} /></button>
            </>}
          </div>
          <button type="button" className="g-btn g-btn-primary" onClick={() => onDone(picked)}>{picked.length ? `Use ${picked.length} service${picked.length === 1 ? "" : "s"}` : "Done"}</button>
        </div>
      </div>
    </div>
  )
}
