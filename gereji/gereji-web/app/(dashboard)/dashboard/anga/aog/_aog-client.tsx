"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { AlertOctagon, Plus, ChevronDown, ChevronRight, Pause, Play, ArrowRight, Clock, Pencil } from "lucide-react"
import { MILESTONE_ORDER } from "@/lib/anga/aog-milestones"

type Sla = { pausedMs: number; elapsedMs: number; remainingMs: number; breached: boolean } | null

type AogCase = {
  id: string
  customerId: string | null
  aircraftReg: string | null
  aircraftType: string | null
  operator: string | null
  station: string | null
  pnRequired: string | null
  criticality: string
  assignedOfficerId: string | null
  currentMilestone: string
  openedAt: Date | string
  targetResolutionAt: Date | string | null
  notes: string | null
  sla: Sla
  isPaused: boolean
}

type MilestoneEvent = { id: string; caseId: string; milestone: string; reachedAt: Date | string }
type PauseEvent = { id: string; caseId: string; reason: string; pausedAt: Date | string; resumedAt: Date | string | null }
type Customer = { id: string; name: string }
type Officer = { id: string; name: string | null }

const CRITICALITY_BADGE: Record<string, string> = { critical: "g-badge-red", high: "g-badge-orange", medium: "g-badge-blue" }
const CRITICALITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2 }
const PAUSE_REASONS = ["AWAITING_CUSTOMER", "PUBLIC_HOLIDAY", "CARRIER_DELAY", "CUSTOMS_QUERY"]

