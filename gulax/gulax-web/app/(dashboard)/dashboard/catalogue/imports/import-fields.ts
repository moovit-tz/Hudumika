/** What each kind of catalogue file can hold, in the words people use, and how its headings are recognised. */

export type CatKind = "parts" | "models" | "fitment"
/** [API field, label, example, other headings that mean the same] */
type Field = [key: string, label: string, example: string, aliases?: string]

export const CAT_FIELDS: Record<CatKind, Field[]> = {
  parts: [
    ["oem_pn", "Part number", "04465-60320", "part no|part number|pn|oem|oem no|oem number|item no|item number"], ["name", "Name", "Front brake pad set", "description|part name|item|item description"],
    ["sku", "SKU", "", "stock code|item code|code"], ["brand", "Brand", "Advics", "manufacturer|maker"], ["list_price", "List price", "215000", "price|unit price|selling price|retail price"], ["currency", "Currency", "TZS"],
    ["category", "Category", "Brakes", "group|part group"], ["asset_class", "Class", "car", "asset class|vehicle type"], ["unit", "Sold in", "EA", "unit|uom|unit of measure"], ["pack_size", "Pack size", "1", "pack|pack qty"],
    ["aftermarket_refs", "Other numbers", "NP1234; BP-99", "cross references|cross refs|cross reference|interchange|alternatives"], ["supersedes_pn", "Replaces part number", "", "supersedes|replaces|old part number"],
    ["kit_components", "Kit contents", "", "kit|kit components"], ["serial_controlled", "Tracked by serial", "no", "serial controlled|serialised"], ["lot_controlled", "Tracked by lot", "no", "lot controlled"],
    ["provenance_tier", "Provenance", "supplier_declared", "provenance tier"], ["provenance_issuer", "Who says so", "", "provenance issuer|declared by"], ["source_record_id", "Supplier's record ID", "", "source record id|record id|source id"],
    ["image_url", "Photo link", "", "image|image url|photo"], ["image_rights", "Photo licence", "", "image rights|image license"], ["image_attribution", "Photo credit", "", "image attribution"], ["image_exact", "Photo shows this exact part", "", "image exact"],
  ],
  models: [
    ["make", "Make", "Toyota", "manufacturer|brand"], ["model", "Model", "Hilux", "model name"], ["generation", "Generation", "AN120", "series|chassis"], ["asset_class", "Class", "car", "asset class|vehicle type|type"],
    ["market", "Market", "Tanzania", "region|country"], ["prod_year_from", "First year", "2016", "year|from|year from|start year|prod year from"], ["prod_year_to", "Last year", "", "to|year to|end year|prod year to"],
    ["engine_code", "Engine", "1GD-FTV", "engine code"], ["transmission", "Transmission", "6AT", "gearbox"], ["drivetrain", "Drivetrain", "4WD", "drive"], ["body_type", "Body", "Pickup", "body type"], ["trim", "Trim", "SR5", "grade"],
    ["vin_rule", "VIN rule", ""], ["source_record_id", "Supplier's record ID", "", "source record id|record id|source id"],
  ],
  fitment: [
    ["part_ref", "Part number", "04465-60320", "part ref|part no|pn|sku|oem pn|oem"], ["make", "Make", "Toyota", "manufacturer"], ["model", "Model", "Land Cruiser Prado", "model name"], ["generation", "Generation", "J150", "series|chassis"],
    ["market", "Market", "", "region|country"], ["engine_code", "Engine", "1GD-FTV", "engine code"], ["year_from", "First year", "2015", "from|year|start year|year from"], ["year_to", "Last year", "2025", "to|end year|year to"],
    ["serial_from", "Serial from", ""], ["serial_to", "Serial to", ""], ["fits", "Fits", "yes", "fit|compatible"], ["evidence", "How you know", "Supplier catalogue p. 12", "evidence|evidence note|reference|source"],
  ],
}

export const CAT_NEEDS: Record<CatKind, string[]> = { parts: ["oem_pn", "name"], models: ["make", "model"], fitment: ["part_ref", "make", "model", "evidence"] }
export const CAT_LABEL: Record<CatKind, string> = { parts: "Parts", models: "Models", fitment: "Fitment" }
export const CAT_HELP: Record<CatKind, string> = {
  parts: "Part numbers, names and prices from a supplier's price list.",
  models: "Makes and models, with their years and engines.",
  fitment: "Which part fits which model. Both must already be in the catalogue.",
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/** Match every heading to a field, using each field once: the first heading that fits takes it. */
export function matchHeadings(kind: CatKind, headers: string[]): string[] {
  const used = new Set<string>()
  return headers.map(h => {
    const t = norm(h)
    const hit = CAT_FIELDS[kind].find(([key, label, , aliases]) => !used.has(key) && [norm(key), norm(label), ...(aliases?.split("|") ?? [])].includes(t))
    if (hit) used.add(hit[0])
    return hit?.[0] ?? ""
  })
}

const LABEL_OF = new Map(Object.values(CAT_FIELDS).flat().map(([k, l]) => [k, l]))
/** The API names its own fields in a problem; say it with the label on screen instead. */
export function plainError(e: string) {
  const s = e.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, k => LABEL_OF.get(k) ?? k).replace(" (part number)", "")
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
export const toCsv = (rows: string[][]) => rows.map(r => r.map(cell).join(",")).join("\r\n")
export const templateCsv = (kind: CatKind) => "﻿" + toCsv([CAT_FIELDS[kind].map(f => f[1]), CAT_FIELDS[kind].map(f => f[2])]) + "\r\n"
