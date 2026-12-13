"use client"
import { useEffect, useState, useRef } from "react"
import { useRouter } from "next/navigation"
import type { Space } from "@/lib/data/yard"
import { TYPE_LABEL } from "../space-labels"
type VehicleHit = { id: string; plate: string; make: string; model: string; customerName: string | null }

export function CheckIn({ branchId, spaces }: { branchId: string; spaces: Space[] }) {
  const router = useRouter()
  const [reg, setReg] = useState("")
  const [hits, setHits] = useState<VehicleHit[]>([])
  const [vehicle, setVehicle] = useState<VehicleHit | null>(null)
  const [f, setF] = useState({ arrival_type: "walk_in", size_class: "medium", space_id: "", keys_holder: "Reception key box", key_tag: "", driver_name: "", driver_phone: "", ack: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const key = useRef(crypto.randomUUID())
  const free = spaces.filter(s => s.active && !s.blocked_reason && !s.occupant && !s.reserved_for && ["parking", "reception", "inspection", "secure_storage"].includes(s.space_type))

  useEffect(() => {
    if (reg.trim().length < 2 || vehicle) return
    const t = setTimeout(async () => { const r = await fetch(`/api/vehicles?q=${encodeURIComponent(reg.trim())}`); if (r.ok) setHits((await r.json()).slice(0, 5)) }, 250)
    return () => clearTimeout(t)
  }, [reg, vehicle])

  async function submit() {
    setError("")
    if (reg.trim().length < 2) return setError("Enter the registration")
    if (!f.ack) return setError("Confirm the handover with the driver")
    setBusy(true)
    const res = await fetch("/api/yard/visits", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        branch_id: branchId, registration: reg.trim(), vehicle_id: vehicle?.id, arrival_type: f.arrival_type, size_class: f.size_class,
        space_id: f.space_id || undefined, keys: f.keys_holder ? { holder: f.keys_holder, key_tag: f.key_tag || undefined } : undefined,
        driver_name: f.driver_name || undefined, driver_phone: f.driver_phone || undefined, handover_acknowledged: f.ack, request_key: key.current,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return setError(d.error ?? "Couldn't check the vehicle in")
    router.push(`/dashboard/yard/visits/${d.visit.id}`)
  }

  return (
    <section className="g-card" aria-labelledby="ci-h">
      <div className="g-card-header"><h2 id="ci-h">Check in</h2></div>
      {error && <p role="alert" style={{ color: "var(--st-red)", marginTop: 0 }}>{error}</p>}
      <div className="g-form-group" style={{ position: "relative" }}>
        <label className="g-label" htmlFor="ci-reg">Registration</label>
        <input id="ci-reg" className="g-input" value={reg} onChange={e => { setReg(e.target.value.toUpperCase()); setVehicle(null); if (e.target.value.trim().length < 2) setHits([]) }} placeholder="T 123 ABC" autoComplete="off" />
        {!vehicle && hits.length > 0 && (
          <div className="g-dropdown" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "calc(100% + 6px)" }}>
            {hits.map(h => <button key={h.id} type="button" className="g-dropdown-item" style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, cursor: "pointer" }}
              onClick={() => { setVehicle(h); setReg(h.plate); setHits([]) }}><strong>{h.plate}</strong> {h.make} {h.model} <span className="g-td-sm">{h.customerName ?? ""}</span></button>)}
          </div>
        )}
        {vehicle && <div className="g-td-sm" style={{ marginTop: 6 }}>{vehicle.make} {vehicle.model} · {vehicle.customerName ?? "no owner on file"}</div>}
      </div>
      <div className="st-grid-2">
        <div className="g-form-group"><label className="g-label" htmlFor="ci-type">Arrived as</label>
          <select id="ci-type" className="g-select" value={f.arrival_type} onChange={e => setF({ ...f, arrival_type: e.target.value })}>
            <option value="walk_in">Walk-in</option><option value="booking">Booking</option><option value="tow">Tow-in</option><option value="fleet_requisition">Fleet requisition</option></select></div>
        <div className="g-form-group"><label className="g-label" htmlFor="ci-size">Size</label>
          <select id="ci-size" className="g-select" value={f.size_class} onChange={e => setF({ ...f, size_class: e.target.value })}>
            <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large / SUV</option><option value="heavy">Heavy</option></select></div>
      </div>
      <div className="g-form-group"><label className="g-label" htmlFor="ci-space">Place in</label>
        <select id="ci-space" className="g-select" value={f.space_id} onChange={e => setF({ ...f, space_id: e.target.value })}>
          <option value="">Not yet placed</option>{free.map(s => <option key={s.id} value={s.id}>{s.code} · {TYPE_LABEL[s.space_type]} · up to {s.size_class}</option>)}</select></div>
      <div className="st-grid-2">
        <div className="g-form-group"><label className="g-label" htmlFor="ci-keys">Keys held by</label><input id="ci-keys" className="g-input" value={f.keys_holder} onChange={e => setF({ ...f, keys_holder: e.target.value })} /></div>
        <div className="g-form-group"><label className="g-label" htmlFor="ci-tag">Key tag</label><input id="ci-tag" className="g-input" value={f.key_tag} onChange={e => setF({ ...f, key_tag: e.target.value })} /></div>
        <div className="g-form-group"><label className="g-label" htmlFor="ci-dn">Driver</label><input id="ci-dn" className="g-input" value={f.driver_name} onChange={e => setF({ ...f, driver_name: e.target.value })} /></div>
        <div className="g-form-group"><label className="g-label" htmlFor="ci-dp">Driver phone</label><input id="ci-dp" className="g-input" inputMode="tel" value={f.driver_phone} onChange={e => setF({ ...f, driver_phone: e.target.value })} /></div>
      </div>
      <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, cursor: "pointer" }}>
        <input type="checkbox" checked={f.ack} onChange={e => setF({ ...f, ack: e.target.checked })} style={{ width: 22, height: 22 }} /> Driver handed over the vehicle and keys
      </label>
      <button type="button" className="g-btn g-btn-primary" style={{ width: "100%", marginTop: 8 }} disabled={busy} onClick={submit}>{busy ? "Checking in…" : "Check in"}</button>
      <p className="g-td-sm" style={{ marginBottom: 0 }}>Add arrival photos on the visit page.</p>
    </section>
  )
}
