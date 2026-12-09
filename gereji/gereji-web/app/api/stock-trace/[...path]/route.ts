import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/**
 * Recalls, provenance, branch transfers and stock lookups (Hudumika /v1/gereji/{recalls,
 * provenance,stock-transfers,stock}/*). Only those four roots are forwarded.
 */
type Ctx = { params: Promise<{ path: string[] }> }
const ROOTS = new Set(["recalls", "provenance", "stock-transfers", "stock"])
const target = (path: string[]) => {
  if (!ROOTS.has(path[0] ?? "")) throw Object.assign(new Error("Not found"), { status: 404 })
  return `/v1/gereji/${path.map(encodeURIComponent).join("/")}`
}
const body = async (req: NextRequest) => req.json().catch(() => ({}))

export async function GET(req: NextRequest, { params }: Ctx) {
  try { const q: Record<string, string> = {}; req.nextUrl.searchParams.forEach((v, k) => { q[k] = v }); return Response.json(await hudumika.get(target((await params).path), q)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.post(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.patch(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
