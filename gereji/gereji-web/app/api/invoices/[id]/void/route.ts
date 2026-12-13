import { NextResponse } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/**
 * Void an invoice through FinOps (POST /v1/invoices/:id/void). FinOps reverses its journals,
 * keeps the invoice as Void and refuses a locked period; only admins and finance may do it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { reason } = (await req.json().catch(() => ({}))) as { reason?: string }
    if (!reason?.trim()) return NextResponse.json({ error: "Give a reason for voiding" }, { status: 400 })
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json(await hudumika.post(`/v1/invoices/${id}/void`, { reason: reason.trim() }))
  } catch (e) { return errorResponse(e) }
}
