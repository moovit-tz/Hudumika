import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { payInvoice } from "@/lib/data/store"

/** A cashier settling an existing Gereji invoice: a FinOps payment on it, never a new sale. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const b = (await req.json()) as { amount: number; method?: string; requestKey: string; note?: string }
    if (!b.requestKey) return NextResponse.json({ error: "requestKey is required" }, { status: 400 })
    return NextResponse.json(await payInvoice((await params).id, b), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
