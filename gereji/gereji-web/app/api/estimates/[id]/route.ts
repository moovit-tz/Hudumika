import { NextRequest } from "next/server"
import { errorResponse, hudumika } from "@/lib/hudumika/client"
import { getEstimate, updateEstimate } from "@/lib/data/estimates"

type Ctx = { params: Promise<{ id: string }> }
export async function GET(_req: NextRequest, { params }: Ctx) {
  try { return Response.json(await getEstimate((await params).id)) } catch (e) { return errorResponse(e) }
}
export async function PUT(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await updateEstimate((await params).id, await req.json())) } catch (e) { return errorResponse(e) }
}
/** Deletes a never-sent first draft; Hudumika refuses anything else with a reason. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try { await hudumika.delete(`/v1/gereji/estimates/${encodeURIComponent((await params).id)}`); return Response.json({ ok: true }) } catch (e) { return errorResponse(e) }
}
