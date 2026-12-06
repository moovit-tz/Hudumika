import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getCustomer, updateCustomer, type CustomerInput } from "@/lib/data/customers"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const c = await getCustomer((await params).id)
    return c ? NextResponse.json(c) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    return NextResponse.json(await updateCustomer((await params).id, (await req.json()) as Partial<CustomerInput>))
  } catch (e) { return errorResponse(e) }
}

/** Customers are shared with invoices and every other app: they're removed in Hudumika, not from a workshop screen. */
export async function DELETE() {
  return NextResponse.json({ error: "Customers are shared across Hudumika. Remove them in Hudumika ▸ Customers." }, { status: 403 })
}
