import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA parts/[id] on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "GET", `/parts/${encodeURIComponent(id)}`, 201)
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "PATCH", `/parts/${encodeURIComponent(id)}`, 201)
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "DELETE", `/parts/${encodeURIComponent(id)}`, 201)
}
