import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getJobCard, addJobItem, removeJobItem } from "@/lib/data/job-cards"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const detail = await getJobCard((await params).id)
    return detail ? NextResponse.json(detail.items) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json()) as { type?: string; description: string; quantity?: number; unitPrice: number }
    return NextResponse.json(await addJobItem((await params).id, body), { status: 201 })
  } catch (e) { return errorResponse(e) }
}

/** DELETE /api/jobcards/:id/items?lineId=… — only lines not yet approved or billed. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const lineId = new URL(req.url).searchParams.get("lineId")
    if (!lineId) return NextResponse.json({ error: "lineId is required" }, { status: 400 })
    await removeJobItem((await params).id, lineId)
    return NextResponse.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}
