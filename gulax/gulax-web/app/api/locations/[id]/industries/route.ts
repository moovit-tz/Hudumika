import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { return Response.json(await hudumika.put(`/v1/gulax/branches/${encodeURIComponent((await params).id)}/industries`, await req.json().catch(() => ({})))) } catch (e) { return errorResponse(e) }
}
