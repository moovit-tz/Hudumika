import { equipmentType, type MeterUnit } from "./equipment-types"
import { baseIndustry } from "./industry-work"

/**
 * How the workshop screens talk about what they service. A garage that only does aircons reads
 * "Aircon units" and "Run hours"; one that does several reads "Units" until an industry is chosen.
 * Client-safe.
 */

export const INDUSTRY_COOKIE = "gulax-industry"

export type WorkspaceIndustry = { key: string; name: string; isDefault: boolean }

/**
 * Service-desk lists whose records differ by industry, so the selector shows (and filters) there.
 * Parts, warranty, invoices, assets, hire, analytics and reports cover the whole business and ignore it.
 */
const INDUSTRY_PAGES = ["gms", "vehicles", "jobcards", "estimates", "reminders", "bookings", "services"]
/** Lists and figures only: one record, or a form that asks for its own unit, has nothing to filter. */
export function showsIndustry(pathname: string): boolean {
  const [area, sub] = pathname.replace(/^\/dashboard\/?/, "").split("/")
  if (!INDUSTRY_PAGES.includes(area)) return false
  return !sub
}

const PLURAL: Record<string, string> = {
  cars: "vehicles", motorcycles: "motorcycles", bajaj: "three-wheelers", trucks_trailers: "trucks and trailers", ac: "aircon units",
  generators: "generators", marine: "boats", ships: "vessels", aviation: "aircraft", compressors: "compressors",
  mining_construction_ag: "machines", ev_storage: "EV and battery systems",
}
const SINGULAR: Record<string, string> = { trucks_trailers: "truck", marine: "boat", ev_storage: "EV or battery system" }
const ROAD = new Set(["cars", "motorcycles", "bajaj", "trucks_trailers"])
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export type UnitWords = { one: string; many: string; One: string; Many: string; /** Label of the plate, serial or tail number. */ id: string; search: string }

export function unitWords(industry: string | null | undefined, all: Pick<WorkspaceIndustry, "key">[] = []): UnitWords {
  const words = (one: string, many: string, id: string, search: string): UnitWords => ({ one, many, One: cap(one), Many: cap(many), id, search })
  const key = industry ?? (all.length === 1 ? all[0].key : null)
  if (!key) {
    return all.length && !all.every(i => ROAD.has(i.key))
      ? words("unit", "units", "Plate / serial", "Search plate, serial, model, owner…")
      : words("vehicle", "vehicles", "Plate", "Search plate, model, owner…")
  }
  if (!PLURAL[key]) return words("unit", "units", "Serial / tag", "Search serial, model, owner…")
  const t = equipmentType(key)
  const one = SINGULAR[key] ?? t.singular.charAt(0).toLowerCase() + t.singular.slice(1)
  const id = ROAD.has(key) ? "Plate" : key === "aviation" ? "Tail no." : key === "ships" ? "IMO / reg." : key === "marine" ? "Hull no." : "Serial"
  return words(one, PLURAL[key], id, `Search ${id === "Plate" ? "plate" : id.replace(" no.", " number").replace("IMO / reg.", "IMO number").toLowerCase()}, model, owner…`.replace("imo", "IMO"))
}

/** "an aircon unit", "a generator". */
export const withArticle = (one: string) => `${/^(ai|ev)/i.test(one) ? "an" : "a"} ${one}`

/** Vehicles with a number plate, an odometer, fuel and motor cover. Everything else is equipment. */
export const isRoadVehicle = (industry: string | null | undefined) => ROAD.has(industry ?? "cars")

const METER_SHORT: Record<MeterUnit, string> = { km: "km", miles: "mi", engine_hours: "h", hydraulic_hours: "h", flight_hours: "flight h", cycles: "cycles" }
const METER_LABEL: Record<MeterUnit, string> = {
  km: "Odometer", miles: "Odometer", engine_hours: "Run hours", hydraulic_hours: "Hydraulic hours", flight_hours: "Flight hours", cycles: "Cycles",
}
export function unitMeter(industry: string | null | undefined, meterType?: string | null): { unit: MeterUnit; label: string; short: string } {
  const unit = (meterType && meterType in METER_SHORT ? meterType : equipmentType(industry ?? "cars").meters[0]) as MeterUnit
  return { unit, label: METER_LABEL[unit], short: METER_SHORT[unit] }
}
/** "84,200 km", "1,200 h", "—". */
export function formatMeter(value: number | null | undefined, industry: string | null | undefined, meterType?: string | null): string {
  return value === null || value === undefined ? "—" : `${value.toLocaleString("en-GB", { maximumFractionDigits: 1 })} ${unitMeter(industry, meterType).short}`
}

