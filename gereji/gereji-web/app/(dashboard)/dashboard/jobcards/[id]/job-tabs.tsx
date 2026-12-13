"use client"

/**
 * The other tabs, tied to the step work: a work line's done/proof state, whether ordered parts
 * have arrived, the quality-check results beside the check-in inspection, and an activity
 * timeline of ticks, proof and step notes. All read the same workflow as "This step".
 */
import { useState } from "react"
import { Check, CircleDashed, ClipboardCheck, MessageSquarePlus, Paperclip, ShieldCheck, Trash2, Truck } from "lucide-react"
import { STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { CHECK_NAMES, evidenceFor, type Workflow } from "@/lib/job-workflow"
import { evidenceUrl, type JobWorkflow } from "./use-job-workflow"
import { ProofButton, ProofModal, ProofThumbs } from "./job-proof"

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

/** Work line: done (from the In progress step) or to do. */
export function LineStatus({ wf, lineId }: { wf: Workflow; lineId: string }) {
  const at = wf.checks?.in_progress?.[`line:${lineId}`]
  return at
    ? <span className="g-badge g-badge-green" title={`Ticked done ${when(at)}`}><Check size={11} /> Done</span>
    : <span className="g-badge g-badge-gray"><CircleDashed size={11} /> To do</span>
}

/** Work line proof button + its popup (managers can mark it "needs proof"). */
export function LineProof({ jobId, flow, lineId, label, canEdit }: { jobId: string; flow: JobWorkflow; lineId: string; label: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const target = `line:${lineId}`
  return (
    <>
      <ProofButton count={evidenceFor(flow.wf, target).length} required={Boolean(flow.wf.proof_required?.[target])} label={label} onClick={() => setOpen(true)} />
      {open && <ProofModal jobId={jobId} flow={flow} stage="in_progress" target={target} title={label} canEdit={canEdit} canRequire={canEdit} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Parts tab: what the steps say about parts. */
export function PartsStatus({ wf }: { wf: Workflow }) {
  if (wf.parts_on_order === undefined) return <span className="jtb-chip">Parts question not answered yet (Diagnosing)</span>
  if (!wf.parts_on_order) return <span className="jtb-chip">No parts on order</span>
  const arrived = wf.checks?.awaiting_parts?.arrived
  return arrived
    ? <span className="jtb-chip is-ok"><Truck size={13} /> Ordered parts arrived {when(arrived)}</span>
    : <span className="jtb-chip is-warn"><Truck size={13} /> Waiting for ordered parts</span>
}

const QC: [string, string][] = [
  ["test", "Road / function test"], ["leaks", "No leaks, warning lights or loose fittings"],
  ["levels", "Fasteners torqued, fluids topped up"], ["clean", "Cleaned, old parts bagged"],
]

/** Inspection tab: the quality check (and check-in proof) beside the check-in inspection. */
export function QualityPanel({ jobId, wf }: { jobId: string; wf: Workflow }) {
  const qc = wf.checks?.quality_check ?? {}
  const done = QC.filter(([k]) => qc[k]).length
  const proof = (wf.evidence ?? []).filter(e => e.stage === "quality_check" || e.stage === "received")
  return (
    <div className="jcx-panel">
      <div className="jcx-panel-head"><span><ShieldCheck size={14} /> Quality check</span><span className="g-td-muted">{done} / {QC.length} passed</span></div>
      <ul className="jtb-qc">
        {QC.map(([k, label]) => (
          <li key={k} className={qc[k] ? "is-ok" : ""}>
            {qc[k] ? <Check size={13} /> : <CircleDashed size={13} />}<span>{label}</span>{qc[k] && <small>{when(qc[k])}</small>}
          </li>
        ))}
      </ul>
      {proof.length > 0 && (
        <>
          <div className="jcx-panel-head" style={{ marginTop: 4 }}><span><Paperclip size={14} /> Check-in &amp; QC proof</span></div>
          <ProofThumbs items={proof.slice(0, 6)} url={f => evidenceUrl(jobId, f)} />
        </>
      )}
    </div>
  )
}

type Event = { at: string; stage: string; kind: "tick" | "note" | "proof"; text: string; id?: string }

/** Notes tab: step notes and everything ticked or attached, newest first. */
export function ActivityTimeline({ jobId, flow, stage, canEdit, lineNames }: {
  jobId: string; flow: JobWorkflow; stage: HudumikaStage; canEdit: boolean; lineNames: Record<string, string>
}) {
  const [text, setText] = useState("")
  const [proofOpen, setProofOpen] = useState(false)
  const wf = flow.wf
  const label = (st: string, id: string) => id.startsWith("line:") ? `Done: ${lineNames[id.slice(5)] ?? "work line"}` : CHECK_NAMES[`${st}.${id}`] ?? id
  const events: Event[] = [
    ...Object.entries(wf.checks ?? {}).flatMap(([st, ids]) => Object.entries(ids).map(([id, at]) => ({ at, stage: st, kind: "tick" as const, text: label(st, id) }))),
    ...(wf.notes ?? []).map(n => ({ at: n.at, stage: n.stage, kind: "note" as const, text: n.text, id: n.id })),
    ...(wf.evidence ?? []).map(e => ({ at: e.at, stage: e.stage, kind: "proof" as const, text: `${e.kind === "document" ? "Report" : e.kind === "video" ? "Video" : "Photo"} attached: ${e.caption || e.name}` })),
  ].sort((a, b) => b.at.localeCompare(a.at))

  async function add() {
    if (text.trim() && await flow.apply({ op: "note", stage, text })) setText("")
  }

  return (
    <div className="jcx-panel jtb-timeline">
      <div className="jcx-panel-head">
        <span><ClipboardCheck size={14} /> Step notes &amp; activity</span>
        {canEdit && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setProofOpen(true)}><Paperclip size={13} /> Add proof</button>}
      </div>
      {canEdit && stage !== "delivered" && stage !== "cancelled" && (
        <div className="jtb-add">
          <input className="g-input" value={text} onChange={e => setText(e.target.value)} maxLength={2000}
            placeholder={`Add a note to ${STAGE_LABEL[stage]}…`} aria-label="New note"
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void add() } }} />
          <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => void add()} disabled={flow.saving || !text.trim()}><MessageSquarePlus size={14} /> Add</button>
        </div>
      )}
      {events.length === 0 ? (
        <p className="g-td-muted" style={{ margin: 0 }}>Nothing yet. Ticks, notes and proof from each step appear here.</p>
      ) : (
        <ol className="jtb-events">
          {events.map((ev, i) => (
            <li key={`${ev.at}-${i}`} className={`is-${ev.kind}`}>
              <span className="jtb-dot" aria-hidden="true">{ev.kind === "tick" ? <Check size={11} /> : ev.kind === "proof" ? <Paperclip size={11} /> : <MessageSquarePlus size={11} />}</span>
              <div className="jtb-ev-body">
                <span className="jtb-ev-text">{ev.text}</span>
                <span className="jtb-ev-meta">{STAGE_LABEL[ev.stage as HudumikaStage] ?? ev.stage} · {when(ev.at)}</span>
              </div>
              {ev.kind === "note" && ev.id && canEdit && (
                <button type="button" className="jcx-icon-btn" aria-label="Delete note" disabled={flow.saving}
                  onClick={() => { if (confirm("Delete this note?")) void flow.apply({ op: "delete_note", id: ev.id! }) }}><Trash2 size={13} /></button>
              )}
            </li>
          ))}
        </ol>
      )}
      {proofOpen && <ProofModal jobId={jobId} flow={flow} stage={stage} target={null} title={`${STAGE_LABEL[stage]} (whole step)`} canEdit={canEdit} onClose={() => setProofOpen(false)} />}
    </div>
  )
}
