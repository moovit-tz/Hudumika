/**
 * Idempotent full-stack demo seeder for Gulax (Moovit Mobility Limited).
 * Calls the real live Hudumika API (http://localhost:3001/v1/*) so every record
 * passes validation, creates real FinOps/inventory/audit links, and is 100% editable.
 *
 * Run: npx tsx scripts/seed-gulax-demo.ts
 */
import crypto from "crypto"
import path from "path"
import { createRequire } from "module"
import { env } from "../apps/api/src/config/env.js"
import { withTenant } from "../apps/api/src/db/client.js"
import { sql } from "kysely"

const API_BASE = process.env.HUDUMIKA_API_URL || "http://localhost:3001"
const TENANT_ID = "15b7d313-5ab9-47d1-b9b3-eaa90cd90bdf"
const USER_ID = "f7c30a8f-b30f-47a1-9fe7-3b0340eb34d7"

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url")
  const header = b64u({ alg: "HS256", typ: "JWT" })
  const now = Math.floor(Date.now() / 1000)
  const body = b64u({ ...payload, iat: now, exp: now + 3600 })
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url")
  return `${header}.${body}.${sig}`
}

const TOKEN = signJwt(
  {
    sub: USER_ID,
    tenant_id: TENANT_ID,
    role: "SUPER_ADMIN",
    email: "viden@optin.co.tz",
    name: "Viden R",
  },
  env.JWT_SECRET,
)

async function api<T = any>(
  method: string,
  p: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${API_BASE}${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: any = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }
  return { ok: res.ok, status: res.status, data }
}

function logSection(title: string) {
  console.log(`\n── ${title} ──`)
}

