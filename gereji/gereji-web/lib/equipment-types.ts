/**
 * What each kind of equipment is called and which facts matter for it.
 *
 * Keys are the industry keys from gereji-api lib/industry-templates.ts (the same keys the
 * workspace enables under Industries), so "What are you registering?" offers exactly the
 * industries this workspace works in. Identifier labels, meters, sign-off qualification and
 * service-report fields mirror those templates; the spec fields are the facts a technician
 * needs to know before touching the unit (capacity and refrigerant for an aircon, kVA and phase
 * for a generator…). Values are stored on the equipment record as specialist_meta.specs.
 *
 * Client-safe (no server-only import): used by the add form and by server pages.
 */

export type MeterUnit = "km" | "miles" | "engine_hours" | "hydraulic_hours" | "flight_hours" | "cycles"
export type AssetClass = "car" | "motorcycle" | "truck" | "bus" | "trailer" | "plant" | "generator" | "marine" | "aircraft" | "agricultural" | "other"

export type SpecField = {
  key: string
  label: string
  kind: "text" | "number" | "select"
  unit?: string
  options?: string[]
  placeholder?: string
}

export type EquipmentType = {
  key: string
  /** What one of them is called ("Aircon unit"). */
  singular: string
  /** Short label for the picker. */
  label: string
  assetClass: AssetClass
  meters: MeterUnit[]
  /** Label for the main identifier (plate, serial, tail number…). */
  identifierLabel: string
  /** Second identifier, when the industry has one (outdoor unit serial, engine serial…). */
  secondIdentifierLabel?: string
  /** Where it lives, stored in the record's station field. */
  locationLabel: string
  locationPlaceholder: string
  namePlaceholder: string
  makePlaceholder: string
  modelPlaceholder: string
  specs: SpecField[]
  /** Who may sign off service (null = anyone). */
  qualification: string | null
  /** Readings a technician records at each service (from the industry's report fields). */
  readings: string[]
  /** Customer cars, motorcycles and bajaj are registered through Customer Vehicles. */
  customerVehicleFlow?: boolean
}

const YES_NO = ["Yes", "No"]

