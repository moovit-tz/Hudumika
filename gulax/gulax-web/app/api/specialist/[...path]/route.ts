import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/**
 * Specialist workshop routes (Hudumika /v1/gulax, migration 966): offline field sync, generator
 * load tests, component service history, ANGA component jobs. Only these paths are forwarded.
 */
type Ctx = { params: Promise<{ path: string[] }> }
const ALLOWED = [/^field-sync(\/|$)/, /^assets\/[0-9a-f-]{36}\/(load-tests|components\/[0-9a-f-]{36}\/service-history)$/, /^anga\/(component-jobs|certifying-staff)(\/|$)/]
const target = (path: string[]) => {
  const p = path.map(encodeURIComponent).join("/")
  if (!ALLOWED.some(r => r.test(p))) throw Object.assign(new Error("Not found"), { status: 404 })
  return `/v1/gulax/${p}`
}
const body = async (req: NextRequest) => req.json().catch(() => ({}))

export async function GET(req: NextRequest, { params }: Ctx) {
  try { const q: Record<string, string> = {}; req.nextUrl.searchParams.forEach((v, k) => { q[k] = v }); return Response.json(await hudumika.get(target((await params).path), q)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  try { return Response.json(await hudumika.post(target((await params).path), await body(req))) } catch (e) { return errorResponse(e) }
}
/** Edit or remove a component job; the API allows it only while the job is open. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const path = (await params).path
    if (!/^anga\/component-jobs\/[0-9a-f-]{36}$/.test(path.join("/"))) return Response.json({ error: "Not found" }, { status: 404 })
    return Response.json(await hudumika.patch(target(path), await body(req)))
  } catch (e) { return errorResponse(e) }
}
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const path = (await params).path
    if (!/^anga\/component-jobs\/[0-9a-f-]{36}$/.test(path.join("/"))) return Response.json({ error: "Not found" }, { status: 404 })
    return Response.json(await hudumika.delete(target(path)))
  } catch (e) { return errorResponse(e) }
}
