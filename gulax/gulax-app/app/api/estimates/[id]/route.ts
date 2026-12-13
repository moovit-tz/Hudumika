import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getEstimate, updateEstimate } from "@/lib/data/estimates"

type Ctx = { params: Promise<{ id: string }> }
export async function GET(_req: NextRequest, { params }: Ctx) {
  try { return Response.json(await getEstimate((await params).id)) } catch (e) { return errorResponse(e) }
}
export async function PUT(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await updateEstimate((await params).id, await req.json())) } catch (e) { return errorResponse(e) }
}
