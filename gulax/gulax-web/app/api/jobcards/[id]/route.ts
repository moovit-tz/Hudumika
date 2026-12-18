import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getJobCard, updateJobCard, type JobCardInput } from "@/lib/data/job-cards"
import { parseInspection } from "@/lib/job-workflow"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const detail = await getJobCard((await params).id)
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const id = (await params).id
    const body = (await req.json()) as Partial<JobCardInput>
    if (body.inspection) {
      // The steps (ticks, notes, proof) share this JSON but only change through /workflow: keep the latest.
      const current = await getJobCard(id)
      if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
      body.inspection = JSON.stringify({ ...parseInspection(body.inspection).base, workflow: parseInspection(current.job.inspection).wf })
    }
    await updateJobCard(id, body)
    return NextResponse.json(await getJobCard(id))
  } catch (e) { return errorResponse(e) }
}

/** A job card is part of the workshop's record (and may carry billed work): it is cancelled, never deleted. */
export async function DELETE() {
  return NextResponse.json({ error: "Job cards are kept for the service history. Cancel it instead." }, { status: 405 })
}
