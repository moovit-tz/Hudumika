"use client"

import type React from "react"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { CAR_LOGO_MAP, getCarImage } from "@/lib/car-images"
import { ChevronRight, ChevronLeft, Check, Car, User, ClipboardList, ShieldCheck } from "lucide-react"
import "./njw-shell.css"
import { NumberInput } from "@/components/ui/number-input"
import { OTHER_MODELS } from "@/lib/car-data"
import { UnitArt, UnitIcon } from "@/components/industry/unit-art"
import { equipmentType } from "@/lib/equipment-types"
import { checkinItems, complaintExample, formatMeter, hasFuelGauge, isRoadVehicle, unitMeter, unitWords, withArticle, type WorkspaceIndustry } from "@/lib/units"
import { EquipmentPicker, IndustryPicker, type Unit } from "./unit-picker"

// ── Types ──────────────────────────────────────────────────────────────────────
type Customer     = { id: string; name: string; phone: string | null }
type Vehicle      = Unit
type DamagePin    = { id: number; x: number; y: number; type: string; note: string }
type TiramisResult = {
  plate: string; ownerName: string | null; make: string | null; model: string | null
  year: string | null; color: string | null; insurer: string | null; policyNo: string | null
  coverType: string | null; expiryDate: string | null; startDate: string | null; status: string | null
  unavailable?: boolean; error?: string
}

// ── Static data ────────────────────────────────────────────────────────────────
const POPULAR_MAKES = [
  "Toyota","Nissan","Mazda","Mitsubishi","Subaru","Honda","Suzuki","Isuzu",
  "Mercedes-Benz","BMW","Audi","Volkswagen","Ford","Land Rover","Volvo","Jeep","Peugeot","Renault",
  "Hyundai","Kia","Genesis",
  "Lexus","Chevrolet","Opel","Infiniti","Porsche","Tesla",
  "BYD","Geely","Changan","Chery","Haval","Great Wall","Wuling","GAC","Maxus","JAC","Roewe","Exeed",
  "NIO","XPeng","Li Auto","Zeekr","Leapmotor",
  "Hongqi","WEY","Lynk & Co",
  "Foton","Sinotruk","Shacman","Yutong",
]

/** How many makes the picker shows before "More makes" (the list is ordered by how common they are here). */
const TOP_MAKES = 10

/** Make logo that falls back to the initial when the image is missing or fails to load. */
function MakeLogo({ make }: { make: string }) {
  const [failed, setFailed] = useState(false)
  const logo = CAR_LOGO_MAP[make]
  return logo && !failed
    ? <img src={logo} alt="" className="njw-make-logo" onError={() => setFailed(true)} />
    : <span className="njw-make-init" aria-hidden="true">{make[0]}</span>
}

const POPULAR_MODELS: Record<string, string[]> = {
  Toyota:  ["Corolla","Camry","Land Cruiser","Prado","Hilux","RAV4","Vitz","Fielder","Harrier","Avensis","Wish","Rush","Noah","Alphard","Sienta","Fortuner","Hiace","Probox","Mark X","Auris","Yaris"],
  Nissan:  ["X-Trail","Juke","Patrol","Navara","Note","Tiida","Micra","March","Serena","Civilian","Urvan","Bluebird","Primera","Almera","Murano","Pathfinder","Frontier"],
  Mazda:   ["Demio","Axela","Atenza","CX-5","CX-7","CX-9","B-Series","Premacy","Verisa","Tribute","CX-3"],
  Mitsubishi: ["Outlander","Pajero","L200","Eclipse","Lancer","Galant","Colt","RVR","Grandis","Delica","Eclipse Cross"],
  Subaru:  ["Forester","Impreza","Legacy","Outback","Tribeca","XV","BRZ","WRX","Crosstrek"],
  Honda:   ["Civic","Accord","CR-V","HR-V","Fit/Jazz","Pilot","Odyssey","Freed","Vezel","Stream","BR-V"],
  Suzuki:  ["Alto","Swift","Vitara","Ignis","Jimny","Baleno","Grand Vitara","Liana","SX4","Ertiga","Celerio"],
  Isuzu:   ["D-Max","MU-X","Trooper","KB Series","NPR","NQR","FRR","ELF"],
  "Mercedes-Benz": ["C-Class","E-Class","S-Class","GLE","GLC","ML","A-Class","Sprinter","Vito","Viano"],
  BMW:     ["3 Series","5 Series","7 Series","X3","X5","X6","1 Series","2 Series","4 Series","X1","X7"],
  Audi:    ["A3","A4","A5","A6","Q3","Q5","Q7","TT","R8","A1"],
  Volkswagen: ["Golf","Polo","Passat","Tiguan","Touareg","Jetta","Amarok","Transporter","Caddy"],
  Hyundai: ["Tucson","Santa Fe","i10","i20","Elantra","Sonata","Accent","ix35","Grand i10","Creta"],
  Kia:     ["Sportage","Sorento","Picanto","Rio","Cerato","Carnival","Soul","Stonic"],
  Genesis: ["GV70","GV80","G70","G80","GV60"],
  Ford:    ["Ranger","Explorer","Escape","Focus","Fiesta","Everest","Transit","EcoSport","Puma"],
  "Land Rover": ["Discovery","Range Rover","Defender","Freelander","Range Rover Sport","Range Rover Evoque","Velar"],
  Jeep:    ["Wrangler","Grand Cherokee","Cherokee","Compass","Patriot","Renegade","Gladiator"],
  Lexus:   ["LX","GX","RX","NX","IS","ES","LS","UX","LX 570"],
  Volvo:   ["XC60","XC90","S60","S80","V40","V60","XC40"],
  Peugeot: ["208","308","508","2008","3008","5008","Partner","Boxer"],
  Renault: ["Clio","Megane","Duster","Captur","Koleos","Logan","Sandero"],
  Chevrolet: ["Captiva","Traverse","Cruze","Trailblazer","Aveo","Spark","Tahoe"],
  Porsche: ["Cayenne","Macan","Panamera","911","Taycan","Boxster"],
  Tesla:   ["Model 3","Model Y","Model S","Model X","Cybertruck"],
  BYD:     ["Atto 3","Han","Tang","Yuan Plus","Seal","Dolphin","Seagull","e6","Song Plus","Destroyer 05","Shark","Frigate 07"],
  Geely:   ["Coolray","Emgrand","Azkarra","Boyue","Atlas Pro","Okavango","Xingyue L","Galaxy L7"],
  Changan: ["CS35 Plus","CS55 Plus","CS75 Plus","Oshan X7","Uni-K","Uni-T","Deepal S7","Lamore"],
  Chery:   ["Tiggo 4 Pro","Tiggo 7 Pro","Tiggo 8 Pro","Arrizo 5 Pro","Tiggo 5x","QQ Ice Cream"],
  Haval:   ["H6","H9","Jolion","Dargo","Big Dog","H2","H4","H8"],
  "Great Wall": ["Poer","Cannon","Tank 300","Tank 500","Wingle","Steed"],
  Wuling:  ["Air EV","Hongguang Mini EV","Binguo","Almaz","Journey"],
  GAC:     ["GS3","GS5","GS8","GA4","Aion S","Aion Y","Aion V","GS4","GA8"],
  Maxus:   ["T60","T90","D90","G10","V80","Mifa 9","Mifa 6"],
  JAC:     ["Refine A60","S3","T8 Pro","E10X","JS4","S7","T6"],
  Roewe:   ["RX5","RX8","i5","550","950","Marvel R"],
  Exeed:   ["TXL","VX","LX","RX"],
  NIO:     ["ES6","ES8","ET7","EL6","EL7","ES7","ET5","EC6"],
  XPeng:   ["P7","G6","G9","X9","G3","P5"],
  "Li Auto": ["L7","L8","L9","Mega","One","L6"],
  Zeekr:   ["001","009","007","X","Mix"],
  Leapmotor: ["C10","C01","T03","C11"],
  Hongqi:  ["H5","H7","H9","E-HS9","E-HS3","L5","EH7"],
  WEY:     ["VV5","VV6","VV7","Coffee 01","Coffee 02","Mocha"],
  "Lynk & Co": ["01","02","03","05","06","08","09"],
  Foton:   ["Tunland","Tunland E","Aumark","View CS2","Tornado","Sauvana"],
  Sinotruk: ["HOWO T7H","HOWO A7","Sitrak G7H","HOWO 371","King Prince"],
  Shacman: ["X3000","X6000","M3000","F3000","H3000","X5000"],
  Yutong:  ["ZK6129H","ZK6118","E12","ZK6122","ZK6105"],
}

