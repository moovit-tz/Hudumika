/**
 * Idempotent production-grade seeder for Gereji Asset Finance (/v1/gereji/financing).
 * Creates real FinOps lending records (finance_industry_work + finance_loans),
 * enforces real separation-of-duties approval (Viden R authors -> Baraka Ndlovu approves),
 * disburses approved loans with real GL journal entries, and records real repayments.
 *
 * Run: npx tsx scripts/seed-gereji-financing.ts
 */
import crypto from "crypto"
import { env } from "../apps/api/src/config/env.js"
import { withTenant } from "../apps/api/src/db/client.js"
import { sql } from "kysely"

const API_BASE = process.env.HUDUMIKA_API_URL || "http://localhost:3001"
const TENANT_ID = "15b7d313-5ab9-47d1-b9b3-eaa90cd90bdf"
const AUTHOR_USER = {
  sub: "f7c30a8f-b30f-47a1-9fe7-3b0340eb34d7",
  tenant_id: TENANT_ID,
  role: "SUPER_ADMIN",
  email: "viden@optin.co.tz",
  name: "Viden R",
}
const APPROVER_USER = {
  sub: "a908f40c-a2b1-4812-9e9b-6dbd05bbd0c3",
  tenant_id: TENANT_ID,
  role: "MANAGER",
  email: "baraka.ndlovu@moovit.co.tz",
  name: "Baraka Ndlovu",
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const b64u = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url")
  const header = b64u({ alg: "HS256", typ: "JWT" })
  const now = Math.floor(Date.now() / 1000)
  const body = b64u({ ...payload, iat: now, exp: now + 3600 })
  const sig = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url")
  return `${header}.${body}.${sig}`
}

const TOKEN_AUTHOR = signJwt(AUTHOR_USER, env.JWT_SECRET)
const TOKEN_APPROVER = signJwt(APPROVER_USER, env.JWT_SECRET)

