import { errorResponse } from "@/lib/hudumika/client"
import { getOverview } from "@/lib/data/overview"

export async function GET() {
  try {
    const { chartData, jobsByStatus } = await getOverview()
    return Response.json({ chartData, jobsByStatus })
  } catch (e) {
    return errorResponse(e)
  }
}
