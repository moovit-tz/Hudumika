/**
 * How each industry actually does its work: the kinds of job it takes in, what must be safe before
 * anyone starts, what the diagnosis has to contain, how the finished work is proved, and what
 * handing it back means. An aircon is commissioned on a wall, an aircraft is released to service by
 * a licensed engineer, a car is road tested and collected.
 *
 * The seven stages stay the same for everyone (Hudumika enforces the moves between them); this
 * decides the checks inside each stage (see jobcards/[id]/job-steps.tsx). The kind and place are
 * chosen on the New Job Card wizard and kept in inspection.workflow (lib/job-workflow.ts).
 * Inspection sheets per industry are in lib/inspection-sheets.ts.
 *
 * Check ids are stored on job cards: never rename one, and give a new check a new id. Client-safe.
 */

/** Which set of steps a kind of work follows. */
export type WorkFlow = "repair" | "service" | "inspect" | "install" | "finish"
export type WorkPlace = "workshop" | "site"

export type WorkCheck = {
  id: string; label: string; hint?: string
  /** Shown, but the job can move on without it. */
  optional?: boolean
  /** No photo or report to attach. */
  noProof?: boolean
}
export type WorkKind = {
  key: string; label: string; hint: string; flow: WorkFlow
  /** Where this kind is normally done, when it differs from the industry. */
  place?: WorkPlace
  /** Replaces the industry's finishing checks for this kind. */
  quality?: WorkCheck[]
  /** Example of what to write for this kind. */
  example?: string
}
export type IndustryWork = {
  /** Where the work is normally done; the wizard lets staff change it for one job. */
  place: WorkPlace
  kinds: WorkKind[]
  /** Must be true before work starts. */
  safety: WorkCheck[]
  /** Readings worth writing down while diagnosing. */
  readings: string
  report: { label: string; hint: string }
  /** Proof that a repair or service worked. */
  quality: WorkCheck[]
  /** Proof that a new installation works. */
  commission: WorkCheck[]
  /** Who must sign before it goes back into use. */
  signoff?: WorkCheck[]
}

const c = (id: string, label: string, hint?: string, extra: Partial<WorkCheck> = {}): WorkCheck => ({ id, label, ...(hint ? { hint } : {}), ...extra })
const k = (key: string, label: string, hint: string, flow: WorkFlow, extra: Partial<WorkKind> = {}): WorkKind => ({ key, label, hint, flow, ...extra })
const callout = (hint: string, extra: Partial<WorkKind> = {}) => k("callout", "Breakdown callout", hint, "repair", { place: "site", ...extra })
const NO_PROOF = { noProof: true } as const
const VIDEO = "A short video is good proof"

const CLEAN = c("clean", "Cleaned, and old parts bagged for the customer")
const LEVELS = c("levels", "Fasteners torqued and fluid levels topped up", undefined, NO_PROOF)
const WHEELS = c("wheels", "Wheel nuts torqued and tyre pressures set", undefined, NO_PROOF)
const COLOUR = c("colour", "Colour and finish match in daylight", "Photograph the panel beside the one next to it")
const PAINT = [
  COLOUR,
  c("gaps", "Panels line up; doors, bonnet and lights close properly"),
  c("refit", "Trims, lamps and badges refitted and working"),
  c("polish", "Masking and overspray removed, vehicle washed"),
]
const FITTED = [
  c("works", "Everything fitted works", VIDEO),
  c("trim", "Trims refitted, wiring secured and fused"),
  c("shown", "Customer shown how to use it", undefined, NO_PROOF),
]
const ALIGN = c("align", "Alignment and balance within spec", "Attach the alignment printout")

