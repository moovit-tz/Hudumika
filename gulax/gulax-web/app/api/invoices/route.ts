import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/hudumika/client"
import { listInvoices } from "@/lib/data/invoices"

export async function GET() {
  try { return NextResponse.json(await listInvoices()) } catch (e) { return errorResponse(e) }
}

/**
 * Invoices are FinOps sales invoices raised from a job card
 * (POST /api/jobcards/:id/bill), so tax, the ledger and TRA fiscalisation
 * all go through one path. There is no second, free-form invoice here.
 */
export async function POST() {
  return NextResponse.json({ error: "Raise invoices from a job card (Create Invoice), or in Hudumika FinOps." }, { status: 405 })
}
