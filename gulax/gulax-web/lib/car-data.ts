import { CAR_LOGO_MAP, getCarLogo } from "./car-images"

export type MakeRegion =
  | "japanese"
  | "chinese"
  | "chinese_ev"
  | "european"
  | "korean_us"
  | "commercial"
  | "regional"

export type MakeEntry = {
  name: string
  region: MakeRegion
  /** Highlighted in the visual quick-pick grid (SBT core + leading Chinese & EV brands). */
  featured?: boolean
}

export const MAKE_REGION_TABS: { id: "featured" | "all" | MakeRegion; label: string }[] = [
  { id: "featured", label: "Top" },
  { id: "japanese", label: "Japanese" },
  { id: "chinese", label: "Chinese" },
  { id: "chinese_ev", label: "Modern EV" },
  { id: "european", label: "European" },
  { id: "korean_us", label: "KR & US" },
  { id: "commercial", label: "Trucks" },
  { id: "all", label: "All" },
]

export const MAKE_CATALOG: MakeEntry[] = [
  // ── Japanese (SBT Japan core + full JDM lineup) ───────────────────────────
  { name: "Toyota", region: "japanese", featured: true },
  { name: "Honda", region: "japanese", featured: true },
  { name: "Nissan", region: "japanese", featured: true },
  { name: "Mazda", region: "japanese", featured: true },
  { name: "Suzuki", region: "japanese", featured: true },
  { name: "Mitsubishi", region: "japanese", featured: true },
  { name: "Subaru", region: "japanese", featured: true },
  { name: "Daihatsu", region: "japanese", featured: true },
  { name: "Isuzu", region: "japanese", featured: true },
  { name: "Lexus", region: "japanese", featured: true },
  { name: "Hino", region: "commercial", featured: true },
  { name: "Mitsubishi Fuso", region: "commercial" },
  { name: "UD Trucks", region: "commercial" },
  { name: "Infiniti", region: "japanese" },
  { name: "Acura", region: "japanese" },
  { name: "Mitsuoka", region: "japanese" },

  // ── Chinese — Passenger, Crossover & SUV ──────────────────────────────────
  { name: "BYD", region: "chinese", featured: true },
  { name: "Jetour", region: "chinese", featured: true },
  { name: "Chery", region: "chinese", featured: true },
  { name: "Haval", region: "chinese", featured: true },
  { name: "Great Wall", region: "chinese" },
  { name: "Tank", region: "chinese" },
  { name: "Geely", region: "chinese", featured: true },
  { name: "Changan", region: "chinese", featured: true },
  { name: "MG", region: "chinese" },
  { name: "GAC", region: "chinese" },
  { name: "GAC Trumpchi", region: "chinese" },
  { name: "Omoda", region: "chinese" },
  { name: "Jaecoo", region: "chinese" },
  { name: "Exeed", region: "chinese" },
  { name: "Lynk & Co", region: "chinese" },
  { name: "Maxus", region: "chinese" },
  { name: "JAC", region: "chinese" },
  { name: "JMC", region: "chinese" },
  { name: "BAIC", region: "chinese" },
  { name: "Dongfeng", region: "chinese" },
  { name: "FAW", region: "chinese" },
  { name: "Bestune", region: "chinese" },
  { name: "Hongqi", region: "chinese" },
  { name: "Wuling", region: "chinese" },
  { name: "Baojun", region: "chinese" },
  { name: "Roewe", region: "chinese" },
  { name: "WEY", region: "chinese" },
  { name: "Kaiyi", region: "chinese" },
  { name: "Soueast", region: "chinese" },
  { name: "Zotye", region: "chinese" },
  { name: "Lifan", region: "chinese" },
  { name: "Brilliance", region: "chinese" },

  // ── Chinese & Global Modern Smart EVs ─────────────────────────────────────
  { name: "Tesla", region: "chinese_ev", featured: true },
  { name: "Zeekr", region: "chinese_ev" },
  { name: "NIO", region: "chinese_ev" },
  { name: "XPeng", region: "chinese_ev" },
  { name: "Li Auto", region: "chinese_ev" },
  { name: "Aion", region: "chinese_ev" },
  { name: "Leapmotor", region: "chinese_ev" },
  { name: "ORA", region: "chinese_ev" },
  { name: "Deepal", region: "chinese_ev" },
  { name: "Avatr", region: "chinese_ev" },
  { name: "Denza", region: "chinese_ev" },
  { name: "AITO", region: "chinese_ev" },
  { name: "Voyah", region: "chinese_ev" },
  { name: "NETA", region: "chinese_ev" },
  { name: "Xiaomi", region: "chinese_ev" },
  { name: "IM", region: "chinese_ev" },
  { name: "HiPhi", region: "chinese_ev" },
  { name: "Aiways", region: "chinese_ev" },
  { name: "Arcfox", region: "chinese_ev" },
  { name: "Rivian", region: "chinese_ev" },
  { name: "Lucid", region: "chinese_ev" },

  // ── European ──────────────────────────────────────────────────────────────
  { name: "Mercedes-Benz", region: "european", featured: true },
  { name: "BMW", region: "european", featured: true },
  { name: "Volkswagen", region: "european", featured: true },
  { name: "Audi", region: "european" },
  { name: "Land Rover", region: "european", featured: true },
  { name: "Volvo", region: "european" },
  { name: "Peugeot", region: "european" },
  { name: "Renault", region: "european" },
  { name: "Porsche", region: "european" },
  { name: "Opel", region: "european" },
  { name: "Skoda", region: "european" },
  { name: "Fiat", region: "european" },
  { name: "Alfa Romeo", region: "european" },
  { name: "Jaguar", region: "european" },
  { name: "Mini", region: "european" },
  { name: "Citroen", region: "european" },
  { name: "Seat", region: "european" },
  { name: "Cupra", region: "european" },
  { name: "Maserati", region: "european" },
  { name: "Bentley", region: "european" },
  { name: "Rolls-Royce", region: "european" },
  { name: "Ferrari", region: "european" },
  { name: "Lamborghini", region: "european" },

  // ── Korean & American ─────────────────────────────────────────────────────
  { name: "Hyundai", region: "korean_us", featured: true },
  { name: "Kia", region: "korean_us" },
  { name: "Genesis", region: "korean_us" },
  { name: "SsangYong", region: "korean_us" },
  { name: "Daewoo", region: "korean_us" },
  { name: "Ford", region: "korean_us", featured: true },
  { name: "Jeep", region: "korean_us" },
  { name: "Chevrolet", region: "korean_us" },
  { name: "Dodge", region: "korean_us" },
  { name: "Ram", region: "korean_us" },
  { name: "GMC", region: "korean_us" },
  { name: "Cadillac", region: "korean_us" },
  { name: "Buick", region: "korean_us" },
  { name: "Chrysler", region: "korean_us" },
  { name: "Lincoln", region: "korean_us" },

  // ── Commercial Trucks, Buses & Heavy Haulage ──────────────────────────────
  { name: "Sinotruk", region: "commercial" },
  { name: "Shacman", region: "commercial" },
  { name: "Foton", region: "commercial" },
  { name: "FAW Jiefang", region: "commercial" },
  { name: "Yutong", region: "commercial" },
  { name: "King Long", region: "commercial" },
  { name: "Higer", region: "commercial" },
  { name: "Golden Dragon", region: "commercial" },
  { name: "Zhongtong", region: "commercial" },
  { name: "BeiBen", region: "commercial" },
  { name: "XCMG", region: "commercial" },
  { name: "Scania", region: "commercial" },
  { name: "MAN", region: "commercial" },
  { name: "DAF", region: "commercial" },
  { name: "Iveco", region: "commercial" },

  // ── Indian & Regional ─────────────────────────────────────────────────────
  { name: "Tata", region: "regional" },
  { name: "Mahindra", region: "regional" },
  { name: "Ashok Leyland", region: "commercial" },
  { name: "Proton", region: "regional" },
  { name: "Perodua", region: "regional" },
]