export const INDUSTRY_WORK: Record<string, IndustryWork> = {
  cars: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Something is wrong and needs finding", "repair"),
      k("service", "Routine service", "Oil, filters and scheduled checks", "service", { example: "e.g. 10,000 km service, oil change due" }),
      k("inspect", "Inspection", "Pre-purchase or roadworthiness check", "inspect", { example: "e.g. check this car before I buy it" }),
      k("tyres", "Tyres and alignment", "Tyres, balancing, wheel alignment", "service", { quality: [WHEELS, ALIGN, c("steer", "Drives straight, no vibration")], example: "e.g. pulls to the left, two new tyres" }),
      k("body", "Body and paint", "Dents, panels and respray", "finish", { quality: PAINT, example: "e.g. front bumper cracked, respray left door" }),
      k("fit", "Accessories and care", "Audio, tint, lights, detailing", "finish", { quality: FITTED, example: "e.g. fit reverse camera, tint all windows" }),
      callout("The car can't be driven here", { example: "e.g. won't start, parked at the office" }),
    ],
    safety: [c("lift", "Safely lifted and supported, battery isolated if needed", "Jack stands or lift locks on before going under", NO_PROOF)],
    readings: "Fault codes, battery voltage, tyre tread and brake pad thickness",
    report: { label: "OBD scan report attached", hint: "Attach the scan tool's report (PDF, CSV) or a photo of the codes" },
    quality: [c("test", "Road test passed", VIDEO), c("leaks", "No leaks, warning lights or loose fittings"), LEVELS, CLEAN],
    commission: FITTED,
  },
  motorcycles: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Something is wrong and needs finding", "repair"),
      k("service", "Routine service", "Oil, chain, valves and cables", "service", { example: "e.g. oil change and chain adjustment" }),
      k("tyres", "Tyres and wheels", "Tubes, tyres, spokes and bearings", "service", {
        quality: [c("truing", "Wheels true, axle nuts and cotter pins secured"), c("pressure", "Tyre pressures set", undefined, NO_PROOF), c("chain", "Chain tension and wheel alignment set")],
        example: "e.g. rear tyre worn, puncture",
      }),
      k("body", "Accident and paint", "Frame, forks, tank and fairings", "finish", {
        quality: [c("straight", "Frame and forks straight", "Attach the measurement or a photo"), COLOUR, c("controls", "Levers, pedals and lights work")],
        example: "e.g. fell on the left side, bent handlebar",
      }),
      k("inspect", "Inspection", "Pre-purchase or fleet check", "inspect", { example: "e.g. check 10 delivery motorcycles" }),
      callout("The motorcycle can't be ridden here", { example: "e.g. won't start, left at the stage" }),
    ],
    safety: [c("stand", "On a firm stand, engine cool, ignition off", undefined, NO_PROOF)],
    readings: "Chain slack, brake wear, tyre pressure and charging voltage",
    report: { label: "Test readings attached", hint: "A photo of the meter or tester is enough" },
    quality: [c("test", "Test ride passed: gears, brakes, steering", VIDEO), c("chain", "Chain tension and wheel alignment set"), c("leaks", "No leaks, and all lights and the horn work"), CLEAN],
    commission: FITTED,
  },
  bajaj: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Something is wrong and needs finding", "repair"),
      k("service", "Routine service", "Oil, plug, cables and greasing", "service", { example: "e.g. service due, weak pulling uphill" }),
      k("body", "Body and canopy", "Canopy, welding, seats and paint", "finish", {
        quality: [c("weld", "Welds sound and painted over"), c("canopy", "Canopy, seats and windscreen secure"), COLOUR],
        example: "e.g. canopy torn, floor rusted",
      }),
      k("tyres", "Tyres and steering", "Tyres, kingpin and bearings", "service", { quality: [WHEELS, c("play", "No steering play, drives straight")], example: "e.g. front tyre worn on one side" }),
      k("inspect", "Inspection", "Licence or fleet check", "inspect", { example: "e.g. check before the licence renewal" }),
      callout("It can't be driven here", { example: "e.g. stopped on the road, clutch cable broken" }),
    ],
    safety: [c("stand", "Supported on stands, engine cool, ignition off", undefined, NO_PROOF)],
    readings: "Differential oil, steering play, brake balance and charging voltage",
    report: { label: "Test readings attached", hint: "A photo of the meter or tester is enough" },
    quality: [c("test", "Road test passed with a load", VIDEO), c("brakes", "Brakes pull evenly on all wheels"), c("leaks", "No leaks, and all lights and the horn work"), CLEAN],
    commission: FITTED,
  },
  trucks_trailers: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Something is wrong and needs finding", "repair"),
      k("service", "Planned service", "PM service, filters and greasing", "service", { example: "e.g. PM-A service at 20,000 km" }),
      k("brakes", "Brakes and axles", "Air brakes, hubs and bearings", "repair", { example: "e.g. air leak, rear axle brake hot" }),
      k("trailer", "Trailer and coupling", "Kingpin, fifth wheel, lights, deck", "repair", {
        quality: [c("couple", "Coupled and uncoupled safely, kingpin locks"), c("brakes", "Air brakes hold and release on every axle"), c("lights", "All trailer lights work"), WHEELS],
        example: "e.g. trailer lights dead, landing leg bent",
      }),
      k("tyres", "Tyres and alignment", "Tyres, rims and axle alignment", "service", {
        quality: [c("retorque", "Wheel nuts torqued; retorque due after 50–100 km"), ALIGN], example: "e.g. inner tyre worn on axle 3",
      }),
      k("body", "Body and paint", "Cab, chassis welding, branding", "finish", { quality: [c("weld", "Welds sound and rust-proofed"), ...PAINT], example: "e.g. cab dented, paint fleet colours" }),
      k("inspect", "Roadworthiness inspection", "Before a trip, or for the authority", "inspect", { example: "e.g. check before the trip to Tunduma" }),
      callout("Stopped on the road or at a customer", { example: "e.g. stopped at Chalinze, gearbox stuck, loaded" }),
    ],
    safety: [c("chocks", "Wheels chocked, air released, cab locked if tilted", undefined, NO_PROOF), c("load", "Load secured or removed", undefined, NO_PROOF)],
    readings: "Air pressure build-up, brake stroke per axle, fifth-wheel play and fault codes",
    report: { label: "Truck scan or brake test report attached", hint: "Attach the report (PDF, CSV) or a photo of the display" },
    quality: [
      c("test", "Road test passed, loaded if possible", VIDEO), c("brakes", "Air brakes hold and release on every axle"), c("leaks", "No air, oil, fuel or coolant leaks"),
      c("retorque", "Wheel nuts torqued; retorque due after 50–100 km"), CLEAN,
    ],
    commission: FITTED,
  },
  ac: {
    place: "site",
    kinds: [
      k("repair", "Repair", "Not cooling, leaking or noisy", "repair"),
      k("service", "Service and clean", "Filters, coils, drain and gas check", "service", { example: "e.g. quarterly service, 6 units" }),
      k("install", "New installation", "Fit and commission a new unit", "install", { example: "e.g. install 18,000 BTU split in the boardroom" }),
      k("move", "Move a unit", "Take down, move and refit", "install", { example: "e.g. move the unit from office 2 to reception" }),
      k("coldroom", "Cold room", "Cold rooms, freezers and reefers", "repair", {
        quality: [c("temp", "Reaches and holds its set temperature", "Photograph the controller"), c("defrost", "Defrost cycle and drain heater work"), c("alarm", "Door seal, light and high-temperature alarm work")],
        example: "e.g. cold room stuck at 9 °C",
      }),
      k("inspect", "Inspection or site survey", "Condition report or load calculation", "inspect", { example: "e.g. survey a new office for 5 units" }),
      callout("Cooling has stopped and it can't wait", { example: "e.g. server room at 34 °C, unit off" }),
    ],
    safety: [c("isolate", "Power isolated and locked off", "Photograph the lock or tag"), c("height", "Ladder, harness and area below made safe", undefined, NO_PROOF)],
    readings: "Supply and return temperature, suction pressure and compressor current",
    report: { label: "Pressure and temperature readings attached", hint: "Photograph the gauges and thermometer" },
    quality: [
      c("cooling", "Cools to set temperature", "Photograph supply and return temperature"), c("gas", "No refrigerant leak", "Write any gas added in a note"),
      c("drain", "Drain runs clear, no water indoors"), c("noise", "Runs quietly, covers and filters back on"),
    ],
    commission: [
      c("vacuum", "Pipework pressure tested and vacuumed", "Photograph the gauge"), c("charge", "Refrigerant charge set", "Write the amount in a note"), c("cooling", "Cools to set temperature", "Photograph supply and return temperature"),
      c("drain", "Drain runs clear, no water indoors"), c("bracket", "Brackets, cover and wall sleeve secure and sealed"), c("power", "Correct breaker and earth fitted"),
    ],
  },
  generators: {
    place: "site",
    kinds: [
      k("repair", "Repair", "Won't start, low output or a fault code", "repair"),
      k("service", "Planned service", "Oil, filters, coolant and battery", "service", { example: "e.g. 250-hour service due" }),
      k("loadtest", "Load-bank test", "Prove it carries its rated load", "inspect", {
        quality: [c("carried", "Carried the rated load for the agreed time", "Attach the load-bank sheet"), c("steady", "Voltage, frequency and temperature stayed in limits"), c("auto", "Back in AUTO, alarms cleared, battery charging")],
        example: "e.g. yearly load test before the rains",
      }),
      k("install", "New installation", "Site, cable, changeover, commissioning", "install", { example: "e.g. install 60 kVA with automatic changeover" }),
      k("overhaul", "Engine overhaul", "Strip, rebuild and run in", "repair", { place: "workshop", example: "e.g. using oil, low compression" }),
      callout("The site has no standby power", { example: "e.g. no start on mains failure, hospital waiting" }),
    ],
    safety: [c("autostart", "Auto-start off, battery disconnected and tagged", "Photograph the tag"), c("backfeed", "Isolated from the mains and the building", undefined, NO_PROOF)],
    readings: "Run hours, voltage, frequency, oil pressure and battery voltage",
    report: { label: "Controller log or test report attached", hint: "Attach the report or photograph the controller screen" },
    quality: [
      c("load", "Runs on load with steady voltage and temperature", "Photograph the controller on load"), c("ats", "Starts and transfers when the mains is cut"),
      c("leaks", "No oil, fuel, coolant or exhaust leaks"), c("auto", "Back in AUTO, alarms cleared, battery charging"),
    ],
    commission: [
      c("earth", "Earthing and phase rotation tested"), c("load", "Runs on load with steady voltage and temperature", "Photograph the controller on load"), c("ats", "Starts and transfers when the mains is cut"),
      c("exhaust", "Exhaust, ventilation and fuel line safe"), c("auto", "Back in AUTO, alarms cleared, battery charging"),
    ],
  },
  marine: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Engine, steering or electrical fault", "repair"),
      k("service", "Planned service", "100-hour engine and gear-case service", "service", { example: "e.g. 100-hour service on twin outboards" }),
      k("hull", "Hull and anti-fouling", "Fibreglass, gelcoat and bottom paint", "finish", {
        quality: [c("hull", "Repair sound and dry", "Attach the moisture reading or a photo"), c("antifoul", "Anti-fouling done, anodes fitted and left unpainted"), c("launch", "No water in the hull after launch")],
        example: "e.g. scrape and anti-foul, chip in the bow",
      }),
      k("fit", "Fit equipment", "Engine, radio, plotter, pumps", "install", { example: "e.g. fit a chartplotter and bilge pump" }),
      k("inspect", "Survey", "Pre-purchase or insurance survey", "inspect", { example: "e.g. survey before insurance renewal" }),
      callout("On the water or at the mooring", { example: "e.g. engine stopped, boat at the jetty" }),
    ],
    safety: [c("ashore", "Secure on trailer, cradle or mooring", undefined, NO_PROOF), c("fumes", "Battery off, bilge aired and free of fuel fumes", undefined, NO_PROOF)],
    readings: "Engine hours, gear oil (water check), compression and anode wear",
    report: { label: "Engine diagnostic report attached", hint: "Attach the report (PDF, CSV) or a photo of the display" },
    quality: [
      c("trial", "Water test passed: starting, full throttle, steering", VIDEO), c("cooling_water", "Cooling water flows, temperature steady"), c("bilge", "Bilge dry, pump and float switch work"),
      c("leaks", "No fuel, oil or water leaks"), CLEAN,
    ],
    commission: [c("works", "Everything fitted works", VIDEO), c("seal", "Holes sealed, wiring fused and clear of the bilge"), c("trial", "Water test passed: starting, full throttle, steering")],
  },
  ships: {
    place: "site",
    kinds: [
      k("repair", "Repair", "Machinery or deck equipment fault", "repair"),
      k("service", "Planned maintenance", "Running-hour jobs from the ship's plan", "service", { example: "e.g. purifier overhaul at 4,000 hours" }),
      k("drydock", "Dry-dock work", "Hull, shaft, rudder and sea valves", "finish", {
        place: "workshop",
        quality: [c("coating", "Coating thickness measured and recorded"), c("seavalves", "Sea valves, shaft seal and rudder refitted and inspected"), c("flood", "No leaks while the dock is flooded")],
        example: "e.g. blast and coat the hull, renew sea valves",
      }),
      k("steel", "Steel and welding", "Plates, pipes and tanks", "finish", {
        quality: [c("ndt", "Welds tested (dye, ultrasonic or X-ray)", "Attach the test report"), c("pressure_test", "Pipe or tank pressure tested"), c("coat", "Steel cleaned and coated")],
        example: "e.g. renew wasted plate in ballast tank 2",
      }),
      k("fit", "Fit equipment", "Pumps, navigation, safety gear", "install", { example: "e.g. replace the oily water separator" }),
      k("inspect", "Class or condition survey", "Prepare for and attend a survey", "inspect", { example: "e.g. prepare for the annual class survey" }),
      callout("Attend the ship at anchor or in port", { example: "e.g. auxiliary engine tripped, ship at anchor" }),
    ],
    safety: [
      c("permit", "Permit to work issued", "Hot work, enclosed space or height: attach the permit"), c("loto", "Machinery isolated, locked and tagged", undefined, NO_PROOF),
      c("gasfree", "Enclosed space tested gas-free, if entering one", undefined, { optional: true }),
    ],
    readings: "Running hours, bearing temperature, clearances and oil analysis",
    report: { label: "Measurement or test report attached", hint: "Attach the clearance, vibration or oil report" },
    quality: [
      c("running", "Running trial passed at load", "Photograph the gauges or the log"), c("alarms", "Alarms and safety trips tested"), c("leaks", "No fuel, oil or water leaks"),
      c("log", "Engine log and maintenance plan updated", undefined, NO_PROOF),
    ],
    commission: [c("works", "Equipment works as specified", "Attach the commissioning sheet"), c("alarms", "Alarms and safety trips tested"), c("log", "Engine log and maintenance plan updated", undefined, NO_PROOF)],
    signoff: [c("chief", "Accepted by the chief engineer", "Attach the signed service report"), c("class", "Class surveyor attended, if this work needs it", "Attach the surveyor's report", { optional: true })],
  },
  aviation: {
    place: "workshop",
    kinds: [
      k("service", "Scheduled inspection", "50 or 100-hour, or annual", "service", { example: "e.g. 100-hour inspection due at 2,410 h" }),
      k("repair", "Fix a defect", "A fault written in the tech log", "repair", { example: "e.g. left brake soft, reported after landing" }),
      k("component", "Change a component", "Engine, propeller or life-limited part", "install", { example: "e.g. propeller due for overhaul, fit exchange unit" }),
      k("avionics", "Avionics and instruments", "Radios, altimeter, transponder", "repair", {
        quality: [c("bench", "Function and calibration test passed", "Attach the test sheet"), c("interference", "No interference with other systems"), c("panels", "Panels closed, every tool accounted for")],
        example: "e.g. transponder drops out, altimeter check due",
      }),
      k("structure", "Structure and paint", "Sheet metal, composites and paint", "finish", {
        quality: [c("structure", "Repair done to the approved data", "Attach the drawing or repair manual page"), c("weigh", "Weight and balance updated, if it changed", undefined, { optional: true }), c("controls_free", "Controls full, free and the right way round")],
        example: "e.g. dent in the left wing leading edge",
      }),
      k("callout", "Aircraft on ground", "Stuck away from base", "repair", { place: "site", example: "e.g. no start at Mafia, passengers waiting" }),
    ],
    safety: [
      c("ground", "Grounded, chocked, battery off and tagged", undefined, NO_PROOF), c("data", "Approved manual in use, at its latest revision", "Write the manual and revision in a note", NO_PROOF),
      c("directives", "Airworthiness directives and bulletins checked"),
    ],
    readings: "Airframe and engine hours, landings, compressions and borescope findings",
    report: { label: "Inspection or test sheets attached", hint: "Attach the completed task cards" },
    quality: [
      c("ground_run", "Ground run and leak check passed"), c("controls_free", "Controls full, free and the right way round"), c("panels", "Panels closed, every tool accounted for"),
      c("parts_cert", "Release certificates kept for every part fitted", "Attach the EASA Form 1 or FAA 8130-3"),
    ],
    commission: [
      c("parts_cert", "Release certificates kept for every part fitted", "Attach the EASA Form 1 or FAA 8130-3"), c("life", "Serial numbers and life limits entered in the log", undefined, NO_PROOF),
      c("ground_run", "Ground run and leak check passed"), c("panels", "Panels closed, every tool accounted for"),
    ],
    signoff: [
      c("independent", "Second person checked the controls, if disturbed", undefined, { optional: true }), c("crs", "Released to service by a licensed engineer", "Attach the signed release certificate"),
      c("techlog", "Tech log and logbooks signed", undefined, NO_PROOF),
    ],
  },
  compressors: {
    place: "site",
    kinds: [
      k("repair", "Repair", "No pressure, trips or oil in the air", "repair"),
      k("service", "Planned service", "Oil, separator, filters and belts", "service", { example: "e.g. 2,000-hour service due" }),
      k("overhaul", "Airend overhaul", "Bearings, seals and coupling", "repair", { place: "workshop", example: "e.g. airend noisy, oil carry-over" }),
      k("install", "New installation", "Compressor, dryer, tank and pipework", "install", { example: "e.g. install a 15 kW screw compressor and dryer" }),
      k("inspect", "Leak or tank inspection", "Air leak survey, pressure vessel check", "inspect", { example: "e.g. yearly tank inspection" }),
      callout("Production has stopped", { example: "e.g. trips on start, factory waiting" }),
    ],
    safety: [c("isolate", "Power isolated and locked off", "Photograph the lock or tag"), c("depressurise", "All pressure released and tank drained", "Photograph the gauge at zero")],
    readings: "Run hours, discharge pressure, oil temperature and motor current",
    report: { label: "Controller log or readings attached", hint: "Attach the report or photograph the controller" },
    quality: [
      c("builds", "Builds to pressure, loads and unloads correctly", "Photograph the controller"), c("relief", "Safety valve and emergency stop work"), c("leaks", "No air or oil leaks"),
      c("temp_ok", "Oil temperature and motor current normal on load"),
    ],
    commission: [
      c("rotation", "Motor turns the right way, phases checked"), c("builds", "Builds to pressure, loads and unloads correctly", "Photograph the controller"), c("relief", "Safety valve and emergency stop work"),
      c("pipework", "Pipework pressure tested, drains and dryer work"), c("vent", "Enough ventilation and space around it", undefined, NO_PROOF),
    ],
  },
  mining_construction_ag: {
    place: "site",
    kinds: [
      k("repair", "Repair", "Engine, hydraulic or electrical fault", "repair"),
      k("service", "Planned service", "250 to 2,000-hour service", "service", { example: "e.g. 500-hour service with oil samples" }),
      k("hydraulic", "Hydraulics", "Cylinders, pumps and hoses", "repair", {
        quality: [c("set", "Pressures set to spec", "Photograph the gauge"), c("cycle", "Full movement under load, no drift"), c("leaks", "No oil, fuel, coolant or hydraulic leaks")],
        example: "e.g. boom drops on its own, hose burst",
      }),
      k("track", "Tracks, tyres and drives", "Undercarriage and final drives", "repair", { example: "e.g. track coming off, rollers worn" }),
      k("weld", "Welding and attachments", "Buckets, pins, blades, implements", "finish", {
        quality: [c("weld", "Welds sound, no cracks", "Photograph the weld"), c("fitment", "Attachment locks on and moves freely"), c("grease", "Pins greased and secured", undefined, NO_PROOF)],
        example: "e.g. bucket cracked, pins worn",
      }),
      k("inspect", "Machine inspection", "Pre-hire, purchase or lifting check", "inspect", { example: "e.g. check the excavator before hire" }),
      callout("Broken down on site or in the field", { example: "e.g. grader stopped on the road project" }),
    ],
    safety: [c("lowered", "Parked level, attachments lowered, key removed", undefined, NO_PROOF), c("loto", "Isolator locked and hydraulic pressure released", "Photograph the lock")],
    readings: "Engine and hydraulic hours, pressures, oil samples and undercarriage wear",
    report: { label: "Diagnostic or oil sample report attached", hint: "Attach the report (PDF, CSV) or a photo of the display" },
    quality: [c("work_test", "Works under load through its full movement", VIDEO), c("leaks", "No oil, fuel, coolant or hydraulic leaks"), c("guards", "Guards, alarm, lights and seat belt in place"), LEVELS],
    commission: [c("fitment", "Attachment locks on and moves freely"), c("work_test", "Works under load through its full movement", VIDEO), c("operator", "Operator shown how to use it", undefined, NO_PROOF)],
  },
  ev_storage: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Not charging, fault code, lost power", "repair"),
      k("battery", "Battery health test", "State of health and cell balance", "inspect", {
        quality: [c("soh", "State of health and cell balance measured", "Attach the battery report"), c("insulation", "Insulation resistance in limits", "Photograph the meter"), c("advice", "Report says what is urgent and what can wait", undefined, NO_PROOF)],
        example: "e.g. range has dropped to 180 km",
      }),
      k("service", "Routine service", "Coolant, brakes, gear oil, updates", "service", { example: "e.g. yearly service, brake fluid due" }),
      k("install", "Install charger or storage", "Wallbox, inverter, batteries, solar", "install", { place: "site", example: "e.g. install a 10 kWh battery and 5 kW inverter" }),
      k("pack", "Open or repair the battery", "Modules, contactors and sealing", "repair", {
        quality: [
          c("insulation", "Insulation resistance in limits", "Photograph the meter"), c("seal_pack", "Battery sealed and leak tested"), c("balance", "Cells balanced, no fault codes", "Attach the battery report"),
          c("charge_test", "Charges and discharges normally"),
        ],
        example: "e.g. module 4 weak, water in the casing",
      }),
      callout("The vehicle or power system is down", { example: "e.g. inverter off, shop without power" }),
    ],
    safety: [c("hv", "High voltage isolated, locked and proved dead", "Photograph the lock and the meter reading"), c("hvtech", "Done by a high-voltage qualified technician", undefined, NO_PROOF)],
    readings: "Battery health, charge cycles, cell spread and insulation resistance",
    report: { label: "Battery or inverter report attached", hint: "Attach the report (PDF, CSV) or a photo of the display" },
    quality: [
      c("insulation", "Insulation resistance in limits", "Photograph the meter"), c("charge_test", "Charges and discharges normally"), c("codes", "No fault codes or warnings"), c("run", "Road or load test passed"),
      c("labels", "Covers and high-voltage warning labels back in place"),
    ],
    commission: [
      c("earth", "Earthing, polarity and breakers tested", "Attach the test sheet"), c("insulation", "Insulation resistance in limits", "Photograph the meter"), c("charge_test", "Charges and discharges normally"),
      c("backup", "Takes over when the mains is cut, if it should", undefined, { optional: true }), c("labels", "Warning labels and shutdown steps in place"),
    ],
  },
  custom: {
    place: "workshop",
    kinds: [
      k("repair", "Repair", "Something has stopped working", "repair"),
      k("service", "Planned service", "Scheduled care and adjustments", "service", { example: "e.g. yearly service due" }),
      k("inspect", "Inspection or calibration", "Check it and report", "inspect", { example: "e.g. calibration certificate expired" }),
      k("install", "Installation", "Fit, set up and test", "install", { example: "e.g. set up the new machine" }),
      callout("It can't be brought here", { example: "e.g. stopped working, too heavy to move" }),
    ],
    safety: [c("isolate", "Switched off and safe to work on", undefined, NO_PROOF)],
    readings: "The readings that show the fault",
    report: { label: "Diagnostic or test report attached", hint: "Attach the readings (PDF, CSV) or a photo of the display" },
    quality: [c("test", "Function test passed: runs to spec under load", VIDEO), c("leaks", "No leaks, warning lights or loose fittings"), c("guards", "Guards and covers back on"), CLEAN],
    commission: [c("works", "Everything fitted works", VIDEO), c("secure", "Fixed securely and safely connected"), c("shown", "Customer shown how to use it", undefined, NO_PROOF)],
  },
}

