import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listImports } from "@/lib/imports/engine"
import { IMPORT_SPECS, type ImportKind } from "@/lib/imports/fields"

/** GET /api/imports?kind=products: this list's recent imports, newest first. */
export async function GET(req: Request) {
  try {
    const kind = new URL(req.url).searchParams.get("kind") as ImportKind
    if (!IMPORT_SPECS[kind]) return NextResponse.json({ error: "Unknown list" }, { status: 400 })
    return NextResponse.json({ imports: await listImports(kind) })
  } catch (e) { return errorResponse(e) }
}
