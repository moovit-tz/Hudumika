"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, MapPin } from "lucide-react"
import type { Board, Space } from "@/lib/data/yard"
import { TYPE_LABEL } from "./space-labels"

type Entry = { id: string; title: string; detail: string; status: string; href?: string; tone?: string }
const time = (value: string) => new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })

export function YardBoard({ board, spaces }: { board: Board; spaces: Space[] }) {
  const router = useRouter()
  const [view, setView] = useState("Yard plan")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(0)
  const [capacity, setCapacity] = useState(1)
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 30000)
    return () => clearInterval(timer)
  }, [router])
  useEffect(() => {
    const node = grid.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      const columns = getComputedStyle(node).gridTemplateColumns.split(" ").length
      setCapacity(Math.max(1, Math.floor((node.clientHeight + 8) / 84)) * columns)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const views = [
    ["Yard plan", spaces.length], ["On site", board.on_site.length],
    ["Expected", board.arrivals.length], ["Washes", board.washes_today.length],
    ["Capacity", board.occupancy.length],
  ] as const
  let entries: Entry[]
  switch (view) {
    case "On site":
      entries = board.on_site.map(v => ({ id: v.id, title: v.registration, detail: [v.customer_name, v.visit_number, v.space_code ?? "Not placed", v.keys_holder && "Keys: " + v.keys_holder].filter(Boolean).join(" · "), status: [v.hours_on_site + " h", v.open_holds ? "On hold" : v.next_action ?? v.status.replaceAll("_", " ")].join(" · "), href: "/dashboard/yard/visits/" + v.id }))
      break
    case "Expected":
      entries = board.arrivals.map(a => ({ id: a.id, title: a.registration, detail: a.customer_name ?? a.arrival_type, status: a.expected_at ? time(a.expected_at) : "Today", href: "/dashboard/yard/visits/" + a.id }))
      break
    case "Washes":
      entries = board.washes_today.map(w => ({ id: w.id, title: w.registration, detail: [w.lane, w.service, time(w.starts)].join(" · "), status: w.status.replaceAll("_", " ") }))
      break
    case "Capacity":
      entries = board.occupancy.map(o => ({ id: o.space_type, title: TYPE_LABEL[o.space_type] ?? o.space_type, detail: o.occupied + " occupied · " + o.reserved + " reserved · " + o.blocked + " blocked", status: (o.total - o.occupied - o.reserved - o.blocked) + " free / " + o.total }))
      break
    default:
      entries = spaces.map(s => {
        const status = !s.active || s.blocked_reason ? "Blocked" : s.occupant ? "Occupied" : s.reserved_for ? "Reserved" : "Free"
        return { id: s.id, title: s.code, status, tone: status.toLowerCase(), detail: [s.zone, TYPE_LABEL[s.space_type] ?? s.space_type, s.occupant ?? s.reserved_for ?? s.blocked_reason ?? s.size_class].join(" · "), href: s.visit_id ? "/dashboard/yard/visits/" + s.visit_id : undefined }
      })
  }
  const matches = entries.filter(e => [e.title, e.detail, e.status].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
  const pages = Math.max(1, Math.ceil(matches.length / capacity))
  const current = Math.min(page, pages - 1)
  return <>
    <nav className="yard-views" aria-label="Yard views">{views.map(([label, count]) =>
      <button key={label} aria-pressed={view === label} onClick={() => { setView(label); setPage(0); setQuery("") }}><strong>{count}</strong><span>{label}</span></button>)}</nav>
    <section className="yard-panel" aria-label={view}>
      <header><h2>{view}</h2><input type="search" aria-label={"Search " + view} placeholder="Search…" value={query} onChange={e => { setQuery(e.target.value); setPage(0) }}/></header>
      <div ref={grid} className="yard-entries">
        {matches.slice(current * capacity, (current + 1) * capacity).map(e => {
          const content = <><strong>{e.title}</strong><small>{e.detail}</small><span>{e.status}</span></>
          return e.href ? <Link className="yard-entry" data-tone={e.tone} key={e.id} href={e.href} title={[e.title,e.detail,e.status].join(" · ")}>{content}</Link>
            : <div className="yard-entry" data-tone={e.tone} key={e.id} title={[e.title,e.detail,e.status].join(" · ")}>{content}</div>
        })}
        {!matches.length && <div className="yard-empty"><MapPin size={24}/><strong>{query ? "No matching records" : "No records in this view"}</strong></div>}
      </div>
      <footer><small>{board.overstays.length} over 24 h · {board.uncollected.length} awaiting collection</small>
        <div><button aria-label="Previous page" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={16}/></button>
        <span>{current + 1} / {pages}</span><button aria-label="Next page" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={16}/></button></div></footer>
    </section>
  </>
}
