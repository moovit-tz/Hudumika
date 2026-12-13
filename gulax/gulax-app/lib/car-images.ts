// Primary CDN — MIT-licensed logo dataset (Japanese / European / Korean brands)
const LOGO_CDN = "https://cdn.jsdelivr.net/gh/filippofilip95/car-logos-dataset@master/logos/thumb"
// Secondary CDN — carlogos.org (Chinese brands + extras)
const CL = "https://www.carlogos.org/car-logos"

export const CAR_LOGO_MAP: Record<string, string> = {
  // ── Japanese ──────────────────────────────────────────────────────────────
  Toyota:           `${LOGO_CDN}/toyota.png`,
  Nissan:           `${LOGO_CDN}/nissan.png`,
  Mazda:            `${LOGO_CDN}/mazda.png`,
  Mitsubishi:       `${LOGO_CDN}/mitsubishi.png`,
  Subaru:           `${LOGO_CDN}/subaru.png`,
  Honda:            `${LOGO_CDN}/honda.png`,
  Suzuki:           `${LOGO_CDN}/suzuki.png`,
  Isuzu:            `${LOGO_CDN}/isuzu.png`,
  Lexus:            `${LOGO_CDN}/lexus.png`,
  Infiniti:         `${LOGO_CDN}/infiniti.png`,
  Daihatsu:         `${LOGO_CDN}/daihatsu.png`,
  Acura:            `${CL}/acura-logo.png`,
  // ── Korean ────────────────────────────────────────────────────────────────
  Hyundai:          `${LOGO_CDN}/hyundai.png`,
  Kia:              `${LOGO_CDN}/kia.png`,
  Genesis:          `${CL}/genesis-logo.png`,
  // ── German ────────────────────────────────────────────────────────────────
  "Mercedes-Benz":  `${LOGO_CDN}/mercedes-benz.png`,
  BMW:              `${LOGO_CDN}/bmw.png`,
  Audi:             `${LOGO_CDN}/audi.png`,
  Volkswagen:       `${LOGO_CDN}/volkswagen.png`,
  Porsche:          `${LOGO_CDN}/porsche.png`,
  Opel:             `${LOGO_CDN}/opel.png`,
  // ── American ──────────────────────────────────────────────────────────────
  Ford:             `${LOGO_CDN}/ford.png`,
  Chevrolet:        `${LOGO_CDN}/chevrolet.png`,
  Jeep:             `${LOGO_CDN}/jeep.png`,
  Dodge:            `${LOGO_CDN}/dodge.png`,
  Tesla:            `${CL}/tesla-logo.png`,
  GMC:              `${CL}/gmc-logo.png`,
  Cadillac:         `${CL}/cadillac-logo.png`,
  Buick:            `${CL}/buick-logo.png`,
  // ── British / European ────────────────────────────────────────────────────
  "Land Rover":     `${LOGO_CDN}/land-rover.png`,
  Jaguar:           `${LOGO_CDN}/jaguar.png`,
  Volvo:            `${LOGO_CDN}/volvo.png`,
  Skoda:            `${LOGO_CDN}/skoda.png`,
  Peugeot:          `${LOGO_CDN}/peugeot.png`,
  Renault:          `${LOGO_CDN}/renault.png`,
  Fiat:             `${LOGO_CDN}/fiat.png`,
  "Alfa Romeo":     `${CL}/alfa-romeo-logo.png`,
  Maserati:         `${CL}/maserati-logo.png`,
  Bentley:          `${CL}/bentley-logo.png`,
  "Rolls-Royce":    `${CL}/rolls-royce-logo.png`,
  Ferrari:          `${CL}/ferrari-logo.png`,
  Lamborghini:      `${CL}/lamborghini-logo.png`,
  Mini:             `${CL}/mini-logo.png`,

  // ── Chinese — Popular ─────────────────────────────────────────────────────
  BYD:              `${CL}/byd-logo.png`,
  Geely:            `${CL}/geely-logo.png`,
  Changan:          `${CL}/changan-logo.png`,
  Chery:            `${CL}/chery-logo.png`,
  Haval:            `${CL}/haval-logo.png`,
  "Great Wall":     `${CL}/great-wall-logo.png`,
  Wuling:           `${CL}/wuling-logo.png`,
  GAC:              `${CL}/gac-logo.png`,
  "GAC Trumpchi":   `${CL}/gac-trumpchi-logo.png`,
  Baojun:           `${CL}/baojun-logo.png`,
  "Lynk & Co":      `${CL}/lynkco-logo.png`,
  Roewe:            `${CL}/roewe-logo.png`,
  Exeed:            `${CL}/exeed-logo.png`,
  Maxus:            `${CL}/maxus-logo.png`,
  Bestune:          `${CL}/bestune-logo.png`,
  JAC:              `${CL}/jac-logo.png`,
  JMC:              `${CL}/jiangling-logo.png`,
  Brilliance:       `${CL}/brilliance-logo.png`,

  // ── Chinese — EV ──────────────────────────────────────────────────────────
  NIO:              `${CL}/nio-logo.png`,
  XPeng:            `${CL}/xpeng-logo.png`,
  "Li Auto":        `${CL}/lixiang-logo.png`,
  Zeekr:            `${CL}/zeekr-logo.png`,
  Leapmotor:        `${CL}/leapmotor-logo.png`,
  Aiways:           `${CL}/aiways-logo.png`,
  Arcfox:           `${CL}/arcfox-logo.png`,
  Geometry:         `${CL}/geometry-logo.png`,

  // ── Chinese — Luxury ──────────────────────────────────────────────────────
  Hongqi:           `${CL}/hongqi-logo.png`,
  HiPhi:            `${CL}/hiphi-logo.png`,
  WEY:              `${CL}/wey-logo.png`,

  // ── Chinese — Commercial / Trucks ─────────────────────────────────────────
  Foton:            `${CL}/foton-logo.png`,
  Sinotruk:         `${CL}/sinotruk-logo.png`,
  Shacman:          `${CL}/shacman-logo.png`,
  BeiBen:           `${CL}/beiben-logo.png`,
  Yutong:           `${CL}/yutong-logo.png`,
}

