import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listClaims, createClaim } from "@/lib/data/insurance"

export async function GET() {
  try { return NextResponse.json(await listClaims()) } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try { return NextResponse.json(await createClaim(await req.json()), { status: 201 }) } catch (e) { return errorResponse(e) }
}
