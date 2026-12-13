/**
 * The questions a store product asks for its kind and industry — shared by Add product (the
 * wizard) and the product page's Details tab, so both always ask the same thing. Answers live in
 * the product's meta under these keys, with meta.industry naming the industry.
 */
import { equipmentType } from "@/lib/equipment-types"

export type ProductKind = "spare_part" | "other" | "insurance" | "finance"
export type Field = { key: string; label: string; kind?: "text" | "number" | "select" | "textarea"; options?: string[]; placeholder?: string; unit?: string; full?: boolean }

const CONDITION = ["New", "Genuine / OEM", "Aftermarket", "Used", "Refurbished"]

/** What a spare part needs to say for each industry (stored under meta.<key>). */
export function partFields(industry: string): Field[] {
  const fits = (what: string, ph: string): Field => ({ key: "fits", label: `Fits (${what})`, placeholder: ph, full: true })
  switch (industry) {
    case "cars": case "motorcycles": case "bajaj": case "trucks_trailers":
      return [
        fits("make, model, years", industry === "motorcycles" ? "Boxer BM150 2018–2023" : industry === "bajaj" ? "Bajaj RE 2016–2022" : industry === "trucks_trailers" ? "Scania R460 2015–2020" : "Toyota Corolla E170 2014–2019"),
        { key: "oem_number", label: "OEM / part number" },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
        { key: "position", label: "Position", kind: "select", options: ["Not applicable", "Front", "Rear", "Left", "Right", "Front left", "Front right", "Rear left", "Rear right"] },
        { key: "warranty_months", label: "Warranty", kind: "number", unit: "months" },
      ]
    case "ac":
      return [
        fits("indoor/outdoor units", "Daikin FTKF50 / RKF50"),
        { key: "refrigerant", label: "Refrigerant", kind: "select", options: ["Not applicable", "R32", "R410A", "R22", "R134a", "R290", "R407C"] },
        { key: "capacity_range", label: "Unit capacity", placeholder: "e.g. 9,000–24,000 BTU/h" },
        { key: "voltage", label: "Voltage", kind: "select", options: ["Not applicable", "220–240 V single phase", "380–415 V three phase"] },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
      ]
    case "generators":
      return [
        fits("generator / engine models", "Cummins C250D5 / 6CTA8.3"),
        { key: "kva_range", label: "Generator size", placeholder: "e.g. 100–250 kVA" },
        { key: "oem_number", label: "OEM / part number" },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
      ]
    case "marine": case "ships":
      return [
        fits("engine / vessel models", "Yamaha F150, F175"),
        { key: "hp_range", label: "Engine power", placeholder: "e.g. 115–200 hp" },
        { key: "oem_number", label: "OEM / part number" },
        { key: "marine_grade", label: "Marine grade (salt water)", kind: "select", options: ["Yes", "No"] },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
      ]
    case "aviation":
      return [
        { key: "part_number", label: "Part number (P/N)", placeholder: "e.g. 3041T64P01" },
        fits("aircraft / engine types", "Cessna 208B, PT6A-114A"),
        { key: "condition", label: "Condition", kind: "select", options: ["New (NE)", "Overhauled (OH)", "Serviceable (SV)", "Repaired (RP)", "As removed (AR)"] },
        { key: "release_cert", label: "Release certificate", kind: "select", options: ["FAA 8130-3", "EASA Form 1", "TCAA Form 1", "Certificate of conformity", "None"] },
        { key: "shelf_life", label: "Shelf life / expiry", placeholder: "e.g. 2028-06 or n/a" },
      ]
    case "compressors": case "mining_construction_ag":
      return [
        fits("machine models", industry === "compressors" ? "Atlas Copco GA 22–37" : "Caterpillar 320 GC, 323"),
        { key: "oem_number", label: "OEM / part number" },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
        { key: "warranty_months", label: "Warranty", kind: "number", unit: "months" },
      ]
    case "ev_storage":
      return [
        fits("vehicles / battery systems", "BYD Battery-Box HVS 5.1–12.8"),
        { key: "voltage", label: "System voltage", placeholder: "e.g. 48 V or 400 V" },
        { key: "chemistry", label: "Battery chemistry", kind: "select", options: ["Not applicable", "LFP", "NMC", "Lead-acid"] },
        { key: "oem_number", label: "OEM / part number" },
        { key: "condition", label: "Condition", kind: "select", options: CONDITION },
      ]
    default:
      return [fits("models", "Which models or equipment it fits"), { key: "oem_number", label: "Part number" }, { key: "condition", label: "Condition", kind: "select", options: CONDITION }]
  }
}

export function serviceFields(industry: string): Field[] {
  const t = equipmentType(industry)
  return [
    { key: "duration", label: "Takes about", placeholder: "e.g. 2 hours" },
    { key: "done_on", label: "Done on", placeholder: `e.g. ${t.namePlaceholder.replace(/^e\.g\. /, "")}` },
    { key: "coverageArea", label: "Where it is offered", placeholder: "In the workshop, on site, mobile…" },
    { key: "qualification", label: "Done by", placeholder: t.qualification ?? "Mechanic / technician" },
    { key: "terms", label: "What's included & terms", kind: "textarea", full: true },
  ]
}

export function insuranceFields(industry: string): Field[] {
  const t = equipmentType(industry)
  return [
    { key: "policyType", label: "Cover type", kind: "select", options: ["Comprehensive", "Third party only", "Third party, fire & theft", "Commercial", "Equipment breakdown", "Marine hull & machinery", "Aviation hull & liability"] },
    { key: "covers", label: "What it covers", placeholder: `${t.label} — up to what value / age` },
    { key: "coverage", label: "Cover limit", placeholder: "e.g. up to TSh 80,000,000" },
    { key: "exclusions", label: "Exclusions", kind: "textarea" },
    { key: "claimProcess", label: "How to claim", kind: "textarea" },
  ]
}

export function financeFields(industry: string): Field[] {
  const t = equipmentType(industry)
  return [
    { key: "loanType", label: "Finances", kind: "select", options: [`${t.label} purchase`, "Repairs & servicing", "Spare parts", "Insurance premium", "Working capital"] },
    { key: "interestRate", label: "Interest", kind: "number", unit: "% a year" },
    { key: "minAmount", label: "Smallest amount", kind: "number" },
    { key: "maxAmount", label: "Largest amount", kind: "number" },
    { key: "repaymentTerms", label: "Repayment terms", kind: "textarea" },
    { key: "requiredDocs", label: "Documents needed", kind: "textarea" },
  ]
}


/** The detail questions for a kind of product in an industry. */
export function productFields(kind: string, industry: string): Field[] {
  if (kind === "spare_part") return partFields(industry)
  if (kind === "insurance") return insuranceFields(industry)
  if (kind === "finance") return financeFields(industry)
  return serviceFields(industry)
}
