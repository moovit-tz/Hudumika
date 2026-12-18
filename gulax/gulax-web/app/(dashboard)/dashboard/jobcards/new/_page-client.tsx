"use client"

import type React from "react"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { getCarLogo, getCarImage } from "@/lib/car-images"
import { ChevronRight, ChevronLeft, Car, Check, Layers, Plus, Search, User, ClipboardList, ShieldCheck, X } from "lucide-react"
import "./njw-shell.css"
import { NumberInput } from "@/components/ui/number-input"
import {
  BODY_TYPES,
  FUEL_TYPES,
  MAKE_CATALOG,
  MAKE_REGION_TABS,
  OTHER_MODELS,
  POPULAR_MAKES,
  POPULAR_MODELS,
  type MakeRegion,
} from "@/lib/car-data"
import { UnitArt, UnitIcon } from "@/components/industry/unit-art"
import { equipmentType } from "@/lib/equipment-types"
import { checkinItems, complaintExample, formatMeter, hasFuelGauge, isRoadVehicle, unitMeter, unitWords, withArticle, type WorkspaceIndustry } from "@/lib/units"
import { EquipmentPicker, IndustryStep, type Unit } from "./unit-picker"
import { ServicesPopup, type Service } from "./job-services"
import { drawUnitOutline } from "@/lib/damage-diagram"
import { workKind, workPlace, type WorkPlace } from "@/lib/industry-work"
import { WorkKindPicker } from "@/components/jobs/work-kind"
import { TiramisVerifyModal, type TiramisVerificationData } from "@/components/tiramis/tiramis-verify-modal"

// ── Types ──────────────────────────────────────────────────────────────────────
type Customer     = { id: string; name: string; phone: string | null }
type Vehicle      = Unit
type DamagePin    = { id: number; x: number; y: number; type: string; note: string }
type TiramisResult = TiramisVerificationData

/** How many makes the picker shows before "More makes" (the list is ordered by how common they are here). */
const TOP_MAKES = 12

