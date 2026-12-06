/**
 * seed-oem-parts.js
 *
 * Extends the marketplace with OEM-grade parts data:
 *   - OEM part numbers stored in product.meta as JSON
 *   - Cross-reference (aftermarket) numbers
 *   - Vehicle compatibility stored in product.tags as JSON array
 *   - Car-part.com-style categories: Engine, Transmission, Brakes,
 *     Suspension, Electrical, Cooling, Body, Exhaust, Interior, Wheels
 *
 * Usage:
 *   node scripts/seed-oem-parts.js
 *   node scripts/seed-oem-parts.js --company <id>
 */

const Database = require("better-sqlite3")
const path     = require("path")
const crypto   = require("crypto")

const DB_PATH  = path.join(__dirname, "../gereji.db")
const db       = new Database(DB_PATH)

// ── Helpers ──────────────────────────────────────────────────────────────────
function getCompanyId() {
  const arg = process.argv.indexOf("--company")
  if (arg !== -1) return process.argv[arg + 1]
  const row = db.prepare("SELECT id FROM company LIMIT 1").get()
  if (!row) throw new Error("No company found in DB. Run --company <id>.")
  return row.id
}

function getCategoryId(companyId, name) {
  const row = db.prepare("SELECT id FROM ec_category WHERE companyId=? AND name=? LIMIT 1").get(companyId, name)
  return row?.id ?? null
}

function sku(code) { return `OEM-${code}` }

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

const insert = db.prepare(`
  INSERT INTO ec_product (
    id, companyId, categoryId, type, productType, name, slug, description,
    shortDesc, sku, brand, price, comparePrice, stock, unit, status,
    isFeatured, tags, meta, totalSold, createdAt, updatedAt
  ) VALUES (
    ?, ?, ?, 'product', 'spare_part', ?, ?, ?,
    ?, ?, ?, ?, ?, ?, 'piece', 'active',
    0, ?, ?, 0, unixepoch(), unixepoch()
  )
`)

function upsertProduct(companyId, catId, p) {
  const existing = db.prepare("SELECT id FROM ec_product WHERE companyId=? AND sku=?").get(companyId, p.sku)
  if (existing) return "skip"
  insert.run(
    crypto.randomUUID(), companyId, catId,
    p.name, slug(p.name), p.desc ?? null,
    p.shortDesc ?? null, p.sku, p.brand ?? null,
    p.price ?? 0, p.comparePrice ?? null, p.stock ?? 20,
    JSON.stringify(p.tags ?? []),
    JSON.stringify({
      oem:      p.oem      ?? [],
      xref:     p.xref     ?? [],
      fits:     p.fits     ?? [],
      partType: p.partType ?? null,
      notes:    p.notes    ?? null,
    }),
  )
  return "insert"
}

// ── Categories (ensure they exist) ───────────────────────────────────────────
const EXTRA_CATS = [
  { name: "Engine Parts",         color: "#dc2626" },
  { name: "Brakes & Clutch",      color: "#7c3aed" },
  { name: "Suspension & Steering",color: "#0891b2" },
  { name: "Filters",              color: "#059669" },
  { name: "Electrical & Lighting",color: "#d97706" },
  { name: "Cooling System",       color: "#2563eb" },
  { name: "Transmission",         color: "#475569" },
  { name: "Exhaust System",       color: "#6b7280" },
  { name: "Body Parts",           color: "#be185d" },
  { name: "Tyres & Wheels",       color: "#1d4ed8" },
  { name: "Lubricants & Chemicals",color: "#a16207" },
  { name: "Belts & Hoses",        color: "#0f766e" },
  { name: "Bearings & Seals",     color: "#7c3aed" },
  { name: "Accessories & Tools",  color: "#374151" },
  // New car-part.com style
  { name: "Glass & Mirrors",      color: "#0284c7" },
  { name: "Interior Parts",       color: "#854d0e" },
  { name: "Fuel System",          color: "#9f1239" },
  { name: "Air Intake",           color: "#166534" },
]

const insertCat = db.prepare(`
  INSERT OR IGNORE INTO ec_category (id, companyId, name, slug, color, isActive, createdAt)
  VALUES (?, ?, ?, ?, ?, 1, unixepoch())
`)

// ── Main ─────────────────────────────────────────────────────────────────────
const companyId = getCompanyId()
console.log(`Company: ${companyId}`)

// Ensure categories exist
for (const cat of EXTRA_CATS) {
  const existing = db.prepare("SELECT id FROM ec_category WHERE companyId=? AND name=?").get(companyId, cat.name)
  if (!existing) {
    insertCat.run(crypto.randomUUID(), companyId, cat.name, slug(cat.name), cat.color)
  }
}

// ── Parts data ───────────────────────────────────────────────────────────────
// Format:
//   category   – must match an ec_category name
//   name       – product display name
//   sku        – unique SKU (OEM-prefix + code)
//   brand      – OEM or aftermarket brand
//   price      – KES
//   oem        – array of OEM part numbers
//   xref       – aftermarket cross-reference numbers
//   fits       – compatible vehicles (Make Model Year)
//   partType   – sub-type string
//   desc       – long description

