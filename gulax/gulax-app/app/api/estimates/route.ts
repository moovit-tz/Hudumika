import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listEstimates, createEstimate } from "@/lib/data/estimates"

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    return Response.json(await listEstimates({ status: sp.get("status") ?? undefined, vehicleId: sp.get("vehicleId") ?? undefined, q: sp.get("q") ?? undefined }))
  } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest) {
  try { return Response.json(await createEstimate(await req.json()), { status: 201 }) } catch (e) { return errorResponse(e) }
}
