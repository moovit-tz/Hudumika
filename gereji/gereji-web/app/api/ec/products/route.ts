import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listProducts, createProduct, getProduct } from "@/lib/data/store"

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams
    const products = await listProducts({
      status: sp.get("status"), categoryId: sp.get("categoryId"), type: sp.get("type"), search: sp.get("search"),
      limit: Math.min(Number(sp.get("limit") || "50"), 200), offset: Number(sp.get("offset") || "0"),
    })
    return NextResponse.json({ products })
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    const created = await createProduct(await req.json())
    return NextResponse.json({ product: await getProduct(created.id) }, { status: 201 })
  } catch (e) { return errorResponse(e) }
}
