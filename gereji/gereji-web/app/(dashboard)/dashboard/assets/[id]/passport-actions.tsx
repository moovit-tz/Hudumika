"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Fuel, Gauge, UserRoundCog, ClipboardCheck, Cpu, Coins, Archive, X } from "lucide-react"

type Opt = { id: string; name: string }
type Current = { custodian_name: string; registration_or_hull: string; owner_customer_id: string; branch_id: string; status: string }
type Action = "fuel" | "meter" | "custody" | "event" | "component" | "cost" | "dispose"

const COST_CATEGORIES: [string, string][] = [
  ["parts", "Parts"], ["tyres", "Tyres"], ["labour", "Labour"], ["lubricants", "Lubricants"], ["subcontract", "Subcontract"], ["hire", "Hire"],
  ["insurance", "Insurance"], ["licence", "Licence"], ["interest", "Interest"], ["fuel", "Fuel (not logged as a fill)"], ["acquisition", "Acquisition"],
  ["recovery", "Recovery (money back)"], ["deposit", "Deposit (not a cost)"], ["loan_principal", "Loan principal (not a cost)"],
]
const today = () => new Date().toISOString().slice(0, 10)
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) }

async function send(path: string, body: unknown, method = "POST") {
  const r = await fetch(`/api/assets/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  return r.ok ? null : (d.error ?? d.details?.[0]?.message ?? "Couldn't save")
}

export function PassportActions({ assetId, manager, meterType, unit, currentMeter, lastFuelMeter, current, branches, customers, currency }: {
  assetId: string; manager: boolean; meterType: string; unit: string; currentMeter: number; lastFuelMeter: number | null
  current: Current; branches: Opt[]; customers: Opt[]; currency: string
}) {
  const router = useRouter()
  const [action, setAction] = useState<Action>("fuel")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const road = meterType === "km" || meterType === "miles"
  const [fuel, setFuel] = useState({ logged_at: nowLocal(), meter_reading: String(currentMeter), litres: "", unit_price: "", full_tank: true, operating_hours_delta: "", external_ref: "" })
  const [meter, setMeter] = useState({ reading: "", replacement: false, old_meter_final: String(currentMeter), note: "" })
  const [cust, setCust] = useState({ ...current, note: "" })
  const [ev, setEv] = useState({ event_type: "inspection", notes: "", evidence_ref: "", effective_at: today() })
  const [comp, setComp] = useState({ component_name: "", serial_number: "", position_code: "", installed_at: today(), hours_since_new: "", life_limit_hours: "" })
  const [cost, setCost] = useState({ cost_date: today(), category: "parts", amount: "", currency, fx_rate: "", notes: "" })
  const [disp, setDisp] = useState({ disposed_on: today(), reason: "", proceeds: "", final_meter: "" })

  async function run(path: string, body: unknown, done: string, method = "POST") {
    setBusy(true); setMsg(null)
    const err = await send(path, body, method)
    setBusy(false)
    if (err) return setMsg({ ok: false, text: err })
    setMsg({ ok: true, text: done }); router.refresh(); return true
  }
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v))

  const ACTIONS: [Action, string, React.ComponentType<{ size?: number }>, boolean][] = [
    ["fuel", "Fuel fill", Fuel, true], ["meter", "Meter", Gauge, true], ["custody", "Custody & plate", UserRoundCog, true], ["event", "Inspection / overhaul", ClipboardCheck, true],
    ["component", "Fit component", Cpu, true], ["cost", "Add cost", Coins, manager], ["dispose", "Dispose", Archive, manager],
  ]
  const field = (id: string, label: string, el: React.ReactNode) => <div className="g-form-group"><label className="g-label" htmlFor={id}>{label}</label>{el}</div>

  return (
    <section className="g-card" aria-labelledby="pa-h">
      <div className="g-card-header"><h2 id="pa-h">Record</h2></div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }} role="tablist" aria-label="What to record">
        {ACTIONS.filter(a => a[3]).map(([k, label, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={action === k} className={`njc-mode-tab${action === k ? " active" : ""}`} onClick={() => { setAction(k); setMsg(null) }}><Icon size={14} /> {label}</button>))}
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} style={{ marginTop: 0, color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</p>}

      {action === "fuel" && <>
        <div className="st-grid-2">
          {field("pf-at", "When", <input id="pf-at" type="datetime-local" className="g-input" value={fuel.logged_at} onChange={e => setFuel({ ...fuel, logged_at: e.target.value })} />)}
          {field("pf-m", `Meter (${unit})`, <input id="pf-m" className="g-input" inputMode="decimal" value={fuel.meter_reading} onChange={e => setFuel({ ...fuel, meter_reading: e.target.value })} />)}
          {field("pf-l", "Litres", <input id="pf-l" className="g-input" inputMode="decimal" value={fuel.litres} onChange={e => setFuel({ ...fuel, litres: e.target.value })} />)}
          {field("pf-p", `Price per litre (${currency})`, <input id="pf-p" className="g-input" inputMode="decimal" value={fuel.unit_price} onChange={e => setFuel({ ...fuel, unit_price: e.target.value })} />)}
          {!road && field("pf-h", "Hours run since last fill", <input id="pf-h" className="g-input" inputMode="decimal" value={fuel.operating_hours_delta} onChange={e => setFuel({ ...fuel, operating_hours_delta: e.target.value })} />)}
          {field("pf-r", "Receipt / card ref (optional)", <input id="pf-r" className="g-input" value={fuel.external_ref} onChange={e => setFuel({ ...fuel, external_ref: e.target.value })} />)}
        </div>
        <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}><input type="checkbox" style={{ width: 22, height: 22 }} checked={fuel.full_tank} onChange={e => setFuel({ ...fuel, full_tank: e.target.checked })} /> Filled to full (part fills lower the confidence of the consumption figure)</label>
        {lastFuelMeter != null && <p className="g-td-sm">Last fill read {lastFuelMeter.toLocaleString("en-GB")} {unit}.</p>}
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          if (!(Number(fuel.litres) > 0)) return setMsg({ ok: false, text: "Enter the litres" })
          if (fuel.unit_price.trim() === "" || !(Number(fuel.unit_price) >= 0)) return setMsg({ ok: false, text: "Enter the price per litre" })
          if (await run(`${assetId}/fuel`, { logged_at: new Date(fuel.logged_at).toISOString(), meter_reading: Number(fuel.meter_reading), litres: Number(fuel.litres), unit_price: Number(fuel.unit_price),
            full_tank: fuel.full_tank, operating_hours_delta: num(fuel.operating_hours_delta), external_ref: fuel.external_ref.trim() || null, source: fuel.external_ref.trim() ? "card_feed" : "receipt" }, "Fill logged"))
            setFuel({ ...fuel, litres: "", external_ref: "", logged_at: nowLocal() })
        }}><Fuel size={15} /> Log fill</button>
      </>}

      {action === "meter" && <>
        <p className="g-td-sm" style={{ marginTop: 0 }}>Now {currentMeter.toLocaleString("en-GB")} {unit}. A reading can only go up; a replaced or reset meter is recorded separately{manager ? "" : " by a manager"}.</p>
        {field("pm-r", meter.replacement ? `New meter reads (${unit})` : `Reading (${unit})`, <input id="pm-r" className="g-input" inputMode="decimal" value={meter.reading} onChange={e => setMeter({ ...meter, reading: e.target.value })} />)}
        {manager && <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}><input type="checkbox" style={{ width: 22, height: 22 }} checked={meter.replacement} onChange={e => setMeter({ ...meter, replacement: e.target.checked })} /> The meter was replaced or reset</label>}
        {meter.replacement && field("pm-o", `Old meter's final reading (${unit})`, <input id="pm-o" className="g-input" inputMode="decimal" value={meter.old_meter_final} onChange={e => setMeter({ ...meter, old_meter_final: e.target.value })} />)}
        {field("pm-n", "Note (optional)", <input id="pm-n" className="g-input" value={meter.note} onChange={e => setMeter({ ...meter, note: e.target.value })} />)}
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          if (meter.reading.trim() === "" || !(Number(meter.reading) >= 0)) return setMsg({ ok: false, text: "Enter the reading" })
          if (await run(`${assetId}/meter`, { reading: Number(meter.reading), replacement: meter.replacement, old_meter_final: meter.replacement ? num(meter.old_meter_final) : undefined, note: meter.note.trim() || null }, "Meter recorded"))
            setMeter({ reading: "", replacement: false, old_meter_final: meter.reading, note: "" })
        }}><Gauge size={15} /> Record</button>
      </>}

      {action === "custody" && <>
        {field("pc-c", "Custodian / driver", <input id="pc-c" className="g-input" value={cust.custodian_name} onChange={e => setCust({ ...cust, custodian_name: e.target.value })} />)}
        {field("pc-p", "Registration / hull", <input id="pc-p" className="g-input" value={cust.registration_or_hull} onChange={e => setCust({ ...cust, registration_or_hull: e.target.value.toUpperCase() })} />)}
        {manager && <>
          {field("pc-o", "Owner", <select id="pc-o" className="g-select" value={cust.owner_customer_id} onChange={e => setCust({ ...cust, owner_customer_id: e.target.value })}><option value="">This workspace</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>)}
          {field("pc-b", "Branch", <select id="pc-b" className="g-select" value={cust.branch_id} onChange={e => setCust({ ...cust, branch_id: e.target.value })}><option value="">None</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>)}
          {field("pc-s", "Status", <select id="pc-s" className="g-select" value={cust.status} onChange={e => setCust({ ...cust, status: e.target.value })}><option value="active">Active</option><option value="off_road">Off road</option></select>)}
        </>}
        {field("pc-n", "Reason (kept with the change)", <input id="pc-n" className="g-input" value={cust.note} onChange={e => setCust({ ...cust, note: e.target.value })} />)}
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          const body: Record<string, unknown> = { note: cust.note.trim() || null }
          if (cust.custodian_name !== current.custodian_name) body.custodian_name = cust.custodian_name.trim() || null
          if (cust.registration_or_hull !== current.registration_or_hull) body.registration_or_hull = cust.registration_or_hull.trim() || null
          if (manager && cust.owner_customer_id !== current.owner_customer_id) body.owner_customer_id = cust.owner_customer_id || null
          if (manager && cust.branch_id !== current.branch_id) body.branch_id = cust.branch_id || null
          if (manager && cust.status !== current.status) body.status = cust.status
          if (Object.keys(body).length === 1) return setMsg({ ok: false, text: "Nothing has changed" })
          await run(assetId, body, "Change recorded", "PATCH")
        }}><UserRoundCog size={15} /> Save change</button>
      </>}

      {action === "event" && <>
        <div className="st-grid-2">
          {field("pe-t", "Type", <select id="pe-t" className="g-select" value={ev.event_type} onChange={e => setEv({ ...ev, event_type: e.target.value })}><option value="inspection">Inspection</option><option value="overhaul">Overhaul</option><option value="recall">Recall work</option></select>)}
          {field("pe-d", "Date", <input id="pe-d" type="date" className="g-input" value={ev.effective_at} onChange={e => setEv({ ...ev, effective_at: e.target.value })} />)}
        </div>
        {field("pe-n", "What was found or done", <textarea id="pe-n" className="g-input" rows={3} value={ev.notes} onChange={e => setEv({ ...ev, notes: e.target.value })} />)}
        {field("pe-e", "Evidence ref (certificate, job card, report no.)", <input id="pe-e" className="g-input" value={ev.evidence_ref} onChange={e => setEv({ ...ev, evidence_ref: e.target.value })} />)}
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          if (ev.notes.trim().length < 2) return setMsg({ ok: false, text: "Say what was found or done" })
          if (await run(`${assetId}/events`, { event_type: ev.event_type, notes: ev.notes.trim(), evidence_ref: ev.evidence_ref.trim() || null, effective_at: ev.effective_at }, "Recorded")) setEv({ ...ev, notes: "", evidence_ref: "" })
        }}><ClipboardCheck size={15} /> Record</button>
      </>}

      {action === "component" && <>
        <div className="st-grid-2">
          {field("pk-n", "Component", <input id="pk-n" className="g-input" value={comp.component_name} onChange={e => setComp({ ...comp, component_name: e.target.value })} placeholder="e.g. Turbocharger" />)}
          {field("pk-s", "Serial number", <input id="pk-s" className="g-input" value={comp.serial_number} onChange={e => setComp({ ...comp, serial_number: e.target.value.toUpperCase() })} />)}
          {field("pk-p", "Position", <input id="pk-p" className="g-input" value={comp.position_code} onChange={e => setComp({ ...comp, position_code: e.target.value.toUpperCase() })} placeholder="e.g. ENG, AXLE-2L" />)}
          {field("pk-d", "Fitted on", <input id="pk-d" type="date" className="g-input" value={comp.installed_at} onChange={e => setComp({ ...comp, installed_at: e.target.value })} />)}
          {field("pk-h", "Hours since new (optional)", <input id="pk-h" className="g-input" inputMode="decimal" value={comp.hours_since_new} onChange={e => setComp({ ...comp, hours_since_new: e.target.value })} />)}
          {field("pk-l", "Life limit, hours (optional)", <input id="pk-l" className="g-input" inputMode="decimal" value={comp.life_limit_hours} onChange={e => setComp({ ...comp, life_limit_hours: e.target.value })} />)}
        </div>
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          if (comp.component_name.trim().length < 2 || comp.serial_number.trim().length < 2) return setMsg({ ok: false, text: "Give the component and its serial number" })
          if (await run(`${assetId}/components`, { component_name: comp.component_name.trim(), serial_number: comp.serial_number.trim(), position_code: comp.position_code.trim() || "PRIMARY",
            installed_at: comp.installed_at, hours_since_new: num(comp.hours_since_new) ?? 0, life_limit_hours: num(comp.life_limit_hours) }, "Component fitted"))
            setComp({ ...comp, component_name: "", serial_number: "", hours_since_new: "", life_limit_hours: "" })
        }}><Cpu size={15} /> Fit</button>
      </>}

      {action === "cost" && manager && <>
        <div className="st-grid-2">
          {field("pk2-d", "Date", <input id="pk2-d" type="date" className="g-input" value={cost.cost_date} onChange={e => setCost({ ...cost, cost_date: e.target.value })} />)}
          {field("pk2-c", "Category", <select id="pk2-c" className="g-select" value={cost.category} onChange={e => setCost({ ...cost, category: e.target.value })}>{COST_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>)}
          {field("pk2-a", "Amount", <input id="pk2-a" className="g-input" inputMode="decimal" value={cost.amount} onChange={e => setCost({ ...cost, amount: e.target.value })} />)}
          {field("pk2-cur", "Currency", <input id="pk2-cur" className="g-input" maxLength={3} value={cost.currency} onChange={e => setCost({ ...cost, currency: e.target.value.toUpperCase() })} />)}
          {cost.currency !== currency && field("pk2-fx", `Rate to ${currency}`, <input id="pk2-fx" className="g-input" inputMode="decimal" value={cost.fx_rate} onChange={e => setCost({ ...cost, fx_rate: e.target.value })} />)}
        </div>
        {field("pk2-n", "Note / document ref", <input id="pk2-n" className="g-input" value={cost.notes} onChange={e => setCost({ ...cost, notes: e.target.value })} />)}
        <p className="g-td-sm">Fuel fills and invoices for the linked workshop vehicle are counted already; don&apos;t enter them again here.</p>
        <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={async () => {
          if (!(Number(cost.amount) > 0)) return setMsg({ ok: false, text: "Enter the amount" })
          if (await run(`${assetId}/costs`, { cost_date: cost.cost_date, category: cost.category, amount: Number(cost.amount), currency: cost.currency, fx_rate: cost.currency !== currency ? num(cost.fx_rate) : 1, notes: cost.notes.trim() || null }, "Cost added"))
            setCost({ ...cost, amount: "", notes: "" })
        }}><Coins size={15} /> Add cost</button>
      </>}

      {action === "dispose" && manager && <>
        <p className="g-td-sm" style={{ marginTop: 0 }}>Disposal closes the service record: nothing more can be recorded. Remove fitted components first so each serial keeps its history.</p>
        <div className="st-grid-2">
          {field("pd-d", "Date", <input id="pd-d" type="date" className="g-input" value={disp.disposed_on} onChange={e => setDisp({ ...disp, disposed_on: e.target.value })} />)}
          {field("pd-p", `Proceeds (${currency})`, <input id="pd-p" className="g-input" inputMode="decimal" value={disp.proceeds} onChange={e => setDisp({ ...disp, proceeds: e.target.value })} />)}
          {field("pd-m", `Final meter (${unit}, optional)`, <input id="pd-m" className="g-input" inputMode="decimal" value={disp.final_meter} onChange={e => setDisp({ ...disp, final_meter: e.target.value })} />)}
        </div>
        {field("pd-r", "How and why", <input id="pd-r" className="g-input" value={disp.reason} onChange={e => setDisp({ ...disp, reason: e.target.value })} placeholder="e.g. Sold at auction, lot 14" />)}
        <button type="button" className="g-btn g-btn-danger" disabled={busy} onClick={async () => {
          if (disp.reason.trim().length < 3) return setMsg({ ok: false, text: "Say how and why it was disposed of" })
          await run(`${assetId}/dispose`, { disposed_on: disp.disposed_on, reason: disp.reason.trim(), proceeds: num(disp.proceeds) ?? 0, final_meter: num(disp.final_meter) }, "Disposed; the service record is now closed")
        }}><Archive size={15} /> Dispose of this asset</button>
      </>}
    </section>
  )
}

