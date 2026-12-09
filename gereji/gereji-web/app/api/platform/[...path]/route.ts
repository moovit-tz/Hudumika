import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params
    const query: Record<string, string> = {}
    req.nextUrl.searchParams.forEach((v, k) => { query[k] = v })
    const data = await hudumika.get(`/v1/gereji/platform/${path.join("/")}`, query)
    return Response.json(data)
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params
    const body = await req.json().catch(() => ({}))
    const data = await hudumika.post(`/v1/gereji/platform/${path.join("/")}`, body)
    return Response.json(data)
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params
    const body = await req.json().catch(() => ({}))
    const data = await hudumika.patch(`/v1/gereji/platform/${path.join("/")}`, body)
    return Response.json(data)
  } catch (e) {
    return errorResponse(e)
  }
}
