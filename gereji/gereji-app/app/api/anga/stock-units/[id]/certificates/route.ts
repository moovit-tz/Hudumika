import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA stock-units/[id]/certificates on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "GET", `/stock-units/${encodeURIComponent(id)}/certificates`, 201)
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "POST", `/stock-units/${encodeURIComponent(id)}/certificates`, 201)
}
