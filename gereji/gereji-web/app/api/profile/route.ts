import { errorResponse } from "@/lib/hudumika/client"
import { getWorkspace } from "@/lib/data/workspace"

export async function GET() {
  try { const { user } = await getWorkspace(); return Response.json(user) } catch (e) { return errorResponse(e) }
}
/** Profile edits happen on the Ondi account (Hudumika ▸ My account). */
export async function PATCH() {
  return Response.json({ error: "Change your profile in your Hudumika account." }, { status: 409 })
}
