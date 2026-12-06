import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { writeFile, mkdir } from "fs/promises"
import { join } from "path"

/**
 * Product photo upload (store products / parts). Stored under public/uploads
 * with a fresh name each time. SVG is refused: served from this origin it
 * could carry script. The workspace logo and favicon are the Hudumika
 * workspace's and are changed there, not here.
 */
const ALLOWED_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp" }
const MAX_SIZE = 5 * 1024 * 1024

export async function POST(req: Request) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!can(session.user.role, "manage:marketplace") && !can(session.user.role, "manage:jobcards")) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const formData = await req.formData()
  const file = formData.get("file") as File | null
  const field = (formData.get("field") as string) ?? "product"
  if (field === "logo" || field === "favicon") {
    return NextResponse.json({ error: "Your logo and icon are your Hudumika workspace's. Change them in Hudumika workspace settings." }, { status: 409 })
  }
  if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 })
  if (file.size > MAX_SIZE) return NextResponse.json({ error: "File too large (max 5 MB)" }, { status: 400 })
  const ext = ALLOWED_TYPES[file.type]
  if (!ext) return NextResponse.json({ error: "Use a PNG, JPEG or WebP photo" }, { status: 400 })
  const filename = `${field.replace(/[^a-z0-9_-]/gi, "").slice(0, 30) || "image"}-${crypto.randomUUID()}.${ext}`
  const uploadsDir = join(process.cwd(), "public", "uploads")
  await mkdir(uploadsDir, { recursive: true })
  await writeFile(join(uploadsDir, filename), Buffer.from(await file.arrayBuffer()))
  return NextResponse.json({ url: `/uploads/${filename}` })
}