type Key = string | null | undefined

/** Words in a workspace's own industry key that say which trade it works like. */
const LIKE: [RegExp, string][] = [
  [/solar|inverter|batter|bess|\bev\b|electric_vehicle/, "ev_storage"], [/hvac|cool|refrig|cold|aircon|air_?con/, "ac"],
  [/genset|generator/, "generators"], [/compress/, "compressors"], [/aircraft|aviation|drone|helicopter/, "aviation"],
  [/ship|vessel/, "ships"], [/boat|marine|outboard/, "marine"], [/truck|trailer|bus|lorry/, "trucks_trailers"],
  [/tractor|excavat|plant|mining|construct|farm|agri/, "mining_construction_ag"], [/bajaj|tuk|three_?wheel/, "bajaj"], [/motorcycle|boda|scooter/, "motorcycles"],
]
/** The built-in industry whose work an industry follows: itself, the trade its own key names, or "custom". */
export function baseIndustry(industry: Key): string {
  const key = (industry ?? "cars").toLowerCase()
  if (key in INDUSTRY_WORK) return key
  return LIKE.find(([re]) => re.test(key))?.[1] ?? "custom"
}

export const industryWork = (industry: Key): IndustryWork => INDUSTRY_WORK[baseIndustry(industry)]
export function workKind(industry: Key, key: Key): WorkKind {
  const kinds = industryWork(industry).kinds
  // Jobs opened before kinds existed were all treated as repairs.
  return kinds.find(x => x.key === key) ?? kinds.find(x => x.key === "repair") ?? kinds[0]
}
export const workPlace = (industry: Key, kind: Key, chosen?: WorkPlace | null): WorkPlace => chosen ?? workKind(industry, kind).place ?? industryWork(industry).place