/** Make logo that falls back to the initial when the image is missing or fails to load. */
function MakeLogo({ make }: { make: string }) {
  const [failed, setFailed] = useState(false)
  const logo = getCarLogo(make)
  return logo && !failed
    ? <img src={logo} alt="" className="njw-make-logo" onError={() => setFailed(true)} />
    : <span className="njw-make-init" aria-hidden="true">{make[0]}</span>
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

type StepId = "industry" | "unit" | "customer" | "job" | "condition"
const STEP_INFO: Record<StepId, { label: string; Icon: typeof User }> = {
  industry:  { label: "INDUSTRY",  Icon: Layers        },
  unit:      { label: "VEHICLE",   Icon: ClipboardList }, // named and drawn after the unit
  customer:  { label: "CUSTOMER",  Icon: User          },
  job:       { label: "JOB",       Icon: ClipboardList },
  condition: { label: "CONDITION", Icon: ShieldCheck   },
}

// ── Car hero image ─────────────────────────────────────────────────────────────
function CarHero({ make, model, year, plate, fuel, onClear }: {
  make: string; model: string; year: number
  plate?: string; fuel?: string; onClear?: () => void
}) {
  const [failed, setFailed] = useState(false)
  const src  = getCarImage(make, model, year)
  const logo = getCarLogo(make)
  useEffect(() => { setFailed(false) }, [src])

  return (
    <div className="njw-car-hero">
      {src && !failed
        ? <img src={src} alt={`${make} ${model}`} className="njw-car-hero-img"
            onError={() => setFailed(true)} />
        : <div className="njw-car-hero-fallback">
            {logo
              ? <span className="njw-car-hero-brand-wrap" style={{ width: 76, height: 60, borderRadius: 14, padding: 8 }}>
                  <img src={logo} alt={make} className="njw-car-hero-fallback-logo" />
                </span>
              : <Car size={64} />}
          </div>
      }
      <div className="njw-car-hero-bar">
        {logo && (
          <span className="njw-car-hero-brand-wrap">
            <img src={logo} alt={make} className="njw-car-hero-brand" />
          </span>
        )}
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
  // With one industry, or opened from a known unit, there is nothing to ask: start at the unit.
  const steps: StepId[] = industries.length > 1 && !unitId ? ["industry", "unit", "customer", "job", "condition"] : ["unit", "customer", "job", "condition"]
  const [at, setAt]                 = useState(0)
  const step = steps[at]
  const stepNo = String(at + 1).padStart(2, "0")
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
    setJobIndustry(key); setError(""); resetWork(key)
    setPlate(""); setExisting(null); setIsNew(false); setMakeSelect(""); setCustomMake(""); setModelSelect(""); setCustomModel(""); setMakeQuery(""); setMileage(""); setCheckin({})
  }

  // ── Type of work: decides every check on the job card ──────────────────────
  const [kind, setKind]         = useState(workKind(startIndustry, null).key)
  const [place, setPlace]       = useState<WorkPlace | null>(null)
  const [services, setServices] = useState<Service[]>([])
  const [popup, setPopup]       = useState<"services" | "insurance" | "kind" | null>(null)
  function resetWork(industry: string) { setKind(workKind(industry, null).key); setPlace(null); setServices([]) }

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
  const [bodyType, setBodyType]        = useState("SUV")
  const [color, setColor]              = useState("")
  const [mileage, setMileage]          = useState("")
  const [regPage, setRegPage]          = useState(1)
  const [brandRegion, setBrandRegion]  = useState<"featured" | "all" | MakeRegion>("featured")
  const [brandPage, setBrandPage]      = useState(1)
  const [modelPage, setModelPage]      = useState(1)
  const [tiramisOpen, setTiramisOpen]  = useState(false)
  const [modelThumbFailed, setModelThumbFailed] = useState(false)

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
    if (found.industry !== jobIndustry) { setJobIndustry(found.industry); resetWork(found.industry) }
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
    if (m) {
      setExisting(null)
      setIsNew(true)
    }
    setMakeSelect(m); setCustomMake(""); setModelSelect(""); setCustomModel(""); setMakeQuery("")
    setModelPage(1)
  }

  function pickModel(make: string, model: string) {
    setExisting(null)
    setIsNew(true)
    setModelThumbFailed(false)
    setMakeSelect(make); setCustomMake(""); setModelSelect(model); setCustomModel(""); setMakeQuery("")
  }

  function applyTiramisData(data: TiramisVerificationData) {
    setTiramisResult(data)
    setTiramisError("")
    if (data.plate && !plate.trim()) setPlate(data.plate.toUpperCase())
    if (data.make && !effectiveMake) setMakeSelect(canonicalMake(data.make))
    if (data.model && !effectiveModel) setModelSelect(data.model)
    if (data.year) setYear(String(data.year))
    if (data.color && !color) setColor(data.color)
    if (data.insurer) setInsComp(data.insurer)
    if (data.coverNoteReference || data.policyNo) setInsPolicy(data.coverNoteReference ?? data.policyNo ?? "")
    if (data.coverType) {
      const low = data.coverType.toLowerCase()
      setInsCover(
        low.includes("comprehensive")
          ? "Comprehensive"
          : low.includes("fire")
            ? "Third Party Fire & Theft"
            : low.includes("tpo") || low.includes("third party")
              ? "Third Party"
              : data.coverType,
      )
    }
    if (data.expiryDate) {
      const parsed = new Date(data.expiryDate)
      if (!isNaN(parsed.getTime())) setInsExpiry(parsed.toISOString().substring(0, 10))
    }
  }

  function openTiramisVerifier() {
    setTiramisOpen(true)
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
        if (data.make && !effectiveMake) setMakeSelect(canonicalMake(data.make))
        if (data.model && !effectiveModel) setModelSelect(data.model)
        if (data.year)       setYear(String(data.year))
        if (data.color && !color) setColor(data.color)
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
  const [condPane, setCondPane]       = useState<"photo" | "check">("photo")

  const drawDiagram = useCallback(() => {
    const cv = canvasRef.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    drawUnitOutline(ctx, cv.width, cv.height, jobIndustry)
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
    if (step === "unit") {
      if (!byPlate && !existingVehicle)      { setError(`CHOOSE THE ${words.one.toUpperCase()} FIRST`); return }
      if (byPlate && !plate.trim())          { setError("PLATE NUMBER IS REQUIRED");        return }
      if (!existingVehicle && !isNewVehicle) { setError("LOOK UP THE PLATE NUMBER FIRST"); return }
      if (isNewVehicle && !effectiveMake.trim()){ setError("SELECT A VEHICLE MAKE");           return }
      if (isNewVehicle && !effectiveModel.trim()){ setError("SELECT A VEHICLE MODEL");          return }
    }
    if (step === "customer" && !selectedCust && !(newCustMode && newCustName.trim())) { setError("CHOOSE THE CUSTOMER, ADD ONE, OR USE WALK-IN"); return }
    setError("")
    setAt(i => Math.min(i + 1, steps.length - 1))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function pickIndustry(key: string) {
    changeIndustry(key); setError("")
    setAt(i => i + 1)
  }

  function goPrev() {
    setError("")
    setAt(i => Math.max(i - 1, 0))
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
            bodyType: jobIndustry === "cars" ? (bodyType || undefined) : undefined,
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
          inspection: JSON.stringify({ workflow: { kind, place: workPlace(jobIndustry, kind, place) } }),
        }),
      })
      if (r.ok) {
        const j = await r.json()
        // One at a time, so the lines keep the order they were picked in.
        let missed = 0
        for (const svc of services) {
          const ok = await fetch(`/api/jobcards/${j.id}/items`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: svc.line_type, description: svc.name, quantity: 1, unitPrice: Number(svc.default_price) }),
          }).then(x => x.ok).catch(() => false)
          if (!ok) missed++
        }
        // The card exists either way; it says which work still has to be added.
        router.push(`/dashboard/jobcards/${j.id}${missed ? `?missed=${missed}` : ""}`)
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
          <div className="njw-stepper" style={{ "--njw-steps": steps.length } as React.CSSProperties}>
            {steps.map((id, i) => {
              const done = at > i, active = at === i, { label, Icon } = STEP_INFO[id]
              return (
                <div key={id} className={`njw-step${active ? " active" : done ? " done" : ""}`} aria-current={active ? "step" : undefined}>
                  {i > 0 && <div className={`njw-connector${done || active ? " filled" : ""}`} />}
                  <div className="njw-step-dot">
                    {done ? <Check size={16} /> : id === "unit" ? <UnitIcon industry={jobIndustry} size={16} /> : <Icon size={16} />}
                  </div>
                  <span className="njw-step-lbl">{id === "unit" ? words.one.toUpperCase() : label}</span>
                </div>
              )
            })}
          </div>

          {/* ══════════════════════════════════════════════════════════
              INDUSTRY — only when the workspace works in several
          ══════════════════════════════════════════════════════════ */}
          {step === "industry" && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">{stepNo}</span>
                <div>
                  <div className="njw-step-title">INDUSTRY</div>
                  <div className="njw-step-sub">What is this job for? The next steps and checks follow it.</div>
                </div>
              </div>
              <IndustryStep industries={industries} value={jobIndustry} onPick={pickIndustry} />
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              UNIT
          ══════════════════════════════════════════════════════════ */}
          {step === "unit" && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">{stepNo}</span>
                <div>
                  <div className="njw-step-title">{words.one.toUpperCase()}</div>
                  <div className="njw-step-sub">{byPlate ? `Type the plate: registered ${words.many} appear as you type, new ones are registered here` : "Find it by serial, site, name or owner"}</div>
                </div>
              </div>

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

              {byPlate && (() => {
                const trimmedPlate = plate.trim()
                const hasQuery = normPlate(trimmedPlate).length >= 2
                const industryUnits = allVehicles.filter(v => v.industry === jobIndustry)
                const localMatches = hasQuery
                  ? industryUnits.filter(v => normPlate(v.plate).includes(normPlate(trimmedPlate)))
                  : industryUnits
                const mergedRegistry = (() => {
                  if (!hasQuery) return industryUnits
                  const seen = new Set<string>()
                  return [...plateHits, ...localMatches].filter(v => !seen.has(v.id) && seen.add(v.id))
                })()
                const REG_PER_PAGE = 4
                const regPages = Math.max(1, Math.ceil(mergedRegistry.length / REG_PER_PAGE))
                const safeRegPage = Math.min(regPage, regPages)
                const regSlice = mergedRegistry.slice((safeRegPage - 1) * REG_PER_PAGE, safeRegPage * REG_PER_PAGE)
                const isUnregisteredPlate = hasQuery && mergedRegistry.length === 0 && !plateSearching

                const selectedBodyIcon = BODY_TYPES.find(b => b.id === bodyType)?.icon ?? BODY_TYPES[0].icon

                return (
                <div className="njw-step1-split">
                {/* ── Left: plate input + live workshop registry / check-in specs ── */}
                <div className="njw-step1-left">
                  <div className="njw-field" style={{ marginBottom: 0 }}>
                    <label className="njw-label" htmlFor="njw-plate">PLATE NUMBER</label>
                    <div className="njw-plate-wrap">
                      <div className="njw-plate-row">
                        <input id="njw-plate" className="njw-plate-input" value={plate} autoFocus autoComplete="off"
                          onChange={e => { setPlate(e.target.value.toUpperCase()); setExisting(null); setIsNew(false); setRegPage(1) }}
                          onKeyDown={e => e.key === "Enter" && (e.preventDefault(), lookupPlate())}
                          placeholder="T 482 DQR" />
                        <button type="button" className="njw-lookup-btn" onClick={lookupPlate}
                          disabled={!trimmedPlate}>
                          LOOKUP
                        </button>
                      </div>
                    </div>
                  </div>

                  {!existingVehicle && !isNewVehicle && (
                    <div className="njw-reg-panel">
                      <div className="njw-reg-head">
                        <span className="njw-reg-title">
                          {plateSearching
                            ? `Searching ${words.many}…`
                            : hasQuery
                              ? (mergedRegistry.length > 0 ? `Matching ${words.many} (${mergedRegistry.length})` : `Plate Check · ${trimmedPlate}`)
                              : `Registered ${words.many} (${mergedRegistry.length})`}
                        </span>
                        {regPages > 1 && (
                          <span className="njw-mini-pager">
                            <button type="button" className="njw-pager-btn" disabled={safeRegPage <= 1} onClick={() => setRegPage(p => Math.max(1, p - 1))} aria-label="Previous registered vehicles">
                              <ChevronLeft size={13} />
                            </button>
                            <span>{safeRegPage}/{regPages}</span>
                            <button type="button" className="njw-pager-btn" disabled={safeRegPage >= regPages} onClick={() => setRegPage(p => Math.min(regPages, p + 1))} aria-label="Next registered vehicles">
                              <ChevronRight size={13} />
                            </button>
                          </span>
                        )}
                      </div>

                      {regSlice.length > 0 ? (
                        <ul className="njw-reg-list" role="listbox" aria-label={`Registered ${words.many}`}>
                          {regSlice.map(v => {
                            const vLogo = getCarLogo(v.make)
                            return (
                              <li key={v.id}>
                                <button type="button" className="njw-reg-row" onClick={() => applyVehicle(v)}>
                                  <span className="njw-logo-plate">
                                    {vLogo
                                      ? <img src={vLogo} alt="" />
                                      : <span className="njw-logo-plate-init">{(v.make || v.plate || "?")[0]}</span>}
                                  </span>
                                  <span className="njw-reg-main">
                                    <span className="njw-reg-top">
                                      <span className="njw-reg-plate">{v.plate}</span>
                                      <span className="njw-reg-car">{[v.make, v.model].filter(Boolean).join(" ") || words.One}{v.year ? ` · ${v.year}` : ""}</span>
                                    </span>
                                    <span className="njw-reg-sub">
                                      {[
                                        v.customerName ? `Owner: ${v.customerName}` : "Unlinked owner",
                                        v.meter != null ? formatMeter(v.meter, jobIndustry, v.meterType) : null,
                                        v.fuelType,
                                      ].filter(Boolean).join(" · ")}
                                    </span>
                                  </span>
                                  <span className="njw-reg-pick">Select →</span>
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      ) : isUnregisteredPlate ? (
                        <div className="njw-newplate-card">
                          <div>
                            <div className="njw-newplate-top">
                              <span className="njw-reg-plate" style={{ fontSize: 13, padding: "3px 9px" }}>{trimmedPlate}</span>
                              <span className="g-badge g-badge-yellow">New to Workshop</span>
                            </div>
                            <p className="njw-newplate-desc">
                              <strong>{trimmedPlate}</strong>{" "}is not in your vehicle registry yet. Pick its brand &amp; model on the right, or open its spec form now to register and check it in together.
                            </p>
                          </div>

                          {tiramisResult && (
                            <div className="njw-selected-strip" style={{ padding: "6px 10px" }}>
                              <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                                TIRAMIS: {[tiramisResult.insurer, tiramisResult.coverType, tiramisResult.policyNo].filter(Boolean).join(" · ") || "Verified"}
                              </span>
                            </div>
                          )}
                          {tiramisError && (
                            <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>{tiramisError}</div>
                          )}

                          <div className="njw-newplate-actions">
                            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={lookupPlate}>
                              <Plus size={14} /> Register {trimmedPlate}
                            </button>
                            {jobIndustry === "cars" && (
                              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={openTiramisVerifier}>
                                <ShieldCheck size={14} /> Check TIRAMIS Cover
                              </button>
                            )}
                          </div>

                          <div className="njw-cap-strip">
                            <div className="njw-cap-pill"><strong>1-Step Check-In</strong><span>Saves vehicle + opens job</span></div>
                            <div className="njw-cap-pill"><strong>127+ Brands</strong><span>Japanese, Chinese &amp; EV</span></div>
                            <div className="njw-cap-pill"><strong>TIRAMIS Ready</strong><span>Prefills active motor policy</span></div>
                          </div>
                        </div>
                      ) : (
                        <div className="njw-newplate-card">
                          <div>
                            <strong style={{ fontSize: 13 }}>No {words.many} registered yet</strong>
                            <p className="njw-newplate-desc">
                              Enter the plate number above and pick a manufacturer on the right to register the first {words.one} while opening this job card.
                            </p>
                          </div>
                          <div className="njw-cap-strip">
                            <div className="njw-cap-pill"><strong>Live Registry</strong><span>Matches plates as you type</span></div>
                            <div className="njw-cap-pill"><strong>Meter History</strong><span>Carries last odometer</span></div>
                            <div className="njw-cap-pill"><strong>TIRAMIS Sync</strong><span>Detects motor insurance</span></div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {existingVehicle && (
                    <div className="njw-reg-panel">
                      <div className="njw-reg-head">
                        <span className="njw-reg-title">Check-In Odometer &amp; Summary</span>
                        <button type="button" className="njw-make-change" style={{ minHeight: 28, padding: "0 10px", fontSize: 11.5 }} onClick={() => { setExisting(null); setPlate("") }}>
                          Switch {words.one}
                        </button>
                      </div>
                      <div className="njw-field" style={{ marginBottom: 4 }}>
                        <label className="njw-label" htmlFor="njw-mileage-ex">MILEAGE IN (KM)</label>
                        <NumberInput id="njw-mileage-ex" className="njw-input" inputMode="numeric" value={mileage}
                          onChange={e => setMileage(e.target.value)} placeholder={existingVehicle.meter != null ? `Last: ${existingVehicle.meter.toLocaleString("en-GB")}` : "85000"} />
                      </div>
                      <dl className="njw-ex-facts" style={{ margin: 0 }}>
                        <div className="njw-ex-fact"><dt>Owner</dt><dd>{existingVehicle.customerName ?? "Unlinked / Walk-in"}</dd></div>
                        <div className="njw-ex-fact"><dt>Last Reading</dt><dd>{existingVehicle.meter != null ? formatMeter(existingVehicle.meter, jobIndustry, existingVehicle.meterType) : "First visit"}</dd></div>
                        <div className="njw-ex-fact"><dt>Fuel / Year</dt><dd>{[existingVehicle.fuelType, existingVehicle.year].filter(Boolean).join(" · ") || "—"}</dd></div>
                        <div className="njw-ex-fact"><dt>Colour</dt><dd>{existingVehicle.color || "—"}</dd></div>
                      </dl>
                      {jobIndustry === "cars" && (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: "auto" }}>
                          <span style={{ fontSize: 11.5, color: "var(--g-text-muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {tiramisResult?.found
                              ? `${tiramisResult.status ?? "VERIFIED"} · ${[tiramisResult.insurer, tiramisResult.coverNoteReference ?? tiramisResult.policyNo].filter(Boolean).join(" · ")}`
                              : (tiramisError || "Verify live TIRA cover note (plate, ref, sticker or chassis)")}
                          </span>
                          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={openTiramisVerifier}>
                            <ShieldCheck size={13} /> {tiramisResult?.found ? "View TIRA" : "TIRAMIS"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {isNewVehicle && !existingVehicle && (
                    <div className="njw-reg-panel">
                      <div className="njw-reg-head">
                        <span className="njw-reg-title">New {words.One} Specifications</span>
                        {mergedRegistry.length > 0 && (
                          <button type="button" className="njw-make-change" style={{ minHeight: 26, padding: "0 9px", fontSize: 11 }} onClick={() => setIsNew(false)}>
                            Back to registry
                          </button>
                        )}
                      </div>
                      <div className="njw-left-details">
                        <div className="njw-field">
                          <label className="njw-label" htmlFor="njw-make">MAKE *</label>
                          <div className="njw-input-logo">
                            {effectiveMake && getCarLogo(canonicalMake(effectiveMake)) && <MakeLogo make={canonicalMake(effectiveMake)} />}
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
                        {jobIndustry === "cars" && (
                          <div className="njw-field">
                            <label className="njw-label" htmlFor="njw-body">BODY TYPE</label>
                            <select id="njw-body" className="njw-select" value={bodyType} onChange={e => setBodyType(e.target.value)}>
                              {BODY_TYPES.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                            </select>
                          </div>
                        )}
                        <div className="njw-field">
                          <label className="njw-label" htmlFor="njw-fuel">FUEL / ENERGY</label>
                          <select id="njw-fuel" className="njw-select" value={fuelType}
                            onChange={e => setFuelType(e.target.value)}>
                            {FUEL_TYPES.map(f => (
                              <option key={f} value={f}>{f}</option>
                            ))}
                          </select>
                        </div>
                        <div className="njw-field">
                          <label className="njw-label" htmlFor="njw-year">YEAR</label>
                          <select id="njw-year" className="njw-select" value={year}
                            onChange={e => setYear(e.target.value)}>
                            {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                          </select>
                        </div>
                        <div className="njw-field">
                          <label className="njw-label" htmlFor="njw-color">COLOUR</label>
                          <input id="njw-color" className="njw-input" value={color}
                            onChange={e => setColor(e.target.value)} placeholder="Pearl White / Silver" />
                        </div>
                        <div className="njw-field" style={jobIndustry === "cars" ? { gridColumn: "1 / -1" } : undefined}>
                          <label className="njw-label" htmlFor="njw-mileage">MILEAGE IN (KM)</label>
                          <NumberInput id="njw-mileage" className="njw-input" inputMode="numeric" value={mileage}
                            onChange={e => setMileage(e.target.value)} placeholder="85,000" />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* ── Right: selected vehicle card OR always-active visual brand & model studio ── */}
                <div className="njw-step1-right">
                  <div className="njw-lookup-head">
                    <span className="njw-label" style={{ margin: 0 }}>
                      {existingVehicle
                        ? "SELECTED VEHICLE"
                        : effectiveMake
                          ? `${canonicalMake(effectiveMake).toUpperCase()} MODELS`
                          : "VISUAL BRAND & MODEL CATALOG"}
                    </span>
                    <span className={`g-badge ${existingVehicle ? "g-badge-blue" : (isNewVehicle || isUnregisteredPlate) ? "g-badge-yellow" : "g-badge-gray"}`}>
                      {existingVehicle
                        ? `On File · ${existingVehicle.plate}`
                        : (isNewVehicle || isUnregisteredPlate)
                          ? `New · ${trimmedPlate || "Walk-in"}`
                          : `${Object.keys(catalogue).length} Makes`}
                    </span>
                  </div>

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

                  {!existingVehicle && (() => {
                    const make = canonicalMake(effectiveMake)
                    const q = makeQuery.trim().toLowerCase()
                    const tokens = q.split(/\s+/).filter(Boolean)
                    const common = jobIndustry === "cars" ? POPULAR_MAKES : []
                    const allMakes = [...common, ...Object.keys(catalogue).filter(m => !common.includes(m)).sort()]

                    // Filter brands by region tab when in cars mode & not searching
                    const regionFilteredMakes = jobIndustry === "cars" && !q
                      ? MAKE_CATALOG.filter(entry => {
                          if (brandRegion === "featured") return Boolean(entry.featured)
                          if (brandRegion === "all") return true
                          return entry.region === brandRegion
                        }).map(e => e.name)
                      : allMakes

                    const pairs = Object.entries(catalogue).flatMap(([mk, set]) => [...set].map(md => ({ make: mk, model: md })))
                    const makeHits = q ? allMakes.filter(m => m.toLowerCase().includes(q)) : []
                    const pairHits = q ? pairs.filter(p => tokens.every(t => `${p.make} ${p.model}`.toLowerCase().includes(t))).slice(0, 12) : []
                    const makeModels = make && catalogue[make] ? [...catalogue[make]] : []

                    const TILES_PER_PAGE = 12
                    const brandPages = Math.max(1, Math.ceil(regionFilteredMakes.length / TILES_PER_PAGE))
                    const safeBrandPage = Math.min(brandPage, brandPages)
                    const pagedBrands = regionFilteredMakes.slice((safeBrandPage - 1) * TILES_PER_PAGE, safeBrandPage * TILES_PER_PAGE)

                    const modelPages = Math.max(1, Math.ceil(makeModels.length / TILES_PER_PAGE))
                    const safeModelPage = Math.min(modelPage, modelPages)
                    const pagedModels = makeModels.slice((safeModelPage - 1) * TILES_PER_PAGE, safeModelPage * TILES_PER_PAGE)

                    const activeLogo = make ? getCarLogo(make) : null

                    return (
                      <>
                        {make ? (
                          <div className="njw-selected-strip">
                            <div className="njw-selected-strip-left">
                              <span className="njw-logo-plate">
                                {activeLogo ? <img src={activeLogo} alt="" /> : <span className="njw-logo-plate-init">{make[0]}</span>}
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                  {[make, effectiveModel || "Pick model below"].join(" · ")}
                                </div>
                                <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>
                                  {[trimmedPlate || "Enter plate on left", bodyType, year, fuelType].filter(Boolean).join(" · ")}
                                </div>
                              </div>
                            </div>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                              {jobIndustry === "cars" && (
                                effectiveModel && !modelThumbFailed && getCarImage(make, effectiveModel) ? (
                                  <img
                                    src={getCarImage(make, effectiveModel)!}
                                    alt={`${make} ${effectiveModel}`}
                                    className="njw-selected-model-thumb"
                                    onError={() => setModelThumbFailed(true)}
                                  />
                                ) : (
                                  <img src={selectedBodyIcon} alt="" className="njw-selected-body-svg" />
                                )
                              )}
                              <button type="button" className="njw-make-change" style={{ minHeight: 30, padding: "0 10px", fontSize: 11.5 }} onClick={() => pickMake("")}>
                                All makes
                              </button>
                            </div>
                          </div>
                        ) : jobIndustry === "cars" && !q ? (
                          <div className="njw-brand-toolbar">
                            <div className="njw-region-pills" role="tablist" aria-label="Manufacturer region">
                              {MAKE_REGION_TABS.map(tab => (
                                <button
                                  key={tab.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={brandRegion === tab.id}
                                  className={`njw-region-pill${brandRegion === tab.id ? " is-on" : ""}`}
                                  onClick={() => { setBrandRegion(tab.id); setBrandPage(1) }}
                                >
                                  {tab.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        <div className="njw-brand-search-row">
                          <div className="njw-brand-search-wrap">
                            <Search size={13} className="njw-brand-search-ic" />
                            <input
                              id="njw-make-search"
                              className="njw-input njw-brand-search-input"
                              type="search"
                              aria-label="Find make or model"
                              value={makeQuery}
                              onChange={e => { setMakeQuery(e.target.value); setBrandPage(1) }}
                              autoComplete="off"
                              placeholder={`Search ${jobIndustry === "cars" ? "127+ makes or models (Hilux, BYD Atto 3)" : "make or model"}…`}
                            />
                          </div>

                          {!q && !make && brandPages > 1 && (
                            <span className="njw-mini-pager">
                              <button type="button" className="njw-pager-btn" disabled={safeBrandPage <= 1} onClick={() => setBrandPage(p => Math.max(1, p - 1))} aria-label="Previous brands">
                                <ChevronLeft size={13} />
                              </button>
                              <span>{safeBrandPage}/{brandPages}</span>
                              <button type="button" className="njw-pager-btn" disabled={safeBrandPage >= brandPages} onClick={() => setBrandPage(p => Math.min(brandPages, p + 1))} aria-label="Next brands">
                                <ChevronRight size={13} />
                              </button>
                            </span>
                          )}

                          {!q && make && modelPages > 1 && (
                            <span className="njw-mini-pager">
                              <button type="button" className="njw-pager-btn" disabled={safeModelPage <= 1} onClick={() => setModelPage(p => Math.max(1, p - 1))} aria-label="Previous models">
                                <ChevronLeft size={13} />
                              </button>
                              <span>{safeModelPage}/{modelPages}</span>
                              <button type="button" className="njw-pager-btn" disabled={safeModelPage >= modelPages} onClick={() => setModelPage(p => Math.min(modelPages, p + 1))} aria-label="Next models">
                                <ChevronRight size={13} />
                              </button>
                            </span>
                          )}
                        </div>

                        {q ? (
                          makeHits.length + pairHits.length === 0 ? (
                            <p className="njw-finder-note">
                              No catalog match for “{makeQuery.trim()}”.{" "}
                              <button type="button" className="g-link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", fontWeight: 700 }} onClick={() => { setIsNew(true); setMakeSelect("__other"); setCustomMake(makeQuery.trim()); setMakeQuery("") }}>
                                Use “{makeQuery.trim()}” as custom make →
                              </button>
                            </p>
                          ) : (
                            <div className="njw-brand-grid" role="group" aria-label="Matching makes and models">
                              {makeHits.slice(0, 6).map(m => {
                                const mLogo = getCarLogo(m)
                                return (
                                  <button key={m} type="button" className="njw-brand-tile" onClick={() => pickMake(m)}>
                                    <span className="njw-logo-plate">
                                      {mLogo ? <img src={mLogo} alt="" /> : <span className="njw-logo-plate-init">{m[0]}</span>}
                                    </span>
                                    <span className="njw-brand-meta">
                                      <span className="njw-brand-name">{m}</span>
                                      <span className="njw-brand-cnt">{catalogue[m]?.size ?? 0} models</span>
                                    </span>
                                  </button>
                                )
                              })}
                              {pairHits.slice(0, 12 - Math.min(6, makeHits.length)).map(p => {
                                const pLogo = getCarLogo(p.make)
                                return (
                                  <button key={`${p.make}|${p.model}`} type="button" className="njw-brand-tile" onClick={() => pickModel(p.make, p.model)}>
                                    <span className="njw-logo-plate">
                                      {pLogo ? <img src={pLogo} alt="" /> : <span className="njw-logo-plate-init">{p.make[0]}</span>}
                                    </span>
                                    <span className="njw-brand-meta">
                                      <span className="njw-brand-name">{p.model}</span>
                                      <span className="njw-brand-cnt">{p.make}</span>
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          )
                        ) : make && makeModels.length > 0 ? (
                          <div className="njw-model-grid" role="group" aria-label={`${make} models`}>
                            {pagedModels.map(md => (
                              <button
                                key={md}
                                type="button"
                                className={`njw-brand-tile${effectiveModel === md ? " is-on" : ""}`}
                                style={{ justifyContent: "center" }}
                                onClick={() => pickModel(make, md)}
                              >
                                <span className="njw-brand-name">{md}</span>
                              </button>
                            ))}
                          </div>
                        ) : make ? (
                          <p className="njw-finder-note">Type the model name in the Model field on the left.</p>
                        ) : (
                          <div className="njw-brand-grid" role="group" aria-label="Manufacturers">
                            {pagedBrands.map(m => {
                              const bLogo = getCarLogo(m)
                              const cnt = catalogue[m]?.size ?? POPULAR_MODELS[m]?.length ?? 0
                              return (
                                <button key={m} type="button" className="njw-brand-tile" onClick={() => pickMake(m)}>
                                  <span className="njw-logo-plate">
                                    {bLogo ? <img src={bLogo} alt="" /> : <span className="njw-logo-plate-init">{m.slice(0, 2).toUpperCase()}</span>}
                                  </span>
                                  <span className="njw-brand-meta">
                                    <span className="njw-brand-name">{m}</span>
                                    <span className="njw-brand-cnt">{cnt} {cnt === 1 ? "model" : "models"}</span>
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </>
                    )
                  })()}
                </div>{/* /njw-step1-right */}
              </div>
              )})()}{/* /njw-step1-split */}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              CUSTOMER
          ══════════════════════════════════════════════════════════ */}
          {step === "customer" && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">{stepNo}</span>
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
              JOB DETAILS
          ══════════════════════════════════════════════════════════ */}
          {step === "job" && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">{stepNo}</span>
                <div>
                  <div className="njw-step-title">JOB DETAILS</div>
                  <div className="njw-step-sub">What has to be done, where, and how urgent it is</div>
                </div>
              </div>

              <div className="njw-job">
                <div className="njw-job-kinds">
                  <div className="njw-field">
                    <span className="njw-label">TYPE OF WORK</span>
                    <WorkKindPicker industry={jobIndustry} kind={kind} place={place} onChange={(k, pl) => { setKind(k); setPlace(pl) }} />
                  </div>
                </div>

                <div>
                  <div className="njw-field">
                    <label className="njw-label" htmlFor="njw-desc">{workKind(jobIndustry, kind).flow === "repair" ? "CUSTOMER COMPLAINT" : "WHAT THE CUSTOMER WANTS"}</label>
                    <textarea id="njw-desc" className="njw-textarea njw-desc" rows={3} value={description}
                      onChange={e => setDescription(e.target.value)}
                      placeholder={workKind(jobIndustry, kind).example ?? complaintExample(jobIndustry)} />
                  </div>

                  <div className="njw-field">
                    <span className="njw-label">PRIORITY</span>
                    <div className="njw-priority-grid" role="radiogroup" aria-label="Priority">
                      {PRIORITY_OPTIONS.map(p => (
                        <button key={p.value} type="button" role="radio" aria-checked={priority === p.value}
                          className={`njw-priority-tile${priority === p.value ? " selected" : ""}`}
                          data-value={p.value}
                          onClick={() => setPriority(p.value)}>
                          <span className="njw-priority-dot" />
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="njw-more njw-kind-row">
                    <div>
                      <strong>{workKind(jobIndustry, kind).label}</strong>
                      <span>{workPlace(jobIndustry, kind, place) === "site" ? "At the customer's place" : "In the workshop"}</span>
                    </div>
                    <button type="button" className="njw-make-change" onClick={() => setPopup("kind")}>Change</button>
                  </div>
                  <div className="njw-more">
                    <div>
                      <strong>Services</strong>
                      <span>{services.length ? services.map(x => x.name).join(", ") : "Pick the work from your price list, or add it later"}</span>
                    </div>
                    <button type="button" className="njw-make-change" onClick={() => setPopup("services")}>{services.length ? "Change" : <><Plus size={14} /> Add</>}</button>
                  </div>
                  {isRoadVehicle(jobIndustry) && (
                    <div className="njw-more">
                      <div>
                        <strong>Insurance</strong>
                        <span>{[insuranceCompany, insurancePolicyNo, insuranceCover].filter(Boolean).join(" · ") || "Only if an insurer is involved"}</span>
                      </div>
                      <button type="button" className="njw-make-change" onClick={() => setPopup("insurance")}>{insuranceCompany || insurancePolicyNo ? "Change" : <><Plus size={14} /> Add</>}</button>
                    </div>
                  )}
                </div>
              </div>

              {popup === "services" && <ServicesPopup industry={jobIndustry} chosen={services} onClose={() => setPopup(null)} onDone={list => { setServices(list); setPopup(null) }} />}

              {popup === "kind" && (
                <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setPopup(null) }}>
                  <div className="g-modal njw-svc" role="dialog" aria-modal="true" aria-label="Type of work">
                    <div className="g-modal-header">
                      <div className="g-modal-title">Type of work</div>
                      <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setPopup(null)} aria-label="Close"><X size={16} /></button>
                    </div>
                    <div className="g-modal-body">
                      <WorkKindPicker industry={jobIndustry} kind={kind} place={place} onChange={(k, pl) => { setKind(k); setPlace(pl) }} />
                    </div>
                    <div className="g-modal-footer"><button type="button" className="g-btn g-btn-primary" onClick={() => setPopup(null)}>Done</button></div>
                  </div>
                </div>
              )}

              {popup === "insurance" && (
                <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setPopup(null) }} onKeyDown={e => { if (e.key === "Escape") setPopup(null) }}>
                  <div className="g-modal njw-svc" role="dialog" aria-modal="true" aria-label="Insurance">
                    <div className="g-modal-header">
                      <div className="g-modal-title">Insurance</div>
                      <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setPopup(null)} aria-label="Close"><X size={16} /></button>
                    </div>
                    <div className="g-modal-body njw-ins">
              <div className="njw-tiramis-bar">
                <div className="njw-tiramis-info">
                  <ShieldCheck size={17} />
                  <span>AUTO-FILL INSURANCE FROM TIRAMIS</span>
                </div>
                <button type="button" className="njw-tiramis-btn"
                  onClick={openTiramisVerifier}>
                  VERIFY ON TIRAMIS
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
                    </div>
                    <div className="g-modal-footer"><button type="button" className="g-btn g-btn-primary" onClick={() => setPopup(null)}>Done</button></div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════
              CONDITION
          ══════════════════════════════════════════════════════════ */}
          {step === "condition" && (
            <div className="njw-step-body">
              <div className="njw-step-hdr">
                <span className="njw-step-num">{stepNo}</span>
                <div>
                  <div className="njw-step-title">CONDITION</div>
                  <div className="njw-step-sub">{hasFuelGauge(jobIndustry) ? "Record its condition, fuel level and checklist" : "Record its condition and checklist"}</div>
                </div>
              </div>

              {/* Phones show one half at a time; wider screens show both side by side. */}
              <div className="wk-place njw-cond-switch" role="tablist" aria-label="Condition">
                {([["photo", "Photo and damage"], ["check", "Checklist"]] as const).map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={condPane === id} className={condPane === id ? "is-on" : ""} onClick={() => setCondPane(id)}>{label}</button>
                ))}
              </div>
              <div className={`njw-cond is-${condPane}`}>
              <div className="njw-cond-photo">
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

              </div>{/* /njw-cond-photo */}
              <div className="njw-cond-check">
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
              </div>{/* /njw-cond-check */}
              </div>{/* /njw-cond */}
            </div>
          )}

          {/* Error */}
          {error && <div className="njw-error">{error}</div>}

          {/* Navigation */}
          <div className="njw-nav">
            {at === 0
              ? <Link href="/dashboard/jobcards" className="njw-btn-cancel">CANCEL</Link>
              : <button type="button" className="njw-btn-back" onClick={goPrev}>
                  <ChevronLeft size={18} /> BACK
                </button>
            }
            {at < steps.length - 1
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
      <TiramisVerifyModal
        open={tiramisOpen}
        initialPlate={plate}
        initialData={tiramisResult}
        onClose={() => setTiramisOpen(false)}
        onApply={applyTiramisData}
      />
    </>
  )
}
