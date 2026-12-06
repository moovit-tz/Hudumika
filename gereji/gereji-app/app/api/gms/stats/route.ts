import { errorResponse } from "@/lib/hudumika/client"
import { getOverview } from "@/lib/data/overview"

export async function GET() {
  try {
    return Response.json((await getOverview()).stats)
  } catch (e) {
    return errorResponse(e)
  }
}
