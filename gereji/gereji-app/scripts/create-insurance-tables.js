const Database = require("better-sqlite3")
const path = require("path")

const db = new Database(path.join(__dirname, "../gereji.db"))

db.exec(`
  CREATE TABLE IF NOT EXISTS insurance_policy (
    id          TEXT PRIMARY KEY,
    companyId   TEXT NOT NULL,
    vehicleId   TEXT,
    customerId  TEXT,
    policyNo    TEXT NOT NULL,
    insurer     TEXT NOT NULL,
    coverType   TEXT NOT NULL DEFAULT 'comprehensive',
    sumInsured  REAL,
    premium     REAL,
    startDate   INTEGER,
    expiryDate  INTEGER,
    status      TEXT NOT NULL DEFAULT 'active',
    addons      TEXT DEFAULT '[]',
    notes       TEXT,
    meta        TEXT,
    createdAt   INTEGER NOT NULL DEFAULT (unixepoch()),
    updatedAt   INTEGER NOT NULL DEFAULT (unixepoch())
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS insurance_claim (
    id              TEXT PRIMARY KEY,
    companyId       TEXT NOT NULL,
    claimNo         TEXT NOT NULL,
    policyId        TEXT,
    vehicleId       TEXT,
    customerId      TEXT,
    jobCardId       TEXT,
    incidentDate    INTEGER,
    incidentType    TEXT NOT NULL DEFAULT 'accident',
    description     TEXT,
    estimatedCost   REAL,
    approvedAmount  REAL,
    status          TEXT NOT NULL DEFAULT 'lodged',
    inspectedAt     INTEGER,
    settledAt       INTEGER,
    adjustorName    TEXT,
    notes           TEXT,
    createdAt       INTEGER NOT NULL DEFAULT (unixepoch()),
    updatedAt       INTEGER NOT NULL DEFAULT (unixepoch())
  )
`)

console.log("insurance_policy and insurance_claim tables created.")
db.close()
