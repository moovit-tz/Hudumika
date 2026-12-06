/**
 * seed-auto-inc.js
 *
 * Seeds Auto Inc. Tanzania product categories and sample products
 * into the marketplace (ec_product / ec_category tables).
 *
 * Auto Inc. product categories: Air Filters, Batteries, Brake Pads,
 * Cabin Filters, Fuel Filters, Lubricants, Oil Filters, Spark Plugs,
 * Tyres, Wipers. 206 products total on their site.
 *
 * Brand visible: TGMO (Toyota Genuine Motor Oil)
 * Phone: 0800750339 (Dar es Salaam)
 *
 * Usage:
 *   node scripts/seed-auto-inc.js
 */

const Database = require("better-sqlite3")
const path     = require("path")
const crypto   = require("crypto")

const DB_PATH  = path.join(__dirname, "../gereji.db")
const db       = new Database(DB_PATH)

function getCompanyId() {
  const row = db.prepare("SELECT id FROM company LIMIT 1").get()
  if (!row) throw new Error("No company in DB")
  return row.id
}

function getCategoryId(companyId, name) {
  const row = db.prepare("SELECT id FROM ec_category WHERE companyId=? AND name=? LIMIT 1").get(companyId, name)
  return row?.id ?? null
}

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

const insertCat = db.prepare(`
  INSERT OR IGNORE INTO ec_category (id, companyId, name, slug, color, isActive, sortOrder, createdAt)
  VALUES (?, ?, ?, ?, ?, 1, ?, unixepoch())
`)

const insertProd = db.prepare(`
  INSERT INTO ec_product (
    id, companyId, categoryId, type, productType, name, slug, description,
    sku, brand, price, comparePrice, stock, unit, status, isFeatured,
    tags, meta, totalSold, createdAt, updatedAt
  ) VALUES (
    ?, ?, ?, 'product', 'spare_part', ?, ?, ?,
    ?, ?, ?, ?, ?, 'piece', 'active', 0,
    '[]', ?, 0, unixepoch(), unixepoch()
  )
`)

function upsert(companyId, catId, p) {
  const exists = db.prepare("SELECT id FROM ec_product WHERE companyId=? AND sku=?").get(companyId, p.sku)
  if (exists) return "skip"
  insertProd.run(
    crypto.randomUUID(), companyId, catId,
    p.name, slug(p.name), p.desc ?? null,
    p.sku, p.brand ?? null,
    p.price ?? 0, p.comparePrice ?? null, p.stock ?? 30,
    JSON.stringify({ oem: p.oem ?? [], xref: p.xref ?? [], fits: p.fits ?? [], source: "Auto Inc." }),
  )
  return "insert"
}

// ── New categories for Auto Inc. products ────────────────────────────────────
const NEW_CATS = [
  { name: "Wipers",         color: "#475569", order: 20 },
  { name: "Spark Plugs",    color: "#ea580c", order: 21 },
  { name: "Batteries",      color: "#1d4ed8", order: 22 },
]

