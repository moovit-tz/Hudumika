"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Car, KeyRound, LogIn, AlertTriangle, Clock, Search, Lock } from "lucide-react"
import type { Board, Space } from "@/lib/data/yard"

const TYPE_LABEL: Record<string, string> = {
  parking: "Parking", wash_lane: "Wash lanes", reception: "Reception", inspection: "Inspection", workshop_bay: "Workshop bays", secure_storage: "Secure storage", collection: "Collection",
}
type VehicleHit = { id: string; plate: string; make: string; model: string; customerName: string | null }

export function YardBoard({ branchId, board, spaces }: { branchId: string; board: Board; spaces: Space[] }) {
  const router = useRouter()
  const [q, setQ] = useState("")
  const [checkin, setCheckin] = useState(false)
  const zones = useMemo(() => {
    const m = new Map<string, Space[]>()
    for (const s of spaces) m.set(s.zone, [...(m.get(s.zone) ?? []), s])
    return [...m.entries()]
  }, [spaces])
  const onSite = board.on_site.filter(v => !q.trim() || [v.registration, v.visit_number, v.customer_name ?? ""].some(x => x.toLowerCase().includes(q.trim().toLowerCase())))

  // Keep the board current while it is on screen.
  useEffect(() => { const t = setInterval(() => router.refresh(), 30_000); return () => clearInterval(t) }, [router])

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="bld-kpi-grid">
        {board.occupancy.map(o => (
          <div key={o.space_type} className="bld-kpi-card">
            <div className="bld-kpi-head">{TYPE_LABEL[o.space_type] ?? o.space_type}</div>
            <div className="bld-kpi-val">{o.occupied}<span style={{ fontSize: 15, color: "var(--g-text-muted)" }}> / {o.total}</span></div>
            <div className="bld-usage-track" aria-hidden="true"><div className="bld-usage-fill" style={{ width: `${o.total ? Math.round((o.occupied / o.total) * 100) : 0}%` }} /></div>
            <div className="bld-kpi-foot">{o.total - o.occupied - o.blocked - o.reserved} free{o.reserved ? ` · ${o.reserved} reserved` : ""}{o.blocked ? ` · ${o.blocked} blocked` : ""}</div>
          </div>
        ))}
        {board.occupancy.length === 0 && <div className="bld-kpi-card"><div className="bld-kpi-head">No spaces yet</div><div className="bld-kpi-foot">A manager adds bays and lanes in Setup.</div></div>}
      </div>

      {(board.overstays.length > 0 || board.uncollected.length > 0) && (
        <div className="g-alert" role="status" style={{ background: "var(--st-amber-bg)", color: "var(--st-amber)" }}>
          <AlertTriangle size={15} style={{ verticalAlign: "-2px" }} /> {board.overstays.length} on site over 24 h · {board.uncollected.length} ready but not collected
        </div>
      )}

      <div className="est-grid">
        <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
          <section className="g-card" aria-labelledby="yd-plan">
            <div className="g-card-header"><h2 id="yd-plan">Plan</h2><span className="g-td-sm">Tap an occupied space to open its visit</span></div>
            {zones.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>No spaces at this branch.</p> : zones.map(([zone, ss]) => (
              <div key={zone} style={{ marginBottom: 14 }}>
                <div className="st-subsec st-mb12">{zone}</div>
                <div className="yd-grid">
                  {ss.map(s => {
                    const state = !s.active || s.blocked_reason ? "blocked" : s.occupant ? "occupied" : s.reserved_for ? "reserved" : "free"
                    const body = (
                      <>
                        <span className="yd-code">{s.code}</span>
                        <span className="yd-type">{TYPE_LABEL[s.space_type] ?? s.space_type}</span>
                        <span className="yd-who">{state === "occupied" ? s.occupant : state === "reserved" ? `Reserved: ${s.reserved_for}` : state === "blocked" ? (s.blocked_reason ?? "Closed") : `Free · ${s.size_class}`}</span>
                      </>
                    )
                    return s.visit_id
                      ? <Link key={s.id} href={`/dashboard/yard/visits/${s.visit_id}`} className={`yd-tile is-${state}`} aria-label={`${s.code}: ${s.occupant}`}>{body}</Link>
                      : <div key={s.id} className={`yd-tile is-${state}`} aria-label={`${s.code}: ${state}`}>{body}</div>
                  })}
                </div>
              </div>
            ))}
          </section>

          <section className="g-card" style={{ padding: 0 }} aria-labelledby="yd-onsite">
            <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="yd-onsite">On site</h2><span className="g-td-muted">{board.on_site.length}</span></div>
            <div style={{ padding: "0 20px", position: "relative" }}>
              <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 32, top: 14, color: "var(--g-text-muted)" }} />
              <input className="g-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Registration, visit or customer" aria-label="Find a vehicle on site" style={{ paddingLeft: 34 }} />
            </div>
            {onSite.length === 0 ? <p className="g-td-muted" style={{ padding: "12px 20px 18px", margin: 0 }}>{board.on_site.length ? "No match." : "No vehicles on site."}</p> : (
              <div className="g-table-wrap"><table className="g-table">
                <thead><tr><th>Vehicle</th><th>Where</th><th>Next</th><th>Keys</th><th>On site</th></tr></thead>
                <tbody>{onSite.map(v => (
                  <tr key={v.id}>
                    <td><Link href={`/dashboard/yard/visits/${v.id}`} className="g-link">{v.registration}</Link><div className="g-td-sm">{v.customer_name ?? "—"} · {v.visit_number}</div></td>
                    <td>{v.space_code ?? <span className="g-td-muted">Not placed</span>}</td>
                    <td>{v.open_holds ? <span className="g-badge g-badge-red"><Lock size={12} /> On hold</span> : v.status === "ready_collection" ? <span className="g-badge g-badge-green">Ready</span> : <span className="g-td-sm">{v.next_action ?? "—"}</span>}</td>
                    <td className="g-td-sm"><KeyRound size={12} style={{ verticalAlign: "-1px" }} /> {v.keys_holder ?? "—"}</td>
                    <td className="g-td-sm">{v.hours_on_site < 1 ? "< 1 h" : `${v.hours_on_site} h`}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </section>
        </div>

        <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <button type="button" className="g-btn g-btn-primary g-btn-lg" onClick={() => setCheckin(v => !v)} aria-expanded={checkin}><LogIn size={16} /> Check a vehicle in</button>
          {checkin && <CheckIn branchId={branchId} spaces={spaces} />}
          <section className="g-card" aria-labelledby="yd-arr">
            <div className="g-card-header"><h2 id="yd-arr">Expected</h2><span className="g-td-muted">{board.arrivals.length}</span></div>
            {board.arrivals.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>No bookings due.</p> : (
              <div className="ins-detail-rows">{board.arrivals.map(a => (
                <Link key={a.id} href={`/dashboard/yard/visits/${a.id}`} className="ins-dr" style={{ textDecoration: "none", color: "inherit" }}>
                  <span className="ins-dr-k"><Car size={12} /> {a.registration} · {a.customer_name ?? a.arrival_type}</span>
                  <span className="ins-dr-v">{a.expected_at ? new Date(a.expected_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "today"}</span>
                </Link>))}</div>
            )}
          </section>
          <section className="g-card" aria-labelledby="yd-wash">
            <div className="g-card-header"><h2 id="yd-wash">Washes today</h2><span className="g-td-muted">{board.washes_today.length}</span></div>
            {board.washes_today.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>None booked.</p> : (
              <div className="ins-detail-rows">{board.washes_today.map(w => (
                <div key={w.id} className="ins-dr"><span className="ins-dr-k"><Clock size={12} /> {new Date(w.starts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · {w.lane}</span>
                  <span className="ins-dr-v">{w.registration} · {w.status.replace("_", " ")}</span></div>))}</div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}

function CheckIn({ branchId, spaces }: { branchId: string; spaces: Space[] }) {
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
