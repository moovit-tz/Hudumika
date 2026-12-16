"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Droplets } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { CustomerPicker, type PickedCustomer } from "./customer-picker"
import { Popup, postWash, type Service, type WashVisit } from "./wash-ui"

type Slot = { starts: string; free_lanes: string[] }
type Pkg = { id: string; name: string; remaining: number; status: string; service_id: string | null }
type Answer = { slots?: Slot[]; lanes?: { id: string; code: string }[]; packages?: Pkg[] }
const clock = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })

/** Book a wash, in two steps: service and time, then the vehicle and how it's paid. */
export function WashBooking({ branchId, services, visit, startDate, onClose, onBooked }: {
  branchId: string; services: Service[]; visit: WashVisit | null; startDate: string; onClose: () => void; onBooked: (text: string, date: string) => void
}) {
  const { format } = useCurrency()
  const [step, setStep] = useState(0)
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "")
  const [date, setDate] = useState(startDate)
  const [loaded, setLoaded] = useState<{ key: string; slots: Slot[]; lanes: { id: string; code: string }[] } | null>(null)
  const [pick, setPick] = useState<{ starts: string; lane: string } | null>(null)
  const [reg, setReg] = useState(visit?.registration ?? "")
  const [customer, setCustomer] = useState<PickedCustomer | null>(visit?.customer ?? null)
  const [packages, setPackages] = useState<{ of: string; list: Pkg[] } | null>(null)
  const [packageId, setPackageId] = useState("")
  const [deposit, setDeposit] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [tick, setTick] = useState(0)
  const reqKey = useRef("")
  const svc = services.find(s => s.id === serviceId)
  const key = `${serviceId}|${date}|${tick}`
  const slots = loaded?.key === key ? loaded.slots : null
  const lanes = loaded?.key === key ? loaded.lanes : []

  useEffect(() => {
    if (!serviceId || !date) return
    let gone = false
    fetch(`/api/yard/wash/slots?branch_id=${branchId}&service_id=${serviceId}&date=${date}&step_minutes=60`).then(async r => (r.ok ? await r.json() : {}) as Answer).catch(() => ({}) as Answer)
      .then(d => { if (!gone) setLoaded({ key: `${serviceId}|${date}|${tick}`, slots: d.slots ?? [], lanes: d.lanes ?? [] }) })
    return () => { gone = true }
  }, [branchId, serviceId, date, tick])

  useEffect(() => {
    if (!customer) return
    let gone = false
    fetch(`/api/yard/wash/packages?customer_id=${customer.id}`).then(async r => (r.ok ? await r.json() : {}) as Answer).catch(() => ({}) as Answer)
      .then(d => { if (!gone) setPackages({ of: customer.id, list: (d.packages ?? []).filter((p: Pkg) => p.status === "active" && p.remaining > 0) }) })
    return () => { gone = true }
  }, [customer])
  const usable = customer && packages?.of === customer.id ? packages.list.filter(p => !p.service_id || p.service_id === serviceId) : []
  const prepaid = usable.some(p => p.id === packageId) ? packageId : ""

  async function book() {
    if (!pick) return
    if (reg.trim().length < 2) return setError("Enter the registration")
    reqKey.current ||= crypto.randomUUID()
    setBusy(true); setError("")
    const r = await postWash("wash/bookings", {
      branch_id: branchId, lane_space_id: pick.lane, service_id: serviceId, starts: pick.starts, registration: reg.trim(),
      customer_id: customer?.id, visit_id: visit?.id, package_id: prepaid || undefined, deposit_amount: !prepaid && !visit && deposit ? Number(deposit) || 0 : 0, request_key: reqKey.current,
    })
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      if (r.status === 409) { reqKey.current = ""; setTick(t => t + 1); setPick(null); setStep(0) } // someone took it: show what's still free
      return
    }
    onBooked(`${reg.trim()} booked for ${clock(pick.starts)}`, date)
  }

  return (
    <Popup title={visit ? `Book a wash · visit ${visit.number}` : "Book a wash"} icon={<Droplets size={16} />} busy={busy} onClose={onClose}
      footer={<>
        {step === 1 && <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={() => setStep(0)}><ChevronLeft size={14} /> Time</button>}
        {step === 0
          ? <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!pick} onClick={() => { setError(""); setStep(1) }}>Next <ChevronRight size={14} /></button>
          : <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !pick} onClick={book}>{busy ? "Booking…" : "Book this wash"}</button>}
      </>}>
      {step === 0 ? <>
        <div className="wsh-grid">
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Service</span>
            <select className="g-select" value={serviceId} onChange={e => { setServiceId(e.target.value); setPick(null) }}>
              {services.map(s => <option key={s.id} value={s.id}>{s.name} · {s.size_class} · {format(Number(s.price))}</option>)}</select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Day</span>
            <input type="date" className="g-input" value={date} onChange={e => { setDate(e.target.value); setPick(null) }} /></label>
        </div>
        <span className="g-label" style={{ margin: 0 }}>Start time</span>
        {!slots ? <p className="wsh-muted">Finding free lanes…</p>
          : slots.length === 0 ? <p className="wsh-muted">{lanes.length === 0 ? "No open lane takes this vehicle size." : "Nothing free that day. Try another day."}</p>
          : <div className="wsh-slots" role="radiogroup" aria-label="Start time">
              {slots.map(s => <button key={s.starts} type="button" role="radio" aria-checked={pick?.starts === s.starts} className={pick?.starts === s.starts ? "is-on" : ""}
                onClick={() => setPick({ starts: s.starts, lane: s.free_lanes[0] })}>{clock(s.starts)}<small>{s.free_lanes.length} free</small></button>)}
            </div>}
      </> : <>
        <p className="wsh-sum">{svc?.name} · {pick && new Date(pick.starts).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
        <div className="wsh-grid">
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Registration</span>
            <input className="g-input" value={reg} onChange={e => setReg(e.target.value.toUpperCase())} disabled={!!visit} placeholder="T 123 ABC" autoFocus={!visit} /></label>
          {pick && lanes.length > 1 && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Lane</span>
            <select className="g-select" value={pick.lane} onChange={e => setPick({ ...pick, lane: e.target.value })}>
              {slots?.find(s => s.starts === pick.starts)?.free_lanes.map(id => <option key={id} value={id}>{lanes.find(l => l.id === id)?.code ?? id}</option>)}</select></label>}
        </div>
        {visit ? <p className="wsh-muted">{visit.customer ? `${visit.customer.name} · ` : ""}Billed with the visit.</p>
          : <CustomerPicker value={customer} onChange={c => { setCustomer(c); setPackageId("") }} label="Customer (can wait until you bill)" />}
        <div className="wsh-grid">
          {usable.length > 0 && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Prepaid package</span>
            <select className="g-select" value={prepaid} onChange={e => setPackageId(e.target.value)}>
              <option value="">Pay for this wash</option>{usable.map(p => <option key={p.id} value={p.id}>{p.name} · {p.remaining} left</option>)}</select></label>}
          {!prepaid && !visit && <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Deposit paid now (optional)</span>
            <input className="g-input" inputMode="decimal" value={deposit} onChange={e => setDeposit(e.target.value.replace(/[^\d.]/g, ""))} /></label>}
        </div>
        <div className="wsh-total"><span>Price</span><strong>{prepaid ? "Prepaid" : svc ? format(Number(svc.price)) : "—"}</strong></div>
      </>}
      {error && <p role="alert" className="wsh-err">{error}</p>}
    </Popup>
  )
}
