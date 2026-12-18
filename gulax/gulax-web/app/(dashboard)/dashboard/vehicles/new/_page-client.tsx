"use client"

import { useState, useEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Search,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react"
import { Header } from "@/components/layout/header"
import { getCarImage } from "@/lib/car-images"
import { TiramisVerifyModal } from "@/components/tiramis/tiramis-verify-modal"
import {
  BODY_TYPES,
  CAR_COLORS,
  DRIVE_TYPES,
  ENGINE_SIZE_PRESETS,
  FUEL_TYPES,
  MAKE_CATALOG,
  MAKE_REGION_TABS,
  MANUFACTURE_MONTHS,
  ORIGIN_MARKETS,
  OTHER_MODELS,
  POPULAR_MODELS,
  STEERING_TYPES,
  TRANSMISSION_TYPES,
  getCarLogo,
  getModelCodes,
  type MakeRegion,
} from "@/lib/car-data"
import { UnitArt } from "@/components/industry/unit-art"
import { equipmentType } from "@/lib/equipment-types"
import { useIndustry } from "@/lib/industry-context"
import { unitWords } from "@/lib/units"
import { NumberInput } from "@/components/ui/number-input"
import "./vehicle-new.css"

const STEPS = [
  "Make & Model",
  "Body & Powertrain",
  "Plate & Owner",
] as const

const MAKES_PER_PAGE = 12
const CURRENT_YEAR = new Date().getFullYear()
const YEAR_OPTIONS = Array.from({ length: CURRENT_YEAR + 2 - 1984 }, (_, i) =>
  String(CURRENT_YEAR + 1 - i),
)

export default function NewVehiclePage() {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([])

  const { industries, active } = useIndustry()
  const kinds = industries.filter((i) => equipmentType(i.key).customerVehicleFlow)
  const [kind, setKind] = useState(
    () => kinds.find((i) => i.key === active)?.key ?? kinds[0]?.key ?? "cars",
  )
  const words = unitWords(kind)
  const others = OTHER_MODELS[kind]

  // Manufacturer filter & paging (Step 1)
  const [regionTab, setRegionTab] = useState<"featured" | "all" | MakeRegion>("featured")
  const [makeSearch, setMakeSearch] = useState("")
  const [makePage, setMakePage] = useState(1)
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({})

  // Core selections across all 3 steps
  const [make, setMake] = useState("")
  const [model, setModel] = useState("")
  const [customModel, setCustomModel] = useState("")
  const [modelCode, setModelCode] = useState("")

  const [bodyType, setBodyType] = useState("SUV")
  const [fuelType, setFuelType] = useState<string>("Petrol")
  const [transmission, setTransmission] = useState<string>("Automatic (AT)")
  const [steering, setSteering] = useState<string>("RHD")
  const [driveType, setDriveType] = useState<string>("2WD")
  const [enginePreset, setEnginePreset] = useState<string>("")
  const [customEngine, setCustomEngine] = useState<string>("")
  const [originCountry, setOriginCountry] = useState<string>("Japan")

  const [plate, setPlate] = useState("")
  const [customerId, setCustomerId] = useState("")
  const [year, setYear] = useState("")
  const [manufactureMonth, setManufactureMonth] = useState("")
  const [color, setColor] = useState("")
  const [mileage, setMileage] = useState("")
  const [vin, setVin] = useState("")
  const [notes, setNotes] = useState("")
  const [photoFailed, setPhotoFailed] = useState(false)
  const [tiramisOpen, setTiramisOpen] = useState(false)

  useEffect(() => {
    fetch("/api/customers")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (Array.isArray(rows)) setCustomers(rows)
      })
      .catch(() => {})
  }, [])

  // Auto-suggest default origin market when user selects a Chinese, Japanese, Korean, or European make
  function selectMake(nextMake: string) {
    setMake(nextMake)
    setModel("")
    setCustomModel("")
    setModelCode("")
    setError("")
    const entry = MAKE_CATALOG.find((m) => m.name === nextMake)
    if (entry) {
      if (entry.region === "chinese" || entry.region === "chinese_ev") {
        setOriginCountry(nextMake === "Tesla" || nextMake === "Rivian" || nextMake === "Lucid" ? "USA" : "China")
        if (entry.region === "chinese_ev") {
          setFuelType("Electric (BEV)")
          setTransmission("Single-Speed (EV)")
        }
      } else if (entry.region === "japanese") {
        setOriginCountry("Japan")
      } else if (entry.region === "european") {
        setOriginCountry(nextMake === "Land Rover" || nextMake === "Jaguar" || nextMake === "Mini" ? "UK" : "Germany")
      }
    }
  }

  const filteredMakes = useMemo(() => {
    if (others) {
      const q = makeSearch.trim().toLowerCase()
      return Object.keys(others)
        .filter((n) => !q || n.toLowerCase().includes(q))
        .map((name) => ({ name, region: "regional" as MakeRegion, count: others[name]?.length ?? 0 }))
    }
    const q = makeSearch.trim().toLowerCase()
    return MAKE_CATALOG.filter((m) => {
      if (q) return m.name.toLowerCase().includes(q)
      if (regionTab === "featured") return Boolean(m.featured)
      if (regionTab === "all") return true
      return m.region === regionTab
    }).map((m) => ({
      ...m,
      count: POPULAR_MODELS[m.name]?.length ?? 0,
    }))
  }, [others, makeSearch, regionTab])

  const totalMakePages = Math.max(1, Math.ceil(filteredMakes.length / MAKES_PER_PAGE))
  const safeMakePage = Math.min(makePage, totalMakePages)
  const pagedMakes = filteredMakes.slice(
    (safeMakePage - 1) * MAKES_PER_PAGE,
    safeMakePage * MAKES_PER_PAGE,
  )

  const models = useMemo(() => {
    if (!make) return []
    return others ? (others[make] ?? []) : (POPULAR_MODELS[make] ?? [])
  }, [make, others])

  const displayModel = model === "__other__" ? customModel.trim() : model
  const suggestedCodes = useMemo(
    () => (make && displayModel ? getModelCodes(make, displayModel) : []),
    [make, displayModel],
  )
  const resolvedEngine =
    enginePreset === "__custom__" ? customEngine.trim() : enginePreset

  const activeLogo = make ? getCarLogo(make) : null
  const activeBodyObj = BODY_TYPES.find((b) => b.id === bodyType) ?? BODY_TYPES[0]
  const modelPhotoUrl = !others && make && displayModel ? getCarImage(make, displayModel) : null
  useEffect(() => {
    setPhotoFailed(false)
  }, [modelPhotoUrl])

  function validateStep(targetStep: number): string {
    if (targetStep === 0) {
      if (!make.trim()) return "Select a vehicle manufacturer to continue."
      if (!displayModel) return "Select or enter the vehicle model."
    }
    if (targetStep === 2) {
      if (!plate.trim()) return "Enter the vehicle number plate."
    }
    return ""
  }

  function goToStep(nextStep: number) {
    if (nextStep > step) {
      for (let s = step; s < nextStep; s++) {
        const err = validateStep(s)
        if (err) {
          setError(err)
          setStep(s)
          return
        }
      }
    }
    setError("")
    setStep(nextStep)
  }

  async function handleSubmit() {
    for (const s of [0, 1, 2]) {
      const err = validateStep(s)
      if (err) {
        setError(err)
        setStep(s)
        return
      }
    }
    setLoading(true)
    setError("")
    const body: Record<string, unknown> = {
      customerId: customerId || undefined,
      plate: plate.trim().toUpperCase(),
      industry: kind,
      make: make.trim(),
      model: displayModel,
      modelCode: modelCode.trim() || undefined,
      bodyType: others ? undefined : bodyType || undefined,
      fuelType: fuelType || undefined,
      transmission: others ? undefined : transmission || undefined,
      steering: others ? undefined : steering || undefined,
      driveType: others ? undefined : driveType || undefined,
      engineSize: resolvedEngine || undefined,
      originCountry: originCountry || undefined,
      year: year ? Number(year) : undefined,
      manufactureMonth: manufactureMonth ? Number(manufactureMonth) : undefined,
      color: color.trim() || undefined,
      mileage: mileage ? Number(mileage) : undefined,
      vin: vin.trim() || undefined,
      notes: notes.trim() || undefined,
    }
    const res = await fetch("/api/vehicles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null)

    if (res?.ok) {
      router.push("/dashboard/vehicles")
      router.refresh()
    } else {
      const msg = await res
        ?.json()
        .then((b: { error?: string }) => b.error)
        .catch(() => null)
      setError(msg || "Failed to register vehicle. Check the plate and try again.")
      setLoading(false)
    }
  }

  return (
    <>
      <Header
        title={`Add ${words.one}`}
        badge={`${MAKE_CATALOG.length}+ Makes`}
        actions={
          <div style={{ display: "inline-flex", gap: 8 }}>
            {!others && (
              <button type="button" className="g-btn g-btn-outline" onClick={() => setTiramisOpen(true)}>
                <ShieldCheck size={14} /> Verify TIRAMIS
              </button>
            )}
            <Link href="/dashboard/assets/new" className="g-btn g-btn-outline">
              <Wrench size={14} /> Add equipment
            </Link>
            <Link href="/dashboard/vehicles" className="g-btn g-btn-outline">
              <ArrowLeft size={14} /> All {words.many}
            </Link>
          </div>
        }
      />

      <main className="g-main">
        <div className="vn2-shell">
          <section className="vn2-card" aria-label={`Register ${words.one}`}>
            {/* ── Top Step Strip ────────────────────────────────────── */}
            <div className="vn2-topbar">
              <div className="vn2-steps" role="tablist" aria-label="Registration steps">
                {STEPS.map((label, i) => {
                  const isActive = i === step
                  const isDone = i < step
                  return (
                    <button
                      key={label}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`vn2-step-btn${isActive ? " is-active" : ""}${isDone ? " is-done" : ""}`}
                      onClick={() => goToStep(i)}
                    >
                      <span className="vn2-step-num">
                        {isDone ? <Check size={11} /> : i + 1}
                      </span>
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>

              {kinds.length > 1 && (
                <div className="vn2-kind-row" role="group" aria-label="Vehicle category">
                  {kinds.map((k) => (
                    <button
                      key={k.key}
                      type="button"
                      className={`vn2-kind-pill${kind === k.key ? " is-on" : ""}`}
                      onClick={() => {
                        setKind(k.key)
                        setMake("")
                        setModel("")
                        setCustomModel("")
                        setModelCode("")
                        setMakePage(1)
                      }}
                    >
                      {unitWords(k.key).Many}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* ── Two-Column Studio Body ────────────────────────────── */}
            <div className="vn2-body">
              <div className="vn2-pane">
                {error && <div className="vn2-error" role="alert">{error}</div>}

                {/* STEP 0: Manufacturer Logo Grid + Model + Model Code */}
                {step === 0 && (
                  <>
                    <div className="vn2-filter-bar">
                      {!others ? (
                        <div className="vn2-region-tabs" role="tablist" aria-label="Manufacturer region">
                          {MAKE_REGION_TABS.map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={regionTab === tab.id && !makeSearch}
                              className={`vn2-region-tab${regionTab === tab.id && !makeSearch ? " is-on" : ""}`}
                              onClick={() => {
                                setRegionTab(tab.id)
                                setMakeSearch("")
                                setMakePage(1)
                              }}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="vn2-lbl">Select {words.one} brand</div>
                      )}

                      <div className="vn2-make-tools">
                        <div className="vn2-search-box">
                          <Search size={13} className="vn2-search-ic" />
                          <input
                            type="search"
                            className="g-input vn2-search-input"
                            placeholder="Search make…"
                            value={makeSearch}
                            onChange={(e) => {
                              setMakeSearch(e.target.value)
                              setMakePage(1)
                            }}
                            aria-label="Search vehicle manufacturer"
                          />
                          {makeSearch && (
                            <button
                              type="button"
                              className="vn2-search-clear"
                              onClick={() => {
                                setMakeSearch("")
                                setMakePage(1)
                              }}
                              aria-label="Clear make search"
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>

                        {totalMakePages > 1 && (
                          <div className="vn2-mini-pager">
                            <button
                              type="button"
                              className="vn2-pager-btn"
                              disabled={safeMakePage <= 1}
                              onClick={() => setMakePage((p) => Math.max(1, p - 1))}
                              aria-label="Previous manufacturers"
                            >
                              <ChevronLeft size={13} />
                            </button>
                            <span>
                              {safeMakePage}/{totalMakePages}
                            </span>
                            <button
                              type="button"
                              className="vn2-pager-btn"
                              disabled={safeMakePage >= totalMakePages}
                              onClick={() => setMakePage((p) => Math.min(totalMakePages, p + 1))}
                              aria-label="Next manufacturers"
                            >
                              <ChevronRight size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="vn2-make-grid" role="listbox" aria-label="Manufacturers">
                      {pagedMakes.map((item) => {
                        const logo = getCarLogo(item.name)
                        const selected = make === item.name
                        const logoBroken = failedLogos[item.name]
                        return (
                          <button
                            key={item.name}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={`vn2-make-tile${selected ? " is-selected" : ""}`}
                            onClick={() => selectMake(item.name)}
                          >
                            <span className="vn2-logo-plate">
                              {logo && !logoBroken ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={logo}
                                  alt=""
                                  className="vn2-logo-img"
                                  onError={() =>
                                    setFailedLogos((prev) => ({ ...prev, [item.name]: true }))
                                  }
                                />
                              ) : (
                                <span className="vn2-logo-fallback">
                                  {item.name.slice(0, 2).toUpperCase()}
                                </span>
                              )}
                            </span>
                            <span className="vn2-make-meta">
                              <span className="vn2-make-name">{item.name}</span>
                              <span className="vn2-make-count">
                                {item.count} {item.count === 1 ? "model" : "models"}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    <div className={`vn2-model-bar${model === "__other__" ? "" : " has-two"}`}>
                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-model">
                          Model *
                        </label>
                        <select
                          id="vn2-model"
                          className="g-select vn2-ctrl"
                          value={model}
                          disabled={!make}
                          onChange={(e) => {
                            const nextModel = e.target.value
                            setModel(nextModel)
                            setCustomModel("")
                            const codes = make && nextModel !== "__other__" ? getModelCodes(make, nextModel) : []
                            setModelCode(codes[0] ?? "")
                          }}
                        >
                          <option value="">
                            {make ? `— Select ${make} model (${models.length}) —` : "— Pick a manufacturer above —"}
                          </option>
                          {models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                          {make && <option value="__other__">Other model (type custom)…</option>}
                        </select>
                      </div>

                      {model === "__other__" && (
                        <div className="vn2-field">
                          <label className="vn2-lbl" htmlFor="vn2-custom-model">
                            Custom Model Name *
                          </label>
                          <input
                            id="vn2-custom-model"
                            className="g-input vn2-ctrl"
                            placeholder="e.g. Yangwang U8 / Custom"
                            value={customModel}
                            onChange={(e) => setCustomModel(e.target.value)}
                          />
                        </div>
                      )}

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-model-code">
                          Model / Chassis Code {suggestedCodes.length > 0 ? `(${suggestedCodes.length} known)` : "(optional)"}
                        </label>
                        <input
                          id="vn2-model-code"
                          list="vn2-model-codes-list"
                          className="g-input vn2-ctrl"
                          placeholder={suggestedCodes[0] ? `e.g. ${suggestedCodes[0]}` : "e.g. GDJ150W, NT32, SC6458"}
                          value={modelCode}
                          onChange={(e) => setModelCode(e.target.value.toUpperCase())}
                        />
                        <datalist id="vn2-model-codes-list">
                          {suggestedCodes.map((c) => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>
                    </div>
                  </>
                )}

                {/* STEP 1: Body Type Silhouettes + Powertrain Selectors */}
                {step === 1 && (
                  <>
                    {!others && (
                      <>
                        <div className="vn2-lbl">Body Type Silhouette</div>
                        <div className="vn2-body-grid" role="radiogroup" aria-label="Body type">
                          {BODY_TYPES.map((b) => {
                            const selected = bodyType === b.id
                            return (
                              <button
                                key={b.id}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                className={`vn2-body-tile${selected ? " is-selected" : ""}`}
                                onClick={() => setBodyType(b.id)}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={b.icon} alt="" className="vn2-body-svg" />
                                <span className="vn2-body-lbl">{b.label}</span>
                              </button>
                            )
                          })}
                        </div>
                      </>
                    )}

                    <div className="vn2-spec-grid">
                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-fuel">
                          Fuel / Energy *
                        </label>
                        <select
                          id="vn2-fuel"
                          className="g-select vn2-ctrl"
                          value={fuelType}
                          onChange={(e) => setFuelType(e.target.value)}
                        >
                          {FUEL_TYPES.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </div>

                      {!others && (
                        <div className="vn2-field">
                          <label className="vn2-lbl" htmlFor="vn2-trans">
                            Transmission
                          </label>
                          <select
                            id="vn2-trans"
                            className="g-select vn2-ctrl"
                            value={transmission}
                            onChange={(e) => setTransmission(e.target.value)}
                          >
                            {TRANSMISSION_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {!others && (
                        <div className="vn2-field">
                          <label className="vn2-lbl" htmlFor="vn2-steering">
                            Steering
                          </label>
                          <select
                            id="vn2-steering"
                            className="g-select vn2-ctrl"
                            value={steering}
                            onChange={(e) => setSteering(e.target.value)}
                          >
                            {STEERING_TYPES.map((s) => (
                              <option key={s.value} value={s.value}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {!others && (
                        <div className="vn2-field">
                          <label className="vn2-lbl" htmlFor="vn2-drive">
                            Drivetrain
                          </label>
                          <select
                            id="vn2-drive"
                            className="g-select vn2-ctrl"
                            value={driveType}
                            onChange={(e) => setDriveType(e.target.value)}
                          >
                            {DRIVE_TYPES.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-engine">
                          Engine Displacement / Battery
                        </label>
                        {enginePreset === "__custom__" ? (
                          <div className="vn2-split-2">
                            <input
                              id="vn2-engine"
                              className="g-input vn2-ctrl"
                              placeholder="e.g. 2,755cc / 82 kWh"
                              value={customEngine}
                              onChange={(e) => setCustomEngine(e.target.value)}
                            />
                            <button
                              type="button"
                              className="g-btn g-btn-outline g-btn-sm"
                              onClick={() => {
                                setEnginePreset("")
                                setCustomEngine("")
                              }}
                            >
                              Presets
                            </button>
                          </div>
                        ) : (
                          <select
                            id="vn2-engine"
                            className="g-select vn2-ctrl"
                            value={enginePreset}
                            onChange={(e) => setEnginePreset(e.target.value)}
                          >
                            <option value="">— Select displacement —</option>
                            {ENGINE_SIZE_PRESETS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                            <option value="__custom__">Custom cc / kWh…</option>
                          </select>
                        )}
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-origin">
                          Origin / Market
                        </label>
                        <select
                          id="vn2-origin"
                          className="g-select vn2-ctrl"
                          value={originCountry}
                          onChange={(e) => setOriginCountry(e.target.value)}
                        >
                          {ORIGIN_MARKETS.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                )}

                {/* STEP 2: Plate, Owner, Year/Month, Color Swatches, Mileage & VIN */}
                {step === 2 && (
                  <>
                    <div className="vn2-reg-grid">
                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-plate">
                          Number Plate *
                        </label>
                        <input
                          id="vn2-plate"
                          className="g-input vn2-ctrl vn2-plate-input"
                          placeholder="T 482 DQR"
                          value={plate}
                          onChange={(e) => setPlate(e.target.value.toUpperCase())}
                          autoFocus
                        />
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-owner">
                          Customer (Owner)
                        </label>
                        <select
                          id="vn2-owner"
                          className="g-select vn2-ctrl"
                          value={customerId}
                          onChange={(e) => setCustomerId(e.target.value)}
                        >
                          <option value="">— Walk-in / unlinked —</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-year">
                          Manufacture Year &amp; Month
                        </label>
                        <div className="vn2-split-2">
                          <select
                            id="vn2-year"
                            className="g-select vn2-ctrl"
                            aria-label="Manufacture year"
                            value={year}
                            onChange={(e) => setYear(e.target.value)}
                          >
                            <option value="">Year</option>
                            {YEAR_OPTIONS.map((y) => (
                              <option key={y} value={y}>
                                {y}
                              </option>
                            ))}
                          </select>
                          <select
                            className="g-select vn2-ctrl"
                            aria-label="Manufacture month"
                            value={manufactureMonth}
                            onChange={(e) => setManufactureMonth(e.target.value)}
                          >
                            <option value="">Month</option>
                            {MANUFACTURE_MONTHS.map((m) => (
                              <option key={m.value} value={String(m.value)}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-mileage">
                          Current Odometer (km)
                        </label>
                        <NumberInput
                          id="vn2-mileage"
                          className="g-input vn2-ctrl"
                          placeholder="85,000"
                          value={mileage}
                          onChange={(e) => setMileage(e.target.value)}
                        />
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-vin">
                          VIN / Full Chassis No.
                        </label>
                        <input
                          id="vn2-vin"
                          className="g-input vn2-ctrl"
                          placeholder={modelCode ? `${modelCode}-0012345` : "JTMBH33V…"}
                          value={vin}
                          onChange={(e) => setVin(e.target.value.toUpperCase())}
                        />
                      </div>

                      <div className="vn2-field">
                        <label className="vn2-lbl" htmlFor="vn2-notes">
                          Workshop Notes
                        </label>
                        <input
                          id="vn2-notes"
                          className="g-input vn2-ctrl"
                          placeholder="Fleet tag, immobiliser, service interval…"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="vn2-color-box">
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                        <span className="vn2-lbl">Exterior Colour</span>
                        <input
                          className="g-input vn2-ctrl"
                          style={{ width: 180 }}
                          placeholder="Or type custom colour…"
                          value={color}
                          onChange={(e) => setColor(e.target.value)}
                          aria-label="Custom colour"
                        />
                      </div>
                      <div className="vn2-swatches" role="radiogroup" aria-label="Exterior colour presets">
                        {CAR_COLORS.map((c) => (
                          <button
                            key={c.name}
                            type="button"
                            role="radio"
                            aria-checked={color === c.name}
                            className={`vn2-swatch${color === c.name ? " is-on" : ""}`}
                            onClick={() => setColor(color === c.name ? "" : c.name)}
                          >
                            <span className="vn2-swatch-dot" style={{ background: c.hex }} />
                            <span>{c.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* ── Right Live Passport Summary ───────────────────────── */}
              <aside className="vn2-preview" aria-label="Vehicle passport preview">
                <div className="vn2-prev-head">
                  <div className="vn2-prev-logo">
                    {activeLogo && !failedLogos[make] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={activeLogo} alt={make} />
                    ) : (
                      <UnitArt industry={kind} />
                    )}
                  </div>
                  <div className="vn2-prev-title">
                    <div className="vn2-prev-make">{make || "Select manufacturer"}</div>
                    <div className="vn2-prev-sub">
                      {[displayModel || "Choose model", modelCode].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                </div>

                <div className={`vn2-prev-stage${modelPhotoUrl && !photoFailed ? " has-photo" : ""}`}>
                  {modelPhotoUrl && !photoFailed ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={modelPhotoUrl}
                      alt={`${make} ${displayModel}`}
                      className="vn2-prev-photo"
                      onError={() => setPhotoFailed(true)}
                    />
                  ) : !others && activeBodyObj ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeBodyObj.icon}
                      alt={activeBodyObj.label}
                      className="vn2-prev-body-img"
                    />
                  ) : (
                    <UnitArt industry={kind} large />
                  )}
                  <span className="vn2-prev-plate">{plate.trim() || "PLATE PENDING"}</span>
                </div>

                <dl className="vn2-prev-dl">
                  {!others && (
                    <div>
                      <dt>Body</dt>
                      <dd>{bodyType || "—"}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Fuel</dt>
                    <dd>{fuelType || "—"}</dd>
                  </div>
                  {!others && (
                    <div>
                      <dt>Gearbox</dt>
                      <dd>{transmission || "—"}</dd>
                    </div>
                  )}
                  {!others && (
                    <div>
                      <dt>Drive / Steer</dt>
                      <dd>{[driveType, steering].filter(Boolean).join(" · ") || "—"}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Engine</dt>
                    <dd>{resolvedEngine || "—"}</dd>
                  </div>
                  <div>
                    <dt>Year / Month</dt>
                    <dd>
                      {year
                        ? `${year}${manufactureMonth ? `/${String(manufactureMonth).padStart(2, "0")}` : ""}`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Colour</dt>
                    <dd>{color || "—"}</dd>
                  </div>
                  <div>
                    <dt>Origin</dt>
                    <dd>{originCountry || "—"}</dd>
                  </div>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <dt>Owner</dt>
                    <dd>
                      {customerId
                        ? customers.find((c) => c.id === customerId)?.name ?? "Linked customer"
                        : "Unlinked / Walk-in"}
                    </dd>
                  </div>
                </dl>
              </aside>
            </div>

            {/* ── Bottom Footer Navigation Bar ──────────────────────── */}
            <div className="vn2-footer">
              <span className="vn2-foot-hint">
                {`Step ${step + 1} of ${STEPS.length} · ${MAKE_CATALOG.length} global, Japanese, Chinese & modern EV makes loaded locally`}
              </span>

              <div className="vn2-foot-actions">
                {step > 0 ? (
                  <button
                    type="button"
                    className="g-btn g-btn-outline"
                    onClick={() => goToStep(step - 1)}
                  >
                    <ArrowLeft size={14} /> Back
                  </button>
                ) : (
                  <Link href="/dashboard/vehicles" className="g-btn g-btn-outline">
                    Cancel
                  </Link>
                )}

                {step < STEPS.length - 1 ? (
                  <button
                    type="button"
                    className="g-btn g-btn-primary"
                    onClick={() => goToStep(step + 1)}
                  >
                    Continue <ArrowRight size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="g-btn g-btn-primary"
                    onClick={handleSubmit}
                    disabled={loading}
                  >
                    {loading ? (
                      "Registering…"
                    ) : (
                      <>
                        <Check size={14} /> Register {words.one}
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
      <TiramisVerifyModal
        open={tiramisOpen}
        initialPlate={plate}
        onClose={() => setTiramisOpen(false)}
        onApply={(d) => {
          if (d.plate) setPlate(d.plate.toUpperCase())
          if (d.chassisNo) setVin(d.chassisNo.toUpperCase())
          if (d.make && !make) selectMake(d.make)
          if (d.model && !model) setModel(d.model)
          if (d.year && !year) setYear(String(d.year))
          if (d.color && !color) setColor(d.color)
          const noteSummary = [
            d.insurer ? `TIRAMIS: ${d.insurer}` : null,
            d.coverNoteReference ? `Ref ${d.coverNoteReference}` : null,
            d.endDateDisplay ? `Exp ${d.endDateDisplay}` : null,
          ].filter(Boolean).join(" · ")
          if (noteSummary && !notes) setNotes(noteSummary)
        }}
      />
    </>
  )
}
