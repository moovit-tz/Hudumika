/** What can be financed or insured, in plain words. Same keys as ASSET_CLASSES in both market routes. */
export const ASSET_LABEL: Record<string, string> = {
  inventory: "Stock and spare parts", tools: "Tools and diagnostic equipment", premises: "Shop or garage building", workshop: "Workshop fittings and lifts",
  car: "Car", truck: "Truck", bus: "Bus", motorcycle: "Motorcycle", three_wheeler: "Three-wheeler", trailer: "Trailer", plant: "Construction machine", generator: "Generator",
  compressor: "Compressor", agricultural: "Farm machine", marine: "Boat or marine engine", aircraft: "Aircraft", other: "Something else",
}
export const COVER_CLASS_LABEL: Record<string, string> = { ...ASSET_LABEL, custody: "Customers' vehicles in your care" }
export const opts = (m: Record<string, string>) => Object.entries(m) as [string, string][]
export const initialCap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
