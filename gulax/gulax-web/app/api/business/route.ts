import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** First-time setup: what kind of business this workspace is (Hudumika lets it be chosen once). */
export async function POST(req: NextRequest) {
  try { return Response.json(await hudumika.post("/v1/gulax/business", await req.json().catch(() => ({})))) } catch (e) { return errorResponse(e) }
}