export function getCarLogo(make: string): string | null {
  return CAR_LOGO_MAP[make] ?? null
}

// ── Imagin.studio parametric car photos ─────────────────────────────────────
const IM = "https://cdn.imagin.studio/getimage"
const IM_KEY = process.env.NEXT_PUBLIC_IMAGIN_KEY ?? "img"

const IM_MAKE: Record<string, string> = {
  Toyota:          "toyota",      Nissan:      "nissan",
  Mazda:           "mazda",       Mitsubishi:  "mitsubishi",
  Subaru:          "subaru",      Honda:       "honda",
  Suzuki:          "suzuki",      Isuzu:       "isuzu",
  "Mercedes-Benz": "mercedes-benz", BMW:       "bmw",
  Audi:            "audi",        Volkswagen:  "volkswagen",
  Hyundai:         "hyundai",     Kia:         "kia",
  Ford:            "ford",        "Land Rover":"land-rover",
  Volvo:           "volvo",       Lexus:       "lexus",
  Jeep:            "jeep",        Renault:     "renault",
  Peugeot:         "peugeot",     Chevrolet:   "chevrolet",
  Porsche:         "porsche",     "Alfa Romeo":"alfa-romeo",
  Jaguar:          "jaguar",      Tesla:       "tesla",
  Skoda:           "skoda",       Mini:        "mini",
  Genesis:         "genesis",     GMC:         "gmc",
}

