import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listUnits, listVehicles, createVehicle, type VehicleInput } from "@/lib/data/vehicles"

export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const get = (k: string) => url.searchParams.get(k) || undefined
    const opts = { q: get("q"), customerId: get("customerId"), industry: get("industry") }
    // equipment=1 adds registered equipment (aircons, generators, boats…) that has had no job yet.
    return NextResponse.json(await (get("equipment") ? listUnits(opts) : listVehicles(opts)))
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    const data = (await req.json()) as VehicleInput
    return NextResponse.json(await createVehicle(data), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
