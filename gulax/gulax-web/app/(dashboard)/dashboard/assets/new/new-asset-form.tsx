"use client"

/**
 * Add equipment — a step-by-step wizard on one screen.
 *
 *   1 Type       what it is (the workspace's enabled industries + "Other equipment")
 *   2 Details    name, make/model/year and the type's own identifiers (plate, tail number, unit serial…)
 *   3 Specs      only the facts that matter for that type (skipped when the type has none)
 *   4 Where      the type's own wording for where it lives (site & room, mooring, hangar, depot…)
 *   5 Start      when it was taken on, its meter in the type's units, and a review before saving
 *
 * Every step after the first follows the chosen type (lib/equipment-types.ts).
 */
import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, ArrowRight, Battery, Bike, Box, Car, Check, Gauge, Plane, Save, ShieldCheck, Ship, Snowflake, Tractor, Truck, Wind, Zap, Anchor,
} from "lucide-react"
import { METER_NAME, equipmentType, type EquipmentType, type MeterUnit } from "@/lib/equipment-types"
import { POPULAR_MAKES, POPULAR_MODELS } from "@/lib/car-data"
import "./asset-wizard.css"

type V = {
  id: string; label: string; plate: string; name: string; make: string; model: string; year: number | null; vin: string | null
  customerId: string | null; mileage: number | null
}
/** An industry this workspace has enabled (key + the name the workspace gave it). */
export type EnabledIndustry = { key: string; name: string }

const ICON: Record<string, ReactNode> = {
  cars: <Car size={26} />, motorcycles: <Bike size={26} />, bajaj: <Car size={26} />, trucks_trailers: <Truck size={26} />,
  ac: <Snowflake size={26} />, generators: <Zap size={26} />, marine: <Anchor size={26} />, ships: <Ship size={26} />,
  aviation: <Plane size={26} />, compressors: <Wind size={26} />, mining_construction_ag: <Tractor size={26} />, ev_storage: <Battery size={26} />,
}

const STEPS = [
  { id: "type", label: "Type" },
  { id: "details", label: "Details" },
  { id: "specs", label: "Specifications" },
  { id: "where", label: "Where & who" },
  { id: "start", label: "Start & review" },
] as const
type StepId = (typeof STEPS)[number]["id"]

