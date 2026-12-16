import { errorResponse } from "@/lib/hudumika/client"
import { getOverview } from "@/lib/data/overview"
import { activeIndustry } from "@/lib/data/industry"

export async function GET() {
  try {
    return Response.json((await getOverview(14, await activeIndustry())).stats)
  } catch (e) {
    return errorResponse(e)
  }
}
