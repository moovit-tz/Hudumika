import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { previewImport, applyImport, type RawRow } from "@/lib/imports/engine"
import { IMPORT_SPECS, IMPORT_MAX_ROWS, type ImportKind } from "@/lib/imports/fields"

/**
 * POST /api/imports/run { kind, mode: "preview" | "apply", rows, onMatch, fileName, sheetName, context }
 * Preview writes nothing. Apply re-checks every row against what's stored now, then writes.
 */
export async function POST(req: Request) {
  try {
    const b = await req.json() as { kind?: string; mode?: string; rows?: unknown; onMatch?: string; fileName?: string; sheetName?: string | null; context?: { industry?: string | null } }
    const kind = b.kind as ImportKind
    if (!IMPORT_SPECS[kind]) return NextResponse.json({ error: "Unknown list" }, { status: 400 })
    if (!Array.isArray(b.rows) || !b.rows.length) return NextResponse.json({ error: "There are no rows to import" }, { status: 400 })
    if (b.rows.length > IMPORT_MAX_ROWS) return NextResponse.json({ error: `Up to ${IMPORT_MAX_ROWS} rows at a time` }, { status: 400 })
    const keys = new Set(IMPORT_SPECS[kind].fields.map(f => f.key))
    const rows: RawRow[] = b.rows.map(r => Object.fromEntries(Object.entries((r ?? {}) as Record<string, unknown>).filter(([k]) => keys.has(k)).map(([k, v]) => [k, String(v ?? "")])))
    const ctx = { industry: typeof b.context?.industry === "string" ? b.context.industry : null }
    if (b.mode === "apply") {
      return NextResponse.json(await applyImport(kind, rows, { onMatch: b.onMatch === "skip" ? "skip" : "update", fileName: String(b.fileName ?? "import"), sheetName: b.sheetName ?? null, ctx }))
    }
    return NextResponse.json(await previewImport(kind, rows, ctx))
  } catch (e) { return errorResponse(e) }
}
