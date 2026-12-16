"use client"

/**
 * Job card ▸ Yard tab: the vehicle's yard visit (bay, time on site), parking so far under the branch
 * tariff, and its washes. A linked visit's parking and completed washes join the job card's invoice
 * when it's created (Hudumika marks the visit billed, so the yard never bills it again). An open visit
 * of the same vehicle that isn't linked yet is offered to link. "Book a wash" books a lane for the car.
 */
import { useCallback, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { Car, Droplets, Link2, Unlink, ParkingSquare, Clock, Receipt, X, CalendarDays, ExternalLink } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { useModules } from "@/lib/module-context"
import "./job-yard.css"

type Wash = { id: string; service: string; status: string; price: string; currency: string; invoice_id: string | null; starts: string; ends: string; prepaid: boolean }
type YardInfo = {
  linked: boolean
  visit: null | {
    id: string; visit_number: string; registration: string; status: string; branch_id: string; branch_name: string | null
    space_code: string | null; space_type: string | null; arrived_at: string | null; collected_at: string | null; invoice_id: string | null; parking_waived: boolean
  }
  tariff?: { name: string; hourly_rate: number; currency: string } | null
  parking?: { minutes_on_site: number; billed_hours: number; nights: number; total: number; waived: boolean; lines: string[] } | null
  washes?: Wash[]
  due_now?: number
}
type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string }
type Slot = { starts: string; free_lanes: string[] }

const STATUS: Record<string, string> = { expected: "Expected", on_site: "On site", ready_collection: "Ready for collection", collected: "Collected", cancelled: "Cancelled" }
const hm = (m: number) => `${Math.floor(m / 60)} h ${m % 60} min`
const time = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
const dayTime = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