export const EQUIPMENT_TYPES: EquipmentType[] = [
  {
    key: "cars", singular: "Vehicle", label: "Car / light vehicle", assetClass: "car", meters: ["km", "miles"],
    identifierLabel: "Number plate", secondIdentifierLabel: "VIN / chassis no.", locationLabel: "Usual depot", locationPlaceholder: "e.g. Head office car park",
    namePlaceholder: "e.g. Pool car 3", makePlaceholder: "Toyota", modelPlaceholder: "Corolla",
    specs: [
      { key: "fuel", label: "Fuel", kind: "select", options: ["Petrol", "Diesel", "Hybrid", "Electric", "LPG / CNG"] },
      { key: "engine_size", label: "Engine size", kind: "text", placeholder: "e.g. 1.8L" },
      { key: "colour", label: "Colour", kind: "text" },
    ],
    qualification: null, readings: ["Odometer", "Tyre tread (mm)", "Brake pads (mm)", "Battery voltage"], customerVehicleFlow: true,
  },
  {
    key: "motorcycles", singular: "Motorcycle", label: "Motorcycle / bodaboda", assetClass: "motorcycle", meters: ["km", "miles"],
    identifierLabel: "Number plate", secondIdentifierLabel: "Frame no.", locationLabel: "Usual stage / depot", locationPlaceholder: "e.g. Kariakoo stage",
    namePlaceholder: "e.g. Delivery bike 2", makePlaceholder: "Boxer", modelPlaceholder: "BM 150",
    specs: [{ key: "engine_cc", label: "Engine", kind: "number", unit: "cc" }, { key: "colour", label: "Colour", kind: "text" }],
    qualification: null, readings: ["Odometer", "Chain slack (mm)", "Brake shoes", "Tyre pressure (psi)"], customerVehicleFlow: true,
  },
  {
    key: "bajaj", singular: "Three-wheeler", label: "Bajaj / three-wheeler", assetClass: "motorcycle", meters: ["km"],
    identifierLabel: "Number plate", secondIdentifierLabel: "Chassis no.", locationLabel: "Usual stage / depot", locationPlaceholder: "e.g. Ubungo stand",
    namePlaceholder: "e.g. Bajaj 4", makePlaceholder: "Bajaj", modelPlaceholder: "RE",
    specs: [{ key: "fuel", label: "Fuel", kind: "select", options: ["Petrol", "LPG / CNG", "Electric"] }],
    qualification: null, readings: ["Odometer", "Differential oil", "Steering play", "Brake balance"], customerVehicleFlow: true,
  },
  {
    key: "trucks_trailers", singular: "Truck or trailer", label: "Truck / trailer", assetClass: "truck", meters: ["km", "engine_hours"],
    identifierLabel: "Plate (tractor or trailer)", secondIdentifierLabel: "VIN / chassis no.", locationLabel: "Depot", locationPlaceholder: "e.g. Tunduma depot",
    namePlaceholder: "e.g. Tipper 7", makePlaceholder: "Scania", modelPlaceholder: "R460",
    specs: [
      { key: "body_type", label: "Body", kind: "select", options: ["Tractor head", "Trailer", "Tipper", "Flatbed", "Tanker", "Box / van", "Other"] },
      { key: "axles", label: "Axles", kind: "number" },
      { key: "gvw_t", label: "Gross weight", kind: "number", unit: "t" },
      { key: "fuel", label: "Fuel", kind: "select", options: ["Diesel", "Petrol", "Electric", "LNG / CNG"] },
    ],
    qualification: "Heavy commercial technician", readings: ["Odometer", "Engine hours", "Fifth-wheel play", "Axle brake stroke"],
  },
  {
    key: "ac", singular: "Aircon unit", label: "Aircon / HVAC", assetClass: "other", meters: ["engine_hours"],
    identifierLabel: "Indoor unit serial / site tag", secondIdentifierLabel: "Outdoor unit serial", locationLabel: "Site and room", locationPlaceholder: "e.g. Mlimani City, 3rd floor server room",
    namePlaceholder: "e.g. Server room split 1", makePlaceholder: "Daikin", modelPlaceholder: "FTKF50",
    specs: [
      { key: "unit_type", label: "Unit type", kind: "select", options: ["Split", "Window", "Cassette", "Ducted", "Floor-standing", "VRF / VRV", "Package unit", "Chiller"] },
      { key: "capacity_btu", label: "Capacity", kind: "number", unit: "BTU/h", placeholder: "e.g. 18000" },
      { key: "refrigerant", label: "Refrigerant", kind: "select", options: ["R32", "R410A", "R22", "R134a", "R290", "R407C", "Other"] },
      { key: "inverter", label: "Inverter", kind: "select", options: YES_NO },
      { key: "power_supply", label: "Power supply", kind: "select", options: ["Single phase", "Three phase"] },
    ],
    qualification: "HVAC technician", readings: ["Supply temperature (°C)", "Return temperature (°C)", "Suction pressure (psi)", "Compressor current (A)"],
  },
  {
    key: "generators", singular: "Generator", label: "Generator", assetClass: "generator", meters: ["engine_hours"],
    identifierLabel: "Generator serial / tag", secondIdentifierLabel: "Engine serial", locationLabel: "Site", locationPlaceholder: "e.g. Tower site DSM-114",
    namePlaceholder: "e.g. Standby genset, Block B", makePlaceholder: "Cummins", modelPlaceholder: "C250D5",
    specs: [
      { key: "rating_kva", label: "Rating", kind: "number", unit: "kVA" },
      { key: "phase", label: "Phase", kind: "select", options: ["Single phase", "Three phase"] },
      { key: "fuel", label: "Fuel", kind: "select", options: ["Diesel", "Petrol", "Gas", "Hybrid"] },
      { key: "duty", label: "Use", kind: "select", options: ["Standby", "Prime", "Continuous"] },
      { key: "alternator", label: "Alternator make", kind: "text", placeholder: "e.g. Stamford" },
      { key: "ats", label: "Automatic transfer switch", kind: "select", options: YES_NO },
    ],
    qualification: "Electrical / generator technician", readings: ["Operating hours", "Load-bank test (kW)", "Battery CCA", "Coolant concentration"],
  },
  {
    key: "marine", singular: "Boat / marine engine", label: "Boat / marine engine", assetClass: "marine", meters: ["engine_hours"],
    identifierLabel: "Hull no. / registration", secondIdentifierLabel: "Engine serial", locationLabel: "Mooring / marina", locationPlaceholder: "e.g. Msasani marina, berth 12",
    namePlaceholder: "e.g. MV Kilwa dive boat", makePlaceholder: "Yamaha", modelPlaceholder: "F150",
    specs: [
      { key: "propulsion", label: "Engine type", kind: "select", options: ["Outboard", "Inboard", "Sterndrive", "Jet"] },
      { key: "engine_count", label: "Engines", kind: "number" },
      { key: "power_hp", label: "Power per engine", kind: "number", unit: "hp" },
      { key: "hull_length_m", label: "Hull length", kind: "number", unit: "m" },
      { key: "hull_material", label: "Hull", kind: "select", options: ["Fibreglass", "Aluminium", "Steel", "Wood", "Inflatable"] },
    ],
    qualification: "Marine engine technician", readings: ["Engine hours", "Gear oil (water check)", "Anode wear (%)", "Impeller condition"],
  },
  {
    key: "ships", singular: "Vessel", label: "Ship / commercial vessel", assetClass: "marine", meters: ["engine_hours"],
    identifierLabel: "IMO no. / vessel registration", secondIdentifierLabel: "Hull ID", locationLabel: "Home port", locationPlaceholder: "e.g. Dar es Salaam",
    namePlaceholder: "e.g. MV Mwanza", makePlaceholder: "Builder", modelPlaceholder: "Class / design",
    specs: [
      { key: "vessel_type", label: "Vessel type", kind: "select", options: ["Cargo", "Tanker", "Passenger / ferry", "Tug", "Fishing", "Offshore supply", "Other"] },
      { key: "gross_tonnage", label: "Gross tonnage", kind: "number", unit: "GT" },
      { key: "flag", label: "Flag", kind: "text" },
      { key: "main_engine", label: "Main engine", kind: "text", placeholder: "e.g. MAN 6L23/30" },
      { key: "class_society", label: "Class society", kind: "text", placeholder: "e.g. Bureau Veritas" },
    ],
    qualification: "Marine chief engineer / class surveyor", readings: ["Main engine hours", "Shaft bearing temperature", "Bilge alarm test", "Survey certificate ref."],
  },
  {
    key: "aviation", singular: "Aircraft", label: "Aircraft", assetClass: "aircraft", meters: ["flight_hours", "cycles"],
    identifierLabel: "Tail number (registration)", secondIdentifierLabel: "Manufacturer serial (MSN)", locationLabel: "Base / hangar", locationPlaceholder: "e.g. JNIA, Hangar 2",
    namePlaceholder: "e.g. 5H-ABC Caravan", makePlaceholder: "Cessna", modelPlaceholder: "208B Grand Caravan",
    specs: [
      { key: "engine_type", label: "Engine type", kind: "select", options: ["Piston", "Turboprop", "Turbofan / jet", "Turboshaft (helicopter)"] },
      { key: "engine_count", label: "Engines", kind: "number" },
      { key: "mtow_kg", label: "Max take-off weight", kind: "number", unit: "kg" },
      { key: "operator", label: "Operator / AOC holder", kind: "text" },
    ],
    qualification: "Licensed aircraft maintenance engineer", readings: ["Airframe hours", "Engine hours", "Landing cycles", "Release certificate ref."],
  },
  {
    key: "compressors", singular: "Compressor", label: "Air compressor", assetClass: "other", meters: ["engine_hours"],
    identifierLabel: "Unit serial / asset tag", locationLabel: "Site", locationPlaceholder: "e.g. Plant 2, workshop bay",
    namePlaceholder: "e.g. Main shop compressor", makePlaceholder: "Atlas Copco", modelPlaceholder: "GA 22",
    specs: [
      { key: "compressor_type", label: "Type", kind: "select", options: ["Screw", "Piston", "Scroll", "Centrifugal"] },
      { key: "pressure_bar", label: "Rated pressure", kind: "number", unit: "bar" },
      { key: "fad_m3min", label: "Air delivery", kind: "number", unit: "m³/min" },
      { key: "motor_kw", label: "Motor", kind: "number", unit: "kW" },
      { key: "dryer", label: "Dryer fitted", kind: "select", options: YES_NO },
    ],
    qualification: "Compressor technician", readings: ["Operating hours", "Discharge pressure (bar)", "Oil temperature (°C)", "Dryer dew point (°C)"],
  },
  {
    key: "mining_construction_ag", singular: "Machine", label: "Plant / construction / farm machine", assetClass: "plant", meters: ["engine_hours", "hydraulic_hours"],
    identifierLabel: "Serial / fleet tag", secondIdentifierLabel: "Chassis / PIN", locationLabel: "Site / project", locationPlaceholder: "e.g. Geita pit 3",
    namePlaceholder: "e.g. Excavator EX-04", makePlaceholder: "Caterpillar", modelPlaceholder: "320 GC",
    specs: [
      { key: "machine_type", label: "Machine", kind: "select", options: ["Excavator", "Wheel loader", "Dozer", "Grader", "Backhoe", "Crane", "Tractor", "Harvester", "Other"] },
      { key: "operating_weight_t", label: "Operating weight", kind: "number", unit: "t" },
      { key: "engine", label: "Engine", kind: "text", placeholder: "e.g. Cat C7.1" },
      { key: "attachments", label: "Attachments", kind: "text", placeholder: "e.g. bucket, breaker" },
    ],
    qualification: "Heavy plant technician", readings: ["Engine hours", "Hydraulic hours", "Hydraulic pressure (bar)", "Undercarriage wear (%)"],
  },
  {
    key: "ev_storage", singular: "EV or battery system", label: "EV / battery / solar storage", assetClass: "other", meters: ["km", "cycles"],
    identifierLabel: "VIN / battery pack serial", secondIdentifierLabel: "Inverter serial", locationLabel: "Site", locationPlaceholder: "e.g. Rooftop plant room",
    namePlaceholder: "e.g. Office backup battery", makePlaceholder: "BYD", modelPlaceholder: "Battery-Box Premium",
    specs: [
      { key: "system_type", label: "System", kind: "select", options: ["Electric vehicle", "Battery storage", "Solar + storage", "Inverter only"] },
      { key: "capacity_kwh", label: "Battery capacity", kind: "number", unit: "kWh" },
      { key: "chemistry", label: "Chemistry", kind: "select", options: ["LFP", "NMC", "Lead-acid", "Other"] },
      { key: "voltage_v", label: "Nominal voltage", kind: "number", unit: "V" },
      { key: "inverter", label: "Inverter make", kind: "text" },
    ],
    qualification: "High-voltage certified technician", readings: ["Odometer", "Battery health (%)", "Charge cycles", "Insulation resistance (MΩ)"],
  },
  {
    key: "custom", singular: "Equipment", label: "Other equipment", assetClass: "other",
    meters: ["engine_hours", "km", "miles", "hydraulic_hours", "flight_hours", "cycles"],
    identifierLabel: "Serial / asset tag", locationLabel: "Location", locationPlaceholder: "Where it is kept",
    namePlaceholder: "e.g. Pressure washer", makePlaceholder: "Make", modelPlaceholder: "Model",
    specs: [], qualification: null, readings: [],
  },
]

