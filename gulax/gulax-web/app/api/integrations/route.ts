import { NextResponse } from "next/server"
import { hudumika, errorResponse } from "@/lib/hudumika/client"

export async function GET() {
  try {
    return NextResponse.json(await hudumika.get("/v1/gulax/integrations"))
  } catch (err) {
    return errorResponse(err)
  }
}