export function JobYard({
  jobId,
  plate,
  vehicleId,
  closed,
  invoiced,
  onToast,
}: {
  jobId: string
  plate?: string | null
  vehicleId?: string | null
  closed: boolean
  invoiced: boolean
  onToast: (t: { text: string; err?: boolean }) => void
}) {
  const qs = new URLSearchParams()
  if (plate) qs.set("plate", plate)
  if (vehicleId) qs.set("vehicleId", vehicleId)
  if (jobId) qs.set("jobId", jobId)
  const yardHref = `/dashboard/yard${qs.toString() ? `?${qs.toString()}` : ""}`
  const { format } = useCurrency()
  // Booking needs the Wash Bays add-on; washes already on the visit still show and bill.
  const { wash: washOn } = useModules()
  const [info, setInfo] = useState<YardInfo | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [washOpen, setWashOpen] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    const r = await fetch(`/api/yard/job-cards/${jobId}/visit`).catch(() => null)
    if (!r?.ok) { setFailed(true); return }
    setInfo(await r.json())
  }, [jobId])
  useEffect(() => { void load() }, [load])

  async function link(on: boolean) {
    if (!info?.visit) return
    setBusy(true)
    const r = await fetch(`/api/yard/visits/${info.visit.id}/link-job-card`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job_card_id: on ? jobId : null }),
    }).catch(() => null)
    setBusy(false)
    if (!r?.ok) { onToast({ err: true, text: (await r?.json().catch(() => null))?.error ?? "Couldn't update the link." }); return }
    onToast({ text: on ? `Visit ${info.visit.visit_number} linked: its parking${washOn ? " and washes" : ""} bill${washOn ? "" : "s"} with this job.` : "Visit unlinked: it bills on its own." })
    await load()
  }

  if (failed) return <div className="jyd-empty"><strong>The yard couldn't be reached</strong><span>Try again in a moment.</span><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={load}>Retry</button></div>
  if (!info) return <div className="jyd-empty"><span>Loading the yard…</span></div>
  const v = info.visit
  if (!v) return (
    <div className="jyd-empty">
      <span className="jyd-empty-ic"><ParkingSquare size={26} /></span>
      <strong>This vehicle isn&apos;t in the yard</strong>
      <span>Place it from the yard board and pick this job card there: its parking{washOn ? " and washes then bill" : " then bills"} with the job.</span>
      <Link href={yardHref} className="g-btn g-btn-outline g-btn-sm"><ExternalLink size={13} /> Open the yard</Link>
    </div>
  )

  const open = ["expected", "on_site", "ready_collection"].includes(v.status)
  const billed = !!v.invoice_id
  const washes = info.washes ?? []
  const p = info.parking

  return (
    <div className="jyd">
      <div className="jyd-visit">
        <div className="jyd-visit-main">
          <span className="jyd-ic"><Car size={18} /></span>
          <div>
            <strong>{v.registration} · {v.visit_number}</strong>
            <small>{STATUS[v.status] ?? v.status}{v.space_code ? ` · bay ${v.space_code}` : ""}{v.branch_name ? ` · ${v.branch_name}` : ""}{v.arrived_at ? ` · in since ${dayTime(v.arrived_at)}` : ""}</small>
          </div>
        </div>
        <div className="jyd-visit-act">
          {billed ? <span className="jyd-tag">Billed</span>
            : info.linked ? <span className="jyd-tag is-on"><Link2 size={12} /> Linked to this job</span>
            : <span className="jyd-tag is-warn">Not linked</span>}
          {!billed && open && !closed && (info.linked
            ? <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={() => link(false)}><Unlink size={13} /> Unlink</button>
            : <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => link(true)}><Link2 size={13} /> Link to this job</button>)}
          {washOn && open && !billed && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setWashOpen(true)}><Droplets size={13} /> Book a wash</button>}
          <Link href={`${yardHref}${yardHref.includes("?") ? "&" : "?"}branch=${v.branch_id}`} className="g-btn g-btn-ghost g-btn-sm"><ExternalLink size={13} /> View bay</Link>
        </div>
      </div>

      <div className="jyd-grid">
        <div className="jyd-tile">
          <span><Clock size={15} /> Time on site</span>
          <strong>{p ? hm(p.minutes_on_site) : "—"}</strong>
          <small>{p ? `${p.billed_hours} billed hour${p.billed_hours === 1 ? "" : "s"}${p.nights ? ` · ${p.nights} night${p.nights > 1 ? "s" : ""}` : ""}` : "No tariff on this visit"}</small>
        </div>
        <div className="jyd-tile">
          <span><ParkingSquare size={15} /> Parking so far</span>
          <strong>{p ? (p.waived ? "Waived" : format(p.total)) : "—"}</strong>
          <small>{info.tariff ? `${info.tariff.name} · ${format(info.tariff.hourly_rate)}/h` : "Set a tariff in Yard setup"}</small>
        </div>
        <div className="jyd-tile is-key">
          <span><Receipt size={15} /> {billed ? "Billed" : "Adds to the job's invoice"}</span>
          <strong>{billed ? "Done" : format(info.linked ? info.due_now ?? 0 : 0)}</strong>
          <small>{billed ? "On the job's invoice" : info.linked ? (invoiced ? "Job already invoiced: bill the visit from the yard" : `Parking to the moment you invoice${washOn ? ", plus completed washes" : ""}`) : "Link the visit to include it"}</small>
        </div>
      </div>

      {(washOn || washes.length > 0) && <div className="jyd-washes">
        <div className="jyd-washes-head"><Droplets size={14} /> Washes <span>{washes.length}</span></div>
        {washes.length === 0
          ? <p className="jyd-muted">No washes booked for this visit.</p>
          : <ul>{washes.slice(0, 4).map(w => (
              <li key={w.id}>
                <span><strong>{w.service}</strong><small>{dayTime(w.starts)}–{time(w.ends)} · {w.status.replace(/_/g, " ")}</small></span>
                <em>{w.prepaid ? "Package" : w.invoice_id ? "Billed" : format(Number(w.price))}</em>
              </li>))}
              {washes.length > 4 && <li className="jyd-more">+{washes.length - 4} more in the yard</li>}
            </ul>}
      </div>}

      {washOpen && <BookWash visit={v} onClose={() => setWashOpen(false)} onBooked={async text => { setWashOpen(false); onToast({ text }); await load() }} />}
    </div>
  )
}

