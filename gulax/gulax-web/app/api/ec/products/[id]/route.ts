import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getProduct, updateProduct, archiveProduct } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const product = await getProduct((await params).id)
    return product ? NextResponse.json({ product }) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    await updateProduct((await params).id, await req.json())
    return NextResponse.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}

/** Archived, not deleted: sales history keeps pointing at it. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    await archiveProduct((await params).id)
    return NextResponse.json({ ok: true, status: "archived" })
  } catch (e) { return errorResponse(e) }
}
