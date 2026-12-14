import { NextResponse } from "next/server"
import { errorResponse, hudumika } from "@/lib/hudumika/client"

const ok = (id: string) => /^[0-9a-f-]{36}$/i.test(id)

/** HuduPay requests on this invoice; reading also reconciles any still waiting. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!ok(id)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  try { return NextResponse.json(await hudumika.get(`/v1/gulax/invoices/${id}/hudupay`)) } catch (e) { return errorResponse(e) }
}

/** Send the balance (or part of it) to the customer's phone as a HuduPay prompt. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!ok(id)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  try {
    const b = (await req.json().catch(() => ({}))) as { phone?: string; amount?: number }
    return NextResponse.json(await hudumika.post(`/v1/gulax/invoices/${id}/hudupay`, { phone: b.phone, amount: b.amount }), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