export const POPULAR_MAKES: string[] = MAKE_CATALOG.map((m) => m.name)

export const MAKE_LOGO: Record<string, string> = CAR_LOGO_MAP
export { getCarLogo }

// ── Body Types (SBT Japan Bodi Aina silhouettes, local dark-mode-safe SVGs) ──
export type BodyTypeOption = {
  id: string
  label: string
  icon: string
}

export const BODY_TYPES: BodyTypeOption[] = [
  { id: "SUV", label: "SUV", icon: "/car-bodies/suv.svg" },
  { id: "Sedan", label: "Sedan", icon: "/car-bodies/sedan.svg" },
  { id: "Hatchback", label: "Hatchback", icon: "/car-bodies/hatchback.svg" },
  { id: "Station Wagon", label: "Station Wagon", icon: "/car-bodies/station-wagon.svg" },
  { id: "Pick up", label: "Pick up", icon: "/car-bodies/pick-up.svg" },
  { id: "Mini Van", label: "Mini Van", icon: "/car-bodies/mini-van.svg" },
  { id: "Van", label: "Van", icon: "/car-bodies/van.svg" },
  { id: "Wagon", label: "Wagon", icon: "/car-bodies/wagon.svg" },
  { id: "Coupe", label: "Coupe", icon: "/car-bodies/coupe.svg" },
  { id: "Convertible", label: "Convertible", icon: "/car-bodies/convertible.svg" },
  { id: "Truck", label: "Truck", icon: "/car-bodies/truck.svg" },
  { id: "Bus", label: "Bus", icon: "/car-bodies/bus.svg" },
  { id: "Heavy Equipment", label: "Heavy Equipment", icon: "/car-bodies/heavy-equipment.svg" },
]

// ── Technical Selection Databases (SBT Japan + BE FORWARD parity) ────────────
export const FUEL_TYPES = [
  "Petrol",
  "Diesel",
  "Hybrid (Petrol)",
  "Hybrid (Diesel)",
  "Plug-in Hybrid (PHEV)",
  "Electric (BEV)",
  "LPG / CNG",
] as const

export const TRANSMISSION_TYPES = [
  "Automatic (AT)",
  "CVT",
  "Manual (MT)",
  "Dual-Clutch (DCT)",
  "Semi-Automatic",
  "Single-Speed (EV)",
] as const

export const STEERING_TYPES = [
  { value: "RHD", label: "Right-Hand Drive (RHD)" },
  { value: "LHD", label: "Left-Hand Drive (LHD)" },
] as const

export const DRIVE_TYPES = ["2WD", "4WD / 4x4", "AWD"] as const

export const ENGINE_SIZE_PRESETS = [
  "660cc (0.7L)",
  "1,000cc (1.0L)",
  "1,200cc (1.2L)",
  "1,300cc (1.3L)",
  "1,500cc (1.5L)",
  "1,600cc (1.6L)",
  "1,800cc (1.8L)",
  "2,000cc (2.0L)",
  "2,200cc (2.2L)",
  "2,400cc (2.4L)",
  "2,500cc (2.5L)",
  "2,700cc (2.7L)",
  "2,800cc (2.8L)",
  "3,000cc (3.0L)",
  "3,200cc (3.2L)",
  "3,500cc (3.5L)",
  "4,000cc (4.0L)",
  "4,200cc (4.2L)",
  "4,500cc (4.5L)",
  "4,700cc (4.7L)",
  "5,700cc (5.7L)",
  "6,700cc+ (Heavy)",
  "Electric (EV / kWh)",
] as const

export const CAR_COLORS: { name: string; hex: string }[] = [
  { name: "Pearl White", hex: "#F8FAFC" },
  { name: "White", hex: "#FFFFFF" },
  { name: "Silver", hex: "#CBD5E1" },
  { name: "Grey / Gunmetal", hex: "#64748B" },
  { name: "Black", hex: "#18181B" },
  { name: "Dark Blue", hex: "#1E3A8A" },
  { name: "Blue", hex: "#2563EB" },
  { name: "Red", hex: "#DC2626" },
  { name: "Wine / Maroon", hex: "#7F1D1D" },
  { name: "Champagne / Gold", hex: "#D4AF37" },
  { name: "Beige", hex: "#D6C7B2" },
  { name: "Brown / Bronze", hex: "#78350F" },
  { name: "Orange", hex: "#EA580C" },
  { name: "Yellow", hex: "#EAB308" },
]

