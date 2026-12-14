import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getOrderPaymentStatus } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params
    return NextResponse.json(await getOrderPaymentStatus(id))
  } catch (e) {
    return errorResponse(e)
  }
}
