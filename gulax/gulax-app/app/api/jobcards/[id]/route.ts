import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getJobCard, updateJobCard, type JobCardInput } from "@/lib/data/job-cards"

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
    await updateJobCard(id, (await req.json()) as Partial<JobCardInput>)
    return NextResponse.json(await getJobCard(id))
  } catch (e) { return errorResponse(e) }
}

/** A job card is part of the workshop's record (and may carry billed work): it is cancelled, never deleted. */
export async function DELETE() {
  return NextResponse.json({ error: "Job cards are kept for the service history. Cancel it instead." }, { status: 405 })
}