export const ORIGIN_MARKETS = [
  "Japan",
  "China",
  "UK",
  "UAE",
  "Thailand",
  "South Korea",
  "South Africa",
  "Germany",
  "Singapore",
  "USA",
  "India",
  "Local / East Africa",
] as const

export const MANUFACTURE_MONTHS = [
  { value: 1, label: "01 · Jan" },
  { value: 2, label: "02 · Feb" },
  { value: 3, label: "03 · Mar" },
  { value: 4, label: "04 · Apr" },
  { value: 5, label: "05 · May" },
  { value: 6, label: "06 · Jun" },
  { value: 7, label: "07 · Jul" },
  { value: 8, label: "08 · Aug" },
  { value: 9, label: "09 · Sep" },
  { value: 10, label: "10 · Oct" },
  { value: 11, label: "11 · Nov" },
  { value: 12, label: "12 · Dec" },
] as const

// ── Comprehensive Models per Make ────────────────────────────────────────────
export const POPULAR_MODELS: Record<string, string[]> = {
  // Japanese
  Toyota: [
    "Alphard", "Aqua", "Auris", "Avanza", "Avensis", "Axio", "Belta", "bZ4X", "C-HR", "Caldina", "Camry",
    "Carina", "Coaster", "Corolla", "Corolla Cross", "Crown", "Dyna", "Estima", "Fielder", "FJ Cruiser",
    "Fortuner", "Granvia", "Harrier", "HiAce", "Highlander", "Hilux", "Hilux Surf", "Ipsum", "ISIS", "IST",
    "Kluger", "Land Cruiser", "Land Cruiser 70", "Land Cruiser 200", "Land Cruiser 300", "Land Cruiser Prado",
    "Mark II", "Mark X", "Noah", "Passo", "Porte", "Premio", "Prius", "Probox", "Ractis", "Raize", "RAV4",
    "Roomy", "Rumion", "Rush", "Sienta", "Spade", "Starlet", "Succeed", "Supra", "Tacoma", "TownAce",
    "ToyoAce", "Tundra", "Vanguard", "Vellfire", "Venza", "Verossa", "Vios", "Vitz", "Voxy", "Wish", "Yaris", "Yaris Cross",
  ],
  Honda: [
    "Accord", "Acty", "Airwave", "BR-V", "City", "Civic", "CR-V", "CR-Z", "Crossroad", "Elysion", "Fit",
    "Fit Hybrid", "Fit Shuttle", "Freed", "Grace", "HR-V", "Insight", "Inspire", "Jade", "N-Box", "N-WGN",
    "Odyssey", "Partner", "Pilot", "Ridgeline", "Shuttle", "Stepwgn", "Stream", "Vezel", "WR-V", "ZR-V",
  ],
  Nissan: [
    "AD Van", "Almera", "Altima", "Ariya", "Atlas", "Bluebird Sylphy", "Caravan", "Civilian", "Clipper",
    "Cube", "Dayz", "Dualis", "Elgrand", "Frontier", "Fuga", "Juke", "Kicks", "Lafesta", "Leaf", "March",
    "Micra", "Murano", "Navara", "Note", "Note e-POWER", "NP200", "NP300 Hardbody", "NV200", "NV350 Urvan",
    "Pathfinder", "Patrol", "Primera", "Qashqai", "Roox", "Serena", "Skyline", "Sunny", "Teana", "Terra",
    "Tiida", "Tiida Latio", "Wingroad", "X-Trail",
  ],
  Mazda: [
    "Atenza", "Axela", "Biante", "Bongo", "BT-50", "Carol", "CX-3", "CX-30", "CX-5", "CX-60", "CX-7",
    "CX-8", "CX-9", "CX-90", "Demio", "Familia", "Flair", "Mazda2", "Mazda3", "Mazda6", "MPV", "MX-30",
    "MX-5 Roadster", "Premacy", "RX-8", "Scrum", "Titan", "Tribute", "Verisa",
  ],
  Suzuki: [
    "Alto", "Baleno", "Carry", "Celerio", "Ciaz", "Dzire", "Ertiga", "Escudo", "Every", "Fronx",
    "Grand Vitara", "Hustler", "Ignis", "Jimny", "Jimny Sierra", "Lapin", "Liana", "Solio", "Spacia",
    "Swift", "Swift Sport", "SX4", "SX4 S-Cross", "Vitara", "Wagon R", "Xbee",
  ],
  Mitsubishi: [
    "Airtrek", "ASX", "Canter", "Colt", "Colt Plus", "Delica D:2", "Delica D:5", "Eclipse Cross", "eK Wagon",
    "Galant Fortis", "Grandis", "i-MiEV", "L200 Triton", "Lancer", "Lancer Evolution", "Mirage", "Montero",
    "Outlander", "Outlander PHEV", "Pajero", "Pajero Io", "Pajero Mini", "Pajero Sport", "Rosa", "RVR", "Xpander",
  ],
  Subaru: [
    "Ascent", "BRZ", "Crosstrek", "Exiga", "Forester", "Impreza", "Impreza WRX", "Justy", "Legacy",
    "Legacy B4", "Legacy Outback", "Levorg", "Outback", "Pleo", "Sambar", "Solterra", "Stella", "Trezia", "WRX", "XV",
  ],
  Daihatsu: [
    "Atrai", "Be-go", "Boon", "Cast", "Copen", "Esse", "Hijet Cargo", "Hijet Truck", "Mira", "Mira e:S",
    "Move", "Move Conte", "Rocky", "Sirion", "Taft", "Tanto", "Terios", "Terios Kid", "Thor", "Wake",
  ],
  Isuzu: [
    "Bighorn", "Como", "D-Max", "ELF", "Forward", "FRR", "FSR", "FTR", "FVR", "Giga", "Journey",
    "KB Series", "MU-X", "NHR", "NKR", "NMR", "NPR", "NQR", "Trooper", "Wizard",
  ],
  Lexus: [
    "CT 200h", "ES 250", "ES 300h", "ES 350", "GS 300", "GS 350", "GX 460", "GX 550", "HS 250h", "IS 250",
    "IS 300", "IS 350", "LBX", "LC 500", "LM 350h", "LS 460", "LS 500", "LX 470", "LX 570", "LX 600",
    "NX 200t", "NX 300h", "NX 350h", "RC", "RX 300", "RX 350", "RX 450h", "RX 500h", "RZ 450e", "UX 200", "UX 250h",
  ],
  Hino: ["300 Series (Dutro)", "500 Series (Ranger)", "700 Series (Profia)", "Liesse II", "Melpha", "Poncho", "Selega"],
  "Mitsubishi Fuso": ["Canter", "Fighter", "Super Great", "Rosa Bus", "Aero Star", "Aero Queen", "eCanter"],
  "UD Trucks": ["Quon", "Condor", "Kazet", "Croner", "Quester", "Kuzer"],
  Infiniti: ["EX35", "FX35", "FX37", "G35", "G37", "M37", "Q50", "Q60", "Q70", "QX50", "QX55", "QX60", "QX70", "QX80"],
  Acura: ["ILX", "Integra", "MDX", "NSX", "RDX", "RLX", "TLX", "ZDX"],
  Mitsuoka: ["Buddy", "Galue", "Himiko", "Le-Seyde", "Nouera", "Orochi", "Ryugi", "Viewt"],

  // Chinese — Passenger, Crossover & SUV
  BYD: [
    "Atto 3 (Yuan Plus)", "Dolphin", "Seagull (Dolphin Mini)", "Seal", "Seal U", "Sealion 6", "Sealion 7",
    "Song Plus DM-i", "Song Pro DM-i", "Song L", "Tang", "Tang EV", "Han EV", "Han DM-i", "Qin Plus DM-i",
    "Qin L", "Yuan Up", "Destroyer 05", "Frigate 07", "Shark (Pickup)", "e6", "M6", "T3 Van",
  ],
  Jetour: [
    "Dashing", "T2 (Traveller)", "T1", "X70", "X70 Plus", "X70S", "X90", "X90 Plus", "X95", "X50", "Shanhai T2", "Shanhai L9",
  ],
  Chery: [
    "Tiggo 2 Pro", "Tiggo 4 Pro", "Tiggo 5x", "Tiggo 7 Pro", "Tiggo 7 Pro Max", "Tiggo 8", "Tiggo 8 Pro",
    "Tiggo 8 Pro Max", "Tiggo 9", "Arrizo 5", "Arrizo 6 Pro", "Arrizo 8", "eQ1", "eQ7", "QQ Ice Cream",
  ],
  Haval: [
    "Jolion", "Jolion HEV", "H6", "H6 GT", "H6 HEV", "H9", "Dargo (Big Dog)", "H2", "H4", "H5", "H7",
    "H8", "M6 Plus", "Raptor (Menglong)", "Xiaolong Max", "Chitu", "Shenshou",
  ],
  "Great Wall": ["Poer (P-Series)", "Cannon", "Shanhai Cannon", "Wingle 5", "Wingle 7", "Steed", "King Kong Cannon"],
  Tank: ["Tank 300", "Tank 300 HEV", "Tank 400 Hi4-T", "Tank 500", "Tank 500 Hi4-T", "Tank 700 Hi4-T"],
  Geely: [
    "Coolray (Binyue)", "Monjaro (Xingyue L)", "Starray (Boyue L)", "Azkarra (Boyue Pro)", "Okavango (Haoyue)",
    "Emgrand", "Preface (Xingrui)", "Tugella (Xingyue)", "Atlas Pro", "GX3 Pro", "Galaxy L6", "Galaxy L7", "Galaxy E8", "Geometry C", "Panda Mini",
  ],
  Changan: [
    "CS15", "CS35 Plus", "CS55 Plus", "CS75 Plus", "CS85 Coupe", "CS95", "UNI-T", "UNI-K", "UNI-V",
    "Alsvin", "Eado Plus", "Lamore", "Hunter (Pickup)", "F70", "Oshan X5", "Oshan X7 Plus", "Qiyuan A07", "Lumin",
  ],
  MG: ["MG3", "MG4 EV", "MG5", "MG6", "MG7", "MG ZS", "MG ZS EV", "MG HS", "MG RX5", "MG RX8", "MG One", "MG Whale", "Cyberster", "Extender"],
  GAC: ["GS3 Emzoom", "GS4", "GS5", "GS8", "Empow", "Emkoo", "M6 Pro", "M8", "GN6", "GN8"],
  "GAC Trumpchi": ["GS3", "GS4", "GS8", "Empow", "Emkoo", "M6", "M8", "E8", "E9"],
  Omoda: ["Omoda C5 (Omoda 5)", "Omoda E5 (EV)", "Omoda C7", "Omoda C9"],
  Jaecoo: ["Jaecoo J6", "Jaecoo J7", "Jaecoo J7 PHEV", "Jaecoo J8"],
  Exeed: ["LX", "TXL", "VX", "RX (Yaoguang)", "Sterra ES", "Sterra ET"],
  "Lynk & Co": ["01", "02", "03", "03+", "05", "06", "07 EM-P", "08 EM-P", "09", "Z10"],
  Maxus: ["T60", "T70", "T90", "T90 EV", "D60", "D90", "G10", "G50", "G90", "Mifa 7", "Mifa 9", "V80", "V90", "eDeliver 3", "eDeliver 9"],
  JAC: ["JS2", "JS3", "JS4", "JS6", "JS8", "J7", "T6 Pickup", "T8 Pro", "T9 Hunter", "Sunray Van", "E30X (Yiwei 3)", "N-Series Truck"],
  JMC: ["Vigus", "Grand Avenue (Dadao)", "Boarding", "Carrying Truck", "Conquer", "Touring Van"],
  BAIC: ["BJ30", "BJ40", "BJ40 Plus", "BJ60", "BJ80", "X35", "X55 II", "X7", "U5 Plus", "EU5"],
  Dongfeng: ["Forthing T5 EVO", "Forthing Friday", "Forthing U-Tour", "Aeolus Shine", "Aeolus Huge", "Rich 6", "Rich 7", "Nammi 01", "M-Hero 917"],
  FAW: ["Bestune T77", "Bestune T99", "Bestune B70", "Tiger VR", "Vita"],
  Bestune: ["T33", "T55", "T77", "T90", "T99", "B70", "B70S", "M9", "NAT"],
  Hongqi: ["H5", "H6", "H7", "H9", "HS3", "HS5", "HS7", "E-QM5", "E-HS9", "EH7", "EHS7", "HQ9"],
  Wuling: ["Air EV", "Hongguang Mini EV", "Binguo (Bingo)", "Starlight", "Almaz", "Alvez", "Cortez", "Confero", "Sunshine Van"],
  Baojun: ["Yep ( Yueye )", "Yep Plus", "Kiwi EV", "Cloud (Yunduo)", "510", "530", "RS-5"],
  Roewe: ["RX5", "RX5 Max", "RX8", "RX9", "i5", "i6 Max", "D7", "iMAX8", "Clever"],
  WEY: ["Coffee 01", "Coffee 02", "Lanshan (Blue Mountain)", "Gaoshan (Alpine)", "Mocha", "Latte", "Macchiato", "VV5", "VV6", "VV7"],
  Kaiyi: ["X3", "X3 Pro", "X7 (Kunlun)", "E5", "Shiyue"],
  Soueast: ["DX3", "DX5", "DX7", "DX8S", "S07", "S09"],
  Zotye: ["T300", "T500", "T600", "T700", "Z300"],
  Lifan: ["X60", "X70", "620", "820", "Myway", "Foison"],
  Brilliance: ["V3", "V5", "V6", "V7", "H530", "Jinbei Haise"],

  // Chinese & Modern Global Smart EVs
  Tesla: ["Model 3", "Model Y", "Model S", "Model X", "Cybertruck"],
  Zeekr: ["001", "007", "009", "7X", "X", "Mix"],
  NIO: ["ET5", "ET5 Touring", "ET7", "ET9", "ES6 (EL6)", "EC6", "ES7 (EL7)", "ES8 (EL8)", "Onvo L60"],
  XPeng: ["G3i", "G6", "G9", "P5", "P7", "P7i", "P7+", "X9", "MONA M03"],
  "Li Auto": ["L6", "L7", "L8", "L9", "MEGA", "Li ONE"],
  Aion: ["Aion Y Plus", "Aion S", "Aion S Max", "Aion V", "Aion LX Plus", "Hyper GT", "Hyper HT"],
  Leapmotor: ["T03", "C01", "C10", "C11", "C16", "B10"],
  ORA: ["Funky Cat (Good Cat / 03)", "07 (Lightning Cat)", "Ballet Cat", "Black Cat"],
  Deepal: ["S07 (S7)", "SL03 (L07)", "G318", "S05"],
  Avatr: ["Avatr 07", "Avatr 11", "Avatr 12"],
  Denza: ["D9", "N7", "N8", "Z9 GT"],
  AITO: ["M5", "M7", "M9"],
  Voyah: ["Free", "Dream (Dreamer)", "Passion (Zhuiguang)", "Courage (Zhiyin)"],
  NETA: ["NETA V (Aya)", "NETA X", "NETA L", "NETA S", "NETA GT", "NETA U"],
  Xiaomi: ["SU7", "SU7 Pro", "SU7 Max", "SU7 Ultra"],
  IM: ["IM L6", "IM L7", "IM LS6", "IM LS7"],
  HiPhi: ["HiPhi X", "HiPhi Z", "HiPhi Y"],
  Aiways: ["U5", "U6"],
  Arcfox: ["Alpha S", "Alpha T", "Alpha T5", "Koala"],
  Rivian: ["R1T", "R1S", "EDV"],
  Lucid: ["Air", "Gravity"],

  // European
  "Mercedes-Benz": [
    "A-Class", "B-Class", "C-Class", "CLA", "CLS", "E-Class", "EQA", "EQB", "EQC", "EQE", "EQS",
    "G-Class", "GLA", "GLB", "GLC", "GLE", "GLK", "GLS", "ML-Class", "S-Class", "SL", "Sprinter",
    "V-Class", "Viano", "Vito", "Actros", "Atego", "Axor",
  ],
  BMW: [
    "1 Series", "2 Series", "3 Series", "4 Series", "5 Series", "6 Series", "7 Series", "8 Series",
    "i3", "i4", "i5", "i7", "iX", "iX1", "iX3", "M3", "M4", "M5", "X1", "X2", "X3", "X4", "X5", "X6", "X7", "XM", "Z4",
  ],
  Volkswagen: [
    "Amarok", "Arteon", "Beetle", "Bora", "Caddy", "Crafter", "CrossPolo", "Golf", "Golf GTI",
    "ID.3", "ID.4", "ID.6", "ID. Buzz", "Jetta", "Multivan", "Passat", "Polo", "Scirocco", "Sharan",
    "T-Cross", "T-Roc", "Taigo", "Tiguan", "Touareg", "Touran", "Transporter", "Up!",
  ],
  Audi: [
    "A1", "A3", "A4", "A5", "A6", "A7", "A8", "e-tron", "Q2", "Q3", "Q4 e-tron", "Q5", "Q7", "Q8",
    "Q8 e-tron", "R8", "RS3", "RS6", "S3", "S4", "TT",
  ],
  "Land Rover": [
    "Defender 90", "Defender 110", "Defender 130", "Discovery", "Discovery Sport", "Freelander 2",
    "Range Rover", "Range Rover Evoque", "Range Rover Sport", "Range Rover Velar",
  ],
  Volvo: ["C40", "EX30", "EX90", "S40", "S60", "S80", "S90", "V40", "V60", "V90", "XC40", "XC60", "XC70", "XC90", "FH", "FM", "FMX"],
  Peugeot: ["206", "207", "208", "301", "308", "408", "508", "2008", "3008", "5008", "Boxer", "Expert", "Landtrek", "Partner", "Rifter"],
  Renault: ["Arkana", "Captur", "Clio", "Duster", "Kangoo", "Koleos", "Kwid", "Logan", "Master", "Megane", "Sandero", "Scenic", "Trafic", "Triber"],
  Porsche: ["718 Boxster", "718 Cayman", "911", "Cayenne", "Macan", "Macan EV", "Panamera", "Taycan"],
  Opel: ["Astra", "Combo", "Corsa", "Crossland", "Grandland", "Insignia", "Meriva", "Mokka", "Vectra", "Vivaro", "Zafira"],
  Skoda: ["Enyaq", "Fabia", "Kamiq", "Karoq", "Kodiaq", "Octavia", "Rapid", "Scala", "Superb", "Yeti"],
  Fiat: ["500", "500X", "Doblo", "Ducato", "Fiorino", "Fullback", "Panda", "Punto", "Strada", "Tipo"],
  "Alfa Romeo": ["147", "159", "Giulia", "Giulietta", "MiTo", "Stelvio", "Tonale"],
  Jaguar: ["E-Pace", "F-Pace", "F-Type", "I-Pace", "S-Type", "XE", "XF", "XJ"],
  Mini: ["Clubman", "Convertible", "Countryman", "Cooper 3-Door", "Cooper 5-Door", "Cooper SE", "Paceman"],
  Citroen: ["Berlingo", "C3", "C3 Aircross", "C4", "C4 Cactus", "C5 Aircross", "DS3", "DS4", "DS5", "Jumper", "Jumpy"],
  Seat: ["Arona", "Ateca", "Ibiza", "Leon", "Tarraco"],
  Cupra: ["Ateca", "Born", "Formentor", "Leon", "Tavascan"],
  Maserati: ["Ghibli", "GranTurismo", "Grecale", "Levante", "MC20", "Quattroporte"],
  Bentley: ["Bentayga", "Continental GT", "Flying Spur"],
  "Rolls-Royce": ["Cullinan", "Ghost", "Phantom", "Spectre", "Wraith"],
  Ferrari: ["296 GTB", "488", "812", "F8 Tributo", "Portofino", "Purosangue", "Roma", "SF90"],
  Lamborghini: ["Aventador", "Huracan", "Revuelto", "Urus"],

  // Korean & American
  Hyundai: [
    "Accent", "Avante", "County Bus", "Creta", "Elantra", "Galloper", "Grace", "Grand i10", "Grand Starex",
    "H-1", "H100 Porter", "i10", "i20", "i30", "IONIQ 5", "IONIQ 6", "ix35", "Kona", "Mighty", "Palisade",
    "Santa Fe", "Solaris", "Sonata", "Staria", "Terracan", "Tucson", "Venue",
  ],
  Kia: [
    "Bongo Truck", "Carens", "Carnival", "Ceed", "Cerato", "EV5", "EV6", "EV9", "Forte", "K5 (Optima)",
    "Morning", "Niro", "Picanto", "Rio", "Seltos", "Sonet", "Sorento", "Soul", "Sportage", "Stinger", "Stonic", "Telluride",
  ],
  Genesis: ["G70", "G80", "G90", "GV60", "GV70", "GV80"],
  SsangYong: ["Actyon", "Korando", "Kyron", "Musso", "Rexton", "Rodius", "Tivoli", "Torres"],
  Daewoo: ["Cielo", "Damas", "Kalos", "Lacetti", "Lanos", "Matiz", "Novus Truck"],
  Ford: [
    "Bronco", "Bronco Sport", "EcoSport", "Edge", "Escape", "Everest", "Expedition", "Explorer",
    "F-150", "F-250", "Fiesta", "Focus", "Kuga", "Maverick", "Mondeo", "Mustang", "Mustang Mach-E",
    "Puma", "Ranger", "Ranger Raptor", "Territory", "Transit",
  ],
  Jeep: ["Avenger", "Cherokee", "Commander", "Compass", "Gladiator", "Grand Cherokee", "Patriot", "Renegade", "Wrangler"],
  Chevrolet: ["Aveo", "Blazer", "Camaro", "Captiva", "Colorado", "Corvette", "Cruze", "Equinox", "Malibu", "Orlando", "Silverado", "Spark", "Suburban", "Tahoe", "Trailblazer", "Traverse", "Trax"],
  Dodge: ["Caliber", "Challenger", "Charger", "Durango", "Journey", "Nitro", "RAM 1500"],
  Ram: ["1500", "2500", "3500", "ProMaster", "Rampage"],
  GMC: ["Acadia", "Canyon", "Hummer EV", "Savana", "Sierra 1500", "Sierra 2500HD", "Terrain", "Yukon"],
  Cadillac: ["CT4", "CT5", "Escalade", "LYRIQ", "SRX", "XT4", "XT5", "XT6"],
  Buick: ["Enclave", "Encore", "Envision", "Envista", "GL8", "LaCrosse", "Regal"],
  Chrysler: ["200", "300C", "Grand Voyager", "Pacifica", "PT Cruiser", "Town & Country"],
  Lincoln: ["Aviator", "Corsair", "MKX", "MKZ", "Nautilus", "Navigator"],

  // Commercial Trucks, Buses & Heavy Haulage
  Sinotruk: ["HOWO 371", "HOWO 336", "HOWO A7", "HOWO T7H", "HOWO TX", "HOWO NX", "HOWO Light Truck", "Sitrak C7H", "Sitrak G7", "Hohan N7G"],
  Shacman: ["F3000", "H3000", "M3000", "X3000", "X5000", "X6000", "L3000"],
  Foton: ["Tunland G7", "Tunland V9", "Aumark S", "Auman EST", "Auman GTL", "Tornado", "View CS2 Van", "Toano"],
  "FAW Jiefang": ["J6P", "J6L", "J7", "JH6", "JK6", "Tiger V"],
  Yutong: ["ZK6122H9", "ZK6129H", "ZK6118HGA", "ZK6858H9", "ZK6729D", "T12", "E12 Electric Bus", "C12 Pro"],
  "King Long": ["XMQ6127", "XMQ6119", "XMQ6900", "Kingo Van"],
  Higer: ["KLQ6129", "KLQ6115", "KLQ6896", "H5C Minibus", "Azure EV"],
  "Golden Dragon": ["XML6125", "XML6112", "Navigator", "Kast Coaster", "Hiace Van"],
  Zhongtong: ["LCK6127H", "Magnate", "Compass", "N12 Electric"],
  BeiBen: ["NG80", "V3", "2538", "2638", "4038 Tipper"],
  XCMG: ["Hanvan G7", "Hanvan G9", "XGA3250 Tipper", "QY25K5 Crane"],
  Scania: ["P-Series (P360 / P410)", "G-Series (G410 / G460)", "R-Series (R450 / R500)", "S-Series", "Touring HD Bus", "Marcopolo Bus"],
  MAN: ["TGX", "TGS", "TGM", "TGL", "CLA", "Lion's Coach"],
  DAF: ["XF 105", "XF 480", "XG", "XG+", "CF 85", "CF 400", "LF"],
  Iveco: ["Daily", "Eurocargo", "Stralis", "S-Way", "Trakker", "T-Way"],

  // Indian & Regional
  Tata: ["Ace", "Xenon", "Intra", "Ultra", "LPT 1618", "Prima", "Signa", "Safari", "Harrier", "Nexon", "Starbus"],
  Mahindra: ["Bolero", "Pik Up", "Scorpio", "Scorpio-N", "XUV300", "XUV700", "Thar", "Blazo Truck"],
  "Ashok Leyland": ["Boss", "Ecomet", "Captain", "Falcon Bus", "Dost"],
  Proton: ["Saga", "Persona", "Iriz", "X50", "X70", "X90", "Exora"],
  Perodua: ["Myvi", "Axia", "Bezza", "Ativa", "Alza", "Aruz"],
}

