export type BuiltInIndustryKey =
  | 'cars'
  | 'motorcycles'
  | 'bajaj'
  | 'trucks_trailers'
  | 'marine'
  | 'ships'
  | 'generators'
  | 'aviation'
  | 'compressors'
  | 'ac'
  | 'mining_construction_ag'
  | 'ev_storage'
  | 'custom';

export interface TemplateTaskSpec {
  task_code: string;
  title: string;
  component_scope: string;
  interval_days: number | null;
  interval_meter: number | null;
  meter_unit: 'km' | 'miles' | 'engine_hours' | 'hydraulic_hours' | 'flight_hours' | 'cycles';
  rule_mode: 'calendar_only' | 'meter_only' | 'whichever_first';
  lead_days: number;
  lead_meter: number;
  requires_sign_off: boolean;
}

export interface IndustryDefinition {
  industry_key: BuiltInIndustryKey;
  display_name: string;
  asset_identifier_label: string;
  meter_types: Array<'km' | 'miles' | 'engine_hours' | 'hydraulic_hours' | 'flight_hours' | 'cycles'>;
  terminology: {
    asset_singular: string;
    asset_plural: string;
    work_order_label: string;
    technician_label: string;
  };
  default_template_name: string;
  qualification_required: string | null;
  report_fields: string[];
  tasks: TemplateTaskSpec[];
}

