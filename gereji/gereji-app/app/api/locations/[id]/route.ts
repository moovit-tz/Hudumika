import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { updateBranch } from "@/lib/data/branches"

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params
    const { name, address } = await req.json() as { name?: string; address?: string }
    return Response.json(await updateBranch(id, { name: name?.trim(), address }))
  } catch (e) {
    return errorResponse(e)
  }
}

/** Branches carry stock, visits and invoices, so they are never deleted from Gereji. */
export async function DELETE() {
  return Response.json({ error: "Branches can't be deleted: they hold stock, visits and history. Rename it instead." }, { status: 409 })
}
