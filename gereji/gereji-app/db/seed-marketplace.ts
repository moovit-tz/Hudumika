/**
 * Marketplace seed — populates ecProducts with realistic auto parts data.
 * Run: npm run db:seed-marketplace
 * Images: Unsplash CDN (automotive/mechanical photos)
 */
import { db } from "@/lib/db"
import { ecProducts } from "@/db/schema"
import { eq } from "drizzle-orm"

// Company: Gereji Intelligence
const COMPANY_ID = "ce8fca72-b6fc-4e64-aa0f-2d982fdcd982"

// Category IDs from DB
const CAT = {
  engine:       "f62a3df8-6492-4625-82fe-1d82b6e0910a",
  brakes:       "0bd56696-12eb-463b-8b07-0bd6987ec929",
  suspension:   "e23160df-1dc4-4bbb-9871-6be2cd222828",
  filters:      "156e7508-8880-4896-bc7a-b053ac9bd9c8",
  electrical:   "2a3e98ed-76b8-416f-b84f-34cf5bf44a7d",
  cooling:      "82ab0540-57b7-4733-9ae0-649bd2a38197",
  transmission: "5956addb-8936-4e31-b62c-8fda29850c5b",
  exhaust:      "3fbfa646-4d5f-46d5-bcb7-e96b21a467e5",
  body:         "b803266d-7427-42ba-ba98-274221792a36",
  tyres:        "9c931316-2dec-4c08-a9b5-53484bf3c4a6",
  lubricants:   "0ba4fb30-84d4-4176-8eec-8fddf5cd4be1",
  belts:        "ea34a3d1-1b77-4f37-b185-0306c1de4bc8",
  bearings:     "1c59e2af-bd1e-47cc-a50d-95c85255d6d3",
  accessories:  "0881feb8-cdd2-48af-b062-2ca9028e8c03",
  glass:        "1e9058e0-e872-4247-8952-a2656d4bd5a1",
  fuel:         "dcb18f32-eaa7-4941-871b-9bc901725c2f",
  intake:       "e13fdc39-308f-4cb9-87fd-afb4e0930f15",
  wipers:       "500e0ef0-afab-4348-9d48-929c458add5f",
  sparkPlugs:   "ec360d07-69b2-4a00-8308-5453bef642f1",
  batteries:    "cb005009-e60e-4845-8022-f889d21a0fdd",
}

// High-quality automotive-themed image URLs
const IMGS = {
  engineOil:      "https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=600&h=600&fit=crop&q=85",
  oilFilter:      "https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600&h=600&fit=crop&q=85",
  airFilter:      "https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600&h=600&fit=crop&q=85",
  brakePad:       "https://images.unsplash.com/photo-1590427692741-f7b42b2afde5?w=600&h=600&fit=crop&q=85",
  brakeDisc:      "https://images.unsplash.com/photo-1590427692741-f7b42b2afde5?w=600&h=600&fit=crop&q=85",
  sparkPlug:      "https://images.unsplash.com/photo-1621905251918-48416bd8575a?w=600&h=600&fit=crop&q=85",
  timing:         "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=600&h=600&fit=crop&q=85",
  shockAbsorber:  "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=600&h=600&fit=crop&q=85",
  radiator:       "https://images.unsplash.com/photo-1504493507048-7f90e43b1ec5?w=600&h=600&fit=crop&q=85",
  battery:        "https://images.unsplash.com/photo-1619642751034-d6e1fcf5f6ed?w=600&h=600&fit=crop&q=85",
  headlight:      "https://images.unsplash.com/photo-1520340356584-f9917d1eea6f?w=600&h=600&fit=crop&q=85",
  alternator:     "https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600&h=600&fit=crop&q=85",
  clutch:         "https://images.unsplash.com/photo-1590427692741-f7b42b2afde5?w=600&h=600&fit=crop&q=85",
  tyres:          "https://images.unsplash.com/photo-1558618166-fcd25c85cd64?w=600&h=600&fit=crop&q=85",
  exhaustPipe:    "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=600&h=600&fit=crop&q=85",
  fuelPump:       "https://images.unsplash.com/photo-1504493507048-7f90e43b1ec5?w=600&h=600&fit=crop&q=85",
  waterPump:      "https://images.unsplash.com/photo-1504493507048-7f90e43b1ec5?w=600&h=600&fit=crop&q=85",
  acComp:         "https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600&h=600&fit=crop&q=85",
  wipers:         "https://images.unsplash.com/photo-1520340356584-f9917d1eea6f?w=600&h=600&fit=crop&q=85",
  bumper:         "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=600&h=600&fit=crop&q=85",
}

function slug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36)
}

function meta(data: Record<string, unknown>) { return JSON.stringify(data) }
function tags(...t: string[]) { return JSON.stringify(t) }
function imgs(url: string) { return JSON.stringify([url]) }