// ── Common Model / Chassis Codes (SBT "Alama ya siri ya modeli" & BE FORWARD "Model Code") ─
export const MODEL_CODES: Record<string, string[]> = {
  "Toyota:Land Cruiser Prado": ["GDJ150W", "TRJ150W", "GRJ150W", "KDJ120W", "TRJ120W", "KZJ95W", "GDJ250W"],
  "Toyota:Prado": ["GDJ150W", "TRJ150W", "KDJ120W", "KZJ95W", "GDJ250W"],
  "Toyota:Land Cruiser": ["FJA300W", "VJA300W", "VDJ200", "URJ202W", "UZJ100W", "HDJ101K", "HZJ79", "VDJ79", "HZJ76"],
  "Toyota:Land Cruiser 70": ["HZJ79", "VDJ79", "GDJ76W", "GRJ79K", "HZJ76V"],
  "Toyota:Land Cruiser 200": ["VDJ200", "URJ202W", "UZJ200W"],
  "Toyota:Land Cruiser 300": ["FJA300W", "VJA300W"],
  "Toyota:Hilux": ["GUN125", "GUN126", "GUN135", "KUN25", "KUN26", "KUN15", "LN166", "RZN169"],
  "Toyota:Harrier": ["MXUA80", "AXUH80", "ZSU60W", "ZSU65W", "AVU65W", "ACU30W", "MCU30W"],
  "Toyota:RAV4": ["MXAA54", "AXAH54", "ACA31W", "ACA36W", "ACA21W", "ZCA26W"],
  "Toyota:HiAce": ["GDH201V", "GDH206V", "KDH201V", "KDH206V", "TRH200V", "TRH214W", "TRH224W", "LH172"],
  "Toyota:Alphard": ["AGH30W", "AYH30W", "GGH30W", "ANH20W", "ATH20W", "AGH40W"],
  "Toyota:Vellfire": ["AGH30W", "AYH30W", "ANH20W", "AAHH40W"],
  "Toyota:Noah": ["ZWR90W", "MZRA90W", "ZRR80W", "ZWR80G", "ZRR70W", "AZR60G"],
  "Toyota:Voxy": ["ZWR90W", "ZRR80W", "ZWR80W", "ZRR70W"],
  "Toyota:Vitz": ["KSP130", "NSP130", "NCP131", "NHP130", "SCP90", "NCP91"],
  "Toyota:Yaris": ["MXPA10", "MXPH10", "KSP210"],
  "Toyota:IST": ["NCP110", "NCP115", "ZSP110", "NCP60", "NCP61"],
  "Toyota:Corolla": ["ZWE211", "NRE210", "NZE161", "NZE141", "NZE121"],
  "Toyota:Fielder": ["NKE165G", "NZE161G", "ZRE162G", "NZE141G"],
  "Toyota:Axio": ["NKE165", "NZE161", "NZE141"],
  "Toyota:Premio": ["NZT260", "ZRT260", "ZZT240", "NZT240"],
  "Toyota:Crown": ["AZSH20", "ARS220", "AWS210", "GRS200", "GRS180"],
  "Toyota:Mark X": ["GRX130", "GRX133", "GRX120"],
  "Toyota:Prius": ["MXWH60", "ZVW50", "ZVW51", "ZVW30", "NHW20"],
  "Toyota:Aqua": ["MXPK11", "NHP10"],
  "Toyota:Sienta": ["MXPL10G", "NHP170G", "NSP170G", "NCP81G"],
  "Toyota:Probox": ["NHP160V", "NCP160V", "NCP51V"],
  "Toyota:Succeed": ["NHP160V", "NCP160V", "NCP58G"],
  "Toyota:Wish": ["ZGE20W", "ZGE20G", "ZNE10G"],
  "Toyota:Rush": ["J210E", "J200E", "F800"],
  "Toyota:Raize": ["A200A", "A210A", "A202A"],
  "Toyota:Fortuner": ["GUN156", "GUN165", "KUN51", "TRN280"],
  "Toyota:Coaster": ["XZB70", "XZB50", "HZB50"],
  "Nissan:X-Trail": ["T33", "SNT33", "NT32", "T32", "HNT32", "NT31", "NT30"],
  "Nissan:Dualis": ["KNJ10", "KJ10", "NJ10", "J10"],
  "Nissan:Juke": ["YF15", "F15", "NF15"],
  "Nissan:Note": ["E13", "HE12", "E12", "E11"],
  "Nissan:Serena": ["C28", "HFC27", "GC27", "C26", "CC25"],
  "Nissan:Patrol": ["Y62", "Y61", "GU", "GQ"],
  "Nissan:Navara": ["D23", "NP300", "D40", "D22"],
  "Nissan:NV350 Urvan": ["VR2E26", "VW2E26", "CW4E26"],
  "Honda:Fit": ["GR1", "GR3", "GK3", "GP5", "GE6", "GD1"],
  "Honda:Vezel": ["RV5", "RU3", "RU1", "RU4"],
  "Honda:CR-V": ["RW1", "RT5", "RM1", "RM4", "RE4", "RD5"],
  "Honda:Stepwgn": ["RP8", "RP5", "RP3", "RK5", "RG1"],
  "Honda:Freed": ["GB7", "GB5", "GP3", "GB3"],
  "Subaru:Forester": ["SL5", "SK9", "SKE", "SJ5", "SJG", "SH5", "SG5"],
  "Subaru:XV": ["GTE", "GT7", "GT3", "GP7"],
  "Subaru:Outback": ["BT5", "BS9", "BRM", "BP9"],
  "Subaru:Impreza": ["GU7", "GT7", "GT3", "GP7", "GH2"],
  "Mazda:CX-5": ["KF2P", "KF5P", "KFEP", "KE2FW", "KE2AW", "KEEFW"],
  "Mazda:CX-3": ["DK8FW", "DK5FW", "DKEFW"],
  "Mazda:CX-8": ["KG2P", "KG5P"],
  "Mazda:Demio": ["DJ5FS", "DJ3FS", "DE3FS"],
  "Mazda:Axela": ["BM5FP", "BM2FS", "BL5FW"],
  "Suzuki:Swift": ["ZCEDS", "ZC83S", "ZC53S", "ZC33S", "ZC72S", "ZC71S"],
  "Suzuki:Escudo": ["YEA1S", "YD21S", "TDA4W", "TD54W"],
  "Suzuki:Jimny": ["JB64W", "JB74W", "JB23W", "JB43W"],
  "Suzuki:Hustler": ["MR92S", "MR52S", "MR41S", "MR31S"],
  "Mitsubishi:Outlander": ["GN0W", "GG3W", "GG2W", "GF8W", "CW5W"],
  "Mitsubishi:Pajero": ["V98W", "V93W", "V88W", "V75W"],
  "Mitsubishi:RVR": ["GA4W", "GA3W"],
  "Mitsubishi:Delica D:5": ["CV1W", "CV5W", "CV2W"],
  "Isuzu:D-Max": ["RG01", "RT85", "TFR85", "TFS85"],
  "Isuzu:ELF": ["NJR85", "NMR85", "NPR85", "NQR85", "NKR81"],
  "BYD:Atto 3 (Yuan Plus)": ["SC6458", "BYD6450"],
  "BYD:Song Plus DM-i": ["BYD6470ST6HEV"],
  "BYD:Seal": ["BYD7006BEV"],
  "BYD:Dolphin": ["BYD7004BEV"],
  "BYD:Seagull (Dolphin Mini)": ["BYD7003BEV"],
  "BYD:Shark (Pickup)": ["BYD1030PHEV"],
  "Jetour:T2 (Traveller)": ["SQR6481"],
  "Jetour:Dashing": ["SQR6460"],
  "Jetour:X70 Plus": ["SQR6472"],
  "Chery:Tiggo 7 Pro": ["SQR6452"],
  "Chery:Tiggo 8 Pro": ["SQR6474"],
  "Haval:H6": ["CC6470"],
  "Haval:Jolion": ["CC6450"],
  "Tank:Tank 300": ["CC2030"],
  "Tank:Tank 500": ["CC6500"],
  "Sinotruk:HOWO 371": ["ZZ4257N3247", "ZZ3257N3847"],
  "Sinotruk:HOWO T7H": ["ZZ4257V324HE1"],
  "Shacman:F3000": ["SX4255JV324", "SX3255DR384"],
  "Shacman:X3000": ["SX42584V324"],
}

