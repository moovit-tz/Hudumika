import { NextResponse } from "next/server"
import { mkdir, writeFile, rm } from "fs/promises"
import { join } from "path"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { errorResponse } from "@/lib/hudumika/client"
import { EVIDENCE_LIMITS, kindOfMime, type Evidence } from "@/lib/job-workflow"
import { EVIDENCE_ROOT, mutateWorkflow, isUuid } from "@/lib/job-workflow-server"

type Ctx = { params: Promise<{ id: string }> }
const STAGES = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check", "ready", "delivered"]

/**
 * Attach proof to a job card: a photo, a video, or an OBD / diagnostic report (PDF, CSV, TXT).
 * The file is kept privately on this server; the job card records what it is and which step,
 * check or work line it proves.
 */
export async function POST(req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Sign in again" }, { status: 401 })
  if (!can(session.user.role, "manage:jobcards")) return NextResponse.json({ error: "You can view this job card but not add to it" }, { status: 403 })
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Job card not found" }, { status: 404 })

  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  const stage = String(form?.get("stage") ?? "")
  const targetRaw = String(form?.get("target") ?? "")
  const caption = String(form?.get("caption") ?? "").trim().slice(0, 300)
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file" }, { status: 400 })
  if (!STAGES.includes(stage)) return NextResponse.json({ error: "Unknown step" }, { status: 400 })
  const target = targetRaw && /^[a-z0-9_:-]{1,80}$/i.test(targetRaw) ? targetRaw : null
  const kind = kindOfMime(file.type)
  if (!kind) return NextResponse.json({ error: "Use a photo (JPEG, PNG, WebP), a video (MP4, WebM, MOV) or a report (PDF, CSV, TXT)" }, { status: 400 })
  const limit = EVIDENCE_LIMITS[kind]
  if (file.size > limit.maxMb * 1024 * 1024) return NextResponse.json({ error: `${limit.label} files can be up to ${limit.maxMb} MB` }, { status: 400 })

  const evidenceId = crypto.randomUUID()
  const name = `${evidenceId}.${limit.types[file.type]}`
  const dir = join(EVIDENCE_ROOT, id)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name), Buffer.from(await file.arrayBuffer()))
    const entry: Evidence = {
      id: evidenceId, file: name, name: (file.name || name).slice(0, 160), kind, mime: file.type, size: file.size,
      stage, target, ...(caption ? { caption } : {}), at: new Date().toISOString(),
    }
    // getJobCard (inside) is scoped to the user's workspace: another workspace's job is "not found".
    const wf = await mutateWorkflow(id, current => ({ ...current, evidence: [...(current.evidence ?? []), entry] }))
    return NextResponse.json({ evidence: entry, workflow: wf }, { status: 201 })
  } catch (e) {
    await rm(join(dir, name), { force: true }).catch(() => {})
    const status = (e as { status?: number }).status
    if (status === 404) return NextResponse.json({ error: "Job card not found" }, { status })
    return errorResponse(e)
  }
}
