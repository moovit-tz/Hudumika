"use client"

/**
 * The Digital Service Card, laid out like the paper tag a garage hangs on the
 * mirror: who serviced it, "Serviced at ___ km", "Next service ___ km", and
 * each fluid / filter ticked as Checked or Changed, signed by the technician.
 *
 *  - ServiceCardSheet: renders one issued card (customer portal, asset record).
 *  - IssueServiceCard: the popup a technician or manager fills in to issue one
 *    from a finished booking. It records the odometer through the asset's
 *    readings endpoint (so schedules recalculate) and then issues the card.
 *
 * Stored on gulax_digital_service_cards without new columns:
 *  - meter_reading / meter_unit            → "Serviced at"
 *  - next_due_summary[0]                    → { label, due_meter, meter_unit, due_at }
 *  - template_snapshot.checklist            → [{ item, result: "checked" | "changed" }]
 */

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { CalendarCheck, CalendarClock, Check, ChevronLeft, ChevronRight, Gauge, Plus, Printer, ShieldCheck, Wrench, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"
import "./service-card.css"

/* ── Shared shape ────────────────────────────────────────────────────────── */

export type CheckResult = "checked" | "changed"
export interface ServiceCardData {
  id: string
  card_number: string
  asset_id: string
  customer_id?: string | null
  provider_name: string
  service_date: string
  meter_reading: number | string | null
  meter_unit: string | null
  components_serviced?: Array<{ name?: string; status?: string }> | null
  parts_fitted?: Array<{ name?: string; part_number?: string | null; quantity?: number }> | null
  findings?: string | null
  deferred_work?: Array<{ title?: string; reason?: string }> | null
  next_due_summary?: Array<Record<string, unknown>> | null
  template_snapshot?: Record<string, unknown> | null
  signed_off_name?: string | null
  signed_off_at?: string | null
  amendments?: Array<{ id?: string; reason?: string; amended_by_name?: string | null; created_at?: string }> | null
}
export interface ServiceCardAsset {
  name: string
  permanent_code?: string | null
  registration_or_hull?: string | null
  current_meter?: number | string | null
  meter_type?: string | null
}

/** The rows of the paper tag, in its order. */
export const CHECK_ITEMS = [
  "Engine oil", "Gearbox oil", "Differential oil", "Brake fluid", "Coolant", "Battery",
  "Air cleaner", "Oil filter", "Fuel filter", "Grease", "Tyres & pressure", "Lights",
] as const

const ROAD_UNITS = ["km", "miles"]
const UNIT_SHORT: Record<string, string> = { km: "km", miles: "mi", engine_hours: "h", hydraulic_hours: "h", flight_hours: "FH", cycles: "cyc" }
const unitShort = (u?: string | null) => UNIT_SHORT[u ?? "km"] ?? (u ?? "")
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
const fmtNum = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-GB"))
const fmtDay = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")

export function cardChecklist(c: ServiceCardData): Array<{ item: string; result: CheckResult }> {
  const raw = (c.template_snapshot as { checklist?: unknown } | null)?.checklist
  if (!Array.isArray(raw)) return []
  return raw.flatMap(r => {
    const item = typeof r?.item === "string" ? r.item : null
    const result = r?.result === "checked" || r?.result === "changed" ? r.result : null
    return item && result ? [{ item, result: result as CheckResult }] : []
  })
}

export function cardNextDue(c: ServiceCardData): { meter: number | null; unit: string | null; at: string | null } | null {
  const first = (c.next_due_summary ?? [])[0]
  if (!first) return null
  const meter = num(first.due_meter)
  const at = typeof first.due_at === "string" ? first.due_at : null
  if (meter === null && !at) return null
  return { meter, unit: typeof first.meter_unit === "string" ? first.meter_unit : c.meter_unit, at }
}

/* ── The card itself ─────────────────────────────────────────────────────── */

export function ServiceCardSheet({
  card,
  asset,
  onPrint,
  onBookNext,
}: {
  card: ServiceCardData
  asset?: ServiceCardAsset | null
  onPrint?: () => void
  onBookNext?: () => void
}) {
  const unit = unitShort(card.meter_unit)
  const at = num(card.meter_reading)
  const next = cardNextDue(card)
  const now = num(asset?.current_meter)
  const toGo = next?.meter != null && now !== null ? next.meter - now : null
  const daysLeft = next?.at ? Math.ceil((new Date(next.at).getTime() - Date.now()) / 86_400_000) : null
  const overdue = (toGo !== null && toGo <= 0) || (daysLeft !== null && daysLeft < 0)
  const checklist = cardChecklist(card)
  const done = (card.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name ?? "")
  const notDone = (card.components_serviced ?? []).filter(x => x?.status && x.status !== "completed").map(x => x.name ?? "")
  const parts = (card.parts_fitted ?? []).filter(p => p?.name)
  const deferred = (card.deferred_work ?? []).filter(d => d?.title || d?.reason)
  const amendments = (card.amendments ?? []).filter(a => a?.reason)
  const techRaw = (card.template_snapshot as { technician_name?: unknown } | null)?.technician_name
  const tech = typeof techRaw === "string" && techRaw.trim() ? techRaw : null
  const hasSummary = done.length > 0 || notDone.length > 0 || parts.length > 0 || !!card.findings || deferred.length > 0 || amendments.length > 0

  return (
    <article className="svc-sheet" aria-label={`Service card ${card.card_number}`}>
      <header className="svc-top">
        <span className="svc-top-ic" aria-hidden="true"><Wrench size={18} /></span>
        <div className="svc-top-who">
          <strong>{card.provider_name}</strong>
          <small>
            {asset?.name ?? "Vehicle"}
            {asset?.registration_or_hull ? ` · ${asset.registration_or_hull}` : ""}
            {asset?.permanent_code ? ` · ${asset.permanent_code}` : ""}
          </small>
        </div>
        <div className="svc-top-right">
          <span className="svc-verified-pill"><ShieldCheck size={12} aria-hidden="true" /> Signed</span>
          <div className="svc-top-no">
            <small>Card No.</small>
            <code>{card.card_number}</code>
          </div>
        </div>
      </header>

      <div className={`svc-body${checklist.length === 0 || !hasSummary ? " is-single" : ""}`}>
        <div className="svc-main-col">
          <div className="svc-km">
            <div className="svc-km-box">
              <span className="svc-km-lbl"><Gauge size={13} aria-hidden="true" /> Serviced at</span>
              <strong>{fmtNum(at)} <em>{unit}</em></strong>
              <small>{fmtDay(card.service_date)}</small>
            </div>
            <div className={`svc-km-box is-next${overdue ? " is-due" : ""}`}>
              <span className="svc-km-lbl"><CalendarClock size={13} aria-hidden="true" /> Next service</span>
              <strong>{next?.meter != null ? <>{fmtNum(next.meter)} <em>{unitShort(next.unit)}</em></> : next?.at ? fmtDay(next.at) : "Not set"}</strong>
              <small>
                {next?.meter != null && next?.at ? `or ${fmtDay(next.at)}` : next ? "" : "Ask workshop"}
                {toGo !== null && (overdue ? ` · Due now` : ` · ${fmtNum(toGo)} ${unitShort(next?.unit)} left`)}
                {toGo === null && daysLeft !== null && (overdue ? " · Due now" : ` · ${daysLeft}d left`)}
              </small>
            </div>
          </div>

          {checklist.length > 0 && (
            <section className="svc-checks-card" aria-label="Inspection checklist">
              <div className="svc-sec-head">
                <span>Multi-Point Checklist</span>
                <small>{checklist.filter(r => r.result === "changed").length} changed · {checklist.filter(r => r.result === "checked").length} checked</small>
              </div>
              <div className="svc-check-grid">
                {checklist.map(r => (
                  <div key={r.item} className="svc-check-cell">
                    <span className="svc-check-name">{r.item}</span>
                    <span className={`svc-check-tag is-${r.result}`}>
                      <Check size={11} aria-hidden="true" />
                      {r.result === "changed" ? "Changed" : "Checked"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {hasSummary && (
          <div className="svc-side-col">
            {(done.length > 0 || notDone.length > 0) && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Work Completed</span>
                {done.length > 0 && <p className="svc-info-txt">{done.join(" · ")}</p>}
                {notDone.length > 0 && <p className="svc-info-txt is-muted"><strong>Not completed:</strong> {notDone.join(" · ")}</p>}
              </div>
            )}

            {parts.length > 0 && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Parts &amp; Fluids Fitted</span>
                <div className="svc-parts-list">
                  {parts.map((p, idx) => (
                    <span key={idx} className="svc-part-chip">
                      <strong>{p.name}</strong>
                      {p.part_number ? ` · ${p.part_number}` : ""}
                      {Number(p.quantity) > 1 ? ` ×${Number(p.quantity)}` : ""}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {card.findings && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Technician Notes &amp; Findings</span>
                <p className="svc-info-txt">{card.findings}</p>
              </div>
            )}

            {deferred.length > 0 && (
              <div className="svc-info-box is-warn">
                <span className="svc-sec-lbl">Follow-Up Recommended</span>
                <p className="svc-info-txt">{deferred.map(d => `${d.title ?? ""}${d.reason ? ` (${d.reason})` : ""}`).join(" · ")}</p>
              </div>
            )}

            {amendments.length > 0 && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Amendments ({amendments.length})</span>
                <p className="svc-info-txt is-muted">{amendments.map(a => `${a.reason}${a.amended_by_name ? ` — ${a.amended_by_name}` : ""}`).join(" · ")}</p>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="svc-foot">
        <span>
          <ShieldCheck size={14} aria-hidden="true" /> Serviced by <strong>{tech ?? card.signed_off_name ?? card.provider_name}</strong>
          {card.signed_off_name && tech && card.signed_off_name !== tech ? <> · signed off by {card.signed_off_name}</> : null}
          {card.signed_off_at ? ` · ${fmtDay(card.signed_off_at)}` : ""}
        </span>
        <div className="svc-foot-acts svc-noprint">
          {onBookNext && (
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onBookNext}>
              <CalendarCheck size={13} /> Book next service
            </button>
          )}
          {onPrint && (
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onPrint}>
              <Printer size={13} /> Print card
            </button>
          )}
        </div>
      </footer>
    </article>
  )
}

/* ── Issue popup ─────────────────────────────────────────────────────────── */

type Outcome = "completed" | "deferred" | "not_done"
const OUTCOME_LABEL: Record<Outcome, string> = { completed: "Done", deferred: "Deferred", not_done: "Not done" }
type PartRow = { name: string; part_number: string; quantity: string }

export interface IssueBooking {
  id: string
  booking_number: string
  asset_id: string
  customer_id: string
  status: string
  asset_name?: string | null
  registration_or_hull?: string | null
  asset_meter?: number | string | null
  asset_meter_unit?: string | null
  requested_tasks?: Array<{ title: string; service_item_id?: string }> | null
}

const addMonths = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10) }

export function IssueServiceCard({ b, onClose, onIssued }: { b: IssueBooking; onClose: () => void; onIssued: (cardNumber: string) => void }) {
  const unit = b.asset_meter_unit ?? "km"
  const road = ROAD_UNITS.includes(unit)
  const lastMeter = num(b.asset_meter)
  const tasks = b.requested_tasks ?? []
  const [step, setStep] = useState<1 | 2>(1)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [reading, setReading] = useState(lastMeter ? String(Math.round(lastMeter)) : "")
  const [every, setEvery] = useState(road ? "5000" : "")
  const [nextBy, setNextBy] = useState(road ? addMonths(6) : "")
  const [checks, setChecks] = useState<Record<string, CheckResult>>({})
  const [outcomes, setOutcomes] = useState<Record<number, Outcome>>(() => {
    const init: Record<number, Outcome> = {}
    if (b.status === "completed") tasks.forEach((_, i) => { init[i] = "completed" })
    return init
  })
  const [deferReasons, setDeferReasons] = useState<Record<number, string>>({})
  const [parts, setParts] = useState<PartRow[]>([])
  const [notes, setNotes] = useState("")

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose, busy])

  const readingN = num(reading)
  const nextMeter = readingN !== null && num(every) ? readingN + Number(every) : null
  const checkedCount = Object.keys(checks).length

  const toggle = (item: string, r: CheckResult) =>
    setChecks(prev => { const n = { ...prev }; if (n[item] === r) delete n[item]; else n[item] = r; return n })

  function stepOneOk(): boolean {
    setErr("")
    if (readingN === null || !(readingN > 0)) { setErr(`Enter the ${road ? "odometer" : "meter"} reading the work was done at.`); return false }
    if (lastMeter !== null && readingN < lastMeter) { setErr(`The last recorded reading is ${fmtNum(lastMeter)} ${unitShort(unit)}. A lower reading needs a correction on the asset record first.`); return false }
    if (every && !(Number(every) > 0)) { setErr("The service interval must be more than zero."); return false }
    if (nextBy && new Date(nextBy).getTime() <= Date.now()) { setErr("The next service date must be in the future."); return false }
    if (road && checkedCount === 0) { setErr("Tick at least one item as Checked or Changed."); return false }
    return true
  }

  async function issue() {
    if (!stepOneOk()) { setStep(1); return }
    const unset = tasks.findIndex((_, i) => !outcomes[i])
    if (unset >= 0) { setErr(`Choose what happened to “${tasks[unset].title}”.`); return }
    const noReason = tasks.findIndex((_, i) => outcomes[i] === "deferred" && !deferReasons[i]?.trim())
    if (noReason >= 0) { setErr(`Say why “${tasks[noReason].title}” was deferred.`); return }
    if (b.status === "completed" && tasks.some((_, i) => outcomes[i] !== "completed")) {
      setErr("This booking was signed off as fully done. If some work was deferred, sign it off as Partly done instead."); return
    }
    if (b.status === "partially_completed" && tasks.length > 0 && tasks.every((_, i) => outcomes[i] === "completed")) {
      setErr("This booking was signed off as partly done, so at least one task should be deferred or not done."); return
    }
    const badPart = parts.find(p => (p.name.trim() || p.part_number.trim()) && !(Number(p.quantity) > 0))
    if (badPart) { setErr(`Enter a quantity for ${badPart.name || badPart.part_number}.`); return }

    setBusy(true); setErr("")
    // 1. The odometer goes on the asset's own record, so its service schedule recalculates.
    if (readingN !== null && (lastMeter === null || readingN > lastMeter)) {
      const r = await fetch(`/api/gulax-v2/service-plans/assets/${b.asset_id}/readings`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reading_value: readingN, unit, source: "service_visit", request_key: `svc-card-${b.id}-${readingN}` }),
      })
      if (!r.ok) {
        const d = await r.json().catch(() => ({}))
        setBusy(false); setErr(d.error ?? "Could not record the odometer reading"); return
      }
    }
    // 2. The card.
    const res = await fetch("/api/gulax-v2/service-cards", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset_id: b.asset_id,
        customer_id: b.customer_id,
        booking_id: b.id,
        meter_reading: readingN,
        meter_unit: unit,
        template_snapshot: { layout: "service_tag", checklist: CHECK_ITEMS.filter(i => checks[i]).map(item => ({ item, result: checks[item] })) },
        next_due_summary: nextMeter !== null || nextBy
          ? [{ label: "Next service", due_meter: nextMeter, meter_unit: unit, due_at: nextBy ? new Date(`${nextBy}T00:00:00`).toISOString() : null }]
          : [],
        components_serviced: tasks.map((t, i) => ({ name: t.title, status: outcomes[i], ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) })),
        deferred_work: tasks.flatMap((t, i) => outcomes[i] === "deferred"
          ? [{ title: t.title, reason: deferReasons[i].trim(), ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) }]
          : []),
        parts_fitted: parts
          .filter(p => p.name.trim() || p.part_number.trim())
          .map(p => ({ name: p.name.trim() || p.part_number.trim(), part_number: p.part_number.trim() || null, quantity: Number(p.quantity) })),
        findings: notes.trim() || null,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setErr(d.error ?? "Could not issue the service card"); return }
    onIssued(d.card?.card_number ?? "")
  }

  const items = useMemo(() => (road ? [...CHECK_ITEMS] : []), [road])

  const body = (
    <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal svc-modal" role="dialog" aria-modal="true" aria-label={`Issue service card for ${b.booking_number}`}>
        <div className="g-modal-header">
          <div className="g-modal-title">Service card · {b.asset_name ?? b.booking_number}{b.registration_or_hull ? ` (${b.registration_or_hull})` : ""}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close" disabled={busy}><X size={15} /></button>
        </div>
        <ol className="svc-steps" aria-label="Steps">
          <li className={step === 1 ? "is-on" : "is-done"}><span>1</span> Readings &amp; checks</li>
          <li className={step === 2 ? "is-on" : ""}><span>2</span> Work, parts &amp; notes</li>
        </ol>
        <div className="g-modal-body svc-modal-body">
          {step === 1 ? (
            <>
              <div className="svc-form-km">
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-at">Serviced at ({unitShort(unit)})</label>
                  <NumberInput id="svc-at" className="g-input" min={0} step="1" value={reading} onChange={e => setReading(e.target.value)} autoFocus />
                  <small className="svc-hint">{lastMeter ? `Last recorded ${fmtNum(lastMeter)} ${unitShort(unit)}` : "No reading on record yet"}</small>
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-int">Next service in ({unitShort(unit)})</label>
                  <NumberInput id="svc-int" className="g-input" min={0} step="1" value={every} onChange={e => setEvery(e.target.value)} />
                  <small className="svc-hint">{nextMeter !== null ? `Next service at ${fmtNum(nextMeter)} ${unitShort(unit)}` : "Leave empty for date only"}</small>
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-by">Or by date</label>
                  <input id="svc-by" type="date" className="g-input" value={nextBy} onChange={e => setNextBy(e.target.value)} />
                  <small className="svc-hint">Whichever comes first</small>
                </div>
              </div>
              {items.length > 0 && (
                <fieldset className="svc-checks">
                  <legend className="g-label">Tick each item: Checked or Changed ({checkedCount} of {items.length})</legend>
                  {items.map(item => (
                    <div key={item} className="svc-check">
                      <span>{item}</span>
                      <div role="radiogroup" aria-label={item}>
                        {(["checked", "changed"] as const).map(r => (
                          <button key={r} type="button" role="radio" aria-checked={checks[item] === r}
                            className={checks[item] === r ? "is-on" : ""} onClick={() => toggle(item, r)}>
                            {r === "checked" ? "Checked" : "Changed"}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </fieldset>
              )}
            </>
          ) : (
            <div className="svc-form-work">
              {tasks.length > 0 && (
                <fieldset className="svc-tasks">
                  <legend className="g-label">What happened to each task</legend>
                  {tasks.map((t, i) => (
                    <div key={i} className="svc-task">
                      <div className="svc-task-row">
                        <span>{t.title}</span>
                        <div role="radiogroup" aria-label={`Outcome for ${t.title}`} className="svc-seg">
                          {(Object.keys(OUTCOME_LABEL) as Outcome[]).map(o => (
                            <button key={o} type="button" role="radio" aria-checked={outcomes[i] === o} className={outcomes[i] === o ? "is-on" : ""}
                              onClick={() => setOutcomes(prev => ({ ...prev, [i]: o }))}>{OUTCOME_LABEL[o]}</button>
                          ))}
                        </div>
                      </div>
                      {outcomes[i] === "deferred" && (
                        <input className="g-input" aria-label={`Why ${t.title} was deferred`} placeholder="Why it was deferred, and when it is due"
                          value={deferReasons[i] ?? ""} onChange={e => setDeferReasons(prev => ({ ...prev, [i]: e.target.value }))} />
                      )}
                    </div>
                  ))}
                </fieldset>
              )}
              <div className="svc-parts">
                <span className="g-label">Parts fitted</span>
                {parts.map((p, i) => (
                  <div key={i} className="svc-part">
                    <input className="g-input" aria-label="Part name" placeholder="Part" value={p.name}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                    <input className="g-input" aria-label="Part number or serial" placeholder="Part no." value={p.part_number}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, part_number: e.target.value } : x))} />
                    <NumberInput className="g-input" aria-label="Quantity" min={0} step="any" value={p.quantity}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost" aria-label="Remove part" onClick={() => setParts(prev => prev.filter((_, j) => j !== i))}><X size={13} /></button>
                  </div>
                ))}
                {parts.length < 4 && (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" style={{ justifySelf: "start" }} onClick={() => setParts(prev => [...prev, { name: "", part_number: "", quantity: "1" }])}><Plus size={13} /> Add part</button>
                )}
              </div>
              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="svc-notes">Notes for the owner (optional)</label>
                <textarea id="svc-notes" className="g-textarea" rows={3} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="What you found, and anything to watch before the next service" />
              </div>
            </div>
          )}
          {err && <div className="svc-alert" role="alert">{err}</div>}
        </div>
        <div className="g-modal-footer">
          {step === 1 ? (
            <>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => { if (stepOneOk()) setStep(2) }}>Next <ChevronRight size={14} /></button>
            </>
          ) : (
            <>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setErr(""); setStep(1) }} disabled={busy}><ChevronLeft size={14} /> Back</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={issue} disabled={busy}><ShieldCheck size={14} /> {busy ? "Issuing…" : "Sign and issue card"}</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
  return typeof document === "undefined" ? null : createPortal(body, document.body)
}
