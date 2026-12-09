import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA aog-cases/[id]/advance on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return angaProxy(req, "POST", `/aog-cases/${encodeURIComponent(id)}/advance`, 201)
}
