"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"

type V = { id: string; label: string; plate: string; name: string; customerId: string | null; mileage: number | null }
const CLASSES: [string, string][] = [
  ["car", "Car / light vehicle"], ["motorcycle", "Motorcycle"], ["truck", "Truck"], ["bus", "Bus"], ["trailer", "Trailer"], ["plant", "Plant / earthmoving"],
  ["generator", "Generator"], ["marine", "Boat / marine"], ["aircraft", "Aircraft"], ["agricultural", "Agricultural"], ["other", "Other"],
]
const METERS: [string, string][] = [["km", "Kilometres"], ["miles", "Miles"], ["engine_hours", "Engine hours"], ["hydraulic_hours", "Hydraulic hours"], ["flight_hours", "Flight hours"], ["cycles", "Cycles"]]
const ROAD = ["car", "motorcycle", "truck", "bus", "trailer"]

export function NewAssetForm({ branches, vehicles, customers, preselectVehicle }: {
  branches: { id: string; name: string }[]; vehicles: V[]; customers: { id: string; name: string }[]; preselectVehicle: string | null
}) {
  const router = useRouter()
  const pre = vehicles.find(v => v.id === preselectVehicle)
  const [f, setF] = useState({
    asset_class: "car", name: pre?.name ?? "", permanent_code: "", vehicle_id: pre?.id ?? "", owner_customer_id: pre?.customerId ?? "",
    registration_or_hull: pre?.plate ?? "", serial_or_vin: "", custodian_name: "", ministry_agency: "", branch_id: branches[0]?.id ?? "",
    station_name: "", cost_centre: "", meter_type: "km", acquired_on: new Date().toISOString().slice(0, 10),
    acquired_meter: pre?.mileage != null ? String(pre.mileage) : "0", acquisition_cost: "",
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const set = (k: keyof typeof f, v: string) => setF(prev => ({ ...prev, [k]: v }))

  function pickVehicle(id: string) {
    const v = vehicles.find(x => x.id === id)
    setF(prev => ({ ...prev, vehicle_id: id, ...(v ? { name: prev.name || v.name, registration_or_hull: v.plate, owner_customer_id: prev.owner_customer_id || v.customerId || "", acquired_meter: v.mileage != null ? String(v.mileage) : prev.acquired_meter } : {}) }))
  }

  async function save() {
    setError("")
    if (f.name.trim().length < 2) return setError("Give the asset a name")
    const meter = Number(f.acquired_meter || 0)
    if (!Number.isFinite(meter) || meter < 0) return setError("The meter must be a number")
    const cost = f.acquisition_cost ? Number(f.acquisition_cost) : undefined
    if (cost !== undefined && !(cost > 0)) return setError("The acquisition cost must be a positive number, or left blank")
    setBusy(true)
    const res = await fetch("/api/assets", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        asset_class: f.asset_class, name: f.name.trim(), permanent_code: f.permanent_code.trim() || null, vehicle_id: f.vehicle_id || null,
        owner_customer_id: f.owner_customer_id || null, registration_or_hull: f.registration_or_hull.trim() || null, serial_or_vin: f.serial_or_vin.trim() || null,
        custodian_name: f.custodian_name.trim() || null, ministry_agency: f.ministry_agency.trim() || null, branch_id: f.branch_id || null,
        station_name: f.station_name.trim() || null, cost_centre: f.cost_centre.trim() || null, meter_type: f.meter_type,
        acquired_on: f.acquired_on || null, acquired_meter: meter, acquisition_cost: cost,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return setError(d.error ?? d.details?.[0]?.message ?? "Couldn't save")
    router.push(`/dashboard/assets/${d.asset.id}`)
  }

  const input = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="g-form-group"><label className="g-label" htmlFor={`na-${k}`}>{label}</label>
      <input id={`na-${k}`} className="g-input" value={f[k]} onChange={e => set(k, e.target.value)} {...extra} /></div>
  )

  return (
    <div className="est-grid">
      <section className="g-card" aria-labelledby="na-what">
        <div className="g-card-header"><h2 id="na-what">The asset</h2></div>
        <div className="st-grid-2">
          <div className="g-form-group"><label className="g-label" htmlFor="na-class">Class</label>
            <select id="na-class" className="g-select" value={f.asset_class} onChange={e => { set("asset_class", e.target.value); set("meter_type", ROAD.includes(e.target.value) ? "km" : e.target.value === "aircraft" ? "flight_hours" : "engine_hours") }}>
              {CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          {ROAD.includes(f.asset_class) && (
            <div className="g-form-group"><label className="g-label" htmlFor="na-veh">Workshop vehicle (optional)</label>
              <select id="na-veh" className="g-select" value={f.vehicle_id} onChange={e => pickVehicle(e.target.value)}>
                <option value="">Not linked</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
              <p className="g-td-sm" style={{ margin: "6px 0 0" }}>Linking pulls its workshop invoices into lifetime cost.</p></div>
          )}
          {input("name", "Name", { placeholder: "e.g. Isuzu FVZ tipper" })}
          {input("permanent_code", "Permanent code (optional)", { placeholder: "Leave blank for AST-00001…" })}
          {input("registration_or_hull", ROAD.includes(f.asset_class) ? "Registration" : "Registration / hull / tail no.")}
          {input("serial_or_vin", "VIN / serial")}
        </div>
      </section>

      <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <section className="g-card" aria-labelledby="na-who">
          <div className="g-card-header"><h2 id="na-who">Who has it</h2></div>
          {error && <p role="alert" style={{ color: "var(--st-red)", marginTop: 0 }}>{error}</p>}
          <div className="g-form-group"><label className="g-label" htmlFor="na-owner">Owner (customer)</label>
            <select id="na-owner" className="g-select" value={f.owner_customer_id} onChange={e => set("owner_customer_id", e.target.value)}>
              <option value="">This workspace</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          {input("custodian_name", "Custodian / driver")}
          {input("ministry_agency", "Ministry, agency or department (optional)")}
          <div className="g-form-group"><label className="g-label" htmlFor="na-br">Branch</label>
            <select id="na-br" className="g-select" value={f.branch_id} onChange={e => set("branch_id", e.target.value)}>
              <option value="">None</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div className="st-grid-2">{input("station_name", "Station (optional)")}{input("cost_centre", "Cost centre (optional)")}</div>
        </section>
        <section className="g-card" aria-labelledby="na-start">
          <div className="g-card-header"><h2 id="na-start">When you took it on</h2></div>
          <div className="st-grid-2">
            {input("acquired_on", "Date", { type: "date" })}
            <div className="g-form-group"><label className="g-label" htmlFor="na-mt">Meter</label>
              <select id="na-mt" className="g-select" value={f.meter_type} onChange={e => set("meter_type", e.target.value)}>{METERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            {input("acquired_meter", "Meter reading then", { inputMode: "decimal" })}
            {input("acquisition_cost", "Cost (optional)", { inputMode: "decimal" })}
          </div>
          <button type="button" className="g-btn g-btn-primary" style={{ width: "100%" }} disabled={busy} onClick={save}><Save size={15} /> {busy ? "Saving…" : "Add and open service record"}</button>
        </section>
      </aside>
    </div>
  )
}