const IM_MODEL: Record<string, string> = {
  // Toyota
  Hilux: "hilux", "Land Cruiser": "land-cruiser", Prado: "land-cruiser-prado",
  Corolla: "corolla", Camry: "camry", RAV4: "rav4", Fortuner: "fortuner",
  HiAce: "hiace", Vitz: "yaris", Yaris: "yaris", Harrier: "harrier",
  Fielder: "corolla", Avensis: "avensis", Prius: "prius", Alphard: "alphard",
  Noah: "noah", Rush: "rush", Sienta: "sienta", Auris: "auris",
  Wish: "wish", "Mark X": "mark-x", Probox: "probox",
  // Nissan
  "X-Trail": "x-trail", Juke: "juke", Patrol: "patrol", Navara: "navara",
  Note: "note", Tiida: "tiida", March: "march", Serena: "serena",
  Murano: "murano", Pathfinder: "pathfinder", Frontier: "navara",
  Almera: "almera", Civilian: "civilian", Urvan: "nv350",
  // Mitsubishi
  Pajero: "pajero", Outlander: "outlander", L200: "l200",
  Lancer: "lancer", Galant: "galant", Eclipse: "eclipse",
  Delica: "delica", Grandis: "grandis", RVR: "rvr", Colt: "colt",
  "Eclipse Cross": "eclipse-cross",
  // Honda
  Civic: "civic", Accord: "accord", "CR-V": "cr-v", "HR-V": "hr-v",
  "Fit/Jazz": "jazz", Pilot: "pilot", Odyssey: "odyssey", Freed: "freed",
  Vezel: "vezel", Stream: "stream", "BR-V": "br-v",
  // Subaru
  Forester: "forester", Impreza: "impreza", Legacy: "legacy",
  Outback: "outback", XV: "xv", BRZ: "brz", WRX: "wrx", Tribeca: "tribeca",
  // BMW
  "3 Series": "3-series", "5 Series": "5-series", "7 Series": "7-series",
  X3: "x3", X5: "x5", X6: "x6", "1 Series": "1-series",
  "2 Series": "2-series", "4 Series": "4-series", X1: "x1", X7: "x7",
  // Mercedes-Benz
  "C-Class": "c-class", "E-Class": "e-class", "S-Class": "s-class",
  GLE: "gle", GLC: "glc", "A-Class": "a-class", Sprinter: "sprinter",
  Vito: "vito",
  // Volkswagen
  Golf: "golf", Polo: "polo", Passat: "passat", Tiguan: "tiguan",
  Touareg: "touareg", Jetta: "jetta", Amarok: "amarok", Caddy: "caddy",
  // Hyundai
  Tucson: "tucson", "Santa Fe": "santa-fe", Elantra: "elantra",
  Sonata: "sonata", Accent: "accent", Creta: "creta", ix35: "ix35",
  i10: "i10", i20: "i20", "Grand i10": "grand-i10",
  // Kia
  Sportage: "sportage", Sorento: "sorento", Picanto: "picanto",
  Rio: "rio", Cerato: "cerato", Soul: "soul", Carnival: "carnival",
  // Ford
  Ranger: "ranger", Explorer: "explorer", Escape: "escape",
  Focus: "focus", Fiesta: "fiesta", Everest: "everest",
  Transit: "transit", EcoSport: "ecosport",
  // Land Rover
  Discovery: "discovery", "Range Rover": "range-rover",
  Defender: "defender", Freelander: "freelander",
  "Range Rover Sport": "range-rover-sport",
  "Range Rover Evoque": "range-rover-evoque",
  // Mazda
  Demio: "2", Axela: "3", Atenza: "6", "CX-5": "cx-5",
  "CX-7": "cx-7", "CX-3": "cx-3", Premacy: "premacy", Verisa: "verisa",
  // Suzuki
  Alto: "alto", Swift: "swift", Vitara: "vitara", Jimny: "jimny",
  Baleno: "baleno", "Grand Vitara": "grand-vitara", Ertiga: "ertiga",
  // Isuzu
  "D-Max": "d-max", "MU-X": "mu-x",
  // Lexus
  LX: "lx", GX: "gx", RX: "rx", NX: "nx", IS: "is", ES: "es", LS: "ls", UX: "ux",
  "LX 570": "lx",
  // Volvo
  XC60: "xc60", XC90: "xc90", S60: "s60", S80: "s80",
  V40: "v40", V60: "v60", XC40: "xc40",
  // Jeep
  Wrangler: "wrangler", "Grand Cherokee": "grand-cherokee",
  Cherokee: "cherokee", Compass: "compass", Renegade: "renegade",
  Gladiator: "gladiator",
  // Chevrolet
  Captiva: "captiva", Cruze: "cruze", Trailblazer: "trailblazer",
  Traverse: "traverse", Tahoe: "tahoe", Spark: "spark",
  // Renault
  Clio: "clio", Megane: "megane", Duster: "duster", Captur: "captur",
  Koleos: "koleos",
  // Peugeot
  "208": "208", "308": "308", "508": "508",
  "2008": "2008", "3008": "3008", "5008": "5008",
  // Audi
  A3: "a3", A4: "a4", A5: "a5", A6: "a6",
  Q3: "q3", Q5: "q5", Q7: "q7",
  // Tesla
  "Model 3": "model-3", "Model Y": "model-y", "Model S": "model-s", "Model X": "model-x",
  // Porsche
  Cayenne: "cayenne", Macan: "macan", Panamera: "panamera", "911": "911",
  // Jaguar
  "F-Pace": "f-pace", "E-Pace": "e-pace", "I-Pace": "i-pace",
  XE: "xe", XF: "xf", XJ: "xj",
  // Skoda
  Octavia: "octavia", Superb: "superb", Kodiaq: "kodiaq", Karoq: "karoq",
  // GMC
  Terrain: "terrain", Acadia: "acadia", Yukon: "yukon",
  // Genesis
  GV70: "gv70", GV80: "gv80",
}

