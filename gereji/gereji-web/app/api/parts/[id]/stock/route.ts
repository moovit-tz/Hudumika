import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { moveStock } from "@/lib/data/parts"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const d = await req.json() as { kind?: string; quantity?: number; unitCost?: number; reason?: string }
    const kind = d.kind === "receipt" ? "receipt" : "adjust"
    return Response.json(await moveStock(id, { kind, quantity: Number(d.quantity), unitCost: d.unitCost, reason: d.reason }), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