export const BUILT_IN_INDUSTRIES: Record<BuiltInIndustryKey, IndustryDefinition> = {
  cars: {
    industry_key: 'cars',
    display_name: 'Cars & Light Vehicles',
    asset_identifier_label: 'Plate / VIN',
    meter_types: ['km', 'miles'],
    terminology: { asset_singular: 'Vehicle', asset_plural: 'Vehicles', work_order_label: 'Job Card', technician_label: 'Mechanic' },
    default_template_name: 'Standard Passenger Vehicle Routine Service (Illustrative)',
    qualification_required: null,
    report_fields: ['odometer_km', 'tyre_tread_mm', 'brake_pad_mm', 'battery_voltage'],
    tasks: [
      { task_code: 'CAR_OIL_FILTER', title: 'Engine oil & oil filter change', component_scope: 'engine', interval_days: 180, interval_meter: 5000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 500, requires_sign_off: false },
      { task_code: 'CAR_BRAKES', title: 'Brake pads, discs & brake fluid check', component_scope: 'brakes', interval_days: 180, interval_meter: 10000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 800, requires_sign_off: false },
      { task_code: 'CAR_TYRES_ROTATE', title: 'Tire rotation, balance & tread inspection', component_scope: 'tires', interval_days: 180, interval_meter: 10000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 800, requires_sign_off: false },
      { task_code: 'CAR_STEERING_SUSP', title: 'Steering, ball joints & suspension check', component_scope: 'suspension', interval_days: 365, interval_meter: 20000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 1000, requires_sign_off: false },
      { task_code: 'CAR_FLUIDS_BATT', title: 'Coolant, transmission fluid, battery & electrical test', component_scope: 'electrical', interval_days: 180, interval_meter: 10000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 500, requires_sign_off: false },
    ],
  },
  motorcycles: {
    industry_key: 'motorcycles',
    display_name: 'Motorcycles (Bodaboda & Street)',
    asset_identifier_label: 'Plate / Frame No.',
    meter_types: ['km', 'miles'],
    terminology: { asset_singular: 'Motorcycle', asset_plural: 'Motorcycles', work_order_label: 'Service Ticket', technician_label: 'Fundi' },
    default_template_name: 'Motorcycle Commuter Routine Service (Illustrative)',
    qualification_required: null,
    report_fields: ['odometer_km', 'chain_slack_mm', 'brake_shoe_condition', 'tyre_pressure_psi'],
    tasks: [
      { task_code: 'MOTO_OIL_FILTER', title: 'Engine oil & strainer/filter service', component_scope: 'engine', interval_days: 60, interval_meter: 2000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 7, lead_meter: 250, requires_sign_off: false },
      { task_code: 'MOTO_DRIVE', title: 'Chain / belt / shaft tension, lubrication & sprocket check', component_scope: 'drivetrain', interval_days: 45, interval_meter: 1500, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 7, lead_meter: 200, requires_sign_off: false },
      { task_code: 'MOTO_BRAKES_TYRES', title: 'Front/rear brakes, tires & wheel bearings check', component_scope: 'tires', interval_days: 90, interval_meter: 4000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 400, requires_sign_off: false },
      { task_code: 'MOTO_AIR_PLUG', title: 'Air filter clean/replace & spark plug inspection', component_scope: 'intake_ignition', interval_days: 120, interval_meter: 6000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 500, requires_sign_off: false },
      { task_code: 'MOTO_CABLES_LEVERS', title: 'Throttle/clutch cables, levers & lighting check', component_scope: 'controls', interval_days: 90, interval_meter: 4000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 300, requires_sign_off: false },
    ],
  },
  bajaj: {
    industry_key: 'bajaj',
    display_name: 'Bajaj & Three-Wheelers',
    asset_identifier_label: 'Plate / Chassis No.',
    meter_types: ['km'],
    terminology: { asset_singular: 'Three-Wheeler', asset_plural: 'Three-Wheelers', work_order_label: 'Service Ticket', technician_label: 'Bajaj Fundi' },
    default_template_name: 'Bajaj / Three-Wheeler Commercial Service (Illustrative)',
    qualification_required: null,
    report_fields: ['odometer_km', 'differential_oil_ok', 'steering_stem_play', 'brake_balance'],
    tasks: [
      { task_code: 'BAJAJ_ENGINE_OIL', title: 'Engine oil, oil filter & valve clearance check', component_scope: 'engine', interval_days: 45, interval_meter: 2500, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 7, lead_meter: 300, requires_sign_off: false },
      { task_code: 'BAJAJ_DRIVETRAIN', title: 'Differential oil, axle boots & clutch cable service', component_scope: 'drivetrain', interval_days: 90, interval_meter: 5000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 500, requires_sign_off: false },
      { task_code: 'BAJAJ_BRAKES_WHEELS', title: 'Drum brakes, master cylinder, wheels & 3-tire rotation', component_scope: 'tires', interval_days: 90, interval_meter: 5000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 500, requires_sign_off: false },
      { task_code: 'BAJAJ_STEER_SUSP', title: 'Front fork, steering bearings & rear suspension bushes', component_scope: 'suspension', interval_days: 120, interval_meter: 10000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 800, requires_sign_off: false },
      { task_code: 'BAJAJ_FILTERS_ELEC', title: 'Air/fuel filters, spark plug, starter & electrical harness', component_scope: 'electrical', interval_days: 90, interval_meter: 5000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 400, requires_sign_off: false },
    ],
  },
  marine: {
    industry_key: 'marine',
    display_name: 'Marine Engines & Equipment',
    asset_identifier_label: 'Hull / Engine Serial',
    meter_types: ['engine_hours'],
    terminology: { asset_singular: 'Marine Unit', asset_plural: 'Marine Units', work_order_label: 'Marine Service Order', technician_label: 'Marine Technician' },
    default_template_name: 'Marine Inboard / Outboard 100-Hour Service (Illustrative)',
    qualification_required: 'Marine Engine Technician',
    report_fields: ['engine_hours', 'gear_lube_water_check', 'anode_wear_pct', 'impeller_condition'],
    tasks: [
      { task_code: 'MAR_ENG_OIL', title: 'Marine engine oil & oil filter replacement', component_scope: 'engine', interval_days: 180, interval_meter: 100, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 15, requires_sign_off: false },
      { task_code: 'MAR_GEAR_LUBE', title: 'Lower-unit gear lubricant drain, pressure test & refill', component_scope: 'lower_unit', interval_days: 180, interval_meter: 100, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 15, requires_sign_off: false },
      { task_code: 'MAR_IMPELLER', title: 'Raw-water cooling impeller & thermostat inspection', component_scope: 'cooling', interval_days: 365, interval_meter: 200, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 25, requires_sign_off: true },
      { task_code: 'MAR_FUEL_WATER', title: 'Fuel/water separator drain & element replacement', component_scope: 'fuel', interval_days: 180, interval_meter: 100, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 15, requires_sign_off: false },
      { task_code: 'MAR_ANODES_ELEC', title: 'Sacrificial anodes, corrosion protection, plugs, belts & battery', component_scope: 'corrosion_electrical', interval_days: 180, interval_meter: 100, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 15, requires_sign_off: false },
    ],
  },
  generators: {
    industry_key: 'generators',
    display_name: 'Generators & Power Systems',
    asset_identifier_label: 'Generator Serial / Tag',
    meter_types: ['engine_hours'],
    terminology: { asset_singular: 'Generator', asset_plural: 'Generators', work_order_label: 'Power Service Order', technician_label: 'Power Technician' },
    default_template_name: 'Standby / Prime Diesel Generator 250-Hour Service (Illustrative)',
    qualification_required: 'Electrical / Generator Technician',
    report_fields: ['operating_hours', 'load_bank_kw', 'battery_cca', 'coolant_concentration'],
    tasks: [
      { task_code: 'GEN_OIL_FILTER', title: 'Operating-hour lube oil & oil filter change', component_scope: 'engine', interval_days: 180, interval_meter: 250, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 25, requires_sign_off: false },
      { task_code: 'GEN_FUEL_SYS', title: 'Primary/secondary fuel filters & water trap service', component_scope: 'fuel', interval_days: 180, interval_meter: 250, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 25, requires_sign_off: false },
      { task_code: 'GEN_BATT_IGN', title: 'Cranking battery, charger & ignition/injection inspection', component_scope: 'electrical', interval_days: 90, interval_meter: 150, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 20, requires_sign_off: false },
      { task_code: 'GEN_LOAD_TEST', title: 'Load-bank test, AVR output & transfer switch verification', component_scope: 'alternator', interval_days: 365, interval_meter: 500, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 50, requires_sign_off: true },
    ],
  },
  aviation: {
    industry_key: 'aviation',
    display_name: 'General Aviation',
    asset_identifier_label: 'Tail Number / MSN',
    meter_types: ['flight_hours', 'cycles'],
    terminology: { asset_singular: 'Aircraft', asset_plural: 'Aircraft', work_order_label: 'Maintenance Work Pack', technician_label: 'Licensed Engineer (AME)' },
    default_template_name: 'General Aviation 100-Hour / Annual Inspection (Illustrative)',
    qualification_required: 'Licensed Aircraft Maintenance Engineer (manage:anga-quality)',
    report_fields: ['airframe_hours', 'engine_hours', 'landing_cycles', 'release_cert_ref'],
    tasks: [
      { task_code: 'AV_50HR_OIL', title: '50-hour engine oil, filter cut & spectrometric check', component_scope: 'engine', interval_days: 120, interval_meter: 50, meter_unit: 'flight_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 8, requires_sign_off: true },
      { task_code: 'AV_100HR_AIRFRAME', title: '100-hour airframe, flight controls & corrosion inspection', component_scope: 'airframe', interval_days: 365, interval_meter: 100, meter_unit: 'flight_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 12, requires_sign_off: true },
      { task_code: 'AV_GEAR_CYCLES', title: 'Landing gear, oleo struts, brakes & retraction cycle check', component_scope: 'landing_gear', interval_days: 180, interval_meter: 200, meter_unit: 'cycles', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 25, requires_sign_off: true },
      { task_code: 'AV_AVIONICS_ELEC', title: 'Avionics pitot-static, transponder, electrical & ignition check', component_scope: 'avionics', interval_days: 365, interval_meter: 100, meter_unit: 'flight_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 15, requires_sign_off: true },
      { task_code: 'AV_FUEL_SYS', title: 'Fuel strainers, tanks sump & fuel-system leak verification', component_scope: 'fuel', interval_days: 180, interval_meter: 100, meter_unit: 'flight_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 10, requires_sign_off: true },
    ],
  },
  compressors: {
    industry_key: 'compressors',
    display_name: 'Air Compressors',
    asset_identifier_label: 'Unit Serial / Asset Tag',
    meter_types: ['engine_hours'],
    terminology: { asset_singular: 'Compressor', asset_plural: 'Compressors', work_order_label: 'Compressor Service Order', technician_label: 'Pneumatics Technician' },
    default_template_name: 'Industrial Rotary / Piston Air Compressor Service (Illustrative)',
    qualification_required: 'Compressor Technician',
    report_fields: ['operating_hours', 'discharge_pressure_bar', 'oil_temp_c', 'dryer_dewpoint_c'],
    tasks: [
      { task_code: 'CMP_LUBE_INTAKE', title: 'Compressor lubricant (if oil-flooded) & intake air filter', component_scope: 'airend', interval_days: 180, interval_meter: 500, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 50, requires_sign_off: false },
      { task_code: 'CMP_CONDENSATE', title: 'Receiver condensate drains, auto-drain valve & safety relief test', component_scope: 'receiver', interval_days: 90, interval_meter: 250, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 30, requires_sign_off: false },
      { task_code: 'CMP_BELTS_VALVES', title: 'Drive belts, intake/unloader valves & pressure switch calibration', component_scope: 'drive_controls', interval_days: 180, interval_meter: 1000, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 100, requires_sign_off: false },
      { task_code: 'CMP_SEP_DRYER', title: 'Air/oil separator element & refrigerated/desiccant dryer service', component_scope: 'treatment', interval_days: 365, interval_meter: 2000, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 150, requires_sign_off: true },
    ],
  },
  ac: {
    industry_key: 'ac',
    display_name: 'Air Conditioning & HVAC',
    asset_identifier_label: 'Unit Serial / Site Tag',
    meter_types: ['engine_hours'],
    terminology: { asset_singular: 'AC Unit', asset_plural: 'AC Units', work_order_label: 'Service Visit', technician_label: 'HVAC Fundi' },
    default_template_name: 'Split & Commercial AC Preventive Maintenance (Illustrative)',
    qualification_required: 'HVAC Technician',
    report_fields: ['supply_temp_c', 'return_temp_c', 'suction_pressure_psi', 'compressor_amps'],
    tasks: [
      { task_code: 'AC_FILTERS_COILS', title: 'Indoor filters, evaporator & condenser coil chemical wash', component_scope: 'coils_filters', interval_days: 90, interval_meter: null, meter_unit: 'engine_hours', rule_mode: 'calendar_only', lead_days: 10, lead_meter: 0, requires_sign_off: false },
      { task_code: 'AC_CONDENSATE', title: 'Condensate drain pan flush & line blockage test', component_scope: 'drainage', interval_days: 90, interval_meter: null, meter_unit: 'engine_hours', rule_mode: 'calendar_only', lead_days: 10, lead_meter: 0, requires_sign_off: false },
      { task_code: 'AC_REFRIG_LEAK', title: 'Refrigerant pressure check & flare/joint leak test', component_scope: 'refrigeration', interval_days: 180, interval_meter: null, meter_unit: 'engine_hours', rule_mode: 'calendar_only', lead_days: 14, lead_meter: 0, requires_sign_off: true },
      { task_code: 'AC_ELEC_FANS', title: 'Capacitors, contactors, thermostat & blower/condenser fans check', component_scope: 'electrical', interval_days: 180, interval_meter: null, meter_unit: 'engine_hours', rule_mode: 'calendar_only', lead_days: 14, lead_meter: 0, requires_sign_off: false },
    ],
  },
  trucks_trailers: {
    industry_key: 'trucks_trailers',
    display_name: 'Trucks & Trailers',
    asset_identifier_label: 'Tractor Plate / VIN / Trailer Reg',
    meter_types: ['km', 'engine_hours'],
    terminology: { asset_singular: 'Heavy Truck / Trailer', asset_plural: 'Trucks & Trailers', work_order_label: 'Fleet Job Card', technician_label: 'Heavy Diesel Technician' },
    default_template_name: 'Heavy Commercial Truck & Trailer Preventive Service (Illustrative)',
    qualification_required: 'Heavy Commercial Technician',
    report_fields: ['odometer_km', 'engine_hours', 'fifth_wheel_play', 'axle_brake_stroke'],
    tasks: [
      { task_code: 'TRK_ENGINE_OIL', title: 'Heavy-duty engine oil, primary/secondary fuel & bypass filters', component_scope: 'engine', interval_days: 180, interval_meter: 15000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 1000, requires_sign_off: false },
      { task_code: 'TRK_AIR_BRAKES', title: 'Air brake chambers, slack adjusters, air dryer & ABS diagnostics', component_scope: 'brakes', interval_days: 90, interval_meter: 10000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 10, lead_meter: 800, requires_sign_off: true },
      { task_code: 'TRK_AXLES_TYRES', title: 'Multi-axle hub seals, kingpins, fifth-wheel latch & tyre rotation', component_scope: 'tires', interval_days: 120, interval_meter: 15000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 1000, requires_sign_off: false },
    ],
  },
  ships: {
    industry_key: 'ships',
    display_name: 'Ships & Commercial Vessels',
    asset_identifier_label: 'IMO / Vessel Reg / Hull ID',
    meter_types: ['engine_hours'],
    terminology: { asset_singular: 'Vessel', asset_plural: 'Vessels', work_order_label: 'Vessel Work Pack', technician_label: 'Marine Chief Engineer' },
    default_template_name: 'Commercial Vessel Machinery & Dry-Dock Survey Plan (Illustrative)',
    qualification_required: 'Marine Chief Engineer / Class Surveyor',
    report_fields: ['main_engine_hours', 'shaft_bearing_temp', 'bilge_alarm_test', 'survey_cert_ref'],
    tasks: [
      { task_code: 'SHIP_MAIN_ENG', title: 'Main propulsion lube oil, centrifuges & exhaust valve clearances', component_scope: 'engine', interval_days: 180, interval_meter: 500, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 50, requires_sign_off: true },
      { task_code: 'SHIP_DRYDOCK_SURVEY', title: 'Dry-dock hull thickness, sea chest valves & rudder stock survey', component_scope: 'hull', interval_days: 730, interval_meter: null, meter_unit: 'engine_hours', rule_mode: 'calendar_only', lead_days: 60, lead_meter: 0, requires_sign_off: true },
    ],
  },
  mining_construction_ag: {
    industry_key: 'mining_construction_ag',
    display_name: 'Mining, Construction & Agriculture',
    asset_identifier_label: 'Serial / Chassis / Fleet Tag',
    meter_types: ['engine_hours', 'hydraulic_hours'],
    terminology: { asset_singular: 'Machine / Plant', asset_plural: 'Plant & Equipment', work_order_label: 'Field Service Order', technician_label: 'Heavy Plant Fitter' },
    default_template_name: 'Earthmoving & Hydraulic Plant 250-Hour Service (Illustrative)',
    qualification_required: 'Heavy Plant Technician',
    report_fields: ['engine_hours', 'hydraulic_hours', 'hydraulic_pressure_bar', 'undercarriage_wear_pct'],
    tasks: [
      { task_code: 'PLANT_HYD_FILTER', title: 'Hydraulic return/pilot filters, hoses & pump pressure test', component_scope: 'hydraulics', interval_days: 180, interval_meter: 250, meter_unit: 'hydraulic_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 25, requires_sign_off: false },
      { task_code: 'PLANT_ENGINE_FINAL', title: 'Engine oil, final-drive planetary oil & pins/bushings greasing', component_scope: 'engine', interval_days: 180, interval_meter: 250, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 25, requires_sign_off: false },
    ],
  },
  ev_storage: {
    industry_key: 'ev_storage',
    display_name: 'EV & Energy Storage',
    asset_identifier_label: 'VIN / Battery Pack Serial',
    meter_types: ['km', 'cycles'],
    terminology: { asset_singular: 'EV / Battery System', asset_plural: 'EVs & Storage', work_order_label: 'HV Service Order', technician_label: 'HV Certified Technician' },
    default_template_name: 'High-Voltage EV & Battery Pack Inspection (Illustrative)',
    qualification_required: 'High-Voltage Certified Technician',
    report_fields: ['odometer_km', 'battery_soh_pct', 'charge_cycles', 'insulation_resistance_mohm'],
    tasks: [
      { task_code: 'EV_HV_ISOLATION', title: 'HV isolation test, BMS cell balance & thermal coolant loop check', component_scope: 'battery', interval_days: 365, interval_meter: 20000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 1000, requires_sign_off: true },
      { task_code: 'EV_REDUCTION_BRAKES', title: 'Reduction gearbox fluid & regenerative braking pads inspection', component_scope: 'drivetrain', interval_days: 365, interval_meter: 30000, meter_unit: 'km', rule_mode: 'whichever_first', lead_days: 21, lead_meter: 1500, requires_sign_off: false },
    ],
  },
  custom: {
    industry_key: 'custom',
    display_name: 'Custom Equipment',
    asset_identifier_label: 'Equipment Serial / Tag',
    meter_types: ['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles'],
    terminology: { asset_singular: 'Equipment', asset_plural: 'Equipment', work_order_label: 'Service Order', technician_label: 'Technician' },
    default_template_name: 'Custom Equipment Preventive Template (Illustrative)',
    qualification_required: null,
    report_fields: ['reading_value', 'inspection_summary'],
    tasks: [
      { task_code: 'CUST_INSPECT', title: 'General safety & operational inspection', component_scope: 'asset', interval_days: 180, interval_meter: 500, meter_unit: 'engine_hours', rule_mode: 'whichever_first', lead_days: 14, lead_meter: 50, requires_sign_off: false },
    ],
  },
};
