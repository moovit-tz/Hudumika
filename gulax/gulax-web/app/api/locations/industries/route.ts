import { hudumika, errorResponse } from "@/lib/hudumika/client"

/** What each branch works on, by branch id. */
export async function GET() {
  try { return Response.json(await hudumika.get("/v1/gulax/branches/industries")) } catch (e) { return errorResponse(e) }
}
