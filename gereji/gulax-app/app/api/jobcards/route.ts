import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listJobCards, createJobCard, type JobCardInput } from "@/lib/data/job-cards"

export async function GET() {
  try { return NextResponse.json(await listJobCards()) } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    return NextResponse.json(await createJobCard((await req.json()) as JobCardInput), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