function BookWash({ visit, onClose, onBooked }: { visit: NonNullable<YardInfo["visit"]>; onClose: () => void; onBooked: (text: string) => void }) {
  const { format } = useCurrency()
  const [services, setServices] = useState<Service[]>([])
  const [svcId, setSvcId] = useState("")
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [pick, setPick] = useState<Slot | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [reqKey] = useState(() => crypto.randomUUID())

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose, busy])
  useEffect(() => {
    fetch(`/api/yard/wash/services?branch_id=${visit.branch_id}`).then(r => r.ok ? r.json() : { services: [] })
      .then(d => { setServices(d.services ?? []); setSvcId(d.services?.[0]?.id ?? "") }).catch(() => setServices([]))
  }, [visit.branch_id])
  useEffect(() => {
    if (!svcId) { setSlots([]); return }
    let live = true
    setSlots(null); setPick(null)
    fetch(`/api/yard/wash/slots?branch_id=${visit.branch_id}&service_id=${svcId}&date=${date}&step_minutes=30`)
      .then(r => r.ok ? r.json() : { slots: [] }).then(d => { if (live) setSlots(d.slots ?? []) }).catch(() => { if (live) setSlots([]) })
    return () => { live = false }
  }, [svcId, date, visit.branch_id])

  async function book() {
    if (!pick) return
    setBusy(true); setErr("")
    const r = await fetch("/api/yard/wash/bookings", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branch_id: visit.branch_id, lane_space_id: pick.free_lanes[0], service_id: svcId, starts: pick.starts, registration: visit.registration, visit_id: visit.id, request_key: reqKey }),
    }).catch(() => null)
    setBusy(false)
    if (!r?.ok) { setErr((await r?.json().catch(() => null))?.error ?? "Couldn't book the wash."); return }
    const svc = services.find(s => s.id === svcId)
    onBooked(`${svc?.name ?? "Wash"} booked for ${time(pick.starts)}.`)
  }

  const svc = services.find(s => s.id === svcId)
  return createPortal(
    <div className="g-modal-backdrop jcx-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal jcx-modal" role="dialog" aria-modal="true" aria-label={`Book a wash for ${visit.registration}`}>
        <div className="g-modal-header jcx-modal-head">
          <div className="g-modal-title jcx-modal-title"><Droplets size={17} /> Book a wash · {visit.registration}</div>
          <button type="button" className="jcx-icon-btn" onClick={onClose} aria-label="Close" disabled={busy}><X size={16} /></button>
        </div>
        <div className="g-modal-body jcx-modal-body jyd-book">
          {services.length === 0 ? <p className="jyd-muted">No wash services at this branch yet. Add them in Yard setup.</p> : <>
            <div className="jyd-book-row">
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Wash</span>
                <select className="g-select" value={svcId} onChange={e => setSvcId(e.target.value)}>
                  {services.map(s => <option key={s.id} value={s.id}>{s.name} · {s.size_class} · {s.duration_minutes} min · {format(Number(s.price))}</option>)}
                </select></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label"><CalendarDays size={12} /> Day</span>
                <input className="g-input" type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={e => setDate(e.target.value)} /></label>
            </div>
            <div className="g-label">Start time</div>
            {slots === null ? <p className="jyd-muted">Finding free lanes…</p>
              : slots.length === 0 ? <p className="jyd-muted">No free lane that day. Try another day.</p>
              : <div className="jyd-slots" role="radiogroup" aria-label="Start time">
                  {slots.slice(0, 24).map(s => (
                    <button key={s.starts} type="button" role="radio" aria-checked={pick?.starts === s.starts} className={pick?.starts === s.starts ? "is-on" : ""} onClick={() => setPick(s)}>{time(s.starts)}</button>
                  ))}
                </div>}
            {svc && <p className="jyd-muted">Billed with the visit{pick ? ` · ${format(Number(svc.price))}` : ""}. Once completed, it joins this job&apos;s invoice if the visit is linked.</p>}
          </>}
          {err && <p className="jyd-err" role="alert">{err}</p>}
        </div>
        <div className="g-modal-footer jcx-modal-foot">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !pick} onClick={book}>{busy ? "Booking…" : "Book wash"}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
