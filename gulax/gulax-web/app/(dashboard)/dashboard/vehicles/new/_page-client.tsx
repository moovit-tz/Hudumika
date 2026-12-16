"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft, ArrowRight, Check, Camera } from "lucide-react"
import Link from "next/link"
import { POPULAR_MAKES, POPULAR_MODELS, MAKE_LOGO, OTHER_MODELS } from "@/lib/car-data"
import { UnitArt } from "@/components/industry/unit-art"
import { equipmentType } from "@/lib/equipment-types"
import { useIndustry } from "@/lib/industry-context"
import { unitWords } from "@/lib/units"
import { CAR_LOGO_MAP } from "@/lib/car-images"
import { NumberInput } from "@/components/ui/number-input"

const STEPS = ["Owner & Plate", "Make & model", "Details"]

export default function NewVehiclePage() {
  const router = useRouter()
  const [step, setStep]               = useState(0)
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState("")
  const [customers, setCustomers]     = useState<{ id: string; name: string }[]>([])
  const photoRef                      = useRef<HTMLInputElement>(null)

  // Plated vehicles only: everything else is registered under Add equipment.
  const { industries, active }        = useIndustry()
  const kinds                         = industries.filter(i => equipmentType(i.key).customerVehicleFlow)
  const [kind, setKind]               = useState(() => kinds.find(i => i.key === active)?.key ?? kinds[0]?.key ?? "cars")
  const words                         = unitWords(kind)
  const others                        = OTHER_MODELS[kind]
  const [customerId, setCustomerId]   = useState("")
  const [plate, setPlate]             = useState("")
  const [fuelType, setFuelType]       = useState("Petrol")
  const [make, setMake]               = useState("")
  const [model, setModel]             = useState("")
  const [customModel, setCustomModel] = useState("")
  const [year, setYear]               = useState("")
  const [color, setColor]             = useState("")
  const [mileage, setMileage]         = useState("")
  const [vin, setVin]                 = useState("")
  const [engineSize, setEngineSize]   = useState("")
  const [notes, setNotes]             = useState("")
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/customers").then(r => r.json()).then(setCustomers).catch(() => {})
  }, [])

  const [logoError, setLogoError]     = useState(false)

  const models       = POPULAR_MODELS[make] ?? []
  const logoUrl      = make && !others ? (CAR_LOGO_MAP[make] ?? MAKE_LOGO[make] ?? null) : null
  const displayModel = model === "Other" ? (customModel || "") : model

  function validate(): string {
    if (step === 0 && !plate.trim())  return "Number plate is required."
    if (step === 1 && !make)          return "Please select a make."
    if (step === 1 && !model)         return "Please select a model."
    if (step === 1 && model === "Other" && !customModel.trim()) return "Please enter the model name."
    return ""
  }

  function next() {
    const err = validate()
    if (err) { setError(err); return }
    setError("")
    setStep(s => s + 1)
  }

  function prev() { setError(""); setStep(s => s - 1) }

  async function handleSubmit() {
    setLoading(true)
    setError("")
    const body: Record<string, unknown> = {
      customerId: customerId || undefined,
      plate,
      industry: kind,
      fuelType,
      make,
      model:      model === "Other" ? customModel.trim() : model,
      year:       year      ? Number(year)    : undefined,
      color:      color     || undefined,
      mileage:    mileage   ? Number(mileage) : undefined,
      vin:        vin       || undefined,
      engineSize: engineSize || undefined,
      notes:      notes     || undefined,
    }
    const res = await fetch("/api/vehicles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) { router.push("/dashboard/vehicles"); router.refresh() }
    else {
      const msg = await res.json().then((b: { error?: string }) => b.error).catch(() => null)
      setError(msg || "Failed to save vehicle. Please try again."); setLoading(false)
    }
  }

  return (
    <>
      <Header title={`Add ${words.one}`} />
      <main className="g-main">
        <div className="vnew-wrap">
          <Link href="/dashboard/vehicles" className="g-btn g-btn-ghost g-btn-sm vnew-back">
            <ArrowLeft size={14} /> Back to {words.many}
          </Link>
          <p className="g-td-sm" style={{ margin: "0 0 12px" }}>
            Registering an aircon, generator, boat, aircraft or other machine? Use{" "}
            <Link href="/dashboard/assets/new">Add equipment</Link>: it asks for what matters for that kind of equipment.
          </p>

          {/* ── Step indicator ─────────────────────────────────────── */}
          <div className="vnew-steps">
            {STEPS.map((label, i) => (
              <div key={i} className={`vnew-step${i < step ? " done" : i === step ? " active" : ""}`}>
                <div className="vnew-step-dot">
                  {i < step ? <Check size={11} /> : <span>{i + 1}</span>}
                </div>
                <span className="vnew-step-label">{label}</span>
                {i < STEPS.length - 1 && <div className="vnew-step-line" />}
              </div>
            ))}
          </div>

          {/* ── Two-column layout ──────────────────────────────────── */}
          <div className="vnew-layout">

            {/* Left: form */}
            <div className="vnew-form-col">
              {error && <div className="veh-error">{error}</div>}

              {/* Step 0 ─ Owner & Plate */}
              {step === 0 && (
                <div className="vnew-section">
                  <h2 className="vnew-section-title">Owner &amp; Plate</h2>
                  {kinds.length > 1 && (
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="vnew-kind">What is it?</label>
                      <select id="vnew-kind" className="g-select" value={kind} onChange={e => { setKind(e.target.value); setMake(""); setModel(""); setCustomModel("") }}>
                        {kinds.map(i => <option key={i.key} value={i.key}>{i.name}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="g-form-group">
                    <label className="g-label">Customer (Owner)</label>
                    <select className="g-select" aria-label="Customer" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                      <option value="">— No customer linked —</option>
                      {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div className="g-form-group">
                    <label className="g-label">Number Plate *</label>
                    <input
                      className="g-input vnew-plate-input"
                      placeholder="KCA 123A"
                      value={plate}
                      onChange={e => setPlate(e.target.value.toUpperCase())}
                    />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label">Fuel Type *</label>
                    <select className="g-select" aria-label="Fuel Type" value={fuelType} onChange={e => setFuelType(e.target.value)}>
                      {["Petrol", "Diesel", "Electric", "Hybrid", "LPG"].map(f =>
                        <option key={f} value={f}>{f}</option>
                      )}
                    </select>
                  </div>
                </div>
              )}

              {/* Step 1 ─ Select Vehicle */}
              {step === 1 && (
                <div className="vnew-section">
                  <h2 className="vnew-section-title">Make &amp; model</h2>
                  {others ? <>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="vnew-make">Make *</label>
                      <input id="vnew-make" className="g-input" list="vnew-makes" autoComplete="off" value={make} onChange={e => { setMake(e.target.value); setModel("") }} placeholder="Pick or type" />
                      <datalist id="vnew-makes">{Object.keys(others).map(m => <option key={m} value={m} />)}</datalist>
                    </div>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="vnew-model">Model *</label>
                      <input id="vnew-model" className="g-input" list="vnew-models" autoComplete="off" value={model} onChange={e => setModel(e.target.value)} placeholder="Pick or type" />
                      <datalist id="vnew-models">{(others[make] ?? []).map(m => <option key={m} value={m} />)}</datalist>
                    </div>
                  </> : <>
                  <div className="g-form-group">
                    <label className="g-label">Make *</label>
                    <select
                      className="g-select"
                      aria-label="Vehicle Make"
                      value={make}
                      onChange={e => { setMake(e.target.value); setModel(""); setCustomModel(""); setLogoError(false) }}
                    >
                      <option value="">— Select make —</option>
                      {POPULAR_MAKES.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="g-form-group">
                    <label className="g-label">Model *</label>
                    <select
                      className="g-select"
                      aria-label="Vehicle Model"
                      value={model}
                      onChange={e => { setModel(e.target.value); setCustomModel("") }}
                      disabled={!make}
                    >
                      <option value="">{make ? "— Select model —" : "— Select make first —"}</option>
                      {models.map(m => <option key={m} value={m}>{m}</option>)}
                      {make && <option value="Other">Other (not listed)</option>}
                    </select>
                    {model === "Other" && (
                      <input
                        className="g-input"
                        style={{ marginTop: 8 }}
                        placeholder="Enter model name"
                        value={customModel}
                        onChange={e => setCustomModel(e.target.value)}
                      />
                    )}
                  </div>
                  </>}
                </div>
              )}

              {/* Step 2 ─ Details */}
              {step === 2 && (
                <div className="vnew-section">
                  <h2 className="vnew-section-title">Details</h2>
                  <div className="vnew-detail-grid">
                    <div className="g-form-group">
                      <label className="g-label">Year</label>
                      <input className="g-input" type="number" min="1980" max="2030" placeholder="2020"
                        value={year} onChange={e => setYear(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Color</label>
                      <input className="g-input" placeholder="White"
                        value={color} onChange={e => setColor(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Current Mileage (km)</label>
                      <NumberInput className="g-input" placeholder="85000"
                        value={mileage} onChange={e => setMileage(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">VIN / Chassis No.</label>
                      <input className="g-input" placeholder="JTMBH33V…"
                        value={vin} onChange={e => setVin(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Engine Size</label>
                      <input className="g-input" placeholder="2.4L"
                        value={engineSize} onChange={e => setEngineSize(e.target.value)} />
                    </div>
                    <div className="g-form-group vnew-full">
                      <label className="g-label">Notes</label>
                      <textarea className="g-textarea" placeholder="Any special notes about this vehicle…"
                        value={notes} onChange={e => setNotes(e.target.value)} />
                    </div>
                    <div className="g-form-group vnew-full">
                      <label className="g-label">Vehicle Photo <span className="vnew-optional">(optional)</span></label>
                      <div
                        className="veh-photo-card"
                        onClick={() => photoRef.current?.click()}
                        role="button" tabIndex={0}
                        onKeyDown={e => e.key === "Enter" && photoRef.current?.click()}
                        aria-label="Upload vehicle photo"
                      >
                        {photoPreview ? (
                          <>
                            <img src={photoPreview} alt="Vehicle" className="veh-photo-preview" />
                            <span className="veh-photo-badge">Click to change</span>
                          </>
                        ) : (
                          <div className="veh-photo-ph">
                            <Camera size={24} className="veh-photo-cam" />
                            <div className="veh-photo-hint">Click to upload a photo of this vehicle</div>
                          </div>
                        )}
                      </div>
                      <input
                        ref={photoRef} type="file" accept="image/*" className="njc-hidden"
                        aria-label="Upload vehicle photo"
                        onChange={e => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          setPhotoPreview(URL.createObjectURL(file))
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Navigation */}
              <div className="vnew-nav">
                {step > 0 ? (
                  <button type="button" className="g-btn g-btn-outline" onClick={prev}>
                    <ArrowLeft size={14} /> Back
                  </button>
                ) : (
                  <Link href="/dashboard/vehicles" className="g-btn g-btn-outline">Cancel</Link>
                )}
                {step < STEPS.length - 1 ? (
                  <button type="button" className="g-btn g-btn-primary" onClick={next}>
                    Next <ArrowRight size={14} />
                  </button>
                ) : (
                  <button type="button" className="g-btn g-btn-primary" onClick={handleSubmit} disabled={loading}>
                    {loading ? "Saving…" : <><Check size={14} /> Register {words.one}</>}
                  </button>
                )}
              </div>
            </div>

            {/* Right: live preview */}
            <div className="vnew-preview-col">
              <div className="vnew-preview">
                <div className="vnew-preview-logo-wrap">
                  {logoUrl && !logoError
                    ? <img
                        src={logoUrl}
                        alt={make}
                        className="vnew-preview-logo"
                        onError={() => setLogoError(true)}
                      />
                    : <div className="vnew-preview-icon"><UnitArt industry={kind} large /></div>
                  }
                </div>
                <div className="vnew-preview-name">
                  {make || <span className="vnew-preview-placeholder">Select a make</span>}
                </div>
                {displayModel && (
                  <div className="vnew-preview-model">{displayModel}</div>
                )}
                <div className="vnew-preview-chips">
                  {plate     && <span className="vnew-chip vnew-chip-plate">{plate}</span>}
                  {fuelType  && <span className="vnew-chip">{fuelType}</span>}
                  {year      && <span className="vnew-chip">{year}</span>}
                  {color     && <span className="vnew-chip">{color}</span>}
                  {mileage   && <span className="vnew-chip">{Number(mileage).toLocaleString()} km</span>}
                  {engineSize && <span className="vnew-chip">{engineSize}</span>}
                </div>
                {customerId && customers.find(c => c.id === customerId) && (
                  <div className="vnew-preview-owner">
                    Owner · {customers.find(c => c.id === customerId)?.name}
                  </div>
                )}
                <div className="vnew-preview-step-hint">
                  Step {step + 1} of {STEPS.length} — {STEPS[step]}
                </div>
              </div>
            </div>

          </div>
        </div>
      </main>
    </>
  )
}
