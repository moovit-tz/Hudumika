import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getPaymentOptions } from "@/lib/data/store"

export async function GET() {
  try {
    return NextResponse.json(await getPaymentOptions())
  } catch (e) {
    return errorResponse(e)
  }
}
