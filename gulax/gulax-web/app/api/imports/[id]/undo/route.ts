import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { undoImport } from "@/lib/imports/engine"

/** POST /api/imports/:id/undo: remove what the import added and put back what it changed. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown import" }, { status: 400 })
    return NextResponse.json(await undoImport(id))
  } catch (e) { return errorResponse(e) }
}
