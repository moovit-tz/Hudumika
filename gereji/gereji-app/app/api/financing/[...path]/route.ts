import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Asset-finance applications (Hudumika /v1/gereji/financing/*). Roles and the maker-checker rule are enforced there. */
type Ctx = { params: Promise<{ path: string[] }> }
const target = (path: string[]) => `/v1/gereji/financing/${path.map(encodeURIComponent).join("/")}`
const body = async (req: NextRequest) => req.json().catch(() => ({}))

export async function GET(req: NextRequest, { params }: Ctx) {
  try { const q: Record<string, string> = {}; req.nextUrl.searchParams.forEach((v, k) => { q[k] = v }); return Response.json(await hudumika.get(target((await params).path), q)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.post(target((await params).path), await body(req)), { status: 201 }) } catch (e) { return errorResponse(e) }
}
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.patch(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
