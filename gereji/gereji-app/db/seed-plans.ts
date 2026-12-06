// Run with: npx tsx db/seed-plans.ts
import Database from "better-sqlite3"
import path from "path"
import crypto from "crypto"

const db = new Database(path.join(process.cwd(), "gereji.db"))
db.pragma("journal_mode = WAL")

const PLANS = [
  {
    id: "plan_starter",
    name: "Starter",
    price: 29000,
    annualPrice: 23200,
    cycle: "monthly",
    maxUsers: 3,
    maxVehicles: 50,
    features: JSON.stringify([
      "Job Cards & Invoices",
      "Parts Inventory",
      "Vehicle History",
      "Up to 3 team members",
      "Up to 50 vehicles",
      "Email support",
    ]),
    includeMarketplace: 0,
    includeInsurance: 0,
    includeFinance: 0,
    sortOrder: 1,
    isActive: 1,
  },
  {
    id: "plan_growth",
    name: "Growth",
    price: 59000,
    annualPrice: 47200,
    cycle: "monthly",
    maxUsers: 10,
    maxVehicles: 200,
    features: JSON.stringify([
      "Everything in Starter",
      "Spares Marketplace",
      "Supplier listings",
      "Up to 10 team members",
      "Up to 200 vehicles",
      "AI Diagnostics",
      "Priority support",
    ]),
    includeMarketplace: 1,
    includeInsurance: 0,
    includeFinance: 0,
    sortOrder: 2,
    isActive: 1,
  },
  {
    id: "plan_professional",
    name: "Professional",
    price: 99000,
    annualPrice: 79200,
    cycle: "monthly",
    maxUsers: 25,
    maxVehicles: 999999,
    features: JSON.stringify([
      "Everything in Growth",
      "Insurance Services",
      "TIRA integration",
      "Policy & claims management",
      "Up to 25 team members",
      "Unlimited vehicles",
      "Custom reports",
    ]),
    includeMarketplace: 1,
    includeInsurance: 1,
    includeFinance: 0,
    sortOrder: 3,
    isActive: 1,
  },
  {
    id: "plan_enterprise",
    name: "Enterprise",
    price: 179000,
    annualPrice: 143200,
    cycle: "monthly",
    maxUsers: 999999,
    maxVehicles: 999999,
    features: JSON.stringify([
      "Everything in Professional",
      "Asset Financing",
      "Loan applications & approvals",
      "Repayment scheduling",
      "Unlimited team members",
      "Multi-location support",
      "Dedicated account manager",
      "24/7 priority support",
      "Custom integrations",
    ]),
    includeMarketplace: 1,
    includeInsurance: 1,
    includeFinance: 1,
    sortOrder: 4,
    isActive: 1,
  },
]

const upsert = db.prepare(`
  INSERT INTO plan (id, name, price, annualPrice, cycle, maxUsers, maxVehicles, features,
    includeMarketplace, includeInsurance, includeFinance, sortOrder, isActive)
  VALUES (@id, @name, @price, @annualPrice, @cycle, @maxUsers, @maxVehicles, @features,
    @includeMarketplace, @includeInsurance, @includeFinance, @sortOrder, @isActive)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name, price = excluded.price, annualPrice = excluded.annualPrice,
    maxUsers = excluded.maxUsers, maxVehicles = excluded.maxVehicles,
    features = excluded.features, includeMarketplace = excluded.includeMarketplace,
    includeInsurance = excluded.includeInsurance, includeFinance = excluded.includeFinance,
    sortOrder = excluded.sortOrder, isActive = excluded.isActive
`)

for (const plan of PLANS) {
  upsert.run(plan)
  console.log(`✓ Upserted plan: ${plan.name}`)
}

console.log("\n✓ Plans seed complete")
db.close()
