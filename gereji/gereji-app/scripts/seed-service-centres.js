/**
 * seed-service-centres.js
 *
 * Seeds At The Wheel Tanzania service centre locations into a service_centres table.
 * Creates the table if it doesn't exist.
 *
 * Data source: atthewheel.co.tz (7 open branches, 1 coming soon)
 *
 * Usage:
 *   node scripts/seed-service-centres.js
 */

const Database = require("better-sqlite3")
const path     = require("path")
const crypto   = require("crypto")

const DB_PATH = path.join(__dirname, "../gereji.db")
const db      = new Database(DB_PATH)

// ── Create table if not exists ────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS service_centre (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    chain       TEXT,
    city        TEXT NOT NULL,
    country     TEXT NOT NULL DEFAULT 'Tanzania',
    address     TEXT,
    phone       TEXT,
    phone2      TEXT,
    email       TEXT,
    whatsapp    TEXT,
    website     TEXT,
    mapUrl      TEXT,
    lat         REAL,
    lng         REAL,
    services    TEXT DEFAULT '[]',
    brands      TEXT DEFAULT '[]',
    hours       TEXT,
    status      TEXT NOT NULL DEFAULT 'open',
    meta        TEXT DEFAULT '{}',
    createdAt   INTEGER NOT NULL DEFAULT (unixepoch())
  )
`)

const insert = db.prepare(`
  INSERT OR IGNORE INTO service_centre
    (id, name, chain, city, country, address, phone, phone2, email, whatsapp, mapUrl, services, brands, hours, status)
  VALUES (?, ?, ?, ?, 'Tanzania', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const SERVICES = JSON.stringify([
  "Tyres & Tyre Services", "Battery Services", "Oil Service",
  "Shock Absorbers", "Air Conditioning (Regassing)", "Parts & Accessories",
])

const BRANDS = JSON.stringify(["MRF", "Dunlop", "Goodride", "Bosch", "Amaron", "Total", "Toyota", "Castrol"])

const HOURS = "Mon–Sat 09:00–17:30"

const CENTRES = [
  // ── At The Wheel — Dar es Salaam ─────────────────────────────────────────
  {
    name: "At The Wheel — Kamata",
    chain: "At The Wheel",
    city: "Dar es Salaam",
    address: "Plot No 9, Nyerere Road, Kamata",
    phone: "+255710826423",
    phone2: "+255222113326",
    email: "kamata@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://goo.gl/maps/VhFgM7xnupSfhzEx5",
    status: "open",
  },
  {
    name: "At The Wheel — Kawe",
    chain: "At The Wheel",
    city: "Dar es Salaam",
    address: "Plot No 1012, Kawe/Mbezi Beach Area",
    phone: "+255652919413",
    phone2: null,
    email: "kawe@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://goo.gl/maps/WQrD54qXAEXaCyjT9",
    status: "open",
  },
  {
    name: "At The Wheel — Magomeni",
    chain: "At The Wheel",
    city: "Dar es Salaam",
    address: "Plot No 116, Block D, Magomeni, Morogoro Road",
    phone: "+255679287701",
    phone2: "+255222171887",
    email: "magomeni@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://goo.gl/maps/Coms2dENck4E2iHp7",
    status: "open",
  },
  {
    name: "At The Wheel — Mikocheni",
    chain: "At The Wheel",
    city: "Dar es Salaam",
    address: "Plot No 66, Block D, Msasani Village, Kinondoni District",
    phone: "+255652919455",
    phone2: "+255222775710",
    email: "mikocheni@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://goo.gl/maps/TrhsmJqC2veF7Deb8",
    status: "open",
  },
  {
    name: "At The Wheel — Oysterbay",
    chain: "At The Wheel",
    city: "Dar es Salaam",
    address: "Plot No 201, Haile Selassie Road, Oysterbay",
    phone: "+255652919431",
    phone2: "+255222600607",
    email: "oysterbay@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://goo.gl/maps/nxbwvijTEYSFNY6r5",
    status: "open",
  },

  // ── At The Wheel — Arusha ────────────────────────────────────────────────
  {
    name: "At The Wheel — Arusha (Old Moshi Road)",
    chain: "At The Wheel",
    city: "Arusha",
    address: "11272 Old Moshi Road, Arusha",
    phone: "+255769727142",
    phone2: null,
    email: "bm.arusha@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://maps.app.goo.gl/V9qbjy5yUL7eq4nh9",
    status: "open",
  },
  {
    name: "At The Wheel — Arusha (Corridor Area II)",
    chain: "At The Wheel",
    city: "Arusha",
    address: "Plot 31/2 Corridor Area II, Arusha",
    phone: "+255760526766",
    phone2: null,
    email: "bm.arusha@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://maps.app.goo.gl/MHMhprNvozpfWx4i7",
    status: "open",
  },

  // ── At The Wheel — Dodoma ────────────────────────────────────────────────
  {
    name: "At The Wheel — Dodoma",
    chain: "At The Wheel",
    city: "Dodoma",
    address: "Kilimokwanza, opposite Capital City Mall, Dar es Salaam Road, Dodoma",
    phone: "+255741968384",
    phone2: null,
    email: "dodoma@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: "https://maps.app.goo.gl/xzX5o5RLhGpmuzcg6",
    status: "open",
  },

  // ── At The Wheel — Mwanza (coming soon) ─────────────────────────────────
  {
    name: "At The Wheel — Mwanza",
    chain: "At The Wheel",
    city: "Mwanza",
    address: "Mwanza (location TBC)",
    phone: "+255800110014",
    phone2: null,
    email: "info@thewheel.co.tz",
    whatsapp: "+255774464221",
    mapUrl: null,
    status: "coming_soon",
  },

  // ── Auto Inc. Tanzania ───────────────────────────────────────────────────
  {
    name: "Auto Inc. Tanzania",
    chain: "Auto Inc.",
    city: "Dar es Salaam",
    address: "Dar es Salaam, Tanzania",
    phone: "+255800750339",
    phone2: null,
    email: null,
    whatsapp: null,
    mapUrl: null,
    status: "open",
  },
]

let inserted = 0, skipped = 0
const txn = db.transaction(() => {
  for (const c of CENTRES) {
    const r = insert.run(
      crypto.randomUUID(), c.name, c.chain, c.city,
      c.address, c.phone, c.phone2 ?? null, c.email,
      c.whatsapp ?? null, c.mapUrl ?? null,
      SERVICES, BRANDS, HOURS, c.status,
    )
    if (r.changes > 0) { inserted++; console.log(`  [+] ${c.name}`) }
    else               { skipped++;  console.log(`  [-] SKIP  ${c.name}`) }
  }
})

txn()
console.log(`\nDone. Inserted: ${inserted}  Skipped: ${skipped}`)
db.close()
