import "server-only"
import { join } from "path"
import { getJobCard, updateJobCard } from "@/lib/data/job-cards"
import { parseInspection, type Workflow } from "@/lib/job-workflow"

/**
 * Server side of the job card workflow: always read the latest inspection JSON, change one
 * thing, write it back — so a tick, a note and an upload arriving together don't overwrite
 * each other (the browser never sends the whole JSON). getJobCard goes through Hudumika as the
 * signed-in user, so another workspace's job is simply not found.
 */
export async function mutateWorkflow(jobId: string, change: (wf: Workflow) => Workflow): Promise<Workflow> {
  const detail = await getJobCard(jobId)
  if (!detail) throw Object.assign(new Error("Job card not found"), { status: 404 })
  const { base, wf } = parseInspection(detail.job.inspection)
  const next = change(wf)
  await updateJobCard(jobId, { inspection: JSON.stringify({ ...base, workflow: next }) })
  return next
}

export async function readWorkflow(jobId: string): Promise<Workflow | null> {
  const detail = await getJobCard(jobId)
  return detail ? parseInspection(detail.job.inspection).wf : null
}

/**
 * Proof files live outside public/ (they can show customers' vehicles, plates and documents) and
 * are only served through routes that check the user — or a valid customer share link.
 */
export const EVIDENCE_ROOT = join(process.cwd(), "storage", "job-evidence")
export const evidencePath = (jobId: string, file: string) => join(EVIDENCE_ROOT, jobId, file)
export const isEvidenceFileName = (f: string) => /^[0-9a-f-]{36}\.[a-z0-9]{2,4}$/i.test(f)
export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
