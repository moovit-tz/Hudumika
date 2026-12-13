import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listCustomers, createCustomer, type CustomerInput } from "@/lib/data/customers"

export async function GET(req: Request) {
  try {
    return NextResponse.json(await listCustomers(new URL(req.url).searchParams.get("q") ?? undefined))
  } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    return NextResponse.json(await createCustomer((await req.json()) as CustomerInput), { status: 201 })
  } catch (e) { return errorResponse(e) }
}
