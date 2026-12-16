"use client"

/**
 * "This step": what has to be done before the job can leave its current stage.
 *
 * Some checks are read from the job itself (diagnosis written, work quoted, invoice raised, an
 * OBD report attached…), the rest are ticked by staff. Ticks, notes and proof live in the job's
 * workflow (lib/job-workflow.ts), shared with the other tabs through useJobWorkflow. Work lines
 * marked "needs proof" can't be ticked until a photo, video or report is attached. When the last
 * required check is done the job moves to the next stage after a short, cancellable countdown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, Check, ChevronLeft, ChevronRight, CircleDashed, Info, MessageSquarePlus, Sparkles, Undo2, X } from "lucide-react"
import { STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { evidenceFor, type Workflow } from "@/lib/job-workflow"
import type { JobWorkflow } from "./use-job-workflow"
import { ProofButton, ProofModal } from "./job-proof"

export type StepAction = "item" | "part" | "invoice" | "actions" | "edit"

type Check = {
  id: string
  label: string
  hint?: string
  kind: "auto" | "manual" | "choice"
  done: boolean
  /** Shown but not needed to move on. */
  optional?: boolean
  action?: { label: string; run: StepAction }
  /** Proof can be attached to this check (photo/video/report). */
  proof?: boolean
}

export type StepFacts = {
  hasVehicle: boolean
  hasCustomer: boolean
  isEquipment: boolean
  /** "Aircon unit", "Vehicle"… */
  unitName: string
  fuelGauge: boolean
  description: string | null
  diagnosis: string | null
  hasInspection: boolean
  items: { id: string; description: string }[]
  liveParts: number
  invoiced: boolean
}

export const LIFECYCLE: HudumikaStage[] = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check", "ready", "delivered"]
const COUNTDOWN = 4
const TILE_H = 64
const GAP = 10
const MIN_W = 300

/** The checks for a stage, and where the job goes once they are done. Exported for the report. */
export function planFor(stage: HudumikaStage, f: StepFacts, wf: Workflow): { checks: Check[]; next: HudumikaStage | null; goal: string } {
  const ticked = (id: string) => Boolean(wf.checks?.[stage]?.[id])
  const manual = (id: string, label: string, hint?: string, proof = true): Check => ({ id, label, hint, kind: "manual", done: ticked(id), proof })
  switch (stage) {
    case "received":
      return {
        goal: "Book the job in properly before anyone starts on it.",
        next: "diagnosing",
        checks: [
          { id: "who", label: `${f.unitName} and customer recorded`, kind: "auto", done: f.hasVehicle && f.hasCustomer, action: { label: "Edit job card", run: "edit" } },
          { id: "complaint", label: "Customer's complaint written down", kind: "auto", done: Boolean(f.description?.trim()), action: { label: "Edit job card", run: "edit" } },
          { id: "inspection", label: "Check-in inspection done", hint: f.fuelGauge ? "Checklist, fuel level and damage map" : "Checklist and damage map", kind: "auto", done: f.hasInspection, action: { label: "Do inspection", run: "edit" }, proof: true },
          manual("handover", f.isEquipment ? "Access, keys and contact person confirmed" : "Keys and belongings logged with the customer"),
        ],
      }
    case "diagnosing": {
      const scan = (wf.evidence ?? []).some(e => e.stage === "diagnosing" && e.target === "scan")
      return {
        goal: "Find the fault, price the work and get the customer's go-ahead.",
        next: wf.parts_on_order === undefined ? null : wf.parts_on_order ? "awaiting_parts" : "in_progress",
        checks: [
          { id: "diagnosis", label: "Diagnosis written", kind: "auto", done: Boolean(f.diagnosis?.trim()), action: { label: "Write diagnosis", run: "edit" } },
          { id: "scan", label: f.isEquipment ? "Diagnostic or test report attached" : "OBD scan report attached", hint: f.isEquipment ? "Attach the readings (PDF, CSV) or a photo of the display" : "Attach the scan tool's report (PDF, CSV) or a photo of the codes", kind: "auto", done: scan, optional: true, proof: true },
          { id: "quoted", label: "Work and parts added to the job", kind: "auto", done: f.items.length > 0, action: { label: "Add item", run: "item" } },
          manual("approved", "Customer approved the work and price", "Send a supplementary estimate from Actions if they need it in writing", false),
          { id: "parts", label: "Waiting for parts from a supplier?", hint: "Decides the next step: Awaiting parts, or straight to In progress", kind: "choice", done: wf.parts_on_order !== undefined },
        ],
      }
    }
    case "awaiting_parts":
      return {
        goal: "Hold the job until everything ordered is in the workshop.",
        next: "in_progress",
        checks: [
          manual("arrived", "All ordered parts have arrived", "Attach the delivery note or a photo if you have one"),
          { id: "issued", label: "Parts issued from stock to this job", hint: "Not needed for parts bought outside stock", kind: "auto", done: f.liveParts > 0, optional: true, action: { label: "Issue part", run: "part" } },
        ],
      }
    case "in_progress":
      return {
        goal: "Tick each line as the work is finished. Lines that need proof take a photo, video or report first.",
        next: "quality_check",
        checks: f.items.length === 0
          ? [{ id: "none", label: "Add the work being done", kind: "auto", done: false, action: { label: "Add item", run: "item" } }]
          : f.items.map(it => {
              const id = `line:${it.id}`
              const needs = Boolean(wf.proof_required?.[id])
              return { ...manual(id, `Done: ${it.description}`, needs ? "Needs proof before it can be ticked" : undefined), done: Boolean(wf.checks?.in_progress?.[id]) }
            }),
      }
    case "quality_check":
      return {
        goal: "Check the work before the customer sees it.",
        next: "ready",
        checks: [
          manual("test", f.isEquipment ? "Function test passed: runs to spec under load" : "Road test passed", "A short video is good proof"),
          manual("leaks", "No leaks, warning lights or loose fittings"),
          manual("levels", "Fasteners torqued and fluid levels topped up", undefined, false),
          manual("clean", "Cleaned, and old parts bagged for the customer"),
        ],
      }
    case "ready":
      return {
        goal: "Bill it, tell the customer, and hand it over.",
        next: "delivered",
        checks: [
          { id: "invoice", label: "Invoice created", kind: "auto", done: f.invoiced, action: { label: "Create invoice", run: "invoice" } },
          manual("notified", "Customer told it's ready to collect", undefined, false),
          manual("handed", "Handed over to the customer", "A photo at handover protects both sides"),
        ],
      }
    default:
      return { goal: "", next: null, checks: [] }
  }
}