export function getModelCodes(make: string, model: string): string[] {
  if (!make || !model) return []
  return MODEL_CODES[`${make}:${model}`] ?? []
}

/** Makes and models for the other plated vehicles; the lists above are cars & commercial trucks. */
export const OTHER_MODELS: Record<string, Record<string, string[]>> = {
  motorcycles: {
    Bajaj: ["Boxer BM 100", "Boxer BM 125", "Boxer BM 150", "Boxer X150", "Pulsar 150", "Pulsar NS200", "Discover 125"],
    TVS: ["HLX 100", "HLX 125", "HLX 150", "HLX 150X", "Apache RTR 160", "Apache RTR 200", "Star HLX"],
    Honda: ["CG 125", "CB 125F", "ACE 125", "ACE 110", "XR 150L", "XR 190L", "CRF 250L"],
    Yamaha: ["YBR 125", "Crux Rev", "DT 125", "DT 175", "XTZ 125", "XTZ 150", "FZ-S"],
    Suzuki: ["GN 125", "AX 100", "DR 200", "Gixxer 150"],
    Haojue: ["HJ125-7", "HJ150-11", "KA150", "NK150", "EG150"],
    Sanlg: ["SL125-5", "SL150-5", "King 150"],
    Fekon: ["FK125", "FK150", "FK200"],
    KingLion: ["KL125", "KL150"],
    KTM: ["Duke 200", "Duke 390", "Adventure 390", "250 EXC"],
  },
  bajaj: {
    Bajaj: ["RE 4S", "RE Maxima Z", "RE Maxima C (Cargo)", "RE Compact", "Qute"],
    TVS: ["King Deluxe", "King Duramax", "King Kargo"],
    Piaggio: ["Ape City Plus", "Ape Xtra LDX", "Ape Auto DX", "Ape E-City (EV)"],
  },
}
