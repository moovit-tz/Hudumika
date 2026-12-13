"use client"

/**
 * The other tabs, tied to the step work: a work line's done/proof state, whether ordered parts
 * have arrived, the quality-check results beside the check-in inspection, and an activity
 * timeline of ticks, proof and step notes. All read the same workflow as "This step".
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Car, Check, CircleDashed, ClipboardCheck, MessageSquarePlus, Paperclip, ShieldCheck, Trash2, Truck, Wrench } from "lucide-react"
import { STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { CHECK_NAMES, evidenceFor, parseInspection, type Workflow } from "@/lib/job-workflow"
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

/** Parse saved Multi-Point Inspection counters from finance_job_cards.inspection JSON. */
export function summarizeMpi(inspectionRaw: string | null | undefined) {
  const { base } = parseInspection(inspectionRaw)
  let ok = 0, attention = 0, critical = 0
  for (const sec of ["interior", "underhood", "underVehicle"] as const) {
    const rec = base[sec]
    if (!rec || typeof rec !== "object") continue
    for (const val of Object.values(rec as Record<string, unknown>)) {
      if (val === "ok") ok += 1
      else if (val === "attention") attention += 1
      else if (val === "critical") critical += 1
    }
  }
  for (const kind of ["tires", "brakes"] as const) {
    const rec = base[kind]
    if (!rec || typeof rec !== "object") continue
    for (const item of Object.values(rec as Record<string, { status?: unknown }>)) {
      if (item?.status === "ok") ok += 1
      else if (item?.status === "attention") attention += 1
      else if (item?.status === "critical") critical += 1
    }
  }
  return { ok, attention, critical, total: ok + attention + critical }
}

/** Body damage diagram: detects blank transparent canvas PNGs so clean vehicles show a crisp outline instead of an empty grey slab. */
export function BodyDamagePanel({ scratchMap, editHref }: { scratchMap: string | null; editHref?: string }) {
  const [status, setStatus] = useState<"checking" | "ink" | "empty">(scratchMap ? "checking" : "empty")

  useEffect(() => {
    if (!scratchMap) return
    let active = true
    const img = new window.Image()
    img.onload = () => {
      if (!active) return
      try {
        const probe = document.createElement("canvas")
        probe.width = Math.min(80, img.naturalWidth || 80)
        probe.height = Math.min(80, img.naturalHeight || 80)
        const ctx = probe.getContext("2d")
        if (!ctx) { setStatus("ink"); return }
        ctx.drawImage(img, 0, 0, probe.width, probe.height)
        const px = ctx.getImageData(0, 0, probe.width, probe.height).data
        let hasInk = false
        for (let i = 3; i < px.length; i += 4) {
          if (px[i] > 0) { hasInk = true; break }
        }
        setStatus(hasInk ? "ink" : "empty")
      } catch {
        setStatus("ink")
      }
    }
    img.onerror = () => { if (active) setStatus("empty") }
    img.src = scratchMap
    return () => { active = false }
  }, [scratchMap])

  return (
    <div className="jcx-panel is-map">
      <div className="jcx-panel-head">
        <span><Car size={14} /> Dents &amp; scratches</span>
        <span className="jcx-legend">
          <span><i className="is-dent" aria-hidden="true" /> dent</span>
          <span><i className="is-scratch" aria-hidden="true" /> scratch</span>
        </span>
      </div>

      {scratchMap && status === "ink" ? (
        <div className="jtb-map-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={scratchMap} alt="Damage marked at check-in" className="jcx-map" />
        </div>
      ) : (
        <div className="jtb-map-stage is-empty">
          <svg viewBox="0 0 180 260" className="jtb-map-svg" role="img" aria-label="Clean vehicle body outline">
            <text x="90" y="16" textAnchor="middle" className="jtb-map-dir">FRONT</text>
            <rect x="20" y="54" width="14" height="36" rx="4" className="jtb-map-wheel" />
            <rect x="146" y="54" width="14" height="36" rx="4" className="jtb-map-wheel" />
            <rect x="20" y="170" width="14" height="36" rx="4" className="jtb-map-wheel" />
            <rect x="146" y="170" width="14" height="36" rx="4" className="jtb-map-wheel" />
            <rect x="34" y="28" width="112" height="204" rx="26" className="jtb-map-body" />
            <rect x="46" y="72" width="88" height="114" rx="12" className="jtb-map-cabin" />
            <rect x="50" y="44" width="80" height="34" rx="8" className="jtb-map-glass" />
            <rect x="50" y="178" width="80" height="32" rx="8" className="jtb-map-glass" />
            <line x1="90" y1="74" x2="90" y2="184" className="jtb-map-spine" />
            <text x="90" y="250" textAnchor="middle" className="jtb-map-dir">REAR</text>
          </svg>
        </div>
      )}

      <div className="jtb-map-foot">
        <span className="g-td-muted">
          {scratchMap && status === "ink" ? "Check-in damage diagram" : "Clean body — no marks recorded"}
        </span>
        {editHref && (
          <Link href={editHref} className="jtb-map-link">
            <Wrench size={12} aria-hidden="true" /> {scratchMap && status === "ink" ? "Update" : "Mark damage"}
          </Link>
        )}
      </div>
    </div>
  )
}

/** Inspection tab: the quality check (and check-in proof) beside the check-in inspection. */
export function QualityPanel({ jobId, wf, flow, canEdit = false }: {
  jobId: string; wf: Workflow; flow?: JobWorkflow; canEdit?: boolean
}) {
  const [proofOpen, setProofOpen] = useState(false)
  const qc = wf.checks?.quality_check ?? {}
  const done = QC.filter(([k]) => qc[k]).length
  const pct = Math.round((done / QC.length) * 100)
  const proof = (wf.evidence ?? []).filter(e => e.stage === "quality_check" || e.stage === "received")
  return (
    <div className="jcx-panel jtb-qc-panel">
      <div className="jcx-panel-head">
        <span><ShieldCheck size={14} /> Quality check</span>
        <span className={`jtb-qc-badge${done === QC.length ? " is-done" : ""}`}>{done} / {QC.length} passed</span>
      </div>

      <div className="jtb-qc-prog" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Quality check progress">
        <div className="jtb-qc-fill" style={{ width: `${pct}%` }} />
      </div>

      <ul className="jtb-qc">
        {QC.map(([k, label]) => (
          <li key={k} className={qc[k] ? "is-ok" : ""}>
            <span className="jtb-qc-ic" aria-hidden="true">
              {qc[k] ? <Check size={12} /> : <CircleDashed size={12} />}
            </span>
            <span className="jtb-qc-lbl">{label}</span>
            {qc[k] ? <small>{when(qc[k])}</small> : <small className="is-pend">Pending</small>}
          </li>
        ))}
      </ul>

      <div className="jtb-qc-proof">
        <div className="jcx-panel-head">
          <span><Paperclip size={13} /> Check-in &amp; QC proof</span>
          {flow && canEdit && (
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" style={{ height: 24, padding: "0 8px", fontSize: 11.5 }} onClick={() => setProofOpen(true)}>
              <Paperclip size={12} /> Add proof
            </button>
          )}
        </div>
        {proof.length > 0 ? (
          <ProofThumbs items={proof.slice(0, 4)} url={f => evidenceUrl(jobId, f)} />
        ) : (
          <p className="jtb-proof-empty">No check-in photos or QC reports attached yet.</p>
        )}
      </div>

      {proofOpen && flow && (
        <ProofModal jobId={jobId} flow={flow} stage="quality_check" target={null} title="Check-in & Quality check proof" canEdit={canEdit} onClose={() => setProofOpen(false)} />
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
