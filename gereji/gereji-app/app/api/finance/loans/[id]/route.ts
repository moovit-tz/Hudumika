import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { getLoansDb, type FinanceLoanRow } from "../route"

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { id } = await params
  const body = await req.json()
  const db = getLoansDb()
  const existing = db
    .prepare("SELECT * FROM finance_loan WHERE id = ? AND companyId = ?")
    .get(id, session.user.companyId) as FinanceLoanRow | undefined
  if (!existing) return NextResponse.json({ error: "Loan agreement not found" }, { status: 404 })

  const next = {
    customer: body.customer !== undefined ? String(body.customer) : existing.customer,
    asset: body.asset !== undefined ? String(body.asset) : existing.asset,
    lender: body.lender !== undefined ? String(body.lender) : existing.lender,
    status: body.status !== undefined ? String(body.status) : existing.status,
    paidPrincipal: body.paidPrincipal !== undefined ? Number(body.paidPrincipal) : existing.paidPrincipal,
    arrears: body.arrears !== undefined ? Number(body.arrears) : existing.arrears,
    collateralStatus: body.collateralStatus !== undefined ? String(body.collateralStatus) : existing.collateralStatus,
    nextDueDate: body.nextDueDate !== undefined ? String(body.nextDueDate) : existing.nextDueDate,
  }

  db.prepare(`
    UPDATE finance_loan
    SET customer = ?, asset = ?, lender = ?, status = ?, paidPrincipal = ?, arrears = ?, collateralStatus = ?, nextDueDate = ?
    WHERE id = ? AND companyId = ?
  `).run(next.customer, next.asset, next.lender, next.status, next.paidPrincipal, next.arrears, next.collateralStatus, next.nextDueDate, id, session.user.companyId)

  const updated = db.prepare("SELECT * FROM finance_loan WHERE id = ?").get(id) as FinanceLoanRow
  return NextResponse.json({ loan: { ...updated, consentRecorded: Boolean(updated.consentRecorded) } })
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { id } = await params
  const db = getLoansDb()
  db.prepare("DELETE FROM finance_loan WHERE id = ? AND companyId = ?").run(id, session.user.companyId)
  return NextResponse.json({ deleted: true })
}
