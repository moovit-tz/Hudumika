/**
 * The inspection sheet each industry fills in: points graded OK, attention or critical, one number
 * per position (tyres by wheel, brakes by axle, voltage by phase) and single readings.
 *
 * Cars keep the sheet they always had (jobcards/[id]/edit/_page-client.tsx), whose answers are
 * already stored on jobs; everything else is saved as `points`, `grid` and `readings` beside
 * "workflow" in the job card's inspection JSON. Client-safe.
 */
import { baseIndustry } from "./industry-work"

export type InspectionSheet = {
  sections: { title: string; items: string[] }[]
  grid?: { title: string; positions: string[]; rows: { key: string; label: string }[] }
  readings: string[]
}
const TYRES = [{ key: "tread", label: "Tread (mm)" }, { key: "psi", label: "Pressure (PSI)" }, { key: "lining", label: "Brake lining (mm)" }]

const SHEETS: Record<string, InspectionSheet> = {
  motorcycles: {
    sections: [
      { title: "Engine and drive", items: ["Engine oil", "Air filter", "Spark plug", "Clutch and gears", "Chain and sprockets", "Exhaust"] },
      { title: "Chassis and brakes", items: ["Front forks", "Rear shocks", "Steering bearings", "Wheel bearings", "Brake shoes or pads", "Frame and stands"] },
      { title: "Electrical and controls", items: ["Battery and charging", "Headlight", "Indicators and brake light", "Horn", "Throttle and cables", "Levers and pedals"] },
    ],
    grid: { title: "Tyres and brakes", positions: ["Front", "Rear"], rows: TYRES },
    readings: ["Chain slack (mm)", "Charging voltage (V)"],
  },
  bajaj: {
    sections: [
      { title: "Engine and drive", items: ["Engine oil", "Air filter", "Spark plug", "Clutch and gear cables", "Differential oil", "Drive shafts and boots"] },
      { title: "Chassis and brakes", items: ["Kingpin and steering", "Front shock", "Rear trailing arms", "Wheel bearings", "Brake shoes and fluid", "Parking brake"] },
      { title: "Body and electrical", items: ["Canopy and frame", "Windscreen and wiper", "Passenger seat and rails", "Lights and indicators", "Horn", "Battery and charging"] },
    ],
    grid: { title: "Tyres and brakes", positions: ["Front", "Rear L", "Rear R"], rows: TYRES },
    readings: ["Steering play (mm)", "Charging voltage (V)"],
  },
  trucks_trailers: {
    sections: [
      { title: "Engine and cab", items: ["Engine oil and leaks", "Coolant and hoses", "Belts and turbo", "Fuel system", "Steering play", "Mirrors, glass and wipers"] },
      { title: "Air and chassis", items: ["Air lines and tanks", "Brake chambers and adjusters", "Springs and air bags", "Propshaft and differentials", "Chassis cracks", "Exhaust and SCR"] },
      { title: "Coupling and trailer", items: ["Fifth wheel", "Kingpin", "Landing legs", "Trailer lights", "Deck, curtains or doors", "Underrun and mudguards"] },
    ],
    grid: { title: "By axle", positions: ["1", "2", "3", "4", "5", "6"], rows: [...TYRES, { key: "stroke", label: "Brake stroke (mm)" }] },
    readings: ["Air build-up time (s)", "Fifth-wheel play (mm)"],
  },
  ac: {
    sections: [
      { title: "Indoor unit", items: ["Filters", "Evaporator coil", "Blower fan", "Drain pan and pipe", "Thermostat and remote", "Casing and louvres"] },
      { title: "Outdoor unit", items: ["Condenser coil", "Fan and motor", "Compressor", "Capacitor and contactor", "Brackets and mounts", "Casing and rust"] },
      { title: "Pipes and power", items: ["Pipe insulation", "Flare joints (leaks)", "Cable and isolator", "Breaker size", "Earthing", "Wall sleeve sealed"] },
    ],
    readings: ["Supply temperature (°C)", "Return temperature (°C)", "Suction pressure (psi)", "Discharge pressure (psi)", "Compressor current (A)", "Supply voltage (V)"],
  },
  generators: {
    sections: [
      { title: "Engine", items: ["Oil level and condition", "Coolant and radiator", "Belts and hoses", "Air filter", "Fuel filter and water trap", "Exhaust"] },
      { title: "Alternator and control", items: ["Control panel and alarms", "AVR and voltage", "Emergency stop", "Cables and lugs", "Earthing", "Changeover switch"] },
      { title: "Battery, fuel and canopy", items: ["Battery and terminals", "Battery charger", "Fuel tank and lines", "Anti-vibration mounts", "Canopy and locks", "Ventilation"] },
    ],
    grid: { title: "By phase", positions: ["L1", "L2", "L3"], rows: [{ key: "volts", label: "Voltage (V)" }, { key: "amps", label: "Current (A)" }] },
    readings: ["Frequency (Hz)", "Load carried (kW)", "Oil pressure (bar)", "Coolant temperature (°C)", "Battery voltage (V)"],
  },
  marine: {
    sections: [
      { title: "Engine", items: ["Engine oil", "Gear oil (no water)", "Impeller and thermostat", "Fuel filter and water trap", "Plugs or injectors", "Trim and tilt"] },
      { title: "Hull and gear", items: ["Hull and gelcoat", "Anodes", "Propeller and shaft", "Through-hulls and valves", "Steering", "Deck fittings"] },
      { title: "Electrical and safety", items: ["Batteries and isolator", "Bilge pump and float switch", "Navigation lights", "Radio and plotter", "Extinguisher and flares", "Life jackets"] },
    ],
    grid: { title: "By engine", positions: ["Port", "Starboard"], rows: [{ key: "hours", label: "Engine hours" }, { key: "compression", label: "Compression (psi)" }, { key: "rpm", label: "Full throttle (rpm)" }] },
    readings: ["Hull moisture (%)", "Anode wear (%)"],
  },
  ships: {
    sections: [
      { title: "Engine room", items: ["Main engine", "Auxiliary engines", "Purifiers", "Pumps and sea valves", "Shaft and stern tube", "Bilge and oily water separator"] },
      { title: "Hull and deck", items: ["Hull plating", "Coating", "Rudder and steering gear", "Anchor and windlass", "Cranes and winches", "Hatches and watertight doors"] },
      { title: "Safety and class", items: ["Fire detection and pumps", "Lifeboats and rafts", "Emergency generator", "Navigation equipment", "Alarms and trips", "Certificates in date"] },
    ],
    readings: ["Main engine hours", "Shaft bearing temperature (°C)", "Stern tube clearance (mm)", "Lowest plate thickness (mm)"],
  },
  aviation: {
    sections: [
      { title: "Powerplant", items: ["Engine and mounts", "Oil and filter (metal)", "Ignition and plugs", "Exhaust and heat exchanger", "Fuel system", "Propeller or rotor"] },
      { title: "Airframe and gear", items: ["Fuselage and skins", "Wings and control surfaces", "Control cables and hinges", "Landing gear", "Tyres and brakes", "Windows and doors"] },
      { title: "Cabin and avionics", items: ["Instruments", "Radios and transponder", "Pitot and static", "Battery and lights", "Seats and belts", "Locator beacon and extinguisher"] },
    ],
    grid: { title: "Cylinder compressions", positions: ["1", "2", "3", "4", "5", "6"], rows: [{ key: "left", label: "Left engine (/80)" }, { key: "right", label: "Right engine (/80)" }] },
    readings: ["Airframe hours", "Engine hours", "Landings", "Release certificate no."],
  },
  compressors: {
    sections: [
      { title: "Compressor", items: ["Oil level and condition", "Oil separator", "Air and oil filters", "Belts or coupling", "Airend noise", "Cooler"] },
      { title: "Pressure system", items: ["Tank outside", "Tank drain", "Safety valve", "Pressure gauge", "Hoses and joints", "Non-return valve"] },
      { title: "Electrical and air quality", items: ["Motor and starter", "Controller and sensors", "Emergency stop", "Dryer", "Line filters", "Ventilation"] },
    ],
    readings: ["Discharge pressure (bar)", "Oil temperature (°C)", "Motor current (A)", "Dryer dew point (°C)", "Tank thickness (mm)"],
  },
  mining_construction_ag: {
    sections: [
      { title: "Engine and cab", items: ["Engine oil and leaks", "Coolant and radiator", "Air filter", "Belts and hoses", "Gauges and alarms", "Cab, seat and belt"] },
      { title: "Hydraulics and structure", items: ["Pump and valves", "Cylinders", "Hoses and fittings", "Boom, arm and welds", "Pins and bushes", "Bucket, blade or implement"] },
      { title: "Drive and safety", items: ["Tracks or tyres", "Rollers, idlers, sprockets", "Final drives or axles", "Slew ring or articulation", "Brakes", "Beacon, reverse alarm, lights"] },
    ],
    grid: { title: "Tracks or tyres", positions: ["Front L", "Front R", "Rear L", "Rear R"], rows: [{ key: "wear", label: "Wear (%)" }, { key: "psi", label: "Pressure (PSI)" }] },
    readings: ["Hydraulic pressure (bar)", "Track sag (mm)", "Oil sample no."],
  },
  ev_storage: {
    sections: [
      { title: "Battery", items: ["Casing and seals", "No swelling or heat", "Coolant loop", "Contactors and fuses", "Battery management", "Cell balance"] },
      { title: "Power and charging", items: ["Inverter", "On-board charger or MPPT", "DC-DC converter", "Charging port and cable", "High-voltage cables", "Breakers and isolators"] },
      { title: "Vehicle or site safety", items: ["Brakes", "Motor and reduction gear", "Tyres and suspension", "Earthing", "Warning labels", "Fault codes"] },
    ],
    readings: ["State of health (%)", "Charge cycles", "Cell spread (mV)", "Insulation resistance (MΩ)", "Battery voltage (V)"],
  },
  custom: {
    sections: [
      { title: "Condition", items: ["Casing and frame", "Moving parts", "Seals and leaks", "Fixings"] },
      { title: "Power and control", items: ["Cable and plug", "Switches and display", "Protection and earthing", "Sensors"] },
      { title: "Safety and use", items: ["Guards", "Emergency stop", "Labels", "Runs to spec"] },
    ],
    readings: ["Main reading", "Second reading"],
  },
}

