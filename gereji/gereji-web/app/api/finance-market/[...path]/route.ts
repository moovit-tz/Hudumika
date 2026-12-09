import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Vehicle-finance marketplace (Hudumika /v1/gereji/finance-market/*). Parties, roles and consent are enforced there. */
type Ctx = { params: Promise<{ path: string[] }> }
const target = (path: string[]) => `/v1/gereji/finance-market/${path.map(encodeURIComponent).join("/")}`
const body = async (req: NextRequest) => req.json().catch(() => ({}))

export async function GET(req: NextRequest, { params }: Ctx) {
  try { const q: Record<string, string> = {}; req.nextUrl.searchParams.forEach((v, k) => { q[k] = v }); return Response.json(await hudumika.get(target((await params).path), q)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.post(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
export async function PUT(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.put(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
