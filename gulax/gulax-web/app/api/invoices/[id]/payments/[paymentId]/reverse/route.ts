import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { reverseInvoicePaymentDirect } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string; paymentId: string }> }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id, paymentId } = await params
    const b = (await req.json()) as { reason: string; requestKey: string }
    if (!b.requestKey || !b.reason) {
      return NextResponse.json({ error: "reason and requestKey are required" }, { status: 400 })
    }
    return NextResponse.json(await reverseInvoicePaymentDirect(id, paymentId, b))
  } catch (e) {
    return errorResponse(e)
  }
}
