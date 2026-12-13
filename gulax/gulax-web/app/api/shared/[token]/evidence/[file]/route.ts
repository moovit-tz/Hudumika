import { NextResponse } from "next/server"
import { readFile } from "fs/promises"
import { publicRequest } from "@/lib/hudumika/public"
import { evidencePath, isEvidenceFileName } from "@/lib/job-workflow-server"
import type { Evidence } from "@/lib/job-workflow"

type Ctx = { params: Promise<{ token: string; file: string }> }
type SharedReport = { kind: string; report?: { job_id?: string; workflow?: { evidence?: Evidence[] } } }

/**
 * Proof files for a customer job-report link. The link itself is checked by Hudumika on every
 * request (expiry, withdrawal), and only files listed in that job's report are served.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { token, file } = await params
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token) || !isEvidenceFileName(file)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  try {
    const shared = await publicRequest<SharedReport>("GET", `/v1/gulax-share/${token}`)
    const jobId = shared.report?.job_id
    const e = shared.kind === "job_report" ? shared.report?.workflow?.evidence?.find(x => x.file === file) : undefined
    if (!jobId || !e) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const data = await readFile(evidencePath(jobId, file))
    return new NextResponse(new Uint8Array(data), {
      headers: { "Content-Type": e.mime, "Content-Length": String(data.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `${e.kind === "document" ? "attachment" : "inline"}; filename="${e.name.replace(/[^\w.\- ]/g, "_")}"` },
    })
  } catch {
    return NextResponse.json({ error: "This link is no longer valid" }, { status: 404 })
  }
}