const PARTS = [
  // ════════════════════════════════════════════════════════════════════════
  // ENGINE PARTS
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Engine Parts",
    name: "Toyota 1KD-FTV Engine Piston Set (Std)",
    sku: sku("PISTON-1KD-STD"), brand: "NPR", price: 28500, comparePrice: 32000, stock: 8,
    oem: ["13101-30050","13101-30051"], xref: ["E4583","STD-1KD"],
    fits: ["Toyota Hilux 2005-2015","Toyota Land Cruiser Prado 2003-2009","Toyota Fortuner 2005-2012"],
    partType: "Piston", desc: "OEM-spec replacement piston set for Toyota 1KD-FTV 3.0L diesel engine. Standard bore size.",
  },
  {
    category: "Engine Parts",
    name: "Nissan ZD30DDTi Engine Gasket Set",
    sku: sku("GASKET-ZD30"), brand: "Elring", price: 18500, comparePrice: 22000, stock: 10,
    oem: ["10101-VK500","10101-VK501"], xref: ["GS1180","ZD30-GS"],
    fits: ["Nissan Patrol 2003-2012","Nissan Navara 2002-2010","Nissan X-Trail 2003-2007"],
    partType: "Gasket Set", desc: "Complete engine gasket set for Nissan ZD30 3.0L common-rail diesel. Includes head gasket, valve cover, sump.",
  },
  {
    category: "Engine Parts",
    name: "Toyota 3RZ Cylinder Head Gasket",
    sku: sku("HG-3RZ"), brand: "Fel-Pro", price: 4800, comparePrice: 5800, stock: 15,
    oem: ["11115-35020"], xref: ["26330PT","HS26330PT"],
    fits: ["Toyota Hilux 1997-2005","Toyota Land Cruiser 1990-2002","Toyota 4Runner 1995-2002"],
    partType: "Head Gasket", desc: "MLS (Multi-Layer Steel) head gasket for Toyota 3RZ-FE 2.7L engine. Superior sealing over OEM paper gasket.",
  },
  {
    category: "Engine Parts",
    name: "Mitsubishi 4D56 Engine Rebuild Kit",
    sku: sku("REBUILD-4D56"), brand: "Nitto", price: 42000, comparePrice: 50000, stock: 5,
    oem: ["MD997435","MD996945"], xref: ["4D56-RK","MN980623"],
    fits: ["Mitsubishi L200 1986-2015","Mitsubishi Pajero 1986-2006","Mitsubishi Delica 1986-2007"],
    partType: "Engine Rebuild Kit", desc: "Complete rebuild kit for Mitsubishi 4D56 2.5L diesel. Includes pistons, rings, bearings, gasket set, timing belt.",
  },
  {
    category: "Engine Parts",
    name: "Isuzu 4JJ1 Engine Main Bearings (Std)",
    sku: sku("BEARING-4JJ1-MAIN"), brand: "King Bearings", price: 9800, comparePrice: 12000, stock: 12,
    oem: ["8-97370-098-0","8-97239-565-0"], xref: ["MB5717","MB5717STD"],
    fits: ["Isuzu D-Max 2007-2019","Isuzu MU-X 2013-2019","Isuzu Trooper 2004-2006"],
    partType: "Main Bearings", desc: "Standard crankshaft main bearings for Isuzu 4JJ1-TC 3.0L diesel. Set of 5.",
  },
  {
    category: "Engine Parts",
    name: "Toyota 2TR-FE Valve Stem Seal Set",
    sku: sku("VSS-2TR"), brand: "Viton", price: 3200, comparePrice: 3800, stock: 25,
    oem: ["90913-02100","11213-75010"], xref: ["VS50620","SS50620"],
    fits: ["Toyota Hilux 2005-2018","Toyota Land Cruiser Prado 2003-2009","Toyota Fortuner 2005-2012","Toyota Hiace 2005-2018"],
    partType: "Valve Stem Seals", desc: "OEM-spec viton valve stem seals for 2TR-FE 2.7L engine. Set of 16 (8 intake + 8 exhaust).",
  },
  {
    category: "Engine Parts",
    name: "Honda D16 Conrod Bearings (Std)",
    sku: sku("BEARING-D16-CON"), brand: "King Bearings", price: 4500, comparePrice: 5500, stock: 18,
    oem: ["13211-P2A-000"], xref: ["CR807SI","CR807"],
    fits: ["Honda Civic 1996-2005","Honda Integra 1994-2001","Honda Logo 1996-2001"],
    partType: "Conrod Bearings", desc: "Standard connecting rod bearings for Honda D16Y/D16Z engine family. Set of 4 pairs.",
  },
  {
    category: "Engine Parts",
    name: "Subaru EJ20 EJ25 Head Gasket (MLS)",
    sku: sku("HG-EJ20-MLS"), brand: "Cometic", price: 12500, comparePrice: 15000, stock: 8,
    oem: ["11044AA520","11044AA600"], xref: ["C4377-040","C4377"],
    fits: ["Subaru Impreza 1993-2011","Subaru Legacy 1993-2009","Subaru Forester 1997-2011","Subaru WRX 2001-2014"],
    partType: "Head Gasket", desc: "Multi-Layer Steel head gasket for Subaru EJ20/EJ25 flat-four engine. Fixes common Subaru HG failure point.",
  },

  // ════════════════════════════════════════════════════════════════════════
  // FILTERS
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Filters",
    name: "Toyota 1KD/2KD Diesel Oil Filter",
    sku: sku("OF-1KD"), brand: "Denso", price: 850, comparePrice: 1100, stock: 80,
    oem: ["90915-YZZD2","90915-YZZD3"], xref: ["5301339","OC493","C110"],
    fits: ["Toyota Hilux 2005-2018","Toyota Land Cruiser Prado 2003-2009","Toyota Fortuner 2005-2012"],
    partType: "Oil Filter",
  },
  {
    category: "Filters",
    name: "Toyota Hilux KUN26 Air Filter",
    sku: sku("AF-KUN26"), brand: "Mann", price: 1450, comparePrice: 1800, stock: 50,
    oem: ["17801-30040","17801-30060"], xref: ["C25125","LX1580","AF3080"],
    fits: ["Toyota Hilux KUN26 2005-2015","Toyota Prado 2009-2015","Toyota Fortuner 2005-2012"],
    partType: "Air Filter",
  },
  {
    category: "Filters",
    name: "Nissan ZD30 Fuel Filter",
    sku: sku("FF-ZD30"), brand: "WIX", price: 1600, comparePrice: 2000, stock: 40,
    oem: ["16403-2S600","16403-VB300"], xref: ["WF8293","P550248","WK820/14"],
    fits: ["Nissan Patrol 2003-2012","Nissan Navara D22 2001-2010"],
    partType: "Fuel Filter",
  },
  {
    category: "Filters",
    name: "Toyota Corolla ZZE122 Cabin Air Filter",
    sku: sku("CAF-ZZE122"), brand: "Bosch", price: 950, comparePrice: 1200, stock: 60,
    oem: ["87139-02020","87139-02090"], xref: ["M2090","C2090S","1987432386"],
    fits: ["Toyota Corolla 2001-2007","Toyota Wish 2003-2009","Toyota RAV4 2001-2005"],
    partType: "Cabin Air Filter",
  },
  {
    category: "Filters",
    name: "Isuzu 4JJ1 Fuel Filter / Water Separator",
    sku: sku("FF-4JJ1"), brand: "Sakura", price: 2200, comparePrice: 2800, stock: 35,
    oem: ["8-98092-319-0","8-97305-797-1"], xref: ["FS-1001","FS1001"],
    fits: ["Isuzu D-Max 2007-2019","Isuzu MU-X 2013-2019"],
    partType: "Fuel Filter",
  },
  {
    category: "Filters",
    name: "Mitsubishi 4M41 Oil Filter",
    sku: sku("OF-4M41"), brand: "Mitsubishi OEM", price: 780, comparePrice: 950, stock: 45,
    oem: ["MZ690093","MZ690024"], xref: ["OC253","C-924","T9/OC16"],
    fits: ["Mitsubishi Pajero 2000-2006","Mitsubishi L200 2006-2015","Mitsubishi Challenger 2000-2009"],
    partType: "Oil Filter",
  },
  {
    category: "Filters",
    name: "Mercedes W204 C-Class Oil Filter Kit",
    sku: sku("OF-W204"), brand: "Mann", price: 2400, comparePrice: 3000, stock: 30,
    oem: ["A2711800109","A271180010980"], xref: ["HU711/51X","W718/1","E811HD35"],
    fits: ["Mercedes-Benz C-Class W204 2007-2014","Mercedes-Benz E-Class W212 2009-2016"],
    partType: "Oil Filter Kit",
  },
  {
    category: "Filters",
    name: "BMW N47 Diesel Oil Filter Housing Kit",
    sku: sku("OF-N47"), brand: "Mann", price: 3800, comparePrice: 4500, stock: 20,
    oem: ["11427805707","11427805708"], xref: ["HU717/5X","W717/5"],
    fits: ["BMW 1 Series 2007-2013","BMW 3 Series 2007-2012","BMW X1 2010-2015"],
    partType: "Oil Filter",
  },

  // ════════════════════════════════════════════════════════════════════════
  // BRAKES & CLUTCH
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Brakes & Clutch",
    name: "Toyota Hilux Front Brake Pads (KUN)",
    sku: sku("BP-HILUX-FRONT"), brand: "Brembo", price: 3800, comparePrice: 4500, stock: 30,
    oem: ["04465-0K200","04465-0K201"], xref: ["P83100","GDB3443","FDB1664"],
    fits: ["Toyota Hilux KUN25/26 2005-2018","Toyota Fortuner 2005-2018"],
    partType: "Brake Pads",
  },
  {
    category: "Brakes & Clutch",
    name: "Nissan Patrol Rear Brake Shoes",
    sku: sku("BS-PATROL-REAR"), brand: "Ferodo", price: 4500, comparePrice: 5500, stock: 20,
    oem: ["44060-VB025","44060-3S125"], xref: ["FSB4284","GS8629","1235"],
    fits: ["Nissan Patrol Y60 1987-1997","Nissan Patrol Y61 1997-2013"],
    partType: "Brake Shoes",
  },
  {
    category: "Brakes & Clutch",
    name: "Toyota Land Cruiser Front Brake Disc (Rotor)",
    sku: sku("DISC-LC200-FRONT"), brand: "DBA", price: 12500, comparePrice: 15000, stock: 12,
    oem: ["43512-60210","43512-60270"], xref: ["2731","DB2731","BG3574"],
    fits: ["Toyota Land Cruiser 200 2007-2021","Toyota Sequoia 2008-2018"],
    partType: "Brake Disc",
  },
  {
    category: "Brakes & Clutch",
    name: "Isuzu D-Max Clutch Kit (3pc)",
    sku: sku("CK-DMAX"), brand: "Sachs", price: 28000, comparePrice: 34000, stock: 8,
    oem: ["8-97257-483-0","8-97257-484-0"], xref: ["3000954107","K3000954107"],
    fits: ["Isuzu D-Max 2007-2019 2.5L/3.0L","Isuzu MU-X 2013-2019"],
    partType: "Clutch Kit",
  },
  {
    category: "Brakes & Clutch",
    name: "Mitsubishi L200 Clutch Kit (3pc)",
    sku: sku("CK-L200"), brand: "Exedy", price: 22000, comparePrice: 27000, stock: 10,
    oem: ["MR267528","MR267529"], xref: ["MMK2002","MMK-2002"],
    fits: ["Mitsubishi L200 1996-2007 2.5L","Mitsubishi Triton 2006-2015"],
    partType: "Clutch Kit",
  },
  {
    category: "Brakes & Clutch",
    name: "Subaru Forester/Impreza Brake Caliper (Front Right)",
    sku: sku("CAL-SUBARU-FR"), brand: "Cardone", price: 9500, comparePrice: 12000, stock: 6,
    oem: ["26660FE010","26660FE020"], xref: ["19B2733","FBC2733"],
    fits: ["Subaru Forester 1997-2008","Subaru Impreza 1997-2007","Subaru Legacy 2000-2009"],
    partType: "Brake Caliper",
  },

  // ════════════════════════════════════════════════════════════════════════
  // SUSPENSION & STEERING
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Suspension & Steering",
    name: "Toyota Hilux Front Shock Absorber (Pair)",
    sku: sku("SHOCK-HILUX-FRONT"), brand: "KYB", price: 14500, comparePrice: 18000, stock: 14,
    oem: ["48510-09540","48510-09541"], xref: ["551703","551703","GS 3000 6001"],
    fits: ["Toyota Hilux KUN25/26 2005-2015","Toyota Fortuner 2005-2012","Toyota 4Runner 2003-2009"],
    partType: "Shock Absorber",
  },
  {
    category: "Suspension & Steering",
    name: "Nissan X-Trail T31 Front Control Arm (Left)",
    sku: sku("CA-XTRAIL-T31-L"), brand: "Delphi", price: 8500, comparePrice: 11000, stock: 10,
    oem: ["54524-JG00A","54524-ET00A"], xref: ["TC2838","TC-2838"],
    fits: ["Nissan X-Trail T31 2007-2014","Nissan Qashqai J10 2007-2013"],
    partType: "Control Arm",
  },
  {
    category: "Suspension & Steering",
    name: "Toyota Corolla E120 Tie Rod End (Outer)",
    sku: sku("TRE-E120-OUT"), brand: "TRW", price: 2800, comparePrice: 3500, stock: 25,
    oem: ["45046-09320","45046-09321"], xref: ["JAR668","JTE309","ES3670"],
    fits: ["Toyota Corolla E120 2002-2007","Toyota Avensis 2003-2008","Toyota Wish 2003-2009"],
    partType: "Tie Rod End",
  },
  {
    category: "Suspension & Steering",
    name: "Land Rover Discovery 3/4 Air Suspension Compressor",
    sku: sku("AIRCOMP-DISCO3"), brand: "Wabco", price: 45000, comparePrice: 55000, stock: 4,
    oem: ["RQG500090","RQG500010"], xref: ["4154031020","415 403 102 0"],
    fits: ["Land Rover Discovery 3 2004-2009","Land Rover Discovery 4 2009-2016","Range Rover L322 2003-2012"],
    partType: "Air Suspension Compressor",
  },
  {
    category: "Suspension & Steering",
    name: "Toyota Land Cruiser 100 Steering Rack",
    sku: sku("RACK-LC100"), brand: "TRW", price: 38000, comparePrice: 48000, stock: 5,
    oem: ["44250-60110","44250-60111"], xref: ["JRP793","JRP-793"],
    fits: ["Toyota Land Cruiser 100 1998-2007","Lexus LX470 1998-2007"],
    partType: "Steering Rack",
  },
  {
    category: "Suspension & Steering",
    name: "Mitsubishi Pajero Front Wheel Hub & Bearing Assembly",
    sku: sku("HUB-PAJERO-FRONT"), brand: "SKF", price: 18500, comparePrice: 23000, stock: 8,
    oem: ["MB241565","MB241566"], xref: ["BA2B309713","VKHB2007"],
    fits: ["Mitsubishi Pajero V6/V7/V8 2000-2006","Mitsubishi Challenger 2000-2009"],
    partType: "Wheel Hub Assembly",
  },

  // ════════════════════════════════════════════════════════════════════════
  // ELECTRICAL & LIGHTING
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Electrical & Lighting",
    name: "Toyota 1KD Glow Plug Set (4pc)",
    sku: sku("GP-1KD-SET"), brand: "Denso", price: 8500, comparePrice: 10500, stock: 20,
    oem: ["19850-30020","19850-54022"], xref: ["DG-136","DG136","0100226234"],
    fits: ["Toyota Hilux 1KD 2003-2015","Toyota Land Cruiser Prado 1KD 2003-2009","Toyota Fortuner 1KD 2005-2012"],
    partType: "Glow Plugs",
  },
  {
    category: "Electrical & Lighting",
    name: "Toyota Corolla Alternator 100A",
    sku: sku("ALT-COROLLA"), brand: "Denso", price: 22000, comparePrice: 28000, stock: 8,
    oem: ["27060-22080","27060-22090"], xref: ["104210-5760","210-0487"],
    fits: ["Toyota Corolla E120 2002-2007 1.4/1.6","Toyota Avensis 2002-2008","Toyota Wish 2003-2009"],
    partType: "Alternator",
  },
  {
    category: "Electrical & Lighting",
    name: "Nissan Navara D40 Crankshaft Position Sensor",
    sku: sku("CPS-D40"), brand: "Intermotor", price: 3800, comparePrice: 4800, stock: 15,
    oem: ["23731-EC01C","23731-3S500"], xref: ["CSS1729","CSS-1729"],
    fits: ["Nissan Navara D40 2004-2010","Nissan Pathfinder R51 2005-2012","Nissan Frontier 2005-2010"],
    partType: "Crankshaft Sensor",
  },
  {
    category: "Electrical & Lighting",
    name: "Toyota Hilux LED Headlight H4 Pair",
    sku: sku("LED-H4-HILUX"), brand: "Osram", price: 18500, comparePrice: 24000, stock: 15,
    oem: [], xref: ["64196LED","H4LED"],
    fits: ["Toyota Hilux 2005-2015 (all models)","Universal H4 fitment"],
    partType: "Headlights",
  },
  {
    category: "Electrical & Lighting",
    name: "BMW E46 3 Series Ignition Coil",
    sku: sku("COIL-E46"), brand: "Delphi", price: 4200, comparePrice: 5200, stock: 20,
    oem: ["12131712219","12131748017"], xref: ["GN10458","UF303","245014"],
    fits: ["BMW 3 Series E46 1998-2005","BMW 5 Series E60 2003-2010","BMW X3 E83 2004-2010"],
    partType: "Ignition Coil",
  },
  {
    category: "Electrical & Lighting",
    name: "Mercedes W211 E-Class Mass Air Flow Sensor",
    sku: sku("MAF-W211"), brand: "Bosch", price: 18500, comparePrice: 24000, stock: 8,
    oem: ["A6460900048","A6461400060"], xref: ["0281002956","BM10182"],
    fits: ["Mercedes-Benz E-Class W211 CDI 2002-2009","Mercedes-Benz C-Class W203 CDI 2000-2007"],
    partType: "Mass Air Flow Sensor",
  },
  {
    category: "Electrical & Lighting",
    name: "Isuzu D-Max 4JJ1 Injector Set (4pc)",
    sku: sku("INJ-4JJ1-SET"), brand: "Denso", price: 185000, comparePrice: 220000, stock: 3,
    oem: ["8-98151340-4","8-98011604-5"], xref: ["093400-9560","294200-0650"],
    fits: ["Isuzu D-Max 3.0L 4JJ1 2007-2019","Isuzu MU-X 3.0L 2013-2019","Chevrolet Colorado 2012-2017"],
    partType: "Fuel Injectors",
  },

  // ════════════════════════════════════════════════════════════════════════
  // COOLING SYSTEM
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Cooling System",
    name: "Toyota 1KD Water Pump",
    sku: sku("WP-1KD"), brand: "Aisin", price: 8500, comparePrice: 10500, stock: 18,
    oem: ["16100-09560","16100-09561"], xref: ["WPT085","PW-098"],
    fits: ["Toyota Hilux 1KD 2003-2015","Toyota Fortuner 1KD 2005-2012","Toyota Prado 1KD 2003-2009"],
    partType: "Water Pump",
  },
  {
    category: "Cooling System",
    name: "Toyota Hilux Radiator (Aluminium Core)",
    sku: sku("RAD-HILUX"), brand: "Denso", price: 18500, comparePrice: 24000, stock: 8,
    oem: ["16400-0L170","16400-0L180"], xref: ["221-4500","8012597"],
    fits: ["Toyota Hilux KUN26 2005-2011","Toyota Fortuner 2005-2012"],
    partType: "Radiator",
  },
  {
    category: "Cooling System",
    name: "Subaru EJ20 Thermostat (88°C)",
    sku: sku("THERMO-EJ20"), brand: "Aisin", price: 2800, comparePrice: 3500, stock: 22,
    oem: ["21200AA042","21200AA043"], xref: ["87-1704","TH-54-88"],
    fits: ["Subaru Impreza 1993-2011","Subaru Forester 1997-2011","Subaru Legacy 1993-2009"],
    partType: "Thermostat",
  },
  {
    category: "Cooling System",
    name: "Nissan ZD30 Radiator Top Hose",
    sku: sku("HOSE-ZD30-TOP"), brand: "Dayco", price: 2200, comparePrice: 2800, stock: 30,
    oem: ["21501-VB000","21501-VB001"], xref: ["72199","E72199"],
    fits: ["Nissan Patrol GU ZD30 1997-2012"],
    partType: "Radiator Hose",
  },
  {
    category: "Cooling System",
    name: "Honda Civic D16 Radiator Fan Motor",
    sku: sku("FAN-D16"), brand: "Denso", price: 5800, comparePrice: 7200, stock: 12,
    oem: ["38616-P2J-003","38616-PLM-A01"], xref: ["213-3008","EM2260"],
    fits: ["Honda Civic 1996-2005","Honda Integra 1994-2001","Honda Stream 2001-2006"],
    partType: "Radiator Fan",
  },

  // ════════════════════════════════════════════════════════════════════════
  // BELTS & HOSES
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Belts & Hoses",
    name: "Toyota 1KD Timing Belt Kit",
    sku: sku("TB-1KD-KIT"), brand: "Gates", price: 18500, comparePrice: 23000, stock: 12,
    oem: ["13568-09010","13560-67010"], xref: ["TCK356","T248RB"],
    fits: ["Toyota Hilux 1KD 2003-2015","Toyota Prado 1KD 2003-2009"],
    partType: "Timing Belt Kit",
  },
  {
    category: "Belts & Hoses",
    name: "Toyota Corolla E120 Serpentine Belt",
    sku: sku("SB-COROLLA-E120"), brand: "Dayco", price: 1850, comparePrice: 2300, stock: 35,
    oem: ["90916-02641","99366-10000"], xref: ["5PK1810","6PK1765"],
    fits: ["Toyota Corolla E120 2001-2007","Toyota Yaris 2005-2010","Toyota Avensis 2002-2008"],
    partType: "Serpentine Belt",
  },
  {
    category: "Belts & Hoses",
    name: "Mitsubishi 4D56 Timing Belt (Full Kit)",
    sku: sku("TB-4D56-KIT"), brand: "Gates", price: 22000, comparePrice: 28000, stock: 10,
    oem: ["MD187524","MD172638"], xref: ["TCK335","TCK-335"],
    fits: ["Mitsubishi L200 4D56 1996-2007","Mitsubishi Pajero 4D56 1986-2006","Mitsubishi Delica 4D56 1994-2007"],
    partType: "Timing Belt Kit",
  },
  {
    category: "Belts & Hoses",
    name: "Land Rover Discovery 3 Intercooler Hose Set",
    sku: sku("IC-HOSE-DISCO3"), brand: "Britpart", price: 8500, comparePrice: 11000, stock: 6,
    oem: ["LR009578","LR009579"], xref: ["DA7399","PCH-D3"],
    fits: ["Land Rover Discovery 3 2004-2009 TDV6","Land Rover Range Rover Sport 2005-2009 TDV6"],
    partType: "Intercooler Hose",
  },

  // ════════════════════════════════════════════════════════════════════════
  // TRANSMISSION
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Transmission",
    name: "Toyota Hilux Gearbox Output Shaft Seal",
    sku: sku("SEAL-HILUX-GB-OUT"), brand: "OEM", price: 450, comparePrice: 600, stock: 50,
    oem: ["90311-38068","90311-38012"], xref: ["National 6723","DS38","OS38068"],
    fits: ["Toyota Hilux 2005-2018","Toyota Prado 2003-2009","Toyota 4Runner 1996-2009"],
    partType: "Gearbox Seal",
  },
  {
    category: "Transmission",
    name: "Nissan Navara D40 Automatic Transmission Filter Kit",
    sku: sku("ATF-D40-KIT"), brand: "Transtar", price: 4800, comparePrice: 6000, stock: 12,
    oem: ["31726-90X04","31728-1XF00"], xref: ["22-007","T25011"],
    fits: ["Nissan Navara D40 AT 2004-2010","Nissan Pathfinder R51 AT 2005-2012"],
    partType: "ATF Filter Kit",
  },
  {
    category: "Transmission",
    name: "Toyota Land Cruiser 100 Transfer Case Output Seal",
    sku: sku("SEAL-LC100-TCASE"), brand: "Toyota OEM", price: 1800, comparePrice: 2200, stock: 20,
    oem: ["90311-54013","90311-54012"], xref: ["WN71540138","S54013"],
    fits: ["Toyota Land Cruiser 100 1998-2007","Lexus LX470 1998-2007","Toyota Land Cruiser 200 2007-2021"],
    partType: "Transfer Case Seal",
  },

  // ════════════════════════════════════════════════════════════════════════
  // EXHAUST SYSTEM
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Exhaust System",
    name: "Toyota Hilux 3.0L Diesel Catalytic Converter",
    sku: sku("CAT-HILUX-3L"), brand: "Eastern", price: 32000, comparePrice: 42000, stock: 5,
    oem: ["17150-30100","17150-30101"], xref: ["809018","CCC52540S"],
    fits: ["Toyota Hilux 1KD-FTV 2005-2015"],
    partType: "Catalytic Converter",
  },
  {
    category: "Exhaust System",
    name: "Toyota Prado EGR Valve",
    sku: sku("EGR-PRADO-1KD"), brand: "Denso", price: 28000, comparePrice: 36000, stock: 6,
    oem: ["25620-30020","25620-30021"], xref: ["EGR33057","73008011"],
    fits: ["Toyota Prado 150 2009-2018 1GD/2GD","Toyota Hilux 2016-2021"],
    partType: "EGR Valve",
  },
  {
    category: "Exhaust System",
    name: "Isuzu D-Max 3.0 DPF (Diesel Particulate Filter)",
    sku: sku("DPF-DMAX3L"), brand: "Klarius", price: 85000, comparePrice: 110000, stock: 3,
    oem: ["8-98069-984-0","8-98069-984-1"], xref: ["KLIDPF001"],
    fits: ["Isuzu D-Max 3.0L 2012-2019 (Euro 5/6 markets)"],
    partType: "DPF Filter",
  },
  {
    category: "Exhaust System",
    name: "Mitsubishi 4D56 Turbocharger",
    sku: sku("TURBO-4D56"), brand: "TD04L", price: 65000, comparePrice: 82000, stock: 4,
    oem: ["49177-01510","49177-01512"], xref: ["TD04L-10T","VAF1"],
    fits: ["Mitsubishi L200 1986-2006","Mitsubishi Pajero 1990-2006","Mitsubishi Delica 1994-2007"],
    partType: "Turbocharger",
  },

  // ════════════════════════════════════════════════════════════════════════
  // FUEL SYSTEM
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Fuel System",
    name: "Toyota 2KD-FTV High Pressure Fuel Pump",
    sku: sku("HPFP-2KD"), brand: "Denso", price: 72000, comparePrice: 90000, stock: 5,
    oem: ["22100-30030","22100-30031"], xref: ["294000-1480","HP1481"],
    fits: ["Toyota Hilux 2KD 2005-2015","Toyota Prado 2KD 2003-2009","Toyota Hiace 2KD 2005-2015"],
    partType: "High Pressure Fuel Pump",
  },
  {
    category: "Fuel System",
    name: "Nissan ZD30 Common Rail Fuel Pump",
    sku: sku("CRFP-ZD30"), brand: "Bosch", price: 68000, comparePrice: 85000, stock: 4,
    oem: ["16700-VK503","16700-VK504"], xref: ["0445010075","294000-0305"],
    fits: ["Nissan Patrol GU ZD30DDTi 2000-2012","Nissan Navara D22 ZD30 2001-2008"],
    partType: "High Pressure Fuel Pump",
  },
  {
    category: "Fuel System",
    name: "Toyota Hilux Fuel Pump Module (In-Tank)",
    sku: sku("FPM-HILUX"), brand: "Denso", price: 18500, comparePrice: 23000, stock: 8,
    oem: ["77020-71030","77020-71031"], xref: ["E8806M","DP500500-0039"],
    fits: ["Toyota Hilux 2005-2018","Toyota Fortuner 2005-2018"],
    partType: "Fuel Pump Module",
  },

  // ════════════════════════════════════════════════════════════════════════
  // AIR INTAKE
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Air Intake",
    name: "Isuzu 4JJ1 Intercooler",
    sku: sku("IC-4JJ1"), brand: "Mishimoto", price: 32000, comparePrice: 42000, stock: 5,
    oem: ["8-97303-900-0","8-97303-900-1"], xref: ["MMINT-DMAX07","MMICP401"],
    fits: ["Isuzu D-Max 3.0L 4JJ1 2007-2019","Isuzu MU-X 3.0L 2013-2019"],
    partType: "Intercooler",
  },
  {
    category: "Air Intake",
    name: "Toyota 1KD Turbo Inlet Hose",
    sku: sku("TIH-1KD"), brand: "Dayco", price: 3200, comparePrice: 4000, stock: 18,
    oem: ["17880-30100","17880-30101"], xref: ["EP350","DAH35001"],
    fits: ["Toyota Hilux 1KD 2005-2015","Toyota Prado 1KD 2003-2009","Toyota Fortuner 2005-2012"],
    partType: "Turbo Hose",
  },

  // ════════════════════════════════════════════════════════════════════════
  // GLASS & MIRRORS
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Glass & Mirrors",
    name: "Toyota Hilux N70 Windscreen",
    sku: sku("WS-HILUX-N70"), brand: "Pilkington", price: 22000, comparePrice: 28000, stock: 5,
    oem: ["56101-0K020"], xref: ["T3038BGN","T3038"],
    fits: ["Toyota Hilux N70 2005-2015","Toyota Fortuner 2005-2015"],
    partType: "Windscreen",
  },
  {
    category: "Glass & Mirrors",
    name: "Toyota Land Cruiser 200 Door Mirror (Electric, Right)",
    sku: sku("MIRROR-LC200-R"), brand: "Toyota OEM", price: 18500, comparePrice: 24000, stock: 4,
    oem: ["87910-60590","87910-60591"], xref: ["MR-TLC200R"],
    fits: ["Toyota Land Cruiser 200 2007-2021"],
    partType: "Door Mirror",
  },

  // ════════════════════════════════════════════════════════════════════════
  // INTERIOR PARTS
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Interior Parts",
    name: "Toyota Hilux Dashboard Panel (Centre Console)",
    sku: sku("DASH-HILUX-CC"), brand: "Toyota OEM", price: 8500, comparePrice: 11000, stock: 5,
    oem: ["55406-0K030","55406-0K031"], xref: [],
    fits: ["Toyota Hilux 2005-2011"],
    partType: "Dashboard Panel",
  },
  {
    category: "Interior Parts",
    name: "Nissan X-Trail T31 Seat Belt (Front Left)",
    sku: sku("SB-XTRAIL-T31-FL"), brand: "TRW", price: 12500, comparePrice: 16000, stock: 6,
    oem: ["86884-JG004","86884-JG003"], xref: [],
    fits: ["Nissan X-Trail T31 2007-2014"],
    partType: "Seat Belt",
  },

  // ════════════════════════════════════════════════════════════════════════
  // TYRES & WHEELS (sample)
  // ════════════════════════════════════════════════════════════════════════
  {
    category: "Tyres & Wheels",
    name: "265/65R17 All-Terrain Tyre",
    sku: sku("TYRE-265-65R17-AT"), brand: "BF Goodrich", price: 24500, comparePrice: 28000, stock: 15,
    oem: [], xref: ["KO2-265/65R17","LT265/65R17"],
    fits: ["Toyota Land Cruiser","Toyota Prado","Mitsubishi Pajero","Nissan Patrol","Ford Ranger"],
    partType: "Tyre",
  },
  {
    category: "Tyres & Wheels",
    name: "225/75R16 Highway Terrain Tyre",
    sku: sku("TYRE-225-75R16-HT"), brand: "Bridgestone", price: 18500, comparePrice: 22000, stock: 20,
    oem: [], xref: ["D684-225/75R16","L317-HT"],
    fits: ["Toyota Hilux","Isuzu D-Max","Mitsubishi L200","Ford Ranger","Mazda BT-50"],
    partType: "Tyre",
  },
  {
    category: "Tyres & Wheels",
    name: "16\" Steel Wheel Rim (6-Stud, 139.7 PCD)",
    sku: sku("RIM-16-6LUG"), brand: "Generic", price: 6500, comparePrice: 8500, stock: 10,
    oem: [], xref: [],
    fits: ["Toyota Hilux","Isuzu D-Max","Mitsubishi L200","Nissan Navara"],
    partType: "Steel Rim",
  },
]

// ── Run ───────────────────────────────────────────────────────────────────────
let inserted = 0, skipped = 0

const txn = db.transaction(() => {
  for (const part of PARTS) {
    const catId = getCategoryId(companyId, part.category)
    if (!catId) {
      console.warn(`  [WARN] category not found: ${part.category}`)
      continue
    }
    const result = upsertProduct(companyId, catId, part)
    if (result === "insert") { inserted++; console.log(`  [+] ${part.name}`) }
    else                     { skipped++;  console.log(`  [-] SKIP  ${part.sku}`) }
  }
})

txn()
console.log(`\nDone. Inserted: ${inserted}  Skipped: ${skipped}`)
db.close()