const PIN_TYPES = [
  { id: "scratch", label: "SCRATCH" }, { id: "dent",    label: "DENT"    },
  { id: "crack",   label: "CRACK"   }, { id: "paint",   label: "PAINT"   },
  { id: "missing", label: "MISSING" }, { id: "other",   label: "OTHER"   },
]

const PRIORITY_OPTIONS = [
  { value: "low",    label: "LOW",    color: "var(--st-green)", bg: "var(--st-green-bg)", border: "var(--st-green-line)" },
  { value: "normal", label: "NORMAL", color: "var(--g-brand-text)", bg: "var(--g-blue-light)", border: "rgba(255, 153, 0, 0.45)" },
  { value: "high",   label: "HIGH",   color: "var(--st-amber)", bg: "var(--st-amber-bg)", border: "var(--st-amber-line)" },
  { value: "urgent", label: "URGENT", color: "var(--st-red)", bg: "var(--st-red-bg)", border: "var(--st-red-line)" },
]

const YEARS = Array.from({ length: new Date().getFullYear() - 1984 }, (_, i) =>
  String(new Date().getFullYear() - i)
)

const STEPS = [
  { id: 1, label: "VEHICLE",   Icon: Car          },
  { id: 2, label: "CUSTOMER",  Icon: User         },
  { id: 3, label: "JOB",       Icon: ClipboardList },
  { id: 4, label: "CONDITION", Icon: ShieldCheck  },
]