/** Void a cost with a reason (inline, no browser dialog). */
export function VoidCost({ assetId, costId }: { assetId: string; costId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [err, setErr] = useState("")
  if (!open) return <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(true)}>Void</button>
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input className="g-input" style={{ width: 160, minHeight: 36 }} aria-label="Reason for voiding" placeholder="Reason" value={reason} onChange={e => setReason(e.target.value)} />
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={async () => { if (reason.trim().length < 3) return setErr("Give a reason"); const e = await send(`${assetId}/costs/${costId}/void`, { reason: reason.trim() }); if (e) setErr(e); else router.refresh() }}>Void</button>
      <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Cancel" onClick={() => setOpen(false)}><X size={14} /></button>
      {err && <span role="alert" style={{ color: "var(--st-red)" }}>{err}</span>}
    </span>
  )
}

/** Take a component off, with why and where it went. */
export function RemoveComponent({ assetId, componentId, label }: { assetId: string; componentId: string; label: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const reasonRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState("removed")
  const [err, setErr] = useState("")
  if (!open) return <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(true)} aria-label={`Remove ${label}`}>Remove</button>
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <select className="g-select" style={{ minHeight: 36 }} aria-label="Where it went" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="removed">Removed</option><option value="in_repair">Sent for repair</option><option value="overhauled">Overhauled</option><option value="retired">Scrapped / retired</option></select>
      <input ref={reasonRef} className="g-input" style={{ width: 150, minHeight: 36 }} aria-label="Reason" placeholder="Reason" />
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={async () => {
        const reason = reasonRef.current?.value.trim() ?? ""
        if (reason.length < 3) return setErr("Give a reason")
        const e = await send(`${assetId}/components/${componentId}/remove`, { reason, status }); if (e) setErr(e); else router.refresh()
      }}>Confirm</button>
      <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Cancel" onClick={() => setOpen(false)}><X size={14} /></button>
      {err && <span role="alert" style={{ color: "var(--st-red)" }}>{err}</span>}
    </span>
  )
}
