import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { returnIssuedPart } from "@/lib/data/job-cards"

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string; issueId: string }> }) {
  try { const { id, issueId } = await params; return Response.json(await returnIssuedPart(id, issueId)) } catch (e) { return errorResponse(e) }
}