// ── Car hero image ─────────────────────────────────────────────────────────────
function CarHero({ make, model, year, plate, fuel, onClear }: {
  make: string; model: string; year: number
  plate?: string; fuel?: string; onClear?: () => void
}) {
  const [failed, setFailed] = useState(false)
  const src  = getCarImage(make, model, year)
  const logo = CAR_LOGO_MAP[make]

  return (
    <div className="njw-car-hero">
      {src && !failed
        ? <img src={src} alt={`${make} ${model}`} className="njw-car-hero-img"
            onError={() => setFailed(true)} />
        : <div className="njw-car-hero-fallback">
            {logo
              ? <img src={logo} alt={make} className="njw-car-hero-fallback-logo" />
              : <Car size={64} />}
          </div>
      }
      <div className="njw-car-hero-bar">
        {logo && <img src={logo} alt={make} className="njw-car-hero-brand" />}
        <div className="njw-car-hero-info">
          <div className="njw-car-hero-name">{make} {model}</div>
          <div className="njw-car-hero-meta">
            {[plate, String(year), fuel].filter(Boolean).join(" · ")}
          </div>
        </div>
        {onClear && (
          <button type="button" className="njw-car-hero-change" onClick={onClear}>
            CHANGE
          </button>
        )}
      </div>
    </div>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────────
export default function NewJobCardPage({ industries, startIndustry, unitId, startCustomerId }: {
  industries: WorkspaceIndustry[]; startIndustry: string; unitId?: string; startCustomerId?: string
}) {
  const router = useRouter()
  const [step, setStep]             = useState(1)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError]           = useState("")

  const [customers, setCustomers]     = useState<Customer[]>([])
  const [allVehicles, setAllVehicles] = useState<Vehicle[]>([])
  useEffect(() => {
    Promise.all([
      fetch("/api/customers").then(r => r.json()).catch(() => []),
      fetch("/api/vehicles?equipment=1").then(r => r.json()).catch(() => []),
    ]).then(([cs, vs]: [Customer[], Vehicle[]]) => {
      const people = Array.isArray(cs) ? cs : [], units = Array.isArray(vs) ? vs : []
      setCustomers(people); setAllVehicles(units)
      // Opened from a vehicle, a piece of equipment or a customer: start with it chosen.
      const unit = unitId ? units.find(u => u.id === unitId || u.assetId === unitId) : undefined
      if (unit) applyVehicle(unit)
      const owner = people.find(c => c.id === startCustomerId)
      if (owner) setSelectedCust(owner)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── What the job is for ────────────────────────────────────────────────────
  const [jobIndustry, setJobIndustry] = useState(startIndustry)
  /** Cars, motorcycles and bajaj are found by plate and can be registered here; the rest come from the equipment register. */
  const byPlate = equipmentType(jobIndustry).customerVehicleFlow === true
  const words = unitWords(jobIndustry)
  function changeIndustry(key: string) {
    if (key === jobIndustry) return
    setJobIndustry(key); setError("")
    setPlate(""); setExisting(null); setIsNew(false); setMakeSelect(""); setCustomMake(""); setModelSelect(""); setCustomModel(""); setMakeQuery(""); setMileage(""); setCheckin({})
  }

  // ── Vehicle state ──────────────────────────────────────────────────────────
  const [plate, setPlate]              = useState("")
  const [existingVehicle, setExisting] = useState<Vehicle | null>(null)
  const [isNewVehicle, setIsNew]       = useState(false)
  const [makeSelect, setMakeSelect]    = useState("")
  const [customMake, setCustomMake]    = useState("")
  const [makeQuery, setMakeQuery]      = useState("")
  const [showAllMakes, setShowAllMakes] = useState(false)
  const [modelSelect, setModelSelect]  = useState("")
  const [customModel, setCustomModel]  = useState("")
  const [year, setYear]                = useState(String(new Date().getFullYear()))
  const [fuelType, setFuelType]        = useState("Petrol")
  const [color, setColor]              = useState("")
  const [mileage, setMileage]          = useState("")

  const effectiveMake   = makeSelect === "__other" ? customMake  : makeSelect
  const effectiveModel  = modelSelect === "__other" ? customModel : modelSelect

  const normPlate = (s: string) => s.replace(/\s/g, "").toLowerCase()

  // Plate search as you type: registered vehicles from Hudumika (debounced, latest request wins),
  // merged with the list already loaded so a plate typed without spaces still matches "T 645 EFR".
  const [plateHits, setPlateHits]       = useState<Vehicle[]>([])
  const [plateSearching, setPlateSearching] = useState(false)
  useEffect(() => {
    const q = plate.trim()
    if (normPlate(q).length < 2 || existingVehicle) { setPlateHits([]); setPlateSearching(false); return }
    const ctrl = new AbortController()
    setPlateSearching(true)
    const t = setTimeout(async () => {
      const local = allVehicles.filter(v => normPlate(v.plate).includes(normPlate(q)))
      let remote: Vehicle[] = []
      try {
        const r = await fetch(`/api/vehicles?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        const d = await r.json()
        remote = Array.isArray(d) ? d : []
      } catch (e) {
        if ((e as Error).name === "AbortError") return
      }
      const seen = new Set<string>()
      setPlateHits([...remote, ...local].filter(v => !seen.has(v.id) && seen.add(v.id)).slice(0, 5))
      setPlateSearching(false)
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [plate, allVehicles, existingVehicle])

  function applyVehicle(found: Vehicle) {
    // A plate typed under one kind can belong to another: follow the record.
    setJobIndustry(found.industry)
    if (found.customerId) setSelectedCust(c => c ?? { id: found.customerId!, name: found.customerName ?? "Owner", phone: found.customerPhone })
    setPlate(found.plate.toUpperCase())
    setExisting(found); setMakeSelect(found.make); setModelSelect(found.model)
    setYear(String(found.year ?? new Date().getFullYear()))
    setFuelType(found.fuelType ?? "Petrol"); setIsNew(false); setPlateHits([])
  }

  async function lookupPlate() {
    const q = plate.trim()
    if (!q) return
    const exact = (list: Vehicle[]) => list.find(v => normPlate(v.plate) === normPlate(q))
    let found = exact(plateHits) ?? exact(allVehicles)
    if (!found) {
      try {
        const r = await fetch(`/api/vehicles?q=${encodeURIComponent(q)}`)
        const d = await r.json()
        found = exact(Array.isArray(d) ? d : [])
      } catch { /* offline: fall through to "new vehicle" */ }
    }
    if (found) { applyVehicle(found); return }
    setExisting(null); setIsNew(true); setPlateHits([])
    setMakeSelect(""); setCustomMake(""); setModelSelect(""); setCustomModel(""); setMakeQuery("")
  }

  /** Every make/model the picker knows: the built-in list plus whatever this workspace already has on file. */
  const catalogue = (() => {
    const models: Record<string, Set<string>> = {}
    const add = (make: string, model?: string) => {
      const m = make.trim(); if (!m) return
      models[m] ??= new Set()
      if (model?.trim()) models[m].add(model.trim())
    }
    if (jobIndustry === "cars") POPULAR_MAKES.forEach(m => add(m))
    Object.entries(OTHER_MODELS[jobIndustry] ?? POPULAR_MODELS).forEach(([m, list]) => list.forEach(x => add(m, x)))
    allVehicles.filter(v => v.industry === jobIndustry).forEach(v => add(v.make, v.model))
    return models
  })()

  /** Typed make that matches a known one (any case) counts as that make, so logos and model lists work. */
  function canonicalMake(m: string) {
    const hit = Object.keys(catalogue).find(k => k.toLowerCase() === m.trim().toLowerCase())
    return hit ?? m
  }

  function pickMake(m: string) {
    setMakeSelect(m); setCustomMake(""); setModelSelect(""); setCustomModel(""); setMakeQuery("")
  }

  function pickModel(make: string, model: string) {
    setMakeSelect(make); setCustomMake(""); setModelSelect(model); setCustomModel(""); setMakeQuery("")
  }

  async function lookupTiramis() {
    if (!plate.trim()) return
    setTiramisLoading(true); setTiramisError(""); setTiramisResult(null)
    try {
      const r = await fetch(`/api/tiramis/lookup?plate=${encodeURIComponent(plate.trim())}`)
      const data: TiramisResult = await r.json()
      if (data.unavailable) {
        setTiramisError("TIRAMIS SERVICE UNAVAILABLE — ENTER INSURANCE DETAILS MANUALLY.")
      } else if (data.error) {
        setTiramisError(data.error.toUpperCase())
      } else {
        setTiramisResult(data)
        if (data.insurer)    setInsComp(data.insurer)
        if (data.policyNo)   setInsPolicy(data.policyNo)
        if (data.coverType)  setInsCover(data.coverType)
        if (data.expiryDate) {
          const parsed = new Date(data.expiryDate)
          if (!isNaN(parsed.getTime()))
            setInsExpiry(parsed.toISOString().substring(0, 10))
        }
      }
    } catch {
      setTiramisError("COULD NOT REACH TIRAMIS — CHECK YOUR CONNECTION.")
    } finally {
      setTiramisLoading(false)
    }
  }

  // ── Customer state ─────────────────────────────────────────────────────────
  const [custSearch, setCustSearch]     = useState("")
  const [selectedCust, setSelectedCust] = useState<Customer | null>(null)
  const [newCustMode, setNewCustMode]   = useState(false)
  const [newCustName, setNewCustName]   = useState("")
  const [newCustPhone, setNewCustPhone] = useState("")
  const [showDrop, setShowDrop]         = useState(false)

  const filteredCusts = custSearch.length >= 2
    ? customers.filter(c =>
        c.name.toLowerCase().includes(custSearch.toLowerCase()) ||
        (c.phone ?? "").includes(custSearch)
      ).slice(0, 6)
    : []

  // ── Job details state ──────────────────────────────────────────────────────
  const [priority, setPriority]           = useState("normal")
  const [description, setDescription]     = useState("")
  const [insuranceCompany, setInsComp]    = useState("")
  const [insurancePolicyNo, setInsPolicy] = useState("")
  const [insuranceCover, setInsCover]     = useState("")
  const [insuranceExpiry, setInsExpiry]   = useState("")
  const [tiramisLoading, setTiramisLoading] = useState(false)
  const [tiramisResult, setTiramisResult]   = useState<TiramisResult | null>(null)
  const [tiramisError, setTiramisError]     = useState("")

  // ── Condition state ────────────────────────────────────────────────────────
  const canvasRef      = useRef<HTMLCanvasElement>(null)
  const bgImgRef       = useRef<HTMLImageElement | null>(null)
  const pinCounter     = useRef(0)
  const photoInputRef  = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (cameraInputRef.current) cameraInputRef.current.capture = "environment"
  }, [])

  const [condMode, setCondMode]       = useState<"photo" | "draw">("photo")
  const [photoLoaded, setPhotoLoaded] = useState(false)
  const [pins, setPins]               = useState<DamagePin[]>([])
  const [pinType, setPinType]         = useState("scratch")
  const [fuelLevel, setFuelLevel]     = useState(50)
  const [checkin, setCheckin]         = useState<Record<string, boolean>>({})

  const drawDiagram = useCallback(() => {
    const cv = canvasRef.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    const W = cv.width, H = cv.height
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = "#f9fafb"; ctx.fillRect(0, 0, W, H)
    const cx = W / 2, cy = H / 2
    if (!isRoadVehicle(jobIndustry) || jobIndustry === "motorcycles") {
      // No single outline fits every machine: a plain front panel to mark on.
      ctx.beginPath(); ctx.roundRect(cx - 130, cy - 110, 260, 220, 14)
      ctx.fillStyle = "#e5e7eb"; ctx.fill(); ctx.strokeStyle = "#9ca3af"; ctx.lineWidth = 2; ctx.stroke()
      ctx.fillStyle = "#6b7280"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"
      ctx.fillText("FRONT", cx, cy - 122); ctx.fillText("Tap to mark damage", cx, H - 8)
      return
    }
    ctx.beginPath(); ctx.roundRect(cx - 60, cy - 120, 120, 240, 18)
    ctx.fillStyle = "#e5e7eb"; ctx.fill()
    ctx.strokeStyle = "#9ca3af"; ctx.lineWidth = 2; ctx.stroke()
    ctx.beginPath(); ctx.roundRect(cx - 44, cy - 62, 88, 124, 8)
    ctx.fillStyle = "#d1d5db"; ctx.fill(); ctx.stroke()
    ctx.fillStyle = "#bfdbfe"; ctx.strokeStyle = "#93c5fd"; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.roundRect(cx - 37, cy - 98, 74, 36, 5); ctx.fill(); ctx.stroke()
    ctx.beginPath(); ctx.roundRect(cx - 37, cy + 62, 74, 36, 5); ctx.fill(); ctx.stroke()
    ctx.fillStyle = "#374151"
    ;[[cx - 78, cy - 88],[cx + 62, cy - 88],[cx - 78, cy + 56],[cx + 62, cy + 56]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.roundRect(x, y, 16, 32, 3); ctx.fill()
    })
    ctx.fillStyle = "#9ca3af"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"
    ctx.fillText("FRONT", cx, cy - 132); ctx.fillText("REAR", cx, cy + 152)
    ctx.fillText("Tap to mark damage", cx, H - 8)
  }, [jobIndustry])

  const redrawCanvas = useCallback((pinsToShow: DamagePin[]) => {
    const cv = canvasRef.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    if (bgImgRef.current) {
      ctx.clearRect(0, 0, cv.width, cv.height)
      ctx.drawImage(bgImgRef.current, 0, 0, cv.width, cv.height)
    } else {
      drawDiagram()
    }
    const PIN_COLORS: Record<string, string> = {
      scratch: "#ea580c", dent: "#dc2626", crack: "#ca8a04",
      paint: "#7c3aed", missing: "#6b7280", other: "#0971FE",
    }
    pinsToShow.forEach(p => {
      const col = PIN_COLORS[p.type] ?? "#0971FE"
      ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2)
      ctx.fillStyle = col + "cc"; ctx.fill()
      ctx.strokeStyle = "white"; ctx.lineWidth = 2; ctx.stroke()
      ctx.fillStyle = "white"; ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"
      ctx.fillText(String(p.id), p.x, p.y + 4)
    })
  }, [drawDiagram])

  useEffect(() => {
    bgImgRef.current = null; setPhotoLoaded(false); setPins([]); pinCounter.current = 0
    const cv = canvasRef.current
    if (cv) { cv.width = 360; cv.height = 480; drawDiagram() }
  }, [condMode, drawDiagram])

  useEffect(() => { redrawCanvas(pins) }, [pins, redrawCanvas])

  function loadPhoto(file: File) {
    const img = new window.Image()
    img.onload = () => {
      bgImgRef.current = img
      const cv = canvasRef.current!
      cv.width = 360; cv.height = Math.min(480, Math.round(360 / (img.width / img.height)))
      setPhotoLoaded(true); redrawCanvas(pins)
    }
    img.src = URL.createObjectURL(file)
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current!
    const rect = cv.getBoundingClientRect()
    const x = (e.clientX - rect.left) * (cv.width / rect.width)
    const y = (e.clientY - rect.top)  * (cv.height / rect.height)
    pinCounter.current++
    setPins(prev => [...prev, { id: pinCounter.current, x, y, type: pinType, note: "" }])
  }

  // ── Wizard navigation ──────────────────────────────────────────────────────
  function goNext() {
    if (step === 1) {
      if (!byPlate && !existingVehicle)      { setError(`CHOOSE THE ${words.one.toUpperCase()} FIRST`); return }
      if (byPlate && !plate.trim())          { setError("PLATE NUMBER IS REQUIRED");        return }
      if (!existingVehicle && !isNewVehicle) { setError("LOOK UP THE PLATE NUMBER FIRST"); return }
      if (isNewVehicle && !effectiveMake.trim()){ setError("SELECT A VEHICLE MAKE");           return }
      if (isNewVehicle && !effectiveModel.trim()){ setError("SELECT A VEHICLE MODEL");          return }
    }
    if (step === 2 && !selectedCust && !(newCustMode && newCustName.trim())) { setError("CHOOSE THE CUSTOMER, ADD ONE, OR USE WALK-IN"); return }
    setError("")
    setStep(s => Math.min(s + 1, 4))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function goPrev() {
    setError("")
    setStep(s => Math.max(s - 1, 1))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  // ── Submit ──────────────────────────────────────────────────────────────────
  async function handleSubmit() {
    if (!plate.trim())                   { setError("PLATE NUMBER IS REQUIRED");  return }
    if (isNewVehicle && !effectiveMake)  { setError("VEHICLE MAKE IS REQUIRED");  return }
    if (isNewVehicle && !effectiveModel) { setError("VEHICLE MODEL IS REQUIRED"); return }
    setSubmitting(true); setError("")

    try {
      // Every job is billed to someone, so walk-ins share one "Walk-in customer" record.
      const walkIn = selectedCust?.id === "walkin"
      let customerId: string | null = walkIn ? customers.find(c => c.name.trim().toLowerCase() === "walk-in customer")?.id ?? null : (selectedCust?.id ?? null)
      if ((walkIn && !customerId) || (!selectedCust && newCustMode && newCustName.trim())) {
        const cr = await fetch("/api/customers", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(walkIn ? { name: "Walk-in customer" } : { name: newCustName.trim(), phone: newCustPhone.trim() || null }),
        })
        if (cr.ok) {
          const cj = await cr.json()
          customerId = cj.id ?? cj.data?.id ?? null
        } else {
          const err = await cr.json().catch(() => ({}))
          setError((err.error ?? err.message ?? "Could not create customer").toUpperCase())
          setSubmitting(false)
          return
        }
      }

      const normPlate = plate.trim().toUpperCase()
      let vehicleId: string | null = existingVehicle?.recordId ?? null
      // Registered equipment with no job yet: the server starts its workshop record.
      const assetId = existingVehicle && !existingVehicle.recordId ? existingVehicle.id : null

      if (!vehicleId && !assetId) {
        const vr = await fetch("/api/vehicles", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            plate: normPlate, industry: jobIndustry,
            make: canonicalMake(effectiveMake).trim() || undefined,
            model: effectiveModel.trim() || undefined,
            year: year ? Math.round(Number(year)) : null,
            fuelType: fuelType || "Petrol",
            color: color.trim() || null,
            customerId: (walkIn ? null : customerId) || undefined,
            mileage: mileage ? Math.max(0, Math.round(Number(mileage))) : null,
          }),
        })
        if (vr.ok) {
          const vj = await vr.json()
          vehicleId = vj.id ?? vj.vehicle?.id ?? null
        } else if (vr.status === 409) {
          // Vehicle already exists on file — resolve its ID cleanly by registration
          const lr = await fetch(`/api/vehicles?q=${encodeURIComponent(normPlate)}`)
          if (lr.ok) {
            const list = await lr.json()
            const arr = Array.isArray(list) ? list : (list.vehicles ?? [])
            const match = arr.find((v: { plate?: string; registration?: string }) =>
              (v.plate ?? v.registration ?? "").trim().toUpperCase() === normPlate,
            )
            if (match?.id) vehicleId = match.id
          }
        } else {
          const err = await vr.json().catch(() => ({}))
          setError((err.error ?? err.message ?? "Could not save vehicle").toUpperCase())
          setSubmitting(false)
          return
        }
      }

      if (!vehicleId && !assetId) {
        setError("COULD NOT RESOLVE VEHICLE — CHECK PLATE NUMBER AND TRY AGAIN.")
        setSubmitting(false)
        return
      }

      const scratchMap = pins.length > 0 || photoLoaded ? canvasRef.current?.toDataURL("image/png") ?? null : null
      const r = await fetch("/api/jobcards", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId: vehicleId ?? undefined, assetId: assetId ?? undefined, customerId, priority, description,
          mileageIn:        mileage ? Math.round(Number(mileage)) : null,
          insuranceCompany:  insuranceCompany || null,
          insurancePolicyNo: insurancePolicyNo || null,
          insuranceCover:    insuranceCover || null,
          insuranceExpiry:   insuranceExpiry ? Math.floor(new Date(insuranceExpiry).getTime() / 1000) : null,
          fuelLevel: hasFuelGauge(jobIndustry) ? fuelLevel : null, checkinItems: JSON.stringify(checkin), scratchMap,
        }),
      })
      if (r.ok) {
        const j = await r.json()
        router.push(`/dashboard/jobcards/${j.id}`)
        router.refresh()
      } else {
        const err = await r.json()
        setError(err.error?.toUpperCase() ?? "FAILED TO CREATE JOB CARD")
        setSubmitting(false)
      }
      // On success the button stays locked while the job card opens, so a second tap can't create it twice.
    } catch {
      setError("AN ERROR OCCURRED — PLEASE TRY AGAIN.")
      setSubmitting(false)
    }
  }

  const fuelSegs = Array.from({ length: 10 }, (_, i) => {
    const on  = fuelLevel > i * 10
    const cls = on ? (fuelLevel <= 20 ? " low" : fuelLevel <= 50 ? " mid" : " high") : ""
    return { on, cls }
  })

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <>
      <Header title="New Job Card" />
      <main className="g-main">
        {/* One card: steps strip on top, the active step, then the actions footer. */}
        <section className="g-card njw-wrap njw-shell" aria-label="New job card">

          {/* ── Step indicator ─────────────────────────────────────── */}
          <div className="njw-stepper">
            {STEPS.map((s, i) => {
              const done   = step > s.id
              const active = step === s.id
              return (
                <div key={s.id} className={`njw-step${active ? " active" : done ? " done" : ""}`}>
                  {i > 0 && <div className={`njw-connector${done || active ? " filled" : ""}`} />}
                  <div className="njw-step-dot">
                    {done ? <Check size={16} /> : s.id === 1 ? <UnitIcon industry={jobIndustry} size={16} /> : <s.Icon size={16} />}
                  </div>
                  <span className="njw-step-lbl">{s.id === 1 ? words.one.toUpperCase() : s.label}</span>
                </div>
              )
            })}
          </div>

          {/* ══════════════════════════════════════════════════════════
              STEP 1 — VEHICLE
          ══════════════════════════════════════════════════════════ */}
          {step === 1 && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">01</span>
                <div>
                  <div className="njw-step-title">{words.one.toUpperCase()}</div>
                  <div className="njw-step-sub">{byPlate ? `Type the plate: registered ${words.many} appear as you type, new ones are registered here` : "Find it by serial, site, name or owner"}</div>
                </div>
              </div>

              <IndustryPicker industries={industries} value={jobIndustry} onChange={changeIndustry} />

              {!byPlate && (
                <>
                  <EquipmentPicker key={jobIndustry} industry={jobIndustry} selected={existingVehicle} onSelect={u => { if (u) applyVehicle(u); else { setExisting(null); setPlate(""); setMileage("") } }} />
                  {existingVehicle && (
                    <div className="njw-field njw-unit-meter">
                      <label className="njw-label" htmlFor="njw-meter">{unitMeter(jobIndustry, existingVehicle.meterType).label.toUpperCase()} NOW</label>
                      <NumberInput id="njw-meter" className="njw-input" inputMode="numeric" value={mileage} onChange={e => setMileage(e.target.value)}
                        placeholder={existingVehicle.meter != null ? `Last: ${formatMeter(existingVehicle.meter, jobIndustry, existingVehicle.meterType)}` : "Reading on the unit"} />
                    </div>
                  )}
                </>
              )}

              {byPlate && <div className="njw-step1-split">
                {/* ── Left: plate (searches as you type) + the vehicle's own fields ── */}
                <div className="njw-step1-left">
                  <div className="njw-field" style={{ marginBottom: 0 }}>
                    <label className="njw-label" htmlFor="njw-plate">PLATE NUMBER</label>
                    <div className="njw-plate-wrap">
                      <div className="njw-plate-row">
                        <input id="njw-plate" className="njw-plate-input" value={plate} autoFocus autoComplete="off"
                          role="combobox" aria-expanded={plateHits.length > 0} aria-controls="njw-plate-hits"
                          onChange={e => { setPlate(e.target.value.toUpperCase()); setExisting(null); setIsNew(false) }}
                          onKeyDown={e => e.key === "Enter" && (e.preventDefault(), lookupPlate())}
                          placeholder="T 482 DQR" />
                        <button type="button" className="njw-lookup-btn" onClick={lookupPlate}
                          disabled={!plate.trim()}>
                          LOOKUP
                        </button>
                      </div>
                      {!existingVehicle && !isNewVehicle && (plateHits.length > 0 || plateSearching) && (
                        <ul id="njw-plate-hits" className="njw-plate-hits" role="listbox" aria-label={`Registered ${words.many}`}>
                          {plateHits.map(v => (
                            <li key={v.id} role="option" aria-selected={false}>
                              <button type="button" className="njw-plate-hit" onClick={() => applyVehicle(v)}>
                                <span className="njw-plate-hit-plate">{v.plate}</span>
                                <span className="njw-plate-hit-car">{v.make} {v.model}{v.year ? ` · ${v.year}` : ""}</span>
                              </button>
                            </li>
                          ))}
                          {plateSearching && plateHits.length === 0 && <li className="njw-plate-hit-note">Searching registered {words.many}…</li>}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Only useful before the first lookup; afterwards the vehicle's fields take its place. */}
                  {!existingVehicle && !isNewVehicle && (
                  <div className="njw-lookup-guide">
                    <div className="njw-lookup-guide-title">What Lookup checks</div>
                    <ul>
                      <li><strong>Garage Vehicle Registry</strong> — matches registered plates as you type, then loads make, model &amp; fuel type.</li>
                      <li><strong>Service &amp; Mileage History</strong> — shows the last recorded odometer reading.</li>
                      <li><strong>TIRAMIS Cover Check</strong> — detects active motor policy details if available.</li>
                    </ul>
                  </div>
                  )}

                  {existingVehicle && (
                    <div className="njw-field">
                      <label className="njw-label" htmlFor="njw-mileage-ex">MILEAGE IN (KM)</label>
                      <NumberInput id="njw-mileage-ex" className="njw-input" inputMode="numeric" value={mileage}
                        onChange={e => setMileage(e.target.value)} placeholder={existingVehicle.meter != null ? `Last: ${existingVehicle.meter.toLocaleString("en-GB")}` : "85000"} />
                    </div>
                  )}

                  {isNewVehicle && !existingVehicle && (
                    <div className="njw-left-details">
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-make">MAKE *</label>
                        <div className="njw-input-logo">
                          {effectiveMake && CAR_LOGO_MAP[canonicalMake(effectiveMake)] && <MakeLogo make={canonicalMake(effectiveMake)} />}
                          <input id="njw-make" className="njw-input" value={effectiveMake} autoComplete="off"
                            onChange={e => {
                              const v = e.target.value
                              const known = Object.keys(catalogue).find(k => k.toLowerCase() === v.trim().toLowerCase())
                              if (known) { setMakeSelect(known); setCustomMake("") } else { setMakeSelect("__other"); setCustomMake(v) }
                              setModelSelect(""); setCustomModel("")
                            }}
                            placeholder="Pick on the right or type" />
                        </div>
                      </div>
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-model">MODEL *</label>
                        <input id="njw-model" className="njw-input" value={effectiveModel} autoComplete="off"
                          onChange={e => { setModelSelect(e.target.value); setCustomModel("") }}
                          placeholder={effectiveMake ? "Pick on the right or type" : "Choose a make first"} />
                      </div>
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-year">YEAR</label>
                        <select id="njw-year" className="njw-select" value={year}
                          onChange={e => setYear(e.target.value)}>
                          {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                      </div>
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-fuel">FUEL TYPE</label>
                        <select id="njw-fuel" className="njw-select" value={fuelType}
                          onChange={e => setFuelType(e.target.value)}>
                          {["Petrol","Diesel","Hybrid","Electric","LPG","CNG"].map(f => (
                            <option key={f} value={f}>{f.toUpperCase()}</option>
                          ))}
                        </select>
                      </div>
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-color">COLOUR</label>
                        <input id="njw-color" className="njw-input" value={color}
                          onChange={e => setColor(e.target.value)} placeholder="SILVER" />
                      </div>
                      <div className="njw-field">
                        <label className="njw-label" htmlFor="njw-mileage">MILEAGE IN (KM)</label>
                        <NumberInput id="njw-mileage" className="njw-input" inputMode="numeric" value={mileage}
                          onChange={e => setMileage(e.target.value)} placeholder="85000" />
                      </div>
                    </div>
                  )}
                </div>

                {/* ── Right: lookup result, or the make & model finder for a new vehicle ── */}
                <div className="njw-step1-right">
                  <div className="njw-lookup-head">
                    <span className="njw-label" style={{ margin: 0 }}>{isNewVehicle && !existingVehicle ? "FIND MAKE & MODEL" : "LOOKUP RESULTS"}</span>
                    <span className={`g-badge ${existingVehicle ? "g-badge-blue" : isNewVehicle ? "g-badge-yellow" : "g-badge-gray"}`}>
                      {existingVehicle ? "Found" : isNewVehicle ? `New · ${plate}` : "Waiting for Plate"}
                    </span>
                  </div>

                  {!existingVehicle && !isNewVehicle && (
                    <div className="njw-lookup-empty">
                      <div className="njw-lookup-empty-ic" aria-hidden="true">
                        <UnitIcon industry={jobIndustry} size={28} />
                      </div>
                      <strong>Ready to look up {withArticle(words.one)}</strong>
                      <p>Start typing a plate on the left (e.g. <span className="g-mono">T 482 DQR</span>): registered vehicles appear as you type. Press <strong>LOOKUP</strong> to register a new one.</p>
                    </div>
                  )}

                  {existingVehicle && jobIndustry !== "cars" && (
                    <div className="njw-unit">
                      <div className="njw-unit-art"><UnitArt industry={jobIndustry} large /></div>
                      <div className="njw-unit-head">
                        <div><strong>{[existingVehicle.make, existingVehicle.model].filter(Boolean).join(" ") || plate}</strong><span>{[plate, existingVehicle.year, existingVehicle.customerName].filter(Boolean).join(" · ")}</span></div>
                        <button type="button" className="njw-make-change" onClick={() => { setExisting(null); setPlate("") }}>Change</button>
                      </div>
                    </div>
                  )}
                  {existingVehicle && jobIndustry === "cars" && (
                    <CarHero
                      make={existingVehicle.make}
                      model={existingVehicle.model}
                      year={existingVehicle.year ?? new Date().getFullYear()}
                      plate={plate}
                      fuel={existingVehicle.fuelType ?? undefined}
                      onClear={() => { setExisting(null); setIsNew(true); setMakeSelect(""); setModelSelect("") }}
                    />
                  )}

                  {isNewVehicle && !existingVehicle && (() => {
                    const make = canonicalMake(effectiveMake)
                    const q = makeQuery.trim().toLowerCase()
                    const tokens = q.split(/\s+/).filter(Boolean)
                    const common = jobIndustry === "cars" ? POPULAR_MAKES : []
                    const allMakes = [...common, ...Object.keys(catalogue).filter(m => !common.includes(m)).sort()]
                    const pairs = Object.entries(catalogue).flatMap(([mk, set]) => [...set].map(md => ({ make: mk, model: md })))
                    const makeHits = q ? allMakes.filter(m => m.toLowerCase().includes(q)) : []
                    const pairHits = q ? pairs.filter(p => tokens.every(t => `${p.make} ${p.model}`.toLowerCase().includes(t))).slice(0, 12) : []
                    const makeModels = make && catalogue[make] ? [...catalogue[make]] : []
                    const shownMakes = showAllMakes ? allMakes : allMakes.slice(0, TOP_MAKES)
                    return (
                      <>
                        {make && effectiveModel && jobIndustry === "cars" && (
                          <div className="njw-finder-hero">
                            <CarHero make={make} model={effectiveModel} year={Number(year)} fuel={fuelType} />
                          </div>
                        )}

                        <input id="njw-make-search" className="njw-input njw-make-search" type="search" aria-label="Find make or model"
                          value={makeQuery} onChange={e => setMakeQuery(e.target.value)} autoComplete="off"
                          placeholder={`Search make or model, e.g. ${jobIndustry === "cars" ? "Corolla, BYD Atto 3" : jobIndustry === "bajaj" ? "RE, King" : "Boxer, HLX"}…`} />

                        {q ? (
                          makeHits.length + pairHits.length === 0 ? (
                            <p className="njw-finder-note">No match for “{makeQuery.trim()}”. Type the make and model in the fields on the left.</p>
                          ) : (
                            <div className="njw-make-chips" role="group" aria-label="Matching makes and models">
                              {makeHits.slice(0, 6).map(m => (
                                <button key={m} type="button" className="njw-make-chip" onClick={() => pickMake(m)}>
                                  <MakeLogo make={m} /><span className="njw-make-name">{m}</span>
                                </button>
                              ))}
                              {pairHits.map(p => (
                                <button key={`${p.make}|${p.model}`} type="button" className="njw-make-chip is-pair" onClick={() => pickModel(p.make, p.model)}>
                                  <MakeLogo make={p.make} />
                                  <span className="njw-make-name"><span className="njw-chip-sub">{p.make}</span><span>{p.model}</span></span>
                                </button>
                              ))}
                            </div>
                          )
                        ) : make && makeModels.length > 0 ? (
                          <>
                            <div className="njw-finder-head">
                              <span>{make} models</span>
                              <button type="button" className="njw-make-change" onClick={() => pickMake("")}>All makes</button>
                            </div>
                            <div className="njw-make-chips" role="group" aria-label={`${make} models`}>
                              {makeModels.map(md => (
                                <button key={md} type="button" className={`njw-make-chip is-model${effectiveModel === md ? " selected" : ""}`}
                                  onClick={() => pickModel(make, md)}>
                                  <span className="njw-make-name">{md}</span>
                                </button>
                              ))}
                            </div>
                          </>
                        ) : make ? (
                          <div className="njw-finder-head">
                            <span>No models on file for {make}: type the model on the left.</span>
                            <button type="button" className="njw-make-change" onClick={() => pickMake("")}>All makes</button>
                          </div>
                        ) : (
                          <div className="njw-make-chips" role="group" aria-label="Make">
                            {shownMakes.map(m => (
                              <button key={m} type="button" className="njw-make-chip" onClick={() => pickMake(m)}>
                                <MakeLogo make={m} /><span className="njw-make-name">{m}</span>
                              </button>
                            ))}
                            {!showAllMakes && allMakes.length > TOP_MAKES && (
                              <button type="button" className="njw-make-chip is-more" onClick={() => setShowAllMakes(true)}>
                                <span className="njw-make-name">More makes ({allMakes.length - TOP_MAKES})</span>
                              </button>
                            )}
                            <button type="button" className="njw-make-chip is-other"
                              onClick={() => document.getElementById("njw-make")?.focus()}>
                              <span className="njw-make-init" aria-hidden="true">?</span>
                              <span className="njw-make-name">Other: type it</span>
                            </button>
                          </div>
                        )}
                      </>
                    )
                  })()}
                </div>{/* /njw-step1-right */}
              </div>}{/* /njw-step1-split */}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              STEP 2 — CUSTOMER
          ══════════════════════════════════════════════════════════ */}
          {step === 2 && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">02</span>
                <div>
                  <div className="njw-step-title">CUSTOMER</div>
                  <div className="njw-step-sub">Search existing or register a new customer</div>
                </div>
              </div>

              {selectedCust ? (
                <div className="njw-cust-selected">
                  <div className="njw-cust-avatar">{selectedCust.name[0]}</div>
                  <div className="njw-cust-info">
                    <div className="njw-cust-name">{selectedCust.name}</div>
                    <div className="njw-cust-phone">{selectedCust.phone ?? "NO PHONE"}</div>
                  </div>
                  <button type="button" className="njw-cust-change-btn"
                    onClick={() => { setSelectedCust(null); setCustSearch("") }}>
                    CHANGE
                  </button>
                </div>
              ) : newCustMode ? (
                <div>
                  <div className="njw-detail-grid">
                    <div className="njw-field njw-col-span-2">
                      <label className="njw-label" htmlFor="njw-cname">FULL NAME *</label>
                      <input id="njw-cname" className="njw-input" value={newCustName}
                        onChange={e => setNewCustName(e.target.value)} placeholder="JOHN DOE" />
                    </div>
                    <div className="njw-field njw-col-span-2">
                      <label className="njw-label" htmlFor="njw-cphone">PHONE NUMBER</label>
                      <input id="njw-cphone" className="njw-input" value={newCustPhone}
                        onChange={e => setNewCustPhone(e.target.value)} placeholder="+255 712 000000" />
                    </div>
                  </div>
                  <button type="button" className="njw-back-link" onClick={() => setNewCustMode(false)}>
                    ← SEARCH EXISTING CUSTOMER
                  </button>
                </div>
              ) : (
                <div>
                  <div className="njw-field njw-rel">
                    <label className="njw-label" htmlFor="njw-csearch">SEARCH BY NAME OR PHONE</label>
                    <input id="njw-csearch" className="njw-input" value={custSearch}
                      onChange={e => { setCustSearch(e.target.value); setShowDrop(true) }}
                      onFocus={() => setShowDrop(true)}
                      onBlur={() => setTimeout(() => setShowDrop(false), 150)}
                      placeholder="START TYPING…" />
                    {showDrop && filteredCusts.length > 0 && (
                      <div className="njw-dropdown">
                        {filteredCusts.map(c => (
                          <button key={c.id} type="button" className="njw-dd-item"
                            onMouseDown={() => { setSelectedCust(c); setCustSearch(""); setShowDrop(false) }}>
                            <div className="njw-dd-av">{c.name[0]}</div>
                            <div>
                              <div className="njw-dd-name">{c.name}</div>
                              <div className="njw-dd-sub">{c.phone ?? ""}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="njw-cust-actions">
                    <button type="button" className="njw-cust-action-btn"
                      onClick={() => setNewCustMode(true)}>
                      + NEW CUSTOMER
                    </button>
                    <button type="button" className="njw-cust-action-btn walkin"
                      onClick={() => setSelectedCust({ id: "walkin", name: "Walk-in", phone: null })}>
                      WALK-IN CUSTOMER
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              STEP 3 — JOB DETAILS
          ══════════════════════════════════════════════════════════ */}
          {step === 3 && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">03</span>
                <div>
                  <div className="njw-step-title">JOB DETAILS</div>
                  <div className="njw-step-sub">Set priority and describe the customer complaint</div>
                </div>
              </div>

              <div className="njw-field">
                <label className="njw-label">PRIORITY</label>
                <div className="njw-priority-grid">
                  {PRIORITY_OPTIONS.map(p => (
                    <button key={p.value} type="button"
                      className={`njw-priority-tile${priority === p.value ? " selected" : ""}`}
                      data-value={p.value}
                      onClick={() => setPriority(p.value)}>
                      <span className="njw-priority-dot" />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="njw-field">
                <label className="njw-label" htmlFor="njw-desc">CUSTOMER COMPLAINT</label>
                <textarea id="njw-desc" className="njw-textarea" rows={4} value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder={complaintExample(jobIndustry)} />
              </div>

              {isRoadVehicle(jobIndustry) && <>
              <div className="njw-tiramis-bar">
                <div className="njw-tiramis-info">
                  <ShieldCheck size={17} />
                  <span>AUTO-FILL INSURANCE FROM TIRAMIS</span>
                </div>
                <button type="button" className="njw-tiramis-btn"
                  onClick={lookupTiramis} disabled={!plate.trim() || tiramisLoading}>
                  {tiramisLoading ? "CHECKING…" : "VERIFY INSURANCE"}
                </button>
              </div>

              {tiramisResult && !tiramisResult.error && (
                <div className="njw-tiramis-result">
                  <div className="njw-tiramis-ok">
                    <Check size={13} /> VERIFIED — {tiramisResult.plate}
                  </div>
                  <div className="njw-tiramis-grid">
                    {tiramisResult.ownerName && <div><span>OWNER</span><span>{tiramisResult.ownerName}</span></div>}
                    {tiramisResult.insurer    && <div><span>INSURER</span><span>{tiramisResult.insurer}</span></div>}
                    {tiramisResult.policyNo   && <div><span>POLICY</span><span>{tiramisResult.policyNo}</span></div>}
                    {tiramisResult.coverType  && <div><span>COVER</span><span>{tiramisResult.coverType}</span></div>}
                    {tiramisResult.expiryDate && (
                      <div><span>EXPIRY</span>
                        <span className={new Date(tiramisResult.expiryDate) < new Date() ? "njw-expired" : "njw-valid"}>
                          {tiramisResult.expiryDate}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {tiramisError && <div className="njw-tiramis-error">{tiramisError}</div>}

              <div className="njw-detail-grid">
                <div className="njw-field">
                  <label className="njw-label" htmlFor="njw-ins-co">INSURANCE COMPANY</label>
                  <input id="njw-ins-co" className="njw-input" value={insuranceCompany} list="njw-ins-list"
                    onChange={e => setInsComp(e.target.value)} placeholder="JUBILEE, APA, AAR…" />
                  <datalist id="njw-ins-list">
                    {["AAR Insurance Tanzania","APA Insurance Tanzania","Jubilee Insurance Tanzania",
                      "STRATEGIS Insurance","GA Insurance Tanzania","Britam Insurance Tanzania",
                      "UAP Insurance Tanzania","Heritage Insurance Tanzania","Mayfair Insurance Tanzania",
                      "Phoenix of Tanzania Assurance","NIC Insurance Tanzania","CIC Africa General Insurance",
                      "Amana Takaful Insurance","Resolution Insurance Tanzania","Excel Insurance",
                      "Pioneer Insurance","Bumaco Insurance","Corporate Insurance Tanzania",
                      "Concord Insurance Tanzania","Innovations Insurance","MHL Insurance",
                      "Millennium Insurance","MGen Insurance","Mwananga Insurance",
                    ].map(n => <option key={n} value={n} />)}
                  </datalist>
                </div>
                <div className="njw-field">
                  <label className="njw-label" htmlFor="njw-ins-policy">POLICY NUMBER</label>
                  <input id="njw-ins-policy" className="njw-input" value={insurancePolicyNo}
                    onChange={e => setInsPolicy(e.target.value)} placeholder="TZ/MOT/2024/001234" />
                </div>
                <div className="njw-field">
                  <label className="njw-label" htmlFor="njw-ins-cover">COVER TYPE</label>
                  <select id="njw-ins-cover" className="njw-select" value={insuranceCover}
                    onChange={e => setInsCover(e.target.value)}>
                    <option value="">SELECT COVER…</option>
                    <option value="Comprehensive">COMPREHENSIVE</option>
                    <option value="Third Party">THIRD PARTY</option>
                    <option value="Third Party Fire & Theft">THIRD PARTY FIRE &amp; THEFT</option>
                    <option value="Act Only">ACT ONLY</option>
                  </select>
                </div>
                <div className="njw-field">
                  <label className="njw-label" htmlFor="njw-ins-exp">INSURANCE EXPIRY</label>
                  <input id="njw-ins-exp" className="njw-input" type="date" value={insuranceExpiry}
                    onChange={e => setInsExpiry(e.target.value)} />
                </div>
              </div>
              </>}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              STEP 4 — CONDITION
          ══════════════════════════════════════════════════════════ */}
          {step === 4 && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">04</span>
                <div>
                  <div className="njw-step-title">CONDITION</div>
                  <div className="njw-step-sub">{hasFuelGauge(jobIndustry) ? "Record its condition, fuel level and checklist" : "Record its condition and checklist"}</div>
                </div>
              </div>

              <div className="njw-mode-tabs">
                {[
                  { id: "photo" as const, label: "PHOTO / CAMERA" },
                  { id: "draw"  as const, label: "DRAW DIAGRAM"   },
                ].map(m => (
                  <button key={m.id} type="button"
                    className={`njw-mode-tab${condMode === m.id ? " active" : ""}`}
                    onClick={() => setCondMode(m.id)}>
                    {m.label}
                  </button>
                ))}
              </div>

              {condMode === "photo" && !photoLoaded && (
                <div className="njw-photo-drop">
                  <span className="njw-photo-icon"><UnitIcon industry={jobIndustry} size={52} /></span>
                  <div className="njw-photo-title">PHOTOGRAPH THE {words.one.toUpperCase()}</div>
                  <p className="njw-photo-sub">Take or upload a photo, then tap to mark damage points.</p>
                  <div className="njw-photo-btns">
                    <button type="button" className="njw-photo-btn primary"
                      onClick={() => cameraInputRef.current?.click()}>
                      TAKE PHOTO
                    </button>
                    <button type="button" className="njw-photo-btn"
                      onClick={() => photoInputRef.current?.click()}>
                      UPLOAD
                    </button>
                  </div>
                  <input ref={cameraInputRef} type="file" accept="image/*"
                    aria-label="Take a photo with camera" title="Take a photo with camera"
                    className="njw-hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) loadPhoto(f) }} />
                  <input ref={photoInputRef} type="file" accept="image/*"
                    aria-label="Upload photo from device" title="Upload photo from device"
                    className="njw-hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) loadPhoto(f) }} />
                </div>
              )}

              <div className={condMode === "photo" && !photoLoaded ? "njw-hidden" : undefined}>
                <div className="njw-pin-row">
                  {PIN_TYPES.map(p => (
                    <button key={p.id} type="button" className="njw-pin-btn"
                      data-type={p.id} data-active={String(pinType === p.id)}
                      onClick={() => setPinType(p.id)}>
                      {p.label}
                    </button>
                  ))}
                  {pins.length > 0 && (
                    <button type="button" className="njw-pin-clear" onClick={() => setPins([])}>
                      CLEAR ALL
                    </button>
                  )}
                </div>

                <div className="njw-canvas-wrap">
                  <canvas ref={canvasRef} onClick={handleCanvasClick} className="njw-canvas" />
                  {condMode === "photo" && photoLoaded && (
                    <button type="button" className="njw-photo-change"
                      onClick={() => { bgImgRef.current = null; setPhotoLoaded(false); setPins([]) }}>
                      CHANGE PHOTO
                    </button>
                  )}
                </div>

                {pins.length > 0 && (
                  <div className="njw-pin-list">
                    {pins.map((pin, i) => {
                      const label = PIN_TYPES.find(t => t.id === pin.type)?.label ?? pin.type
                      return (
                        <div key={pin.id} className="njw-pin-item">
                          <span className="njw-pin-dot" data-type={pin.type}>{pin.id}</span>
                          <span className="njw-pin-type">{label}</span>
                          <input className="njw-input njw-pin-note"
                            aria-label={`Note for damage ${pin.id}`}
                            placeholder="NOTE (OPTIONAL)" value={pin.note}
                            onChange={e => setPins(prev => prev.map((p, j) => j === i ? { ...p, note: e.target.value } : p))} />
                          <button type="button" className="njw-pin-del" aria-label="Remove pin"
                            onClick={() => setPins(prev => prev.filter((_, j) => j !== i))}>
                            ✕
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Fuel level */}
              {hasFuelGauge(jobIndustry) && <div className="njw-field">
                <div className="njw-fuel-hdr">
                  <label className="njw-label njw-label-inline">FUEL LEVEL</label>
                  <span className="njw-fuel-val">{fuelLevel}%</span>
                </div>
                <div className="njw-fuel-segs">
                  {fuelSegs.map((s, i) => (
                    <div key={i} className={`njw-fuel-seg${s.on ? ` on${s.cls}` : ""}`} />
                  ))}
                </div>
                <input type="range" min={0} max={100} step={5} value={fuelLevel}
                  aria-label="Fuel level" title="Fuel level"
                  onChange={e => setFuelLevel(Number(e.target.value))}
                  className="njw-fuel-slider" style={{ "--fill": `${fuelLevel}%` } as React.CSSProperties} />
                <div className="njw-fuel-markers">
                  <span>E</span><span>¼</span><span>½</span><span>¾</span><span>F</span>
                </div>
              </div>}

              {/* Check-in */}
              <div className="njw-field">
                <div className="njw-checkin-hdr">
                  <label className="njw-label njw-label-inline">{words.one.toUpperCase()} CHECK-IN</label>
                  <span className="njw-checkin-count">
                    {Object.values(checkin).filter(Boolean).length} / {checkinItems(jobIndustry).length}
                  </span>
                </div>
                <div className="njw-checkin-grid">
                  {checkinItems(jobIndustry).map(item => {
                    const on = checkin[item] ?? false
                    return (
                      <label key={item} className={`njw-check-item${on ? " on" : ""}`}>
                        <input type="checkbox" checked={on} className="njw-hidden"
                          aria-label={item}
                          onChange={e => setCheckin(p => ({ ...p, [item]: e.target.checked }))} />
                        <span className="njw-check-box">
                          {on && <Check size={14} />}
                        </span>
                        <span className="njw-check-text">{item}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Error */}
          {error && <div className="njw-error">{error}</div>}

          {/* Navigation */}
          <div className="njw-nav">
            {step === 1
              ? <Link href="/dashboard/jobcards" className="njw-btn-cancel">CANCEL</Link>
              : <button type="button" className="njw-btn-back" onClick={goPrev}>
                  <ChevronLeft size={18} /> BACK
                </button>
            }
            {step < 4
              ? <button type="button" className="njw-btn-next" onClick={goNext}>
                  CONTINUE <ChevronRight size={18} />
                </button>
              : <button type="button" className="njw-btn-submit" onClick={handleSubmit}
                  disabled={submitting}>
                  {submitting ? "CREATING…" : "OPEN JOB CARD"}
                </button>
            }
          </div>

        </section>
      </main>
    </>
  )
}
