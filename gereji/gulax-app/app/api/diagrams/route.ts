import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** List and create diagrams (Hudumika /v1/gulax/diagrams). */
export async function GET(req: NextRequest) {
  try { const q: Record<string, string> = {}; req.nextUrl.searchParams.forEach((v, k) => { q[k] = v }); return Response.json(await hudumika.get("/v1/gulax/diagrams", q)) } catch (e) { return errorResponse(e) }
}
export async function POST(req: NextRequest) {
  try { return Response.json(await hudumika.post("/v1/gulax/diagrams", await req.json().catch(() => ({}))), { status: 201 }) } catch (e) { return errorResponse(e) }
}
