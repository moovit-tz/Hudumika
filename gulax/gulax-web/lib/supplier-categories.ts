/**
 * Supplier categories (Hudumika suppliers.category; Gulax list from migration 1011). Browser-safe.
 * The legacy FinOps / ClearOS values are labelled too, so a supplier set up there still reads well.
 */
export const SUPPLIER_CATEGORIES = [
  { value: "parts", label: "Spare parts" },
  { value: "tyres", label: "Tyres & wheels" },
  { value: "lubricants", label: "Oils & lubricants" },
  { value: "batteries", label: "Batteries" },
  { value: "electrical", label: "Electrical & electronics" },
  { value: "body_paint", label: "Body & paint" },
  { value: "tools_equipment", label: "Tools & equipment" },
  { value: "aviation_parts", label: "Aviation parts" },
  { value: "marine_parts", label: "Marine parts" },
  { value: "subcontract", label: "Subcontract services" },
  { value: "logistics", label: "Logistics & freight" },
  { value: "other", label: "Other" },
] as const

const LEGACY: Record<string, string> = {
  port_services: "Port services", customs: "Customs", freight: "Freight", warehouse: "Warehousing",
  transport: "Transport", consulting: "Consulting", utility: "Utility",
}

export const supplierCategoryLabel = (v: string | null | undefined) =>
  SUPPLIER_CATEGORIES.find(c => c.value === v)?.label ?? (v ? LEGACY[v] ?? v : "Uncategorised")
