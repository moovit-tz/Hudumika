import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Platform staff's Gulax desk. Hudumika refuses anyone who is not platform staff and records every change. */
type Ctx = { params: Promise<{ path: string[] }> }
const body = async (req: NextRequest) => req.json().catch(() => ({}))
const target = (path: string[]) => `/v1/gulax/platform-admin/${path.map(encodeURIComponent).join("/")}`

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const q: Record<string, string> = {}
    req.nextUrl.searchParams.forEach((v, k) => { q[k] = v })
    return Response.json(await hudumika.get(target((await params).path), q))
  } catch (e) { return errorResponse(e) }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.put(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}

/** verify/finance/:id and verify/insurance/:id are the marketplaces' own licence checks. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const [verb, market, id, ...rest] = (await params).path
  if (verb !== "verify" || !["finance", "insurance"].includes(market) || !id || rest.length) return Response.json({ error: "Not found" }, { status: 404 })
  try { return Response.json(await hudumika.post(`/v1/platform/gulax-${market}/providers/${encodeURIComponent(id)}/verify`, await body(req))) } catch (e) { return errorResponse(e) }
}