// ── Products ─────────────────────────────────────────────────────────────────
const PRODUCTS = [
  // ═══ LUBRICANTS & CHEMICALS ═══════════════════════════════════════════════
  // TGMO — Toyota Genuine Motor Oil (Auto Inc. brand)
  {
    category: "Lubricants & Chemicals",
    name: "TGMO 5W-30 Full Synthetic Engine Oil 4L",
    sku: "AI-TGMO-5W30-4L", brand: "TGMO", price: 38000, comparePrice: 44000, stock: 25,
    oem: ["08880-83765"], fits: ["Toyota Hilux","Toyota Land Cruiser","Toyota Prado","Toyota Fortuner"],
    desc: "Toyota Genuine Motor Oil 5W-30 Full Synthetic 4 litres. For modern turbocharged diesel engines.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "TGMO 10W-40 Semi-Synthetic Engine Oil 4L",
    sku: "AI-TGMO-10W40-4L", brand: "TGMO", price: 28000, comparePrice: 34000, stock: 30,
    oem: ["08880-02705"], fits: ["Toyota Corolla","Toyota Yaris","Toyota Auris","Toyota Rush"],
    desc: "Toyota Genuine Motor Oil 10W-40 Semi-Synthetic 4 litres.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "Total Quartz 7000 10W-40 4L",
    sku: "AI-TOTAL-Q7-10W40-4L", brand: "Total", price: 32000, comparePrice: 38000, stock: 20,
    desc: "Total Quartz 7000 10W-40 4 litres. Suitable for petrol and diesel engines.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "Castrol GTX 20W-50 5L",
    sku: "AI-CASTROL-GTX-20W50-5L", brand: "Castrol", price: 36000, comparePrice: 42000, stock: 20,
    desc: "Castrol GTX 20W-50 Conventional Oil 5 litres. Good for older high-mileage engines in hot climates.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "ATF Dexron III Automatic Transmission Fluid 1L",
    sku: "AI-ATF-DEX3-1L", brand: "Total", price: 8500, comparePrice: 10000, stock: 25,
    desc: "Automatic Transmission Fluid Dexron III 1 litre.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "Power Steering Fluid 500ml",
    sku: "AI-PSF-500ML", brand: "Total", price: 4500, comparePrice: 5500, stock: 30,
    desc: "Universal power steering fluid 500ml.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "Brake Fluid DOT 3 500ml",
    sku: "AI-BF-DOT3-500ML", brand: "Bosch", price: 4800, comparePrice: 5800, stock: 35,
    desc: "Brake fluid DOT 3 500ml. Compatible with all DOT 3 systems.",
  },
  {
    category: "Lubricants & Chemicals",
    name: "Engine Coolant / Antifreeze 1L (Blue, Pre-mixed)",
    sku: "AI-COOLANT-1L", brand: "Total", price: 6500, comparePrice: 8000, stock: 25,
    desc: "Organic acid technology coolant 1 litre pre-mixed. Suitable for all aluminium engines.",
  },

  // ═══ BATTERIES ════════════════════════════════════════════════════════════
  {
    category: "Batteries",
    name: "Amaron Go 55B24LS Car Battery (45Ah)",
    sku: "AI-BAT-AMARON-55B24L", brand: "Amaron", price: 165000, comparePrice: 195000, stock: 8,
    oem: [], xref: ["55B24LS"],
    fits: ["Toyota Corolla 2002-2014","Toyota Vitz 2005-2015","Honda Civic 2006-2011","Nissan Note 2006-2013"],
    desc: "Amaron Go 55B24LS 45Ah maintenance-free car battery. 18-month warranty.",
  },
  {
    category: "Batteries",
    name: "Amaron Go 75D23L Car Battery (60Ah)",
    sku: "AI-BAT-AMARON-75D23L", brand: "Amaron", price: 220000, comparePrice: 260000, stock: 6,
    oem: [], xref: ["75D23L"],
    fits: ["Toyota Hilux 2005-2018","Toyota Land Cruiser Prado","Nissan X-Trail","Mitsubishi Pajero"],
    desc: "Amaron Go 75D23L 60Ah heavy-duty maintenance-free battery. 24-month warranty.",
  },
  {
    category: "Batteries",
    name: "Bosch S4 027 Car Battery (74Ah)",
    sku: "AI-BAT-BOSCH-S4027", brand: "Bosch", price: 285000, comparePrice: 330000, stock: 5,
    oem: [], xref: ["S4027","0092S40270"],
    fits: ["BMW 3 Series","Mercedes-Benz C-Class","Volkswagen Golf","Audi A4"],
    desc: "Bosch S4 027 EFB battery 74Ah for start-stop European vehicles. 2-year warranty.",
  },
  {
    category: "Batteries",
    name: "Amaron Hi-Life 130E41R Truck Battery (120Ah)",
    sku: "AI-BAT-AMARON-130E41R", brand: "Amaron", price: 385000, comparePrice: 450000, stock: 4,
    oem: [], xref: ["130E41R"],
    fits: ["Isuzu NPR/NQR/FRR","Mitsubishi Fuso Canter","Toyota Dyna"],
    desc: "Amaron Hi-Life 130E41R 120Ah commercial truck battery. 18-month warranty.",
  },

  // ═══ WIPERS ═══════════════════════════════════════════════════════════════
  {
    category: "Wipers",
    name: "Bosch Aerotwin Wiper Blade 24\" (600mm)",
    sku: "AI-WIPER-BOSCH-A24", brand: "Bosch", price: 8500, comparePrice: 10500, stock: 20,
    xref: ["AP24U","3 397 008 538"],
    fits: ["Toyota Corolla E120/E150","Honda Civic 2005-2011","Nissan Tiida 2004-2012"],
    desc: "Bosch Aerotwin flat beam wiper blade 600mm (24 inch). Frameless design for better pressure distribution.",
  },
  {
    category: "Wipers",
    name: "Bosch Aerotwin Wiper Blade 22\" (550mm)",
    sku: "AI-WIPER-BOSCH-A22", brand: "Bosch", price: 7800, comparePrice: 9500, stock: 25,
    xref: ["AP22U","3 397 008 537"],
    desc: "Bosch Aerotwin flat beam wiper blade 550mm (22 inch). Universal fit.",
  },
  {
    category: "Wipers",
    name: "Toyota Hilux Front Wiper Blade Set (Driver + Passenger)",
    sku: "AI-WIPER-HILUX-SET", brand: "Bosch", price: 14500, comparePrice: 18000, stock: 15,
    oem: ["85241-0K030","85242-0K030"], xref: ["A283S"],
    fits: ["Toyota Hilux 2005-2015"],
    desc: "OEM-spec front wiper blade pair for Toyota Hilux N70 (2005-2015). 600mm driver + 400mm passenger.",
  },
  {
    category: "Wipers",
    name: "Land Rover Discovery 3/4 Wiper Blade Set",
    sku: "AI-WIPER-DISCO3-SET", brand: "Bosch", price: 16500, comparePrice: 20000, stock: 8,
    oem: ["DKB500090","DKB500060"], xref: ["A540S"],
    fits: ["Land Rover Discovery 3 2004-2009","Land Rover Discovery 4 2009-2016"],
    desc: "Front wiper blade set for Land Rover Discovery 3/4.",
  },

  // ═══ SPARK PLUGS ══════════════════════════════════════════════════════════
  {
    category: "Spark Plugs",
    name: "Denso Iridium Spark Plug IK20 (Singles)",
    sku: "AI-SP-DENSO-IK20", brand: "Denso", price: 4800, comparePrice: 5800, stock: 50,
    oem: ["90919-01253"], xref: ["IK20","5304"],
    fits: ["Toyota Corolla 1ZZ-FE","Toyota Yaris","Toyota Avensis","Toyota Wish","Toyota Auris"],
    desc: "Denso Iridium Power spark plug IK20. Superior ignitability for better fuel economy and performance.",
  },
  {
    category: "Spark Plugs",
    name: "NGK Iridium IX Spark Plug BKR6EIX (Single)",
    sku: "AI-SP-NGK-BKR6EIX", brand: "NGK", price: 5200, comparePrice: 6500, stock: 45,
    oem: [], xref: ["BKR6EIX","2309"],
    fits: ["Toyota Hilux 2TR-FE","Honda Civic D16","Subaru EJ20 N/A","Nissan 4-cylinder petrol"],
    desc: "NGK Iridium IX BKR6EIX spark plug. 0.6mm ultra-fine iridium tip.",
  },
  {
    category: "Spark Plugs",
    name: "NGK Iridium Spark Plug Set — Toyota Hilux 2.7L (4pc)",
    sku: "AI-SP-NGK-2TR-SET4", brand: "NGK", price: 19500, comparePrice: 24000, stock: 15,
    oem: ["90919-01253"], xref: ["ILKAR7L11","5787"],
    fits: ["Toyota Hilux 2TR-FE 2.7L 2005-2018"],
    desc: "Set of 4 NGK Iridium Laser spark plugs for Toyota 2TR-FE 2.7L engine.",
  },
  {
    category: "Spark Plugs",
    name: "Bosch Platinum Spark Plug FR7DPP33 (Single)",
    sku: "AI-SP-BOSCH-FR7DPP33", brand: "Bosch", price: 4500, comparePrice: 5500, stock: 40,
    oem: [], xref: ["FR7DPP33","0242235666"],
    fits: ["BMW 3 Series","Volkswagen Golf","Audi A4 2.0 FSI","Mercedes C-Class 2.0"],
    desc: "Bosch Platinum FR7DPP33 double-fine wire platinum spark plug.",
  },

  // ═══ AIR FILTERS ══════════════════════════════════════════════════════════
  {
    category: "Air Intake",
    name: "Mann Air Filter C 30 110/2 — Toyota Hilux 2.5/3.0D",
    sku: "AI-AF-MANN-C30110", brand: "Mann", price: 1650, comparePrice: 2100, stock: 35,
    oem: ["17801-30040"], xref: ["C30110/2","LX2051"],
    fits: ["Toyota Hilux KUN25/26 2005-2015","Toyota Fortuner 2005-2012"],
    desc: "Mann filter C 30 110/2 air filter for Toyota Hilux 1KD/2KD engine.",
  },
  {
    category: "Air Intake",
    name: "K&N High-Flow Air Filter HP-1001 — Toyota/Isuzu",
    sku: "AI-AF-KN-HP1001", brand: "K&N", price: 45000, comparePrice: 55000, stock: 5,
    xref: ["HP-1001","33-2388"],
    fits: ["Toyota Corolla 2001-2007","Toyota Prius 2004-2009","Isuzu D-Max 2003-2007"],
    desc: "K&N washable and reusable high-performance air filter. Lasts the lifetime of the vehicle.",
  },

  // ═══ OIL FILTERS ══════════════════════════════════════════════════════════
  {
    category: "Filters",
    name: "Toyota OEM Oil Filter (Small Thread 3/4-16)",
    sku: "AI-OF-TOY-SML", brand: "Toyota OEM", price: 650, comparePrice: 850, stock: 80,
    oem: ["90915-YZZD4"], xref: ["C-110","W68/1"],
    fits: ["Toyota Corolla 2001-2013","Toyota Yaris","Toyota Wish","Toyota Prius"],
    desc: "Genuine Toyota small-thread oil filter 3/4-16 UNF.",
  },
  {
    category: "Filters",
    name: "Toyota OEM Oil Filter (Large Thread 20mm-P1.5)",
    sku: "AI-OF-TOY-LGE", brand: "Toyota OEM", price: 850, comparePrice: 1100, stock: 60,
    oem: ["90915-YZZD2"], xref: ["C-111","W712/83"],
    fits: ["Toyota Hilux","Toyota Prado","Toyota Land Cruiser","Toyota Fortuner"],
    desc: "Genuine Toyota large-thread oil filter 20mm x 1.5 pitch. Suits 1KD/2KD/1GD/2GD/2TR.",
  },
  {
    category: "Filters",
    name: "Bosch Oil Filter P7105 — Nissan/Mitsubishi",
    sku: "AI-OF-BOSCH-P7105", brand: "Bosch", price: 1200, comparePrice: 1600, stock: 40,
    oem: [], xref: ["1457429105","P7105"],
    fits: ["Nissan X-Trail","Nissan Navara","Mitsubishi Outlander","Mitsubishi Pajero"],
    desc: "Bosch premium oil filter P7105 for Japanese vehicles.",
  },

  // ═══ CABIN FILTERS ════════════════════════════════════════════════════════
  {
    category: "Filters",
    name: "Toyota Corolla E150 Cabin Air Filter",
    sku: "AI-CAF-E150", brand: "Mann", price: 1200, comparePrice: 1500, stock: 40,
    oem: ["87139-02020"], xref: ["CU2442","CU-2442"],
    fits: ["Toyota Corolla E150 2007-2013","Toyota Auris 2007-2012"],
    desc: "Mann cabin air filter CU2442 for Toyota Corolla E150/Auris.",
  },
  {
    category: "Filters",
    name: "Toyota Hilux/Fortuner Cabin Air Filter",
    sku: "AI-CAF-HILUX", brand: "Mann", price: 1400, comparePrice: 1800, stock: 30,
    oem: ["87139-0K020"], xref: ["CU30006","CU30006"],
    fits: ["Toyota Hilux 2005-2015","Toyota Fortuner 2005-2012","Toyota Prado 2003-2009"],
    desc: "Mann CU 30 006 cabin filter for Toyota Hilux/Fortuner/Prado.",
  },

  // ═══ TYRES — sample range ═════════════════════════════════════════════════
  {
    category: "Tyres & Wheels",
    name: "MRF ZVTV 185/65R15 Passenger Tyre",
    sku: "AI-TY-MRF-185-65R15", brand: "MRF", price: 68000, comparePrice: 80000, stock: 12,
    desc: "MRF ZVTV 185/65R15 88H. All-season passenger car tyre. Good wet/dry traction.",
    fits: ["Toyota Corolla","Toyota Yaris","Honda Civic","Suzuki Swift","Hyundai i10"],
  },
  {
    category: "Tyres & Wheels",
    name: "Dunlop SP Sport 200 205/65R15 Passenger Tyre",
    sku: "AI-TY-DUNLOP-205-65R15", brand: "Dunlop", price: 88000, comparePrice: 105000, stock: 10,
    desc: "Dunlop SP Sport 200 205/65R15 94V. Sporty handling with low road noise.",
    fits: ["Toyota Corolla E150","Honda Accord","Nissan Almera","Mazda Axela"],
  },
  {
    category: "Tyres & Wheels",
    name: "Goodride AT SUV 265/70R16 All-Terrain",
    sku: "AI-TY-GOODRIDE-265-70R16-AT", brand: "Goodride", price: 98000, comparePrice: 118000, stock: 8,
    desc: "Goodride AT SUV 265/70R16 112S. All-terrain tyre for SUVs and light trucks.",
    fits: ["Toyota Hilux","Toyota Prado","Nissan Navara","Mitsubishi L200","Ford Ranger"],
  },
  {
    category: "Tyres & Wheels",
    name: "MRF MUS4 SUV 235/65R17 All-Season",
    sku: "AI-TY-MRF-235-65R17-MUS4", brand: "MRF", price: 105000, comparePrice: 125000, stock: 8,
    desc: "MRF MUS4 235/65R17 108H. Comfort-oriented SUV tyre.",
    fits: ["Toyota RAV4","Toyota Fortuner","Hyundai Santa Fe","Kia Sportage"],
  },
  {
    category: "Tyres & Wheels",
    name: "Dunlop Grandtrek PT3 265/65R17 SUV Tyre",
    sku: "AI-TY-DUNLOP-265-65R17-PT3", brand: "Dunlop", price: 128000, comparePrice: 155000, stock: 6,
    desc: "Dunlop Grandtrek PT3 265/65R17. Highway terrain performance tyre for SUVs.",
    fits: ["Toyota Land Cruiser Prado 150","Nissan Patrol Y62","Mitsubishi Pajero"],
  },

  // ═══ BRAKE PADS ═══════════════════════════════════════════════════════════
  {
    category: "Brakes & Clutch",
    name: "Bosch QuietCast Brake Pads — Toyota Corolla Front",
    sku: "AI-BP-BOSCH-COROLLA-F", brand: "Bosch", price: 12500, comparePrice: 15500, stock: 20,
    oem: ["04465-02260"], xref: ["BC905","BP891C"],
    fits: ["Toyota Corolla E120/E150 2001-2013","Toyota Auris 2007-2012"],
    desc: "Bosch QuietCast ceramic front brake pads for Toyota Corolla. Low dust, low noise.",
  },
  {
    category: "Brakes & Clutch",
    name: "Bosch QuietCast Brake Pads — Toyota Hilux Front",
    sku: "AI-BP-BOSCH-HILUX-F", brand: "Bosch", price: 16500, comparePrice: 20000, stock: 15,
    oem: ["04465-0K200"], xref: ["BC1253","BC-1253"],
    fits: ["Toyota Hilux KUN25/26 2005-2018","Toyota Fortuner 2005-2018"],
    desc: "Bosch QuietCast front brake pads for Toyota Hilux/Fortuner 4WD models.",
  },
  {
    category: "Brakes & Clutch",
    name: "EBC Greenstuff Brake Pads — BMW 3 Series Front",
    sku: "AI-BP-EBC-BMW3-F", brand: "EBC", price: 32000, comparePrice: 42000, stock: 8,
    oem: ["34116794300"], xref: ["DP61765","DP61765"],
    fits: ["BMW 3 Series E90/E92 2005-2013","BMW 1 Series E87 2004-2011"],
    desc: "EBC Greenstuff sport brake pads for BMW 3-series. Designed for sporty road driving.",
  },
]

// ── Run ───────────────────────────────────────────────────────────────────────
const companyId = getCompanyId()
console.log(`Company: ${companyId}`)

// Ensure new categories
for (const c of NEW_CATS) {
  const existing = db.prepare("SELECT id FROM ec_category WHERE companyId=? AND name=?").get(companyId, c.name)
  if (!existing) {
    insertCat.run(crypto.randomUUID(), companyId, c.name, slug(c.name), "#475569", c.order)
    console.log(`  [cat] ${c.name}`)
  }
}

let inserted = 0, skipped = 0
const txn = db.transaction(() => {
  for (const p of PRODUCTS) {
    const catId = getCategoryId(companyId, p.category)
    if (!catId) { console.warn(`  [WARN] category not found: ${p.category}`); continue }
    const r = upsert(companyId, catId, p)
    if (r === "insert") { inserted++; console.log(`  [+] ${p.name}`) }
    else                { skipped++;  console.log(`  [-] SKIP  ${p.sku}`) }
  }
})

txn()
console.log(`\nDone. Inserted: ${inserted}  Skipped: ${skipped}`)
db.close()