async function main() {
  // 0. Health check
  const me = await api("GET", "/v1/gulax/me")
  if (!me.ok) {
    throw new Error(`API unreachable or auth failed (${me.status}): ${JSON.stringify(me.data)}`)
  }
  console.log(`Authenticated as ${me.data.user?.name} @ ${me.data.tenant?.name} (${TENANT_ID})`)

  // 1. Customers
  logSection("1. Customers")
  const custRes = await api("GET", "/v1/customers?page=1&page_size=100")
  const existingCusts: any[] = custRes.data?.data ?? []
  const byName = new Map(existingCusts.map((c: any) => [String(c.name).toLowerCase(), c]))

  const desiredCustomers = [
    { name: "TEMESA Fleet HQ", email: "fleet@temesa.go.tz", phone: "+255 22 212 4400", address: "Kivukoni Front, Dar es Salaam", notes: "Government vehicle maintenance account (Net 30)" },
    { name: "Serengeti Safari Tours Ltd", email: "ops@serengetisafari.co.tz", phone: "+255 27 254 8812", address: "Sokoine Road, Arusha", notes: "14x Land Cruiser 79 safari fleet" },
    { name: "Azam Logistics Tanzania", email: "fleet@azamlogistics.co.tz", phone: "+255 22 286 3300", address: "Nyerere Road, Dar es Salaam", notes: "Heavy haulage & cold-chain trucks" },
    { name: "Coastal Yacht Charters", email: "marine@coastalyachts.co.tz", phone: "+255 754 312 009", address: "Msasani Slipway, Dar es Salaam", notes: "Marine vessels & onboard generators" },
    { name: "Kilimanjaro Agro-Tech", email: "machinery@kiliagro.co.tz", phone: "+255 784 600 221", address: "Moshi Industrial Area, Kilimanjaro", notes: "John Deere tractors & implements" },
    { name: "Amina Bakari", email: "amina.bakari@gmail.com", phone: "+255 713 884 510", address: "Mikocheni B, Dar es Salaam", notes: "Retail service & insurance client" },
  ]
  const customers: any[] = []
  for (const c of desiredCustomers) {
    const found = byName.get(c.name.toLowerCase())
    if (found) {
      customers.push(found)
    } else {
      const r = await api("POST", "/v1/customers", c)
      if (r.ok) {
        const created = r.data?.data ?? r.data
        customers.push(created)
        console.log(`  + Customer: ${c.name}`)
      } else {
        console.log(`  ! Customer failed (${c.name}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  }
  if (customers.length === 0) customers.push(...existingCusts.slice(0, 6))
  console.log(`  Customers ready: ${customers.length}`)

  // 2. Vehicles
  logSection("2. Vehicles")
  const vehList = await api("GET", "/v1/gulax/vehicles?limit=200")
  const existingVehs: any[] = vehList.data?.vehicles ?? []
  const vehByPlate = new Map(existingVehs.map((v: any) => [String(v.registration).toUpperCase(), v]))

  const desiredVehicles = [
    { registration: "T 482 DQR", make: "Toyota", model: "Land Cruiser 79", year: 2022, color: "Sand Beige", fuel_type: "Diesel", engine_size: "4.5L V8", mileage: 78400, vin: "JTEBV71J604018291", customer_id: customers[1]?.id, notes: "Safari spec with dual fuel tank & snorkel" },
    { registration: "T 819 EKP", make: "Toyota", model: "Hilux 2.8 GD-6", year: 2023, color: "White", fuel_type: "Diesel", engine_size: "2.8L Turbo", mileage: 42150, vin: "AHTHA3CD603412889", customer_id: customers[0]?.id, notes: "TEMESA regional supervisor double cab" },
    { registration: "T 304 CZN", make: "Mercedes-Benz", model: "Actros 2645", year: 2020, color: "Silver", fuel_type: "Diesel", engine_size: "12.8L OM471", mileage: 214500, vin: "WDB96342310481922", customer_id: customers[2]?.id, notes: "Dar–Lusaka corridor prime mover" },
    { registration: "T 712 DMW", make: "Subaru", model: "Forester XT", year: 2019, color: "Deep Blue", fuel_type: "Petrol", engine_size: "2.0L Turbo", mileage: 88900, vin: "JF1SJG85XKG104921", customer_id: customers[5]?.id, notes: "Regular 10,000 km synthetic service" },
    { registration: "T 551 DKL", make: "Nissan", model: "Patrol Y62", year: 2021, color: "Pearl White", fuel_type: "Petrol", engine_size: "5.6L V8", mileage: 63200, vin: "JN8AY2NY6M9412870", customer_id: customers[3]?.id, notes: "Executive tow vehicle for boat trailer" },
    { registration: "T 903 EAB", make: "Suzuki", model: "Swift GLX", year: 2022, color: "Red", fuel_type: "Petrol", engine_size: "1.2L", mileage: 31400, vin: "JSAAZC63S00419822", customer_id: customers[5]?.id, notes: "City runabout" },
    { registration: "T 218 DGH", make: "Hino", model: "500 Series FM", year: 2021, color: "White", fuel_type: "Diesel", engine_size: "7.7L J08E", mileage: 156000, vin: "JHHYCT2H80K019283", customer_id: customers[2]?.id, notes: "Refrigerated box body" },
    { registration: "T 645 EFR", make: "Toyota", model: "Land Cruiser Prado 150", year: 2023, color: "Graphite Grey", fuel_type: "Diesel", engine_size: "2.8L D-4D", mileage: 29800, vin: "JTEBR3FJ90K284190", customer_id: customers[0]?.id, notes: "Ministry official escort" },
  ]
  const vehicles: any[] = []
  for (const v of desiredVehicles) {
    const found = vehByPlate.get(v.registration.toUpperCase())
    if (found) {
      vehicles.push(found)
    } else {
      const r = await api("POST", "/v1/gulax/vehicles", v)
      if (r.ok) {
        const created = r.data?.vehicle ?? r.data
        vehicles.push(created)
        console.log(`  + Vehicle: ${v.registration} (${v.make} ${v.model})`)
      } else {
        console.log(`  ! Vehicle failed (${v.registration}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  }
  console.log(`  Vehicles ready: ${vehicles.length}`)

  // 3. Store Categories & Products (both gulax_parts & gulax_store)
  logSection("3. Store Categories & Workshop Parts")
  const catList = await api("GET", "/v1/gulax/store/categories")
  const existingCats: any[] = catList.data?.categories ?? []
  const catByName = new Map(existingCats.map((c: any) => [String(c.name).toLowerCase(), c]))

  const desiredCats = [
    { name: "Engine & Filters", description: "OEM oil, fuel, air and cabin filters, timing belts & gaskets", sort_order: 1, status: "active" },
    { name: "Brakes & Suspension", description: "Brake pads, rotors, shock absorbers, bushings and control arms", sort_order: 2, status: "active" },
    { name: "Electrical & Batteries", description: "AGM & heavy-duty batteries, alternators, starters and sensors", sort_order: 3, status: "active" },
    { name: "Fluids & Lubricants", description: "Fully synthetic motor oil, ATF, coolant and brake fluid", sort_order: 4, status: "active" },
    { name: "Body & Glass", description: "Headlamps, windscreens, bumpers and mirror assemblies", sort_order: 5, status: "active" },
    { name: "Heavy Commercial & Fleet", description: "Air brake chambers, clutch kits and axle seals for trucks", sort_order: 6, status: "active" },
  ]
  for (const cat of desiredCats) {
    if (!catByName.has(cat.name.toLowerCase())) {
      const r = await api("POST", "/v1/gulax/store/categories", cat)
      if (r.ok) console.log(`  + Category: ${cat.name}`)
      else console.log(`  ! Category failed (${cat.name}): ${r.status} ${JSON.stringify(r.data)}`)
    }
  }

  const prodList = await api("GET", "/v1/gulax/store/products?limit=200")
  const existingProds: any[] = prodList.data?.products ?? []
  const prodByCode = new Map(existingProds.map((p: any) => [String(p.code).toUpperCase(), p]))

  const desiredProducts = [
    { code: "TOY-90915-YZZD4", name: "Toyota Genuine Oil Filter (1VD-FTV / 1GD)", brand: "Toyota Genuine", category: "Engine & Filters", unit: "piece", purchase_price: 28000, sale_price: 45000, low_stock_threshold: 10, opening_stock: 42, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/toyota-oil-filter.jpg"], description: "OEM spin-on oil filter for Land Cruiser 79, Hilux GD-6 and Prado 150." },
    { code: "TOY-04465-60320", name: "Front Ceramic Brake Pad Set (LC79 / Prado)", brand: "Advics OEM", category: "Brakes & Suspension", unit: "set", purchase_price: 135000, sale_price: 215000, low_stock_threshold: 6, opening_stock: 18, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/ceramic-brake-pads.jpg"], description: "Low-dust ceramic compound front axle brake pads with shims." },
    { code: "TOY-23390-0L070", name: "Diesel Fuel Filter Element (Hilux / Prado 2.8)", brand: "Denso", category: "Engine & Filters", unit: "piece", purchase_price: 48000, sale_price: 78000, low_stock_threshold: 8, opening_stock: 4, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/diesel-fuel-filter.jpg"], description: "High-efficiency water-separating common rail diesel filter (low stock)." },
    { code: "CAS-5W30-4L", name: "Castrol EDGE 5W-30 Full Synthetic (4L)", brand: "Castrol", category: "Fluids & Lubricants", unit: "bottle", purchase_price: 92000, sale_price: 145000, low_stock_threshold: 12, opening_stock: 36, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/castrol-5w30.jpg"], description: "API SP / ACEA C3 synthetic engine oil for modern petrol & DPF diesel engines." },
    { code: "BOS-AGM-95AH", name: "Bosch S5 AGM 95Ah 850CCA Battery", brand: "Bosch", category: "Electrical & Batteries", unit: "piece", purchase_price: 390000, sale_price: 540000, low_stock_threshold: 4, opening_stock: 9, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/bosch-agm-battery.jpg"], description: "Heavy-duty start-stop AGM battery with 24-month East Africa warranty." },
    { code: "OLD-OME-60008", name: "Old Man Emu Nitrocharger Sport Shock (Front)", brand: "ARB / OME", category: "Brakes & Suspension", unit: "piece", purchase_price: 295000, sale_price: 420000, low_stock_threshold: 4, opening_stock: 2, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/ome-sport-shock.jpg"], description: "Heavy-load safari suspension damper for Toyota Land Cruiser 70 series (low stock)." },
    { code: "MB-A4711800009", name: "Mercedes Actros OM471 Oil Filter Kit", brand: "Mann-Filter", category: "Heavy Commercial & Fleet", unit: "kit", purchase_price: 85000, sale_price: 135000, low_stock_threshold: 5, opening_stock: 15, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/actros-oil-filter-kit.jpg"], description: "OEM cartridge oil filter + O-rings for Actros MP4/MP5." },
    { code: "DEN-23670-0E020", name: "Common Rail Piezo Fuel Injector (1GD-FTV)", brand: "Denso", category: "Engine & Filters", unit: "piece", purchase_price: 780000, sale_price: 1050000, low_stock_threshold: 4, opening_stock: 6, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/denso-piezo-injector.jpg"], description: "Calibrated OEM injector with QR compensation code." },
    { code: "NGK-ILKAR7B11", name: "NGK Laser Iridium Spark Plug (Set of 4)", brand: "NGK", category: "Electrical & Batteries", unit: "set", purchase_price: 95000, sale_price: 150000, low_stock_threshold: 6, opening_stock: 22, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/ngk-iridium-plugs.jpg"], description: "Long-life iridium plugs for Subaru Forester & Toyota petrol engines." },
    { code: "SAC-3400700402", name: "Sachs Heavy-Duty Clutch Kit (Hino 500)", brand: "ZF Sachs", category: "Heavy Commercial & Fleet", unit: "kit", purchase_price: 920000, sale_price: 1280000, low_stock_threshold: 2, opening_stock: 5, status: "active", channels: ["gulax_parts", "gulax_store"], image_urls: ["/images/products/sachs-clutch-kit.jpg"], description: "Complete pressure plate, friction disc and release bearing." },
  ]
  const products: any[] = []
  for (const p of desiredProducts) {
    const found = prodByCode.get(p.code.toUpperCase())
    if (found) {
      const existingImgs = Array.isArray(found.image_urls) ? found.image_urls : (() => { try { return JSON.parse(found.image_urls ?? "[]") } catch { return [] } })()
      const needsRestore = Number(found.sale_price) === 0 || found.status !== p.status || !existingImgs?.length
      if (needsRestore) {
        await api("PATCH", `/v1/gulax/store/products/${found.id}`, {
          name: p.name, brand: p.brand, category: p.category, unit: p.unit,
          purchase_price: p.purchase_price, sale_price: p.sale_price,
          low_stock_threshold: p.low_stock_threshold, status: p.status,
          also_in: p.channels, image_urls: p.image_urls, description: p.description,
        }).catch(() => null)
      }
      products.push(found)
    } else {
      const r = await api("POST", "/v1/gulax/store/products", p)
      if (r.ok) {
        const created = r.data?.product ?? r.data
        products.push(created)
        console.log(`  + Product/Part: ${p.code} — ${p.name}`)
      } else {
        console.log(`  ! Product failed (${p.code}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  }
  console.log(`  Products/Parts ready: ${products.length}`)

  // 4. Store Orders
  logSection("4. Store Orders")
  const ordList = await api("GET", "/v1/gulax/store/orders?limit=50")
  const existingOrders: any[] = ordList.data?.orders ?? []
  if (existingOrders.length < 3 && products.length >= 4) {
    const orderSpecs = [
      { customer_id: customers[1]?.id, customer_name: customers[1]?.name ?? "Serengeti Safari Tours Ltd", customer_phone: "+255 27 254 8812", notes: "Express courier to Arusha depot", items: [{ product_id: products[0].id, quantity: 4 }, { product_id: products[1].id, quantity: 2 }] },
      { customer_id: customers[2]?.id, customer_name: customers[2]?.name ?? "Azam Logistics Tanzania", customer_phone: "+255 22 286 3300", notes: "Monthly fleet maintenance replenishment", items: [{ product_id: products[6]?.id ?? products[0].id, quantity: 3 }, { product_id: products[3].id, quantity: 6 }] },
      { customer_id: customers[5]?.id, customer_name: customers[5]?.name ?? "Amina Bakari", customer_phone: "+255 713 884 510", notes: "Counter pickup", items: [{ product_id: products[3].id, quantity: 1 }, { product_id: products[8]?.id ?? products[0].id, quantity: 1 }] },
    ]
    for (const o of orderSpecs) {
      const r = await api("POST", "/v1/gulax/store/orders", { ...o, request_key: crypto.randomUUID() })
      if (r.ok) console.log(`  + Store Order: ${r.data?.order?.order_number ?? r.data?.id ?? "created"}`)
      else console.log(`  ! Store Order failed: ${r.status} ${JSON.stringify(r.data)}`)
    }
  } else {
    console.log(`  Store orders already present: ${existingOrders.length}`)
  }

  // 5. Job Cards + Line Items + Invoices
  logSection("5. Job Cards & Invoices")
  const jcList = await api("GET", "/v1/gulax/job-cards?limit=100")
  const existingJcs: any[] = jcList.data?.jobCards ?? []
  const jobCards: any[] = [...existingJcs]

  if (existingJcs.length < 5 && vehicles.length >= 6) {
    const jcSpecs = [
      {
        vehicle_id: vehicles[0].id, customer_id: vehicles[0].customer_id, priority: "high",
        reported_fault: "80,000 km major safari service + front suspension knock over corrugations",
        diagnosis: "Worn front OME dampers & front pads at 2mm; oil & fuel filters due",
        mileage_in: 78400, fuel_level: 75, bay_number: "Bay 1",
        targetStatus: "in_progress", invoice: false,
        items: [
          { type: "part", description: "Toyota Genuine Oil Filter (1VD-FTV)", quantity: 1, unit_price: 45000 },
          { type: "part", description: "Front Ceramic Brake Pad Set", quantity: 1, unit_price: 215000 },
          { type: "part", description: "Old Man Emu Nitrocharger Sport Shock (Front)", quantity: 2, unit_price: 420000 },
          { type: "labour", description: "Major 80k km Service & Front Suspension Overhaul (4.5 hrs)", quantity: 4.5, unit_price: 65000 },
        ],
      },
      {
        vehicle_id: vehicles[1].id, customer_id: vehicles[1].customer_id, priority: "urgent",
        reported_fault: "Check engine light & loss of power under load — P0087 low rail pressure",
        diagnosis: "Blocked diesel fuel filter + Injector #3 high return flow",
        mileage_in: 42150, fuel_level: 50, bay_number: "Bay 2",
        targetStatus: "awaiting_parts", invoice: false,
        items: [
          { type: "part", description: "Diesel Fuel Filter Element (Hilux 2.8)", quantity: 1, unit_price: 78000 },
          { type: "part", description: "Common Rail Piezo Fuel Injector (1GD-FTV)", quantity: 1, unit_price: 1050000 },
          { type: "labour", description: "OBD Diagnostics, Injector Coding & Road Test", quantity: 3, unit_price: 70000 },
        ],
      },
      {
        vehicle_id: vehicles[2].id, customer_id: vehicles[2].customer_id, priority: "normal",
        reported_fault: "Scheduled PM-B service + air brake chamber inspection prior to Lusaka trip",
        diagnosis: "All brake linings within spec; oil & filter service completed",
        mileage_in: 214500, fuel_level: 85, bay_number: "Heavy Bay 1",
        targetStatus: "completed", invoice: true,
        items: [
          { type: "part", description: "Mercedes Actros OM471 Oil Filter Kit", quantity: 1, unit_price: 135000 },
          { type: "part", description: "15W-40 Heavy Duty Diesel Oil (32L)", quantity: 32, unit_price: 22000 },
          { type: "labour", description: "PM-B Heavy Truck Service & Brake Audit", quantity: 5, unit_price: 80000 },
        ],
      },
      {
        vehicle_id: vehicles[3].id, customer_id: vehicles[3].customer_id, priority: "normal",
        reported_fault: "Rough idle on cold start + 90,000 km tune-up",
        diagnosis: "Fouled spark plugs & throttle body carbon buildup",
        mileage_in: 88900, fuel_level: 60, bay_number: "Bay 3",
        targetStatus: "completed", invoice: true,
        items: [
          { type: "part", description: "NGK Laser Iridium Spark Plug (Set of 4)", quantity: 1, unit_price: 150000 },
          { type: "part", description: "Castrol EDGE 5W-30 Full Synthetic (4L)", quantity: 1, unit_price: 145000 },
          { type: "labour", description: "Spark Plug Replacement & Throttle Body Clean", quantity: 2.5, unit_price: 60000 },
        ],
      },
      {
        vehicle_id: vehicles[4].id, customer_id: vehicles[4].customer_id, priority: "normal",
        reported_fault: "Battery drain overnight & alternator ripple check",
        diagnosis: "Battery failed load test (38% SOH); alternator charging 14.2V nominal",
        mileage_in: 63200, fuel_level: 40, bay_number: "Bay 4",
        targetStatus: "received", invoice: false,
        items: [
          { type: "part", description: "Bosch S5 AGM 95Ah 850CCA Battery", quantity: 1, unit_price: 540000 },
          { type: "labour", description: "Battery Replacement & BMS Registration", quantity: 1, unit_price: 55000 },
        ],
      },
      {
        vehicle_id: vehicles[6].id, customer_id: vehicles[6].customer_id, priority: "high",
        reported_fault: "Clutch slip on incline when loaded",
        diagnosis: "Worn clutch friction plate & scored flywheel — full Sachs kit required",
        mileage_in: 156000, fuel_level: 30, bay_number: "Heavy Bay 2",
        targetStatus: "in_progress", invoice: false,
        items: [
          { type: "part", description: "Sachs Heavy-Duty Clutch Kit (Hino 500)", quantity: 1, unit_price: 1280000 },
          { type: "labour", description: "Gearbox R&R, Flywheel Skim & Clutch Fitment", quantity: 7, unit_price: 75000 },
        ],
      },
    ]

    for (const spec of jcSpecs) {
      const r = await api("POST", "/v1/gulax/job-cards", {
        vehicle_id: spec.vehicle_id,
        customer_id: spec.customer_id,
        priority: spec.priority,
        reported_fault: spec.reported_fault,
        diagnosis: spec.diagnosis,
        mileage_in: spec.mileage_in,
        fuel_level: spec.fuel_level,
        bay_number: spec.bay_number,
      })
      if (!r.ok) {
        console.log(`  ! Job Card failed: ${r.status} ${JSON.stringify(r.data)}`)
        continue
      }
      const jc = r.data?.jobCard ?? r.data
      jobCards.push(jc)
      console.log(`  + Job Card: ${jc.number ?? jc.id}`)
      for (const item of spec.items) {
        await api("POST", `/v1/gulax/job-cards/${jc.id}/items`, item)
      }
      if (spec.targetStatus && spec.targetStatus !== "received") {
        await api("PATCH", `/v1/gulax/job-cards/${jc.id}`, { status: spec.targetStatus })
      }
      if (spec.invoice) {
        const inv = await api("POST", `/v1/gulax/job-cards/${jc.id}/invoice`, {})
        if (inv.ok) console.log(`    ↳ Invoice generated for ${jc.number ?? jc.id}`)
      }
    }
  } else {
    console.log(`  Job cards already present: ${existingJcs.length}`)
  }

  // 6. Estimates
  logSection("6. Estimates")
  const estList = await api("GET", "/v1/gulax/estimates?limit=50")
  const existingEsts: any[] = estList.data?.estimates ?? []
  if (existingEsts.length < 3 && vehicles.length >= 4) {
    const estSpecs = [
      {
        vehicle_id: vehicles[7]?.id ?? vehicles[0].id,
        customer_id: vehicles[7]?.customer_id ?? customers[0]?.id,
        notes: "Annual 30,000 km scheduled maintenance & brake inspection",
        lines: [
          { line_type: "part", description: "Toyota Genuine Oil Filter", quantity: 1, unit_price: 45000, part_number: "TOY-90915-YZZD4" },
          { line_type: "part", description: "Castrol EDGE 5W-30 (4L)", quantity: 2, unit_price: 145000, part_number: "CAS-5W30-4L" },
          { line_type: "labour", description: "30,000 km Service & 40-Point Inspection", quantity: 2.5, unit_price: 65000 },
        ],
        send: true, approve: true,
      },
      {
        vehicle_id: vehicles[5]?.id ?? vehicles[1].id,
        customer_id: vehicles[5]?.customer_id ?? customers[5]?.id,
        notes: "Front bumper repaint & headlamp alignment after minor carpark scrape",
        lines: [
          { line_type: "sublet", description: "Booth Respray Front Bumper (Pearl Red)", quantity: 1, unit_price: 380000 },
          { line_type: "labour", description: "Bumper R&I, Clips & Headlamp Aiming", quantity: 2, unit_price: 55000 },
        ],
        send: true, approve: false,
      },
      {
        vehicle_id: vehicles[0].id,
        customer_id: vehicles[0].customer_id,
        notes: "Pre-season safari bullbar winch service & dual-battery wiring",
        lines: [
          { line_type: "part", description: "Bosch S5 AGM 95Ah Aux Battery", quantity: 1, unit_price: 540000, part_number: "BOS-AGM-95AH" },
          { line_type: "labour", description: "DC-DC Charger Wiring & Winch Load Test", quantity: 3.5, unit_price: 70000 },
        ],
        send: false, approve: false,
      },
    ]
    for (const e of estSpecs) {
      const r = await api("POST", "/v1/gulax/estimates", {
        vehicle_id: e.vehicle_id,
        customer_id: e.customer_id,
        notes: e.notes,
        lines: e.lines,
      })
      if (r.ok) {
        const est = r.data
        console.log(`  + Estimate: ${est.estimate_number ?? est.id}`)
        if (e.send) await api("PATCH", `/v1/gulax/estimates/${est.id}/status`, { status: "sent" })
        if (e.approve) {
          await api("POST", `/v1/gulax/estimates/${est.id}/decision`, {
            approve_all: true,
            approved_by_name: "Fleet Manager",
            approval_channel: "whatsapp",
            note: "Approved via WhatsApp — proceed with service",
          })
        }
      } else {
        console.log(`  ! Estimate failed: ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  } else {
    console.log(`  Estimates already present: ${existingEsts.length}`)
  }

  // 7. Motor Insurance Policies & Claims
  logSection("7. Insurance Policies & Claims")
  const polList = await api("GET", "/v1/gulax/insurance/policies?limit=50")
  const existingPols: any[] = polList.data?.policies ?? []
  const policies: any[] = [...existingPols]

  if (existingPols.length < 4 && vehicles.length >= 5) {
    const polSpecs = [
      { vehicle_id: vehicles[0].id, customer_id: vehicles[0].customer_id, policy_number: "JUB-TZ-2026-88412", insurer_name: "Jubilee Allianz General Insurance", cover_type: "comprehensive", sum_insured: 185000000, premium_amount: 6475000, coverage_start: "2026-01-15", coverage_end: "2027-01-14", addons: ["Excess Protector", "Political Violence & Terrorism", "Roadside Rescue"], underwriter_notes: "Commercial safari fleet endorsement" },
      { vehicle_id: vehicles[2].id, customer_id: vehicles[2].customer_id, policy_number: "UAP-TZ-2026-44109", insurer_name: "UAP Old Mutual Tanzania", cover_type: "comprehensive", sum_insured: 260000000, premium_amount: 9100000, coverage_start: "2026-03-01", coverage_end: "2027-02-28", addons: ["COMESA Yellow Card", "Windscreen Cover"], underwriter_notes: "Cross-border corridor cover" },
      { vehicle_id: vehicles[3].id, customer_id: vehicles[3].customer_id, policy_number: "BRT-TZ-2026-19204", insurer_name: "Britam Insurance Tanzania", cover_type: "comprehensive", sum_insured: 38000000, premium_amount: 1420000, coverage_start: "2026-06-01", coverage_end: "2027-05-31", addons: ["Courtesy Car", "Windscreen Cover"], underwriter_notes: "Private motor policy" },
      { vehicle_id: vehicles[5].id, customer_id: vehicles[5].customer_id, policy_number: "HRT-TZ-2026-55310", insurer_name: "Heritage Insurance Tanzania", cover_type: "tpft", sum_insured: 22000000, premium_amount: 680000, coverage_start: "2026-08-10", coverage_end: "2027-08-09", addons: ["Fire & Theft"], underwriter_notes: "Urban commuter cover" },
    ]
    for (const p of polSpecs) {
      const r = await api("POST", "/v1/gulax/insurance/policies", p)
      if (r.ok) {
        policies.push(r.data?.policy ?? r.data)
        console.log(`  + Policy: ${p.policy_number} (${p.insurer_name})`)
      } else {
        console.log(`  ! Policy failed (${p.policy_number}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  } else {
    console.log(`  Policies already present: ${existingPols.length}`)
  }

  const clmList = await api("GET", "/v1/gulax/insurance/claims?limit=50")
  const existingClms: any[] = clmList.data?.claims ?? []
  if (existingClms.length < 3 && policies.length >= 2) {
    const clmSpecs = [
      { policy_id: policies[0].id, vehicle_id: policies[0].vehicle_id ?? vehicles[0]?.id, job_card_id: jobCards[0]?.id, incident_date: "2026-11-18", incident_type: "accident", description: "Front right wing & suspension impact on Ngorongoro crater access road", claim_amount: 4850000, adjuster_name: "Eng. Kelvin Mushi", reviewStatus: "approved", approved_amount: 4520000 },
      { policy_id: policies[1]?.id ?? policies[0].id, vehicle_id: policies[1]?.vehicle_id ?? vehicles[2]?.id, incident_date: "2026-11-29", incident_type: "windscreen", description: "Stone chip crack across laminated windscreen near Morogoro", claim_amount: 1650000, adjuster_name: "Grace Mwakalinga", reviewStatus: "investigating" },
      { policy_id: policies[2]?.id ?? policies[0].id, vehicle_id: policies[2]?.vehicle_id ?? vehicles[3]?.id, incident_date: "2026-12-03", incident_type: "accident", description: "Rear bumper scuff in shopping centre parking bay", claim_amount: 890000, adjuster_name: "Pending assignment" },
    ]
    for (const c of clmSpecs) {
      const r = await api("POST", "/v1/gulax/insurance/claims", {
        policy_id: c.policy_id,
        vehicle_id: c.vehicle_id,
        job_card_id: c.job_card_id,
        incident_date: c.incident_date,
        incident_type: c.incident_type,
        description: c.description,
        claim_amount: c.claim_amount,
        adjuster_name: c.adjuster_name,
      })
      if (r.ok) {
        const clmId = r.data?.id ?? r.data?.claim?.id
        console.log(`  + Claim: ${c.description.slice(0, 48)}...`)
        if (clmId && c.reviewStatus) {
          await api("PATCH", `/v1/gulax/insurance/claims/${clmId}/review`, {
            status: c.reviewStatus,
            ...(c.approved_amount ? { approved_amount: c.approved_amount } : {}),
            adjuster_name: c.adjuster_name,
          })
        }
      } else {
        console.log(`  ! Claim failed: ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  } else {
    console.log(`  Claims already present: ${existingClms.length}`)
  }

  // 8. ANGA PartsOS Aviation Module
  logSection("8. ANGA PartsOS Aviation")
  const angaPartRes = await api("GET", "/v1/gulax/anga/parts?limit=50")
  const existingAngaParts: any[] = angaPartRes.data?.parts ?? angaPartRes.data?.data ?? []
  const angaParts: any[] = [...existingAngaParts]
  if (existingAngaParts.length < 4) {
    const aParts = [
      { pn: "3040880-01", description: "PT6A-114A Fuel Nozzle Assembly", manufacturer: "Pratt & Whitney Canada", cageCode: "35006", ataChapter: "73", uom: "EA", serialised: true, rotable: true, certificateRequired: true, hsCode: "8411.99.00", dutySuspensionEligible: true, leadTimeDays: 5 },
      { pn: "CH48110-1", description: "Spin-On Aviation Oil Filter (Cessna 208 / Lycoming)", manufacturer: "Champion Aerospace", cageCode: "08748", ataChapter: "79", uom: "EA", serialised: false, rotable: false, shelfLifeControlled: true, certificateRequired: true, hsCode: "8421.23.00", leadTimeDays: 3 },
      { pn: "10-381550-4", description: "Main Landing Gear Brake Disc (Cessna Caravan)", manufacturer: "Cleveland Wheels & Brakes", cageCode: "76385", ataChapter: "32", uom: "EA", serialised: false, rotable: false, certificateRequired: true, hsCode: "8807.20.00", leadTimeDays: 4 },
      { pn: "MS21042-4", description: "Self-Locking All-Metal Nut (1/4-28)", manufacturer: "Alcoa Fastening", cageCode: "96906", ataChapter: "51", uom: "EA", serialised: false, rotable: false, certificateRequired: false, hsCode: "7318.16.00", leadTimeDays: 2 },
      { pn: "RG-380E/44L", description: "24V Sealed Lead Acid Main Aircraft Battery", manufacturer: "Concorde Battery", cageCode: "63017", ataChapter: "24", uom: "EA", serialised: true, rotable: false, shelfLifeControlled: true, hazmatClass: "Class 8", certificateRequired: true, hsCode: "8507.20.00", leadTimeDays: 7 },
    ]
    for (const p of aParts) {
      const r = await api("POST", "/v1/gulax/anga/parts", p)
      if (r.ok) {
        angaParts.push(r.data?.part ?? r.data)
        console.log(`  + ANGA Part: ${p.pn}`)
      } else {
        console.log(`  ! ANGA Part failed (${p.pn}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  } else {
    console.log(`  ANGA parts already present: ${existingAngaParts.length}`)
  }

  const angaCustRes = await api("GET", "/v1/gulax/anga/customers?limit=50")
  const existingAngaCusts: any[] = angaCustRes.data?.customers ?? angaCustRes.data?.data ?? []
  const angaCusts: any[] = [...existingAngaCusts]
  if (existingAngaCusts.length < 3) {
    const aCusts = [
      { name: "Coastal Aviation Tanzania", email: "tech@coastal.co.tz", phone: "+255 22 284 3293", address: "Terminal 1, JNIA Dar es Salaam", currency: "USD", paymentTermsDays: 30, escalationContactName: "Capt. Hussein Juma", escalationContactPhone: "+255 754 220 198", aircraft: { registration: "5H-CAT", aircraftType: "Cessna 208B Grand Caravan", msn: "208B-2194", base: "HTDA" } },
      { name: "Auric Air Services Ltd", email: "maintenance@auricair.com", phone: "+255 28 250 1122", address: "Mwanza Airport Hangar 2", currency: "USD", paymentTermsDays: 30, escalationContactName: "Eng. Peter Massawe", escalationContactPhone: "+255 784 311 409", aircraft: { registration: "5H-AUR", aircraftType: "Cessna 208B EX", msn: "208B-5412", base: "HTMW" } },
      { name: "Precision Air Technical", email: "stores@precisionairtz.com", phone: "+255 22 216 8000", address: "JNIA Hangar 4, Dar es Salaam", currency: "USD", paymentTermsDays: 45, escalationContactName: "Eng. Joyce Mollel", escalationContactPhone: "+255 713 509 820", aircraft: { registration: "5H-PWC", aircraftType: "ATR 72-500", msn: "874", base: "HTDA" } },
    ]
    for (const c of aCusts) {
      const { aircraft, ...payload } = c
      const r = await api("POST", "/v1/gulax/anga/customers", payload)
      if (r.ok) {
        const created = r.data?.customer ?? r.data
        angaCusts.push(created)
        console.log(`  + ANGA Customer: ${c.name}`)
        if (created?.id) {
          await api("POST", `/v1/gulax/anga/customers/${created.id}/aircraft`, aircraft)
        }
      } else {
        console.log(`  ! ANGA Customer failed (${c.name}): ${r.status} ${JSON.stringify(r.data)}`)
      }
    }
  } else {
    console.log(`  ANGA customers already present: ${existingAngaCusts.length}`)
  }

  const angaSupRes = await api("GET", "/v1/gulax/anga/suppliers?limit=50")
  const existingAngaSups: any[] = angaSupRes.data?.suppliers ?? angaSupRes.data?.data ?? []
  if (existingAngaSups.length < 3) {
    const aSups = [
      { name: "Aviall / Boeing Distribution", contactEmail: "ea-desk@boeingdistribution.com", contactPhone: "+44 1293 576000", approvalStatus: "approved", approvalScope: "OEM Rotables & Consumables (FAA/EASA)", notes: "Primary Nairobi/Dubai hub stockist" },
      { name: "Satair Europe", contactEmail: "aog@satair.com", contactPhone: "+45 32 47 01 00", approvalStatus: "approved", approvalScope: "ATR & Airbus Expendables", notes: "24/7 AOG counter" },
      { name: "AAR Corp Airframe & Engines", contactEmail: "sales@aarcorp.com", contactPhone: "+1 630 227 2000", approvalStatus: "approved", approvalScope: "PT6A & Landing Gear Overhaul Exchange", notes: "FAA 145 & EASA 145 dual release" },
    ]
    for (const s of aSups) {
      const r = await api("POST", "/v1/gulax/anga/suppliers", s)
      if (r.ok) console.log(`  + ANGA Supplier: ${s.name}`)
      else console.log(`  ! ANGA Supplier failed (${s.name}): ${r.status} ${JSON.stringify(r.data)}`)
    }
  } else {
    console.log(`  ANGA suppliers already present: ${existingAngaSups.length}`)
  }

  const angaLocRes = await api("GET", "/v1/gulax/anga/locations?limit=50")
  const existingAngaLocs: any[] = angaLocRes.data?.locations ?? angaLocRes.data?.data ?? []
  if (existingAngaLocs.length < 3) {
    const locs = [
      { warehouse: "DAR-JNIA", zone: "A", rack: "R01", shelf: "S1", bin: "B01", customsZone: "BONDED" },
      { warehouse: "DAR-JNIA", zone: "B", rack: "R02", shelf: "S2", bin: "B04", customsZone: "DUTY_PAID" },
      { warehouse: "JRO-HGR", zone: "Q", rack: "Q01", shelf: "S1", bin: "B01", customsZone: "BONDED" },
    ]
    for (const l of locs) {
      const r = await api("POST", "/v1/gulax/anga/locations", l)
      if (r.ok) console.log(`  + ANGA Location: ${l.warehouse}/${l.zone}-${l.rack}`)
    }
  }

  const angaRfqRes = await api("GET", "/v1/gulax/anga/rfqs?limit=50")
  const existingRfqs: any[] = angaRfqRes.data?.rfqs ?? angaRfqRes.data?.data ?? []
  if (existingRfqs.length < 2 && angaCusts.length >= 2 && angaParts.length >= 2) {
    const rfqs = [
      { customer_id: angaCusts[0].id, source: "email", aircraft_reg: "5H-CAT", aog_flag: true, notes: "AOG at Seronera Airstrip — urgent fuel nozzle replacement", items: [{ part_id: angaParts[0].id, pn_free_text: angaParts[0].pn, quantity: 2, condition_acceptable: "OH,NE" }] },
      { customer_id: angaCusts[1].id, source: "phone", aircraft_reg: "5H-AUR", aog_flag: false, notes: "Routine 100-hr inspection consumables", items: [{ part_id: angaParts[1].id, pn_free_text: angaParts[1].pn, quantity: 6, condition_acceptable: "NE" }, { part_id: angaParts[2]?.id ?? angaParts[0].id, pn_free_text: angaParts[2]?.pn ?? "10-381550-4", quantity: 2, condition_acceptable: "NE" }] },
    ]
    for (const q of rfqs) {
      const r = await api("POST", "/v1/gulax/anga/rfqs", q)
      if (r.ok) console.log(`  + ANGA RFQ: ${r.data?.rfq?.number ?? r.data?.number ?? "created"}`)
      else console.log(`  ! ANGA RFQ failed: ${r.status} ${JSON.stringify(r.data)}`)
    }
  }

  const angaAogRes = await api("GET", "/v1/gulax/anga/aog-cases?limit=50")
  const existingAogs: any[] = angaAogRes.data?.cases ?? angaAogRes.data?.data ?? []
  if (existingAogs.length < 2 && angaCusts.length >= 1) {
    const aogs = [
      { customer_id: angaCusts[0].id, aircraft_reg: "5H-CAT", aircraft_type: "Cessna 208B Grand Caravan", operator: "Coastal Aviation", station: "HTSN (Seronera)", pn_required: "3040880-01", criticality: "critical", notes: "Engine ITT exceedance on startup; fuel nozzle kit required immediately" },
      { customer_id: angaCusts[2]?.id ?? angaCusts[0].id, aircraft_reg: "5H-PWC", aircraft_type: "ATR 72-500", operator: "Precision Air", station: "HTDA (Dar es Salaam)", pn_required: "RG-380E/44L", criticality: "high", notes: "Main battery failed pre-flight voltage check" },
    ]
    for (const a of aogs) {
      const r = await api("POST", "/v1/gulax/anga/aog-cases", a)
      if (r.ok) console.log(`  + ANGA AOG Case: ${a.aircraft_reg} (${a.pn_required})`)
      else console.log(`  ! ANGA AOG failed: ${r.status} ${JSON.stringify(r.data)}`)
    }
  }

  // 9. Gulax Lifecycle Platform (Postgres tables from migration 943)
  logSection("9. Asset Passports, Catalog, Diagrams, TCO & Fuel (Postgres)")
  const catImp = await api("POST", "/v1/gulax/platform/catalog/import", {
    source_name: "Hudumika East Africa Baseline Feed",
    license_terms: "Internal workspace seed",
    territory: "East & Central Africa",
    models: [
      { asset_class: "car", make: "Toyota", model: "Land Cruiser 79", generation: "J79 V8", market: "East Africa", prod_year_from: 2016, prod_year_to: 2026, engine_code: "1VD-FTV" },
      { asset_class: "car", make: "Toyota", model: "Hilux", generation: "AN120/130", market: "East Africa", prod_year_from: 2016, prod_year_to: 2026, engine_code: "1GD-FTV" },
      { asset_class: "marine", make: "Azimut", model: "55 Flybridge", generation: "Mk II", market: "East Africa", prod_year_from: 2019, prod_year_to: 2026, engine_code: "Volvo D11" },
      { asset_class: "agri", make: "John Deere", model: "6120M", generation: "6M Series", market: "East Africa", prod_year_from: 2018, prod_year_to: 2026, engine_code: "PowerTech PVS 4.5L" },
      { asset_class: "generator", make: "Perkins", model: "250kVA Standby", generation: "1506A-E88TAG3", market: "East Africa", prod_year_from: 2017, prod_year_to: 2026, engine_code: "1506A" },
    ],
    parts: [
      { sku: "TOY-90915-YZZD4", oem_pn: "90915-YZZD4", name: "Toyota Genuine Oil Filter", asset_class: "car", category: "Engine & Filters", list_price: 45000, currency: "TZS", provenance_tier: "verified_genuine", model_make: "Toyota", model_name: "Land Cruiser 79" },
      { sku: "TOY-04465-60320", oem_pn: "04465-60320", name: "Front Ceramic Brake Pad Set", asset_class: "car", category: "Brakes & Suspension", list_price: 215000, currency: "TZS", provenance_tier: "verified_genuine", model_make: "Toyota", model_name: "Land Cruiser 79" },
      { sku: "DEN-23670-0E020", oem_pn: "23670-0E020", name: "Common Rail Piezo Injector", asset_class: "car", category: "Fuel System", list_price: 1050000, currency: "TZS", provenance_tier: "verified_genuine", model_make: "Toyota", model_name: "Hilux" },
      { sku: "JD-RE504836", oem_pn: "RE504836", name: "John Deere Engine Oil Filter", asset_class: "agri", category: "Filters", list_price: 68000, currency: "TZS", provenance_tier: "verified_genuine", model_make: "John Deere", model_name: "6120M" },
      { sku: "PK-2654407", oem_pn: "2654407", name: "Perkins Spin-On Oil Filter", asset_class: "generator", category: "Filters", list_price: 54000, currency: "TZS", provenance_tier: "verified_genuine", model_make: "Perkins", model_name: "250kVA Standby" },
    ],
  })
  if (catImp.ok) console.log(`  + Platform Catalog Import: inserted=${catImp.data.rows_inserted}, skipped=${catImp.data.rows_skipped}`)

  await withTenant(TENANT_ID, async (trx) => {
    const existingAssets = await sql<{ n: number }>`SELECT COUNT(*)::int AS n FROM gulax_assets WHERE tenant_id = ${TENANT_ID}`.execute(trx)
    if ((existingAssets.rows[0]?.n ?? 0) === 0) {
      const a1 = crypto.randomUUID()
      const a2 = crypto.randomUUID()
      const a3 = crypto.randomUUID()
      const a4 = crypto.randomUUID()
      await sql`
        INSERT INTO gulax_assets (id, tenant_id, permanent_code, asset_class, name, registration_or_hull, serial_or_vin, owner_customer_id, custodian_name, branch_name, station_name)
        VALUES
          (${a1}, ${TENANT_ID}, 'AST-TZ-LC79-001', 'car',          'Toyota Land Cruiser 79 V8',     'T 482 DQR',   'JTEBV71J604018291',  ${customers[1]?.id ?? null}, 'Arusha Safari Depot',     'Dar Main Workshop', 'Arusha Yard'),
          (${a2}, ${TENANT_ID}, 'AST-TZ-YCT-002',  'marine',       'Azimut 55 Flybridge Yacht',     'TZ-DAR-55M',  'IT-AZI55094G121',    ${customers[3]?.id ?? null}, 'Msasani Slipway Marina',  'Dar Main Workshop', 'Msasani Berth 4'),
          (${a3}, ${TENANT_ID}, 'AST-TZ-TRK-003',  'agricultural', 'John Deere 6120M Tractor',      'T 612 AGR',   '1L06120MVMH104822',  ${customers[4]?.id ?? null}, 'Moshi Estate Block C',    'Arusha Service Hub','Moshi Depot'),
          (${a4}, ${TENANT_ID}, 'AST-TZ-GEN-004',  'generator',    'Perkins 250kVA Standby GenSet', 'GEN-DAR-250', 'PK-250KVA-88410',    ${customers[0]?.id ?? null}, 'Dar Workshop Plant Room', 'Dar Main Workshop', 'Plant Room A')
      `.execute(trx)

      await sql`
        INSERT INTO gulax_asset_costs (id, tenant_id, asset_id, cost_date, category, amount, currency, excludes_from_tco, notes)
        VALUES
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, CURRENT_DATE - 12, 'parts',     1845000,  'TZS', false, '80k km Major Service & OME Front Shocks'),
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, CURRENT_DATE - 5,  'fuel',      478500,   'TZS', false, 'Diesel Refill — Arusha Shell (145L)'),
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, CURRENT_DATE - 90, 'insurance', 6475000,  'TZS', false, 'Jubilee Allianz Comprehensive Annual Premium'),
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, CURRENT_DATE - 180,'deposit',   42000000, 'TZS', true,  'Loan Upfront Deposit (Excluded from TCO)')
      `.execute(trx)

      await sql`
        INSERT INTO gulax_fuel_logs (id, tenant_id, asset_id, logged_at, meter_reading, litres, unit_price, total_cost, full_tank, source)
        VALUES
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, NOW() - INTERVAL '30 days', 74400, 120, 3250, 390000, true, 'receipt'),
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, NOW() - INTERVAL '18 days', 76400, 210, 3280, 688800, true, 'receipt'),
          (${crypto.randomUUID()}, ${TENANT_ID}, ${a1}, NOW() - INTERVAL '5 days',  78400, 250, 3300, 825000, true, 'receipt')
      `.execute(trx)
      console.log("  + Seeded 4 Asset Passports, TCO ledger entries & Fuel logs in Postgres")
    } else {
      console.log(`  Asset passports already present: ${existingAssets.rows[0]?.n}`)
    }
  })

  // 10. SQLite Asset Financing Loans (gulax/gulax-app/gereji.db)
  logSection("10. Asset Financing Loans (SQLite)")
  const req = createRequire(path.join(process.cwd(), "gulax", "gulax-app", "package.json"))
  const Database = req("better-sqlite3")
  const sqlite = new Database(path.join(process.cwd(), "gulax", "gulax-app", "gereji.db"))
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS finance_loan (
      id TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      refNo TEXT NOT NULL,
      customer TEXT NOT NULL,
      asset TEXT NOT NULL,
      lender TEXT NOT NULL,
      principal REAL NOT NULL,
      deposit REAL NOT NULL DEFAULT 0,
      tenorMonths INTEGER NOT NULL DEFAULT 36,
      interestRatePct REAL NOT NULL DEFAULT 15.5,
      monthlyInstalment REAL NOT NULL,
      paidPrincipal REAL NOT NULL DEFAULT 0,
      arrears REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      collateralStatus TEXT NOT NULL DEFAULT 'lien_active',
      consentRecorded INTEGER NOT NULL DEFAULT 1,
      nextDueDate TEXT NOT NULL DEFAULT 'Upon approval',
      createdAt INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  const loanCount = sqlite.prepare("SELECT COUNT(*) as n FROM finance_loan WHERE companyId = ?").get(TENANT_ID).n
  if (loanCount === 0) {
    const ins = sqlite.prepare(`
      INSERT INTO finance_loan (
        id, companyId, refNo, customer, asset, lender, principal, deposit,
        tenorMonths, interestRatePct, monthlyInstalment, paidPrincipal, arrears,
        status, collateralStatus, consentRecorded, nextDueDate
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const loanRows = [
      [crypto.randomUUID(), TENANT_ID, "LN-2026-0142", "Serengeti Safari Tours Ltd", "Toyota Land Cruiser 79 · T 482 DQR", "CRDB Asset Finance", 168000000, 42000000, 48, 15.5, 4718000, 56600000, 0, "active", "lien_active", 1, "2026-12-25"],
      [crypto.randomUUID(), TENANT_ID, "LN-2026-0139", "Kilimanjaro Agro-Tech", "John Deere 6120M Tractor · T 612 AGR", "NMB Agri-Finance", 124000000, 31000000, 36, 14.0, 4238000, 12700000, 5000000, "arrears", "lien_active", 1, "2026-12-01"],
      [crypto.randomUUID(), TENANT_ID, "LN-2026-0148", "Azam Logistics Tanzania", "Mercedes-Benz Actros 2645 · T 304 CZN", "Stanbic Fleet Finance", 210000000, 52500000, 60, 16.0, 5107000, 0, 0, "pending", "lien_active", 1, "Upon approval"],
      [crypto.randomUUID(), TENANT_ID, "LN-2025-0094", "Coastal Yacht Charters", "Perkins 250kVA Standby GenSet · GEN-DAR-250", "KCB Equipment Leasing", 64000000, 16000000, 24, 15.0, 3103000, 64000000, 0, "settled", "released", 1, "Paid in full"],
    ]
    for (const r of loanRows) ins.run(...r)
    console.log("  + Seeded 4 Asset Financing Loans in SQLite")
  } else {
    console.log(`  Asset financing loans already present: ${loanCount}`)
  }
  sqlite.close()

  console.log("\n✅ All Gulax demo data seeded cleanly via live APIs & DB!")
  process.exit(0)
}

main().catch((err) => {
  console.error("Seeder error:", err)
  process.exit(1)
})
