import { AirVent, Anchor, BatteryCharging, Bike, Car, Gauge, Package, Plane, Ship, Tractor, Truck, Zap, type LucideIcon } from "lucide-react"

const ICON: Record<string, LucideIcon> = {
  cars: Car, motorcycles: Bike, bajaj: Bike, trucks_trailers: Truck, ac: AirVent, generators: Zap, marine: Anchor, ships: Ship,
  aviation: Plane, compressors: Gauge, mining_construction_ag: Tractor, ev_storage: BatteryCharging,
}
export function UnitIcon({ industry, size = 16 }: { industry: string | null | undefined; size?: number }) {
  const Icon = ICON[industry ?? "cars"] ?? Package
  return <Icon size={size} aria-hidden="true" />
}

const INK = "#1f2937", MID = "#64748b", PALE = "#cbd5e1", GLASS = "#e2e8f0", LAMP = "#fef3c7"

function Wheel({ x, y = 86, r = 22 }: { x: number; y?: number; r?: number }) {
  return <g><circle cx={x} cy={y} r={r} fill={INK} /><circle cx={x} cy={y} r={r * 0.58} fill={PALE} /><circle cx={x} cy={y} r={r * 0.22} fill="#475569" /></g>
}

/** Side view of what the industry services, on a common 340 × 124 stage. `tint` is the unit's own colour. */
function Drawing({ industry, tint }: { industry: string; tint: string }) {
  switch (industry) {
    case "cars":
      return <>
        <path d="M36 86 C32 86 28 82 28 77 L30 64 C32 58 40 53 56 50 L102 31 C116 25 138 22 168 22 L220 22 C245 22 268 35 286 49 L307 53 C315 55 318 62 318 71 L317 79 C316 84 311 86 304 86 L284 86 A26 26 0 0 0 232 86 L108 86 A26 26 0 0 0 56 86 Z" fill={tint} />
        <path d="M108 48 L122 31 C134 28 152 27 174 27 L212 27 C232 27 252 36 266 48 Z" fill={GLASS} opacity="0.88" />
        <rect x="176" y="27" width="7" height="21" rx="2" fill={tint} opacity="0.85" />
        <path d="M32 62 L44 59 L42 68 L30 68 Z" fill={LAMP} opacity="0.92" />
        <path d="M304 60 L316 62 L315 69 L302 68 Z" fill="#fca5a5" opacity="0.9" />
        <Wheel x={82} /><Wheel x={258} />
      </>
    case "motorcycles":
      return <>
        <path d="M110 82 L136 50 L206 46 L232 82" fill="none" stroke={MID} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M206 46 L196 22 L178 20" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M206 34 L234 82" stroke={PALE} strokeWidth="7" strokeLinecap="round" />
        <path d="M146 36 C160 28 190 28 200 40 C198 52 178 56 154 54 Z" fill={tint} />
        <path d="M96 40 C112 34 132 36 148 42 L150 52 L110 52 C102 50 97 46 96 40 Z" fill={INK} />
        <rect x="146" y="58" width="42" height="30" rx="7" fill={MID} /><path d="M150 66 H184 M150 73 H184 M150 80 H184" stroke={PALE} strokeWidth="2.5" />
        <path d="M152 90 H98" stroke={PALE} strokeWidth="7" strokeLinecap="round" />
        <circle cx="214" cy="38" r="7" fill={LAMP} />
        <Wheel x={104} y={82} r={26} /><Wheel x={236} y={82} r={26} />
      </>
    case "bajaj":
      return <>
        <path d="M92 18 H206 C216 18 224 24 230 34 L252 62 C262 64 268 70 268 80 V88 H86 V24 C86 20 88 18 92 18 Z" fill={tint} />
        <path d="M100 28 H154 V58 H100 Z M164 28 H204 C210 28 214 32 218 38 L232 58 H164 Z" fill={GLASS} opacity="0.88" />
        <path d="M86 18 H210" stroke={INK} strokeWidth="6" strokeLinecap="round" />
        <circle cx="258" cy="72" r="6" fill={LAMP} /><rect x="104" y="66" width="46" height="8" rx="4" fill={INK} opacity="0.5" />
        <Wheel x={116} y={90} r={18} /><Wheel x={246} y={90} r={18} />
      </>
    case "trucks_trailers":
      return <>
        <rect x="20" y="16" width="206" height="62" rx="5" fill={PALE} /><path d="M60 18 V76 M100 18 V76 M140 18 V76 M180 18 V76" stroke={MID} strokeWidth="2" opacity="0.5" />
        <rect x="20" y="78" width="214" height="8" fill={INK} />
        <path d="M236 26 H274 C282 26 288 30 291 38 L300 60 C308 62 314 66 314 74 V90 H236 Z" fill={tint} />
        <path d="M248 34 H272 C277 34 280 37 282 41 L289 58 H248 Z" fill={GLASS} opacity="0.88" /><rect x="304" y="70" width="10" height="8" rx="2" fill={LAMP} />
        <Wheel x={52} y={92} r={16} /><Wheel x={90} y={92} r={16} /><Wheel x={200} y={92} r={16} /><Wheel x={282} y={92} r={16} />
      </>
    case "ac":
      return <>
        <rect x="22" y="18" width="160" height="46" rx="10" fill={PALE} /><rect x="22" y="18" width="160" height="28" rx="10" fill="#f1f5f9" />
        <path d="M36 54 H168" stroke={MID} strokeWidth="4" strokeLinecap="round" /><circle cx="168" cy="32" r="4" fill={tint} />
        <path d="M56 74 C50 82 62 88 56 98 M100 74 C94 82 106 88 100 98 M144 74 C138 82 150 88 144 98" fill="none" stroke="#93c5fd" strokeWidth="4" strokeLinecap="round" />
        <path d="M182 40 H204 V92 H222" fill="none" stroke="#b45309" strokeWidth="5" strokeLinejoin="round" />
        <rect x="222" y="26" width="98" height="78" rx="7" fill="#e2e8f0" /><rect x="222" y="26" width="98" height="78" rx="7" fill="none" stroke={MID} strokeWidth="2.5" />
        <circle cx="264" cy="65" r="29" fill={INK} /><path d="M264 65 C256 48 270 42 276 50 Z M264 65 C281 73 275 87 265 85 Z M264 65 C247 73 239 62 246 54 Z" fill={PALE} /><circle cx="264" cy="65" r="5" fill={MID} />
        <path d="M302 42 H312 M302 52 H312 M302 62 H312 M302 72 H312" stroke={MID} strokeWidth="3" strokeLinecap="round" />
        <rect x="232" y="104" width="14" height="5" fill={INK} /><rect x="296" y="104" width="14" height="5" fill={INK} />
      </>
    case "generators":
      return <>
        <rect x="40" y="26" width="260" height="66" rx="8" fill={tint} /><rect x="30" y="92" width="280" height="12" rx="3" fill={INK} />
        <path d="M250 26 V12 H266 V26" fill="none" stroke={MID} strokeWidth="7" />
        <rect x="56" y="38" width="62" height="42" rx="5" fill={INK} /><rect x="63" y="45" width="30" height="14" rx="2" fill={LAMP} /><circle cx="104" cy="52" r="5" fill="#dc2626" /><path d="M64 68 H110" stroke={MID} strokeWidth="4" strokeLinecap="round" />
        <path d="M140 40 H200 M140 49 H200 M140 58 H200 M140 67 H200 M140 76 H200" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" opacity="0.45" />
        <path d="M252 38 L236 60 H250 L244 80 L264 54 H250 Z" fill={LAMP} />
      </>
    case "marine":
      return <>
        <path d="M30 62 H292 C286 84 262 98 232 98 H74 C50 98 36 82 30 62 Z" fill={tint} /><path d="M34 70 H288" stroke="#fff" strokeWidth="3" opacity="0.5" />
        <path d="M128 62 L146 34 H206 L226 62 Z" fill={GLASS} /><path d="M146 34 H210" stroke={INK} strokeWidth="5" strokeLinecap="round" /><path d="M176 36 V62" stroke={MID} strokeWidth="3" />
        <path d="M12 46 H36 C40 46 42 49 42 53 V66 H14 Z" fill={INK} /><path d="M24 66 V100 M16 102 H34" stroke={MID} strokeWidth="6" strokeLinecap="round" />
        <path d="M8 110 C36 102 60 116 92 109 C126 102 152 116 186 109 C220 102 248 116 280 109 C300 105 318 110 332 108" fill="none" stroke="#93c5fd" strokeWidth="4" strokeLinecap="round" />
      </>
    case "ships":
      return <>
        <path d="M22 66 H322 L298 100 H52 C38 96 28 82 22 66 Z" fill={tint} /><path d="M28 78 H314" stroke="#fff" strokeWidth="3" opacity="0.4" />
        <rect x="40" y="30" width="54" height="36" fill={GLASS} /><path d="M46 40 H88 M46 50 H88" stroke={MID} strokeWidth="5" strokeDasharray="7 5" /><rect x="58" y="10" width="16" height="20" fill={INK} /><rect x="58" y="14" width="16" height="5" fill={tint} />
        <rect x="108" y="46" width="34" height="20" fill="#b45309" /><rect x="144" y="46" width="34" height="20" fill={MID} /><rect x="180" y="46" width="34" height="20" fill="#1d4ed8" /><rect x="216" y="46" width="34" height="20" fill="#b45309" /><rect x="126" y="25" width="34" height="20" fill="#1d4ed8" /><rect x="162" y="25" width="34" height="20" fill="#b45309" /><rect x="198" y="25" width="34" height="20" fill={MID} />
        <path d="M6 112 C36 104 60 118 92 111 C126 104 152 118 186 111 C220 104 248 118 280 111 C300 107 318 112 334 110" fill="none" stroke="#93c5fd" strokeWidth="4" strokeLinecap="round" />
      </>
    case "aviation":
      return <>
        <path d="M46 56 L26 18 H48 L80 48 Z" fill={tint} /><path d="M40 58 C40 50 60 46 90 46 L236 40 C274 40 306 54 314 66 C306 78 280 82 250 82 H110 C76 82 44 68 40 58 Z" fill="#e2e8f0" />
        <path d="M44 62 H312" stroke={tint} strokeWidth="5" /><path d="M262 44 C280 46 294 52 302 58 H262 Z" fill={INK} opacity="0.75" />
        <path d="M124 54 h10 M146 54 h10 M168 54 h10 M190 54 h10 M212 54 h10 M234 54 h10" stroke={INK} strokeWidth="8" strokeLinecap="round" opacity="0.7" />
        <path d="M138 72 L104 100 H130 L198 74 Z" fill={MID} /><path d="M318 46 V86" stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <path d="M156 82 V96 M272 80 V96" stroke={MID} strokeWidth="5" /><Wheel x={156} y={99} r={9} /><Wheel x={272} y={99} r={9} />
      </>
    case "compressors":
      return <>
        <rect x="52" y="54" width="236" height="44" rx="22" fill={tint} /><path d="M92 55 V97 M248 55 V97" stroke="#fff" strokeWidth="3" opacity="0.35" />
        <rect x="84" y="22" width="66" height="32" rx="5" fill={INK} /><path d="M94 28 V48 M104 28 V48 M114 28 V48 M124 28 V48 M134 28 V48" stroke={MID} strokeWidth="4" />
        <path d="M150 38 H196" stroke={PALE} strokeWidth="6" /><circle cx="214" cy="36" r="19" fill={MID} /><circle cx="214" cy="36" r="11" fill={INK} />
        <path d="M262 54 V40" stroke={MID} strokeWidth="5" /><circle cx="262" cy="28" r="14" fill="#f8fafc" stroke={INK} strokeWidth="3" /><path d="M262 28 L269 21" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" />
        <path d="M76 96 L70 108 M264 96 L270 108" stroke={INK} strokeWidth="7" strokeLinecap="round" />
      </>
    case "mining_construction_ag":
      return <>
        <path d="M176 52 L226 16 L286 40" fill="none" stroke={tint} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" /><path d="M286 40 L292 72" stroke={tint} strokeWidth="9" strokeLinecap="round" />
        <path d="M278 70 H312 L306 92 C298 98 284 96 278 88 Z" fill={MID} /><path d="M196 46 L240 34" stroke={PALE} strokeWidth="5" strokeLinecap="round" />
        <path d="M60 46 H126 V24 H168 C174 24 178 28 180 34 L188 76 H60 C54 76 52 72 52 66 V54 C52 49 55 46 60 46 Z" fill={tint} /><path d="M134 32 H166 L174 56 H134 Z" fill={GLASS} opacity="0.9" />
        <rect x="46" y="80" width="156" height="28" rx="14" fill={INK} /><circle cx="62" cy="94" r="8" fill={PALE} /><circle cx="186" cy="94" r="8" fill={PALE} /><path d="M84 94 H164" stroke={MID} strokeWidth="9" strokeDasharray="2 18" strokeLinecap="round" />
      </>
    case "ev_storage":
      return <>
        <rect x="40" y="16" width="84" height="90" rx="10" fill="#e2e8f0" stroke={MID} strokeWidth="2.5" /><rect x="54" y="30" width="56" height="12" rx="4" fill={tint} /><rect x="54" y="48" width="56" height="12" rx="4" fill={tint} /><rect x="54" y="66" width="56" height="12" rx="4" fill={tint} opacity="0.75" /><rect x="54" y="84" width="56" height="12" rx="4" fill={tint} opacity="0.35" />
        <path d="M124 60 H162" stroke="#b45309" strokeWidth="5" /><rect x="162" y="32" width="62" height="56" rx="8" fill={INK} /><path d="M196 40 L182 62 H194 L188 80 L206 56 H194 Z" fill={LAMP} />
        <path d="M224 60 H248" stroke="#b45309" strokeWidth="5" /><path d="M252 24 H322 L310 78 H240 Z" fill="#1e3a5f" /><path d="M275 24 L263 78 M299 24 L287 78 M248 42 H318 M244 60 H314" stroke={PALE} strokeWidth="2" /><path d="M278 78 V106 M262 106 H294" stroke={MID} strokeWidth="5" strokeLinecap="round" />
      </>
    default:
      return <>
        <rect x="90" y="34" width="160" height="62" rx="9" fill={tint} /><rect x="106" y="46" width="60" height="38" rx="5" fill={INK} /><path d="M114 58 H156 M114 68 H142" stroke={PALE} strokeWidth="4" strokeLinecap="round" />
        <circle cx="206" cy="65" r="19" fill={PALE} /><circle cx="206" cy="65" r="8" fill={INK} /><path d="M206 42 V48 M206 82 V88 M183 65 H189 M223 65 H229" stroke={PALE} strokeWidth="6" strokeLinecap="round" />
        <path d="M112 34 V22 H144 V34" fill="none" stroke={MID} strokeWidth="6" strokeLinejoin="round" /><rect x="102" y="96" width="24" height="10" rx="3" fill={INK} /><rect x="214" y="96" width="24" height="10" rx="3" fill={INK} />
      </>
  }
}

export function UnitArt({ industry, tint = "#475569", large }: { industry: string | null | undefined; tint?: string; large?: boolean }) {
  return (
    <svg viewBox="0 0 340 124" width={large ? 360 : 120} height={large ? 132 : 44} aria-hidden="true" style={{ maxWidth: "100%", height: "auto" }}>
      <ellipse cx="170" cy="110" rx="134" ry="8" fill="currentColor" opacity="0.1" />
      <Drawing industry={industry ?? "cars"} tint={tint} />
    </svg>
  )
}
