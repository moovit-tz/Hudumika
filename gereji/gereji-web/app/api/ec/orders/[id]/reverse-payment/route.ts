import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { reverseOrderPayment } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const b = (await req.json()) as { paymentId?: string; reason: string; requestKey: string }
    if (!b.requestKey || !b.reason) {
      return NextResponse.json({ error: "reason and requestKey are required" }, { status: 400 })
    }
    return NextResponse.json(await reverseOrderPayment((await params).id, b))
  } catch (e) {
    return errorResponse(e)
  }
}
