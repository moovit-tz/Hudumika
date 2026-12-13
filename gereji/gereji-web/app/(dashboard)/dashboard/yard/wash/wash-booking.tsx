"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Droplets } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"

type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }
type Slot = { starts: string; free_lanes: string[] }
type Pkg = { id: string; name: string; remaining: number; status: string; service_id: string | null; expires_at: string | null }
type CustomerHit = { id: string; name: string; phone: string | null }

export function WashBooking({ branchId, services, visit, defaultReg }: {
  branchId: string; services: Service[]; visit: { id: string; registration: string; customer_id: string | null; customer_name: string | null } | null; defaultReg: string
}) {
  const router = useRouter()
  const { format } = useCurrency()
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "")
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [slots, setSlots] = useState<Slot[]>([])
  const [lanes, setLanes] = useState<{ id: string; code: string }[]>([])
  const [pick, setPick] = useState<{ starts: string; lane: string } | null>(null)
  const [reg, setReg] = useState(visit?.registration ?? defaultReg)
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(visit?.customer_id ? { id: visit.customer_id, name: visit.customer_name ?? "" } : null)
  const [custQ, setCustQ] = useState("")
  const [custHits, setCustHits] = useState<CustomerHit[]>([])
  const [packages, setPackages] = useState<Pkg[]>([])
  const [packageId, setPackageId] = useState("")
  const [deposit, setDeposit] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [tick, setTick] = useState(0)
  const key = useRef(crypto.randomUUID())
  const svc = services.find(s => s.id === serviceId)

  useEffect(() => {
    if (!serviceId) return
    let gone = false
    fetch(`/api/yard/wash/slots?branch_id=${branchId}&service_id=${serviceId}&date=${date}&step_minutes=60`).then(r => r.json()).then(d => {
      if (gone) return
      setSlots(d.slots ?? []); setLanes(d.lanes ?? []); setPick(null)
    }).catch(() => {})
    return () => { gone = true }
  }, [branchId, serviceId, date, tick])

  useEffect(() => {
    if (!customer) return
    let gone = false
    fetch(`/api/yard/wash/packages?customer_id=${customer.id}`).then(r => r.json()).then(d => { if (!gone) setPackages((d.packages ?? []).filter((p: Pkg) => p.status === "active" && p.remaining > 0)) }).catch(() => {})
    return () => { gone = true }
  }, [customer])

  useEffect(() => {
    if (custQ.trim().length < 2) return
    const t = setTimeout(async () => { const r = await fetch(`/api/customers?q=${encodeURIComponent(custQ.trim())}`); if (r.ok) { const d = await r.json(); setCustHits((Array.isArray(d) ? d : d.customers ?? []).slice(0, 6)) } }, 250)
    return () => clearTimeout(t)
  }, [custQ])

  async function book() {
    setError("")
    if (!pick) return setError("Choose a time")
    if (reg.trim().length < 2) return setError("Enter the registration")
    setBusy(true)
    const res = await fetch("/api/yard/wash/bookings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        branch_id: branchId, lane_space_id: pick.lane, service_id: serviceId, starts: pick.starts, registration: reg.trim(),
        customer_id: customer?.id, visit_id: visit?.id, package_id: packageId || undefined, deposit_amount: deposit ? Number(deposit) : 0, request_key: key.current,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setError(d.error ?? "Couldn't book")
      if (res.status === 409) { key.current = crypto.randomUUID(); setTick(t => t + 1) } // someone took it: show what is still free
      return
    }
    router.push(visit ? `/dashboard/yard/visits/${visit.id}` : `/dashboard/yard?branch=${branchId}`)
    router.refresh()
  }

  const byHour = slots.reduce<Record<string, Slot[]>>((acc, s) => { const h = new Date(s.starts).toLocaleTimeString("en-GB", { hour: "2-digit" }); (acc[h] ??= []).push(s); return acc }, {})

  return (
    <div className="est-grid">
      <section className="g-card" aria-labelledby="wb-time">
        <div className="g-card-header"><h2 id="wb-time">Service and time</h2></div>
        <div className="st-grid-2">
          <div className="g-form-group"><label className="g-label" htmlFor="wb-svc">Service</label>
            <select id="wb-svc" className="g-select" value={serviceId} onChange={e => setServiceId(e.target.value)}>
              {services.map(s => <option key={s.id} value={s.id}>{s.name} · {s.size_class} · {s.duration_minutes} min · {format(Number(s.price))}</option>)}</select></div>
          <div className="g-form-group"><label className="g-label" htmlFor="wb-date">Day</label><input id="wb-date" type="date" className="g-input" value={date} onChange={e => setDate(e.target.value)} /></div>
        </div>
        {slots.length === 0 ? <p className="g-td-muted">No free slots that day{lanes.length === 0 ? ": no open lane takes this size" : ""}.</p> : (
          <div style={{ display: "grid", gap: 10 }}>
            {Object.entries(byHour).map(([h, ss]) => (
              <div key={h} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className="g-td-sm" style={{ width: 36 }}>{h}:00</span>
                {ss.map(s => {
                  const t = new Date(s.starts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
                  const chosen = pick?.starts === s.starts
                  return <button key={s.starts} type="button" className={`njc-mode-tab${chosen ? " active" : ""}`} aria-pressed={chosen}
                    onClick={() => setPick({ starts: s.starts, lane: s.free_lanes[0] })}>{t} <span className="g-td-sm">· {s.free_lanes.length} lane{s.free_lanes.length > 1 ? "s" : ""}</span></button>
                })}
              </div>
            ))}
          </div>
        )}
        {pick && lanes.length > 1 && (
          <div className="g-form-group" style={{ marginTop: 12 }}><label className="g-label" htmlFor="wb-lane">Lane</label>
            <select id="wb-lane" className="g-select" value={pick.lane} onChange={e => setPick({ ...pick, lane: e.target.value })}>
              {slots.find(s => s.starts === pick.starts)?.free_lanes.map(id => <option key={id} value={id}>{lanes.find(l => l.id === id)?.code ?? id}</option>)}</select></div>
        )}
      </section>

      <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <section className="g-card" aria-labelledby="wb-who">
          <div className="g-card-header"><h2 id="wb-who">Vehicle and customer</h2></div>
          {error && <p role="alert" style={{ color: "var(--st-red)", marginTop: 0 }}>{error}</p>}
          <div className="g-form-group"><label className="g-label" htmlFor="wb-reg">Registration</label><input id="wb-reg" className="g-input" value={reg} onChange={e => setReg(e.target.value.toUpperCase())} disabled={!!visit} /></div>
          {customer ? <p style={{ margin: "0 0 12px" }}>Customer: <strong>{customer.name}</strong>{!visit && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setCustomer(null); setPackages([]); setPackageId("") }}>Change</button>}</p> : (
            <div className="g-form-group" style={{ position: "relative" }}><label className="g-label" htmlFor="wb-cust">Customer (needed to bill or use a package)</label>
              <input id="wb-cust" className="g-input" value={custQ} onChange={e => { setCustQ(e.target.value); if (e.target.value.trim().length < 2) setCustHits([]) }} placeholder="Name or phone" />
              {custHits.length > 0 && <div className="g-dropdown" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "calc(100% + 6px)" }}>
                {custHits.map(c => <button key={c.id} type="button" className="g-dropdown-item" style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
                  onClick={() => { setCustomer({ id: c.id, name: c.name }); setCustHits([]); setCustQ("") }}>{c.name} <span className="g-td-sm">{c.phone ?? ""}</span></button>)}</div>}
            </div>
          )}
          {packages.length > 0 && (
            <div className="g-form-group"><label className="g-label" htmlFor="wb-pkg">Prepaid package</label>
              <select id="wb-pkg" className="g-select" value={packageId} onChange={e => setPackageId(e.target.value)}>
                <option value="">Pay for this wash</option>
                {packages.filter(p => !p.service_id || p.service_id === serviceId).map(p => <option key={p.id} value={p.id}>{p.name} · {p.remaining} left</option>)}</select></div>
          )}
          {!packageId && !visit && <div className="g-form-group"><label className="g-label" htmlFor="wb-dep">Deposit taken now (optional)</label><input id="wb-dep" className="g-input" inputMode="decimal" value={deposit} onChange={e => setDeposit(e.target.value)} /></div>}
          <div className="ins-detail-rows" style={{ marginBottom: 12 }}>
            <div className="ins-dr"><span className="ins-dr-k">Price</span><span className="ins-dr-v">{packageId ? "Prepaid (one wash from the package)" : svc ? format(Number(svc.price)) : "—"}</span></div>
            {pick && <div className="ins-dr"><span className="ins-dr-k">When</span><span className="ins-dr-v">{new Date(pick.starts).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span></div>}
          </div>
          <button type="button" className="g-btn g-btn-primary" style={{ width: "100%" }} disabled={busy || !pick} onClick={book}><Droplets size={15} /> {busy ? "Booking…" : "Book this wash"}</button>
        </section>
      </aside>
    </div>
  )
}
