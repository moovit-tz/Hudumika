"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { Boxes, Plus, ChevronDown, ChevronRight, MapPin } from "lucide-react"
import { CONDITION_STATES, canTransitionCondition, type Condition } from "@/lib/anga/stock-condition"
import { AVAILABILITY_STATES, canTransitionAvailability, type Availability } from "@/lib/anga/stock-availability"
import { NumberInput } from "@/components/ui/number-input"

const OWNERSHIP_VALUES = ["OWNED", "CONSIGNED", "CUSTOMER_OWNED", "POOL", "LOANED_IN"]
const CUSTOMS_STATUS_VALUES = ["BONDED", "DUTY_PAID", "TEMPORARY_IMPORT", "IN_TRANSIT", "EXPORTED", "DUTY_SUSPENDED_AIRWORTHINESS"]

type StockUnit = {
  id: string
  partId: string
  serial: string | null
  lotNumber: string | null
  quantity: number
  shelfLifeExpiry: Date | string | null
  locationId: string | null
  condition: string
  ownership: string
  customsStatus: string
  availability: string
  tsnHours: number | null
  csnCycles: number | null
  tsoHours: number | null
  csoCycles: number | null
  notes: string | null
}

type Part = { id: string; pn: string; rotable: boolean; serialised: boolean }
type Location = { id: string; warehouse: string; zone: string | null; rack: string | null; bin: string | null; customsZone: string }

const CONDITION_BADGE: Record<string, string> = {
  NE: "g-badge-blue", NS: "g-badge-blue", SV: "g-badge-green", OH: "g-badge-green",
  IN: "g-badge-gray", RP: "g-badge-orange", AR: "g-badge-gray", US: "g-badge-red", SCRAP: "g-badge-red",
}
const AVAILABILITY_BADGE: Record<string, string> = {
  AVAILABLE: "g-badge-green", RESERVED: "g-badge-blue", ALLOCATED: "g-badge-blue",
  ON_LOAN: "g-badge-orange", IN_REPAIR: "g-badge-orange", QUARANTINE: "g-badge-red",
  SOLD: "g-badge-gray", SCRAPPED: "g-badge-gray",
}

const EMPTY_FORM = {
  partId: "", serial: "", lotNumber: "", quantity: "1", locationId: "",
  condition: "NE", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "QUARANTINE",
  tsnHours: "", csnCycles: "", tsoHours: "", csoCycles: "", notes: "",
}

function locationLabel(l: Location) {
  return [l.warehouse, l.zone, l.rack, l.bin].filter(Boolean).join(" / ")
}

