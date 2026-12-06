import { NextResponse } from "next/server"
import Database from "better-sqlite3"
import path from "path"
import crypto from "crypto"
import { auth } from "@/lib/auth"

export type FinanceLoanRow = {
  id: string
  companyId: string
  refNo: string
  customer: string
  asset: string
  lender: string
  principal: number
  deposit: number
  tenorMonths: number
  interestRatePct: number
  monthlyInstalment: number
  paidPrincipal: number
  arrears: number
  status: "pending" | "active" | "arrears" | "settled"
  collateralStatus: "lien_active" | "released"
  consentRecorded: number
  nextDueDate: string
  createdAt: number
}

let _db: Database.Database | null = null
export function getLoansDb(): Database.Database {
  if (!_db) {
    _db = new Database(path.join(process.cwd(), "gereji.db"))
    _db.pragma("journal_mode = WAL")
  }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS finance_loan (
      id TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      refNo TEXT NOT NULL,
      customer TEXT NOT NULL,
      asset TEXT NOT NULL,
      lender TEXT NOT NULL,
      principal REAL NOT NULL,
      deposit REAL NOT NULL DEFAULT 0,
      tenorMonths INTEGER NOT NULL DEFAULT 36,
      interestRatePct REAL NOT NULL DEFAULT 15.5,
      monthlyInstalment REAL NOT NULL,
      paidPrincipal REAL NOT NULL DEFAULT 0,
      arrears REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      collateralStatus TEXT NOT NULL DEFAULT 'lien_active',
      consentRecorded INTEGER NOT NULL DEFAULT 1,
      nextDueDate TEXT NOT NULL DEFAULT 'Upon approval',
      createdAt INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  return _db
}

function seedDefaultLoansIfEmpty(db: Database.Database, companyId: string) {
  const count = (db.prepare("SELECT COUNT(*) as n FROM finance_loan WHERE companyId = ?").get(companyId) as { n: number }).n
  if (count > 0) return
  const ins = db.prepare(`
    INSERT INTO finance_loan (
      id, companyId, refNo, customer, asset, lender, principal, deposit,
      tenorMonths, interestRatePct, monthlyInstalment, paidPrincipal, arrears,
      status, collateralStatus, consentRecorded, nextDueDate
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const rows = [
    [crypto.randomUUID(), companyId, "LN-2026-0142", "Serengeti Safari Tours Ltd", "Toyota Land Cruiser 79 · T 482 DQR", "CRDB Asset Finance", 168_000_000, 42_000_000, 48, 15.5, 4_718_000, 56_600_000, 0, "active", "lien_active", 1, "2026-12-25"],
    [crypto.randomUUID(), companyId, "LN-2026-0139", "Kilimanjaro Agro-Tech", "John Deere 6120M Tractor · JD-6120M-TZ", "NMB Agri-Finance", 124_000_000, 31_000_000, 36, 14.0, 4_238_000, 12_700_000, 5_000_000, "arrears", "lien_active", 1, "2026-12-01"],
    [crypto.randomUUID(), companyId, "LN-2026-0148", "Azam Logistics Tanzania", "Mercedes-Benz Actros 2645 · T 304 CZN", "Stanbic Fleet Finance", 210_000_000, 52_500_000, 60, 16.0, 5_107_000, 0, 0, "pending", "lien_active", 1, "Upon approval"],
    [crypto.randomUUID(), companyId, "LN-2025-0094", "Coastal Yacht Charters", "Perkins 250kVA Standby GenSet · PK-250-DAR", "KCB Equipment Leasing", 64_000_000, 16_000_000, 24, 15.0, 3_103_000, 64_000_000, 0, "settled", "released", 1, "Paid in full"],
  ]
  const tx = db.transaction(() => {
    for (const r of rows) ins.run(...r)
  })
  tx()
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const db = getLoansDb()
  seedDefaultLoansIfEmpty(db, session.user.companyId)
  const rows = db
    .prepare("SELECT * FROM finance_loan WHERE companyId = ? ORDER BY createdAt DESC")
    .all(session.user.companyId) as FinanceLoanRow[]
  return NextResponse.json({
    loans: rows.map(r => ({ ...r, consentRecorded: Boolean(r.consentRecorded) })),
  })
}

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = await req.json()
  const customer = String(body.customer ?? "").trim()
  const asset = String(body.asset ?? "").trim()
  const lender = String(body.lender ?? "CRDB Asset Finance").trim()
  const assetPrice = Number(body.assetPrice ?? body.principal ?? 0)
  const deposit = Number(body.deposit ?? 0)
  const principal = body.principal !== undefined && body.assetPrice === undefined ? Number(body.principal) : Math.max(0, assetPrice - deposit)
  const tenorMonths = Math.max(1, Number(body.tenorMonths ?? 36))
  const interestRatePct = Math.max(0, Number(body.interestRatePct ?? 15.5))
  if (!customer || !asset || principal <= 0) {
    return NextResponse.json({ error: "Customer, asset, and financed principal are required" }, { status: 400 })
  }
  const r = interestRatePct / 100 / 12
  const monthlyInstalment = r > 0
    ? Math.round((principal * r * Math.pow(1 + r, tenorMonths)) / (Math.pow(1 + r, tenorMonths) - 1))
    : Math.round(principal / tenorMonths)

  const db = getLoansDb()
  const id = crypto.randomUUID()
  const refNo = `LN-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`
  db.prepare(`
    INSERT INTO finance_loan (
      id, companyId, refNo, customer, asset, lender, principal, deposit,
      tenorMonths, interestRatePct, monthlyInstalment, paidPrincipal, arrears,
      status, collateralStatus, consentRecorded, nextDueDate
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'pending', 'lien_active', ?, 'Upon approval')
  `).run(id, session.user.companyId, refNo, customer, asset, lender, principal, deposit, tenorMonths, interestRatePct, monthlyInstalment, body.consentRecorded === false ? 0 : 1)

  const created = db.prepare("SELECT * FROM finance_loan WHERE id = ?").get(id) as FinanceLoanRow
  return NextResponse.json({ loan: { ...created, consentRecorded: Boolean(created.consentRecorded) } }, { status: 201 })
}