const BY_KEY = new Map(EQUIPMENT_TYPES.map(t => [t.key, t]))

/** The type for an industry key; workspace-custom industries fall back to "Other equipment". */
export function equipmentType(industryKey: string | null | undefined): EquipmentType {
  return BY_KEY.get(String(industryKey ?? "")) ?? BY_KEY.get("custom")!
}

export const METER_NAME: Record<MeterUnit, string> = {
  km: "Kilometres", miles: "Miles", engine_hours: "Engine / run hours", hydraulic_hours: "Hydraulic hours", flight_hours: "Flight hours", cycles: "Cycles",
}

/** Industries whose service must be signed off by a licensed person (mirrors gereji-api checkQualifiedSignOff). */
export function needsLicensedSignOff(industryKey: string | null | undefined, assetClass?: string | null, specialistMeta?: unknown): boolean {
  if (industryKey === "aviation") return true
  if (assetClass && ["aircraft", "helicopter", "aviation", "drone", "airframe"].includes(assetClass)) return true
  return Boolean((specialistMeta as { requires_qualified_signoff?: boolean } | null)?.requires_qualified_signoff)
}

/** "18,000 BTU/h", "Three phase", "—". */
export function formatSpec(field: SpecField, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—"
  if (field.kind === "number" && typeof value === "number") return `${value.toLocaleString("en-GB")}${field.unit ? ` ${field.unit}` : ""}`
  const n = Number(value)
  if (field.kind === "number" && Number.isFinite(n)) return `${n.toLocaleString("en-GB")}${field.unit ? ` ${field.unit}` : ""}`
  return String(value)
}
