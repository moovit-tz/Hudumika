import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listPolicies, createPolicy } from "@/lib/data/insurance"

export async function GET(req: Request) {
  try {
    const vehicleId = new URL(req.url).searchParams.get("vehicleId")
    return NextResponse.json(await listPolicies(vehicleId && /^[0-9a-f-]{36}$/i.test(vehicleId) ? { vehicleId } : {}))
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try { return NextResponse.json(await createPolicy(await req.json()), { status: 201 }) } catch (e) { return errorResponse(e) }
}
