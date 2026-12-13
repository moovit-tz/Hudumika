import { NextRequest } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listBranches, createBranch } from "@/lib/data/branches"

export async function GET() {
  try {
    return Response.json(await listBranches())
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(req: NextRequest) {
  try {
    const { name, address } = await req.json() as { name?: string; address?: string }
    if (!name?.trim()) return Response.json({ error: "Name is required" }, { status: 400 })
    return Response.json(await createBranch({ name: name.trim(), address }), { status: 201 })
  } catch (e) {
    return errorResponse(e)
  }
}