/** The product of an inspection is its report, whatever was inspected. */
const INSPECT_QUALITY = [
  c("findings", "Every point checked and graded", "Fill in the inspection on the job card"),
  c("photos", "Defects photographed"),
  c("advice", "Report says what is urgent and what can wait", undefined, NO_PROOF),
]

/** What is checked before the customer sees it: the work itself, then whoever must sign. */
export function qualityChecks(industry: Key, kindKey: Key): WorkCheck[] {
  const w = industryWork(industry), kind = workKind(industry, kindKey)
  const base = kind.quality ?? (kind.flow === "inspect" ? INSPECT_QUALITY : kind.flow === "install" ? w.commission : w.quality)
  return [...base, ...(w.signoff ?? [])]
}

/** What each stage is for, in the words of this kind of work. */
export function stageGoal(stage: string, flow: WorkFlow, place: WorkPlace): { title?: string; goal: string } {
  const site = place === "site"
  switch (stage) {
    case "received":
      return { goal: site ? "Agree the visit, and what is needed, before anyone travels." : "Book the job in properly before anyone starts on it." }
    case "diagnosing":
      return flow === "install" ? { title: "Site check and quote", goal: "Check the space and power, choose the equipment and get the go-ahead." }
        : flow === "service" ? { title: "Check what is due", goal: "Read the meter, see what is due and agree the price." }
        : flow === "inspect" ? { title: "Agree the inspection", goal: "Agree what will be checked, why, and the price." }
        : flow === "finish" ? { title: "Assess and quote", goal: "Measure the work, choose materials and get the customer's go-ahead." }
        : { title: "Find the fault", goal: "Find the fault, price the work and get the customer's go-ahead." }
    case "awaiting_parts":
      return { goal: flow === "install" ? "Hold the job until all the equipment and materials are here." : "Hold the job until everything ordered has arrived." }
    case "in_progress":
      return {
        title: flow === "install" ? "Installing" : flow === "inspect" ? "Inspecting" : flow === "service" ? "Servicing" : undefined,
        goal: "Make it safe first, then tick each line as it is finished.",
      }
    case "quality_check":
      return flow === "install" ? { title: "Commissioning", goal: "Prove it works before the customer relies on it." }
        : flow === "inspect" ? { title: "Check the report", goal: "Make sure the report is complete before the customer reads it." }
        : { goal: "Prove the work before the customer sees it." }
    case "ready":
      return site ? { title: "Handover on site", goal: "Show the customer it works, bill it and close the visit." } : { goal: "Bill it, tell the customer, and hand it over." }
    default:
      return { goal: "" }
  }
}

