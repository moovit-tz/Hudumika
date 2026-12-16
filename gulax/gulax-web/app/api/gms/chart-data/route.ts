import { errorResponse } from "@/lib/hudumika/client"
import { getOverview } from "@/lib/data/overview"
import { activeIndustry } from "@/lib/data/industry"

export async function GET() {
  try {
    const { chartData, jobsByStatus } = await getOverview(14, await activeIndustry())
    return Response.json({ chartData, jobsByStatus })
  } catch (e) {
    return errorResponse(e)
  }
}
