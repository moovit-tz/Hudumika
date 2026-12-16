"use client"

import type React from "react"
import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { useRouter, useParams } from "next/navigation"
import { createPortal } from "react-dom"
import Link from "next/link"
import {
  AlertCircle,
  ArrowLeft,
  CheckSquare,
  ClipboardCheck,
  MapPin,
  Save,
  Upload,
  X,
} from "lucide-react"
import { PageBanner } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"
import { NEXT_STAGES, STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { NumberInput } from "@/components/ui/number-input"
import { UnitIcon } from "@/components/industry/unit-art"
import { checkinItems, hasFuelGauge, isRoadVehicle, unitMeter, unitWords } from "@/lib/units"
import "./edit-jobcard.css"

type JobCard = {
  id: string; number: string; vehicleId: string; customerId: string | null
  status: string; priority: string; description: string | null; diagnosis: string | null
  stage: HudumikaStage
  mileageIn: number | null; mileageOut: number | null; estimatedCost: number | null
  insuranceCompany: string | null; insuranceExpiry: number | null
  nextServiceDate: string | null; nextServiceKm: number | null
  checkinItems: string | null; scratchMap: string | null
  fuelLevel: number | null; inspection: string | null
  assignedToId: string | null
}
type Vehicle = { id: string; plate: string; make: string; model: string; year: number | null; fuelType: string | null; industry: string; meterType: string | null; assetName: string | null; site: string | null }
type Customer = { id: string; name: string; phone: string | null }
type DamagePin = { id: number; x: number; y: number; type: string; note: string }

export type InspectionStatus = "ok" | "attention" | "critical" | null

export type MultiPointInspection = {
  interior: Record<string, InspectionStatus>
  underhood: Record<string, InspectionStatus>
  underVehicle: Record<string, InspectionStatus>
  tires: Record<"FL" | "FR" | "RL" | "RR", { tread: string; pressure: string; status: InspectionStatus }>
  brakes: Record<"FL" | "FR" | "RL" | "RR", { thickness: string; status: InspectionStatus }>
  notes: string
}

const EMPTY_TIRE = () => ({ tread: "", pressure: "", status: null as InspectionStatus })
const EMPTY_BRAKE = () => ({ thickness: "", status: null as InspectionStatus })
const WHEELS = ["FL", "FR", "RL", "RR"] as const

const defaultInspection = (): MultiPointInspection => ({
  interior: {
    "Headlights (Head, Brake, Turn, Parking)": null,
    "Windshield / Glass": null,
    "Wipers": null,
    "Horn / Interior Lights": null,
    "Mirrors": null,
  },
  underhood: {
    "Oil Condition": null,
    "Transmission Fluid": null,
    "Power Steering / Brake Fluid": null,
    "Coolant / Antifreeze": null,
    "Air Filter": null,
    "Cabin Filter": null,
    "Belts & Drive Accessories": null,
    "Battery Condition": null,
  },
  underVehicle: {
    "Brake Lines / Hoses / Cables": null,
    "Suspension & Steering": null,
    "Driveline / CV Axles": null,
    "Differential Fluid": null,
    "Exhaust System": null,
    "Shocks & Struts": null,
  },
  tires: { FL: EMPTY_TIRE(), FR: EMPTY_TIRE(), RL: EMPTY_TIRE(), RR: EMPTY_TIRE() },
  brakes: { FL: EMPTY_BRAKE(), FR: EMPTY_BRAKE(), RL: EMPTY_BRAKE(), RR: EMPTY_BRAKE() },
  notes: "",
})

const PIN_TYPES = [
  { id: "scratch", label: "Scratch" },
  { id: "dent", label: "Dent" },
  { id: "crack", label: "Crack" },
  { id: "paint", label: "Paint" },
  { id: "missing", label: "Missing" },
  { id: "other", label: "Other" },
]

const stageOptions = (stage: HudumikaStage) =>
  [stage, ...NEXT_STAGES[stage]].map(value => ({ value, label: STAGE_LABEL[value] }))

const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
]

