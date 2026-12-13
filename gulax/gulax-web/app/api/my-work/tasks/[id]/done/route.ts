import { NextResponse } from "next/server"
import { errorResponse, hudumika } from "@/lib/hudumika/client"

type Ctx = { params: Promise<{ id: string }> }

/** Tick a task off (or back on) from "My work". */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params
    const body = (await req.json().catch(() => ({}))) as { done?: boolean }
    return NextResponse.json(await hudumika.post(`/v1/gulax/my-work/tasks/${encodeURIComponent(id)}/done`, { done: body.done !== false }))
  } catch (e) { return errorResponse(e) }
}
