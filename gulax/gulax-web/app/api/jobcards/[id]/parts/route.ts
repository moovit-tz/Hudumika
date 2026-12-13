import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listIssuedParts, issuePart } from "@/lib/data/job-cards"

type Ctx = { params: Promise<{ id: string }> }
export async function GET(_req: NextRequest, { params }: Ctx) {
  try { return Response.json(await listIssuedParts((await params).id)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params
    const d = await req.json() as { productId?: string; quantity?: number; batchNo?: string; unitPrice?: number; requestKey?: string }
    if (!d.productId || !d.requestKey) return Response.json({ error: "Choose the part to issue" }, { status: 400 })
    const r = await issuePart(id, { productId: d.productId, quantity: Number(d.quantity), batchNo: d.batchNo, unitPrice: d.unitPrice, requestKey: d.requestKey })
    return Response.json(r, { status: r.replayed ? 200 : 201 })
  } catch (e) { return errorResponse(e) }
}
