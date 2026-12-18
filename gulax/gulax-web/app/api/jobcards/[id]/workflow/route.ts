import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { errorResponse, hudumika } from "@/lib/hudumika/client"
import { getJobCard } from "@/lib/data/job-cards"
import { applyOp, isWorkKind, type WorkflowOp } from "@/lib/job-workflow"
import { mutateWorkflow, isUuid } from "@/lib/job-workflow-server"

type Ctx = { params: Promise<{ id: string }> }
const STAGES = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check", "ready", "delivered"]

/** One change to the job's step workflow (tick, parts answer, note, proof-required flag). */
export async function PATCH(req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Sign in again" }, { status: 401 })
  if (!can(session.user.role, "manage:jobcards")) return NextResponse.json({ error: "You can view this job card but not change it" }, { status: 403 })
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Job card not found" }, { status: 404 })
  const op = (await req.json().catch(() => null)) as WorkflowOp | null
  const okStage = (s: unknown) => typeof s === "string" && STAGES.includes(s)
  const okId = (s: unknown) => typeof s === "string" && /^[a-z0-9_:-]{1,80}$/i.test(s)
  const valid = op && (
    (op.op === "check" && okStage(op.stage) && okId(op.id) && typeof op.done === "boolean") ||
    (op.op === "work" && typeof op.kind === "string" && (op.place === "site" || op.place === "workshop")) ||
    (op.op === "parts_on_order" && typeof op.value === "boolean") ||
    (op.op === "note" && okStage(op.stage) && typeof op.text === "string" && op.text.trim().length > 0 && op.text.length <= 2000) ||
    (op.op === "delete_note" && typeof op.id === "string") ||
    (op.op === "proof_required" && okId(op.target) && typeof op.value === "boolean")
  )
  if (!valid) return NextResponse.json({ error: "That change isn't valid" }, { status: 400 })
  try {
    if (op.op === "work" && !isWorkKind((await getJobCard(id))?.vehicle?.industry, op.kind)) return NextResponse.json({ error: "That type of work isn't one this industry does" }, { status: 400 })
    // Work that needs proof can't be ticked done until something is attached to it.
    const wf = await mutateWorkflow(id, current => {
      if (op.op === "check" && op.done && current.proof_required?.[op.id] && !(current.evidence ?? []).some(e => e.target === op.id)) {
        throw Object.assign(new Error("Attach a photo, video or report as proof before ticking this done"), { status: 409 })
      }
      return applyOp(current, op)
    })
    if (op.op === "note") {
      try {
        const detail = await getJobCard(id)
        if (detail?.customer?.id) {
          const plate = detail.vehicle?.plate ? ` · ${detail.vehicle.plate}` : ""
          await hudumika.post("/v1/notes", {
            title: `Job Card ${detail.job.number}${plate}`,
            content: `[${op.stage.replace(/_/g, " ")}] ${op.text.trim()}`,
            subjectType: "customer",
            subjectId: detail.customer.id,
            visibility: "team",
          })
        }
      } catch {
        // Note sync to Hudumika is best-effort so local job card notes never fail if Notes access differs.
      }
    }
    return NextResponse.json({ workflow: wf })
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 409 || status === 404) return NextResponse.json({ error: (e as Error).message }, { status })
    return errorResponse(e)
  }
}
