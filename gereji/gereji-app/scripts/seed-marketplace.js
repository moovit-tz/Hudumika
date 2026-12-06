/**
 * Gereji Marketplace Seed Script
 * --------------------------------
 * Migrates existing spare parts → ec_products
 * Seeds 90+ auto parts across 10 categories (BeForward-style catalog)
 *
 * Run: node scripts/seed-marketplace.js
 */

const Database = require("better-sqlite3")
const { randomUUID } = require("crypto")
const path = require("path")

const DB_PATH = path.join(__dirname, "..", "gereji.db")
const db = new Database(DB_PATH)

// ── Helper ──────────────────────────────────────────────────────────────────

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

function img(seed) {
  // Reliable Picsum Photos — same image every time for same seed
  return `https://picsum.photos/seed/${seed}/400/300`
}

// Category-specific images using Unsplash CDN (high-quality automotive photos)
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
}

const now = Math.floor(Date.now() / 1000)

// ── Get all companies ────────────────────────────────────────────────────────

const companies = db.prepare("SELECT id, name FROM company").all()
if (companies.length === 0) {
  console.error("❌ No companies found in database. Create a company first.")
  process.exit(1)
}

console.log(`\n🏢 Found ${companies.length} company/companies:`)
companies.forEach(c => console.log(`   · ${c.name} (${c.id})`))

// ── Category definitions ─────────────────────────────────────────────────────

const CATEGORIES = [
  { key: "engine",       name: "Engine Parts",        icon: "Wrench",   color: "#0971FE", desc: "Engine components, gaskets, mounts, pistons and timing kits" },
  { key: "brakes",       name: "Brakes & Clutch",      icon: "Shield",   color: "#ef4444", desc: "Brake pads, discs, drums, clutch kits and master cylinders"    },
  { key: "suspension",   name: "Suspension & Steering", icon: "Settings", color: "#8b5cf6", desc: "Shock absorbers, ball joints, tie rods, coil springs and racks"  },
  { key: "filters",      name: "Filters",              icon: "Package",  color: "#22c55e", desc: "Oil, air, fuel, cabin and transmission filters"                 },
  { key: "electrical",   name: "Electrical & Lighting", icon: "Zap",     color: "#f59e0b", desc: "Alternators, starters, batteries, sensors and bulbs"            },
  { key: "cooling",      name: "Cooling System",       icon: "Droplets", color: "#06b6d4", desc: "Radiators, water pumps, thermostats and coolant hoses"          },
  { key: "transmission", name: "Transmission",         icon: "Settings", color: "#6b7280", desc: "Gearbox mounts, prop shafts, diff bearings and fluids"         },
  { key: "exhaust",      name: "Exhaust System",       icon: "Gauge",    color: "#374151", desc: "Catalytic converters, mufflers, flex pipes and exhaust gaskets" },
  { key: "body",         name: "Body Parts",           icon: "Car",      color: "#14b8a6", desc: "Bumpers, bonnets, mirrors, glass and exterior panels"           },
  { key: "tyres",        name: "Tyres & Wheels",       icon: "Star",     color: "#1e293b", desc: "All-terrain tyres, passenger tyres, rims and wheel accessories" },
]

// ── Product catalog (BeForward-style) ────────────────────────────────────────
// All prices in KES — realistic East African aftermarket pricing