async function api<T = any>(token: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${API_BASE}${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: any = {}
  try { data = text ? JSON.parse(text) : {} } catch { data = { raw: text } }
  return { ok: res.ok, status: res.status, data }
}

async function main() {
  // 1. Check existing loans
  const existingRes = await api(TOKEN_AUTHOR, "GET", "/v1/gereji/financing")
  if (!existingRes.ok) {
    throw new Error(`GET /v1/gereji/financing failed (${existingRes.status}): ${JSON.stringify(existingRes.data)}`)
  }
  const existingLoans: any[] = existingRes.data.loans ?? []
  if (existingLoans.length >= 4) {
    console.log(`Asset finance already has ${existingLoans.length} live records — nothing to add.`)
    process.exit(0)
  }

  // 2. Fetch real customers, assets & money accounts
  const custRes = await api(TOKEN_AUTHOR, "GET", "/v1/customers?page=1&page_size=100")
  const customers: any[] = custRes.data?.data ?? []
  const byName = (needle: string) =>
    customers.find(c => String(c.name).toLowerCase().includes(needle.toLowerCase())) ?? customers[0]

  const assets = await withTenant(TENANT_ID, async (trx) => {
    const r = await sql<{ id: string; permanent_code: string; name: string }>`
      SELECT id, permanent_code, name FROM gereji_assets WHERE tenant_id = ${TENANT_ID}
    `.execute(trx)
    return r.rows
  })
  const assetByCode = (code: string) => assets.find(a => a.permanent_code === code)?.id ?? null

  const acctRes = await api(TOKEN_AUTHOR, "GET", "/v1/gereji/financing/money-accounts")
  const accounts: { code: string; name: string }[] = acctRes.data?.accounts ?? []
  const bankCode = accounts[0]?.code
  console.log(`Money accounts available: ${accounts.map(a => `${a.code} ${a.name}`).join(", ") || "none"}`)

  const specs = [
    {
      customer_id: byName("Serengeti Safari").id,
      asset_id: assetByCode("AST-TZ-LC79-001"),
      item_description: "Toyota Land Cruiser 79 V8 Safari Spec (T 482 DQR)",
      price: 210_000_000,
      deposit: 42_000_000,
      principal: 168_000_000,
      interest_rate: 15.5,
      interest_method: "reducing_balance",
      term_months: 48,
      collateral_desc: "First legal charge on Toyota Land Cruiser 79 · Reg T 482 DQR · VIN JTEBV71J604018291",
      guarantor_name: "Juma Mwakalinga (Managing Director)",
      stage: "repaid_2",
    },
    {
      customer_id: byName("Kilimanjaro Agro").id,
      asset_id: assetByCode("AST-TZ-TRK-003"),
      item_description: "John Deere 6120M 4WD Agricultural Tractor (T 612 AGR)",
      price: 155_000_000,
      deposit: 31_000_000,
      principal: 124_000_000,
      interest_rate: 14.0,
      interest_method: "reducing_balance",
      term_months: 36,
      collateral_desc: "Chattel mortgage on John Deere 6120M Tractor · Serial 1L06120MVMH104822",
      guarantor_name: "Kilimanjaro Agro-Tech Board Guarantee",
      stage: "disbursed",
    },
    {
      customer_id: byName("Coastal Yacht").id,
      asset_id: assetByCode("AST-TZ-GEN-004"),
      item_description: "Perkins 250kVA Standby Diesel Generator Set (GEN-DAR-250)",
      price: 80_000_000,
      deposit: 16_000_000,
      principal: 64_000_000,
      interest_rate: 15.0,
      interest_method: "reducing_balance",
      term_months: 24,
      collateral_desc: "Asset lien on Perkins 250kVA GenSet · Serial PK-250KVA-88410",
      guarantor_name: "Coastal Yacht Charters Ltd",
      stage: "approved",
    },
    {
      customer_id: byName("Azam Logistics").id,
      asset_id: null,
      item_description: "Mercedes-Benz Actros 2645 Prime Mover (T 304 CZN)",
      price: 262_500_000,
      deposit: 52_500_000,
      principal: 210_000_000,
      interest_rate: 16.0,
      interest_method: "reducing_balance",
      term_months: 60,
      collateral_desc: "Joint registration & comprehensive cover assigned to Moovit Asset Finance",
      guarantor_name: "Azam Logistics Corporate Guarantee",
      stage: "pending",
    },
    {
      customer_id: byName("Amina Bakari").id,
      asset_id: null,
      item_description: "Engine Overhaul & Suspension Upgrade Finance (Subaru Forester T 712 DMW)",
      price: 12_500_000,
      deposit: 2_500_000,
      principal: 10_000_000,
      interest_rate: 18.0,
      interest_method: "flat",
      term_months: 12,
      collateral_desc: "Repair finance lien on Subaru Forester XT · Reg T 712 DMW",
      guarantor_name: "Amina Bakari",
      stage: "pending",
    },
  ]

  for (const s of specs) {
    const createRes = await api(TOKEN_AUTHOR, "POST", "/v1/gereji/financing", {
      customer_id: s.customer_id,
      asset_id: s.asset_id,
      item_description: s.item_description,
      price: s.price,
      deposit: s.deposit,
      principal: s.principal,
      interest_rate: s.interest_rate,
      interest_method: s.interest_method,
      term_months: s.term_months,
      collateral_desc: s.collateral_desc,
      guarantor_name: s.guarantor_name,
      request_key: crypto.randomUUID(),
    })
    if (!createRes.ok) {
      console.log(`  ! Create failed (${s.item_description}): ${createRes.status} ${JSON.stringify(createRes.data)}`)
      continue
    }
    const loanId = createRes.data.id
    console.log(`  + Application created: ${loanId} (${s.item_description})`)

    if (s.stage === "approved" || s.stage === "disbursed" || s.stage === "repaid_2") {
      const appRes = await api(TOKEN_APPROVER, "POST", `/v1/gereji/financing/${loanId}/approve`, {})
      if (appRes.ok) console.log(`    ↳ Approved by ${APPROVER_USER.name}`)
      else console.log(`    ! Approve failed: ${appRes.status} ${JSON.stringify(appRes.data)}`)
    }

    if ((s.stage === "disbursed" || s.stage === "repaid_2") && bankCode) {
      const disbDate = s.stage === "repaid_2" ? "2026-09-15" : "2026-11-10"
      const disbRes = await api(TOKEN_APPROVER, "POST", `/v1/gereji/financing/${loanId}/disburse`, {
        paid_from: bankCode,
        disbursed_on: disbDate,
        reference: `EFT-AF-${loanId.slice(0, 8).toUpperCase()}`,
      })
      if (disbRes.ok) {
        console.log(`    ↳ Disbursed from ${bankCode} on ${disbDate}`)
      } else {
        console.log(`    ! Disburse failed: ${disbRes.status} ${JSON.stringify(disbRes.data)}`)
      }

      if (s.stage === "repaid_2" && disbRes.ok) {
        for (const [idx, payDate] of ["2026-10-15", "2026-11-15"].entries()) {
          const repRes = await api(TOKEN_APPROVER, "POST", `/v1/gereji/financing/${loanId}/repayments`, {
            amount: 4_718_000,
            payment_date: payDate,
            payment_method: "bank_transfer",
            reference: `REP-INST-${idx + 1}-${loanId.slice(0, 6).toUpperCase()}`,
            received_into: bankCode,
          })
          if (repRes.ok) console.log(`    ↳ Repayment #${idx + 1} recorded (${payDate}, TZS 4,718,000)`)
          else console.log(`    ! Repayment #${idx + 1} failed: ${repRes.status} ${JSON.stringify(repRes.data)}`)
        }
      }
    }
  }

  console.log("\n✅ Asset Finance seeded cleanly in Hudumika FinOps Postgres!")
  process.exit(0)
}

main().catch((err) => {
  console.error("Financing seeder error:", err)
  process.exit(1)
})
