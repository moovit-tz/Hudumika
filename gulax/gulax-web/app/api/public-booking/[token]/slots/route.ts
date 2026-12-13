import { NextRequest } from "next/server"
import { publicRequest } from "@/lib/hudumika/public"
import { HudumikaError } from "@/lib/hudumika/client"

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const sp = req.nextUrl.searchParams
  const serviceId = sp.get("service_id") ?? ""
  const date = sp.get("date") ?? ""
  try {
    const data = await publicRequest(
      "GET",
      `/v1/gulax-booking/${encodeURIComponent(token)}/slots?service_id=${encodeURIComponent(serviceId)}&date=${encodeURIComponent(date)}`,
    )
    return Response.json(data)
  } catch (e) {
    const status = e instanceof HudumikaError ? e.status : 500
    return Response.json({ error: e instanceof Error ? e.message : "Failed to load slots" }, { status })
  }
}
