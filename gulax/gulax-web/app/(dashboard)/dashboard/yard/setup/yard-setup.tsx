"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, Ban, CheckCircle2, Pencil, X } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { useCurrency } from "@/lib/currency-context"
import type { Space } from "@/lib/data/yard"

type Tariff = { id: string; name: string; currency: string; grace_minutes: number; hourly_rate: string; daily_cap: string | null; overnight_fee: string; overnight_cutoff: string; lost_ticket_fee: string; effective_from: string; effective_to: string | null }
type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }
const TYPES = [["parking", "Parking bay"], ["wash_lane", "Wash lane"], ["reception", "Reception"], ["inspection", "Inspection"], ["workshop_bay", "Workshop bay"], ["secure_storage", "Secure storage"], ["collection", "Collection point"]] as const
const SIZES = [["small", "Small"], ["medium", "Medium"], ["large", "Large / SUV"], ["heavy", "Heavy"]] as const

export function YardSetup({ branchId, spaces, tariffs, services }: { branchId: string; spaces: Space[]; tariffs: Tariff[]; services: Service[] }) {
  const router = useRouter()
  const { format } = useCurrency()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sp, setSp] = useState({ zone: "", code: "", space_type: "parking", size_class: "large", count: "1" })
  const [tf, setTf] = useState({ name: "Standard", grace_minutes: "15", hourly_rate: "", daily_cap: "", overnight_fee: "0", overnight_cutoff: "22:00", lost_ticket_fee: "0", effective_from: new Date().toISOString().slice(0, 10), charge_during_service: false })
  const [ws, setWs] = useState({ name: "", size_class: "medium", duration_minutes: "30", price: "" })
  const [wsEdit, setWsEdit] = useState<string | null>(null)
  const [spEdit, setSpEdit] = useState<{ id: string; zone: string; size_class: string } | null>(null)
  const [blocking, setBlocking] = useState<{ id: string; reason: string } | null>(null)

  async function post(path: string, body: unknown, method = "POST") {
    setMsg(null)
    const r = await fetch(`/api/yard/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? (d.details?.[0]?.message ?? "Couldn't save") }); return false }
    router.refresh(); return true
  }

  async function addSpaces() {
    const n = Math.min(50, Math.max(1, Number(sp.count) || 1))
    if (!sp.zone.trim() || !sp.code.trim()) return setMsg({ ok: false, text: "Give a zone and a code" })
    const m = sp.code.trim().match(/^(.*?)(\d+)$/)
    for (let i = 0; i < n; i++) {
      const code = n === 1 ? sp.code.trim() : m ? `${m[1]}${String(Number(m[2]) + i).padStart(m[2].length, "0")}` : `${sp.code.trim()}-${i + 1}`
      if (!(await post("spaces", { branch_id: branchId, zone: sp.zone.trim(), code, space_type: sp.space_type, size_class: sp.size_class }))) return
    }
    setMsg({ ok: true, text: `Added ${n} space${n > 1 ? "s" : ""}` })
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {msg && <div className="g-alert" role={msg.ok ? "status" : "alert"} style={{ background: msg.ok ? "var(--st-green-bg)" : "var(--st-red-bg)", color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</div>}

      <section className="g-card" aria-labelledby="su-sp">
        <div className="g-card-header"><h2 id="su-sp">Spaces</h2><span className="g-td-muted">{spaces.length}</span></div>
        <div className="st-grid-2">
          <div className="g-form-group"><label className="g-label" htmlFor="su-zone">Zone</label><input id="su-zone" className="g-input" value={sp.zone} onChange={e => setSp({ ...sp, zone: e.target.value })} placeholder="e.g. Front yard" /></div>
          <div className="g-form-group"><label className="g-label" htmlFor="su-code">First code</label><input id="su-code" className="g-input" value={sp.code} onChange={e => setSp({ ...sp, code: e.target.value.toUpperCase() })} placeholder="e.g. P01" /></div>
          <div className="g-form-group"><label className="g-label" htmlFor="su-type">Type</label><select id="su-type" className="g-select" value={sp.space_type} onChange={e => setSp({ ...sp, space_type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="g-form-group"><label className="g-label" htmlFor="su-size">Takes up to</label><select id="su-size" className="g-select" value={sp.size_class} onChange={e => setSp({ ...sp, size_class: e.target.value })}>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="g-form-group"><label className="g-label" htmlFor="su-n">How many</label><input id="su-n" className="g-input" inputMode="numeric" value={sp.count} onChange={e => setSp({ ...sp, count: e.target.value })} /></div>
        </div>
        <button type="button" className="g-btn g-btn-primary" onClick={addSpaces}><Plus size={15} /> Add spaces</button>
        {spaces.length > 0 && <div className="g-table-wrap" style={{ padding: 0, marginTop: 14 }}><table className="g-table">
          <thead><tr><th>Code</th><th>Zone</th><th>Type</th><th>Size</th><th>Status</th><th aria-label="Actions" /></tr></thead>
          <tbody>{spaces.map(s => (
            <tr key={s.id}><td className="g-mono">{s.code}</td><td>{s.zone}</td><td>{TYPES.find(t => t[0] === s.space_type)?.[1]}</td><td>{s.size_class}</td>
              <td>{s.blocked_reason || !s.active ? <span className="g-badge g-badge-gray">Blocked{s.blocked_reason ? `: ${s.blocked_reason}` : ""}</span> : s.occupant ? <span className="g-badge g-badge-yellow">{s.occupant}</span> : <span className="g-badge g-badge-green">Open</span>}</td>
              <td><div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                {spEdit?.id === s.id ? <>
                  <input className="g-input" aria-label={`Zone for ${s.code}`} value={spEdit.zone} onChange={e => setSpEdit({ ...spEdit, zone: e.target.value })} style={{ width: 140 }} />
                  <select className="g-select" aria-label={`Size for ${s.code}`} value={spEdit.size_class} onChange={e => setSpEdit({ ...spEdit, size_class: e.target.value })} style={{ width: 130 }}>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={async () => { if (await post(`spaces/${s.id}`, { zone: spEdit.zone.trim(), size_class: spEdit.size_class }, "PATCH")) { setSpEdit(null); setMsg({ ok: true, text: `${s.code} updated` }) } }}>Save</button>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setSpEdit(null)}>Cancel</button>
                </> : blocking?.id === s.id ? <>
                  <input className="g-input" aria-label={`Why is ${s.code} closed?`} placeholder="Why is it closed?" value={blocking.reason} onChange={e => setBlocking({ ...blocking, reason: e.target.value })} style={{ width: 200 }} autoFocus />
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!blocking.reason.trim()} onClick={async () => { if (await post(`spaces/${s.id}`, { blocked_reason: blocking.reason.trim() }, "PATCH")) setBlocking(null) }}>Block</button>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setBlocking(null)}>Cancel</button>
                </> : <>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setBlocking(null); setSpEdit({ id: s.id, zone: s.zone, size_class: s.size_class }) }}><Pencil size={14} /> Edit</button>
                  {s.blocked_reason || !s.active
                    ? <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => post(`spaces/${s.id}`, { blocked_reason: null, active: true }, "PATCH")}><CheckCircle2 size={14} /> Open</button>
                    : <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setSpEdit(null); setBlocking({ id: s.id, reason: "" }) }}><Ban size={14} /> Block</button>}
                </>}
              </div></td></tr>))}</tbody>
        </table></div>}
      </section>

      <div className="est-grid">
        <section className="g-card" aria-labelledby="su-tf">
          <div className="g-card-header"><h2 id="su-tf">Parking tariff</h2></div>
          {tariffs.length > 0 && <div className="ins-detail-rows" style={{ marginBottom: 14 }}>{tariffs.map(t => (
            <div key={t.id} className="ins-dr"><span className="ins-dr-k">{t.name} · from {new Date(t.effective_from).toLocaleDateString("en-GB")}{t.effective_to ? ` to ${new Date(t.effective_to).toLocaleDateString("en-GB")}` : ""}</span>
              <span className="ins-dr-v">{t.grace_minutes} min free · {format(Number(t.hourly_rate))}/h{t.daily_cap ? ` · cap ${format(Number(t.daily_cap))}/day` : ""}{Number(t.overnight_fee) ? ` · ${format(Number(t.overnight_fee))} after ${t.overnight_cutoff.slice(0, 5)}` : ""}{Number(t.lost_ticket_fee) ? ` · lost ticket ${format(Number(t.lost_ticket_fee))}` : ""}</span>
              {!t.effective_to && <DeleteRecordButton endpoint={`/api/yard/tariffs/${t.id}/end`} method="POST" label="End" confirmText={`End the ${t.name} tariff today? Visits it already priced keep it; one that never took effect is removed.`} />}</div>))}</div>}
          <div className="st-grid-2">
            {([["name", "Name"], ["grace_minutes", "Free minutes"], ["hourly_rate", "Per started hour"], ["daily_cap", "Daily cap (optional)"], ["overnight_fee", "Overnight fee"], ["overnight_cutoff", "Overnight after (HH:MM)"], ["lost_ticket_fee", "Lost ticket fee"], ["effective_from", "Applies from"]] as const).map(([k, l]) => (
              <div key={k} className="g-form-group"><label className="g-label" htmlFor={`tf-${k}`}>{l}</label>
                <input id={`tf-${k}`} className="g-input" type={k === "effective_from" ? "date" : "text"} inputMode={["name", "overnight_cutoff", "effective_from"].includes(k) ? undefined : "decimal"} value={tf[k]} onChange={e => setTf({ ...tf, [k]: e.target.value })} /></div>))}
          </div>
          <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}><input type="checkbox" style={{ width: 22, height: 22 }} checked={tf.charge_during_service} onChange={e => setTf({ ...tf, charge_during_service: e.target.checked })} /> Also charge while in workshop, inspection or wash</label>
          <button type="button" className="g-btn g-btn-primary" onClick={async () => {
            if (await post("tariffs", { branch_id: branchId, name: tf.name, grace_minutes: Number(tf.grace_minutes), hourly_rate: Number(tf.hourly_rate), daily_cap: tf.daily_cap ? Number(tf.daily_cap) : null,
              overnight_fee: Number(tf.overnight_fee || 0), overnight_cutoff: tf.overnight_cutoff, lost_ticket_fee: Number(tf.lost_ticket_fee || 0), charge_during_service: tf.charge_during_service, effective_from: tf.effective_from })) setMsg({ ok: true, text: "Tariff saved" })
          }}>Save tariff</button>
        </section>

        <section className="g-card" aria-labelledby="su-ws">
          <div className="g-card-header"><h2 id="su-ws">Wash services</h2></div>
          {services.length > 0 && <div className="ins-detail-rows" style={{ marginBottom: 14 }}>{services.map(s => <div key={s.id} className="ins-dr"><span className="ins-dr-k">{s.name} · {s.size_class}</span><span className="ins-dr-v">{s.duration_minutes} min · {format(Number(s.price))}</span>
            <span style={{ display: "flex", gap: 6 }}>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setWsEdit(s.id); setWs({ name: s.name, size_class: s.size_class, duration_minutes: String(s.duration_minutes), price: String(Number(s.price)) }) }}><Pencil size={14} /> Edit</button>
              <DeleteRecordButton endpoint={`/api/yard/wash/services/${s.id}`} method="PATCH" body={{ active: false }} label="Retire" confirmText={`Retire ${s.name}? Past bookings keep it; it can't be booked again.`} />
            </span></div>)}</div>}
          <div className="g-form-group"><label className="g-label" htmlFor="ws-n">Name</label><input id="ws-n" className="g-input" value={ws.name} onChange={e => setWs({ ...ws, name: e.target.value })} placeholder="e.g. Exterior wash" /></div>
          <div className="st-grid-2">
            <div className="g-form-group"><label className="g-label" htmlFor="ws-s">Vehicle size</label><select id="ws-s" className="g-select" disabled={!!wsEdit} value={ws.size_class} onChange={e => setWs({ ...ws, size_class: e.target.value })}>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ws-d">Minutes</label><input id="ws-d" className="g-input" inputMode="numeric" value={ws.duration_minutes} onChange={e => setWs({ ...ws, duration_minutes: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="ws-p">Price</label><input id="ws-p" className="g-input" inputMode="decimal" value={ws.price} onChange={e => setWs({ ...ws, price: e.target.value })} /></div>
          </div>
          {wsEdit
            ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="g-btn g-btn-primary" onClick={async () => { if (await post(`wash/services/${wsEdit}`, { name: ws.name, duration_minutes: Number(ws.duration_minutes), price: Number(ws.price) }, "PATCH")) { setMsg({ ok: true, text: "Wash service updated" }); setWsEdit(null); setWs({ ...ws, name: "", price: "" }) } }}>Save changes</button>
                <button type="button" className="g-btn g-btn-ghost" onClick={() => { setWsEdit(null); setWs({ ...ws, name: "", price: "" }) }}><X size={15} /> Stop editing</button>
              </div>
            : <button type="button" className="g-btn g-btn-primary" onClick={async () => { if (await post("wash/services", { branch_id: branchId, name: ws.name, size_class: ws.size_class, duration_minutes: Number(ws.duration_minutes), price: Number(ws.price) })) { setMsg({ ok: true, text: "Wash service added" }); setWs({ ...ws, name: "", price: "" }) } }}><Plus size={15} /> Add service</button>}
        </section>
      </div>
    </div>
  )
}
