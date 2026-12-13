/**
 * A job card's step workflow, kept in finance_job_cards.inspection.workflow (the same JSON as the
 * edit page's multi-point inspection; that page keeps unknown keys, so the two never clash).
 *
 *   checks          stage → check id → ISO time it was ticked (who ticked is not stored, so a
 *                   shared report never names staff)
 *   parts_on_order  the answer at Diagnosing; decides Awaiting parts vs In progress
 *   notes           step notes (stage, text, time)
 *   evidence        proof files: photos, videos and OBD/diagnostic reports, each tied to a stage
 *                   and, when relevant, to a check or a work line ("line:<id>")
 *   proof_required  work lines that can't be ticked done until proof is attached
 *
 * Client-safe. The server side (read latest → apply one op → write) is lib/job-workflow-server.ts.
 */

export type EvidenceKind = "photo" | "video" | "document"

export type Evidence = {
  id: string
  file: string
  name: string
  kind: EvidenceKind
  mime: string
  size: number
  stage: string
  /** A check id, "line:<work line id>", or null for the stage as a whole. */
  target: string | null
  caption?: string
  at: string
}

export type StepNote = { id: string; stage: string; text: string; at: string }

export type Workflow = {
  checks?: Record<string, Record<string, string>>
  parts_on_order?: boolean
  notes?: StepNote[]
  evidence?: Evidence[]
  proof_required?: Record<string, boolean>
}

export type WorkflowOp =
  | { op: "check"; stage: string; id: string; done: boolean }
  | { op: "parts_on_order"; value: boolean }
  | { op: "note"; stage: string; text: string }
  | { op: "delete_note"; id: string }
  | { op: "proof_required"; target: string; value: boolean }

export function parseInspection(raw: unknown): { base: Record<string, unknown>; wf: Workflow } {
  let base: Record<string, unknown> = {}
  try {
    base = raw == null ? {} : typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) ?? {} : (raw as Record<string, unknown>)
  } catch {
    base = {}
  }
  const wf = base && typeof base.workflow === "object" && base.workflow ? (base.workflow as Workflow) : {}
  return { base, wf }
}

/** Apply one change. Pure: returns a new workflow. */
export function applyOp(wf: Workflow, op: WorkflowOp, now = new Date()): Workflow {
  const at = now.toISOString()
  switch (op.op) {
    case "check": {
      const stage = { ...(wf.checks?.[op.stage] ?? {}) }
      if (op.done) stage[op.id] = stage[op.id] ?? at
      else delete stage[op.id]
      return { ...wf, checks: { ...(wf.checks ?? {}), [op.stage]: stage } }
    }
    case "parts_on_order":
      return { ...wf, parts_on_order: op.value }
    case "note": {
      const text = op.text.trim().slice(0, 2000)
      if (!text) return wf
      return { ...wf, notes: [...(wf.notes ?? []), { id: crypto.randomUUID(), stage: op.stage, text, at }] }
    }
    case "delete_note":
      return { ...wf, notes: (wf.notes ?? []).filter(n => n.id !== op.id) }
    case "proof_required": {
      const pr = { ...(wf.proof_required ?? {}) }
      if (op.value) pr[op.target] = true
      else delete pr[op.target]
      return { ...wf, proof_required: pr }
    }
  }
}

export const evidenceFor = (wf: Workflow, target: string | null, stage?: string) =>
  (wf.evidence ?? []).filter(e => e.target === target && (stage === undefined || e.stage === stage))

export const EVIDENCE_LIMITS: Record<EvidenceKind, { types: Record<string, string>; maxMb: number; label: string }> = {
  photo: { types: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }, maxMb: 10, label: "Photo" },
  video: { types: { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" }, maxMb: 100, label: "Video" },
  document: { types: { "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv" }, maxMb: 10, label: "OBD / report" },
}

export const ACCEPT_EVIDENCE = Object.values(EVIDENCE_LIMITS).flatMap(l => Object.keys(l.types)).join(",")

export function kindOfMime(mime: string): EvidenceKind | null {
  for (const [k, l] of Object.entries(EVIDENCE_LIMITS)) if (mime in l.types) return k as EvidenceKind
  return null
}

/** Readable names for ticks in the timeline and the report. */
export const CHECK_NAMES: Record<string, string> = {
  "received.handover": "Keys and belongings logged",
  "diagnosing.approved": "Customer approved the work",
  "awaiting_parts.arrived": "Ordered parts arrived",
  "quality_check.test": "Road / function test passed",
  "quality_check.leaks": "No leaks, warning lights or loose fittings",
  "quality_check.levels": "Fasteners torqued, fluids topped up",
  "quality_check.clean": "Cleaned, old parts bagged",
  "ready.notified": "Customer told it's ready",
  "ready.handed": "Handed over to the customer",
}
