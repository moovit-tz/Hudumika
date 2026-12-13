/**
 * Idempotent seeder for Gereji Model Catalogue, Parts Catalogue, Fitment,
 * and Interactive Diagram Hotspot → Part mappings across all 6 diagrams
 * (Car Exterior, Car Engine Bay, Generator, Tractor, Yacht, Aircraft).
 *
 * Run: npx tsx scripts/seed-gereji-diagrams-catalog.ts
 */
import crypto from "crypto"
import { withTenant } from "../apps/api/src/db/client.js"
import { sql } from "kysely"

const TENANT_ID = "15b7d313-5ab9-47d1-b9b3-eaa90cd90bdf"

async function main() {
  await withTenant(TENANT_ID, async (trx) => {
    // 1. Seed Models
    const modelSpecs = [
      { asset_class: "car", make: "Toyota", model: "Land Cruiser 79", generation: "J79 V8", market: "East Africa", y1: 2016, y2: 2026, engine: "1VD-FTV", trans: "5MT", drive: "4WD" },
      { asset_class: "car", make: "Toyota", model: "Hilux", generation: "AN120/130 GD-6", market: "East Africa", y1: 2016, y2: 2026, engine: "1GD-FTV", trans: "6AT", drive: "4WD" },
      { asset_class: "car", make: "Toyota", model: "Land Cruiser Prado", generation: "J150", market: "East Africa", y1: 2015, y2: 2025, engine: "1GD-FTV", trans: "6AT", drive: "4WD" },
      { asset_class: "car", make: "Subaru", model: "Forester", generation: "SJ XT", market: "East Africa", y1: 2014, y2: 2022, engine: "FA20DIT", trans: "CVT", drive: "AWD" },
      { asset_class: "tractor", make: "John Deere", model: "6120M", generation: "6M Series", market: "East Africa", y1: 2018, y2: 2026, engine: "PowerTech PVS 4.5L", trans: "PowrQuad", drive: "4WD" },
      { asset_class: "generator", make: "Perkins", model: "250kVA Standby", generation: "1506A-E88TAG3", market: "East Africa", y1: 2017, y2: 2026, engine: "1506A", trans: "Direct", drive: "50Hz" },
      { asset_class: "yacht", make: "Azimut", model: "55 Flybridge", generation: "Mk II", market: "East Africa", y1: 2019, y2: 2026, engine: "Twin Volvo D11", trans: "Shaft", drive: "Twin Screw" },
      { asset_class: "aircraft", make: "Cessna", model: "208B Grand Caravan", generation: "EX", market: "East Africa", y1: 2013, y2: 2026, engine: "PT6A-114A", trans: "Turboprop", drive: "Single" },
    ]

    const modelIds = new Map<string, string>()
    for (const m of modelSpecs) {
      const existing = await sql<{ id: string }>`
        SELECT id FROM gereji_model_catalog
        WHERE tenant_id = ${TENANT_ID}::uuid AND lower(make) = lower(${m.make}) AND lower(model) = lower(${m.model})
        LIMIT 1
      `.execute(trx)
      if (existing.rows[0]) {
        modelIds.set(`${m.make}:${m.model}`, existing.rows[0].id)
      } else {
        const id = crypto.randomUUID()
        await sql`
          INSERT INTO gereji_model_catalog (
            id, tenant_id, asset_class, make, model, generation, market,
            prod_year_from, prod_year_to, engine_code, transmission, drivetrain,
            source_name, source_license, source_territory
          ) VALUES (
            ${id}::uuid, ${TENANT_ID}::uuid, ${m.asset_class}, ${m.make}, ${m.model}, ${m.generation}, ${m.market},
            ${m.y1}, ${m.y2}, ${m.engine}, ${m.trans}, ${m.drive},
            'Hudumika East Africa Baseline', 'Internal workspace seed', 'East & Central Africa'
          )
        `.execute(trx)
        modelIds.set(`${m.make}:${m.model}`, id)
        console.log(`  + Model: ${m.make} ${m.model} (${m.asset_class})`)
      }
    }

    // Lookup live store/workshop products by code so we can link product_id for live on_hand stock
    const prodRes = await sql<{ id: string; code: string }>`
      SELECT id, code FROM products WHERE tenant_id = ${TENANT_ID}::uuid
    `.execute(trx)
    const prodByCode = new Map(prodRes.rows.map(r => [String(r.code).toUpperCase(), r.id]))

    // 2. Seed Parts Catalog
    const partSpecs = [
      // Car parts (mapped to GEN-CAR-EXT & GEN-CAR-ENGINE)
      { sku: "TOY-90915-YZZD4", oem: "90915-YZZD4", name: "Toyota Genuine Oil Filter (1VD-FTV / 1GD)", cls: "car", cat: "Engine & Filters", brand: "Toyota Genuine", price: 45000, models: ["Toyota:Land Cruiser 79", "Toyota:Hilux", "Toyota:Land Cruiser Prado"], map: [["GEN-CAR-EXT", "ENGINE"], ["GEN-CAR-ENGINE", "BLOCK"]] },
      { sku: "TOY-23390-0L070", oem: "23390-0L070", name: "Diesel Fuel Filter Element (Common Rail)", cls: "car", cat: "Engine & Filters", brand: "Denso", price: 78000, models: ["Toyota:Land Cruiser 79", "Toyota:Hilux", "Toyota:Land Cruiser Prado"], map: [["GEN-CAR-EXT", "ENGINE"], ["GEN-CAR-ENGINE", "AIRBOX"]] },
      { sku: "DEN-23670-0E020", oem: "23670-0E020", name: "Common Rail Piezo Fuel Injector (1GD-FTV)", cls: "car", cat: "Engine & Filters", brand: "Denso", price: 1050000, models: ["Toyota:Hilux", "Toyota:Land Cruiser Prado"], map: [["GEN-CAR-ENGINE", "BLOCK"]] },
      { sku: "BOS-AGM-95AH", oem: "0092S5A130", name: "Bosch S5 AGM 95Ah 850CCA Battery", cls: "car", cat: "Electrical & Batteries", brand: "Bosch", price: 540000, models: ["Toyota:Land Cruiser 79", "Toyota:Hilux", "Toyota:Land Cruiser Prado", "Subaru:Forester"], map: [["GEN-CAR-EXT", "ENGINE"], ["GEN-CAR-ENGINE", "BATTERY"]] },
      { sku: "TOY-16400-51030", oem: "16400-51030", name: "Heavy-Duty Tropical Aluminium Radiator", cls: "car", cat: "Cooling", brand: "Denso", price: 685000, models: ["Toyota:Land Cruiser 79"], map: [["GEN-CAR-ENGINE", "RADIATOR"]] },
      { sku: "TOY-90916-02664", oem: "90916-02664", name: "Serpentine Ribbed Drive Belt (7PK)", cls: "car", cat: "Engine & Filters", brand: "Mitsuboshi", price: 85000, models: ["Toyota:Land Cruiser 79", "Toyota:Hilux"], map: [["GEN-CAR-ENGINE", "BELT"]] },
      { sku: "TOY-04465-60320", oem: "04465-60320", name: "Front Ceramic Brake Pad Set", cls: "car", cat: "Brakes & Suspension", brand: "Advics OEM", price: 215000, models: ["Toyota:Land Cruiser 79", "Toyota:Land Cruiser Prado"], map: [["GEN-CAR-EXT", "FRONT-WHEEL"]] },
      { sku: "OLD-OME-60008", oem: "OME-60008", name: "Old Man Emu Nitrocharger Sport Shock (Front)", cls: "car", cat: "Brakes & Suspension", brand: "ARB / OME", price: 420000, models: ["Toyota:Land Cruiser 79"], map: [["GEN-CAR-EXT", "FRONT-WHEEL"]] },
      { sku: "TOY-04466-60140", oem: "04466-60140", name: "Rear Brake Pad & Shoe Service Kit", cls: "car", cat: "Brakes & Suspension", brand: "Advics OEM", price: 185000, models: ["Toyota:Land Cruiser 79", "Toyota:Land Cruiser Prado"], map: [["GEN-CAR-EXT", "REAR-WHEEL"]] },
      { sku: "TOY-56101-60B40", oem: "56101-60B40", name: "Laminated Front Windscreen Glass (Green Tint)", cls: "car", cat: "Body & Glass", brand: "AGC Automotive", price: 790000, models: ["Toyota:Land Cruiser 79"], map: [["GEN-CAR-EXT", "GLASS"]] },
      { sku: "TOY-17430-51080", oem: "17430-51080", name: "Stainless Exhaust Rear Silencer Assembly", cls: "car", cat: "Exhaust", brand: "Toyota Genuine", price: 520000, models: ["Toyota:Land Cruiser 79"], map: [["GEN-CAR-EXT", "EXHAUST"]] },
      { sku: "TOY-81551-60910", oem: "81551-60910", name: "Rear Combination Tail Lamp Assembly (RH)", cls: "car", cat: "Body & Glass", brand: "Koito", price: 245000, models: ["Toyota:Land Cruiser 79"], map: [["GEN-CAR-EXT", "REAR-LAMP"]] },

      // Generator parts (GEN-GENSET)
      { sku: "PK-2654407", oem: "2654407", name: "Perkins Spin-On Engine Oil Filter", cls: "generator", cat: "Filters", brand: "Perkins", price: 54000, models: ["Perkins:250kVA Standby"], map: [["GEN-GENSET", "ENGINE"]] },
      { sku: "DSE-7320-MKII", oem: "DSE7320-MKII", name: "Deep Sea Auto Mains Failure Controller", cls: "generator", cat: "Controls", brand: "Deep Sea Electronics", price: 1450000, models: ["Perkins:250kVA Standby"], map: [["GEN-GENSET", "CONTROLLER"]] },
      { sku: "STAM-AS440", oem: "E000-24403", name: "Stamford AS440 Automatic Voltage Regulator (AVR)", cls: "generator", cat: "Electrical", brand: "Stamford", price: 480000, models: ["Perkins:250kVA Standby"], map: [["GEN-GENSET", "ALTERNATOR"]] },

      // Tractor parts (GEN-TRACTOR-SIDE)
      { sku: "JD-RE504836", oem: "RE504836", name: "John Deere Engine Oil Filter Element", cls: "tractor", cat: "Filters", brand: "John Deere", price: 68000, models: ["John Deere:6120M"], map: [["GEN-TRACTOR-SIDE", "ENGINE"]] },
      { sku: "JD-AL221066", oem: "AL221066", name: "Hydraulic Transmission Filter (6M Series)", cls: "tractor", cat: "Hydraulics", brand: "John Deere", price: 195000, models: ["John Deere:6120M"], map: [["GEN-TRACTOR-SIDE", "HYDRAULICS"]] },

      // Yacht parts (GEN-YACHT-PLAN)
      { sku: "VP-21707133", oem: "21707133", name: "Volvo Penta D11 Raw Water Impeller & Filter Kit", cls: "yacht", cat: "Marine Propulsion", brand: "Volvo Penta", price: 410000, models: ["Azimut:55 Flybridge"], map: [["GEN-YACHT-PLAN", "PORT-ENGINE"], ["GEN-YACHT-PLAN", "STBD-ENGINE"]] },
      { sku: "ZN-ANODE-60MM", oem: "CM-60MM-ZN", name: "Sacrificial Zinc Shaft & Rudder Anode Kit", cls: "yacht", cat: "Hull & Corrosion", brand: "Tecnoseal", price: 145000, models: ["Azimut:55 Flybridge"], map: [["GEN-YACHT-PLAN", "ANODES"]] },

      // Aircraft parts (GEN-AIR-SIDE)
      { sku: "PWC-3040880-01", oem: "3040880-01", name: "PT6A-114A Fuel Nozzle Assembly", cls: "aircraft", cat: "Powerplant", brand: "Pratt & Whitney Canada", price: 4850000, models: ["Cessna:208B Grand Caravan"], map: [["GEN-AIR-SIDE", "POWERPLANT"]] },
      { sku: "CLV-10-381550-4", oem: "10-381550-4", name: "Main Landing Gear Brake Disc (Cessna 208B)", cls: "aircraft", cat: "Landing Gear", brand: "Cleveland", price: 1120000, models: ["Cessna:208B Grand Caravan"], map: [["GEN-AIR-SIDE", "MAIN-GEAR"]] },
    ]

    // Lookup all hotspots by (diagram.code, region_key)
    const hsRes = await sql<{ id: string; code: string; region_key: string }>`
      SELECT h.id, d.code, h.region_key
      FROM gereji_diagram_hotspots h
      JOIN gereji_diagrams d ON d.id = h.diagram_id
      WHERE h.tenant_id = ${TENANT_ID}::uuid
    `.execute(trx)
    const hsByKey = new Map(hsRes.rows.map(r => [`${r.code}::${r.region_key}`, r.id]))

    let mappedCount = 0
    for (const p of partSpecs) {
      const existing = await sql<{ id: string }>`
        SELECT id FROM gereji_parts_catalog
        WHERE tenant_id = ${TENANT_ID}::uuid AND lower(sku) = lower(${p.sku})
        LIMIT 1
      `.execute(trx)
      let partId = existing.rows[0]?.id
      const linkedProductId = prodByCode.get(p.sku.toUpperCase()) ?? null
      if (!partId) {
        partId = crypto.randomUUID()
        await sql`
          INSERT INTO gereji_parts_catalog (
            id, tenant_id, sku, oem_pn, name, asset_class, category, brand,
            list_price, currency, provenance_tier, source_name, source_license, product_id
          ) VALUES (
            ${partId}::uuid, ${TENANT_ID}::uuid, ${p.sku}, ${p.oem}, ${p.name}, ${p.cls}, ${p.cat}, ${p.brand},
            ${p.price}, 'TZS', 'verified_genuine', 'Hudumika East Africa Baseline', 'Internal workspace seed',
            ${linkedProductId}
          )
        `.execute(trx)
        console.log(`  + Catalog Part: ${p.sku} (${p.name})${linkedProductId ? " [linked to live stock]" : ""}`)
      }

      // Fitment rows
      for (const mk of p.models) {
        const mid = modelIds.get(mk)
        if (!mid) continue
        const fitExists = await sql<{ id: string }>`
          SELECT id FROM gereji_part_fitment
          WHERE tenant_id = ${TENANT_ID}::uuid AND part_id = ${partId}::uuid AND model_catalog_id = ${mid}::uuid
          LIMIT 1
        `.execute(trx)
        if (!fitExists.rows[0]) {
          await sql`
            INSERT INTO gereji_part_fitment (id, tenant_id, part_id, model_catalog_id, fits, evidence_note, evidence_source)
            VALUES (${crypto.randomUUID()}::uuid, ${TENANT_ID}::uuid, ${partId}::uuid, ${mid}::uuid, true, 'Verified OEM fitment for East Africa spec', 'OEM EPC')
          `.execute(trx)
        }
      }

      // Hotspot mappings
      for (const [dCode, rKey] of p.map) {
        const hsId = hsByKey.get(`${dCode}::${rKey}`)
        if (!hsId) continue
        const linkExists = await sql<{ id: string }>`
          SELECT id FROM gereji_diagram_hotspot_parts
          WHERE tenant_id = ${TENANT_ID}::uuid AND hotspot_id = ${hsId}::uuid AND part_id = ${partId}::uuid
          LIMIT 1
        `.execute(trx)
        if (!linkExists.rows[0]) {
          await sql`
            INSERT INTO gereji_diagram_hotspot_parts (id, tenant_id, hotspot_id, part_id, quantity, sort_order)
            VALUES (${crypto.randomUUID()}::uuid, ${TENANT_ID}::uuid, ${hsId}::uuid, ${partId}::uuid, 1, 0)
          `.execute(trx)
          mappedCount++
        }
      }
    }

    console.log(`\n✅ Mapped ${mappedCount} hotspot → part links across all 6 diagrams!`)
  })
  process.exit(0)
}

main().catch(err => {
  console.error("Diagram catalog seed error:", err)
  process.exit(1)
})
