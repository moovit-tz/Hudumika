/**
 * Starter parts diagrams for the five classes the Gereji brief requires.
 *
 * The artwork is original: simple technical illustrations drawn for Gereji
 * as SVG, not traced or copied from any manufacturer's material. They are
 * GENERIC (is_generic = true): regions name assemblies, never part numbers,
 * and selecting one never implies that a part fits a specific model. Real
 * model-specific diagrams are uploaded and published by the workshop.
 *
 * Regions are rectangles in percent of the artwork (0–100), so they stay on
 * the drawing through zoom, pan, resize and device rotation.
 */

export const STARTER_RIGHTS = 'Original illustration made for Hudumika Gereji (generic layout; not drawn from any manufacturer’s material). Free to use within Hudumika.';

type Region = { key: string; label: string; assembly: string; x: number; y: number; w: number; h: number; child?: string };
export type StarterDiagram = { code: string; title: string; asset_class: string; view_type: string; svg: string; regions: Region[]; parent?: string };

const frame = (body: string, title: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 600" role="img" aria-label="${title}">
<rect width="1000" height="600" fill="#fbf8f1"/>
<g stroke="#ebe3d1" stroke-width="1">${Array.from({ length: 21 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="600"/>`).join('')}${Array.from({ length: 13 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="1000" y2="${i * 50}"/>`).join('')}</g>
<g fill="none" stroke="#24251f" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${body}</g>
<text x="24" y="580" font-family="sans-serif" font-size="16" fill="#8a8474">GENERIC ILLUSTRATION · NOT MODEL-SPECIFIC</text>
</svg>`;

const car = frame(`
<path d="M90 400 L90 300 Q110 250 210 238 L330 160 L660 158 Q770 165 830 245 L900 270 Q925 285 925 320 L925 400 Z" fill="#fffef9"/>
<path d="M345 178 L495 178 L495 245 L265 245 Z" fill="#e6eff8"/><path d="M515 178 L650 178 L735 245 L515 245 Z" fill="#e6eff8"/>
<line x1="505" y1="170" x2="505" y2="398"/><path d="M110 300 L230 300" /><path d="M820 300 L915 300"/>
<circle cx="245" cy="410" r="78" fill="#2a2b25"/><circle cx="245" cy="410" r="40" fill="#efe9dd"/><circle cx="245" cy="410" r="14" fill="#c9bfa8"/>
<circle cx="760" cy="410" r="78" fill="#2a2b25"/><circle cx="760" cy="410" r="40" fill="#efe9dd"/><circle cx="760" cy="410" r="14" fill="#c9bfa8"/>
<rect x="120" y="255" width="150" height="62" rx="8" stroke-dasharray="8 6" stroke="#c98a2a"/>
<path d="M930 330 L960 330 L960 370 L930 370" /><rect x="880" y="285" width="34" height="22" rx="4" fill="#fff1d6"/>
<line x1="400" y1="430" x2="620" y2="430" stroke-dasharray="10 8"/>`, 'Generic passenger car, side view');

const engineBay = frame(`
<rect x="120" y="110" width="760" height="400" rx="18" fill="#fffef9"/>
<rect x="330" y="200" width="300" height="200" rx="12" fill="#fff1d6"/>
<rect x="150" y="150" width="140" height="300" rx="8" fill="#e6eff8"/><line x1="170" y1="170" x2="170" y2="430"/><line x1="200" y1="170" x2="200" y2="430"/><line x1="230" y1="170" x2="230" y2="430"/><line x1="260" y1="170" x2="260" y2="430"/>
<rect x="680" y="150" width="160" height="110" rx="10" fill="#e2f4e9"/><path d="M700 150 L700 130 M820 150 L820 130"/>
<circle cx="480" cy="300" r="46"/><rect x="660" y="300" width="190" height="80" rx="10" fill="#f1e9f5"/>
<path d="M630 250 L680 210"/><path d="M630 340 L660 340"/><circle cx="360" cy="460" r="26"/><path d="M386 460 L560 460"/>`, 'Generic engine bay, top view');

const yacht = frame(`
<path d="M70 300 Q230 110 640 120 L930 170 L930 430 L640 480 Q230 490 70 300 Z" fill="#fffef9"/>
<line x1="70" y1="300" x2="930" y2="300" stroke-dasharray="12 10" stroke="#c9bfa8"/>
<rect x="560" y="170" width="150" height="90" rx="10" fill="#fff1d6"/><rect x="560" y="340" width="150" height="90" rx="10" fill="#fff1d6"/>
<line x1="710" y1="215" x2="880" y2="215" stroke-width="7"/><line x1="710" y1="385" x2="880" y2="385" stroke-width="7"/>
<circle cx="895" cy="215" r="16"/><circle cx="895" cy="385" r="16"/>
<rect x="400" y="255" width="110" height="90" rx="10" fill="#e2f4e9"/>
<rect x="240" y="200" width="120" height="200" rx="14" fill="#e6eff8"/>
<rect x="760" y="250" width="70" height="40" rx="6" fill="#f1e9f5"/><rect x="760" y="310" width="70" height="40" rx="6" fill="#f1e9f5"/>
<path d="M900 245 L925 245 M900 355 L925 355" stroke-width="8" stroke="#8a8474"/>
<text x="600" y="160" font-family="sans-serif" font-size="18" fill="#8a8474" stroke="none">PORT</text><text x="590" y="460" font-family="sans-serif" font-size="18" fill="#8a8474" stroke="none">STARBOARD</text>`, 'Generic twin-engine motor yacht, plan view');

const aircraft = frame(`
<path d="M120 300 Q170 250 300 248 L760 256 L870 150 L905 150 L870 280 L875 318 L760 330 L300 342 Q170 342 120 300 Z" fill="#fffef9"/>
<rect x="128" y="258" width="130" height="84" rx="14" fill="#fff1d6"/>
<line x1="108" y1="210" x2="108" y2="390" stroke-width="7"/>
<path d="M420 140 L620 140 L570 255 L460 255 Z" fill="#e6eff8"/>
<rect x="290" y="262" width="90" height="46" rx="8" fill="#e2f4e9"/>
<line x1="520" y1="342" x2="520" y2="395"/><circle cx="520" cy="420" r="28" fill="#2a2b25"/>
<line x1="230" y1="342" x2="230" y2="390"/><circle cx="230" cy="408" r="20" fill="#2a2b25"/>
<path d="M800 300 L905 300" /><rect x="600" y="300" width="120" height="26" rx="6" fill="#f1e9f5"/>`, 'Generic single-engine turboprop, side view');

const generator = frame(`
<rect x="90" y="130" width="820" height="320" rx="18" fill="#fffef9"/>
<rect x="125" y="185" width="330" height="200" rx="10" fill="#fff1d6"/>
<rect x="480" y="200" width="230" height="170" rx="10" fill="#e6eff8"/><circle cx="595" cy="285" r="52"/>
<rect x="740" y="165" width="140" height="170" rx="8" fill="#2a2b25"/><rect x="760" y="185" width="100" height="56" rx="4" fill="#e2f4e9"/>
<circle cx="785" cy="280" r="10" fill="#c98a2a"/><circle cx="835" cy="280" r="10" fill="#44bf81"/>
<rect x="740" y="350" width="140" height="70" rx="8" fill="#f1e9f5"/>
<rect x="90" y="450" width="820" height="48" rx="8" fill="#e8e2d4"/>
<rect x="135" y="140" width="80" height="36" rx="6"/><line x1="160" y1="140" x2="160" y2="110"/>`, 'Generic diesel generator set, side view');

const tractor = frame(`
<path d="M170 330 L170 230 L470 215 L505 130 L720 130 L750 270 L840 300 L840 380 L170 380 Z" fill="#fffef9"/>
<rect x="515" y="150" width="190" height="115" rx="8" fill="#e6eff8"/>
<rect x="200" y="240" width="250" height="80" rx="8" fill="#fff1d6"/>
<circle cx="250" cy="410" r="72" fill="#2a2b25"/><circle cx="250" cy="410" r="30" fill="#c98a2a"/>
<circle cx="680" cy="385" r="118" fill="#2a2b25"/><circle cx="680" cy="385" r="50" fill="#c98a2a"/>
<path d="M840 320 L920 300 L940 360 L860 380" fill="#f1e9f5"/><circle cx="905" cy="345" r="10"/>
<rect x="760" y="380" width="60" height="40" rx="6" fill="#e2f4e9"/><line x1="460" y1="215" x2="460" y2="160" stroke-width="8"/>`, 'Generic farm tractor, side view');

export const STARTER_DIAGRAMS: StarterDiagram[] = [
  { code: 'GEN-CAR-EXT', title: 'Passenger car — exterior and running gear (generic)', asset_class: 'car', view_type: 'exterior', svg: car, regions: [
    { key: 'ENGINE', label: 'Engine bay', assembly: 'Engine and ancillaries', x: 11, y: 41, w: 17, h: 14, child: 'GEN-CAR-ENGINE' },
    { key: 'FRONT-WHEEL', label: 'Front wheel, brake and suspension', assembly: 'Front brakes and suspension', x: 16, y: 55, w: 16, h: 27 },
    { key: 'REAR-WHEEL', label: 'Rear wheel, brake and suspension', assembly: 'Rear brakes and suspension', x: 68, y: 55, w: 16, h: 27 },
    { key: 'GLASS', label: 'Windscreen and glazing', assembly: 'Glass and seals', x: 27, y: 28, w: 47, h: 14 },
    { key: 'EXHAUST', label: 'Exhaust and underbody', assembly: 'Exhaust system', x: 40, y: 68, w: 23, h: 8 },
    { key: 'REAR-LAMP', label: 'Rear lamps and tow point', assembly: 'Rear lighting', x: 87, y: 46, w: 9, h: 18 },
  ] },
  { code: 'GEN-CAR-ENGINE', title: 'Passenger car — engine bay (generic)', asset_class: 'car', view_type: 'engine_bay', svg: engineBay, parent: 'GEN-CAR-EXT', regions: [
    { key: 'BLOCK', label: 'Engine block and head', assembly: 'Engine core', x: 33, y: 33, w: 30, h: 34 },
    { key: 'RADIATOR', label: 'Radiator and cooling fans', assembly: 'Cooling system', x: 15, y: 25, w: 14, h: 50 },
    { key: 'BATTERY', label: 'Battery and terminals', assembly: 'Starting and charging', x: 68, y: 25, w: 16, h: 19 },
    { key: 'AIRBOX', label: 'Air filter housing', assembly: 'Air intake', x: 66, y: 50, w: 19, h: 14 },
    { key: 'BELT', label: 'Belt drive and pulleys', assembly: 'Accessory drive', x: 33, y: 72, w: 24, h: 10 },
  ] },
  { code: 'GEN-YACHT-PLAN', title: 'Twin-engine motor yacht — propulsion and power (generic)', asset_class: 'yacht', view_type: 'propulsion', svg: yacht, regions: [
    { key: 'PORT-ENGINE', label: 'Port main engine', assembly: 'Port propulsion', x: 56, y: 28, w: 15, h: 15 },
    { key: 'STBD-ENGINE', label: 'Starboard main engine', assembly: 'Starboard propulsion', x: 56, y: 57, w: 15, h: 15 },
    { key: 'PORT-DRIVE', label: 'Port shaft and propeller', assembly: 'Port drive line', x: 71, y: 33, w: 20, h: 6 },
    { key: 'STBD-DRIVE', label: 'Starboard shaft and propeller', assembly: 'Starboard drive line', x: 71, y: 61, w: 20, h: 6 },
    { key: 'GENSET', label: 'Onboard generator set', assembly: 'Auxiliary power (tracked as its own asset)', x: 40, y: 42, w: 11, h: 15 },
    { key: 'ELECTRICAL', label: 'Batteries, switchboard and navigation electronics', assembly: 'Electrical and navigation', x: 24, y: 33, w: 12, h: 34 },
    { key: 'ANODES', label: 'Rudders and sacrificial anodes', assembly: 'Steering and corrosion protection', x: 76, y: 41, w: 17, h: 18 },
  ] },
  { code: 'GEN-AIR-SIDE', title: 'Single-engine turboprop — airframe and powerplant (generic)', asset_class: 'aircraft', view_type: 'airframe', svg: aircraft, regions: [
    { key: 'POWERPLANT', label: 'Engine and accessories', assembly: 'Powerplant', x: 12, y: 43, w: 14, h: 14 },
    { key: 'PROPELLER', label: 'Propeller and governor', assembly: 'Propeller', x: 9, y: 34, w: 4, h: 32 },
    { key: 'AVIONICS', label: 'Instrument panel and avionics', assembly: 'Avionics', x: 29, y: 43, w: 9, h: 9 },
    { key: 'WING', label: 'Wing, flaps and ailerons', assembly: 'Wings and flight controls', x: 42, y: 23, w: 20, h: 20 },
    { key: 'MAIN-GEAR', label: 'Main landing gear, wheels and brakes', assembly: 'Landing gear (main)', x: 49, y: 57, w: 7, h: 18 },
    { key: 'NOSE-GEAR', label: 'Nose landing gear', assembly: 'Landing gear (nose)', x: 20, y: 57, w: 6, h: 16 },
    { key: 'EMPENNAGE', label: 'Fin, rudder and elevator', assembly: 'Empennage', x: 79, y: 24, w: 13, h: 32 },
  ] },
  { code: 'GEN-GENSET', title: 'Diesel generator set — engine, alternator and controls (generic)', asset_class: 'generator', view_type: 'control_panel', svg: generator, regions: [
    { key: 'ENGINE', label: 'Diesel engine and filters', assembly: 'Prime mover', x: 12, y: 31, w: 34, h: 34 },
    { key: 'ALTERNATOR', label: 'Alternator and voltage regulator', assembly: 'Alternator and excitation', x: 48, y: 33, w: 23, h: 29 },
    { key: 'CONTROLLER', label: 'Controller and display', assembly: 'Control panel', x: 74, y: 27, w: 14, h: 29 },
    { key: 'BATTERY', label: 'Start batteries and charger', assembly: 'Starting system', x: 74, y: 58, w: 14, h: 12 },
    { key: 'EXHAUST', label: 'Exhaust and silencer', assembly: 'Exhaust', x: 13, y: 18, w: 9, h: 12 },
    { key: 'BASE-TANK', label: 'Base frame and fuel tank', assembly: 'Fuel system', x: 9, y: 75, w: 82, h: 8 },
  ] },
  { code: 'GEN-TRACTOR-SIDE', title: 'Farm tractor — engine, drivetrain and hydraulics (generic)', asset_class: 'tractor', view_type: 'drivetrain', svg: tractor, regions: [
    { key: 'ENGINE', label: 'Engine, air and fuel filters', assembly: 'Engine', x: 20, y: 40, w: 25, h: 14 },
    { key: 'CAB', label: 'Cab and controls', assembly: 'Operator station', x: 51, y: 25, w: 19, h: 19 },
    { key: 'FRONT-AXLE', label: 'Front axle and wheel', assembly: 'Front axle', x: 18, y: 56, w: 15, h: 25 },
    { key: 'REAR-AXLE', label: 'Rear axle, final drive and wheel', assembly: 'Rear axle and transmission', x: 56, y: 45, w: 24, h: 40 },
    { key: 'HITCH', label: 'Three-point hitch and PTO', assembly: 'Hitch and PTO', x: 84, y: 49, w: 11, h: 15 },
    { key: 'HYDRAULICS', label: 'Hydraulic pump and remotes', assembly: 'Hydraulics', x: 76, y: 62, w: 7, h: 9 },
  ] },
];

/**
 * Accept SVG artwork only when it is inert: no scripts, event handlers,
 * external references or embedded documents. The app also renders artwork
 * through <img>, where scripts never run; this is the second line.
 */
export function assertSafeSvg(svg: string): void {
  const s = svg.toLowerCase();
  const bad = [/<script/, /\son[a-z]+\s*=/, /javascript:/, /<foreignobject/, /<iframe/, /<embed/, /<object/, /<!entity/, /<!doctype/,
    /(xlink:)?href\s*=\s*["'](?!#|data:image\/(png|jpe?g|webp);)/, /<use[^>]+href\s*=\s*["'](?!#)/, /url\(\s*['"]?(?!#)/];
  const hit = bad.find(r => r.test(s));
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(svg)) throw Object.assign(new Error('Artwork must be an SVG document'), { statusCode: 400 });
  if (hit) throw Object.assign(new Error('This SVG contains scripts or external references; export it as plain artwork'), { statusCode: 400 });
  if (svg.length > 2_000_000) throw Object.assign(new Error('SVG artwork is limited to 2 MB'), { statusCode: 413 });
}
