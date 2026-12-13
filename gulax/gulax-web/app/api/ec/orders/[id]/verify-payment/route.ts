import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { verifyOrderPayment } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const b = (await req.json()) as {
      action: "verify" | "reject"
      verifiedRef?: string
      reason?: string
      recordPaymentAmount?: number
      requestKey?: string
    }
    return NextResponse.json(await verifyOrderPayment((await params).id, b))
  } catch (e) {
    return errorResponse(e)
  }
}
