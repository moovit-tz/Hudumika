import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listOrders, createOrder } from "@/lib/data/store"

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams
    const orders = await listOrders({ status: sp.get("status"), limit: Math.min(Number(sp.get("limit") || "50"), 200), offset: Number(sp.get("offset") || "0") })
    return NextResponse.json({ orders })
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    const created = await createOrder(await req.json())
    return NextResponse.json({ order: created }, { status: created.replayed ? 200 : 201 })
  } catch (e) { return errorResponse(e) }
}
