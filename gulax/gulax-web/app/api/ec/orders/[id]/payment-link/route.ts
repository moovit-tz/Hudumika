import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { createOrderPaymentLink } from "@/lib/data/store"

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params
    const body = (await req.json().catch(() => ({}))) as {
      channel?: "hudupay" | "gateway" | "invoice_link"
      gatewayId?: string
      gateway_id?: string
      phone?: string
      customerEmail?: string
      customerName?: string
    }
    const out = await createOrderPaymentLink(id, {
      channel: body.channel ?? "hudupay",
      gatewayId: body.gatewayId ?? body.gateway_id,
      phone: body.phone,
      customerEmail: body.customerEmail,
      customerName: body.customerName,
    })
    return NextResponse.json(out)
  } catch (e) {
    return errorResponse(e)
  }
}
