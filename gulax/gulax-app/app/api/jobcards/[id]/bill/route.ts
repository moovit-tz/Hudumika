import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { billJobCard } from "@/lib/data/job-cards"

/** Raise the FinOps invoice for this job card's labour and parts. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return NextResponse.json(await billJobCard((await params).id), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
