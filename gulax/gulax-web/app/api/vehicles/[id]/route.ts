import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getVehicle, updateVehicle, deleteVehicle, type VehicleInput } from "@/lib/data/vehicles"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const detail = await getVehicle((await params).id)
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) { return errorResponse(e) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    return NextResponse.json(await updateVehicle((await params).id, (await req.json()) as Partial<VehicleInput>))
  } catch (e) { return errorResponse(e) }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    await deleteVehicle((await params).id)
    return NextResponse.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}
