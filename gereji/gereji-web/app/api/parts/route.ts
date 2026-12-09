import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listParts, createPart } from "@/lib/data/parts"

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    return Response.json(await listParts({ search: sp.get("search") ?? sp.get("q") ?? undefined, lowStock: sp.get("lowStock") === "true" }))
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: NextRequest) {
  try {
    const d = await req.json() as Record<string, unknown>
    if (!String(d.name ?? "").trim()) return Response.json({ error: "Name is required" }, { status: 400 })
    const n = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v))
    const part = await createPart({
      name: String(d.name).trim(), sku: (d.sku as string) || null, brand: (d.brand as string) || null, category: (d.category as string) || null,
      description: (d.description as string) || null, unit: (d.unit as string) || "piece",
      minStock: n(d.minStock), buyPrice: n(d.buyPrice), sellPrice: n(d.sellPrice), openingStock: n(d.quantity),
    })
    return Response.json(part, { status: 201 })
  } catch (e) { return errorResponse(e) }
}