function ModalShell({
  title,
  wide,
  onClose,
  footer,
  children,
}: {
  title: string
  wide?: boolean
  onClose: () => void
  footer: React.ReactNode
  children: React.ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  if (typeof document === "undefined") return null
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal jec-modal${wide ? " is-xl" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header">
          <div className="g-modal-title">{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="g-modal-body jec-modal-body">{children}</div>
        <div className="g-modal-footer">{footer}</div>
      </div>
    </div>,
    document.body,
  )
}

function StatusToggle({ value, onChange }: { value: InspectionStatus; onChange: (v: InspectionStatus) => void }) {
  const cycle: InspectionStatus[] = [null, "ok", "attention", "critical"]
  function next() { onChange(cycle[(cycle.indexOf(value) + 1) % cycle.length]) }
  if (value === null) return <button type="button" className="mpi-toggle mpi-toggle-none" onClick={next}>—</button>
  if (value === "ok") return <button type="button" className="mpi-toggle mpi-toggle-ok" onClick={next}>OK</button>
  if (value === "attention") return <button type="button" className="mpi-toggle mpi-toggle-attn" onClick={next}>!</button>
  return <button type="button" className="mpi-toggle mpi-toggle-critical" onClick={next}>!!</button>
}

function InspectionModal({
  value,
  onChange,
  onClose,
}: {
  value: MultiPointInspection
  onChange: (v: MultiPointInspection) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<"checklists" | "wheels" | "notes">("checklists")

  function setStatus(section: "interior" | "underhood" | "underVehicle", item: string, s: InspectionStatus) {
    onChange({ ...value, [section]: { ...value[section], [item]: s } })
  }
  function setTire(wheel: typeof WHEELS[number], field: "tread" | "pressure" | "status", v: string | InspectionStatus) {
    onChange({ ...value, tires: { ...value.tires, [wheel]: { ...value.tires[wheel], [field]: v } } })
  }
  function setBrake(wheel: typeof WHEELS[number], field: "thickness" | "status", v: string | InspectionStatus) {
    onChange({ ...value, brakes: { ...value.brakes, [wheel]: { ...value.brakes[wheel], [field]: v } } })
  }

  function renderSection(label: string, section: "interior" | "underhood" | "underVehicle") {
    return (
      <div className="mpi-section">
        <div className="mpi-section-title">{label}</div>
        {Object.keys(value[section]).map(item => (
          <div key={item} className="mpi-row">
            <span className="mpi-item-label">{item}</span>
            <StatusToggle value={value[section][item]} onChange={s => setStatus(section, item, s)} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <ModalShell
      title="Multi-Point Inspection"
      wide
      onClose={onClose}
      footer={<button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onClose}>Done</button>}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div className="jec-mpi-tabs" role="tablist" aria-label="Inspection sections">
          <button type="button" role="tab" aria-selected={tab === "checklists"} className={tab === "checklists" ? "is-on" : ""} onClick={() => setTab("checklists")}>
            Checklists
          </button>
          <button type="button" role="tab" aria-selected={tab === "wheels"} className={tab === "wheels" ? "is-on" : ""} onClick={() => setTab("wheels")}>
            Tires &amp; Brakes
          </button>
          <button type="button" role="tab" aria-selected={tab === "notes"} className={tab === "notes" ? "is-on" : ""} onClick={() => setTab("notes")}>
            Inspector Notes
          </button>
        </div>
        <div className="mpi-legend" style={{ margin: 0 }}>
          <span className="mpi-legend-item"><span className="g-badge g-badge-green">OK</span></span>
          <span className="mpi-legend-item"><span className="g-badge g-badge-amber">! Attention</span></span>
          <span className="mpi-legend-item"><span className="g-badge g-badge-red">!! Critical</span></span>
        </div>
      </div>

      {tab === "checklists" && (
        <div className="mpi-grid">
          {renderSection("Interior / Exterior", "interior")}
          {renderSection("Underhood", "underhood")}
          {renderSection("Under Vehicle", "underVehicle")}
        </div>
      )}

      {tab === "wheels" && (
        <div className="jec-row-2">
          <div className="mpi-section">
            <div className="mpi-section-title">Tires</div>
            <div className="mpi-tire-grid">
              <div className="mpi-tire-hdr" />
              {WHEELS.map(w => <div key={w} className="mpi-tire-hdr">{w}</div>)}
              <div className="mpi-tire-label">Tread (mm)</div>
              {WHEELS.map(w => (
                <NumberInput key={w} className="mpi-tire-input" min="0" max="12" step="0.5" placeholder="—"
                  value={value.tires[w].tread} onChange={e => setTire(w, "tread", e.target.value)} />
              ))}
              <div className="mpi-tire-label">Pressure (PSI)</div>
              {WHEELS.map(w => (
                <NumberInput key={w} className="mpi-tire-input" min="20" max="80" placeholder="—"
                  value={value.tires[w].pressure} onChange={e => setTire(w, "pressure", e.target.value)} />
              ))}
              <div className="mpi-tire-label">Condition</div>
              {WHEELS.map(w => (
                <div key={w} className="mpi-tire-status">
                  <StatusToggle value={value.tires[w].status} onChange={s => setTire(w, "status", s)} />
                </div>
              ))}
            </div>
          </div>

          <div className="mpi-section">
            <div className="mpi-section-title">Brakes</div>
            <div className="mpi-tire-grid">
              <div className="mpi-tire-hdr" />
              {WHEELS.map(w => <div key={w} className="mpi-tire-hdr">{w}</div>)}
              <div className="mpi-tire-label">Pad (mm)</div>
              {WHEELS.map(w => (
                <NumberInput key={w} className="mpi-tire-input" min="0" max="15" step="0.5" placeholder="—"
                  value={value.brakes[w].thickness} onChange={e => setBrake(w, "thickness", e.target.value)} />
              ))}
              <div className="mpi-tire-label">Condition</div>
              {WHEELS.map(w => (
                <div key={w} className="mpi-tire-status">
                  <StatusToggle value={value.brakes[w].status} onChange={s => setBrake(w, "status", s)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "notes" && (
        <div className="jec-field">
          <label className="jec-label" htmlFor="jec-mpi-notes">Inspector Notes</label>
          <textarea
            id="jec-mpi-notes"
            className="g-textarea"
            rows={5}
            placeholder="Additional multi-point inspection observations…"
            value={value.notes}
            onChange={e => onChange({ ...value, notes: e.target.value })}
          />
        </div>
      )}
    </ModalShell>
  )
}

function DamageMapModal({
  scratchMap,
  pins,
  onSaveMap,
  onClose,
}: {
  scratchMap: string | null
  pins: DamagePin[]
  onSaveMap: (nextMap: string | null, nextPins: DamagePin[], nextPhotoLoaded: boolean) => void
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bgImgRef = useRef<HTMLImageElement | null>(null)
  const pinCounter = useRef(pins.reduce((m, p) => Math.max(m, p.id), 0))
  const [localPins, setLocalPins] = useState<DamagePin[]>(pins)
  const [pinType, setPinType] = useState("scratch")
  const [photoLoaded, setPhotoLoaded] = useState(Boolean(scratchMap))
  const photoInputRef = useRef<HTMLInputElement>(null)

  const drawDiagram = useCallback(() => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx = cv.getContext("2d")
    if (!ctx) return
    const W = cv.width, H = cv.height
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = "#f9fafb"
    ctx.fillRect(0, 0, W, H)
    const cx = W / 2, cy = H / 2
    ctx.beginPath(); ctx.roundRect(cx - 56, cy - 110, 112, 220, 18)
    ctx.fillStyle = "#e5e7eb"; ctx.fill()
    ctx.strokeStyle = "#9ca3af"; ctx.lineWidth = 2; ctx.stroke()
    ctx.beginPath(); ctx.roundRect(cx - 40, cy - 58, 80, 116, 8)
    ctx.fillStyle = "#d1d5db"; ctx.fill(); ctx.stroke()
    ctx.fillStyle = "#bfdbfe"; ctx.strokeStyle = "#93c5fd"; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.roundRect(cx - 34, cy - 92, 68, 32, 5); ctx.fill(); ctx.stroke()
    ctx.beginPath(); ctx.roundRect(cx - 34, cy + 58, 68, 32, 5); ctx.fill(); ctx.stroke()
    ctx.fillStyle = "#374151"
    ;[[cx - 72, cy - 82], [cx + 56, cy - 82], [cx - 72, cy + 52], [cx + 56, cy + 52]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.roundRect(x as number, y as number, 16, 30, 3); ctx.fill()
    })
    ctx.fillStyle = "#6b7280"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"
    ctx.fillText("FRONT", cx, cy - 122); ctx.fillText("REAR", cx, cy + 136)
    ctx.fillText("Tap diagram to mark damage", cx, H - 10)
  }, [])

  const redrawCanvas = useCallback((pinsToShow: DamagePin[]) => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx = cv.getContext("2d")
    if (!ctx) return
    if (bgImgRef.current) {
      ctx.fillStyle = "#f9fafb"
      ctx.fillRect(0, 0, cv.width, cv.height)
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
      ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, Math.PI * 2)
      ctx.fillStyle = col + "cc"; ctx.fill()
      ctx.strokeStyle = "white"; ctx.lineWidth = 2; ctx.stroke()
      ctx.fillStyle = "white"; ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"
      ctx.fillText(String(p.id), p.x, p.y + 4)
    })
  }, [drawDiagram])

  useEffect(() => {
    if (scratchMap) {
      const img = new window.Image()
      img.onload = () => {
        const cv = canvasRef.current
        if (!cv) return
        // Check if saved PNG actually contains non-transparent ink; if blank, render car diagram instead.
        const probe = document.createElement("canvas")
        probe.width = Math.min(80, img.width || 80)
        probe.height = Math.min(80, img.height || 80)
        const pctx = probe.getContext("2d")
        let blank = false
        if (pctx) {
          pctx.drawImage(img, 0, 0, probe.width, probe.height)
          const px = pctx.getImageData(0, 0, probe.width, probe.height).data
          blank = !px.some((v, idx) => idx % 4 === 3 && v > 0)
        }
        if (blank) {
          bgImgRef.current = null
          setPhotoLoaded(false)
          cv.width = 320
          cv.height = 420
          drawDiagram()
          return
        }
        bgImgRef.current = img
        cv.width = 320
        cv.height = Math.max(260, Math.min(420, Math.round(320 / (img.width / img.height))))
        redrawCanvas(localPins)
      }
      img.onerror = () => {
        bgImgRef.current = null
        setPhotoLoaded(false)
        drawDiagram()
      }
      img.src = scratchMap
    } else {
      drawDiagram()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    redrawCanvas(localPins)
  }, [localPins, redrawCanvas])

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current
    if (!cv) return
    const rect = cv.getBoundingClientRect()
    const x = (e.clientX - rect.left) * (cv.width / rect.width)
    const y = (e.clientY - rect.top) * (cv.height / rect.height)
    pinCounter.current += 1
    setLocalPins(prev => [...prev, { id: pinCounter.current, x, y, type: pinType, note: "" }])
  }

  function apply() {
    const nextUrl = canvasRef.current?.toDataURL("image/png") ?? scratchMap
    onSaveMap(nextUrl, localPins, photoLoaded)
    onClose()
  }

  return (
    <ModalShell
      title="Damage map & photo"
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={apply}>Apply to Job Card</button>
        </>
      }
    >
      <div className="jec-map-layout">
        <div className="jec-canvas-box">
          <canvas ref={canvasRef} width={320} height={420} onClick={handleCanvasClick} />
        </div>
        <div className="jec-map-side">
          <div>
            <div className="jec-label" style={{ marginBottom: 6 }}>Damage Type</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {PIN_TYPES.map(pt => (
                <button
                  key={pt.id}
                  type="button"
                  className={`g-btn g-btn-sm ${pinType === pt.id ? "g-btn-primary" : "g-btn-outline"}`}
                  onClick={() => setPinType(pt.id)}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => photoInputRef.current?.click()}>
              <Upload size={13} /> Upload photo
            </button>
            {photoLoaded && (
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                onClick={() => { bgImgRef.current = null; setPhotoLoaded(false); drawDiagram() }}
              >
                Use diagram
              </button>
            )}
            {localPins.length > 0 && (
              <button
                type="button"
                className="g-btn g-btn-danger g-btn-sm"
                onClick={() => { setLocalPins([]); pinCounter.current = 0; drawDiagram() }}
              >
                Clear markers ({localPins.length})
              </button>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              aria-label="Upload a photo"
              hidden
              onChange={e => {
                const f = e.target.files?.[0]
                if (!f) return
                const img = new window.Image()
                img.onload = () => {
                  bgImgRef.current = img
                  const cv = canvasRef.current
                  if (cv) {
                    cv.width = 320
                    cv.height = Math.min(420, Math.round(320 / (img.width / img.height)))
                    setPhotoLoaded(true)
                    redrawCanvas(localPins)
                  }
                }
                img.src = URL.createObjectURL(f)
              }}
            />
          </div>

          <div className="jec-tool-tile" style={{ display: "block" }}>
            <div className="jec-label" style={{ marginBottom: 4 }}>Markers recorded ({localPins.length})</div>
            {localPins.length === 0 ? (
              <p className="jec-card-hint" style={{ margin: 0 }}>Click or tap anywhere on the diagram or photo to drop numbered damage pins.</p>
            ) : (
              <div className="jec-tool-chips">
                {localPins.map(p => (
                  <span key={p.id} className="jec-mini-chip">#{p.id} {p.type}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  )
}

export default function EditJobCardPage() {
  const router = useRouter()
  const { id } = useParams<{ id: string }>()
  const { currency } = useCurrency()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)

  const [job, setJob] = useState<JobCard | null>(null)
  const [vehicle, setVehicle] = useState<Vehicle | null>(null)
  const [customer, setCustomer] = useState<Customer | null>(null)

  const [status, setStatus] = useState("pending")
  const [priority, setPriority] = useState("normal")
  const [description, setDescription] = useState("")
  const [diagnosis, setDiagnosis] = useState("")
  const [mileageIn, setMileageIn] = useState("")
  const [mileageOut, setMileageOut] = useState("")
  const [estimatedCost, setEstCost] = useState("")
  const [insuranceCompany, setInsCo] = useState("")
  const [insuranceExpiry, setInsExp] = useState("")
  const [nextServiceDate, setNextDate] = useState("")
  const [nextServiceKm, setNextKm] = useState("")
  const [fuelLevel, setFuelLevel] = useState(50)
  const [checkin, setCheckin] = useState<Record<string, boolean>>({})
  const [inspection, setInspection] = useState<MultiPointInspection>(defaultInspection())
  const [scratchMap, setScratchMap] = useState<string | null>(null)
  const [pins, setPins] = useState<DamagePin[]>([])
  const [photoLoaded, setPhotoLoaded] = useState(false)

  const [popup, setPopup] = useState<"checkin" | "inspection" | "damage" | null>(null)

  useEffect(() => {
    if (typeof document === "undefined" || !job?.number) return
    document.title = `Edit · ${job.number} | Gulax`
  }, [job?.number])

  useEffect(() => {
    let live = true
    fetch(`/api/jobcards/${id}`)
      .then(r => r.json())
      .then(data => {
        if (!live) return
        const j: JobCard = data.job
        setJob(j); setVehicle(data.vehicle); setCustomer(data.customer)
        setStatus(j.stage)
        setPriority(j.priority)
        setDescription(j.description ?? "")
        setDiagnosis(j.diagnosis ?? "")
        setMileageIn(j.mileageIn != null ? String(j.mileageIn) : "")
        setMileageOut(j.mileageOut != null ? String(j.mileageOut) : "")
        setEstCost(j.estimatedCost != null ? String(j.estimatedCost) : "")
        setInsCo(j.insuranceCompany ?? "")
        setInsExp(j.insuranceExpiry ? new Date(j.insuranceExpiry * 1000).toISOString().slice(0, 10) : "")
        setNextDate(j.nextServiceDate ?? "")
        setNextKm(j.nextServiceKm != null ? String(j.nextServiceKm) : "")
        setFuelLevel(j.fuelLevel ?? 50)
        setScratchMap(j.scratchMap ?? null)
        setPhotoLoaded(Boolean(j.scratchMap))
        try { setCheckin(Object.fromEntries(Object.entries(JSON.parse(j.checkinItems ?? "{}") as Record<string, boolean>).map(([k, on]) => [k.toUpperCase(), on]))) } catch { /* ignore */ }
        try { if (j.inspection) setInspection({ ...defaultInspection(), ...JSON.parse(j.inspection) }) } catch { /* ignore */ }
        setLoading(false)
      })
      .catch(() => { if (live) { setError("Failed to load job card"); setLoading(false) } })
    return () => { live = false }
  }, [id])

  const industry = vehicle?.industry ?? "cars", words = unitWords(industry), road = isRoadVehicle(industry), meter = unitMeter(industry, vehicle?.meterType)
  const CHECKIN_ITEMS = checkinItems(industry)
  const checkedList = CHECKIN_ITEMS.filter(k => checkin[k])

  const mpiCounts = useMemo(() => {
    let ok = 0, attn = 0, crit = 0
    for (const sec of ["interior", "underhood", "underVehicle"] as const) {
      for (const v of Object.values(inspection[sec])) {
        if (v === "ok") ok += 1
        else if (v === "attention") attn += 1
        else if (v === "critical") crit += 1
      }
    }
    for (const w of WHEELS) {
      const ts = inspection.tires[w].status
      const bs = inspection.brakes[w].status
      if (ts === "ok") ok += 1
      else if (ts === "attention") attn += 1
      else if (ts === "critical") crit += 1
      if (bs === "ok") ok += 1
      else if (bs === "attention") attn += 1
      else if (bs === "critical") crit += 1
    }
    return { ok, attn, crit }
  }, [inspection])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError(""); setSuccess(false)
    const r = await fetch(`/api/jobcards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status, priority,
        description: description || null,
        diagnosis: diagnosis || null,
        mileageIn: mileageIn ? Number(mileageIn) : null,
        mileageOut: mileageOut ? Number(mileageOut) : null,
        insuranceCompany: insuranceCompany || null,
        insuranceExpiry: insuranceExpiry ? Math.floor(new Date(insuranceExpiry).getTime() / 1000) : null,
        nextServiceDate: nextServiceDate || null,
        nextServiceKm: nextServiceKm ? Number(nextServiceKm) : null,
        ...(hasFuelGauge(industry) ? { fuelLevel } : {}),
        checkinItems: JSON.stringify(checkin),
        ...(road ? { inspection: JSON.stringify(inspection) } : {}),
        scratchMap,
      }),
    })
    setSaving(false)
    if (r.ok) {
      setSuccess(true)
      setTimeout(() => router.push(`/dashboard/jobcards/${id}`), 700)
    } else {
      setError(await r.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "Failed to save — please try again.")
    }
  }

  if (loading) {
    return (
      <main className="kb-page">
        <div className="jc-viewport-shell jec-viewport">
          <PageBanner title="Edit Job Card" crumb="Edit Job Card" />
          <div className="g-card" style={{ padding: 48, textAlign: "center", color: "var(--g-text-muted)" }}>Loading…</div>
        </div>
      </main>
    )
  }

  return (
    <main className="kb-page">
      <div className="jc-viewport-shell jec-viewport">
        <PageBanner
          title={`Edit ${job?.number ?? "Job Card"}`}
          crumb="Edit Job Card"
          badge={job ? STAGE_LABEL[job.stage] : undefined}
          actions={
            <Link href={`/dashboard/jobcards/${id}`} className="g-btn g-btn-outline">
              <ArrowLeft size={14} /> Back to Card
            </Link>
          }
        />

        <form id="jec-main-form" className="jec-form" onSubmit={handleSave}>
          {/* Top Context + Live Fuel Gauge Well */}
          <section className="g-card jec-summary-card" aria-label="Job card context and fuel level">
            <div className="jec-summary-grid">
              <div className="jec-stat-cell">
                <span className="jec-stat-label">{words.One}</span>
                <span className="jec-stat-val">
                  {vehicle ? (
                    <Link href={`/dashboard/vehicles/${vehicle.id}`} className="jec-link">
                      {vehicle.plate} · {[vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.assetName}
                    </Link>
                  ) : "—"}
                </span>
                <span className="jec-stat-sub">
                  {vehicle?.year ? `${vehicle.year} · ` : ""}{road ? vehicle?.fuelType ?? "—" : vehicle?.site ?? ""}
                </span>
              </div>

              <div className="jec-stat-cell">
                <span className="jec-stat-label">Customer</span>
                <span className="jec-stat-val">
                  {customer?.id ? (
                    <Link href={`/dashboard/customers/${customer.id}`} className="jec-link">
                      {customer.name}
                    </Link>
                  ) : (customer?.name ?? "Walk-in")}
                </span>
                <span className="jec-stat-sub">
                  {customer?.phone ? <a href={`tel:${customer.phone}`} className="jec-link">{customer.phone}</a> : "No phone recorded"}
                </span>
              </div>

              <div className="jec-stat-cell">
                <span className="jec-stat-label">Total so far</span>
                <span className="jec-stat-val">{estimatedCost ? formatCurrency(Number(estimatedCost), currency) : formatCurrency(0, currency)}</span>
                <span className="jec-stat-sub">Calculated from work items</span>
              </div>

              {hasFuelGauge(industry) && <div className="jec-stat-cell">
                <div className="jec-stat-label">
                  <span>Fuel at check-in</span>
                  <strong style={{ color: "var(--g-text)" }}>{fuelLevel}%</strong>
                </div>
                <div className="jec-fuel-inline">
                  <span>E</span>
                  <input
                    id="jec-fuel-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={fuelLevel}
                    onChange={e => setFuelLevel(Number(e.target.value))}
                    aria-label="Fuel level"
                    className="jec-fuel-range"
                  />
                  <span>F</span>
                </div>
                <span className="jec-stat-sub">Recorded on intake</span>
              </div>}
            </div>
          </section>

          {/* Main Full-Width Two-Column Split */}
          <div className="jec-grid">
            {/* Left: Work Scope, Readings & Insurance */}
            <section className="g-card jec-form-card" aria-label="Job card scope and readings">
              <div className="jec-card-bar">
                <h2 className="jec-card-title">Work Scope &amp; Readings</h2>
                <span className="jec-card-hint">Stage, complaint, diagnosis and {meter.label.toLowerCase()}</span>
              </div>

              <div className="jec-form-body">
                <div className="jec-row-2">
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-status">Stage / Status</label>
                    <select id="edit-status" className="g-select" value={status} onChange={e => setStatus(e.target.value)}>
                      {job && stageOptions(job.stage).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-priority">Priority</label>
                    <select id="edit-priority" className="g-select" value={priority} onChange={e => setPriority(e.target.value)}>
                      {PRIORITY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                </div>

                <div className="jec-grow-row">
                  <div className="jec-field is-grow">
                    <label className="jec-label" htmlFor="edit-desc">Customer Complaint / Description</label>
                    <textarea
                      id="edit-desc"
                      className="g-textarea"
                      value={description}
                      onChange={e => setDescription(e.target.value)}
                      placeholder="What does the customer report?"
                    />
                  </div>
                  <div className="jec-field is-grow">
                    <label className="jec-label" htmlFor="edit-diag">Technician Diagnosis / Notes</label>
                    <textarea
                      id="edit-diag"
                      className="g-textarea"
                      value={diagnosis}
                      onChange={e => setDiagnosis(e.target.value)}
                      placeholder="Technical findings, root cause, recommended action…"
                    />
                  </div>
                </div>

                <div className="jec-row-4">
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-mi">{meter.label} in ({meter.short})</label>
                    <NumberInput id="edit-mi" className="g-input" value={mileageIn} onChange={e => setMileageIn(e.target.value)} placeholder={meter.unit === "km" ? "85 000" : "1 250"} />
                  </div>
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-mo">{meter.label} out ({meter.short})</label>
                    <NumberInput id="edit-mo" className="g-input" value={mileageOut} onChange={e => setMileageOut(e.target.value)} placeholder="—" />
                  </div>
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-next-date">Next Service Date</label>
                    <input id="edit-next-date" type="date" className="g-input" value={nextServiceDate} onChange={e => setNextDate(e.target.value)} />
                  </div>
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-next-km">Next service ({meter.short})</label>
                    <NumberInput id="edit-next-km" min={0} className="g-input" value={nextServiceKm} onChange={e => setNextKm(e.target.value)} placeholder={meter.unit === "km" ? "e.g. 95 000" : "e.g. 1 500"} />
                  </div>
                </div>

                {road && <div className="jec-row-2">
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-ins-co">Insurance Company</label>
                    <input id="edit-ins-co" className="g-input" value={insuranceCompany} onChange={e => setInsCo(e.target.value)} placeholder="e.g. Jubilee Insurance" />
                  </div>
                  <div className="jec-field">
                    <label className="jec-label" htmlFor="edit-ins-exp">Insurance Expiry</label>
                    <input id="edit-ins-exp" type="date" className="g-input" value={insuranceExpiry} onChange={e => setInsExp(e.target.value)} />
                  </div>
                </div>}
              </div>
            </section>

            {/* Right: Focused Popup Launchers (Check-in, Inspection, Damage Map) */}
            <aside className="g-card jec-tools-card" aria-label="Check-in, inspection and damage popups">
              <div className="jec-card-bar">
                <h2 className="jec-card-title">Inspection &amp; Handover Tools</h2>
                <span className="jec-card-hint">Opens in popup</span>
              </div>

              <div className="jec-tools-body">
                {/* 1. Check-in Checklist */}
                <div className="jec-tool-tile">
                  <div className="jec-tool-main">
                    <div className="jec-tool-head">
                      <span className="jec-tool-title"><CheckSquare size={15} /> Check-in</span>
                      <span className="g-badge g-badge-blue">{checkedList.length} / {CHECKIN_ITEMS.length}</span>
                    </div>
                    <p className="jec-tool-desc">
                      {checkedList.length === 0
                        ? "What came with it and its state on arrival."
                        : checkedList.slice(0, 3).join(" · ") + (checkedList.length > 3 ? ` +${checkedList.length - 3} more` : "")}
                    </p>
                  </div>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup("checkin")}>
                    Edit list
                  </button>
                </div>

                {/* 2. Multi-Point Inspection: under-hood, tyres and brakes, so road vehicles only */}
                {road && <div className="jec-tool-tile">
                  <div className="jec-tool-main">
                    <div className="jec-tool-head">
                      <span className="jec-tool-title"><ClipboardCheck size={15} /> Multi-Point Inspection</span>
                    </div>
                    <div className="jec-tool-chips">
                      <span className="g-badge g-badge-green">{mpiCounts.ok} OK</span>
                      <span className="g-badge g-badge-amber">{mpiCounts.attn} Attention</span>
                      <span className="g-badge g-badge-red">{mpiCounts.crit} Critical</span>
                    </div>
                  </div>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup("inspection")}>
                    Inspect
                  </button>
                </div>}

                {/* 3. Damage Map */}
                <div className="jec-tool-tile">
                  <div className="jec-map-thumb">
                    {scratchMap
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={scratchMap} alt="Damage map preview" />
                      : <span style={{ color: "var(--g-text-muted)" }}><UnitIcon industry={industry} size={20} /></span>}
                  </div>
                  <div className="jec-tool-main">
                    <div className="jec-tool-head">
                      <span className="jec-tool-title"><MapPin size={15} /> Damage Map</span>
                      {pins.length > 0 && <span className="g-badge g-badge-orange">{pins.length} pins</span>}
                    </div>
                    <p className="jec-tool-desc">
                      {photoLoaded ? "Photo and damage marks attached" : "Mark dents, scratches or upload intake photo."}
                    </p>
                  </div>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup("damage")}>
                    Open map
                  </button>
                </div>
              </div>

              <div className="jec-tools-foot">
                {error ? (
                  <span className="jec-foot-status is-err" role="alert"><AlertCircle size={13} style={{ verticalAlign: -2, marginRight: 4 }} />{error}</span>
                ) : success ? (
                  <span className="jec-foot-status is-ok" role="status">Saved — returning to job card…</span>
                ) : (
                  <span className="jec-foot-status">All edits save together</span>
                )}
                <div className="jec-foot-acts">
                  <Link href={`/dashboard/jobcards/${id}`} className="g-btn g-btn-outline g-btn-sm">Cancel</Link>
                  <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>
                    <Save size={14} /> {saving ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </form>
      </div>

      {popup === "checkin" && (
        <ModalShell
          title={`Check-in items (${checkedList.length}/${CHECKIN_ITEMS.length})`}
          wide
          onClose={() => setPopup(null)}
          footer={
            <>
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                onClick={() => setCheckin(Object.fromEntries(CHECKIN_ITEMS.map(k => [k, true])))}
              >
                Select all
              </button>
              <button
                type="button"
                className="g-btn g-btn-ghost g-btn-sm"
                onClick={() => setCheckin({})}
              >
                Clear
              </button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setPopup(null)}>Done</button>
            </>
          }
        >
          <div className="jec-checklist-grid">
            {CHECKIN_ITEMS.map(item => (
              <label key={item} className={`jec-check-opt${checkin[item] ? " is-on" : ""}`}>
                <input
                  type="checkbox"
                  checked={!!checkin[item]}
                  onChange={e => setCheckin(prev => ({ ...prev, [item]: e.target.checked }))}
                />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </ModalShell>
      )}

      {popup === "inspection" && (
        <InspectionModal
          value={inspection}
          onChange={setInspection}
          onClose={() => setPopup(null)}
        />
      )}

      {popup === "damage" && (
        <DamageMapModal
          scratchMap={scratchMap}
          pins={pins}
          onSaveMap={(nextMap, nextPins, nextPhotoLoaded) => {
            setScratchMap(nextMap)
            setPins(nextPins)
            setPhotoLoaded(nextPhotoLoaded)
          }}
          onClose={() => setPopup(null)}
        />
      )}
    </main>
  )
}
