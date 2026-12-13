import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { updateCategory, deleteCategory } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(req: Request, { params }: Ctx) {
  try { await updateCategory((await params).id, await req.json()); return NextResponse.json({ ok: true }) } catch (e) { return errorResponse(e) }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try { await deleteCategory((await params).id); return NextResponse.json({ ok: true }) } catch (e) { return errorResponse(e) }
}