export function JobSteps({ jobId, stage, facts, flow, forward, busy, canEdit, onMove, onAction }: {
  jobId: string
  stage: HudumikaStage
  facts: StepFacts
  flow: JobWorkflow
  forward: HudumikaStage[]
  busy: boolean
  canEdit: boolean
  onMove: (stage: HudumikaStage) => Promise<boolean>
  onAction: (a: StepAction) => void
}) {
  const { wf } = flow
  // Auto-advance only after someone acts here — never just because the page was opened.
  const [armed, setArmed] = useState(false)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [proofFor, setProofFor] = useState<{ target: string; title: string; line: boolean } | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState("")
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => { setArmed(false); setCountdown(null) }, [stage])

  const { checks, next: planned, goal } = useMemo(() => planFor(stage, facts, wf), [stage, facts, wf])
  // Only a stage the job is actually allowed to move to.
  const next = planned && forward.some(f => f === planned) ? planned : null
  const required = checks.filter(c => !c.optional)
  const doneCount = required.filter(c => c.done).length
  const allDone = required.length > 0 && doneCount === required.length
  const closed = stage === "delivered" || stage === "cancelled"
  const saving = flow.saving

  async function toggle(c: Check) {
    const proofCount = evidenceFor(wf, c.id).length
    if (!c.done && wf.proof_required?.[c.id] && proofCount === 0) {
      flow.setError("This needs proof first: attach a photo, video or report.")
      setProofFor({ target: c.id, title: c.label, line: c.id.startsWith("line:") })
      return
    }
    setArmed(true)
    await flow.apply({ op: "check", stage, id: c.id, done: !c.done })
  }

  function choose(partsOnOrder: boolean) {
    setArmed(true)
    void flow.apply({ op: "parts_on_order", value: partsOnOrder })
  }

  const stopCountdown = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    setCountdown(null)
  }, [])

  const moveRef = useRef(onMove)
  useEffect(() => { moveRef.current = onMove }, [onMove])
  const ready = armed && allDone && Boolean(next) && !closed && !busy && !saving

  // Everything done after a user action → start the countdown…
  useEffect(() => {
    if (!ready || countdown !== null) return
    setCountdown(COUNTDOWN)
    timer.current = setInterval(() => setCountdown(c => (c === null ? null : c - 1)), 1000)
  }, [ready, countdown])

  // …and stop it if a tick is taken back meanwhile.
  useEffect(() => {
    if (countdown !== null && (!allDone || !armed)) stopCountdown()
  }, [allDone, armed, countdown, stopCountdown])

  // At zero, move once.
  useEffect(() => {
    if (countdown !== 0 || !next) return
    stopCountdown()
    setArmed(false)
    void moveRef.current(next)
  }, [countdown, next, stopCountdown])

  useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])

  // ── Fit tiles to the space; page the rest ──
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const gridRef = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const cols = Math.max(1, Math.floor((box.w + GAP) / (MIN_W + GAP)))
  const rows = Math.max(1, Math.floor((box.h + GAP) / (TILE_H + GAP)))
  const per = cols * rows
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(checks.length / per))
  const pg = Math.min(page, pages - 1)
  const shown = checks.slice(pg * per, pg * per + per)
  useEffect(() => setPage(0), [stage])

  async function addNote() {
    if (!note.trim()) return
    if (await flow.apply({ op: "note", stage, text: note })) { setNote(""); setNoteOpen(false) }
  }

  if (closed) {
    return (
      <div className="jst-closed">
        <Sparkles size={22} aria-hidden="true" />
        <strong>{stage === "delivered" ? "This job is delivered." : "This job was cancelled."}</strong>
        <span className="g-td-muted">{stage === "delivered" ? "Every step was completed. Open Actions ▸ Job report to share or save it as a PDF." : facts.isEquipment ? "It stays in this unit's history." : "It stays in the vehicle's history."}</span>
      </div>
    )
  }

  const stepNo = LIFECYCLE.indexOf(stage) + 1
  const pct = required.length ? Math.round((doneCount / required.length) * 100) : 0
  const stageNotes = (wf.notes ?? []).filter(n => n.stage === stage).length

  return (
    <div className="jst">
      <div className="jst-head">
        <div className="jst-title">
          <span className="jst-eyebrow">Step {stepNo} of {LIFECYCLE.length}</span>
          <strong>{STAGE_LABEL[stage]}</strong>
          <span className="g-td-muted">{goal}</span>
        </div>
        <div className="jst-progress" aria-label={`${doneCount} of ${required.length} done`}>
          <div className="jst-progress-top">
            <span><strong>{doneCount}</strong> of {required.length} done</span>
            <span className="g-td-muted">
              {next ? <>Next: {STAGE_LABEL[next]} <ArrowRight size={12} /></> : stage === "diagnosing" ? "Answer the parts question to set the next step" : ""}
            </span>
          </div>
          <div className="jst-bar"><div className={`jst-bar-fill${allDone ? " is-done" : ""}`} style={{ width: `${pct}%` }} /></div>
        </div>
      </div>

      {flow.error && !proofFor && (
        <p role="alert" className="jst-err">{flow.error} <button type="button" className="jcx-icon-btn" onClick={() => flow.setError("")} aria-label="Dismiss"><X size={13} /></button></p>
      )}

      <div ref={gridRef} className="jst-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, ${TILE_H}px)` }}>
        {box.w > 0 && shown.map(c => {
          const proofCount = evidenceFor(wf, c.id).length
          const needs = Boolean(wf.proof_required?.[c.id])
          return (
            <div key={c.id} className={`jst-check${c.done ? " is-done" : ""}${c.optional ? " is-optional" : ""}`}>
              {c.kind === "manual" ? (
                <button type="button" className="jst-box" role="checkbox" aria-checked={c.done} onClick={() => void toggle(c)} disabled={saving || busy || !canEdit}
                  aria-label={c.label}>
                  {c.done && <Check size={15} />}
                </button>
              ) : (
                <span className={`jst-auto${c.done ? " is-done" : ""}`} aria-hidden="true">{c.done ? <Check size={15} /> : <CircleDashed size={15} />}</span>
              )}
              <div className="jst-text">
                <span className="jst-label">{c.label}{c.optional && <em> · optional</em>}</span>
                {c.hint
                  ? <span className={`jst-hint${needs && !proofCount ? " is-warn" : ""}`}>{c.hint}</span>
                  : c.kind === "auto" && <span className="jst-hint"><Info size={11} /> {c.done ? "Done on the job card" : "Ticks itself when done"}</span>}
              </div>
              {c.proof && (
                <ProofButton count={proofCount} required={needs} label={c.label}
                  onClick={() => setProofFor({ target: c.id, title: c.label.replace(/^Done: /, ""), line: c.id.startsWith("line:") })} />
              )}
              {c.kind === "choice" ? (
                <div className="jst-choice" role="radiogroup" aria-label={c.label}>
                  <button type="button" role="radio" aria-checked={wf.parts_on_order === true} className={wf.parts_on_order === true ? "is-on" : ""} onClick={() => choose(true)} disabled={saving || busy || !canEdit}>Yes</button>
                  <button type="button" role="radio" aria-checked={wf.parts_on_order === false} className={wf.parts_on_order === false ? "is-on" : ""} onClick={() => choose(false)} disabled={saving || busy || !canEdit}>No</button>
                </div>
              ) : c.action && !c.done && canEdit ? (
                <button type="button" className="g-btn g-btn-sm g-btn-outline jst-act" onClick={() => { setArmed(true); onAction(c.action!.run) }}>{c.action.label}</button>
              ) : null}
            </div>
          )
        })}
      </div>

      <div className="jst-foot">
        <div className="jst-foot-left">
          {pages > 1 && (
            <div className="jst-pager">
              <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous checks"><ChevronLeft size={15} /></button>
              <span>{pg + 1} / {pages}</span>
              <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="More checks"><ChevronRight size={15} /></button>
            </div>
          )}
          {canEdit && (
            <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setNoteOpen(true)}>
              <MessageSquarePlus size={14} /> Note{stageNotes ? ` (${stageNotes})` : ""}
            </button>
          )}
        </div>
        {countdown !== null && next ? (
          <div className="jst-advance" role="status">
            All done. Moving to <strong>{STAGE_LABEL[next]}</strong> in {countdown}s
            <button type="button" className="g-btn g-btn-sm g-btn-outline" onClick={() => { stopCountdown(); setArmed(false) }}><Undo2 size={13} /> Stay here</button>
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => { stopCountdown(); setArmed(false); void onMove(next) }}>Move now</button>
          </div>
        ) : allDone && next ? (
          <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => void onMove(next)} disabled={busy || !canEdit}>
            {busy ? "Moving…" : <>Move to {STAGE_LABEL[next]} <ArrowRight size={14} /></>}
          </button>
        ) : (
          <span className="g-td-muted jst-wait">{required.length - doneCount} still to do</span>
        )}
      </div>

      {proofFor && (
        <ProofModal jobId={jobId} flow={flow} stage={proofFor.line ? "in_progress" : stage} target={proofFor.target} title={proofFor.title}
          canEdit={canEdit} canRequire={canEdit && proofFor.line} onClose={() => { setProofFor(null); flow.setError("") }} />
      )}

      {noteOpen && (
        <div className="g-modal-backdrop jcx-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setNoteOpen(false) }}>
          <div className="g-modal jcx-modal" role="dialog" aria-modal="true" aria-label={`Note for ${STAGE_LABEL[stage]}`}>
            <div className="g-modal-header jcx-modal-head">
              <div className="g-modal-title jcx-modal-title"><MessageSquarePlus size={17} /> Note · {STAGE_LABEL[stage]}</div>
              <button type="button" className="jcx-icon-btn" onClick={() => setNoteOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="g-modal-body jcx-modal-body">
              <label className="g-label" htmlFor="jst-note">What happened at this step</label>
              <textarea id="jst-note" className="g-textarea" rows={4} value={note} onChange={e => setNote(e.target.value)} autoFocus maxLength={2000}
                placeholder="e.g. Customer asked to keep the old battery" />
              <p className="g-td-sm" style={{ margin: "6px 0 0" }}>Notes appear in the Notes tab and in the job report.</p>
            </div>
            <div className="g-modal-footer jcx-modal-foot">
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setNoteOpen(false)}>Cancel</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void addNote()} disabled={saving || !note.trim()}>{saving ? "Saving…" : "Add note"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
