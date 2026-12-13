import { NextResponse } from "next/server"
import { errorResponse, hudumika } from "@/lib/hudumika/client"

/** Stock value, sales and cost of sales per product, and the Inventory (1300) balance — all from FinOps. Managers only. */
export async function GET() {
  try {
    return NextResponse.json(await hudumika.get("/v1/gulax/store/products/finance"))
  } catch (e) { return errorResponse(e) }
}
