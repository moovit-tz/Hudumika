"use client"

import { useEffect, useRef, useState } from "react"
import { Droplets, Car, CheckCircle2, Clock, MapPin } from "lucide-react"

type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }
type Space = { id: string; code: string; zone: string; space_type: string; size_class: string; occupied: boolean }
type Tariff = { id: string; name: string; currency: string; grace_minutes: number; hourly_rate: string; daily_cap: string | null } | null
type Slot = { starts: string; free_lanes: string[] }

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })

export function BookingPortal({
  token,
  branchName,
  takes,
  services,
  lanes,
  parkingSpaces,
  tariff,
}: {
  token: string
  branchName: string
  takes: { wash: boolean; parking: boolean }
  services: Service[]
  lanes: Space[]
  parkingSpaces: Space[]
  tariff: Tariff
}) {
  const [mode, setMode] = useState<"wash" | "parking">(takes.wash ? "wash" : "parking")
  const [svcId, setSvcId] = useState(services[0]?.id ?? "")
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotLanes, setSlotLanes] = useState<Array<{ id: string; code: string }>>([])
  const [pick, setPick] = useState<{ starts: string; lane: string } | null>(null)
  const [hours, setHours] = useState(1)

  const freeParking = parkingSpaces.filter(s => !s.occupied)
  const [spaceId, setSpaceId] = useState(freeParking[0]?.id ?? "")
  const [arrive, setArrive] = useState("09:00")
  const [exit, setExit] = useState("12:00")
  const [sizeClass, setSizeClass] = useState("medium")

  const [plate, setPlate] = useState("")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState<{ title: string; detail: string } | null>(null)
  const reqKey = useRef(crypto.randomUUID())

  useEffect(() => {
    if (!svcId || mode !== "wash") return
    let gone = false
    fetch(`/api/public-booking/${encodeURIComponent(token)}/slots?service_id=${svcId}&date=${date}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (gone || !d) return
        setSlots(d.slots ?? [])
        setSlotLanes(d.lanes ?? [])
        setPick(null)
      })
      .catch(() => {})
    return () => { gone = true }
  }, [token, svcId, date, mode])

  const selectedSvc = services.find(s => s.id === svcId)

  async function submitWash(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    if (!pick) return setError("Please choose an available hourly slot.")
    setBusy(true)
    const res = await fetch(`/api/public-booking/${encodeURIComponent(token)}/wash`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lane_space_id: pick.lane,
        service_id: svcId,
        starts: pick.starts,
        hours,
        registration: plate.trim().toUpperCase(),
        customer_name: name.trim(),
        customer_phone: phone.trim(),
        notes: notes.trim() || undefined,
        request_key: reqKey.current,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setError(d.error ?? "Unable to confirm booking")
      if (res.status === 409) reqKey.current = crypto.randomUUID()
      return
    }
    setDone({
      title: `Wash bay ${d.lane_code ?? ""} booked`,
      detail: `${plate.toUpperCase()} · ${d.service_name ?? selectedSvc?.name ?? "Wash"} · ${new Date(pick.starts).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} (${hours} hr)`,
    })
  }

  async function submitParking(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    if (!spaceId) return setError("Choose an available bay.")
    setBusy(true)
    const fromIso = new Date(`${date}T${arrive}:00`).toISOString()
    const toIso = new Date(`${date}T${exit}:00`).toISOString()
    const res = await fetch(`/api/public-booking/${encodeURIComponent(token)}/parking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        space_id: spaceId,
        from: fromIso,
        to: toIso,
        registration: plate.trim().toUpperCase(),
        size_class: sizeClass,
        customer_name: name.trim(),
        customer_phone: phone.trim(),
        request_key: reqKey.current,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setError(d.error ?? "Unable to reserve space")
      return
    }
    setDone({
      title: `Bay ${d.space_code ?? ""} reserved`,
      detail: `${plate.toUpperCase()} · ${date} · ${arrive} to ${exit} (${d.visit?.visit_number ?? ""})`,
    })
  }

  if (done) {
    return (
      <div className="g-card" style={{ padding: 28, textAlign: "center", display: "grid", gap: 12, justifyItems: "center" }}>
        <CheckCircle2 size={38} style={{ color: "var(--st-green)" }} />
        <h2 style={{ margin: 0 }}>{done.title}</h2>
        <p style={{ margin: 0, color: "var(--g-text-muted)" }}>{done.detail}</p>
        <p style={{ margin: 0, fontSize: 13, color: "var(--g-text-muted)" }}>Show your registration plate when you arrive at {branchName}.</p>
        <button
          type="button"
          className="g-btn g-btn-primary"
          onClick={() => {
            reqKey.current = crypto.randomUUID()
            setDone(null)
            setPick(null)
          }}
        >
          Book another slot
        </button>
      </div>
    )
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {takes.wash && takes.parking && <div className="g-card" style={{ padding: 8, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        <button
          type="button"
          className={`g-btn ${mode === "wash" ? "g-btn-primary" : "g-btn-ghost"}`}
          onClick={() => { setMode("wash"); setError("") }}
        >
          <Droplets size={15} /> Wash Bay (Hourly)
        </button>
        <button
          type="button"
          className={`g-btn ${mode === "parking" ? "g-btn-primary" : "g-btn-ghost"}`}
          onClick={() => { setMode("parking"); setError("") }}
        >
          <Car size={15} /> Yard Parking
        </button>
      </div>}

      {error && (
        <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)" }}>
          {error}
        </div>
      )}

      {mode === "wash" ? (
        <form className="g-card" onSubmit={submitWash} style={{ padding: 22, display: "grid", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-svc">Wash Service</label>
              <select id="bk-svc" className="g-select" value={svcId} onChange={e => setSvcId(e.target.value)}>
                {services.map(s => (
                  <option key={s.id} value={s.id}>{s.name} · {s.currency} {Number(s.price).toLocaleString()}</option>
                ))}
              </select>
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-date">Date</label>
              <input id="bk-date" type="date" className="g-input" value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-hrs">Hours</label>
              <select id="bk-hrs" className="g-select" value={hours} onChange={e => setHours(Number(e.target.value))}>
                {[1, 2, 3, 4].map(h => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}
              </select>
            </div>
          </div>

          <div>
            <div className="g-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Clock size={14} /> Available Hourly Slots ({slots.length})
            </div>
            {slots.length === 0 ? (
              <p className="g-td-muted" style={{ margin: 0 }}>
                {lanes.length === 0 ? "No wash bays are configured for this vehicle size." : "No open hourly slots remain for this day."}
              </p>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 8 }}>
                {slots.map(s => {
                  const chosen = pick?.starts === s.starts
                  return (
                    <button
                      key={s.starts}
                      type="button"
                      className={`g-btn ${chosen ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`}
                      onClick={() => setPick({ starts: s.starts, lane: s.free_lanes[0] })}
                    >
                      {fmtTime(s.starts)} ({s.free_lanes.length} bay{s.free_lanes.length > 1 ? "s" : ""})
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {pick && (
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-lane">Choose Wash Bay</label>
              <select id="bk-lane" className="g-select" value={pick.lane} onChange={e => setPick({ ...pick, lane: e.target.value })}>
                {slots.find(s => s.starts === pick.starts)?.free_lanes.map(id => (
                  <option key={id} value={id}>{slotLanes.find(l => l.id === id)?.code ?? lanes.find(l => l.id === id)?.code ?? id}</option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-plate">Vehicle Plate *</label>
              <input id="bk-plate" className="g-input" required value={plate} onChange={e => setPlate(e.target.value.toUpperCase())} placeholder="T 123 ABC" />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-name">Your Name *</label>
              <input id="bk-name" className="g-input" required value={name} onChange={e => setName(e.target.value)} placeholder="Full name" />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="bk-phone">Phone Number *</label>
              <input id="bk-phone" className="g-input" required inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+255..." />
            </div>
          </div>

          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="bk-notes">Notes (optional)</label>
            <input id="bk-notes" className="g-input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Special instructions" />
          </div>

          <button type="submit" className="g-btn g-btn-primary" disabled={busy || !pick}>
            <Droplets size={15} /> {busy ? "Booking…" : `Book Wash Bay · ${selectedSvc ? `${selectedSvc.currency} ${(Number(selectedSvc.price) * hours).toLocaleString()}` : ""}`}
          </button>
        </form>
      ) : (
        <form className="g-card" onSubmit={submitParking} style={{ padding: 22, display: "grid", gap: 16 }}>
          {tariff && (
            <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>
              Tariff: <strong>{tariff.currency} {Number(tariff.hourly_rate).toLocaleString()}/hr</strong> · {tariff.grace_minutes} min grace
            </div>
          )}

          <div>
            <div className="g-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <MapPin size={14} /> Select Parking Space ({freeParking.length} free)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: 8 }}>
              {parkingSpaces.map(s => (
                <button
                  key={s.id}
                  type="button"
                  disabled={s.occupied}
                  className={`g-btn ${spaceId === s.id ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`}
                  onClick={() => setSpaceId(s.id)}
                >
                  {s.code} {s.occupied ? "· Full" : ""}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-date">Date</label>
              <input id="pk-date" type="date" className="g-input" value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-arr">Arrive</label>
              <input id="pk-arr" type="time" className="g-input" value={arrive} onChange={e => setArrive(e.target.value)} />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-exit">Exit</label>
              <input id="pk-exit" type="time" className="g-input" value={exit} onChange={e => setExit(e.target.value)} />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-size">Vehicle Size</label>
              <select id="pk-size" className="g-select" value={sizeClass} onChange={e => setSizeClass(e.target.value)}>
                <option value="small">Small</option>
                <option value="medium">Car / Sedan</option>
                <option value="large">Large / SUV</option>
                <option value="heavy">Truck / Heavy</option>
              </select>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-plate">Vehicle Plate *</label>
              <input id="pk-plate" className="g-input" required value={plate} onChange={e => setPlate(e.target.value.toUpperCase())} placeholder="T 123 ABC" />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-name">Your Name *</label>
              <input id="pk-name" className="g-input" required value={name} onChange={e => setName(e.target.value)} placeholder="Full name" />
            </div>
            <div className="g-form-group" style={{ margin: 0 }}>
              <label className="g-label" htmlFor="pk-phone">Phone Number *</label>
              <input id="pk-phone" className="g-input" required inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+255..." />
            </div>
          </div>

          <button type="submit" className="g-btn g-btn-primary" disabled={busy || !spaceId}>
            <Car size={15} /> {busy ? "Reserving…" : "Reserve Parking Space"}
          </button>
        </form>
      )}
    </div>
  )
}
