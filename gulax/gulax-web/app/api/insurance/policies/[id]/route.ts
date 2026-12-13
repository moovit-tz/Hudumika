import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getPolicy, updatePolicy } from "@/lib/data/insurance"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const p = await getPolicy((await params).id)
    return p ? NextResponse.json(p.row) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try { return NextResponse.json(await updatePolicy((await params).id, await req.json())) } catch (e) { return errorResponse(e) }
}

/** A policy can carry claims and payments: it is cancelled or lapsed, not deleted. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    await updatePolicy((await params).id, { status: "cancelled" })
    return NextResponse.json({ ok: true, status: "cancelled" })
  } catch (e) { return errorResponse(e) }
}