const WARRANTY_12  = meta({ warranty: "12 months", warrantyType: "Manufacturer", condition: "new", returnDays: 7 })
const WARRANTY_6   = meta({ warranty: "6 months", warrantyType: "Seller", condition: "new", returnDays: 3 })
const WARRANTY_3   = meta({ warranty: "3 months", warrantyType: "Seller", condition: "new", returnDays: 3 })
const WARRANTY_OEM = meta({ warranty: "24 months", warrantyType: "OEM Manufacturer", condition: "new", returnDays: 14 })

const PRODUCTS = [
  // ── ENGINE & LUBRICANTS ────────────────────────────────────────────────────
  {
    name: "Castrol EDGE 5W-30 Fully Synthetic — 4L",
    shortDesc: "Advanced full synthetic engine oil for high-performance engines. Extended drain interval up to 15,000 km.",
    description: "Castrol EDGE with Fluid TITANIUM Technology transforms under pressure to prevent oil film breakdown, providing maximum protection for optimal engine performance. Suitable for petrol and diesel engines requiring 5W-30 specification. Meets BMW LL-04, Mercedes Benz 229.5, VW 505.00/502.00.",
    brand: "Castrol", sku: "CAS-EDGE5W30-4L", price: 5800, comparePrice: 6200, cost: 4200,
    stock: 48, minStock: 10, unit: "bottle", weight: 3.8,
    categoryId: CAT.lubricants, thumbnail: IMGS.engineOil, images: IMGS.engineOil,
    tags: tags("engine oil", "5W-30", "synthetic", "Castrol", "4L"),
    meta: meta({ warranty: "N/A — consumable", condition: "new", specifications: { viscosity: "5W-30", volume: "4 Litres", type: "Fully Synthetic", approval: "BMW LL-04 / MB 229.5 / VW 505.00" } }),
  },
  {
    name: "Mobil 1 ESP Formula 5W-30 — 1L",
    shortDesc: "Premium ESP formula for extended service intervals. Compatible with DPF systems.",
    description: "Mobil 1 ESP Formula 5W-30 is an advanced full-synthetic motor oil that helps to protect the performance of emission systems including diesel particulate filters (DPF) and catalytic converters. Recommended for vehicles with extended oil change intervals.",
    brand: "Mobil 1", sku: "MOB1-ESP5W30-1L", price: 1650, comparePrice: 1900, cost: 1100,
    stock: 120, minStock: 20, unit: "litre", weight: 0.9,
    categoryId: CAT.lubricants, thumbnail: IMGS.engineOil, images: IMGS.engineOil,
    tags: tags("engine oil", "5W-30", "ESP", "DPF", "Mobil 1"),
    meta: meta({ warranty: "N/A — consumable", condition: "new", specifications: { viscosity: "5W-30", volume: "1 Litre", type: "Fully Synthetic ESP", approval: "MB 229.51 / VW 504.00/507.00 / BMW LL-04" } }),
  },
  {
    name: "Denso Oil Filter — Toyota Land Cruiser / Hilux",
    shortDesc: "Genuine Denso oil filter. Fitment: Toyota 1KD-FTV, 2KD-FTV, 1GD-FTV, 1GR-FE engines.",
    description: "Denso high-quality oil filter with anti-drain back valve for Toyota Hilux, Land Cruiser 70/200 Series, Prado, Fortuner, HiAce engines. Ensures optimal filtration and engine protection between oil changes.",
    brand: "Denso", sku: "DEN-OF-TOY-1KD", price: 850, comparePrice: 1000, cost: 580,
    stock: 65, minStock: 15, unit: "piece", weight: 0.3,
    categoryId: CAT.filters, thumbnail: IMGS.oilFilter, images: IMGS.oilFilter,
    tags: tags("oil filter", "Toyota", "1KD-FTV", "2KD-FTV", "Hilux", "Land Cruiser", "Denso"),
    meta: WARRANTY_12,
  },
  {
    name: "Mann Oil Filter W712/75 — BMW / Mercedes / VW",
    shortDesc: "Premium German-made oil filter. Fits BMW E46/E90/E60 and Mercedes W203/W211.",
    description: "Mann-Filter W712/75 spin-on oil filter manufactured in Germany. High filtration efficiency ≥95% at 10 microns. Anti-drain back valve prevents dry starts. Compatible with: BMW 3-Series (E46/E90), 5-Series (E60), 1-Series (E87); Mercedes C-Class (W203), E-Class (W211).",
    brand: "Mann", sku: "MANN-W71275", price: 1200, comparePrice: 1450, cost: 820,
    stock: 38, minStock: 8, unit: "piece", weight: 0.28,
    categoryId: CAT.filters, thumbnail: IMGS.oilFilter, images: IMGS.oilFilter,
    tags: tags("oil filter", "BMW", "Mercedes", "VW", "Mann", "W712/75"),
    meta: WARRANTY_12,
  },
  // ── FILTERS ───────────────────────────────────────────────────────────────
  {
    name: "Mann Air Filter C2882 — Toyota Hilux 2KD / 1KD",
    shortDesc: "High-flow paper air filter. Fitment: Toyota Hilux D4D 2.5/3.0, HiAce 2KD-FTV/1KD-FTV.",
    description: "Mann-Filter C2882 air filter provides superior filtration for Toyota diesel engines. 99.9% dust filtration efficiency. Suitable for: Toyota Hilux 2.5D (2KD-FTV) 2001–2015, Hilux 3.0D (1KD-FTV) 2002–2015, HiAce 2.5D 2004–2013, Prado 3.0D 2002–2009.",
    brand: "Mann", sku: "MANN-C2882", price: 1400, comparePrice: 1650, cost: 950,
    stock: 42, minStock: 10, unit: "piece", weight: 0.35,
    categoryId: CAT.filters, thumbnail: IMGS.airFilter, images: IMGS.airFilter,
    tags: tags("air filter", "Toyota", "Hilux", "2KD-FTV", "1KD-FTV", "Mann"),
    meta: WARRANTY_12,
  },
  {
    name: "Toyota Genuine Fuel Filter — Land Cruiser 200 / Prado 150",
    shortDesc: "OEM Toyota fuel filter for V8 and V6 diesel engines. Prevents injector damage.",
    description: "Toyota OEM fuel filter for Land Cruiser 200 Series (1VD-FTV V8), Prado 150 Series (1KD-FTV 3.0D), and Fortuner (1GD-FTV). Replaces part number 23390-0L041. Genuine Toyota part ensures optimal fuel flow and prevents costly injector damage.",
    brand: "Toyota OEM", sku: "TOY-FF-23390-0L041", price: 3200, comparePrice: 3800, cost: 2100,
    stock: 18, minStock: 5, unit: "piece", weight: 0.45,
    categoryId: CAT.fuel, thumbnail: IMGS.fuelPump, images: IMGS.fuelPump,
    tags: tags("fuel filter", "Toyota", "Land Cruiser", "Prado", "1VD-FTV", "OEM"),
    meta: WARRANTY_OEM,
  },
  // ── BRAKES ────────────────────────────────────────────────────────────────
  {
    name: "Brembo Brake Disc Pair — Front — Toyota Land Cruiser 200",
    shortDesc: "OE-quality front brake discs. Fits LC200 2007–2021. Sold as a pair.",
    description: "Brembo vented brake discs for Toyota Land Cruiser 200 Series. OE replacement quality with electrolytic zinc-plated coating for corrosion resistance. Diameter: 336mm. Thickness: 32mm. Replaces Toyota part 43512-60190 (left) and 43512-60191 (right).",
    brand: "Brembo", sku: "BRE-DDF-LC200-F", price: 18500, comparePrice: 22000, cost: 13000,
    stock: 8, minStock: 2, unit: "pair", weight: 12.4,
    categoryId: CAT.brakes, thumbnail: IMGS.brakeDisc, images: IMGS.brakeDisc,
    tags: tags("brake disc", "Land Cruiser", "LC200", "front", "Brembo", "vented"),
    meta: meta({ warranty: "18 months", warrantyType: "Manufacturer", condition: "new", specifications: { diameter: "336mm", thickness: "32mm", type: "Vented", plating: "Electrolytic Zinc" } }),
  },
  {
    name: "Akebono Brake Pads Front Set — Toyota Hilux / Fortuner",
    shortDesc: "Low-dust ceramic brake pads. Fitment: Hilux GGN/KUN 2005–2023, Fortuner 2015+.",
    description: "Akebono ProACT Ultra-Premium ceramic brake pads. Carbon-based ceramic formula delivers outstanding braking performance with minimal dust and noise. Suitable for: Toyota Hilux AN10/AN20/AN30, Fortuner AN50/AN60. Replaces Toyota part 04465-0K060.",
    brand: "Akebono", sku: "AKE-BP-HILUX-F", price: 5500, comparePrice: 6200, cost: 3800,
    stock: 22, minStock: 5, unit: "set", weight: 1.2,
    categoryId: CAT.brakes, thumbnail: IMGS.brakePad, images: IMGS.brakePad,
    tags: tags("brake pads", "ceramic", "Toyota", "Hilux", "Fortuner", "Akebono", "front"),
    meta: meta({ warranty: "12 months / 20,000 km", warrantyType: "Manufacturer", condition: "new", specifications: { type: "Ceramic", position: "Front", axle: "Both sides" } }),
  },
  {
    name: "EBC Greenstuff Brake Pads Rear — Nissan Navara D40",
    shortDesc: "EBC Greenstuff road and dual-purpose brake pads. Fits Nissan Navara D40 2005–2015.",
    description: "EBC Brakes Greenstuff performance brake pads for road and light 4x4 off-road use. Low dust formula with superior brake performance. Suitable for: Nissan Navara D40 2.5 dCi / 4.0 V6 2005–2015. Replaces Nissan part D4060-EA285.",
    brand: "EBC", sku: "EBC-GS-D40-R", price: 6800, comparePrice: 7500, cost: 4500,
    stock: 14, minStock: 4, unit: "set", weight: 1.0,
    categoryId: CAT.brakes, thumbnail: IMGS.brakePad, images: IMGS.brakePad,
    tags: tags("brake pads", "EBC", "Nissan", "Navara", "D40", "rear", "Greenstuff"),
    meta: WARRANTY_12,
  },
  // ── SUSPENSION ────────────────────────────────────────────────────────────
  {
    name: "KYB Excel-G Shock Absorber — Front — Toyota Hilux",
    shortDesc: "OEM-quality twin-tube gas shock. Fits Toyota Hilux AN10/AN20/AN30 2005–2023.",
    description: "KYB Excel-G gas shocks restore the original ride and handling of your vehicle. Twin-tube construction, unitised design for easy installation. Fitted as original equipment by vehicle manufacturers. Part number: KYB-341269 (left) / KYB-341270 (right).",
    brand: "KYB", sku: "KYB-EG-HIL-F-PAIR", price: 14500, comparePrice: 16800, cost: 10000,
    stock: 10, minStock: 3, unit: "pair", weight: 6.2,
    categoryId: CAT.suspension, thumbnail: IMGS.shockAbsorber, images: IMGS.shockAbsorber,
    tags: tags("shock absorber", "KYB", "Toyota", "Hilux", "front", "Excel-G"),
    meta: meta({ warranty: "24 months / 50,000 km", warrantyType: "Manufacturer", condition: "new", specifications: { position: "Front", type: "Gas Twin Tube", strokeLength: "180mm" } }),
  },
  {
    name: "Moog Ball Joint Front Lower — Toyota Land Cruiser 80/100",
    shortDesc: "Premium heavy-duty ball joint. Fits LC80 1990–1997 and LC100 1998–2007.",
    description: "Moog Problem Solver ball joint with modified design to correct original equipment deficiencies. Hardened steel ball stud for superior load-carrying capacity. Grease fitting for preventive maintenance. Fits: Land Cruiser 80 Series (FJ/HJ/HDJ80), Land Cruiser 100 Series (HDJ100/UZJ100).",
    brand: "Moog", sku: "MOOG-BJ-LC80-FL", price: 4200, comparePrice: 4800, cost: 2900,
    stock: 24, minStock: 6, unit: "piece", weight: 0.85,
    categoryId: CAT.suspension, thumbnail: IMGS.shockAbsorber, images: IMGS.shockAbsorber,
    tags: tags("ball joint", "Moog", "Toyota", "Land Cruiser", "LC80", "LC100", "front lower"),
    meta: WARRANTY_12,
  },
  // ── ELECTRICAL ────────────────────────────────────────────────────────────
  {
    name: "Bosch Alternator 14V 140A — Toyota 1KD/2KD Hilux HiAce",
    shortDesc: "Remanufactured Bosch alternator. Fits Hilux 2.5/3.0D 2005–2015, HiAce 2.5D.",
    description: "Bosch remanufactured alternator built to OE standards. 140A output. Voltage regulator included. Replaces Toyota 27060-0L010. Fits: Toyota Hilux KUN16/KUN26 (2KD-FTV 2.5D), Hilux KUN15/KUN25 (3.0D), HiAce KDH200 (2KD-FTV). Ready-to-install with all mounting hardware.",
    brand: "Bosch", sku: "BSH-ALT-TOY-1KD-140A", price: 28500, comparePrice: 35000, cost: 20000,
    stock: 5, minStock: 2, unit: "piece", weight: 5.8,
    categoryId: CAT.electrical, thumbnail: IMGS.alternator, images: IMGS.alternator,
    tags: tags("alternator", "Bosch", "Toyota", "1KD-FTV", "2KD-FTV", "Hilux", "HiAce", "140A"),
    meta: meta({ warranty: "12 months", warrantyType: "Manufacturer", condition: "remanufactured", returnDays: 7, specifications: { voltage: "14V", amperage: "140A", type: "Remanufactured" } }),
  },
  {
    name: "Valeo Starter Motor — Toyota 1GD-FTV Hilux / Land Cruiser",
    shortDesc: "New Valeo starter motor 12V 2.0kW. Fits Toyota 1GD-FTV and 2GD-FTV engines.",
    description: "Valeo new starter motor for Toyota Hilux and Land Cruiser with 1GD-FTV/2GD-FTV engines (GR-Series 2015+). 12V, 2.0kW power output. Comes with mounting hardware. Replaces Toyota part 28100-0L021. Fits: Hilux AN120/AN130 (2015+), Fortuner AN160 (2016+), Land Cruiser 300 (2021+).",
    brand: "Valeo", sku: "VAL-SM-1GD-2KW", price: 18000, comparePrice: 21000, cost: 13000,
    stock: 7, minStock: 2, unit: "piece", weight: 3.2,
    categoryId: CAT.electrical, thumbnail: IMGS.alternator, images: IMGS.alternator,
    tags: tags("starter motor", "Valeo", "Toyota", "1GD-FTV", "2GD-FTV", "Hilux", "Fortuner"),
    meta: WARRANTY_12,
  },
  {
    name: "Hella LED Headlight Pair — Universal H4 DRL 55W",
    shortDesc: "DOT-approved LED headlights with built-in DRL. Universal H4 connector. 6000K white.",
    description: "Hella H4 LED headlight bulbs with LED positioning light (DRL). High beam 55W, Low beam 35W. Colour temperature: 6000K pure white. IP68 waterproof rating. Lifespan: 30,000 hours. Plug-and-play H4 connector fits most Toyota, Nissan, Mitsubishi, Subaru, Land Rover models.",
    brand: "Hella", sku: "HELLA-LED-H4-55W-PAIR", price: 12500, comparePrice: 14500, cost: 8500,
    stock: 16, minStock: 4, unit: "pair", weight: 0.8,
    categoryId: CAT.electrical, thumbnail: IMGS.headlight, images: IMGS.headlight,
    tags: tags("headlight", "LED", "H4", "Hella", "DRL", "6000K", "55W"),
    meta: meta({ warranty: "24 months", warrantyType: "Manufacturer", condition: "new", specifications: { voltage: "12V", power: "55W High / 35W Low", colorTemp: "6000K", rating: "IP68", lifespan: "30,000 hours", connector: "H4" } }),
  },
  {
    name: "Bosch S5 Car Battery 70Ah 640A — DIN65",
    shortDesc: "Calcium-calcium maintenance-free battery. Fits most Asian & European cars up to 2.5L.",
    description: "Bosch S5 Silver calcium-calcium battery with PowerFrame technology for maximum active materials. Leak-proof, maintenance-free, vibration-resistant. Rated 70Ah / 640A CCA (EN). Dimensions: L278 × W175 × H190mm. Fits: Toyota, Nissan, Mitsubishi, Hyundai, Kia, Mazda (most models with 2.0–2.5L engines).",
    brand: "Bosch", sku: "BSH-S5-70AH-640A", price: 15500, comparePrice: 17500, cost: 11000,
    stock: 12, minStock: 3, unit: "piece", weight: 18.0,
    categoryId: CAT.batteries, thumbnail: IMGS.battery, images: IMGS.battery,
    tags: tags("battery", "Bosch", "70Ah", "DIN65", "maintenance-free", "calcium"),
    meta: meta({ warranty: "24 months", warrantyType: "Manufacturer", condition: "new", returnDays: 7, specifications: { capacity: "70Ah", cca: "640A (EN)", dimensions: "278×175×190mm", type: "Calcium-Calcium", polarity: "R+" } }),
  },
  // ── COOLING SYSTEM ────────────────────────────────────────────────────────
  {
    name: "Aisin Water Pump — Toyota 1KD-FTV 3.0D / Prado / HiAce",
    shortDesc: "Genuine Aisin water pump with gasket. Fits Toyota 1KD-FTV all applications.",
    description: "Aisin original-quality water pump for Toyota 1KD-FTV 3.0 diesel engine. Impeller: aluminium alloy. Includes mounting gasket. Replaces Toyota 16100-09800. Fits: Land Cruiser Prado 150/120 (3.0D), HiLux (3.0D), HiAce (3.0D), Fortuner (3.0D), L200/Pajero Sport with 1KD-FTV engine.",
    brand: "Aisin", sku: "AISIN-WP-1KD", price: 8500, comparePrice: 10000, cost: 5800,
    stock: 14, minStock: 4, unit: "piece", weight: 1.8,
    categoryId: CAT.cooling, thumbnail: IMGS.waterPump, images: IMGS.waterPump,
    tags: tags("water pump", "Aisin", "Toyota", "1KD-FTV", "Prado", "HiAce", "3.0D"),
    meta: WARRANTY_12,
  },
  {
    name: "KOYO Radiator — Toyota Land Cruiser 200 V8 Diesel 4.5D",
    shortDesc: "Premium aluminium core radiator. Fits LC200 1VD-FTV V8 2007–2021.",
    description: "KOYO aluminium radiator for Toyota Land Cruiser 200 Series with 1VD-FTV 4.5L V8 twin-turbo diesel engine. All-aluminium construction for superior heat dissipation. AT/MT: Automatic transmission with oil cooler port. Replaces Toyota 16400-51060. Direct OEM fitment.",
    brand: "KOYO", sku: "KOYO-RAD-LC200-V8", price: 42000, comparePrice: 52000, cost: 30000,
    stock: 4, minStock: 1, unit: "piece", weight: 8.5,
    categoryId: CAT.cooling, thumbnail: IMGS.radiator, images: IMGS.radiator,
    tags: tags("radiator", "KOYO", "Toyota", "Land Cruiser", "1VD-FTV", "V8", "aluminium"),
    meta: meta({ warranty: "18 months", warrantyType: "Manufacturer", condition: "new", specifications: { material: "Full Aluminium", transmission: "Automatic (with oil cooler)", core: "52mm" } }),
  },
  // ── SPARK PLUGS ───────────────────────────────────────────────────────────
  {
    name: "Bosch Super Plus Spark Plug — Nissan / Mitsubishi / Subaru Set×4",
    shortDesc: "Copper core spark plugs with nickel centre electrode. Set of 4. F6DTC equivalent.",
    description: "Bosch Super Plus conventional copper core spark plugs. Ribless insulator design prevents flashover. Double-copper centre electrode for reliable starting. Compatible with: Nissan Navara D40 (VQ40DE V6), Mitsubishi L200 (4D56 diesel), Subaru Forester (EJ20). OEM-equivalent WR7DC+.",
    brand: "Bosch", sku: "BSH-SP-WR7DC-X4", price: 3200, comparePrice: 3800, cost: 2200,
    stock: 30, minStock: 8, unit: "set", weight: 0.4,
    categoryId: CAT.sparkPlugs, thumbnail: IMGS.sparkPlug, images: IMGS.sparkPlug,
    tags: tags("spark plugs", "Bosch", "set of 4", "Nissan", "Mitsubishi", "copper"),
    meta: WARRANTY_6,
  },
  // ── TRANSMISSION ──────────────────────────────────────────────────────────
  {
    name: "Valeo Clutch Kit (3-piece) — Toyota Hilux AN10/AN20 2.5D",
    shortDesc: "Complete 3-piece clutch kit: disc, pressure plate, release bearing. Hilux 2KD-FTV.",
    description: "Valeo OE-quality 3-piece clutch kit for Toyota Hilux 2.5D (2KD-FTV) 2005–2015. Includes: clutch disc (240mm), pressure plate, and release bearing. Organic friction material. Torque capacity: 360Nm. Replaces Toyota 31250-71120 / 31210-71090. Compatible with AN10/AN20/AN30 Hilux with 2WD and 4WD.",
    brand: "Valeo", sku: "VAL-CK-HIL-2KD-240", price: 24500, comparePrice: 28000, cost: 17000,
    stock: 6, minStock: 2, unit: "kit", weight: 6.8,
    categoryId: CAT.transmission, thumbnail: IMGS.clutch, images: IMGS.clutch,
    tags: tags("clutch kit", "Valeo", "Toyota", "Hilux", "2KD-FTV", "2.5D", "240mm"),
    meta: meta({ warranty: "12 months / 30,000 km", warrantyType: "Manufacturer", condition: "new", specifications: { clutchDiameter: "240mm", pieces: "3-piece kit", frictionMaterial: "Organic", torque: "360Nm" } }),
  },
  // ── BELTS & HOSES ─────────────────────────────────────────────────────────
  {
    name: "Gates Serpentine Belt — BMW 3-Series E46 / 5-Series E39",
    shortDesc: "OEM-spec poly-V belt. Fits BMW E46 316i/318i/320i and E39 520i/523i/528i.",
    description: "Gates OEM serpentine (poly-V) belt for BMW 6-cylinder engines. EPDM rubber compound for long service life. Replaces Gates K060791. Fits: BMW 316i/318i/320i (E46 M43/M52/M54), 520i/523i/528i (E39 M52/M54). Length: 2010mm, 6 ribs.",
    brand: "Gates", sku: "GATES-K060791-BMW", price: 2800, comparePrice: 3200, cost: 1900,
    stock: 28, minStock: 6, unit: "piece", weight: 0.3,
    categoryId: CAT.belts, thumbnail: IMGS.timing, images: IMGS.timing,
    tags: tags("serpentine belt", "Gates", "BMW", "E46", "E39", "poly-V"),
    meta: WARRANTY_12,
  },
  // ── TYRES ─────────────────────────────────────────────────────────────────
  {
    name: "Bridgestone Dueler A/T 001 — 265/65R17 — All-Terrain",
    shortDesc: "On/off-road all-terrain tyre. Ideal for Hilux, Prado, Fortuner, Navara 17-inch rims.",
    description: "Bridgestone Dueler A/T 001 all-terrain tyre for SUV and 4×4 pickups. Aggressive tread pattern for off-road traction with low on-road noise. Load index: 112S. Speed rating: S (180km/h). Fits: Toyota Hilux, Fortuner, Prado 150, Nissan Navara D40/D23, Mitsubishi L200.",
    brand: "Bridgestone", sku: "BRG-DAT001-26565R17", price: 21500, comparePrice: 24000, cost: 16000,
    stock: 20, minStock: 5, unit: "piece", weight: 14.5,
    categoryId: CAT.tyres, thumbnail: IMGS.tyres, images: IMGS.tyres,
    tags: tags("tyre", "265/65R17", "all-terrain", "Bridgestone", "Dueler", "4x4", "SUV"),
    meta: meta({ warranty: "5 year manufacturer defect", condition: "new", specifications: { size: "265/65R17", loadIndex: "112S", speedRating: "S (180km/h)", type: "All-Terrain" } }),
  },
  {
    name: "Michelin LTX Force — 245/70R16 — Highway Terrain",
    shortDesc: "Premium highway terrain tyre. Long-lasting compound. Hilux, Navara, L200, Ranger.",
    description: "Michelin LTX Force highway terrain tyre engineered for light trucks and SUVs. Even Tread Wear technology for extended mileage. Low rolling resistance saves fuel. Fits: Toyota Hilux AN120/AN130, Nissan Navara D23, Mitsubishi L200, Ford Ranger T6/T7 on 16-inch rims.",
    brand: "Michelin", sku: "MCH-LTXF-24570R16", price: 19800, comparePrice: 22000, cost: 14500,
    stock: 24, minStock: 6, unit: "piece", weight: 12.0,
    categoryId: CAT.tyres, thumbnail: IMGS.tyres, images: IMGS.tyres,
    tags: tags("tyre", "245/70R16", "highway", "Michelin", "LTX Force", "pickup", "long-life"),
    meta: meta({ warranty: "5 year manufacturer defect", condition: "new", specifications: { size: "245/70R16", loadIndex: "111S", speedRating: "S (180km/h)", type: "Highway Terrain" } }),
  },
  // ── EXHAUST ───────────────────────────────────────────────────────────────
  {
    name: "Bosal Rear Exhaust Silencer — Toyota Hilux 2.5D 2005–2015",
    shortDesc: "Direct-fit rear muffler. Exact OEM spec. Fits Hilux KUN15/KUN16/KUN25/KUN26.",
    description: "Bosal stainless steel rear exhaust silencer for Toyota Hilux 2.5D (2KD-FTV) 2005–2015. Aluminised steel construction for extended service life. Complete with clamps and seals. Replaces Toyota part 17430-0L040. Fits all 2WD and 4WD models: KUN15, KUN16, KUN25, KUN26.",
    brand: "Bosal", sku: "BSL-EX-HIL-2KD-R", price: 8800, comparePrice: 10500, cost: 6200,
    stock: 9, minStock: 3, unit: "piece", weight: 4.2,
    categoryId: CAT.exhaust, thumbnail: IMGS.exhaustPipe, images: IMGS.exhaustPipe,
    tags: tags("exhaust", "silencer", "muffler", "Toyota", "Hilux", "2KD-FTV", "Bosal"),
    meta: WARRANTY_12,
  },
  // ── AC ───────────────────────────────────────────────────────────────────
  {
    name: "Denso AC Compressor — Toyota Land Cruiser Prado 150 / 3.0D",
    shortDesc: "Remanufactured Denso AC compressor. Fits Prado 150 1KD-FTV diesel 2009–2022.",
    description: "Denso remanufactured AC compressor for Toyota Land Cruiser Prado 150 Series 1KD-FTV 3.0 diesel. Includes: compressor, O-rings, receiver drier. Replaces Denso part 471-1569. Pre-charged with PAG46 oil. Ready to install — no workshop adjustment needed.",
    brand: "Denso", sku: "DEN-AC-PRADO150-1KD", price: 38500, comparePrice: 45000, cost: 27000,
    stock: 3, minStock: 1, unit: "piece", weight: 7.5,
    categoryId: CAT.accessories, thumbnail: IMGS.acComp, images: IMGS.acComp,
    tags: tags("AC compressor", "Denso", "Toyota", "Prado 150", "1KD-FTV", "air conditioning"),
    meta: meta({ warranty: "18 months", warrantyType: "Manufacturer", condition: "remanufactured", returnDays: 7, specifications: { type: "Fixed displacement", oil: "PAG46 (pre-charged)", replaces: "471-1569" } }),
  },
  // ── WIPERS ───────────────────────────────────────────────────────────────
  {
    name: "Bosch Aerotwin Wiper Set — 24\"+18\" — BMW / Mercedes / Audi",
    shortDesc: "Flat blade aerotwin wiper set. Fits BMW 3/5 Series, Mercedes C/E Class, Audi A4.",
    description: "Bosch Aerotwin flat wiper blades with patented beam technology for an even contact pressure across the full length of the blade. Twin pack 24\"+18\". Frameless design eliminates clogging in harsh weather. Compatible with: BMW 3/5 Series (E90/F30/E60), Mercedes C-Class (W204/W205), E-Class (W212), Audi A4 (B8/B9).",
    brand: "Bosch", sku: "BSH-AERO-24-18-TWIN", price: 3800, comparePrice: 4500, cost: 2600,
    stock: 35, minStock: 8, unit: "set", weight: 0.5,
    categoryId: CAT.wipers, thumbnail: IMGS.wipers, images: IMGS.wipers,
    tags: tags("wipers", "Bosch", "Aerotwin", "BMW", "Mercedes", "flat blade", "24 18"),
    meta: WARRANTY_6,
  },
  // ── BODY ─────────────────────────────────────────────────────────────────
  {
    name: "Front Bumper Guard / Bullbar — Steel — Nissan Navara D23",
    shortDesc: "Heavy-duty steel bullbar with integrated LED light bar slot. Navara NP300 2014+.",
    description: "Heavy-duty 3mm mild steel bullbar for Nissan Navara D23 (NP300) 2014 onward. Powder-coated black finish. Integrated slimline LED light bar slot (light bar not included). Winch-ready mounting plate (up to 9500lb). Requires professional installation. ADR compliant design.",
    brand: "ARB", sku: "ARB-BB-NAVARA-D23", price: 78000, comparePrice: 92000, cost: 58000,
    stock: 3, minStock: 1, unit: "piece", weight: 28.0,
    categoryId: CAT.body, thumbnail: IMGS.bumper, images: IMGS.bumper,
    tags: tags("bullbar", "bumper guard", "ARB", "Nissan", "Navara", "D23", "NP300", "steel", "4x4"),
    meta: meta({ warranty: "36 months", warrantyType: "Manufacturer", condition: "new", specifications: { material: "3mm Mild Steel", finish: "Powder Coat Black", winch: "Up to 9500lb capacity", LED: "Compatible (bar not included)" } }),
  },
]

