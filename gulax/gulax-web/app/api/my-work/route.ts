import { NextResponse } from "next/server"
import { errorResponse, hudumika } from "@/lib/hudumika/client"

/** The signed-in technician's job cards and tasks (always their own; scoped by the API). */
export async function GET() {
  try {
    return NextResponse.json(await hudumika.get("/v1/gulax/my-work"))
  } catch (e) { return errorResponse(e) }
}