function products(catKey) {
  const T = CAT_IMAGES[catKey]
  const P = (name, brand, sku, price, cost, stock, unit, desc, tags = []) => ({
    name, brand, sku, price, cost, stock, unit,
    description: desc,
    thumbnail: T,
    images: JSON.stringify([T]),
    tags: JSON.stringify(tags),
    status: "active",
    catKey,
  })

  const catalog = {
    engine: [
      P("Denso Iridium Spark Plug — Toyota 1KD/2KD/1GD", "Denso", "NGS-ITV16-1KD", 580, 350, 120, "piece",
        "Long-life iridium spark plug for Toyota 1KD-FTV 3.0D, 2KD-FTV 2.5D and 1GD-FTV 2.8D engines. OEM quality, 100,000 km service life. Compatible: Hilux, Fortuner, Prado, Land Cruiser, HiAce.",
        ["spark plug", "denso", "1KD", "hilux", "fortuner"]),
      P("NGK BKR6E Spark Plug Set x4 — Toyota 2AZ/2ZR", "NGK", "NGK-BKR6E-SET4", 3200, 2200, 45, "set",
        "NGK BKR6E copper core spark plug set (4 pieces). Fits Toyota 2AZ-FE 2.4L, 2ZR-FE 1.8L petrol engines. Vehicles: Camry, RAV4, Corolla, Fielder, Wish, Alphard.",
        ["spark plug", "NGK", "2AZ", "corolla", "camry", "rav4"]),
      P("Gates Timing Belt Kit — Toyota 2KD-FTV 2.5D", "Gates", "GTK-2KD-FULL", 19500, 13500, 18, "kit",
        "Complete timing belt kit including timing belt, tensioner pulley, idler pulley and water pump for Toyota 2KD-FTV 2.5L diesel engine. Fits: Hilux KUN26, Fortuner, HiAce, Land Cruiser Prado 120.",
        ["timing belt", "2KD", "hilux", "fortuner", "gates"]),
      P("Toyota OEM Timing Chain Kit — 1KD-FTV 3.0D", "Toyota OEM", "TK-1KD-CHAIN", 38500, 28000, 8, "kit",
        "Genuine Toyota timing chain kit for 1KD-FTV 3.0L diesel. Includes chain, guides, tensioner and seals. Fits: Hilux Vigo/Revo KUN26, Fortuner, Land Cruiser Prado 150 3.0D, HiAce.",
        ["timing chain", "1KD", "hilux revo", "fortuner", "prado"]),
      P("Aisin Water Pump — Toyota 1KD-FTV", "Aisin", "WPS-1KD-AISIN", 9200, 6500, 22, "each",
        "Aisin OEM-equivalent water pump for Toyota 1KD-FTV 3.0L diesel engine. Includes gasket. Fits: Hilux Vigo/Revo, Fortuner, Land Cruiser Prado 150, HiAce.",
        ["water pump", "aisin", "1KD", "hilux", "fortuner", "prado"]),
      P("Toyota Head Gasket — 1HZ 4.2L Diesel", "Toyota OEM", "HG-1HZ-OEM", 11500, 7800, 12, "each",
        "Original Toyota cylinder head gasket for 1HZ 4.2L naturally aspirated diesel. Fits: Land Cruiser 70 Series, 78/79/80 Series, HZJ105 Prado.",
        ["head gasket", "1HZ", "land cruiser 70", "land cruiser 80"]),
      P("Toyota Engine Mount Front LH — Hilux/Fortuner", "Toyota OEM", "EM-LH-KUN26", 4800, 3200, 28, "each",
        "Left-hand engine mount for Toyota Hilux KUN25/26 2.5D and 3.0D, Fortuner, Land Cruiser Prado 120. Eliminates engine vibration. Replaces OEM part 12305-0L010.",
        ["engine mount", "hilux", "fortuner", "prado"]),
      P("Toyota Engine Mount Front RH — Hilux/Fortuner", "Toyota OEM", "EM-RH-KUN26", 4800, 3200, 28, "each",
        "Right-hand engine mount for Toyota Hilux KUN25/26, Fortuner, Land Cruiser Prado 120. Replaces OEM 12305-0L020.",
        ["engine mount", "hilux", "fortuner"]),
      P("Toyota Valve Cover Gasket — 1KD/2KD Diesel", "Toyota OEM", "VCG-1KD-2KD", 3200, 2100, 35, "each",
        "OEM valve cover/rocker cover gasket for Toyota 1KD-FTV and 2KD-FTV diesel engines. Stops oil leaks at valve cover. Fits all Hilux Vigo/Revo, Fortuner, Prado 3.0D.",
        ["valve cover", "gasket", "1KD", "2KD", "hilux"]),
      P("Toyota Piston Ring Set Std — 1KZ-TE 3.0 Petrol", "Toyota OEM", "PR-1KZ-STD", 16500, 11500, 6, "set",
        "Standard bore piston ring set for Toyota 1KZ-TE 3.0L petrol engine. Set of 4. Fits: Land Cruiser Prado 90, HiAce, Landcruiser RZJ series.",
        ["piston rings", "1KZ", "prado 90", "hiace"]),
      P("OEM Oil Seal Kit — Toyota 1KD/2KD Engine", "Toyota OEM", "OSK-1KD-2KD", 4200, 2800, 20, "kit",
        "Complete oil seal kit for Toyota 1KD-FTV and 2KD-FTV diesel engines. Includes crank front/rear, cam and other seals. For engine rebuild or preventive maintenance.",
        ["oil seal", "1KD", "2KD", "rebuild kit"]),
    ],

    brakes: [
      P("Brembo Brake Pads Front — Toyota RAV4/Hilux/Fortuner", "Brembo", "BP-BREMBO-FRONT-RAV4", 6500, 4200, 30, "set",
        "Brembo Original Equipment front disc brake pads for Toyota RAV4 (2013-2018), Hilux (2005-2022), Fortuner (2005-2022). Low dust, low noise compound. Set of 4 pads.",
        ["brake pads", "brembo", "rav4", "hilux", "fortuner"]),
      P("Brembo Brake Pads Rear — Toyota Prado/Fortuner", "Brembo", "BP-BREMBO-REAR-PRADO", 5800, 3800, 25, "set",
        "Brembo rear disc brake pads for Toyota Land Cruiser Prado 120/150, Fortuner, and 4Runner. OEM+ performance. Set of 4.",
        ["brake pads", "brembo", "prado", "fortuner", "rear"]),
      P("Bosch Disc Brake Pads Front — Nissan X-Trail/Navara", "Bosch", "BP-BOSCH-NISSAN-FRT", 5200, 3400, 20, "set",
        "Bosch QuietCast front disc brake pads for Nissan X-Trail (T31/T32), Navara D40/D23, Pathfinder. Includes hardware kit.",
        ["brake pads", "bosch", "nissan", "x-trail", "navara"]),
      P("Aisin Clutch Kit 3pc — Toyota Hilux 2.5D (2KD)", "Aisin", "CK-AISIN-2KD-3PC", 34000, 24000, 12, "set",
        "Aisin complete 3-piece clutch kit (disc, pressure plate, release bearing) for Toyota Hilux KUN26 2.5D 2KD-FTV engine (2005-2022). OEM equivalent quality.",
        ["clutch kit", "aisin", "hilux", "2KD", "2.5D"]),
      P("Aisin Clutch Kit 3pc — Toyota Hilux 3.0D (1KD)", "Aisin", "CK-AISIN-1KD-3PC", 42000, 30000, 8, "set",
        "Aisin 3-piece clutch kit for Toyota Hilux KUN26 3.0D 1KD-FTV engine, Fortuner 3.0D, Land Cruiser Prado 120 3.0D.",
        ["clutch kit", "aisin", "hilux", "1KD", "3.0D", "fortuner"]),
      P("Bosch Brake Disc Rotor Front — Toyota RAV4/Hilux", "Bosch", "BDR-BOSCH-HILUX-FRT", 9500, 6500, 16, "each",
        "Bosch solid disc brake rotor (sold each) for Toyota RAV4 2.0/2.5 (2013-2019), Hilux KUN26 front axle. OE specification diameter and thickness.",
        ["brake disc", "rotor", "bosch", "rav4", "hilux"]),
      P("Toyota Brake Drum Rear Pair — Hilux KUN (2 pcs)", "Toyota OEM", "BDR-KUN26-REAR-PR", 14500, 10000, 10, "pair",
        "Toyota OEM rear brake drum pair for Hilux KUN25/26 single cab and extra cab (drum brakes only). Cast iron, OE dimensions.",
        ["brake drum", "hilux", "rear", "drum brakes"]),
      P("Toyota Brake Master Cylinder — Hilux KUN26", "Toyota OEM", "BMC-KUN26-OEM", 22000, 15000, 6, "each",
        "Toyota OEM brake master cylinder for Hilux KUN26 with ABS. Includes fluid reservoir cap. Direct OEM replacement, no modification required.",
        ["brake master cylinder", "hilux", "abs"]),
      P("Toyota Release/Clutch Bearing — Hilux/Fortuner", "EXEDY", "RB-EXEDY-HILUX", 4500, 3000, 35, "each",
        "EXEDY clutch release/throw-out bearing for Toyota Hilux, Fortuner, Land Cruiser Prado 2.5D and 3.0D diesel models.",
        ["clutch bearing", "release bearing", "exedy", "hilux", "fortuner"]),
      P("Toyota Wheel Cylinder Rear — Corolla/Fielder AE", "Toyota OEM", "WC-COROLLA-RR", 3200, 2100, 18, "each",
        "Toyota OEM rear wheel cylinder for drum brake vehicles including Corolla AE series, Fielder, Probox, and Succeed. Each (sold individually).",
        ["wheel cylinder", "corolla", "fielder", "drum brake"]),
    ],

    suspension: [
      P("KYB Excel-G Shock Absorber Front — Toyota Hilux", "KYB", "KYB-EG-HILUX-FRT", 10500, 7200, 22, "each",
        "KYB Excel-G gas-charged front shock absorber for Toyota Hilux KUN25/26 (2005-2022), Fortuner, and Land Cruiser Prado 120. Each — order 2 for a pair.",
        ["shock absorber", "KYB", "hilux", "fortuner", "front"]),
      P("KYB Excel-G Shock Absorber Rear — Toyota Hilux", "KYB", "KYB-EG-HILUX-RR", 8500, 5800, 22, "each",
        "KYB Excel-G gas rear shock absorber for Toyota Hilux KUN26 pick-up (2005-2022). Restores original handling and stability. Each.",
        ["shock absorber", "KYB", "hilux", "rear"]),
      P("Monroe OESpectrum Shock Front — Nissan Navara D40", "Monroe", "MON-OES-NAVARA-FRT", 9800, 6800, 14, "each",
        "Monroe OE Spectrum front shock absorber for Nissan Navara D40 (2005-2015). OEM specification calibration for Navara's load characteristics.",
        ["shock absorber", "monroe", "nissan navara", "D40"]),
      P("Toyota Ball Joint Lower — Hilux/Fortuner/Prado 120", "Toyota OEM", "BJ-LOWER-KUN26", 6200, 4200, 30, "each",
        "Toyota OEM lower ball joint for Hilux KUN25/26, Fortuner, Land Cruiser Prado 120. Restores front-end geometry. Each. Replaces OEM 43330-09680.",
        ["ball joint", "lower", "hilux", "fortuner", "prado"]),
      P("Toyota Tie Rod End Outer — Toyota Hilux/Fortuner", "Toyota OEM", "TRE-OUTER-KUN26", 4500, 3000, 32, "each",
        "Toyota OEM outer tie rod end (rack end) for Hilux KUN25/26, Fortuner GUN156. Restores steering precision. Replaces OEM 45046-09280. Each.",
        ["tie rod end", "outer", "hilux", "fortuner"]),
      P("Toyota Tie Rod End Inner — Toyota Hilux KUN26", "Toyota OEM", "TRE-INNER-KUN26", 5200, 3500, 24, "each",
        "Toyota OEM inner tie rod end for Hilux KUN25/26 and Fortuner. Includes seal boot. Each.",
        ["tie rod end", "inner", "hilux", "fortuner"]),
      P("Toyota Stabilizer Link Front — Hilux/Fortuner", "Toyota OEM", "SWAY-LINK-KUN26", 2800, 1800, 40, "each",
        "Front stabilizer bar link for Toyota Hilux KUN25/26, Fortuner, and Land Cruiser Prado 120. Each. Eliminates knocking/rattling over bumps.",
        ["stabilizer link", "sway bar link", "hilux", "fortuner"]),
      P("Suplex Coil Spring Front — Toyota Hilux KUN26", "Suplex", "CS-SUPLEX-HILUX-FRT", 9800, 6800, 12, "each",
        "Suplex OE-spec front coil spring for Toyota Hilux KUN26 4WD single/double cab (2005-2022). Each — order 2 for a pair.",
        ["coil spring", "front", "hilux", "suplex"]),
      P("Suplex Coil Spring Rear — Toyota Hilux KUN26", "Suplex", "CS-SUPLEX-HILUX-RR", 8200, 5800, 12, "each",
        "Suplex rear coil spring for Toyota Hilux KUN26 standard payload. Each — order 2 for a pair.",
        ["coil spring", "rear", "hilux"]),
      P("Toyota Control Arm Lower — Hilux/Prado/FJ Cruiser", "Toyota OEM", "CA-LOWER-KUN26", 14500, 10000, 8, "each",
        "Lower control arm assembly with ball joint for Toyota Hilux KUN26, Land Cruiser Prado 150, FJ Cruiser. Each side. Ready to install.",
        ["control arm", "lower arm", "hilux", "prado 150", "FJ cruiser"]),
      P("Toyota Steering Rack — Corolla/Fielder NZE/ZZE", "Toyota OEM", "RACK-COROLLA-NZE", 32000, 22000, 4, "each",
        "Toyota OEM power steering rack and pinion assembly for Corolla NZE120/121, Fielder, Allex, and Runx (2001-2006). Fully assembled, ready to install.",
        ["steering rack", "corolla", "fielder", "power steering"]),
    ],

    filters: [
      P("Denso Oil Filter — Toyota 1KD/2KD/1GD Diesel", "Denso", "DENSO-OF-1KD", 850, 550, 150, "each",
        "Denso OEM-equivalent oil filter for Toyota 1KD-FTV 3.0D, 2KD-FTV 2.5D and 1GD-FTV 2.8D diesel engines. High-filtration synthetic media. Fits: Hilux, Fortuner, Prado, Land Cruiser, HiAce.",
        ["oil filter", "denso", "1KD", "2KD", "hilux", "diesel"]),
      P("Denso Oil Filter — Toyota 1NZ/2NZ/2ZR Petrol", "Denso", "DENSO-OF-1NZ", 720, 460, 120, "each",
        "Denso oil filter for Toyota 1NZ-FE 1.5L, 2NZ-FE 1.3L and 2ZR-FE 1.8L petrol engines. Fits: Vitz, Yaris, Corolla, Fielder, Prius.",
        ["oil filter", "denso", "1NZ", "2ZR", "vitz", "corolla"]),
      P("Mann+Hummel Air Filter — Hilux/Fortuner/Prado 3.0D", "Mann", "MANN-AF-HILUX-3D", 2200, 1500, 55, "each",
        "Mann+Hummel panel air filter for Toyota Hilux KUN26 3.0D, Fortuner 3.0D, and Land Cruiser Prado 120/150 3.0D diesel. High-flow, multi-layer filter media.",
        ["air filter", "mann", "hilux", "fortuner", "prado", "diesel"]),
      P("Mann+Hummel Air Filter — Toyota Corolla/Fielder/Yaris", "Mann", "MANN-AF-COROLLA", 1400, 900, 80, "each",
        "Mann+Hummel air filter for Toyota Corolla AE/NZE/ZZE, Fielder NZE, Yaris/Vitz. Improves engine breathing and protects from dust.",
        ["air filter", "mann", "corolla", "fielder", "yaris", "petrol"]),
      P("Sakura Diesel Fuel Filter — Toyota 1KD/2KD", "Sakura", "SAK-FF-1KD-2KD", 2500, 1700, 40, "each",
        "Sakura diesel fuel filter for Toyota 1KD-FTV and 2KD-FTV common rail diesel engines. Blocks water and particulates. Fits: Hilux, Fortuner, Prado, HiAce.",
        ["fuel filter", "diesel", "sakura", "1KD", "2KD", "hilux"]),
      P("Denso Petrol Fuel Filter — Toyota 2AZ/2ZR", "Denso", "DENSO-FF-2AZ", 1800, 1200, 30, "each",
        "Denso petrol fuel filter for Toyota 2AZ-FE 2.4L and 2ZR-FE 1.8L petrol engines. In-line filter. Fits: Camry, RAV4, Corolla, Wish.",
        ["fuel filter", "petrol", "denso", "2AZ", "camry", "rav4"]),
      P("Mann+Hummel Cabin Air/Pollen Filter — Hilux/Fortuner", "Mann", "MANN-CAF-KUN26", 2600, 1750, 45, "each",
        "Mann+Hummel activated carbon cabin pollen filter for Toyota Hilux KUN25/26 (2005-2022), Fortuner GUN156, Land Cruiser Prado 150. Blocks dust, pollen and odours.",
        ["cabin filter", "pollen filter", "mann", "hilux", "fortuner", "prado"]),
      P("Mahle Transmission/ATF Filter — Toyota A750E/A750F", "Mahle", "MAHLE-ATFF-A750", 4200, 2800, 18, "each",
        "Mahle automatic transmission filter kit for Toyota A750E/A750F 5-speed automatic gearbox. Includes filter and pan gasket. Fits: Hilux, Land Cruiser Prado, Fortuner automatic.",
        ["transmission filter", "ATF filter", "mahle", "hilux", "A750", "automatic"]),
    ],

    electrical: [
      P("Denso Remanufactured Alternator — Toyota 1KD/2KD", "Denso", "ALT-DENSO-1KD-REMAN", 32000, 22000, 8, "each",
        "Denso remanufactured alternator 100A for Toyota 1KD-FTV 3.0D and 2KD-FTV 2.5D engines. Fits: Hilux Vigo/Revo KUN26, Fortuner, HiAce, Land Cruiser Prado 120/150.",
        ["alternator", "denso", "1KD", "2KD", "hilux", "fortuner"]),
      P("Denso Starter Motor — Toyota Hilux KUN26 3.0D", "Denso", "SM-DENSO-1KD-REMAN", 24000, 16500, 6, "each",
        "Denso remanufactured starter motor 2.0kW for Toyota 1KD-FTV 3.0L diesel. Fits: Hilux Vigo/Revo KUN26, Fortuner, Land Cruiser Prado 3.0D.",
        ["starter motor", "denso", "1KD", "hilux", "fortuner", "prado"]),
      P("Bosch S5 Battery 80Ah 720A — Maintenance Free", "Bosch", "BOSCH-S5-80AH", 17500, 12500, 20, "each",
        "Bosch S5 Sealed Maintenance-Free car battery, 80Ah, 720A CCA. Fits most Japanese 4x4s and diesel pickups. Includes warranty. Top terminals (B01 layout).",
        ["battery", "bosch", "S5", "80Ah", "maintenance free"]),
      P("Bosch S4 Battery 70Ah 640A — Maintenance Free", "Bosch", "BOSCH-S4-70AH", 15500, 11000, 20, "each",
        "Bosch S4 MF battery 70Ah 640A CCA. Suits Toyota Corolla, Fielder, Vitz, Camry and Nissan Sylphy. 24-month warranty.",
        ["battery", "bosch", "70Ah", "corolla", "camry"]),
      P("Denso H4 Headlight Bulb Pair 60/55W — Standard", "Denso", "DENSO-H4-BULB-PAIR", 1600, 1050, 60, "pair",
        "Denso H4 halogen headlight bulbs (pair) 60W high / 55W low beam. Universal fit for all vehicles with H4 headlights including Hilux, Corolla, Land Cruiser.",
        ["headlight bulb", "H4", "denso", "halogen"]),
      P("Denso Glow Plug Set x4 — Toyota 1KD/2KD Diesel", "Denso", "DENSO-GP-1KD-SET4", 5500, 3800, 28, "set",
        "Denso ceramic glow plug set (4 pcs) for Toyota 1KD-FTV 3.0D and 2KD-FTV 2.5D diesel engines. Ensures cold-start reliability. Replaces OEM 19850-30040.",
        ["glow plug", "denso", "1KD", "2KD", "diesel", "cold start"]),
      P("Denso Mass Air Flow Sensor — Toyota 1KD/2KD", "Denso", "MAF-DENSO-1KD", 15500, 10500, 10, "each",
        "Denso MAF (mass air flow) sensor for Toyota 1KD-FTV and 2KD-FTV diesel engines. Cures rough idle and lack of power caused by dirty/faulty MAF. Fits Hilux, Fortuner, Prado.",
        ["MAF sensor", "air flow sensor", "denso", "1KD", "2KD", "hilux"]),
      P("Denso Crankshaft Position Sensor — Toyota 1KD", "Denso", "CPS-DENSO-1KD", 10500, 7200, 12, "each",
        "Denso crankshaft position sensor (CKP) for Toyota 1KD-FTV 3.0L diesel. Resolves no-start, stalling and engine warning light issues. Fits Hilux Vigo/Revo, Prado 150.",
        ["crankshaft sensor", "CKP", "denso", "1KD", "hilux", "prado"]),
      P("Toyota Throttle Position Sensor — 2AZ/1MZ Petrol", "Toyota OEM", "TPS-OEM-2AZ", 9500, 6500, 8, "each",
        "Toyota OEM throttle position sensor (TPS) for 2AZ-FE 2.4L and 1MZ-FE 3.0L petrol engines. Eliminates hesitation and surging. Fits: Camry, RAV4, Highlander, Alphard.",
        ["throttle position sensor", "TPS", "2AZ", "camry", "rav4"]),
      P("NGK Ignition Coil Pack — Toyota 2ZR/1NZ/2NZ", "NGK", "IGN-NGK-2ZR-COIL", 4800, 3200, 22, "each",
        "NGK ignition coil (each) for Toyota 2ZR-FE 1.8L, 1NZ-FE 1.5L and 2NZ-FE 1.3L engines. Fixes misfires and rough running. Fits: Corolla, Fielder, Vitz, Yaris, Auris.",
        ["ignition coil", "coil pack", "NGK", "2ZR", "1NZ", "corolla", "fielder"]),
    ],

    cooling: [
      P("Koyo Aluminium Radiator — Toyota Hilux KUN26", "Koyo", "RAD-KOYO-KUN26", 32000, 22000, 6, "each",
        "Koyo full aluminium radiator for Toyota Hilux KUN25/26 2.5D and 3.0D diesel (2005-2022). 30mm core thickness, 100% aluminium, maximum heat dissipation.",
        ["radiator", "koyo", "hilux", "aluminium", "diesel"]),
      P("Koyo Radiator — Toyota Corolla/Fielder 1.8L", "Koyo", "RAD-KOYO-COROLLA18", 22000, 15500, 5, "each",
        "Koyo aluminium radiator for Toyota Corolla ZZE/NZE, Fielder, and Allex 1.8L petrol. Direct fit OEM replacement.",
        ["radiator", "koyo", "corolla", "fielder", "petrol"]),
      P("Aisin Thermostat 82°C — Toyota 1KD/2KD/1GD Diesel", "Aisin", "TS-AISIN-82-1KD", 2500, 1650, 40, "each",
        "Aisin thermostat 82°C with gasket for Toyota 1KD-FTV, 2KD-FTV and 1GD-FTV diesel engines. Prevents overheating. Fits Hilux, Fortuner, Prado, HiAce.",
        ["thermostat", "aisin", "1KD", "2KD", "hilux", "diesel"]),
      P("Toyota Radiator Cap 0.9 Bar — Universal", "Toyota OEM", "RADCAP-09BAR", 1100, 720, 65, "each",
        "Toyota radiator cap 0.9 bar (13 psi) for most Toyota models with reservoir-type cooling systems. Prevents coolant loss and overheating.",
        ["radiator cap", "coolant cap", "toyota"]),
      P("Gates Coolant Hose Upper — Toyota Hilux KUN26", "Gates", "HOSE-GATES-KUN26-UP", 3200, 2100, 28, "each",
        "Gates upper radiator coolant hose for Toyota Hilux KUN26 2.5D and 3.0D diesel. Silicone-reinforced EPDM rubber. OE specification fit.",
        ["coolant hose", "upper hose", "gates", "hilux", "diesel"]),
      P("Gates Coolant Hose Lower — Toyota Hilux KUN26", "Gates", "HOSE-GATES-KUN26-LW", 2800, 1850, 28, "each",
        "Gates lower radiator coolant hose for Toyota Hilux KUN26 3.0D and 2.5D diesel engines.",
        ["coolant hose", "lower hose", "gates", "hilux"]),
      P("Toyota Cooling Fan Blade — Hilux/Fortuner/Prado", "Toyota OEM", "FANB-OEM-1KD", 14500, 10000, 8, "each",
        "Toyota OEM engine cooling fan blade for Hilux KUN26, Fortuner, and Land Cruiser Prado 120/150 3.0D diesel. 6-blade design.",
        ["cooling fan", "fan blade", "hilux", "fortuner", "prado"]),
      P("Toyota Heater Core — Toyota Hilux KUN26", "Toyota OEM", "HEAT-CORE-KUN26", 11000, 7500, 4, "each",
        "Toyota OEM heater core (heat exchanger) for Hilux KUN25/26. Restores cabin heating. Includes seal foam strip.",
        ["heater core", "cabin heat", "hilux"]),
    ],

    transmission: [
      P("Total Fluide ATF VI Automatic Trans Oil 1L", "Total", "TOTAL-ATF-VI-1L", 1100, 750, 80, "litre",
        "Total Fluide ATF VI premium automatic transmission fluid. Suitable for Toyota A750E/F, A960E/F gearboxes (Hilux auto, Fortuner, Land Cruiser). 1 litre bottle.",
        ["ATF", "transmission oil", "total", "automatic", "toyota"]),
      P("Castrol Syntrax LongLife 75W-90 Gear Oil 1L", "Castrol", "CASTROL-75W90-1L", 980, 650, 60, "litre",
        "Castrol Syntrax 75W-90 GL-4/GL-5 gear oil for manual gearboxes, transfer cases and differentials. 1 litre. Suits Toyota Hilux/Prado manual gearbox and rear diff.",
        ["gear oil", "75W-90", "castrol", "differential", "manual gearbox"]),
      P("Toyota Gearbox/Trans Mount — Hilux KUN26", "Toyota OEM", "GBMNT-OEM-KUN26", 5200, 3500, 16, "each",
        "Toyota OEM gearbox/transmission mount for Hilux KUN25/26 with R-series manual gearbox (2005-2022). Eliminates gearbox vibration and clunking.",
        ["gearbox mount", "transmission mount", "hilux"]),
      P("Toyota Propeller Shaft Rear — Hilux KUN26 2WD", "Toyota OEM", "PROPSFT-RR-KUN26-2WD", 45000, 32000, 3, "each",
        "Toyota OEM rear propeller shaft for Hilux KUN26 2WD single and double cab. Complete assembly with universal joints.",
        ["propeller shaft", "prop shaft", "hilux", "2WD", "rear"]),
      P("Toyota Drive Shaft Axle RH — Corolla NZE/ZZE", "Toyota OEM", "DSHAFT-RH-COROLLA-NZE", 26000, 18000, 5, "each",
        "Toyota OEM right-hand drive shaft (CV axle) for Corolla NZE120/121, Fielder NZE, and Allex/Runx. Includes inner and outer CV joints. Ready to install.",
        ["drive shaft", "CV axle", "corolla", "fielder", "right hand"]),
      P("Toyota Rear Differential Bearing Kit — Hilux", "Toyota OEM", "DIFFBRG-KIT-KUN26", 14500, 9800, 6, "kit",
        "Rear differential bearing and seal kit for Toyota Hilux KUN25/26. Includes pinion bearings, side bearings, oil seals and shims. For diff rebuild.",
        ["differential", "diff bearing", "hilux", "rebuild kit"]),
    ],

    exhaust: [
      P("Toyota Catalytic Converter — Vitz/Yaris 1NZ-FE", "Toyota OEM", "CAT-OEM-1NZ-VITZ", 32000, 22000, 5, "each",
        "Toyota OEM catalytic converter for Vitz/Yaris 1NZ-FE 1.5L (2000-2014). Meets EURO II emission standard. Direct OE fit — no cutting required.",
        ["catalytic converter", "cat", "1NZ", "vitz", "yaris"]),
      P("Toyota Front Exhaust Pipe — Hilux KUN26 3.0D", "Toyota OEM", "EXH-FRT-OEM-KUN26", 14500, 10000, 7, "each",
        "Toyota front exhaust/downpipe for Hilux KUN26 3.0D 1KD-FTV diesel with turbo. OEM specification with flex section to reduce vibration transmission.",
        ["exhaust pipe", "downpipe", "hilux", "1KD", "diesel"]),
      P("Toyota Rear Muffler/Silencer — Hilux KUN26", "Toyota OEM", "MUFF-OEM-KUN26-RR", 18000, 12500, 5, "each",
        "Toyota rear muffler/silencer for Hilux KUN25/26. OEM quality, aluminised steel construction for corrosion resistance.",
        ["muffler", "silencer", "hilux", "exhaust"]),
      P("Toyota Flex Pipe Exhaust — Hilux/Fortuner", "Toyota OEM", "FLEX-OEM-KUN26", 7500, 5000, 10, "each",
        "Toyota flexible exhaust pipe (flex joint) for Hilux KUN26, Fortuner and Land Cruiser Prado 3.0D diesel. Stainless steel braid, prevents cracking from engine movement.",
        ["flex pipe", "flexible exhaust", "hilux", "fortuner", "stainless"]),
      P("Toyota Exhaust Manifold Gasket — 1KD-FTV", "Toyota OEM", "EXHGK-1KD-OEM", 2200, 1450, 25, "each",
        "Toyota exhaust manifold gasket for 1KD-FTV 3.0D diesel. Multi-layer steel (MLS) construction. Fixes exhaust leaks at manifold.",
        ["exhaust gasket", "manifold gasket", "1KD", "hilux", "diesel"]),
      P("Bosal Exhaust Gasket Set — Universal Toyota/Nissan", "Bosal", "EXHGK-BOSAL-SET", 3200, 2100, 20, "set",
        "Bosal universal exhaust gasket assortment set (10 gaskets) covering common Toyota and Nissan exhaust joint sizes.",
        ["exhaust gasket", "gasket set", "bosal", "universal"]),
    ],

    body: [
      P("Toyota Front Bumper Cover — Hilux Vigo 2012–2015", "Toyota OEM", "BUMPER-FRT-VIGO-12", 38000, 26000, 4, "each",
        "Toyota front bumper fascia/cover for Hilux Vigo (2012-2015 facelift). Primed — ready for painting. Includes fog light apertures and lower grille mount points.",
        ["front bumper", "hilux vigo", "2012", "2013", "2014", "2015"]),
      P("Toyota Rear Bumper Cover — Hilux Revo 2016+", "Toyota OEM", "BUMPER-RR-REVO-16", 32000, 22000, 3, "each",
        "Toyota rear bumper assembly for Hilux Revo (2016 onwards). Primed, ready to paint. Includes tow hitch aperture and parking sensor holes.",
        ["rear bumper", "hilux revo", "2016", "2017", "2018"]),
      P("Toyota Hood/Bonnet Steel — Hilux Vigo KUN26", "Toyota OEM", "HOOD-KUN26-STEEL", 58000, 40000, 2, "each",
        "Toyota steel bonnet/hood for Hilux KUN26 Vigo (2005-2014 gen). Primed. Includes strut mounting points. LHD fitment.",
        ["bonnet", "hood", "hilux vigo", "steel", "body panel"]),
      P("Toyota Folding Side Mirror RH — Hilux Vigo", "Toyota OEM", "MIRROR-RH-VIGO", 14500, 10000, 8, "each",
        "Toyota electric folding door mirror (right hand/passenger side) for Hilux Vigo KUN26. Includes indicator repeater, glass and housing.",
        ["side mirror", "door mirror", "right hand", "hilux vigo", "electric"]),
      P("Toyota Folding Side Mirror LH — Hilux Vigo", "Toyota OEM", "MIRROR-LH-VIGO", 14500, 10000, 8, "each",
        "Toyota electric folding door mirror (left hand/driver side) for Hilux Vigo KUN26. Includes indicator repeater, glass and housing.",
        ["side mirror", "door mirror", "left hand", "hilux vigo", "driver side"]),
      P("Toyota Windshield Glass (OEM) — Hilux KUN26", "Toyota OEM", "WSCRN-KUN26-OEM", 42000, 29000, 2, "each",
        "Toyota OEM windshield/front screen glass for Hilux KUN25/26. Includes shade band, acoustic PVB interlayer. Includes fitting kit.",
        ["windshield", "front glass", "screen", "hilux", "windscreen"]),
      P("Toyota Door Handle Outer Front RH — Corolla AE/NZE", "Toyota OEM", "DRHDLE-FRT-RH-AE", 4200, 2800, 15, "each",
        "Toyota outer door handle (front right/passenger) for Corolla AE101/111, NZE121, Fielder. Chrome finish. Replaces broken or cracked handles.",
        ["door handle", "outer handle", "corolla", "fielder", "chrome"]),
      P("Toyota Tail Light Assembly RH — Corolla Fielder", "Toyota OEM", "TLIGHT-RH-NZE121", 11500, 8000, 6, "each",
        "Toyota right-hand tail light/rear lamp assembly for Corolla Fielder NZE121/NRE161 wagon. Includes bulb holders. OEM replacement.",
        ["tail light", "rear lamp", "corolla fielder", "right"]),
      P("Toyota Grille Assembly — Land Cruiser Prado 150 2010–2017", "Toyota OEM", "GRILLE-PRADO150-10", 28000, 19500, 3, "each",
        "Toyota front bumper grille for Land Cruiser Prado 150 series (2010-2017). Chrome and black. Includes lower grille frame. OEM replacement.",
        ["grille", "front grille", "prado 150", "land cruiser", "chrome"]),
    ],

    tyres: [
      P("Bridgestone Dueler H/T 265/65R17 — All-Season", "Bridgestone", "BRDG-D694-265-65R17", 24500, 17000, 16, "each",
        "Bridgestone Dueler H/T D694 265/65R17 highway terrain tyre for Land Cruiser Prado 150, Toyota 4Runner, Ford Ranger. Comfortable on-road with light off-road ability.",
        ["tyre", "265/65R17", "bridgestone", "hilux", "prado", "highway"]),
      P("Bridgestone B381 185/65R15 — Passenger Tyre", "Bridgestone", "BRDG-B381-185-65R15", 10500, 7300, 24, "each",
        "Bridgestone B381 185/65R15 passenger car tyre for Toyota Corolla, Fielder, Honda Fit/Jazz, Mazda Demio. Quiet and fuel-efficient.",
        ["tyre", "185/65R15", "bridgestone", "corolla", "fielder", "honda fit"]),
      P("Michelin LTX A/T2 265/70R16 — All-Terrain", "Michelin", "MICH-LTXAT2-265-70R16", 28000, 19500, 12, "each",
        "Michelin LTX A/T2 265/70R16 all-terrain tyre for Toyota Hilux KUN26, Land Cruiser Prado 120, Nissan Navara D40. Excellent mud and gravel traction.",
        ["tyre", "265/70R16", "michelin", "all-terrain", "hilux", "navara"]),
      P("Maxxis Bravo A/T 265/60R18 — All-Terrain", "Maxxis", "MAXXIS-AT-265-60R18", 21500, 15000, 8, "each",
        "Maxxis Bravo AT-771 265/60R18 all-terrain for Land Cruiser Prado 150, Toyota FJ Cruiser, Mitsubishi Pajero Sport.",
        ["tyre", "265/60R18", "maxxis", "prado 150", "FJ cruiser", "all-terrain"]),
      P("BF Goodrich All-Terrain T/A KO2 265/70R16", "BF Goodrich", "BFG-KO2-265-70R16", 32000, 22500, 6, "each",
        "BF Goodrich All-Terrain T/A KO2 265/70R16. Best-in-class off-road tyre for serious off-roaders. Fits Hilux, Navara, Land Cruiser.",
        ["tyre", "265/70R16", "BF Goodrich", "KO2", "off-road", "hilux"]),
      P("Steel Rim 15x6.5 — Toyota Hilux Single Cab", "Toyota OEM", "SRIM-15x65-HILUX-SC", 7200, 5000, 10, "each",
        "Toyota steel wheel/rim 15 x 6.5J PCD 6x139.7 for Hilux single cab, Tacoma, and Land Cruiser 70 series. Offset +25. Grey primer finish.",
        ["steel rim", "wheel rim", "15 inch", "hilux", "steel wheel"]),
      P("Alloy Wheel 17x7.5 — Prado 150 Style (Set of 4)", "TRD", "ALLOY-TRD-17x75-SET4", 145000, 102000, 2, "set",
        "TRD-style aluminium alloy wheels 17x7.5J PCD 6x139.7 ET30. Set of 4. Suits Land Cruiser Prado 150, Hilux Revo, Fortuner. Gloss black with machined face.",
        ["alloy wheels", "17 inch", "prado", "TRD", "set of 4"]),
      P("Locking Wheel Nut Set M12x1.5 — Toyota/Lexus", "Gorilla", "LKNUT-M12-15-GORILLA", 5500, 3800, 18, "set",
        "Gorilla security locking wheel nut set (4 lock nuts + 1 key) thread M12x1.5. Fits Toyota, Lexus, Nissan, Mitsubishi. Anti-theft protection.",
        ["locking wheel nuts", "anti-theft", "M12", "toyota", "gorilla"]),
    ],
  }

  return catalog[catKey] || []
}

