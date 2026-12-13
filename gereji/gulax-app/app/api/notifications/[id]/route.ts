import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { markRead } from "@/lib/data/notifications"

export async function PATCH(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { return Response.json(await markRead((await params).id)) } catch (e) { return errorResponse(e) }
}