export function NewAssetForm({ branches, vehicles, customers, industries, preselectVehicle, preselectType }: {
  branches: { id: string; name: string }[]; vehicles: V[]; customers: { id: string; name: string }[]
  industries: EnabledIndustry[]; preselectVehicle: string | null; preselectType: string | null
}) {
  const router = useRouter()
  const pre = vehicles.find(v => v.id === preselectVehicle)

  // The picker: enabled industries in the workspace's own words, plus "Other equipment" always.
  const choices = useMemo(() => {
    const seen = new Set<string>()
    const list: { type: EquipmentType; name: string }[] = []
    for (const i of industries) {
      const t = equipmentType(i.key)
      const k = t.key === "custom" ? `custom:${i.key}` : t.key
      if (seen.has(k)) continue
      seen.add(k)
      list.push({ type: t.key === "custom" ? { ...t, key: i.key, singular: i.name, label: i.name } : t, name: t.key === "custom" ? i.name : t.label })
    }
    if (!list.some(c => c.type.key === "custom")) list.push({ type: equipmentType("custom"), name: "Other equipment" })
    // Starting a service record for a customer vehicle preselects Car, so it must be offered.
    if (preselectVehicle && !list.some(c => c.type.key === "cars")) list.unshift({ type: equipmentType("cars"), name: equipmentType("cars").label })
    return list
  }, [industries, preselectVehicle])

  const initialKey = pre ? "cars" : (preselectType && choices.some(c => c.type.key === preselectType) ? preselectType : null)
  const [typeKey, setTypeKey] = useState<string | null>(initialKey)
  const type = choices.find(c => c.type.key === typeKey)?.type ?? null
  const [step, setStep] = useState<StepId>(initialKey ? "details" : "type")

  const [f, setF] = useState({
    name: pre?.name ?? "", make: pre?.make ?? "", model: pre?.model ?? "", model_year: pre?.year ? String(pre.year) : "", permanent_code: "",
    vehicle_id: pre?.id ?? "", owner_customer_id: pre?.customerId ?? "", registration_or_hull: pre?.plate ?? "", serial_or_vin: pre?.vin ?? "",
    custodian_name: "", ministry_agency: "", branch_id: branches[0]?.id ?? "", station_name: "", cost_centre: "",
    meter_type: (pre ? "km" : "") as MeterUnit | "", acquired_on: new Date().toISOString().slice(0, 10),
    acquired_meter: pre?.mileage != null ? String(pre.mileage) : "0", acquisition_cost: "",
  })
  const [specs, setSpecs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const set = (k: keyof typeof f, v: string) => setF(prev => ({ ...prev, [k]: v }))

  const isRoad = type ? ["car", "truck", "motorcycle", "bus", "trailer"].includes(type.assetClass) : false
  // Types without spec fields skip that step.
  const steps = STEPS.filter(s => s.id !== "specs" || (type?.specs.length ?? 0) > 0)
  const idx = steps.findIndex(s => s.id === step)

  function choose(t: EquipmentType) {
    if (t.key !== typeKey) {
      setSpecs({})
      setF(prev => ({ ...prev, meter_type: t.meters[0], ...(t.assetClass === "car" ? {} : { vehicle_id: "" }) }))
    }
    setTypeKey(t.key)
    setError("")
    setStep("details")
  }

  /** Linking a customer vehicle fills in what it already knows (name, make, model, year, plate, VIN, owner, mileage). */
  function pickVehicle(id: string) {
    const v = vehicles.find(x => x.id === id)
    setF(prev => ({
      ...prev, vehicle_id: id,
      ...(v ? {
        name: prev.name || v.name, make: v.make || prev.make, model: v.model || prev.model, model_year: v.year ? String(v.year) : prev.model_year,
        registration_or_hull: v.plate, serial_or_vin: v.vin ?? prev.serial_or_vin, owner_customer_id: prev.owner_customer_id || v.customerId || "",
        acquired_meter: v.mileage != null ? String(v.mileage) : prev.acquired_meter,
      } : {}),
    }))
  }

  /** What must be right before leaving a step. */
  function check(s: StepId): string {
    if (!type) return "Choose what you are registering"
    if (s === "details") {
      if (f.name.trim().length < 2) return `Give the ${type.singular.toLowerCase()} a name`
      const yr = f.model_year.trim()
      if (yr && !(/^\d{4}$/.test(yr) && Number(yr) >= 1900 && Number(yr) <= 2100)) return "Enter the year as four digits, e.g. 2019"
    }
    if (s === "specs") {
      for (const field of type.specs) {
        const raw = (specs[field.key] ?? "").trim()
        if (raw && field.kind === "number" && !(Number(raw.replace(/,/g, "")) >= 0)) return `${field.label} must be a number`
      }
    }
    if (s === "start") {
      if (!f.meter_type) return "Choose how it is metered"
      const meter = Number(f.acquired_meter || 0)
      if (!Number.isFinite(meter) || meter < 0) return "The meter reading must be a number"
      if (f.acquisition_cost && !(Number(f.acquisition_cost) > 0)) return "The cost must be a positive number, or left blank"
    }
    return ""
  }

  function go(to: StepId) {
    const target = steps.findIndex(s => s.id === to)
    // Going forward checks every step in between; going back never blocks.
    for (let i = idx; i < target; i++) {
      const problem = check(steps[i].id)
      if (problem) { setError(problem); setStep(steps[i].id); return }
    }
    setError("")
    setStep(to)
  }

  async function save() {
    for (const s of steps) { const problem = check(s.id); if (problem) { setError(problem); setStep(s.id); return } }
    if (!type) return
    const specOut: Record<string, string | number> = {}
    for (const field of type.specs) {
      const raw = (specs[field.key] ?? "").trim()
      if (raw) specOut[field.key] = field.kind === "number" ? Number(raw.replace(/,/g, "")) : raw
    }
    setBusy(true); setError("")
    const res = await fetch("/api/assets", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        asset_class: type.assetClass, industry_key: type.key, name: f.name.trim(), permanent_code: f.permanent_code.trim() || null,
        make: f.make.trim() || null, model: f.model.trim() || null, model_year: f.model_year ? Number(f.model_year) : null, specs: specOut,
        vehicle_id: f.vehicle_id || null, owner_customer_id: f.owner_customer_id || null,
        registration_or_hull: f.registration_or_hull.trim() || null, serial_or_vin: f.serial_or_vin.trim() || null,
        custodian_name: f.custodian_name.trim() || null, ministry_agency: f.ministry_agency.trim() || null, branch_id: f.branch_id || null,
        station_name: f.station_name.trim() || null, cost_centre: f.cost_centre.trim() || null, meter_type: f.meter_type,
        acquired_on: f.acquired_on || null, acquired_meter: Number(f.acquired_meter || 0), acquisition_cost: f.acquisition_cost ? Number(f.acquisition_cost) : undefined,
      }),
    }).catch(() => null)
    const d = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) return setError(d?.error ?? d?.details?.[0]?.message ?? "Couldn't save")
    // Opened from a new job card: carry on with that job.
    const backToJob = new URLSearchParams(window.location.search).get("then") === "job"
    router.push(backToJob ? `/dashboard/jobcards/new?assetId=${d.asset.id}` : `/dashboard/assets/${d.asset.id}`)
  }

  const input = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="g-form-group"><label className="g-label" htmlFor={`na-${k}`}>{label}</label>
      <input id={`na-${k}`} className="g-input" value={f[k]} onChange={e => set(k, e.target.value)} {...extra} /></div>
  )

  const owner = customers.find(c => c.id === f.owner_customer_id)?.name ?? "This workspace"
  const branch = branches.find(b => b.id === f.branch_id)?.name ?? "—"
  const meterName = f.meter_type ? METER_NAME[f.meter_type as MeterUnit] : "—"

  return (
    <section className="g-card aw" aria-label="Add equipment">
      {/* ── Steps strip ─────────────────────────────────────────────── */}
      <ol className="aw-steps">
        {steps.map((s, i) => {
          const done = i < idx
          const reachable = i <= idx || (type !== null && i === idx + 1)
          return (
            <li key={s.id} className={`aw-step${s.id === step ? " is-on" : done ? " is-done" : ""}`} aria-current={s.id === step ? "step" : undefined}>
              <button type="button" onClick={() => go(s.id)} disabled={!reachable || (s.id !== "type" && !type)}>
                <span className="aw-step-no">{done ? <Check size={12} /> : i + 1}</span>
                <span className="aw-step-label">{s.label}</span>
                {s.id === "type" && type && <span className="aw-step-sub">{type.label}</span>}
              </button>
            </li>
          )
        })}
      </ol>

      {/* ── Step body ───────────────────────────────────────────────── */}
      <div className="aw-body">
        {step === "type" && (
          <>
            <div className="aw-head"><h2>What are you registering?</h2><p>The next steps ask only for what matters for that kind of equipment.</p></div>
            <div className="aw-types" role="radiogroup" aria-label="Equipment type">
              {choices.map(c => {
                const on = typeKey === c.type.key
                return (
                  <button key={c.type.key} type="button" role="radio" aria-checked={on} className={`aw-type${on ? " is-on" : ""}`} onClick={() => choose(c.type)}>
                    <span className="aw-type-ic">{ICON[c.type.key] ?? <Box size={26} />}</span>
                    <span className="aw-type-name">{c.name}</span>
                    <span className="aw-type-meta"><Gauge size={12} /> {c.type.meters.map(m => METER_NAME[m].toLowerCase()).join(" / ")}</span>
                    {c.type.qualification && <span className="aw-type-meta"><ShieldCheck size={12} /> {c.type.qualification}</span>}
                    {on && <span className="aw-type-tick"><Check size={14} /></span>}
                  </button>
                )
              })}
            </div>
            {industries.length === 0 && (
              <p className="aw-note">Only “Other equipment” is offered because no industries are enabled. Enable the ones you work in under <Link href="/dashboard/industries">Industries</Link>.</p>
            )}
          </>
        )}

        {step === "details" && type && (
          <>
            <div className="aw-head"><h2>The {type.singular.toLowerCase()}</h2><p>What it is and how it is identified.</p></div>
            {type.customerVehicleFlow && (
              <p className="aw-note">Servicing a customer&apos;s {type.singular.toLowerCase()}? Add it under <Link href="/dashboard/vehicles/new">Customer Vehicles</Link> instead. Register it here when it is your own fleet, or to track its lifetime cost.</p>
            )}
            <div className="aw-grid">
              {type.assetClass === "car" && vehicles.length > 0 && (
                <div className="g-form-group aw-full"><label className="g-label" htmlFor="na-veh">Link a customer vehicle (optional)</label>
                  <select id="na-veh" className="g-select" value={f.vehicle_id} onChange={e => pickVehicle(e.target.value)}>
                    <option value="">Not linked</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
                  <p className="g-td-sm" style={{ margin: "6px 0 0" }}>Fills in the details below and pulls its workshop invoices into lifetime cost.</p></div>
              )}
              {input("name", "Name", { placeholder: type.namePlaceholder, autoFocus: true })}
              {input("permanent_code", "Code (optional)", { placeholder: "Leave blank for AST-00001…" })}
              {input("make", isRoad || type.key === "aviation" ? "Make" : "Make / brand", { placeholder: type.makePlaceholder, list: isRoad ? "aw-makes-list" : undefined })}
              {input("model", "Model", { placeholder: type.modelPlaceholder, list: isRoad && f.make ? "aw-models-list" : undefined })}
              {isRoad && (
                <>
                  <datalist id="aw-makes-list">
                    {POPULAR_MAKES.map((m) => <option key={m} value={m} />)}
                  </datalist>
                  <datalist id="aw-models-list">
                    {(POPULAR_MODELS[f.make] ?? []).map((m) => <option key={m} value={m} />)}
                  </datalist>
                </>
              )}
              {input("model_year", "Year (optional)", { inputMode: "numeric", placeholder: "e.g. 2019" })}
              {input("registration_or_hull", type.identifierLabel)}
              {input("serial_or_vin", type.secondIdentifierLabel ?? "Serial no. (optional)")}
            </div>
          </>
        )}

        {step === "specs" && type && (
          <>
            <div className="aw-head"><h2>Specifications</h2><p>What a technician needs to know about this {type.singular.toLowerCase()}. Leave anything you don&apos;t know.</p></div>
            <div className="aw-grid">
              {type.specs.map(field => (
                <div key={field.key} className="g-form-group">
                  <label className="g-label" htmlFor={`na-spec-${field.key}`}>{field.label}{field.unit ? ` (${field.unit})` : ""}</label>
                  {field.kind === "select" ? (
                    <select id={`na-spec-${field.key}`} className="g-select" value={specs[field.key] ?? ""} onChange={e => setSpecs(s => ({ ...s, [field.key]: e.target.value }))}>
                      <option value="">Not recorded</option>
                      {field.options!.map(o => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input id={`na-spec-${field.key}`} className="g-input" value={specs[field.key] ?? ""} placeholder={field.placeholder}
                      inputMode={field.kind === "number" ? "decimal" : undefined} onChange={e => setSpecs(s => ({ ...s, [field.key]: e.target.value }))} />
                  )}
                </div>
              ))}
            </div>
            {type.readings.length > 0 && <p className="aw-note">At each service the technician records: {type.readings.join(", ")}.</p>}
          </>
        )}

        {step === "where" && type && (
          <>
            <div className="aw-head"><h2>Where it is and who has it</h2><p>Used for reminders, bookings and its service record.</p></div>
            <div className="aw-grid">
              <div className="g-form-group"><label className="g-label" htmlFor="na-owner">Owner</label>
                <select id="na-owner" className="g-select" value={f.owner_customer_id} onChange={e => set("owner_customer_id", e.target.value)}>
                  <option value="">This workspace</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              {input("station_name", type.locationLabel, { placeholder: type.locationPlaceholder })}
              {input("custodian_name", isRoad ? "Driver / custodian" : "Contact on site (optional)")}
              <div className="g-form-group"><label className="g-label" htmlFor="na-br">Branch</label>
                <select id="na-br" className="g-select" value={f.branch_id} onChange={e => set("branch_id", e.target.value)}>
                  <option value="">None</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
              {input("ministry_agency", "Department (optional)")}
              {input("cost_centre", "Cost centre (optional)")}
            </div>
          </>
        )}

        {step === "start" && type && (
          <div className="aw-split">
            <div>
              <div className="aw-head"><h2>When you took it on</h2><p>Its meter and cost then are where its lifetime cost starts.</p></div>
              <div className="aw-grid">
                {input("acquired_on", "Date", { type: "date" })}
                {type.meters.length > 1 ? (
                  <div className="g-form-group"><label className="g-label" htmlFor="na-mt">Metered in</label>
                    <select id="na-mt" className="g-select" value={f.meter_type} onChange={e => set("meter_type", e.target.value)}>
                      {type.meters.map(m => <option key={m} value={m}>{METER_NAME[m]}</option>)}</select></div>
                ) : (
                  <div className="g-form-group"><span className="g-label">Metered in</span>
                    <div className="g-input aw-static">{METER_NAME[type.meters[0]]}</div></div>
                )}
                {input("acquired_meter", `Reading then (${f.meter_type ? METER_NAME[f.meter_type as MeterUnit].toLowerCase() : "meter"})`, { inputMode: "decimal" })}
                {input("acquisition_cost", "Cost (optional)", { inputMode: "decimal" })}
              </div>
            </div>
            <aside className="aw-review" aria-label="Review">
              <div className="aw-review-head"><span className="aw-type-ic is-sm">{ICON[type.key] ?? <Box size={18} />}</span><div><strong>{f.name || "Unnamed"}</strong><small>{type.label}</small></div></div>
              <dl>
                <div><dt>Make / model</dt><dd>{[f.make, f.model, f.model_year].filter(Boolean).join(" ") || "—"}</dd></div>
                <div><dt>{type.identifierLabel}</dt><dd>{f.registration_or_hull || "—"}</dd></div>
                {type.specs.filter(s => specs[s.key]).slice(0, 4).map(s => <div key={s.key}><dt>{s.label}</dt><dd>{specs[s.key]}{s.unit ? ` ${s.unit}` : ""}</dd></div>)}
                <div><dt>Owner</dt><dd>{owner}</dd></div>
                <div><dt>{type.locationLabel}</dt><dd>{f.station_name || "—"}</dd></div>
                <div><dt>Branch</dt><dd>{branch}</dd></div>
                <div><dt>Meter</dt><dd>{f.acquired_meter || 0} {meterName.toLowerCase()}</dd></div>
              </dl>
              {type.qualification && <p className="aw-note" style={{ margin: 0 }}><ShieldCheck size={13} /> Serviced by a {type.qualification.toLowerCase()}.</p>}
            </aside>
          </div>
        )}
      </div>

      {/* ── Footer ──────────────────────────────────────────────────── */}
      <footer className="aw-foot">
        {error ? <p role="alert" className="aw-err">{error}</p> : <span className="aw-pos">Step {idx + 1} of {steps.length}</span>}
        <div className="aw-foot-acts">
          {idx > 0 && <button type="button" className="g-btn g-btn-outline" onClick={() => go(steps[idx - 1].id)}><ArrowLeft size={15} /> Back</button>}
          {step === "start" ? (
            <button type="button" className="g-btn g-btn-primary" onClick={save} disabled={busy}><Save size={15} /> {busy ? "Saving…" : `Add ${type?.singular.toLowerCase() ?? "equipment"}`}</button>
          ) : step !== "type" ? (
            <button type="button" className="g-btn g-btn-primary" onClick={() => go(steps[idx + 1].id)}>Next: {steps[idx + 1]?.label} <ArrowRight size={15} /></button>
          ) : null}
        </div>
      </footer>
    </section>
  )
}
