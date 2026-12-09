import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** New warranty claim (Hudumika POST /v1/gereji/warranty). */
export async function POST(req: NextRequest) {
  try { return Response.json(await hudumika.post("/v1/gereji/warranty", await req.json().catch(() => ({}))), { status: 201 }) } catch (e) { return errorResponse(e) }
}
