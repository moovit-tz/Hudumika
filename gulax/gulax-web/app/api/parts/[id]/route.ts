import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getPart, updatePart, archivePart, setInStore } from "@/lib/data/parts"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params
    const { part, movements } = await getPart(id)
    return Response.json({ ...part, movements })
  } catch (e) { return errorResponse(e) }
}

/** Details only. Stock moves through POST /api/parts/:id/stock. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params
    const d = await req.json() as Record<string, unknown>
    if (d.quantity !== undefined) return Response.json({ error: "Stock changes are recorded as a receipt or a counted adjustment, not by editing the quantity." }, { status: 400 })
    const n = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v))
    const hasFields = ["name", "sku", "brand", "category", "description", "unit", "minStock", "buyPrice", "sellPrice"].some(k => d[k] !== undefined)
    let latest = hasFields
      ? await updatePart(id, {
          name: d.name as string | undefined, sku: d.sku as string | null | undefined, brand: d.brand as string | null | undefined,
          category: d.category as string | null | undefined, description: d.description as string | null | undefined, unit: d.unit as string | undefined,
          minStock: n(d.minStock), buyPrice: n(d.buyPrice), sellPrice: n(d.sellPrice),
        })
      : undefined
    if (typeof d.inStore === "boolean") latest = await setInStore(id, d.inStore)
    if (!latest) return Response.json({ error: "No editable fields supplied." }, { status: 400 })
    return Response.json(latest)
  } catch (e) { return errorResponse(e) }
}

/** Parts with history are archived, never deleted. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params
    return Response.json(await archivePart(id))
  } catch (e) { return errorResponse(e) }
}
