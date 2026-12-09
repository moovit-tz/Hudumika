import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Hire (Hudumika /v1/gereji/hire/*). Roles, deposits and the ledger are enforced there. */
type Ctx = { params: Promise<{ path: string[] }> }
const target = (path: string[]) => `/v1/gereji/hire/${path.map(encodeURIComponent).join("/")}`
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
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try { await hudumika.delete(target((await params).path)); return Response.json({ ok: true }) } catch (e) { return errorResponse(e) }
}
