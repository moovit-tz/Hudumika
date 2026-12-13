import { NextResponse } from "next/server"
import { readFile, rm } from "fs/promises"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { errorResponse } from "@/lib/hudumika/client"
import { evidencePath, isEvidenceFileName, isUuid, mutateWorkflow, readWorkflow } from "@/lib/job-workflow-server"

type Ctx = { params: Promise<{ id: string; file: string }> }

/** Serve a proof file to signed-in staff of the job's workspace. */
export async function GET(_req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Sign in again" }, { status: 401 })
  const { id, file } = await params
  if (!isUuid(id) || !isEvidenceFileName(file)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  try {
    const wf = await readWorkflow(id) // workspace-scoped: another workspace's job reads as null
    const e = wf?.evidence?.find(x => x.file === file)
    if (!e) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const data = await readFile(evidencePath(id, file))
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": e.mime, "Content-Length": String(data.length), "Cache-Control": "private, max-age=300",
        "Content-Disposition": `${e.kind === "document" ? "attachment" : "inline"}; filename="${e.name.replace(/[^\w.\- ]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return NextResponse.json({ error: "The file is missing on the server" }, { status: 404 })
    return errorResponse(err)
  }
}

/** Remove a proof file (wrong photo, duplicate). */
export async function DELETE(_req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Sign in again" }, { status: 401 })
  if (!can(session.user.role, "manage:jobcards")) return NextResponse.json({ error: "You can view this job card but not change it" }, { status: 403 })
  const { id, file } = await params
  if (!isUuid(id) || !isEvidenceFileName(file)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  try {
    const wf = await mutateWorkflow(id, cur => ({ ...cur, evidence: (cur.evidence ?? []).filter(e => e.file !== file) }))
    await rm(evidencePath(id, file), { force: true })
    return NextResponse.json({ workflow: wf })
  } catch (e) {
    return errorResponse(e)
  }
}
