"use client"

/**
 * Wash Bays (/dashboard/yard/wash): one card that fills the screen, no page scroll. The day's washes
 * (rows page to fit), each with its next step: start, finish, bill. Booking, billing, packages and the
 * customer link open in popups. Shares the yard setup's card styles (ysu-); its own use wsh-.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, ChevronLeft, ChevronRight, Droplets, Package, Play, Plus, Receipt, Settings2, Share2, X } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { AddonArt } from "@/components/yard-addon/yard-addon"
import { WashBooking } from "./wash-booking"
import { BillWash, BookingLink, CancelWash, SellPackage, clock, type Wash } from "./wash-popups"
import { postWash, type Service, type WashVisit } from "./wash-ui"
import "../setup/yard-setup.css"
import "./wash.css"

type Filter = "todo" | "done" | "all"
type Open = { kind: "book" } | { kind: "bill" | "cancel"; wash: Wash } | { kind: "package" } | { kind: "link" } | null

const STATUS: Record<Wash["status"], [string, string]> = {
  booked: ["Booked", "is-open"], in_progress: ["Washing", "is-used"], completed: ["Done", "is-open"], cancelled: ["Cancelled", "is-blocked"], no_show: ["Didn't come", "is-blocked"],
}
const isoDay = (d: Date) => d.toLocaleDateString("en-CA")
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + days); return isoDay(d) }

export function WashDay({ branchId, branches, services, lanes, isManager, visit }: {
  branchId: string; branches: { id: string; name: string }[]; services: Service[]; lanes: { id: string; code: string; closed: boolean }[]; isManager: boolean; visit: WashVisit | null
}) {
  const router = useRouter()
  const { format } = useCurrency()
  const [date, setDate] = useState(() => isoDay(new Date()))
  const [loaded, setLoaded] = useState<{ date: string; rows: Wash[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState<Filter>("todo")
  const [page, setPage] = useState(0)
  const ready = services.length > 0 && lanes.length > 0
  const [open, setOpen] = useState<Open>(visit && ready ? { kind: "book" } : null)
  const [busy, setBusy] = useState("")
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await fetch(`/api/yard/wash/bookings?branch_id=${branchId}&date=${date}`).catch(() => null)
    if (!r?.ok) { setFailed(true); return }
    const d = await r.json()
    setFailed(false); setLoaded({ date, rows: d.bookings ?? [] })
  }, [branchId, date])
  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    const t = setInterval(() => void load(), 30_000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [load])
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 5000); return () => clearTimeout(t) }, [note])

  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [per, setPer] = useState(6)

  const all = loaded?.date === date ? loaded.rows : null
  const day = all ?? []
  const toBill = (w: Wash) => w.status === "completed" && !w.invoice_id && !w.prepaid
  const isTodo = (w: Wash) => w.status === "booked" || w.status === "in_progress" || (toBill(w) && !w.visit_id)
  const groups: Record<Filter, Wash[]> = { todo: day.filter(isTodo), done: day.filter(w => w.status === "completed" && !isTodo(w)), all: day }
  const rows = groups[filter]
  const pages = Math.max(1, Math.ceil(rows.length / per))
  const p = Math.min(page, pages - 1)
  const slice = rows.slice(p * per, p * per + per)
  // Rows that fit, from the drawn rows: their height and spacing differ between the two skins.
  const hasRows = slice.length > 0
  useEffect(() => {
    if (!box || !hasRows) return
    const fit = () => {
      const row = box.querySelector("tbody tr"), next = row?.nextElementSibling, b = box.getBoundingClientRect()
      if (!row) return
      const r0 = row.getBoundingClientRect(), pitch = next ? next.getBoundingClientRect().top - r0.top : r0.height + 8
      if (pitch > 0) setPer(Math.max(1, Math.floor((b.bottom - r0.top + (pitch - r0.height)) / pitch)))
    }
    const ro = new ResizeObserver(fit)
    ro.observe(box)
    return () => ro.disconnect()
  }, [box, hasRows])
  const today = isoDay(new Date())
  const washed = day.filter(w => w.status === "completed" && !w.prepaid).reduce((s, w) => s + Number(w.price), 0)

  async function move(w: Wash, status: string, text: string) {
    setBusy(w.id)
    const r = await postWash(`wash/bookings/${w.id}`, { status }, "PATCH")
    setBusy("")
    setNote({ ok: r.ok, text: r.ok ? text : r.error })
    await load()
  }
  const go = (d: string) => { setDate(d); setPage(0) }
  const close = () => setOpen(null)
  const done = (text: string) => { setOpen(null); setNote({ ok: true, text }); void load() }

  return (
    <section className="g-card ysu wsh" aria-label="Wash Bays">
      <header className="ysu-head">
        <div className="ysu-title">
          <h2>Wash Bays</h2>
          {branches.length > 1
            ? <select className="wsh-branch" aria-label="Branch" value={branchId} onChange={e => router.push(`/dashboard/yard/wash?branch=${e.target.value}`)}>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            : <span>{branches[0]?.name}</span>}
        </div>
        <div className="wsh-days">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Previous day" onClick={() => go(shift(date, -1))}><ChevronLeft size={15} /></button>
          <input type="date" className="g-input" aria-label="Day" value={date} suppressHydrationWarning onChange={e => { if (e.target.value) go(e.target.value) }} />
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Next day" onClick={() => go(shift(date, 1))}><ChevronRight size={15} /></button>
          {date !== today && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => go(today)}>Today</button>}
        </div>
        <div className="ysu-head-act">
          {note && <span className={`ysu-note${note.ok ? "" : " is-bad"}`} role="status">{note.text}</span>}
          {isManager && <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Booking link" title="Booking link" onClick={() => setOpen({ kind: "link" })}><Share2 size={14} /> <span className="wsh-l">Booking link</span></button>}
          {services.length > 0 && <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Sell a package" title="Sell a package" onClick={() => setOpen({ kind: "package" })}><Package size={14} /> <span className="wsh-l">Sell a package</span></button>}
          {isManager && <Link href={`/dashboard/yard/setup?branch=${branchId}`} className="g-btn g-btn-ghost g-btn-sm" aria-label="Setup" title="Setup"><Settings2 size={14} /> <span className="wsh-l">Setup</span></Link>}
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!ready} onClick={() => setOpen({ kind: "book" })}><Plus size={14} /> Book a wash</button>
        </div>
      </header>

      <div className="ysu-body ysu-split">
        <div className="ysu-main">
          <div className="ysu-tools">
            <div className="ysu-seg" role="group" aria-label="Show">
              {([["todo", "To do"], ["done", "Done"], ["all", "All"]] as const).map(([k, l]) => (
                <button key={k} type="button" className={filter === k ? "is-on" : ""} aria-pressed={filter === k} onClick={() => { setFilter(k); setPage(0) }}>{l} <span>{groups[k].length}</span></button>
              ))}
            </div>
          </div>
          <div className="ysu-table-box" ref={setBox}>
            {!ready && day.length === 0 ? (
              <div className="ysu-empty"><AddonArt addon="wash" size={150} /><strong>Set up your wash first</strong>
                <span>{lanes.length === 0 && services.length === 0 ? "Add at least one wash lane and one wash service with its price." : lanes.length === 0 ? "Add at least one wash lane." : "Add at least one wash service with its price."}{isManager ? "" : " A manager can do this."}</span>
                {isManager && <Link href={`/dashboard/yard/setup?branch=${branchId}`} className="g-btn g-btn-primary g-btn-sm"><Settings2 size={14} /> Open setup</Link>}</div>
            ) : !all ? (
              <div className="ysu-empty">{failed ? <><strong>The washes couldn&apos;t be loaded</strong><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => void load()}>Try again</button></> : <span>Loading…</span>}</div>
            ) : rows.length === 0 ? (
              <div className="ysu-empty"><AddonArt addon="wash" size={150} /><strong>{day.length === 0 ? "No washes this day" : filter === "todo" ? "Nothing left to do" : "None finished yet"}</strong>
                <span>{day.length === 0 ? "Book one here, or share your booking link so customers book themselves." : "Choose All to see every wash this day."}</span></div>
            ) : (
              <table className="g-table ysu-table wsh-table">
                <thead><tr><th>Time</th><th>Vehicle</th><th className="wsh-c-svc">Wash</th><th className="wsh-c-price">Price</th><th className="wsh-c-st">Status</th><th className="wsh-c-act" aria-label="Actions" /></tr></thead>
                <tbody>{slice.map(w => {
                  const [label, cls] = STATUS[w.status]
                  return (
                    <tr key={w.id}>
                      <td><strong>{clock(w.starts)}</strong><small>{w.lane}</small></td>
                      <td><strong>{w.registration}</strong><small>{w.customer_name ?? "No customer yet"}{w.customer_phone ? ` · ${w.customer_phone}` : ""}</small></td>
                      <td className="wsh-c-svc"><strong>{w.service}</strong><small>until {clock(w.ends)}</small></td>
                      <td className="wsh-c-price">{w.prepaid ? "Prepaid" : format(Number(w.price))}</td>
                      <td className="wsh-c-st"><span className={`ysu-pill ${cls}`}>{label}</span></td>
                      <td className="wsh-c-act"><div className="ysu-acts">
                        {w.status === "booked" && <>
                          <button type="button" className="g-btn g-btn-ghost g-btn-sm wsh-cancel" aria-label={`Cancel ${w.registration}`} title="Cancel" disabled={busy === w.id} onClick={() => setOpen({ kind: "cancel", wash: w })}><X size={14} className="wsh-x" /><span>Cancel</span></button>
                          <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy === w.id} onClick={() => move(w, "in_progress", `${w.registration} started`)}><Play size={13} /> Start</button></>}
                        {w.status === "in_progress" && <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy === w.id} onClick={() => move(w, "completed", `${w.registration} finished`)}><Check size={13} /> Finish</button>}
                        {w.invoice_id ? <Link href={`/dashboard/invoices/${w.invoice_id}`} className="g-btn g-btn-ghost g-btn-sm"><Receipt size={13} /> Invoice</Link>
                          : toBill(w) && (w.visit_id ? <Link href={`/dashboard/yard/visits/${w.visit_id}`} className="g-btn g-btn-ghost g-btn-sm">On its visit</Link>
                            : <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setOpen({ kind: "bill", wash: w })}><Receipt size={13} /> Bill</button>)}
                      </div></td>
                    </tr>)
                })}</tbody>
              </table>
            )}
          </div>
          <div className="ysu-pager">
            <span>{rows.length ? `${p * per + 1}–${Math.min(rows.length, p * per + per)} of ${rows.length} wash${rows.length === 1 ? "" : "es"}` : "No washes"}</span>
            <span className="ysu-pager-btns">
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Previous page" disabled={p === 0} onClick={() => setPage(p - 1)}><ChevronLeft size={15} /></button>
              <span className="ysu-pager-no">{p + 1} / {pages}</span>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Next page" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}><ChevronRight size={15} /></button>
            </span>
          </div>
        </div>

        <aside className="ysu-side" aria-label="Day summary">
          <div className="ysu-figs">
            <div><strong>{day.filter(w => w.status === "booked").length}</strong><span>Booked</span></div>
            <div><strong>{day.filter(w => w.status === "in_progress").length}</strong><span>Washing</span></div>
            <div><strong>{day.filter(w => w.status === "completed").length}</strong><span>Done</span></div>
          </div>
          <div className="wsh-earned"><span>Finished washes</span><strong>{format(washed)}</strong></div>
          <div className="ysu-types">
            {lanes.slice(0, 5).map(l => {
              const now = day.find(w => w.lane === l.code && w.status === "in_progress")
              const next = day.find(w => w.lane === l.code && w.status === "booked")
              return <div key={l.id} className="wsh-lane"><Droplets size={15} /><strong>{l.code}</strong><span>{l.closed ? "Closed" : now ? now.registration : next ? `Next ${clock(next.starts)}` : "Free"}</span></div>
            })}
            {lanes.length > 5 && <span className="ysu-muted">+{lanes.length - 5} more lanes</span>}
          </div>
          {rows.length > 0 && <div className="ysu-side-art"><AddonArt addon="wash" size={150} /></div>}
        </aside>
      </div>

      {open?.kind === "book" && <WashBooking branchId={branchId} services={services} visit={visit} startDate={date < today ? today : date} onClose={close}
        onBooked={(text, d) => { if (visit) { router.push(`/dashboard/yard/visits/${visit.id}`); router.refresh(); return } go(d); done(text) }} />}
      {open?.kind === "bill" && <BillWash wash={open.wash} onClose={close} onDone={done} />}
      {open?.kind === "cancel" && <CancelWash wash={open.wash} onClose={close} onDone={done} />}
      {open?.kind === "package" && <SellPackage services={services} onClose={close} onDone={done} />}
      {open?.kind === "link" && <BookingLink branchId={branchId} branchName={branches.find(b => b.id === branchId)?.name ?? ""} onClose={close} />}
    </section>
  )
}
