import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA goods-receipts/[id]/lines/[lineId]/inspect on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; lineId: string }> }) {
  const { id, lineId } = await ctx.params
  return angaProxy(req, "POST", `/goods-receipts/${encodeURIComponent(id)}/lines/${encodeURIComponent(lineId)}/inspect`, 201)
}
