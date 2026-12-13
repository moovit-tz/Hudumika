import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { reviseEstimate, setEstimateStatus, decideEstimate, convertEstimate } from "@/lib/data/estimates"

/** POST /api/estimates/:id/{send|revise|decision|convert|expire} */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params
  try {
    switch (action) {
      case "send": return Response.json(await setEstimateStatus(id, "sent"))
      case "expire": return Response.json(await setEstimateStatus(id, "expired"))
      case "reopen": return Response.json(await setEstimateStatus(id, "draft"))
      case "revise": return Response.json(await reviseEstimate(id), { status: 201 })
      case "decision": return Response.json(await decideEstimate(id, await req.json()))
      case "convert": return Response.json(await convertEstimate(id), { status: 201 })
      default: return Response.json({ error: "Unknown action" }, { status: 404 })
    }
  } catch (e) { return errorResponse(e) }
}