/** Null for cars, which use their own sheet. */
export function inspectionSheet(industry: string | null | undefined): InspectionSheet | null {
  const base = baseIndustry(industry)
  return base === "cars" ? null : SHEETS[base] ?? SHEETS.custom
}

export type PointStatus = "ok" | "attention" | "critical" | null
export type SheetAnswers = { points: Record<string, PointStatus>; grid: Record<string, Record<string, string>>; readings: Record<string, string>; notes: string }

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)

export function readAnswers(base: Record<string, unknown>): SheetAnswers {
  return {
    points: (isObj(base.points) ? base.points : {}) as SheetAnswers["points"],
    grid: (isObj(base.grid) ? base.grid : {}) as SheetAnswers["grid"],
    readings: (isObj(base.readings) ? base.readings : {}) as SheetAnswers["readings"],
    notes: typeof base.notes === "string" ? base.notes : "",
  }
}

export type InspectionResults = {
  ok: number; attention: number; critical: number; total: number
  /** Worst first. */
  findings: { item: string; status: "attention" | "critical" }[]
  readings: [string, string][]
  notes: string
}

/** Every graded point and reading, whichever sheet was used. */
export function inspectionResults(base: Record<string, unknown>): InspectionResults {
  const graded: [string, unknown][] = [], readings: [string, string][] = []
  for (const sec of ["points", "interior", "underhood", "underVehicle"]) {
    const v = base[sec]
    if (isObj(v)) graded.push(...Object.entries(v))
  }
  const wheels: [string, string, Record<string, string>][] = [["tires", "Tyre", { tread: "tread (mm)", pressure: "pressure (PSI)" }], ["brakes", "Brake", { thickness: "pad (mm)" }]]
  for (const [sec, name, fields] of wheels) {
    const all = base[sec]
    if (!isObj(all)) continue
    for (const [wheel, v] of Object.entries(all)) {
      if (!isObj(v)) continue
      graded.push([`${name} ${wheel}`, v.status])
      for (const [f, label] of Object.entries(fields)) if (v[f]) readings.push([`${name} ${wheel} ${label}`, String(v[f])])
    }
  }
  const a = readAnswers(base)
  const rows = Object.values(SHEETS).flatMap(s => s.grid?.rows ?? [])
  for (const [row, by] of Object.entries(a.grid)) {
    for (const [pos, v] of Object.entries(by ?? {})) if (v) readings.push([`${rows.find(r => r.key === row)?.label ?? row}, ${pos}`, String(v)])
  }
  for (const [name, v] of Object.entries(a.readings)) if (v) readings.push([name, String(v)])

  const of = (s: "attention" | "critical") => graded.filter(([, v]) => v === s).map(([item]) => ({ item, status: s }))
  const critical = of("critical"), attention = of("attention"), ok = graded.filter(([, v]) => v === "ok").length
  return { ok, attention: attention.length, critical: critical.length, total: ok + attention.length + critical.length, findings: [...critical, ...attention], readings, notes: a.notes }
}
