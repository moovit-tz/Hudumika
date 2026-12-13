import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listCategories, createCategory } from "@/lib/data/store"

export async function GET() {
  try { return NextResponse.json({ categories: await listCategories() }) } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try { return NextResponse.json({ category: await createCategory(await req.json()) }, { status: 201 }) } catch (e) { return errorResponse(e) }
}