function fmtHours(ms: number) {
  const h = ms / 3_600_000
  const sign = h < 0 ? "-" : ""
  return `${sign}${Math.abs(h).toFixed(1)}h`
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const EMPTY_FORM = {
  customerId: "", aircraftReg: "", aircraftType: "", operator: "", station: "", pnRequired: "",
  criticality: "high", assignedOfficerId: "",
  targetResolutionAt: toLocalInput(new Date(Date.now() + 1000 * 60 * 60 * 24)),
  notes: "",
}

export function AngaAogCases({ initialCases, milestoneEvents, pauseEvents, customers, officers, canManage }: {
  initialCases: AogCase[]
  milestoneEvents: MilestoneEvent[]
  pauseEvents: PauseEvent[]
  customers: Customer[]
  officers: Officer[]
  canManage: boolean
}) {
  const router = useRouter()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [openOnly, setOpenOnly] = useState(true)
  const [pauseReasonById, setPauseReasonById] = useState<Record<string, string>>({})

  const customerName = useMemo(() => {
    const map: Record<string, string> = {}
    for (const c of customers) map[c.id] = c.name
    return map
  }, [customers])

  const officerName = useMemo(() => {
    const map: Record<string, string> = {}
    for (const o of officers) map[o.id] = o.name ?? "—"
    return map
  }, [officers])

  const milestonesByCase = useMemo(() => {
    const map: Record<string, MilestoneEvent[]> = {}
    for (const m of milestoneEvents) (map[m.caseId] ??= []).push(m)
    for (const k in map) map[k].sort((a, b) => new Date(a.reachedAt).getTime() - new Date(b.reachedAt).getTime())
    return map
  }, [milestoneEvents])

  const pausesByCase = useMemo(() => {
    const map: Record<string, PauseEvent[]> = {}
    for (const p of pauseEvents) (map[p.caseId] ??= []).push(p)
    for (const k in map) map[k].sort((a, b) => new Date(a.pausedAt).getTime() - new Date(b.pausedAt).getTime())
    return map
  }, [pauseEvents])

  const visible = useMemo(() => {
    let list = initialCases
    if (openOnly) list = list.filter(c => c.currentMilestone !== "DELIVERED")
    return [...list].sort((a, b) => {
      const breachDiff = Number(b.sla?.breached ?? false) - Number(a.sla?.breached ?? false)
      if (breachDiff !== 0) return breachDiff
      const critDiff = (CRITICALITY_RANK[a.criticality] ?? 9) - (CRITICALITY_RANK[b.criticality] ?? 9)
      if (critDiff !== 0) return critDiff
      const ra = a.sla?.remainingMs ?? Infinity
      const rb = b.sla?.remainingMs ?? Infinity
      return ra - rb
    })
  }, [initialCases, openOnly])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError("")
    const body = {
      ...form,
      customerId: form.customerId || null,
      assignedOfficerId: form.assignedOfficerId || null,
      targetResolutionAt: form.targetResolutionAt ? new Date(form.targetResolutionAt).toISOString() : null,
    }
    const res = await fetch("/api/anga/aog-cases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      setForm(EMPTY_FORM)
      setShowForm(false)
      router.refresh()
    } else {
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? "Failed to open AOG case.")
    }
    setSaving(false)
  }

  async function advance(id: string) {
    setBusyId(id)
    const res = await fetch(`/api/anga/aog-cases/${id}/advance`, { method: "POST" })
    if (res.ok) router.refresh()
    setBusyId(null)
  }

  async function pause(id: string) {
    const reason = pauseReasonById[id] ?? PAUSE_REASONS[0]
    setBusyId(id)
    const res = await fetch(`/api/anga/aog-cases/${id}/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    })
    if (res.ok) router.refresh()
    setBusyId(null)
  }

  async function resume(id: string) {
    setBusyId(id)
    const res = await fetch(`/api/anga/aog-cases/${id}/resume`, { method: "POST" })
    if (res.ok) router.refresh()
    setBusyId(null)
  }

  return (
    <>
      <Header title="Aviation Parts — AOG Cases" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">AOG <span className="jc-page-title-accent">Cases</span>.</h2>
            <p className="jc-page-sub">{visible.length} of {initialCases.length} case{initialCases.length === 1 ? "" : "s"}</p>
          </div>
          <div className="jc-page-actions" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" className="njc-check-input" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} />
              Open cases only (shift handover)
            </label>
            {canManage && (
              <button type="button" className="g-btn g-btn-primary jc-new-btn" onClick={() => setShowForm(v => !v)}>
                <Plus size={15} /> New AOG Case
              </button>
            )}
          </div>
        </div>

        {showForm && canManage && (
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-header"><span className="g-card-title">Open AOG Case</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
                <div className="g-form-group">
                  <label className="g-label">Customer</label>
                  <select className="g-select" value={form.customerId} onChange={e => setForm(f => ({ ...f, customerId: e.target.value }))}>
                    <option value="">— None —</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Aircraft Reg</label>
                  <input className="g-input" placeholder="5H-PWF" value={form.aircraftReg}
                    onChange={e => setForm(f => ({ ...f, aircraftReg: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Aircraft Type</label>
                  <input className="g-input" placeholder="ATR 72-600" value={form.aircraftType}
                    onChange={e => setForm(f => ({ ...f, aircraftType: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Operator</label>
                  <input className="g-input" value={form.operator}
                    onChange={e => setForm(f => ({ ...f, operator: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Station</label>
                  <input className="g-input" placeholder="DAR" value={form.station}
                    onChange={e => setForm(f => ({ ...f, station: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">PN Required</label>
                  <input className="g-input" value={form.pnRequired}
                    onChange={e => setForm(f => ({ ...f, pnRequired: e.target.value }))} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Criticality</label>
                  <select className="g-select" value={form.criticality} onChange={e => setForm(f => ({ ...f, criticality: e.target.value }))}>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Assigned Officer</label>
                  <select className="g-select" value={form.assignedOfficerId} onChange={e => setForm(f => ({ ...f, assignedOfficerId: e.target.value }))}>
                    <option value="">— Unassigned —</option>
                    {officers.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Target Resolution</label>
                  <input className="g-input" type="datetime-local" value={form.targetResolutionAt}
                    onChange={e => setForm(f => ({ ...f, targetResolutionAt: e.target.value }))} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Notes</label>
                  <input className="g-input" value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  {saving ? "Opening…" : "Open Case"}
                </button>
                <button type="button" className="g-btn g-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="g-card">
          {visible.length === 0 ? (
            <div className="g-empty">
              <AlertOctagon size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No AOG cases{openOnly ? " open" : ""}</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th></th><th>Aircraft</th><th>Customer</th><th>Milestone</th><th>Officer</th><th>Criticality</th><th>SLA</th>{canManage && <th>Actions</th>}</tr></thead>
                <tbody>
                  {visible.map(c => (
                    <Fragment key={c.id}>
                      <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(x => (x === c.id ? null : c.id))}>
                        <td style={{ width: 20 }}>{expanded === c.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                        <td style={{ fontWeight: 600 }}>
                          {c.sla?.breached && <AlertOctagon size={13} color="var(--st-red)" style={{ marginRight: 6, verticalAlign: -2 }} />}
                          {c.aircraftReg ?? "—"}
                        </td>
                        <td>{c.customerId ? (customerName[c.customerId] ?? "—") : "—"}</td>
                        <td><span className="g-badge g-badge-blue">{c.currentMilestone.replaceAll("_", " ")}</span>{c.isPaused && <span className="g-badge g-badge-gray" style={{ marginLeft: 6 }}><Pause size={10} style={{ verticalAlign: -1 }} /> paused</span>}</td>
                        <td>{c.assignedOfficerId ? (officerName[c.assignedOfficerId] ?? "—") : "—"}</td>
                        <td><span className={`g-badge ${CRITICALITY_BADGE[c.criticality] ?? "g-badge-gray"}`}>{c.criticality}</span></td>
                        <td>
                          {c.sla ? (
                            <span className={c.sla.breached ? "g-badge g-badge-red" : "g-badge g-badge-green"}>
                              <Clock size={10} style={{ verticalAlign: -1, marginRight: 3 }} />
                              {fmtHours(c.sla.remainingMs)} {c.sla.breached ? "over" : "left"}
                            </span>
                          ) : <span style={{ color: "var(--g-text-muted)" }}>No target set</span>}
                        </td>
                        {canManage && (
                          <td onClick={e => e.stopPropagation()} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <Link href={`/dashboard/anga/aog/${c.id}/edit`} className="g-btn g-btn-ghost g-btn-sm" aria-label={`Edit case ${c.aircraftReg ?? ""}`}><Pencil size={12} /></Link>
                            {c.isPaused ? (
                              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busyId === c.id} onClick={() => resume(c.id)}>
                                <Play size={12} /> Resume
                              </button>
                            ) : (
                              <>
                                <select className="g-select" style={{ fontSize: 12, padding: "4px 6px" }}
                                  value={pauseReasonById[c.id] ?? PAUSE_REASONS[0]}
                                  onChange={e => setPauseReasonById(m => ({ ...m, [c.id]: e.target.value }))}>
                                  {PAUSE_REASONS.map(r => <option key={r} value={r}>{r.replaceAll("_", " ")}</option>)}
                                </select>
                                <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busyId === c.id} onClick={() => pause(c.id)}>
                                  <Pause size={12} />
                                </button>
                                {c.currentMilestone !== "DELIVERED" && (
                                  <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busyId === c.id} onClick={() => advance(c.id)}>
                                    <ArrowRight size={12} />
                                  </button>
                                )}
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                      {expanded === c.id && (
                        <tr>
                          <td colSpan={canManage ? 8 : 7} style={{ background: "var(--g-hover)", padding: 16 }}>
                            {c.notes && <div style={{ marginBottom: 10, fontSize: 13 }}><strong>Notes:</strong> {c.notes}</div>}
                            <div style={{ marginBottom: 10, fontSize: 13, color: "var(--g-text-muted)" }}>
                              {c.station && <>Station: {c.station} · </>}
                              {c.aircraftType && <>Type: {c.aircraftType} · </>}
                              {c.pnRequired && <>PN: {c.pnRequired}</>}
                            </div>
                            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Timeline</div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                              {MILESTONE_ORDER.map(m => {
                                const reached = (milestonesByCase[c.id] ?? []).find(e => e.milestone === m)
                                return (
                                  <span key={m} className={`g-badge ${reached ? "g-badge-green" : "g-badge-gray"}`} title={reached ? new Date(reached.reachedAt).toLocaleString() : "not reached"}>
                                    {m.replaceAll("_", " ")}
                                  </span>
                                )
                              })}
                            </div>
                            {(pausesByCase[c.id] ?? []).length > 0 && (
                              <>
                                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Pauses</div>
                                <table className="g-table">
                                  <thead><tr><th>Reason</th><th>Paused</th><th>Resumed</th></tr></thead>
                                  <tbody>
                                    {(pausesByCase[c.id] ?? []).map(p => (
                                      <tr key={p.id}>
                                        <td>{p.reason.replaceAll("_", " ")}</td>
                                        <td>{new Date(p.pausedAt).toLocaleString()}</td>
                                        <td>{p.resumedAt ? new Date(p.resumedAt).toLocaleString() : <span className="g-badge g-badge-orange">ongoing</span>}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
