import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA goods-receipts/[id] on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "GET", `/goods-receipts/${encodeURIComponent(id)}`, 201)
}
