import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { errorResponse } from "@/lib/hudumika/client"
import { buildTemplate } from "@/lib/imports/sheet"
import { IMPORT_SPECS, type ImportKind } from "@/lib/imports/fields"

/** GET /api/imports/template?kind=products&format=xlsx|csv */
export async function GET(req: Request) {
  try {
    if (!(await auth())) return NextResponse.json({ error: "Not signed in" }, { status: 401 })
    const url = new URL(req.url)
    const kind = url.searchParams.get("kind") as ImportKind
    if (!IMPORT_SPECS[kind]) return NextResponse.json({ error: "Unknown list" }, { status: 400 })
    const t = await buildTemplate(kind, url.searchParams.get("format") === "csv" ? "csv" : "xlsx")
    return new Response(t.body as unknown as BodyInit, { headers: { "Content-Type": t.type, "Content-Disposition": `attachment; filename="${t.name}"`, "Cache-Control": "no-store" } })
  } catch (e) { return errorResponse(e) }
}
