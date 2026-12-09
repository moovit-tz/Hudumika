import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listVehicles, createVehicle, type VehicleInput } from "@/lib/data/vehicles"

export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    return NextResponse.json(await listVehicles({ q: url.searchParams.get("q") ?? undefined, customerId: url.searchParams.get("customerId") ?? undefined }))
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    const data = (await req.json()) as VehicleInput
    return NextResponse.json(await createVehicle(data), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
