import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listVehicles } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { listJobCards } from "@/lib/data/job-cards"

/** ⌘K search across the workspace's Hudumika records (each list is tenant-scoped by Hudumika). */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? ""
  if (q.length < 2) return Response.json({ vehicles: [], customers: [], jobCards: [] })
  try {
    const [veh, cust, jobs] = await Promise.all([listVehicles({ q }), listCustomers(q), listJobCards({ q })])
    return Response.json({
      vehicles: veh.slice(0, 5).map(v => ({ id: v.id, plate: v.plate, make: v.make, model: v.model, year: v.year })),
      customers: cust.slice(0, 5).map(c => ({ id: c.id, name: c.name, email: c.email, phone: c.phone })),
      jobCards: jobs.slice(0, 5).map(j => ({ id: j.id, number: j.number, status: j.status, description: j.description })),
    })
  } catch (e) {
    return errorResponse(e)
  }
}
