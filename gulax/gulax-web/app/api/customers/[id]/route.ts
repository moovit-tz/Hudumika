import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getCustomer, updateCustomer, archiveCustomer, type CustomerInput } from "@/lib/data/customers"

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
/** Archives the shared Hudumika customer (soft delete; Hudumika allows admins only). */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    await archiveCustomer((await params).id)
    return NextResponse.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}