/** The customer's side of the handover. */
export function handoverChecks(industry: Key, kindKey: Key, place: WorkPlace): WorkCheck[] {
  const { flow } = workKind(industry, kindKey)
  const papers = flow === "install" ? [c("papers", "Manual, warranty card and test sheet given")]
    : flow === "inspect" ? [c("report_given", "Report explained to the customer", undefined, NO_PROOF)]
    : flow === "service" ? [c("nextdue", "Next service date or reading set", undefined, { optional: true, noProof: true })] : []
  return place === "site"
    ? [c("tidy", "Site left clean, old parts and waste removed"), c("accepted", "Customer saw it working and accepted it", "Attach the signed job sheet or a photo"), ...papers]
    : [c("notified", "Customer told it's ready to collect", undefined, NO_PROOF), c("handed", "Handed over to the customer", "A photo at handover protects both sides"), ...papers]
}

/** The wording of a tick for this industry, then for any industry that uses the id. Null when it isn't one of these checks. */
export function workCheckLabel(stage: string, id: string, industry?: Key): string | null {
  const find = (w: IndustryWork): WorkCheck | undefined => {
    if (stage === "in_progress") return w.safety.find(x => x.id === id)
    if (stage !== "quality_check") return undefined
    return [...w.quality, ...w.commission, ...w.kinds.flatMap(x => x.quality ?? []), ...(w.signoff ?? []), ...INSPECT_QUALITY].find(x => x.id === id)
  }
  if (stage === "ready") {
    for (const kind of ["service", "install", "inspect"]) for (const place of ["site", "workshop"] as const) {
      const hit = handoverChecks("custom", kind, place).find(x => x.id === id)
      if (hit) return hit.label
    }
    return null
  }
  const own = industry ? find(industryWork(industry)) : undefined
  if (own) return own.label
  for (const w of Object.values(INDUSTRY_WORK)) { const hit = find(w); if (hit) return hit.label }
  return null
}