async function main() {
  console.log("🌱 Seeding marketplace products…")

  // Update existing products with images (first 4 which had no thumbnail)
  await db.update(ecProducts).set({
    thumbnail: IMGS.engineOil,
    images: imgs(IMGS.engineOil),
    shortDesc: "Premium engine oil for high-performance diesel and petrol engines.",
    meta: meta({ warranty: "N/A — consumable", condition: "new", specifications: { type: "Semi-Synthetic" } }),
  }).where(eq(ecProducts.name, "Engine Oil 5W30 (1L)"))

  await db.update(ecProducts).set({
    thumbnail: IMGS.oilFilter, images: imgs(IMGS.oilFilter),
    shortDesc: "High-quality oil filter with anti-drain back valve for Toyota engines.",
    meta: WARRANTY_12,
  }).where(eq(ecProducts.name, "Oil Filter"))

  await db.update(ecProducts).set({
    thumbnail: IMGS.brakePad, images: imgs(IMGS.brakePad),
    shortDesc: "Premium ceramic brake pads with low dust and fade resistance.",
    meta: WARRANTY_12,
  }).where(eq(ecProducts.name, "Brake Pads (Front)"))

  await db.update(ecProducts).set({
    thumbnail: IMGS.airFilter, images: imgs(IMGS.airFilter),
    shortDesc: "High-flow paper air filter for improved engine breathing and performance.",
    meta: WARRANTY_12,
  }).where(eq(ecProducts.name, "Air Filter"))

  // Insert new products
  let inserted = 0
  for (const p of PRODUCTS) {
    const s = slug(p.name)
    await db.insert(ecProducts).values({
      companyId:    COMPANY_ID,
      categoryId:   p.categoryId,
      type:         "product",
      productType:  "spare_part",
      name:         p.name,
      slug:         s,
      description:  p.description,
      shortDesc:    p.shortDesc,
      sku:          p.sku,
      brand:        p.brand,
      price:        p.price,
      comparePrice: p.comparePrice ?? null,
      cost:         p.cost,
      stock:        p.stock,
      minStock:     p.minStock,
      unit:         p.unit as string,
      weight:       p.weight ?? null,
      thumbnail:    p.thumbnail,
      images:       p.images,
      tags:         p.tags,
      meta:         p.meta,
      status:       "active",
      isFeatured:   false,
    })
    inserted++
  }

  console.log(`✅ Done — ${inserted} products inserted, existing products updated.`)
}

main().catch(e => { console.error(e); process.exit(1) })
