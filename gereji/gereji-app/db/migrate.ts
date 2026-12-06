// Run with: npx tsx db/migrate.ts
import Database from "better-sqlite3"
import path from "path"

const db = new Database(path.join(process.cwd(), "gereji.db"))

db.pragma("journal_mode = WAL")

// Add new columns to plan table (SQLite ignores if already exists via try/catch)
const planAlters = [
  `ALTER TABLE plan ADD COLUMN annualPrice REAL`,
  `ALTER TABLE plan ADD COLUMN includeMarketplace INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE plan ADD COLUMN includeInsurance INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE plan ADD COLUMN includeFinance INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE plan ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0`,
]

for (const sql of planAlters) {
  try { db.exec(sql) } catch { /* column already exists */ }
}

// Create subscription_payment table
db.exec(`
  CREATE TABLE IF NOT EXISTS subscription_payment (
    id          TEXT PRIMARY KEY,
    companyId   TEXT NOT NULL,
    planId      TEXT,
    planName    TEXT NOT NULL,
    amount      REAL NOT NULL,
    cycle       TEXT NOT NULL DEFAULT 'monthly',
    method      TEXT NOT NULL DEFAULT 'pending',
    reference   TEXT,
    status      TEXT NOT NULL DEFAULT 'pending',
    periodStart INTEGER,
    periodEnd   INTEGER,
    paidAt      INTEGER,
    createdAt   INTEGER NOT NULL DEFAULT (unixepoch())
  )
`)

console.log("✓ Schema migration complete")
db.close()
