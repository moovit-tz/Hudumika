import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getClaim, updateClaim } from "@/lib/data/insurance"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const c = await getClaim((await params).id)
    return c ? NextResponse.json(c) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const id = (await params).id
    await updateClaim(id, await req.json())
    return NextResponse.json(await getClaim(id))
  } catch (e) { return errorResponse(e) }
}
