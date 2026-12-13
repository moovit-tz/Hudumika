import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Edit or deactivate a shared FinOps supplier (Hudumika /v1/suppliers/:id; its roles apply). */
type Ctx = { params: Promise<{ id: string }> }
const path = async (p: Ctx["params"]) => `/v1/suppliers/${encodeURIComponent((await p).id)}`

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    // Hudumika's supplier schema takes strings; a cleared field is sent as "".
    const body = Object.fromEntries(Object.entries(await req.json()).map(([k, v]) => [k, v === null ? "" : v]))
    return Response.json(await hudumika.patch(await path(params), body))
  } catch (e) { return errorResponse(e) }
}
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try { await hudumika.delete(await path(params)); return Response.json({ ok: true }) } catch (e) { return errorResponse(e) }
}
