import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { getStats } from "@/lib/data/store"

export async function GET() {
  try { return NextResponse.json(await getStats()) } catch (e) { return errorResponse(e) }
}
