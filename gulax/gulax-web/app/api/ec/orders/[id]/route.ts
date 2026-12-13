import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getOrder, updateOrder } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const found = await getOrder((await params).id)
    return found ? NextResponse.json(found) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try { await updateOrder((await params).id, await req.json()); return NextResponse.json({ ok: true }) } catch (e) { return errorResponse(e) }
}