export function AngaInventory({ initialUnits, parts, locations, canManage }: {
  initialUnits: StockUnit[]
  parts: Part[]
  locations: Location[]
  canManage: boolean
}) {
  const router = useRouter()
  const [units, setUnits] = useState(initialUnits)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pendingOverride, setPendingOverride] = useState<{ id: string; to: string; message: string } | null>(null)
  const [overrideReason, setOverrideReason] = useState("")

  const partById = useMemo(() => {
    const map: Record<string, Part> = {}
    for (const p of parts) map[p.id] = p
    return map
  }, [parts])

  const locationById = useMemo(() => {
    const map: Record<string, Location> = {}
    for (const l of locations) map[l.id] = l
    return map
  }, [locations])

  const selectedPart = form.partId ? partById[form.partId] : null

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = {
      ...form,
      serial: form.serial || null,
      lotNumber: form.lotNumber || null,
      locationId: form.locationId || null,
      quantity: Number(form.quantity) || 1,
      tsnHours: form.tsnHours ? Number(form.tsnHours) : null,
      csnCycles: form.csnCycles ? Number(form.csnCycles) : null,
      tsoHours: form.tsoHours ? Number(form.tsoHours) : null,
      csoCycles: form.csoCycles ? Number(form.csoCycles) : null,
      notes: form.notes || null,
    }
    const res = await fetch("/api/anga/stock-units", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const created = await res.json()
      setUnits(u => [created, ...u])
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to add stock unit.")
    }
    setSaving(false)
  }

  async function transition(id: string, axis: string, to: string, override?: { reason: string }) {
    setBusyId(id)
    setError("")
    const res = await fetch(`/api/anga/stock-units/${id}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ axis, to, ...(override ? { override } : {}) }),
    })
    if (res.ok) {
      const updated = await res.json()
      setUnits(list => list.map(u => (u.id === id ? updated : u)))
      setPendingOverride(null)
      setOverrideReason("")
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      if (data.certificateRequired && axis === "availability" && to === "SOLD") {
        setPendingOverride({ id, to, message: data.error })
      } else {
        setError(data.error ?? "Transition failed.")
      }
    }
    setBusyId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — Inventory" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Stock <span className="jc-page-title-accent">Units</span>.</h2>
            <p className="jc-page-sub">{units.length} unit{units.length === 1 ? "" : "s"}</p>
          </div>
          <div className="jc-page-actions" style={{ display: "flex", gap: 10 }}>
            <Link href="/dashboard/anga/inventory/locations" className="g-btn g-btn-outline">
              <MapPin size={14} /> Locations
            </Link>
            {canManage && (
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> New Stock Unit
              </button>
            )}
          </div>
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">New Stock Unit</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Part *</label>
                  <select className="g-select" required value={form.partId} onChange={e => setForm(f => ({ ...f, partId: e.target.value }))}>
                    <option value="">— Select a part —</option>
                    {parts.map(p => <option key={p.id} value={p.id}>{p.pn}{p.rotable ? " (rotable)" : ""}{p.serialised ? " (serialised)" : ""}</option>)}
                  </select>
                </div>
                {selectedPart?.serialised ? (
                  <div className="g-form-group">
                    <label className="g-label">Serial</label>
                    <input className="g-input" value={form.serial} onChange={e => setForm(f => ({ ...f, serial: e.target.value }))} />
                  </div>
                ) : (
                  <>
                    <div className="g-form-group">
                      <label className="g-label">Lot Number</label>
                      <input className="g-input" value={form.lotNumber} onChange={e => setForm(f => ({ ...f, lotNumber: e.target.value }))} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Quantity</label>
                      <NumberInput className="g-input" min="1" value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} />
                    </div>
                  </>
                )}
                <div className="g-form-group">
                  <label className="g-label">Location</label>
                  <select className="g-select" value={form.locationId} onChange={e => setForm(f => ({ ...f, locationId: e.target.value }))}>
                    <option value="">— Unassigned —</option>
                    {locations.map(l => <option key={l.id} value={l.id}>{locationLabel(l)} ({l.customsZone})</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Condition</label>
                  <select className="g-select" value={form.condition} onChange={e => setForm(f => ({ ...f, condition: e.target.value }))}>
                    {CONDITION_STATES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Ownership</label>
                  <select className="g-select" value={form.ownership} onChange={e => setForm(f => ({ ...f, ownership: e.target.value }))}>
                    {OWNERSHIP_VALUES.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Customs Status</label>
                  <select className="g-select" value={form.customsStatus} onChange={e => setForm(f => ({ ...f, customsStatus: e.target.value }))}>
                    {CUSTOMS_STATUS_VALUES.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Availability</label>
                  <select className="g-select" value={form.availability} onChange={e => setForm(f => ({ ...f, availability: e.target.value }))}>
                    {AVAILABILITY_STATES.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                {selectedPart?.rotable && (
                  <>
                    <div className="g-form-group">
                      <label className="g-label">TSN (hours)</label>
                      <NumberInput className="g-input" step="0.1" value={form.tsnHours} onChange={e => setForm(f => ({ ...f, tsnHours: e.target.value }))} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">CSN (cycles)</label>
                      <NumberInput className="g-input" value={form.csnCycles} onChange={e => setForm(f => ({ ...f, csnCycles: e.target.value }))} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">TSO (hours)</label>
                      <NumberInput className="g-input" step="0.1" value={form.tsoHours} onChange={e => setForm(f => ({ ...f, tsoHours: e.target.value }))} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">CSO (cycles)</label>
                      <NumberInput className="g-input" value={form.csoCycles} onChange={e => setForm(f => ({ ...f, csoCycles: e.target.value }))} />
                    </div>
                  </>
                )}
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Notes</label>
                  <input className="g-input" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>{saving ? "Saving…" : "Add Stock Unit"}</button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        {error && (
          <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>
        )}

        {pendingOverride && (
          <div className="g-card" style={{ marginBottom: 20, borderColor: "#f59e0b" }}>
            <div className="g-card-header"><span className="g-card-title">Missing Certificate — Override Required</span></div>
            <p style={{ fontSize: 13, marginBottom: 12 }}>{pendingOverride.message}</p>
            <p style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 12 }}>
              Overriding requires QA sign-off (manage:anga-quality) and a written reason — permanently audited (PRD M3.3).
            </p>
            <div style={{ display: "flex", gap: 10 }}>
              <input className="g-input" placeholder="Reason for override" value={overrideReason} onChange={e => setOverrideReason(e.target.value)} style={{ flex: 1 }} />
              <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!overrideReason || busyId === pendingOverride.id}
                onClick={() => transition(pendingOverride.id, "availability", pendingOverride.to, { reason: overrideReason })}>
                Override &amp; Ship
              </button>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setPendingOverride(null); setOverrideReason("") }}>Cancel</button>
            </div>
          </div>
        )}

        <div className="g-card">
          {units.length === 0 ? (
            <div className="g-empty">
              <Boxes size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No stock units yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th></th><th>PN</th><th>Serial / Lot</th><th>Qty</th><th>Location</th><th>Condition</th><th>Ownership</th><th>Customs</th><th>Availability</th></tr></thead>
                <tbody>
                  {units.map(u => {
                    const part = partById[u.partId]
                    const loc = u.locationId ? locationById[u.locationId] : null
                    const conditionOptions = CONDITION_STATES.filter(c => c !== u.condition && canTransitionCondition(u.condition as Condition, c))
                    const availabilityOptions = AVAILABILITY_STATES.filter(a => a !== u.availability && canTransitionAvailability(u.availability as Availability, a))
                    return (
                      <Fragment key={u.id}>
                        <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(x => (x === u.id ? null : u.id))}>
                          <td style={{ width: 20 }}>{expanded === u.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                          <td style={{ fontFamily: "monospace", fontWeight: 600 }} onClick={e => e.stopPropagation()}>
                            <Link href={`/dashboard/anga/inventory/${u.id}`}>{part?.pn ?? "—"}</Link>
                          </td>
                          <td style={{ fontFamily: "monospace" }}>{u.serial ?? u.lotNumber ?? "—"}</td>
                          <td>{u.quantity}</td>
                          <td style={{ color: "var(--g-text-muted)" }}>{loc ? locationLabel(loc) : "—"}</td>
                          <td><span className={`g-badge ${CONDITION_BADGE[u.condition] ?? "g-badge-gray"}`}>{u.condition}</span></td>
                          <td>{u.ownership}</td>
                          <td>{u.customsStatus}</td>
                          <td><span className={`g-badge ${AVAILABILITY_BADGE[u.availability] ?? "g-badge-gray"}`}>{u.availability}</span></td>
                        </tr>
                        {expanded === u.id && (
                          <tr>
                            <td colSpan={9} style={{ background: "var(--g-hover)", padding: 16 }}>
                              {u.notes && <div style={{ marginBottom: 10, fontSize: 13 }}><strong>Notes:</strong> {u.notes}</div>}
                              {part?.rotable && (
                                <div style={{ marginBottom: 12, fontSize: 13, color: "var(--g-text-muted)" }}>
                                  TSN: {u.tsnHours ?? "—"}h · CSN: {u.csnCycles ?? "—"} cycles · TSO: {u.tsoHours ?? "—"}h · CSO: {u.csoCycles ?? "—"} cycles
                                </div>
                              )}
                              {canManage && (
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
                                  <div>
                                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Condition</div>
                                    <select className="g-select" style={{ fontSize: 12 }} disabled={busyId === u.id || conditionOptions.length === 0}
                                      value="" onChange={e => e.target.value && transition(u.id, "condition", e.target.value)}>
                                      <option value="">{conditionOptions.length === 0 ? "No moves" : "Transition to…"}</option>
                                      {conditionOptions.map(c => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Availability</div>
                                    <select className="g-select" style={{ fontSize: 12 }} disabled={busyId === u.id || availabilityOptions.length === 0}
                                      value="" onChange={e => e.target.value && transition(u.id, "availability", e.target.value)}>
                                      <option value="">{availabilityOptions.length === 0 ? "No moves" : "Transition to…"}</option>
                                      {availabilityOptions.map(a => <option key={a} value={a}>{a}</option>)}
                                    </select>
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Ownership</div>
                                    <select className="g-select" style={{ fontSize: 12 }} disabled={busyId === u.id}
                                      value="" onChange={e => e.target.value && transition(u.id, "ownership", e.target.value)}>
                                      <option value="">Set…</option>
                                      {OWNERSHIP_VALUES.filter(v => v !== u.ownership).map(v => <option key={v} value={v}>{v}</option>)}
                                    </select>
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Customs Status</div>
                                    <select className="g-select" style={{ fontSize: 12 }} disabled={busyId === u.id}
                                      value="" onChange={e => e.target.value && transition(u.id, "customsStatus", e.target.value)}>
                                      <option value="">Set…</option>
                                      {CUSTOMS_STATUS_VALUES.filter(v => v !== u.customsStatus).map(v => <option key={v} value={v}>{v}</option>)}
                                    </select>
                                  </div>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
