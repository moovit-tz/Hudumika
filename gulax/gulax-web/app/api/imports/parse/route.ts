import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { errorResponse } from "@/lib/hudumika/client"
import { readSpreadsheet, MAX_FILE_BYTES } from "@/lib/imports/sheet"

/** Read an uploaded CSV/Excel file into sheets of text rows. Nothing is saved; the popup matches columns next. */
export async function POST(req: Request) {
  try {
    if (!(await auth())) return NextResponse.json({ error: "Not signed in" }, { status: 401 })
    const form = await req.formData()
    const file = form.get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to import" }, { status: 400 })
    if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "That file is over 5 MB. Split it into smaller files." }, { status: 413 })
    return NextResponse.json({ fileName: file.name, sheets: await readSpreadsheet(file.name, await file.arrayBuffer()) })
  } catch (e) { return errorResponse(e) }
}
