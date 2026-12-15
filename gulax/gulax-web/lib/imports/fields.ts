/**
 * Spreadsheet import: the columns each Gulax list accepts. Shared by the import popup (column matching,
 * template download) and the server (row checks). The server is the authority; this only describes.
 */

export type ImportKind = "products" | "equipment" | "services" | "vehicles"

export type FieldType = "text" | "number" | "int" | "bool" | "date" | "enum"

export type ImportField = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** Other headings people use for this column, compared case- and punctuation-insensitively. */
  aliases?: string[]
  /** For enum fields: the stored value and the words that mean it. */
  options?: { value: string; label: string; aliases?: string[] }[]
  hint?: string
  example: string
}

export type ImportSpec = {
  kind: ImportKind
  title: string
  /** What one row is, for messages: "product", "piece of equipment". */
  noun: string
  nounPlural: string
  /** The column that finds an existing row, and what it is called. */
  matchOn: string
  matchHint: string
  fields: ImportField[]
}

const YES_NO = [
  { value: "true", label: "Yes", aliases: ["y", "1", "true", "yes", "active", "taxable"] },
  { value: "false", label: "No", aliases: ["n", "0", "false", "no", "inactive"] },
]

export const IMPORT_SPECS: Record<ImportKind, ImportSpec> = {
  products: {
    kind: "products",
    title: "Store products",
    noun: "product",
    nounPlural: "products",
    matchOn: "sku",
    matchHint: "A row whose SKU is already in the store updates that product.",
    fields: [
      { key: "sku", label: "SKU / part number", type: "text", required: true, aliases: ["sku", "code", "part number", "part no", "part_no", "pn", "item code", "oem", "oem pn", "product code"], example: "SAC-3400700402" },
      { key: "name", label: "Name", type: "text", required: true, aliases: ["product", "product name", "item", "item name", "description short", "title"], example: "Sachs Heavy-Duty Clutch Kit (Hino 500)" },
      { key: "price", label: "Selling price", type: "number", required: true, aliases: ["price", "sale price", "selling price", "retail price", "unit price", "sell"], example: "1280000" },
      { key: "cost", label: "Cost price", type: "number", aliases: ["cost", "buying price", "purchase price", "unit cost", "buy"], example: "920000" },
      { key: "comparePrice", label: "Was price", type: "number", aliases: ["compare price", "compare at price", "was price", "old price", "list price", "rrp"], example: "" },
      { key: "brand", label: "Brand", type: "text", aliases: ["make", "manufacturer"], example: "Sachs" },
      { key: "category", label: "Category", type: "text", aliases: ["category name", "group", "product group", "department"], hint: "A category that doesn't exist yet is created.", example: "Clutch & Transmission" },
      { key: "unit", label: "Unit", type: "text", aliases: ["uom", "unit of measure", "units"], example: "kit" },
      { key: "stock", label: "Stock on hand", type: "number", aliases: ["stock", "qty", "quantity", "on hand", "stock qty", "opening stock", "count"], hint: "For an existing product this is booked as a stock count adjustment.", example: "3" },
      { key: "minStock", label: "Reorder level", type: "number", aliases: ["min stock", "minimum stock", "reorder level", "reorder point", "low stock"], example: "1" },
      { key: "type", label: "Type", type: "enum", aliases: ["item type", "product type"], options: [
        { value: "product", label: "Product", aliases: ["product", "part", "spare", "goods", "item"] },
        { value: "service", label: "Service", aliases: ["service", "labour", "labor"] },
      ], example: "product" },
      { key: "status", label: "Status", type: "enum", options: [
        { value: "active", label: "Live", aliases: ["active", "live", "published", "yes", "on"] },
        { value: "draft", label: "Draft", aliases: ["draft", "hidden", "no", "off", "inactive"] },
      ], hint: "Blank means live.", example: "active" },
      { key: "description", label: "Description", type: "text", aliases: ["details", "long description", "notes"], example: "Complete pressure plate, friction disc and release bearing." },
      { key: "weight", label: "Weight (kg)", type: "number", aliases: ["weight", "weight kg", "kg"], example: "9.5" },
    ],
  },

  equipment: {
    kind: "equipment",
    title: "Hire equipment",
    noun: "piece of equipment",
    nounPlural: "equipment",
    matchOn: "code",
    matchHint: "A row whose asset code (or, without a code, serial number) is already registered updates that asset and its rates.",
    fields: [
      { key: "name", label: "Name", type: "text", required: true, aliases: ["equipment", "equipment name", "asset", "asset name", "item", "description"], example: "Hydraulic Engine Crane 2 t" },
      { key: "assetClass", label: "Class", type: "enum", required: true, aliases: ["class", "asset class", "type", "category", "kind"], options: [
        { value: "car", label: "Car / light vehicle", aliases: ["car", "light vehicle", "vehicle", "suv", "pickup", "van"] },
        { value: "motorcycle", label: "Motorcycle", aliases: ["motorcycle", "motorbike", "bike", "boda"] },
        { value: "truck", label: "Truck", aliases: ["truck", "lorry", "tipper"] },
        { value: "bus", label: "Bus", aliases: ["bus", "coaster", "minibus"] },
        { value: "trailer", label: "Trailer", aliases: ["trailer", "semi trailer"] },
        { value: "plant", label: "Plant / earthmoving", aliases: ["plant", "earthmoving", "excavator", "loader", "forklift", "crane", "compressor", "machinery", "tool", "tools", "equipment", "workshop equipment"] },
        { value: "generator", label: "Generator", aliases: ["generator", "genset"] },
        { value: "marine", label: "Boat / marine", aliases: ["marine", "boat", "outboard"] },
        { value: "aircraft", label: "Aircraft", aliases: ["aircraft", "plane", "helicopter"] },
        { value: "agricultural", label: "Agricultural", aliases: ["agricultural", "tractor", "farm"] },
        { value: "other", label: "Other", aliases: ["other"] },
      ], hint: "Workshop tools (cranes, compressors, jacks) go under Plant.", example: "plant" },
      { key: "code", label: "Asset code", type: "text", aliases: ["code", "asset code", "asset no", "asset number", "tag", "permanent code", "fleet no"], hint: "Blank gives the next AST- number.", example: "" },
      { key: "serial", label: "Serial / VIN", type: "text", aliases: ["serial", "serial no", "serial number", "vin", "chassis", "chassis no"], example: "EC2T-0193" },
      { key: "registration", label: "Registration", type: "text", aliases: ["reg", "registration", "plate", "reg no", "number plate"], example: "" },
      { key: "make", label: "Make", type: "text", aliases: ["brand", "manufacturer"], example: "Torin" },
      { key: "model", label: "Model", type: "text", example: "TR32001" },
      { key: "year", label: "Year", type: "int", aliases: ["model year", "year of manufacture", "yom"], example: "2023" },
      { key: "meterType", label: "Meter", type: "enum", aliases: ["meter", "meter type", "metered by", "usage unit"], options: [
        { value: "km", label: "km", aliases: ["km", "kms", "kilometres", "kilometers", "odometer"] },
        { value: "miles", label: "Miles", aliases: ["miles", "mi"] },
        { value: "engine_hours", label: "Engine hours", aliases: ["engine hours", "hours", "hrs", "hour meter", "engine h"] },
        { value: "hydraulic_hours", label: "Hydraulic hours", aliases: ["hydraulic hours", "hydraulic h"] },
        { value: "flight_hours", label: "Flight hours", aliases: ["flight hours", "flight h"] },
        { value: "cycles", label: "Cycles", aliases: ["cycles", "uses", "lifts"] },
      ], hint: "Blank uses the class's usual meter. Class Other must say.", example: "cycles" },
      { key: "currentMeter", label: "Meter reading", type: "number", aliases: ["meter reading", "current meter", "odometer reading", "hours reading", "reading"], example: "0" },
      { key: "location", label: "Location", type: "text", aliases: ["branch", "location", "site", "depot", "yard"], hint: "The name of one of your locations.", example: "Kijitonyama Centre" },
      { key: "acquiredOn", label: "Bought on", type: "date", aliases: ["acquired on", "purchase date", "bought on", "date acquired", "acquired"], example: "2024-03-01" },
      { key: "acquisitionCost", label: "Purchase cost", type: "number", aliases: ["purchase cost", "cost", "acquisition cost", "price paid", "value"], example: "1450000" },
      { key: "dayRate", label: "Day rate", type: "number", aliases: ["day rate", "daily rate", "rate per day", "per day", "daily"], hint: "Sets the daily hire rate.", example: "25000" },
      { key: "hourRate", label: "Hour rate", type: "number", aliases: ["hour rate", "hourly rate", "rate per hour", "per hour", "hourly"], hint: "Sets the hourly (clock time) hire rate.", example: "" },
      { key: "meterHourRate", label: "Meter-hour rate", type: "number", aliases: ["meter hour rate", "engine hour rate", "per engine hour"], hint: "Only for equipment metered in hours.", example: "" },
      { key: "deposit", label: "Deposit", type: "number", aliases: ["deposit", "security deposit", "bond"], hint: "Held against each hire on the rates above.", example: "100000" },
      { key: "minimumUnits", label: "Minimum hire", type: "number", aliases: ["minimum", "minimum hire", "min units", "min days", "minimum days"], hint: "The fewest days or hours charged.", example: "1" },
      { key: "currency", label: "Currency", type: "text", aliases: ["ccy", "currency code"], hint: "Blank uses your workspace currency.", example: "TZS" },
    ],
  },

  services: {
    kind: "services",
    title: "Services",
    noun: "service",
    nounPlural: "services",
    matchOn: "code",
    matchHint: "A row whose service code (or, without a code, name) already exists in that industry updates the service.",
    fields: [
      { key: "name", label: "Name", type: "text", required: true, aliases: ["service", "service name", "job", "labour", "description short", "title"], example: "Clutch replacement" },
      { key: "category", label: "Category", type: "text", required: true, aliases: ["group", "service group", "department", "section"], example: "Transmission" },
      { key: "price", label: "Price", type: "number", required: true, aliases: ["price", "default price", "charge", "rate", "selling price", "amount"], example: "180000" },
      { key: "code", label: "Service code", type: "text", aliases: ["code", "service code", "sku", "ref", "reference"], hint: "Blank makes one from the name.", example: "TRN-CLUTCH" },
      { key: "industry", label: "Industry", type: "text", aliases: ["industry", "industry key", "sector", "business line"], hint: "Blank uses the industry you're viewing.", example: "cars" },
      { key: "cost", label: "Cost", type: "number", aliases: ["cost", "cost price", "internal cost"], example: "60000" },
      { key: "unit", label: "Unit", type: "text", aliases: ["unit", "unit label", "per", "uom"], example: "job" },
      { key: "hours", label: "Hours", type: "number", aliases: ["hours", "estimated hours", "labour hours", "time", "duration"], example: "3" },
      { key: "lineType", label: "Line type", type: "enum", aliases: ["line type", "type", "kind"], options: [
        { value: "labour", label: "Labour", aliases: ["labour", "labor", "service", "work"] },
        { value: "sublet", label: "Sublet", aliases: ["sublet", "outsourced", "subcontract"] },
        { value: "other", label: "Other", aliases: ["other", "fee", "charge"] },
      ], example: "labour" },
      { key: "taxable", label: "Taxable", type: "bool", aliases: ["taxable", "vat", "vatable", "tax"], options: YES_NO, example: "yes" },
      { key: "active", label: "Active", type: "bool", aliases: ["active", "enabled", "available"], options: YES_NO, example: "yes" },
      { key: "description", label: "Description", type: "text", aliases: ["details", "notes", "long description"], example: "Remove gearbox, fit new clutch kit, bleed hydraulics, road test." },
      { key: "currency", label: "Currency", type: "text", aliases: ["ccy"], example: "TZS" },
    ],
  },

  vehicles: {
    kind: "vehicles",
    title: "Vehicles",
    noun: "vehicle",
    nounPlural: "vehicles",
    matchOn: "plate",
    matchHint: "A row whose registration (or, without one, VIN) is already registered updates that vehicle.",
    fields: [
      { key: "plate", label: "Registration", type: "text", required: true, aliases: ["plate", "reg", "registration", "reg no", "number plate", "registration number"], example: "T 123 ABC" },
      { key: "make", label: "Make", type: "text", aliases: ["brand", "manufacturer"], example: "Toyota" },
      { key: "model", label: "Model", type: "text", example: "Land Cruiser Prado" },
      { key: "year", label: "Year", type: "int", aliases: ["model year", "yom", "year of manufacture"], example: "2018" },
      { key: "color", label: "Colour", type: "text", aliases: ["colour", "color"], example: "White" },
      { key: "vin", label: "VIN / chassis", type: "text", aliases: ["vin", "chassis", "chassis no", "chassis number", "frame"], example: "JTEBU3FJ10K123456" },
      { key: "engineSize", label: "Engine", type: "text", aliases: ["engine", "engine size", "cc", "capacity", "displacement"], example: "2.8L" },
      { key: "fuelType", label: "Fuel", type: "enum", aliases: ["fuel", "fuel type"], options: [
        { value: "Petrol", label: "Petrol", aliases: ["petrol", "gasoline", "gas", "unleaded"] },
        { value: "Diesel", label: "Diesel", aliases: ["diesel"] },
        { value: "Hybrid", label: "Hybrid", aliases: ["hybrid"] },
        { value: "Electric", label: "Electric", aliases: ["electric", "ev"] },
        { value: "LPG", label: "LPG / CNG", aliases: ["lpg", "cng", "gas lpg"] },
      ], example: "Diesel" },
      { key: "mileage", label: "Mileage (km)", type: "int", aliases: ["mileage", "odometer", "km", "kms"], example: "84500" },
      { key: "customer", label: "Owner", type: "text", aliases: ["owner", "customer", "customer name", "client", "owner phone", "phone"], hint: "A customer's name or phone number. Unknown owners are left blank.", example: "Serengeti Safari Tours Ltd" },
      { key: "notes", label: "Notes", type: "text", aliases: ["notes", "remarks", "comments"], example: "" },
    ],
  },
}

/** Lower-case and strip punctuation, so "Part No." and "part_no" compare equal. */
export const normHeading = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/** Suggest which field a spreadsheet heading fills, or "" for none. */
export function guessField(heading: string, spec: ImportSpec): string {
  const h = normHeading(heading)
  if (!h) return ""
  for (const f of spec.fields) if (normHeading(f.key) === h || normHeading(f.label) === h) return f.key
  for (const f of spec.fields) if ((f.aliases ?? []).some(a => normHeading(a) === h)) return f.key
  return ""
}

/** Match a cell to one of an enum field's values; null when it fits none. */
export function matchOption(field: ImportField, raw: string): string | null {
  const v = normHeading(raw)
  if (!v) return null
  for (const o of field.options ?? []) {
    if (normHeading(o.value) === v || normHeading(o.label) === v || (o.aliases ?? []).some(a => normHeading(a) === v)) return o.value
  }
  return null
}

export const IMPORT_MAX_ROWS = 1000
