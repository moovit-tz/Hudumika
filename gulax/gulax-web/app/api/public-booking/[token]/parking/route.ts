import { NextRequest } from "next/server"
import { publicRequest } from "@/lib/hudumika/public"
import { HudumikaError } from "@/lib/hudumika/client"

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const body = await req.json()
    const data = await publicRequest("POST", `/v1/gulax-booking/${encodeURIComponent(token)}/parking`, body)
    return Response.json(data, { status: 201 })
  } catch (e) {
    const status = e instanceof HudumikaError ? e.status : 500
    return Response.json({ error: e instanceof Error ? e.message : "Reservation failed" }, { status })
  }
}