// ── INSERT functions ─────────────────────────────────────────────────────────

const insertCat = db.prepare(`
  INSERT INTO ec_category (id, companyId, name, slug, description, icon, color, sortOrder, isActive, createdAt)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
`)

const insertProduct = db.prepare(`
  INSERT INTO ec_product
    (id, companyId, categoryId, type, productType, name, slug, description, sku, brand,
     price, cost, stock, minStock, unit, images, thumbnail, status, isFeatured, tags, meta,
     totalSold, totalRevenue, createdAt, updatedAt)
  VALUES
    (?, ?, ?, 'product', 'spare_part', ?, ?, ?, ?, ?,
     ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '{}',
     0, 0, ?, ?)
`)

const checkCat  = db.prepare("SELECT id FROM ec_category WHERE companyId = ? AND name = ? LIMIT 1")
const checkProd = db.prepare("SELECT id FROM ec_product WHERE companyId = ? AND sku = ? LIMIT 1")

// Existing parts
const getExistingParts = db.prepare("SELECT * FROM part WHERE companyId = ?")

// ── Seed ─────────────────────────────────────────────────────────────────────

let totalCats = 0, totalProds = 0, totalMigrated = 0

db.transaction(() => {
  for (const company of companies) {
    console.log(`\n📦 Seeding for company: ${company.name}`)

    // 1. Enable marketplace module
    try {
      const row = db.prepare("SELECT meta FROM company WHERE id = ?").get(company.id)
      let meta = {}
      if (row && row.meta) { try { meta = JSON.parse(row.meta) } catch {} }
      meta.enableMarketplace = true
      db.prepare("UPDATE company SET meta = ? WHERE id = ?").run(JSON.stringify(meta), company.id)
      console.log("   ✅ Store module auto-enabled")
    } catch (e) {
      console.log("   ⚠️  Could not auto-enable store module:", e.message)
    }

    // 2. Create categories
    const catIds = {}
    let sortOrder = 0
    for (const cat of CATEGORIES) {
      const existing = checkCat.get(company.id, cat.name)
      if (existing) {
        catIds[cat.key] = existing.id
        continue
      }
      const id = randomUUID()
      insertCat.run(id, company.id, cat.name, slug(cat.name) + "-" + Date.now().toString(36), cat.desc, cat.icon, cat.color, sortOrder++, now)
      catIds[cat.key] = id
      totalCats++
      console.log(`   📁 Category: ${cat.name}`)
    }

    // 3. Migrate existing spare parts from `part` table → ec_product
    const existingParts = getExistingParts.all(company.id)
    for (const p of existingParts) {
      const existing = checkProd.get(company.id, p.sku ?? `MIGRATED-${p.id}`)
      if (existing) { console.log(`   ↩️  Skipping (already migrated): ${p.name}`); continue }
      const prodId = randomUUID()
      const prodSlug = slug(p.name) + "-" + Date.now().toString(36)
      const catId = Object.values(catIds)[0] ?? null  // default to first category
      insertProduct.run(
        prodId, company.id, catId,
        p.name, prodSlug, p.description ?? `${p.name} — migrated from parts inventory`,
        p.sku ?? `PART-${p.id.slice(0, 8)}`, p.brand ?? "",
        p.sellPrice, p.buyPrice ?? null, p.quantity, p.minStock, p.unit,
        JSON.stringify([]), null, "active",
        JSON.stringify([]), now, now,
      )
      totalMigrated++
      console.log(`   🔄 Migrated: ${p.name}`)
    }

    // 4. Seed new products per category
    for (const cat of CATEGORIES) {
      const catProds = products(cat.key)
      for (const p of catProds) {
        const existing = checkProd.get(company.id, p.sku)
        if (existing) continue  // skip if already seeded
        const prodId = randomUUID()
        const prodSlug = slug(p.name) + "-" + Date.now().toString(36).slice(-4)
        insertProduct.run(
          prodId, company.id, catIds[cat.key],
          p.name, prodSlug, p.description,
          p.sku, p.brand,
          p.price, p.cost ?? null, p.stock, 3, p.unit,
          p.images, p.thumbnail, p.status,
          p.tags, now, now,
        )
        totalProds++
      }
    }
    console.log(`   ✅ Done`)
  }
})()

console.log(`
╔════════════════════════════════════════╗
║  Marketplace Seed Complete             ║
╠════════════════════════════════════════╣
║  Categories created : ${String(totalCats).padEnd(17)}║
║  Parts migrated     : ${String(totalMigrated).padEnd(17)}║
║  New products added : ${String(totalProds).padEnd(17)}║
║  Total products     : ${String(totalMigrated + totalProds).padEnd(17)}║
╚════════════════════════════════════════╝
`)

console.log("🏪 Store module auto-enabled — go to Dashboard → Store to see your catalog!\n")
db.close()
