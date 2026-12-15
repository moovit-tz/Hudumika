import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** Gulax catalogue (Hudumika /v1/gulax/catalog/*): roles, tenancy and validation are enforced there. */
type Ctx = { params: Promise<{ path: string[] }> }
const target = (path: string[]) => `/v1/gulax/catalog/${path.map(encodeURIComponent).join("/")}`

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const query: Record<string, string> = {}
    req.nextUrl.searchParams.forEach((v, k) => { query[k] = v })
    return Response.json(await hudumika.get(target((await params).path), query))
  } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const body = await req.json().catch(() => ({}))
    return Response.json(await hudumika.post(target((await params).path), body), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const body = await req.json().catch(() => ({}))
    return Response.json(await hudumika.patch(target((await params).path), body))
  } catch (e) { return errorResponse(e) }
}
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.delete(target((await params).path))) } catch (e) { return errorResponse(e) }
}
