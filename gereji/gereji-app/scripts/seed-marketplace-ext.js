/**
 * Gereji Marketplace Seed — Extended Catalog
 * --------------------------------------------
 * Adds 80+ more products: Isuzu, Mitsubishi, Nissan, Honda, Subaru,
 * lubricants/chemicals, belts, bearings and accessories.
 *
 * Run: node scripts/seed-marketplace-ext.js
 */

const Database = require("better-sqlite3")
const { randomUUID } = require("crypto")
const path = require("path")

const DB_PATH = path.join(__dirname, "..", "gereji.db")
const db = new Database(DB_PATH)

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

const now = Math.floor(Date.now() / 1000)
const companies = db.prepare("SELECT id, name FROM company").all()

// ── Category image per key ─────────────────────────────────────────────────

const CAT_IMAGES = {
  engine:       "https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=400&h=300&fit=crop&q=80",
  brakes:       "https://images.unsplash.com/photo-1620830440348-ce6ebb84d8dd?w=400&h=300&fit=crop&q=80",
  suspension:   "https://images.unsplash.com/photo-1609152168175-4e394a53a46b?w=400&h=300&fit=crop&q=80",
  filters:      "https://images.unsplash.com/photo-1578911373434-0cb395d2cbfb?w=400&h=300&fit=crop&q=80",
  electrical:   "https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400&h=300&fit=crop&q=80",
  cooling:      "https://images.unsplash.com/photo-1551829183-81571d82f1b8?w=400&h=300&fit=crop&q=80",
  transmission: "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=400&h=300&fit=crop&q=80",
  exhaust:      "https://images.unsplash.com/photo-1519642918688-7e43b19245d8?w=400&h=300&fit=crop&q=80",
  body:         "https://images.unsplash.com/photo-1502661503460-0c32d9d1d5e2?w=400&h=300&fit=crop&q=80",
  tyres:        "https://images.unsplash.com/photo-1570288685369-f08f7bf3a39d?w=400&h=300&fit=crop&q=80",
  lubricants:   "https://images.unsplash.com/photo-1635865165118-917ed9e20936?w=400&h=300&fit=crop&q=80",
  belts:        "https://images.unsplash.com/photo-1565043589221-1a6fd9ae45c7?w=400&h=300&fit=crop&q=80",
  bearings:     "https://images.unsplash.com/photo-1617791160536-598cf32026fb?w=400&h=300&fit=crop&q=80",
  accessories:  "https://images.unsplash.com/photo-1550355291-bbee04a92027?w=400&h=300&fit=crop&q=80",
}

// ── Get existing category IDs ──────────────────────────────────────────────

function getCatId(companyId, name) {
  const r = db.prepare("SELECT id FROM ec_category WHERE companyId = ? AND name = ? LIMIT 1").get(companyId, name)
  return r ? r.id : null
}

function ensureCat(companyId, name, icon, color, desc, imgKey) {
  let id = getCatId(companyId, name)
  if (!id) {
    id = randomUUID()
    db.prepare(`INSERT INTO ec_category (id, companyId, name, slug, description, icon, color, sortOrder, isActive, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, 99, 1, ?)`).run(id, companyId, name, slug(name) + "-" + Date.now().toString(36), desc, icon, color, now)
    console.log(`   📁 Category: ${name}`)
  }
  return id
}

const checkProd = db.prepare("SELECT id FROM ec_product WHERE companyId = ? AND sku = ? LIMIT 1")
const insertProd = db.prepare(`
  INSERT INTO ec_product
    (id, companyId, categoryId, type, productType, name, slug, description, sku, brand,
     price, cost, stock, minStock, unit, images, thumbnail, status, isFeatured, tags, meta,
     totalSold, totalRevenue, createdAt, updatedAt)
  VALUES
    (?, ?, ?, 'product', 'spare_part', ?, ?, ?, ?, ?,
     ?, ?, ?, 3, ?, ?, ?, 'active', 0, ?, '{}',
     0, 0, ?, ?)
`)

function addProduct(companyId, catId, p) {
  if (checkProd.get(companyId, p.sku)) return 0
  const img = CAT_IMAGES[p.imgKey] ?? CAT_IMAGES.engine
  insertProd.run(
    randomUUID(), companyId, catId,
    p.name, slug(p.name) + "-" + Date.now().toString(36).slice(-5),
    p.desc, p.sku, p.brand,
    p.price, p.cost ?? null, p.stock, p.unit,
    JSON.stringify([img]), img, JSON.stringify(p.tags ?? []),
    now, now,
  )
  return 1
}

// ── Extended product catalog ───────────────────────────────────────────────

