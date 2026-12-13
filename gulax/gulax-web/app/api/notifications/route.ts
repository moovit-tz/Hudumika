import { errorResponse } from "@/lib/hudumika/client"
import { listNotifications, markAllRead, clearRead } from "@/lib/data/notifications"

export async function GET() {
  try { return Response.json(await listNotifications()) } catch (e) { return errorResponse(e) }
}
export async function PATCH() {
  try { return Response.json(await markAllRead()) } catch (e) { return errorResponse(e) }
}
/** Clears this user's own read notifications (workspace-wide notices stay). */
export async function DELETE() {
  try { return Response.json(await clearRead()) } catch (e) { return errorResponse(e) }
}