/** What reception ticks off when the unit comes in (or the technician reaches it). */
const VEHICLE_CHECKS = [
  "SPARE TYRE", "JACK & SPANNER", "VEHICLE DOCUMENTS", "FIRE EXTINGUISHER", "FIRST AID KIT", "CAR RADIO/STEREO", "FLOOR MATS", "WHEEL COVERS",
  "ALL TYRES GOOD", "WINDSCREEN INTACT", "ALL LIGHTS WORK", "WIPERS WORKING", "AC FUNCTIONAL", "SEAT BELTS OK", "DASHBOARD LIGHTS OK", "MIRRORS INTACT",
]
const CHECKS: Record<string, string[]> = {
  motorcycles: ["DOCUMENTS", "HELMET", "TOOL KIT", "MIRRORS INTACT", "ALL LIGHTS WORK", "HORN WORKS", "CHAIN CONDITION OK", "TYRES GOOD", "BRAKES RESPOND", "SEAT INTACT"],
  bajaj: ["DOCUMENTS", "SPARE TYRE", "JACK & SPANNER", "CANOPY INTACT", "WINDSCREEN INTACT", "ALL LIGHTS WORK", "HORN WORKS", "TYRES GOOD", "BRAKES RESPOND", "SEATS INTACT"],
  trucks_trailers: ["DOCUMENTS", "SPARE WHEEL", "JACK & TOOLS", "FIRE EXTINGUISHER", "WARNING TRIANGLES", "WHEEL CHOCKS", "CURTAINS / TARPAULIN", "AIR LINES INTACT", "ALL LIGHTS WORK", "TYRES GOOD", "MIRRORS INTACT", "TACHOGRAPH OK"],
  ac: ["POWER REACHES UNIT", "REMOTE / THERMOSTAT PRESENT", "FILTERS FITTED", "DRAIN LINE CLEAR", "NO WATER LEAK", "OUTDOOR FAN TURNS", "PIPE INSULATION INTACT", "BRACKETS SECURE", "NO UNUSUAL NOISE", "SAFE ACCESS TO UNIT"],
  generators: ["BATTERY CONNECTED", "FUEL IN TANK", "OIL LEVEL OK", "COOLANT LEVEL OK", "NO FUEL OR OIL LEAK", "CONTROL PANEL LIGHTS UP", "EMERGENCY STOP WORKS", "BELTS INTACT", "EXHAUST SECURE", "CANOPY & LOCKS INTACT"],
  marine: ["REGISTRATION PAPERS", "LIFE JACKETS", "FIRE EXTINGUISHER", "BILGE PUMP WORKS", "BATTERY SECURE", "FUEL LINES SOUND", "PROPELLER UNDAMAGED", "ANODES PRESENT", "NAVIGATION LIGHTS WORK", "HULL DRY"],
  ships: ["CERTIFICATES ON BOARD", "PERMIT TO WORK", "FIRE SYSTEM READY", "BILGE ALARM WORKS", "SHORE POWER CONNECTED", "ENGINE LOG BOOK", "LIFE-SAVING GEAR IN PLACE", "GANGWAY SAFE", "NO OIL LEAK", "STEERING GEAR OK"],
  aviation: ["TECH LOG PRESENT", "AIRWORTHINESS PAPERS", "COVERS & PLUGS FITTED", "CHOCKS IN PLACE", "BATTERY DISCONNECTED", "FUEL STATE RECORDED", "PITOT COVERS FITTED", "NO VISIBLE LEAKS", "TYRES GOOD", "OPEN DEFECTS READ"],
  compressors: ["POWER ISOLATED", "TANK DRAINED", "OIL LEVEL OK", "NO AIR LEAK", "PRESSURE GAUGE READS", "SAFETY VALVE FITTED", "BELTS OR COUPLING INTACT", "INTAKE FILTER FITTED", "DRYER RUNNING", "VENTILATION CLEAR"],
  mining_construction_ag: ["KEYS HANDED OVER", "LOG BOOK", "FIRE EXTINGUISHER", "ATTACHMENTS LISTED", "NO HYDRAULIC LEAK", "TRACKS OR TYRES GOOD", "CAB GLASS INTACT", "LIGHTS & BEACON WORK", "SEAT BELT OK", "ISOLATOR WORKS"],
  ev_storage: ["HIGH-VOLTAGE ISOLATED", "CHARGING CABLE PRESENT", "NO FAULT LIGHTS", "CASING UNDAMAGED", "NO SWELLING OR HEAT", "VENTILATION CLEAR", "INVERTER DISPLAY ON", "EARTHING CONNECTED", "BREAKERS LABELLED", "WARNING LABELS PRESENT"],
}
const GENERIC_CHECKS = ["KEYS OR CONTROLS HANDED OVER", "MANUAL OR LOG BOOK", "ACCESSORIES LISTED", "CASING UNDAMAGED", "NO VISIBLE LEAK", "POWER CABLE INTACT", "SAFETY GUARDS FITTED", "SWITCHES ON"]
export const checkinItems = (industry: string | null | undefined): string[] =>
  baseIndustry(industry) === "cars" ? VEHICLE_CHECKS : CHECKS[baseIndustry(industry)] ?? GENERIC_CHECKS

/** Carries a fuel gauge worth recording at check-in. */
export const hasFuelGauge = (industry: string | null | undefined) => !["ac", "compressors", "ev_storage", "custom"].includes(industry ?? "cars") && (industry ?? "cars") in PLURAL

const COMPLAINTS: Record<string, string> = {
  ac: "e.g. not cooling, water dripping indoors, noisy outdoor fan", generators: "e.g. won't start on mains failure, low output, oil leak",
  marine: "e.g. hard to start, losing power, steering stiff", ships: "e.g. main engine overheating, bilge alarm, shaft vibration",
  aviation: "e.g. 100-hour inspection, rough magneto, brake wear", compressors: "e.g. slow to build pressure, oil in the air line, trips on start",
  mining_construction_ag: "e.g. weak hydraulics, track off, engine overheating", ev_storage: "e.g. not charging, capacity dropped, inverter fault code",
  motorcycles: "e.g. hard to start, chain noise, weak brakes", bajaj: "e.g. loses power uphill, steering play, weak brakes",
}
export const complaintExample = (industry: string | null | undefined) =>
  COMPLAINTS[baseIndustry(industry)] ?? (isRoadVehicle(industry) ? "e.g. engine noise on start-up, brakes feel soft, oil change due" : "e.g. what stopped working, and when")