export function getCarImage(make: string, model: string, year = 2020): string | null {
  const ms = IM_MAKE[make]
  if (!ms) return null
  const mo = IM_MODEL[model]
  if (!mo) return null
  const y = Math.min(Math.max(year, 2010), 2024)
  return `${IM}?customer=${IM_KEY}&make=${ms}&modelFamily=${mo}&modelYear=${y}&angle=side&zoomType=fullscreen&width=900&height=450`
}

// Brand accent colors for placeholder gradient backgrounds
export const BRAND_COLORS: Record<string, string> = {
  Toyota:          "#eb0a1e",  Nissan:       "#c3002f",
  Mazda:           "#62162c",  Mitsubishi:   "#e4002b",
  Subaru:          "#013399",  Honda:        "#e40521",
  Suzuki:          "#1a3b7c",  Isuzu:        "#d60012",
  "Mercedes-Benz": "#00adef",  BMW:          "#0066b2",
  Audi:            "#bb0a30",  Volkswagen:   "#001e50",
  Hyundai:         "#002c5f",  Kia:          "#05141f",
  Ford:            "#003499",  "Land Rover": "#004a27",
  Volvo:           "#003057",  Lexus:        "#1a1a1a",
  Jeep:            "#2d3a2e",  Renault:      "#efdf00",
  Peugeot:         "#002d62",  Chevrolet:    "#d4af37",
  Porsche:         "#1c1c1c",  Jaguar:       "#1c1c1c",
  Tesla:           "#e82127",  Genesis:      "#1c1c1c",
  // Chinese brands
  BYD:             "#1d1d1f",  Geely:        "#003087",
  Changan:         "#c00020",  Chery:        "#1d4189",
  Haval:           "#c00020",  "Great Wall": "#c00020",
  NIO:             "#00c1de",  XPeng:        "#004dff",
  "Li Auto":       "#f5a623",  Zeekr:        "#0082ff",
  Hongqi:          "#d4002b",  Foton:        "#003087",
  Sinotruk:        "#1a3b7c",  Wuling:       "#0b5fa5",
  GAC:             "#003087",  JAC:          "#1d4189",
  Leapmotor:       "#ff6c00",  Maxus:        "#003087",
  Chery2:          "#1d4189",
}
