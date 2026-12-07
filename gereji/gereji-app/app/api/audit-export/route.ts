import { NextRequest } from "next/server"
import { rawGet, errorResponse } from "@/lib/hudumika/client"

/** Audit export download: the CSV exactly as Hudumika produced and fingerprinted it (managers only, enforced there). */
export async function GET(req: NextRequest) {
  try {
    const kind = req.nextUrl.searchParams.get("kind") ?? ""
    const id = req.nextUrl.searchParams.get("id") ?? ""
    if (!["asset_history", "recall", "hire", "share_access"].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Unknown export" }, { status: 400 })
    return await rawGet("/v1/gereji/sharing/audit-export", { kind, id })
  } catch (e) { return errorResponse(e) }
}