const EXTENDED = [
  // ── LUBRICANTS & CHEMICALS ───────────────────────────────────────────────
  { catName: "Lubricants & Chemicals", catIcon: "Droplets", catColor: "#f59e0b",
    catDesc: "Engine oils, gear oils, greases, coolants and chemical treatments", imgKey: "lubricants",
    products: [
      { sku: "MOB-0W20-1L",  brand: "Mobil 1", name: "Mobil 1 Full Synthetic 0W-20 Engine Oil 1L",  price: 1800, cost: 1200, stock: 80,  unit: "litre",  tags: ["engine oil", "0W-20", "mobil 1", "full synthetic", "hybrid"], desc: "Mobil 1 0W-20 full synthetic engine oil for modern petrol engines including Toyota hybrids (Prius, Aqua, C-HR), Honda Vezel and Mazda Skyactiv. 1 litre." },
      { sku: "MOB-5W30-1L",  brand: "Mobil 1", name: "Mobil 1 Extended Life 5W-30 Engine Oil 1L",  price: 1650, cost: 1100, stock: 100, unit: "litre",  tags: ["engine oil", "5W-30", "mobil 1", "full synthetic"], desc: "Mobil 1 ESP Formula 5W-30 full synthetic for diesel and petrol engines. Fits BMW, Mercedes, Volkswagen, Toyota and Nissan diesel. 1 litre." },
      { sku: "CAST-5W40-1L", brand: "Castrol", name: "Castrol EDGE 5W-40 Full Synthetic 1L",       price: 1500, cost: 1000, stock: 90,  unit: "litre",  tags: ["engine oil", "5W-40", "castrol", "full synthetic"], desc: "Castrol EDGE 5W-40 full synthetic engine oil. Suitable for turbo diesel and petrol engines. BMW, MB, VW, Toyota, Nissan. 1 litre." },
      { sku: "SHEL-5W30-4L", brand: "Shell",   name: "Shell Helix Ultra 5W-30 Engine Oil 4L",      price: 5800, cost: 4000, stock: 35,  unit: "4L",     tags: ["engine oil", "5W-30", "shell", "4 litre"], desc: "Shell Helix Ultra 5W-30 full synthetic 4-litre pack. For petrol and diesel passenger cars requiring 5W-30 specification oil. Excellent cold-start protection." },
      { sku: "CAST-5W30-4L", brand: "Castrol", name: "Castrol GTX 5W-30 Semi-Synthetic 4L",        price: 4800, cost: 3200, stock: 50,  unit: "4L",     tags: ["engine oil", "5W-30", "castrol", "semi-synthetic", "4 litre"], desc: "Castrol GTX 5W-30 4 litre semi-synthetic for high-mileage engines. Protects against sludge and wear." },
      { sku: "LUK-MGREASE-1", brand: "LuK",   name: "Lithium Multipurpose Grease 500g",            price: 980, cost: 650,   stock: 60,  unit: "tin",    tags: ["grease", "lithium", "wheel bearings", "chassis"], desc: "Lithium-based multipurpose grease 500g for wheel bearings, chassis lubrication, ball joints and CV joints. High-temperature resistant." },
      { sku: "PRST-COOLANT-1L", brand: "Prestone", name: "Prestone Coolant/Antifreeze Concentrate 1L", price: 1400, cost: 950, stock: 45, unit: "litre", tags: ["coolant", "antifreeze", "prestone"], desc: "Prestone 50/50 premixed coolant/antifreeze. Compatible with all metals. Protects to -34°C. For all Toyota, Nissan, Isuzu and diesel engines." },
      { sku: "WD40-SPRAY-400", brand: "WD-40", name: "WD-40 Multi-Use Product Spray 400ml",        price: 1100, cost: 720,  stock: 80,  unit: "can",    tags: ["WD-40", "lubricant", "rust remover", "spray"], desc: "WD-40 400ml spray can. Loosens rusted nuts, displaces moisture, protects metal from rust. Workshop essential." },
      { sku: "TOTAL-EP80W90-1L", brand: "Total", name: "Total Transmission EP 80W-90 GL-5 1L",     price: 900, cost: 600,   stock: 70,  unit: "litre",  tags: ["gear oil", "80W-90", "total", "differential"], desc: "Total EP 80W-90 GL-5 gear oil for manual gearboxes, rear differentials and transfer cases. 1 litre." },
      { sku: "COMMA-ATF-D3-1L", brand: "Comma", name: "Comma ATF Dexron III Automatic Trans Oil 1L", price: 950, cost: 630, stock: 55, unit: "litre",  tags: ["ATF", "Dexron III", "automatic", "gearbox oil"], desc: "Comma Dexron III automatic transmission fluid. For older automatic gearboxes requiring D-II or D-III specification." },
      { sku: "BRAK-FLUID-DOT4", brand: "ATE",  name: "ATE DOT 4 Brake Fluid 500ml",               price: 1200, cost: 800,  stock: 65,  unit: "500ml",  tags: ["brake fluid", "DOT 4", "ATE"], desc: "ATE Typ 200 DOT 4 brake fluid 500ml. High boiling point, suitable for ABS and ESP braking systems." },
      { sku: "PSLF-FLUID-1L", brand: "Pentosin", name: "Pentosin CHF 11S Power Steering Fluid 1L", price: 2200, cost: 1500, stock: 30, unit: "litre",  tags: ["power steering fluid", "CHF 11S", "pentosin"], desc: "Pentosin CHF 11S power steering fluid 1 litre. OEM fluid for Toyota, BMW, Mercedes, Audi and VW power steering systems." },
    ]
  },

  // ── BELTS & HOSES ────────────────────────────────────────────────────────
  { catName: "Belts & Hoses", catIcon: "Settings", catColor: "#7c3aed",
    catDesc: "Serpentine belts, V-belts, radiator hoses and turbo hoses", imgKey: "belts",
    products: [
      { sku: "GATES-SB-1KD",   brand: "Gates",  name: "Gates Serpentine Belt — Toyota 1KD/2KD Diesel", price: 2800, cost: 1900, stock: 30, unit: "each", tags: ["serpentine belt", "accessory belt", "gates", "1KD", "hilux"], desc: "Gates serpentine/drive belt for Toyota 1KD-FTV 3.0D and 2KD-FTV 2.5D alternator, power steering and A/C drive. Hilux, Fortuner, Prado. Replaces OEM 90916-02530." },
      { sku: "GATES-SB-2AZ",   brand: "Gates",  name: "Gates Serpentine Belt — Toyota 2AZ-FE 2.4", price: 2200, cost: 1500, stock: 25, unit: "each", tags: ["serpentine belt", "2AZ", "camry", "rav4", "gates"], desc: "Gates drive belt for Toyota 2AZ-FE 2.4L petrol (Camry, RAV4, Wish, Alphard, Hilux Surf). OE dimensions." },
      { sku: "CONTI-SB-4JJ1",  brand: "Continental", name: "Continental V-Ribbed Belt — Isuzu 4JJ1 3.0D", price: 3200, cost: 2200, stock: 20, unit: "each", tags: ["belt", "serpentine belt", "isuzu", "4JJ1", "D-MAX"], desc: "Continental drive belt for Isuzu 4JJ1-TCX 3.0D engine. Fits: D-Max (2012+), MU-X, Trooper/Bighorn. OE spec." },
      { sku: "GATES-TB-4D56",  brand: "Gates",  name: "Gates Timing Belt — Mitsubishi 4D56 2.5D", price: 5500, cost: 3800, stock: 18, unit: "each", tags: ["timing belt", "4D56", "mitsubishi", "pajero", "L200"], desc: "Gates timing belt for Mitsubishi 4D56 2.5L turbodiesel engine. Fits: Pajero, L200/Triton, Delica, Shogun." },
      { sku: "GATES-TBK-4D56", brand: "Gates",  name: "Gates Timing Belt Kit — Mitsubishi 4D56",  price: 12500, cost: 8800, stock: 10, unit: "kit",  tags: ["timing belt kit", "4D56", "mitsubishi", "pajero", "gates"], desc: "Gates complete timing belt kit for Mitsubishi 4D56U/T 2.5D. Includes timing belt, tensioner, idler pulley. Pajero, L200 Triton (2006-2019)." },
      { sku: "GATES-TB-ZD30",  brand: "Gates",  name: "Gates Timing Belt Kit — Nissan ZD30 3.0D",  price: 9800, cost: 6800, stock: 12, unit: "kit",  tags: ["timing belt", "ZD30", "nissan", "navara", "patrol"], desc: "Gates timing belt kit for Nissan ZD30DDTi 3.0L diesel engine. Includes belt, hydraulic tensioner, idler. Fits Navara D22, Patrol Y60/Y61, Pathfinder." },
      { sku: "TURB-HOSE-1KD",  brand: "Silicon Hoses", name: "Silicone Turbo Inlet Hose — Toyota 1KD-FTV", price: 4500, cost: 3000, stock: 14, unit: "each", tags: ["turbo hose", "intercooler hose", "silicone", "1KD", "hilux"], desc: "Black silicone turbo inlet/intercooler hose for Toyota 1KD-FTV 3.0D. Replaces cracked factory rubber hose. High-temp silicone." },
      { sku: "RADS-HOSE-KIT",  brand: "Toyota OEM", name: "Radiator Hose Kit (Upper + Lower) — Corolla NZE", price: 3200, cost: 2100, stock: 18, unit: "set", tags: ["radiator hose", "corolla", "fielder", "cooling"], desc: "Toyota OEM upper and lower radiator hose set for Corolla NZE120/121, Fielder and Allex 1.5L/1.8L." },
    ]
  },

  // ── BEARINGS & SEALS ─────────────────────────────────────────────────────
  { catName: "Bearings & Seals", catIcon: "Star", catColor: "#0891b2",
    catDesc: "Wheel bearings, hub bearings, oil seals and gasket sets", imgKey: "bearings",
    products: [
      { sku: "NSK-WB-HILUX-FR", brand: "NSK",     name: "NSK Wheel Bearing Front — Toyota Hilux KUN26",    price: 4800, cost: 3200, stock: 24, unit: "each", tags: ["wheel bearing", "front", "hilux", "NSK"], desc: "NSK front wheel bearing for Toyota Hilux KUN26 4WD (non-ABS). Hub bearing unit. Each side. Eliminates wheel rumbling noise." },
      { sku: "NSK-WB-HILUX-RR", brand: "NSK",     name: "NSK Wheel Bearing Rear — Toyota Hilux KUN26",     price: 3800, cost: 2500, stock: 24, unit: "each", tags: ["wheel bearing", "rear", "hilux", "NSK"], desc: "NSK rear wheel bearing for Toyota Hilux KUN26. Sealed type. Each side." },
      { sku: "SKF-WB-COROLLA",  brand: "SKF",     name: "SKF Wheel Bearing Hub Unit — Corolla/Fielder",     price: 6500, cost: 4500, stock: 16, unit: "each", tags: ["wheel bearing", "hub unit", "corolla", "fielder", "SKF"], desc: "SKF wheel hub bearing unit (with ABS reluctor ring) for Toyota Corolla ZZE/NZE, Fielder, Vios. Front. Plug-and-play." },
      { sku: "SKF-WB-NAVARA",   brand: "SKF",     name: "SKF Wheel Bearing Front — Nissan Navara D40",      price: 7200, cost: 5000, stock: 12, unit: "each", tags: ["wheel bearing", "nissan navara", "D40", "SKF"], desc: "SKF sealed front wheel bearing hub unit for Nissan Navara D40 4WD (2005-2015). Includes ABS ring." },
      { sku: "TIMK-CR-DIFF",    brand: "Timken",  name: "Timken Diff Pinion Bearing Kit — Toyota Hilux",    price: 8500, cost: 5800, stock: 8,  unit: "kit",  tags: ["differential bearing", "timken", "hilux", "diff rebuild"], desc: "Timken front/rear differential pinion bearing and seal kit for Toyota Hilux KUN26. Includes inner and outer pinion bearings." },
      { sku: "OILSEAL-1KD-KIT", brand: "Toyota OEM", name: "Engine Oil Seal Kit — Toyota 1KD Front & Rear", price: 4200, cost: 2800, stock: 20, unit: "kit",  tags: ["oil seal", "1KD", "crankshaft seal", "rebuild"], desc: "Toyota OEM front and rear crankshaft oil seal + cam seals for 1KD-FTV. For major services and engine rebuilds." },
      { sku: "OILSEAL-4D56-KIT",brand: "Mitsubishi OEM", name: "Engine Oil Seal Kit — Mitsubishi 4D56",    price: 3800, cost: 2500, stock: 12, unit: "kit",  tags: ["oil seal", "4D56", "mitsubishi", "rebuild", "engine seals"], desc: "Mitsubishi OEM engine oil seal kit for 4D56 2.5D. Includes front/rear crankshaft, cam and auxiliary seals. Pajero, L200." },
      { sku: "GSKT-1KD-FULL",   brand: "Payen",   name: "Full Engine Gasket Set — Toyota 1KD-FTV 3.0D",    price: 28000, cost: 19500, stock: 5, unit: "set",  tags: ["engine gasket", "full gasket set", "1KD", "engine rebuild"], desc: "Payen full engine gasket set for Toyota 1KD-FTV 3.0L diesel. Complete engine rebuild set including head gasket, manifold gaskets, oil seals and all gaskets." },
      { sku: "GSKT-4D56-FULL",  brand: "Payen",   name: "Full Engine Gasket Set — Mitsubishi 4D56",        price: 24000, cost: 16500, stock: 5, unit: "set",  tags: ["gasket set", "4D56", "mitsubishi", "rebuild"], desc: "Payen full engine gasket set for Mitsubishi 4D56 2.5D. Complete rebuild set for Pajero, L200, Delica." },
    ]
  },

  // ── ADDITIONAL ENGINE PARTS (Isuzu/Mitsubishi/Nissan specific) ────────────
  { catName: "Engine Parts", catIcon: "Wrench", catColor: "#0971FE", imgKey: "engine",
    catDesc: "Engine components, gaskets, mounts, pistons and timing kits",
    products: [
      { sku: "AISIN-WP-4JB1",  brand: "Aisin",   name: "Aisin Water Pump — Isuzu 4JB1 2.8D",             price: 7500, cost: 5200, stock: 14, unit: "each", tags: ["water pump", "aisin", "isuzu", "4JB1", "D-Max"], desc: "Aisin water pump for Isuzu 4JB1T 2.8L turbo diesel. Fits: D-Max (2003-2012), Trooper, TF series. Includes gasket." },
      { sku: "GATES-TB-4JB1",  brand: "Gates",   name: "Gates Timing Belt Kit — Isuzu 4JB1 2.8D",         price: 10500, cost: 7200, stock: 10, unit: "kit",  tags: ["timing belt", "isuzu", "4JB1", "D-Max", "gates"], desc: "Gates timing belt kit for Isuzu 4JB1T 2.8D engine. Complete with tensioner and idler. Fits D-Max, Rodeo, TF, Trooper." },
      { sku: "DENSO-WP-ZD30",  brand: "Denso",   name: "Denso Water Pump — Nissan ZD30 3.0D",             price: 8500, cost: 5800, stock: 10, unit: "each", tags: ["water pump", "ZD30", "nissan", "navara", "patrol", "denso"], desc: "Denso water pump for Nissan ZD30DDTi 3.0L diesel. Fits Navara D22, Patrol Y61, Frontier. Includes gasket/O-ring." },
      { sku: "HG-4D56-OEM",    brand: "Mitsubishi OEM", name: "Head Gasket — Mitsubishi 4D56 2.5D",       price: 8500, cost: 5800, stock: 12, unit: "each", tags: ["head gasket", "4D56", "mitsubishi", "pajero", "L200"], desc: "Mitsubishi OEM cylinder head gasket for 4D56 2.5L turbodiesel. MLS (multi-layer steel) construction. Pajero, L200 Triton, Delica." },
      { sku: "HG-ZD30-OEM",    brand: "Nissan OEM", name: "Head Gasket — Nissan ZD30DDTi 3.0D",          price: 10500, cost: 7200, stock: 8, unit: "each",  tags: ["head gasket", "ZD30", "nissan", "navara", "patrol"], desc: "Nissan OEM head gasket for ZD30DDTi 3.0L common rail diesel. Navara D22, Patrol Y60/Y61." },
      { sku: "EM-4D56-LH",     brand: "Mitsubishi OEM", name: "Engine Mount LH — Mitsubishi 4D56/4M41",  price: 5200, cost: 3500, stock: 16, unit: "each", tags: ["engine mount", "mitsubishi", "4D56", "pajero", "L200"], desc: "Mitsubishi OEM left engine mount for 4D56 and 4M41 3.2D engines. Pajero, L200/Triton, Shogun." },
      { sku: "TURBO-1KD-REMAN",brand: "Turbocharger.co", name: "Reman Turbocharger — Toyota 1KD-FTV 3.0D", price: 58000, cost: 40000, stock: 4, unit: "each", tags: ["turbocharger", "turbo", "1KD", "hilux", "fortuner", "prado"], desc: "Remanufactured/rebuilt turbocharger for Toyota 1KD-FTV 3.0L diesel (CT16V Variable Nozzle type). Fitted with new cartridge CHRA. Hilux Revo, Fortuner, Prado 150." },
      { sku: "TURBO-4D56-REMAN",brand: "Turbocharger.co", name: "Reman Turbocharger — Mitsubishi 4D56 2.5D", price: 48000, cost: 33000, stock: 4, unit: "each", tags: ["turbocharger", "turbo", "4D56", "mitsubishi", "pajero", "L200"], desc: "Remanufactured TD04 turbocharger for Mitsubishi 4D56 2.5D turbo. Pajero 2.5D, L200/Triton 2.5D, Delica." },
    ]
  },

  // ── ADDITIONAL SUSPENSION (Isuzu, Mitsubishi, Nissan) ────────────────────
  { catName: "Suspension & Steering", catIcon: "Settings", catColor: "#8b5cf6", imgKey: "suspension",
    catDesc: "Shock absorbers, ball joints, tie rods, coil springs and racks",
    products: [
      { sku: "KYB-DMAX-FRT",   brand: "KYB",     name: "KYB Excel-G Shock Front — Isuzu D-Max/MU-X",    price: 10500, cost: 7200, stock: 16, unit: "each", tags: ["shock absorber", "KYB", "isuzu", "D-Max", "MU-X", "front"], desc: "KYB Excel-G front shock absorber for Isuzu D-Max and MU-X (2012-2020). Gas charged. Each — order 2 for pair." },
      { sku: "KYB-DMAX-RR",    brand: "KYB",     name: "KYB Excel-G Shock Rear — Isuzu D-Max/MU-X",     price: 8800, cost: 6000, stock: 16, unit: "each", tags: ["shock absorber", "KYB", "isuzu", "D-Max", "rear"], desc: "KYB Excel-G rear shock absorber for Isuzu D-Max (2012-2020). Restores load control and road stability. Each." },
      { sku: "KYB-PAJERO-FRT", brand: "KYB",     name: "KYB Excel-G Shock Front — Mitsubishi Pajero V6/V8", price: 11500, cost: 8000, stock: 10, unit: "each", tags: ["shock absorber", "KYB", "mitsubishi", "pajero", "front"], desc: "KYB Excel-G front shock absorber for Mitsubishi Pajero V6/V8 (2000-2018). Gas charged. Restores factory ride height." },
      { sku: "MONR-NAVARA-FRT",brand: "Monroe",   name: "Monroe OESpectrum Shock Front — Nissan Navara D22", price: 9200, cost: 6400, stock: 12, unit: "each", tags: ["shock absorber", "monroe", "nissan navara", "D22"], desc: "Monroe OE Spectrum front shock absorber for Nissan Navara D22 Pickup (1998-2005). OE calibrated. Each." },
      { sku: "BJ-DMAX-LOWER",  brand: "Isuzu OEM", name: "Ball Joint Lower — Isuzu D-Max/MU-X (2012+)",  price: 5800, cost: 4000, stock: 14, unit: "each", tags: ["ball joint", "lower", "isuzu", "D-Max", "MU-X"], desc: "Isuzu OEM lower ball joint for D-Max and MU-X (2012+). Restores front-end geometry. Each." },
      { sku: "TRE-NAVARA-D40", brand: "Nissan OEM", name: "Tie Rod End Outer — Nissan Navara D40",       price: 4200, cost: 2800, stock: 18, unit: "each", tags: ["tie rod end", "nissan", "navara D40", "outer"], desc: "Nissan OEM outer tie rod end for Navara D40 (2005-2015). Direct replacement. Each." },
      { sku: "CS-PAJERO-FRT",  brand: "Suplex",  name: "Coil Spring Front — Mitsubishi Pajero 3.2D/3.5V6", price: 11500, cost: 8000, stock: 8, unit: "each", tags: ["coil spring", "mitsubishi", "pajero", "front suspension"], desc: "Suplex front coil spring for Mitsubishi Pajero V6/V8 series (2000-2018). OE specification. Each." },
    ]
  },

  // ── BRAKES (Isuzu, Mitsubishi, Nissan, Honda) ─────────────────────────────
  { catName: "Brakes & Clutch", catIcon: "Shield", catColor: "#ef4444", imgKey: "brakes",
    products: [
      { sku: "BP-DMAX-FRT-EBC", brand: "EBC",     name: "EBC Greenstuff Brake Pads Front — Isuzu D-Max", price: 6800, cost: 4600, stock: 16, unit: "set", tags: ["brake pads", "EBC", "isuzu", "D-Max", "front"], desc: "EBC Greenstuff upgrade front brake pads for Isuzu D-Max and MU-X 4x4 (2012+). Excellent bite, low dust. Set of 4." },
      { sku: "CK-DMAX-2012",    brand: "Aisin",   name: "Aisin Clutch Kit 3pc — Isuzu D-Max 3.0D (2012+)", price: 36000, cost: 25000, stock: 8, unit: "set", tags: ["clutch kit", "aisin", "isuzu", "D-Max", "3.0D", "4JJ1"], desc: "Aisin 3-piece clutch kit (disc, pressure plate, release bearing) for Isuzu D-Max 4JJ1 3.0D (2012+). OEM equivalent." },
      { sku: "BP-PAJERO-FRT",   brand: "Brembo",  name: "Brembo Brake Pads Front — Mitsubishi Pajero",   price: 7200, cost: 4900, stock: 12, unit: "set", tags: ["brake pads", "brembo", "mitsubishi", "pajero", "front"], desc: "Brembo Original Equipment front brake pads for Mitsubishi Pajero V6/V8 (2000-2018) and Shogun. Set of 4." },
      { sku: "CK-PAJERO-4D56",  brand: "EXEDY",   name: "EXEDY Clutch Kit — Mitsubishi 4D56 (Pajero/L200)", price: 32000, cost: 22000, stock: 8, unit: "set", tags: ["clutch kit", "exedy", "mitsubishi", "4D56", "pajero", "L200"], desc: "EXEDY OEM-spec clutch kit for Mitsubishi 4D56 2.5D. Complete 3-piece set (disc, cover, bearing). Pajero, L200 Triton, Delica." },
      { sku: "BP-HONDA-CRV",    brand: "Bosch",   name: "Bosch Brake Pads Front — Honda CR-V/Accord",    price: 5500, cost: 3700, stock: 20, unit: "set", tags: ["brake pads", "bosch", "honda", "CR-V", "accord"], desc: "Bosch QuietCast front brake pads for Honda CR-V (2012-2016), Accord (2013-2017). Includes hardware. Set of 4." },
      { sku: "BP-SUBARU-FRT",   brand: "Brembo",  name: "Brembo Brake Pads Front — Subaru Forester/Outback", price: 5800, cost: 3900, stock: 14, unit: "set", tags: ["brake pads", "brembo", "subaru", "forester", "outback"], desc: "Brembo front brake pads for Subaru Forester, Outback and Legacy (2008-2016). Non-asbestos organic compound." },
    ],
    catDesc: "Brake pads, discs, drums, clutch kits and master cylinders",
  },

  // ── ACCESSORIES & TOOLS ────────────────────────────────────────────────────
  { catName: "Accessories & Tools", catIcon: "Settings", catColor: "#374151",
    catDesc: "Workshop tools, car care products, diagnostic equipment and accessories", imgKey: "accessories",
    products: [
      { sku: "OBDII-SCAN-V3",  brand: "Autel",   name: "Autel AutoLink AL319 OBD2 Code Reader",         price: 5800, cost: 4000, stock: 18, unit: "each", tags: ["OBD scanner", "diagnostic", "code reader", "autel", "check engine"], desc: "Autel AutoLink AL319 OBD2/EOBD scanner. Reads and clears check engine codes on all 1996+ OBD2 vehicles. Shows live data stream. No software subscription needed." },
      { sku: "LAUNCH-X431-CR", brand: "Launch",  name: "Launch CRP129E OBD2 Scanner — Engine/ABS/SRS",  price: 22000, cost: 15500, stock: 8, unit: "each", tags: ["OBD scanner", "launch", "diagnostic", "ABS", "SRS", "airbag"], desc: "Launch CRP129E diagnostic scanner. Reads engine, ABS, SRS, gearbox fault codes. Live data, EPB reset, oil reset, throttle relearn." },
      { sku: "JUMP-START-1000A", brand: "NOCO",  name: "NOCO Boost Plus GB40 1000A Jump Starter",       price: 18500, cost: 13000, stock: 10, unit: "each", tags: ["jump starter", "NOCO", "battery booster", "1000A"], desc: "NOCO Boost Plus GB40 lithium jump starter 1000A for engines up to 6L petrol and 3L diesel. Built-in flashlight, spark-proof clamps, USB charging." },
      { sku: "TYREPRES-DIGI",  brand: "Michelin", name: "Michelin Digital Tyre Pressure Gauge",         price: 3200, cost: 2100, stock: 35, unit: "each", tags: ["tyre pressure gauge", "digital", "michelin"], desc: "Michelin digital tyre pressure gauge with 0.5 PSI accuracy. Backlit display, tyre bleed valve, soft grip handle." },
      { sku: "JACK-3TON-TROLL",brand: "Draper",  name: "Draper 3-Tonne Trolley Jack (Low Profile)",    price: 12500, cost: 8500, stock: 6,  unit: "each", tags: ["trolley jack", "floor jack", "3 tonne", "draper"], desc: "Draper 3-tonne low-profile hydraulic trolley jack. Min height 85mm — suits low-clearance vehicles. Safety bypass valve. Swivel rear wheels." },
      { sku: "AXLE-STAND-3T-PR",brand: "Draper", name: "Draper 3-Tonne Axle Stands Pair",              price: 5800, cost: 3900, stock: 12, unit: "pair",  tags: ["axle stand", "jack stand", "3 tonne", "workshop safety"], desc: "Draper 3-tonne adjustable axle/jack stands, sold in pairs. 6 height positions. For safe vehicle support while working underneath." },
      { sku: "CARWAX-MEGUIAR",  brand: "Meguiar's", name: "Meguiar's Ultimate Liquid Wax 473ml",       price: 3500, cost: 2400, stock: 25, unit: "bottle", tags: ["car wax", "car polish", "meguiars", "detailing"], desc: "Meguiar's Ultimate Liquid Wax 473ml with ThinFilm Technology. Deep gloss, water-beading protection for up to 12 months." },
      { sku: "CHAMOIS-XL-CAR", brand: "Carplan",  name: "Carplan XL Natural Chamois Leather 3.5 sq.ft", price: 1800, cost: 1200, stock: 40, unit: "each",  tags: ["chamois", "car drying", "car care", "detailing"], desc: "Carplan natural chamois leather 3.5 sq.ft. Absorbs 5x its weight in water. Ideal for car drying after wash." },
      { sku: "TORQUE-WRENCH-3Q",brand: "Draper", name: "Draper 3/8\" Drive Click Torque Wrench 5-25Nm",price: 6500, cost: 4400, stock: 8,  unit: "each",  tags: ["torque wrench", "click type", "3/8 drive", "draper"], desc: "Draper Expert 3/8\" drive click-type torque wrench, 5-25Nm. For wheel nuts, cylinder head bolts and sensor installation. Bi-directional." },
      { sku: "SOCKET-SET-108PC",brand: "Draper", name: "Draper 108-Piece Socket Set (Metric + Imperial)",price: 8500, cost: 5800, stock: 6,  unit: "set",   tags: ["socket set", "tool kit", "metric", "workshop"], desc: "Draper 108-piece socket and spanner set (1/4\", 3/8\" and 1/2\" drive). Metric and imperial sockets, extensions, ratchet handles in blow-mould case." },
    ]
  },

  // ── HONDA-SPECIFIC ────────────────────────────────────────────────────────
  { catName: "Filters", catIcon: "Package", catColor: "#22c55e", imgKey: "filters",
    catDesc: "Oil, air, fuel, cabin and transmission filters",
    products: [
      { sku: "DENSO-OF-HONDA-L15", brand: "Denso",  name: "Denso Oil Filter — Honda L15/R20 Petrol",      price: 750, cost: 490, stock: 80, unit: "each", tags: ["oil filter", "honda", "L15", "R20", "fit", "jazz", "vezel"], desc: "Denso oil filter for Honda L15A/L15B 1.5L, R20A 2.0L petrol engines. Fits: Jazz, Fit, City, Vezel, CR-V, Stream." },
      { sku: "MANN-AF-CRV",        brand: "Mann",    name: "Mann+Hummel Air Filter — Honda CR-V 2.0/2.4", price: 1600, cost: 1050, stock: 35, unit: "each", tags: ["air filter", "honda", "CR-V", "accord", "mann"], desc: "Mann+Hummel air panel filter for Honda CR-V R20A2 2.0L and K24Z1 2.4L (2006-2012). High-flow multi-layer media." },
      { sku: "DENSO-OF-SUBARU",    brand: "Denso",   name: "Denso Oil Filter — Subaru EJ/FB Series",      price: 820, cost: 540, stock: 50, unit: "each", tags: ["oil filter", "subaru", "EJ20", "EJ25", "FB20", "forester", "outback"], desc: "Denso oil filter for Subaru EJ20/EJ25 and FB20/FB25 boxer engines. Fits: Forester, Outback, Legacy, Impreza, XV." },
      { sku: "MANN-AF-SUBARU-FOR", brand: "Mann",    name: "Mann+Hummel Air Filter — Subaru Forester/Outback", price: 1800, cost: 1200, stock: 28, unit: "each", tags: ["air filter", "subaru", "forester", "outback", "legacy"], desc: "Mann+Hummel air filter for Subaru Forester SH/SJ, Outback BM/BR, Legacy BP. EJ25 and FB25 engines." },
    ]
  },
]

// ── Run seed ─────────────────────────────────────────────────────────────────

let totalNew = 0
db.transaction(() => {
  for (const company of companies) {
    console.log(`\n📦 Extending catalog for: ${company.name}`)

    for (const section of EXTENDED) {
      const catId = ensureCat(company.id, section.catName, section.catIcon, section.catColor, section.catDesc ?? "", section.imgKey)
      let sectionNew = 0
      for (const p of section.products) {
        sectionNew += addProduct(company.id, catId, { ...p, imgKey: section.imgKey })
        totalNew++
      }
      if (sectionNew > 0) {
        console.log(`   ✅ ${section.catName}: +${sectionNew} products`)
      }
    }
  }
})()

// Count total in DB
const total = db.prepare("SELECT COUNT(*) as n FROM ec_product").get()
console.log(`
╔════════════════════════════════════════╗
║  Extended Seed Complete                ║
╠════════════════════════════════════════╣
║  New products added : ${String(totalNew).padEnd(17)}║
║  Total in DB        : ${String(total.n).padEnd(17)}║
╚════════════════════════════════════════╝
`)
db.close()
