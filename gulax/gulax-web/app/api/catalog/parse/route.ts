import { auth } from "@/lib/auth"
import { errorResponse } from "@/lib/hudumika/client"
import { readSpreadsheet } from "@/lib/imports/sheet"

/** Read a supplier's CSV/Excel file into rows for the catalogue import. Nothing is saved; Hudumika takes 20,000 rows at a time. */
const MAX_BYTES = 10 * 1024 * 1024
const MAX_ROWS = 20000

export async function POST(req: Request) {
  try {
    if (!(await auth())) return Response.json({ error: "Not signed in" }, { status: 401 })
    const file = (await req.formData()).get("file")
    if (!(file instanceof File)) return Response.json({ error: "Choose a file to import" }, { status: 400 })
    if (file.size > MAX_BYTES) return Response.json({ error: "That file is over 10 MB. Split it into smaller files." }, { status: 413 })
    return Response.json({ sheets: await readSpreadsheet(file.name, await file.arrayBuffer(), MAX_ROWS) })
  } catch (e) { return errorResponse(e) }
}
