"use client"

import type React from "react"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter, useParams } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { ArrowLeft, Save, AlertCircle } from "lucide-react"
import { NEXT_STAGES, STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"

// ── Types ──────────────────────────────────────────────────────────────────────
type JobCard = {
  id: string; number: string; vehicleId: string; customerId: string | null
  status: string; priority: string; description: string | null; diagnosis: string | null
  stage: HudumikaStage
  mileageIn: number | null; mileageOut: number | null; estimatedCost: number | null
  insuranceCompany: string | null; insuranceExpiry: number | null
  checkinItems: string | null; scratchMap: string | null
  fuelLevel: number | null; inspection: string | null
  assignedToId: string | null
}
type Vehicle   = { id: string; plate: string; make: string; model: string; year: number | null; fuelType: string | null }
type Customer  = { id: string; name: string; phone: string | null }
type DamagePin = { id: number; x: number; y: number; type: string; note: string }

export type InspectionStatus = "ok" | "attention" | "critical" | null

export type MultiPointInspection = {
  interior:     Record<string, InspectionStatus>
  underhood:    Record<string, InspectionStatus>
  underVehicle: Record<string, InspectionStatus>
  tires: Record<"FL"|"FR"|"RL"|"RR", { tread: string; pressure: string; status: InspectionStatus }>
  brakes: Record<"FL"|"FR"|"RL"|"RR", { thickness: string; status: InspectionStatus }>
  notes: string
}

const EMPTY_TIRE  = () => ({ tread: "", pressure: "", status: null as InspectionStatus })
const EMPTY_BRAKE = () => ({ thickness: "", status: null as InspectionStatus })
const WHEELS = ["FL","FR","RL","RR"] as const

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
  tires:  { FL: EMPTY_TIRE(), FR: EMPTY_TIRE(), RL: EMPTY_TIRE(), RR: EMPTY_TIRE() },
  brakes: { FL: EMPTY_BRAKE(), FR: EMPTY_BRAKE(), RL: EMPTY_BRAKE(), RR: EMPTY_BRAKE() },
  notes: "",
})

const PIN_TYPES = [
  { id: "scratch", label: "Scratch",  color: "#ef8a4c" },
  { id: "dent",    label: "Dent",     color: "#e0705c" },
  { id: "crack",   label: "Crack",    color: "#f6b727" },
  { id: "paint",   label: "Paint",    color: "#9b7bc4" },
  { id: "missing", label: "Missing",  color: "#a39b88" },
  { id: "other",   label: "Other",    color: "#ff9900" },
]

/** The current stage plus the moves Hudumika accepts from it. */
const stageOptions = (stage: HudumikaStage) =>
  [stage, ...NEXT_STAGES[stage]].map(value => ({ value, label: STAGE_LABEL[value] }))

const PRIORITY_OPTIONS = [
  { value: "low",    label: "Low"    },
  { value: "normal", label: "Normal" },
  { value: "high",   label: "High"   },
  { value: "urgent", label: "Urgent" },
]

const CHECKIN_ITEMS = [
  "Spare Tyre","Jack & Spanner","Vehicle Documents","Fire Extinguisher",
  "First Aid Kit","Car Radio/Stereo","Floor Mats","Wheel Covers",
  "All Tyres Good","Windscreen Intact","All Lights Work","Wipers Working",
  "AC Functional","Seat Belts OK","Dashboard Lights OK","Mirrors Intact",
]

// ── Multi-point inspection component ──────────────────────────────────────────
function StatusToggle({ value, onChange }: { value: InspectionStatus; onChange: (v: InspectionStatus) => void }) {
  const cycle: InspectionStatus[] = [null, "ok", "attention", "critical"]
  function next() { onChange(cycle[(cycle.indexOf(value) + 1) % cycle.length]) }
  if (value === null)       return <button type="button" className="mpi-toggle mpi-toggle-none"    onClick={next}>—</button>
  if (value === "ok")       return <button type="button" className="mpi-toggle mpi-toggle-ok"      onClick={next}>OK</button>
  if (value === "attention")return <button type="button" className="mpi-toggle mpi-toggle-attn"    onClick={next}>!</button>
  return                           <button type="button" className="mpi-toggle mpi-toggle-critical" onClick={next}>!!</button>
}

function InspectionSection({ value, onChange }: {
  value: MultiPointInspection
  onChange: (v: MultiPointInspection) => void
}) {
  function setStatus(section: "interior"|"underhood"|"underVehicle", item: string, s: InspectionStatus) {
    onChange({ ...value, [section]: { ...value[section], [item]: s } })
  }
  function setTire(wheel: typeof WHEELS[number], field: "tread"|"pressure"|"status", v: string | InspectionStatus) {
    onChange({ ...value, tires: { ...value.tires, [wheel]: { ...value.tires[wheel], [field]: v } } })
  }
  function setBrake(wheel: typeof WHEELS[number], field: "thickness"|"status", v: string | InspectionStatus) {
    onChange({ ...value, brakes: { ...value.brakes, [wheel]: { ...value.brakes[wheel], [field]: v } } })
  }

  function renderSection(label: string, section: "interior"|"underhood"|"underVehicle") {
    return (
      <div className="mpi-section">
        <div className="mpi-section-title">{label}</div>
        {Object.keys(value[section]).map(item => (
          <div key={item} className="mpi-row">
            <span className="mpi-item-label">{item}</span>
            <StatusToggle
              value={value[section][item]}
              onChange={s => setStatus(section, item, s)}
            />
          </div>
        ))}
      </div>
    )
  }

  const statusColor = (s: InspectionStatus) =>
    s === "ok" ? "#16a34a" : s === "attention" ? "#ca8a04" : s === "critical" ? "#dc2626" : "#9ca3af"

  return (
    <div className="mpi-wrap">
      <div className="mpi-legend">
        <span className="mpi-legend-item"><span className="mpi-dot" style={{ background: "#44bf81" }} /> OK</span>
        <span className="mpi-legend-item"><span className="mpi-dot" style={{ background: "#f6b727" }} /> Needs Attention</span>
        <span className="mpi-legend-item"><span className="mpi-dot" style={{ background: "#e0705c" }} /> Immediate Action</span>
        <span className="mpi-legend-item"><span className="mpi-dot" style={{ background: "#a39b88" }} /> Not Checked</span>
        <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--g-text-muted)" }}>Click to cycle status</span>
      </div>

      <div className="mpi-grid">
        {renderSection("Interior / Exterior", "interior")}
        {renderSection("Underhood", "underhood")}
        {renderSection("Under Vehicle", "underVehicle")}
      </div>

      {/* Tires */}
      <div className="mpi-section">
        <div className="mpi-section-title">Tires</div>
        <div className="mpi-tire-grid">
          <div className="mpi-tire-hdr" />
          {WHEELS.map(w => <div key={w} className="mpi-tire-hdr">{w}</div>)}

          <div className="mpi-tire-label">Tread (mm)</div>
          {WHEELS.map(w => (
            <input key={w} type="number" className="mpi-tire-input" min="0" max="12" step="0.5"
              placeholder="—" value={value.tires[w].tread}
              onChange={e => setTire(w, "tread", e.target.value)} />
          ))}

          <div className="mpi-tire-label">Pressure (PSI)</div>
          {WHEELS.map(w => (
            <input key={w} type="number" className="mpi-tire-input" min="20" max="80"
              placeholder="—" value={value.tires[w].pressure}
              onChange={e => setTire(w, "pressure", e.target.value)} />
          ))}

          <div className="mpi-tire-label">Condition</div>
          {WHEELS.map(w => (
            <div key={w} className="mpi-tire-status">
              <StatusToggle value={value.tires[w].status} onChange={s => setTire(w, "status", s)} />
            </div>
          ))}
        </div>
        <div className="mpi-tire-hint">
          <span style={{ color: "var(--st-green)" }}>■</span> ≥6mm Good &nbsp;
          <span style={{ color: "var(--st-amber)" }}>■</span> 3-5mm Attention &nbsp;
          <span style={{ color: "var(--st-red)" }}>■</span> ≤2mm Replace
        </div>
      </div>

      {/* Brakes */}
      <div className="mpi-section">
        <div className="mpi-section-title">Brakes</div>
        <div className="mpi-tire-grid">
          <div className="mpi-tire-hdr" />
          {WHEELS.map(w => <div key={w} className="mpi-tire-hdr">{w}</div>)}

          <div className="mpi-tire-label">Pad (mm)</div>
          {WHEELS.map(w => (
            <input key={w} type="number" className="mpi-tire-input" min="0" max="15" step="0.5"
              placeholder="—" value={value.brakes[w].thickness}
              onChange={e => setBrake(w, "thickness", e.target.value)} />
          ))}

          <div className="mpi-tire-label">Condition</div>
          {WHEELS.map(w => (
            <div key={w} className="mpi-tire-status">
              <StatusToggle value={value.brakes[w].status} onChange={s => setBrake(w, "status", s)} />
            </div>
          ))}
        </div>
        <div className="mpi-tire-hint">
          <span style={{ color: "var(--st-green)" }}>■</span> &gt;5mm Good (Disk) / &gt;2mm (Drum) &nbsp;
          <span style={{ color: "var(--st-amber)" }}>■</span> 3-5mm &nbsp;
          <span style={{ color: "var(--st-red)" }}>■</span> &lt;3mm Replace
        </div>
        <div className="mpi-results">
          {(["interior","underhood","underVehicle"] as const).map(sec => {
            const vals = Object.values(value[sec])
            const critical  = vals.filter(s => s === "critical").length
            const attention = vals.filter(s => s === "attention").length
            return critical + attention > 0 ? (
              <span key={sec} className="mpi-result-chip" style={{ background: critical > 0 ? "#fef2f2" : "#fefce8", color: critical > 0 ? "#dc2626" : "#ca8a04", border: `1px solid ${critical > 0 ? "#fca5a5" : "#fde68a"}` }}>
                {sec}: {critical > 0 ? `${critical} critical` : `${attention} attention`}
              </span>
            ) : null
          })}
          {WHEELS.flatMap(w => {
            const chips = []
            const t = value.tires[w]
            if (t.tread && Number(t.tread) <= 2) chips.push(<span key={`t${w}`} className="mpi-result-chip" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", border: "1px solid #fca5a5" }}>{w} Tyre — replace</span>)
            const b = value.brakes[w]
            if (b.thickness && Number(b.thickness) <= 3) chips.push(<span key={`b${w}`} className="mpi-result-chip" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", border: "1px solid #fca5a5" }}>{w} Brakes — replace</span>)
            return chips
          })}
        </div>
      </div>

      <div className="mpi-section">
        <div className="mpi-section-title">Inspector Notes</div>
        <textarea className="g-input" rows={2} style={{ width: "100%", fontSize: 13 }}
          placeholder="Additional observations…"
          value={value.notes}
          onChange={e => onChange({ ...value, notes: e.target.value })} />
      </div>
    </div>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────────
export default function EditJobCardPage() {
  const router = useRouter()
  const { id } = useParams<{ id: string }>()

  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState("")
  const [success, setSuccess]   = useState(false)

  const [job, setJob]         = useState<JobCard | null>(null)
  const [vehicle, setVehicle] = useState<Vehicle | null>(null)
  const [customer, setCustomer] = useState<Customer | null>(null)

  // form state
  const [status, setStatus]             = useState("pending")
  const [priority, setPriority]         = useState("normal")
  const [description, setDescription]   = useState("")
  const [diagnosis, setDiagnosis]       = useState("")
  const [mileageIn, setMileageIn]       = useState("")
  const [mileageOut, setMileageOut]     = useState("")
  const [estimatedCost, setEstCost]     = useState("")
  const [insuranceCompany, setInsCo]    = useState("")
  const [insuranceExpiry, setInsExp]    = useState("")
  const [fuelLevel, setFuelLevel]       = useState(50)
  const [checkin, setCheckin]           = useState<Record<string, boolean>>({})
  const [inspection, setInspection]     = useState<MultiPointInspection>(defaultInspection())

  // damage canvas
  const canvasRef     = useRef<HTMLCanvasElement>(null)
  const bgImgRef      = useRef<HTMLImageElement | null>(null)
  const pinCounter    = useRef(0)
  const [pins, setPins]     = useState<DamagePin[]>([])
  const [pinType, setPinType] = useState("scratch")
  const [photoLoaded, setPhotoLoaded] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const fuelClass = fuelLevel > 50 ? "njc-fuel-high" : fuelLevel > 25 ? "njc-fuel-mid" : "njc-fuel-low"

  const drawDiagram = useCallback(() => {
    const cv = canvasRef.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    const W = cv.width, H = cv.height
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = "#f9fafb"; ctx.fillRect(0, 0, W, H)
    const cx = W / 2, cy = H / 2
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
      ctx.beginPath(); ctx.roundRect(x as number, y as number, 16, 32, 3); ctx.fill()
    })
    ctx.fillStyle = "#9ca3af"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"
    ctx.fillText("FRONT", cx, cy - 132); ctx.fillText("REAR", cx, cy + 152)
    ctx.fillText("Tap to mark damage", cx, H - 8)
  }, [])

  const redrawCanvas = useCallback((pinsToShow: DamagePin[]) => {
    const cv = canvasRef.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    if (bgImgRef.current) {
      ctx.clearRect(0, 0, cv.width, cv.height)
      ctx.drawImage(bgImgRef.current, 0, 0, cv.width, cv.height)
    } else { drawDiagram() }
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

  useEffect(() => { redrawCanvas(pins) }, [pins, redrawCanvas])

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current!
    const rect = cv.getBoundingClientRect()
    const x = (e.clientX - rect.left) * (cv.width / rect.width)
    const y = (e.clientY - rect.top)  * (cv.height / rect.height)
    pinCounter.current++
    setPins(prev => [...prev, { id: pinCounter.current, x, y, type: pinType, note: "" }])
  }

  // Load job card
  useEffect(() => {
    fetch(`/api/jobcards/${id}`)
      .then(r => r.json())
      .then(data => {
        const j: JobCard = data.job
        const v: Vehicle = data.vehicle
        const c: Customer | null = data.customer

        setJob(j); setVehicle(v); setCustomer(c)
        setStatus(j.stage)
        setPriority(j.priority)
        setDescription(j.description ?? "")
        setDiagnosis(j.diagnosis ?? "")
        setMileageIn(j.mileageIn != null ? String(j.mileageIn) : "")
        setMileageOut(j.mileageOut != null ? String(j.mileageOut) : "")
        setEstCost(j.estimatedCost != null ? String(j.estimatedCost) : "")
        setInsCo(j.insuranceCompany ?? "")
        setInsExp(j.insuranceExpiry
          ? new Date(j.insuranceExpiry * 1000).toISOString().slice(0, 10)
          : "")
        setFuelLevel(j.fuelLevel ?? 50)
        try { setCheckin(JSON.parse(j.checkinItems ?? "{}")) } catch { /* ignore */ }
        try { if (j.inspection) setInspection({ ...defaultInspection(), ...JSON.parse(j.inspection) }) } catch { /* ignore */ }

        // Load existing scratch map
        if (j.scratchMap) {
          const img = new window.Image()
          img.onload = () => {
            bgImgRef.current = img
            const cv = canvasRef.current
            if (cv) { cv.width = 360; cv.height = Math.min(480, Math.round(360 / (img.width / img.height))); redrawCanvas([]) }
          }
          img.src = j.scratchMap
          setPhotoLoaded(true)
        } else {
          const cv = canvasRef.current
          if (cv) { cv.width = 360; cv.height = 480; drawDiagram() }
        }
        setLoading(false)
      })
      .catch(() => { setError("Failed to load job card"); setLoading(false) })
  }, [id, drawDiagram, redrawCanvas])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError(""); setSuccess(false)
    const scratchMap = canvasRef.current?.toDataURL("image/png") ?? job?.scratchMap ?? null
    const r = await fetch(`/api/jobcards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status, priority, description: description || null,
        diagnosis: diagnosis || null,
        mileageIn:  mileageIn  ? Number(mileageIn)  : null,
        mileageOut: mileageOut ? Number(mileageOut) : null,
        insuranceCompany: insuranceCompany || null,
        insuranceExpiry: insuranceExpiry ? Math.floor(new Date(insuranceExpiry).getTime() / 1000) : null,
        fuelLevel,
        checkinItems: JSON.stringify(checkin),
        inspection:   JSON.stringify(inspection),
        scratchMap,
      }),
    })
    setSaving(false)
    if (r.ok) {
      setSuccess(true)
      setTimeout(() => router.push(`/dashboard/jobcards/${id}`), 800)
    } else {
      setError(await r.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "Failed to save — please try again.")
    }
  }

  if (loading) return (
    <>
      <Header title="Edit Job Card" />
      <main className="g-main">
        <div style={{ padding: 48, textAlign: "center", color: "var(--g-text-muted)", fontSize: 14 }}>Loading…</div>
      </main>
    </>
  )

  return (
    <>
      <Header title={`Edit · ${job?.number}`} />
      <main>
        <div className="njc-wrap">
          <div className="njc-backrow">
            <Link href={`/dashboard/jobcards/${id}`} className="g-btn g-btn-ghost g-btn-sm">
              <ArrowLeft size={14} /> Back to Job Card
            </Link>
          </div>

          <form onSubmit={handleSave}>

            {/* Vehicle & Customer (read-only) */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Vehicle &amp; Customer</div>
              <div className="njc-sec-body">
                {vehicle && (
                  <div className="njc-read-row">
                    <div className="njc-read-item">
                      <div className="njc-read-label">Vehicle</div>
                      <div className="njc-read-val">{vehicle.plate} — {vehicle.make} {vehicle.model} {vehicle.year ? `(${vehicle.year})` : ""}</div>
                    </div>
                    <div className="njc-read-item">
                      <div className="njc-read-label">Customer</div>
                      <div className="njc-read-val">{customer?.name ?? "Walk-in"}{customer?.phone ? ` · ${customer.phone}` : ""}</div>
                    </div>
                  </div>
                )}
                <Link href={`/dashboard/vehicles/${vehicle?.id}`} className="g-btn g-btn-ghost g-btn-sm njc-mt6" style={{ display: "inline-flex" }}>
                  Edit vehicle details
                </Link>
              </div>
            </div>

            {/* Status & Priority */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Status &amp; Priority</div>
              <div className="njc-sec-body">
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-status">Status</label>
                    <select id="edit-status" className="g-select" value={status} onChange={e => setStatus(e.target.value)}>
                      {job && stageOptions(job.stage).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-priority">Priority</label>
                    <select id="edit-priority" className="g-select" value={priority} onChange={e => setPriority(e.target.value)}>
                      {PRIORITY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Job details */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Job Details</div>
              <div className="njc-sec-body">
                <div className="njc-field">
                  <label className="njc-label" htmlFor="edit-desc">Customer Complaint / Description</label>
                  <textarea id="edit-desc" className="g-input" rows={3}
                    value={description} onChange={e => setDescription(e.target.value)}
                    placeholder="What does the customer report?" />
                </div>
                <div className="njc-field njc-mt14">
                  <label className="njc-label" htmlFor="edit-diag">Technician Diagnosis / Notes</label>
                  <textarea id="edit-diag" className="g-input" rows={3}
                    value={diagnosis} onChange={e => setDiagnosis(e.target.value)}
                    placeholder="Technical findings, root cause, recommended action…" />
                </div>
                <div className="njc-row-3 njc-mt14">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-mi">Mileage In (km)</label>
                    <input id="edit-mi" type="number" className="g-input" value={mileageIn} onChange={e => setMileageIn(e.target.value)} placeholder="85 000" />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-mo">Mileage Out (km)</label>
                    <input id="edit-mo" type="number" className="g-input" value={mileageOut} onChange={e => setMileageOut(e.target.value)} placeholder="—" />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-est">Total so far</label>
                    {/* The total of the card's work items; it changes as labour and parts are added. */}
                    <input id="edit-est" type="number" className="g-input" value={estimatedCost} readOnly aria-describedby="edit-est-hint" />
                    <span id="edit-est-hint" style={{ fontSize: 11, color: "var(--g-text-muted)" }}>From the work items</span>
                  </div>
                </div>
                <div className="njc-row-2 njc-mt14">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-ins-co">Insurance Company</label>
                    <input id="edit-ins-co" className="g-input" value={insuranceCompany} onChange={e => setInsCo(e.target.value)} placeholder="e.g. Jubilee Insurance" />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="edit-ins-exp">Insurance Expiry</label>
                    <input id="edit-ins-exp" type="date" className="g-input" value={insuranceExpiry} onChange={e => setInsExp(e.target.value)} />
                  </div>
                </div>
              </div>
            </div>

            {/* Fuel Level */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Fuel Level at Check-in</div>
              <div className="njc-sec-body">
                <div className="njc-fuel-display">
                  <span className="njc-fuel-e">E</span>
                  <div className="njc-fuel-track">
                    <div className={`njc-fuel-fill ${fuelClass}`} style={{ width: `${fuelLevel}%` }} />
                  </div>
                  <span className="njc-fuel-f">F</span>
                  <span className="njc-fuel-pct">{fuelLevel}%</span>
                </div>
                <input type="range" min={0} max={100} step={5} value={fuelLevel}
                  onChange={e => setFuelLevel(Number(e.target.value))}
                  aria-label="Fuel level"
                  className="njc-fuel-slider" style={{ "--fill": `${fuelLevel}%` } as React.CSSProperties} />
                <div className="njc-fuel-marks">
                  {["0","25","50","75","100"].map(v => <span key={v}>{v === "0" ? "E" : v === "100" ? "F" : `${v}%`}</span>)}
                </div>
              </div>
            </div>

            {/* Check-in Items */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Vehicle Check-in Items</div>
              <div className="njc-sec-body">
                <div className="njc-checkin-grid">
                  {CHECKIN_ITEMS.map(item => (
                    <label key={item} className={`njc-checkin-item${checkin[item] ? " checked" : ""}`}>
                      <input type="checkbox" checked={!!checkin[item]}
                        onChange={e => setCheckin(prev => ({ ...prev, [item]: e.target.checked }))} />
                      {item}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Multi-Point Inspection */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Multi-Point Inspection</div>
              <div className="njc-sec-body">
                <InspectionSection value={inspection} onChange={setInspection} />
              </div>
            </div>

            {/* Damage Map */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Damage Map</div>
              <div className="njc-sec-body">
                <div className="njc-pin-types">
                  {PIN_TYPES.map(pt => (
                    <button key={pt.id} type="button"
                      className={`njc-pin-type${pinType === pt.id ? " active" : ""}`}
                      style={pinType === pt.id ? { background: pt.color, color: "#fff", borderColor: pt.color } : {}}
                      onClick={() => setPinType(pt.id)}>
                      {pt.label}
                    </button>
                  ))}
                  {pins.length > 0 && (
                    <button type="button" className="njc-pin-type" style={{ marginLeft: "auto", color: "var(--st-red)" }}
                      onClick={() => { setPins([]); pinCounter.current = 0; drawDiagram() }}>
                      Clear All
                    </button>
                  )}
                </div>
                <div className="njc-canvas-wrap">
                  <canvas ref={canvasRef} width={360} height={480} className="njc-canvas" onClick={handleCanvasClick} />
                </div>
                <div className="njc-photo-row">
                  <button type="button" className="g-btn g-btn-outline g-btn-sm"
                    onClick={() => photoInputRef.current?.click()}>
                    Upload Photo
                  </button>
                  <input ref={photoInputRef} type="file" accept="image/*"
                    aria-label="Upload vehicle photo"
                    className="ec-scan-file-input"
                    onChange={e => {
                      const f = e.target.files?.[0]; if (!f) return
                      const img = new window.Image()
                      img.onload = () => {
                        bgImgRef.current = img
                        const cv = canvasRef.current!
                        cv.width = 360; cv.height = Math.min(480, Math.round(360 / (img.width / img.height)))
                        setPhotoLoaded(true); redrawCanvas(pins)
                      }
                      img.src = URL.createObjectURL(f)
                    }} />
                  {photoLoaded && (
                    <button type="button" className="g-btn g-btn-outline g-btn-sm"
                      onClick={() => { bgImgRef.current = null; setPhotoLoaded(false); drawDiagram() }}>
                      Remove Photo
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Error / Success */}
            {error && (
              <div className="njc-error">
                <AlertCircle size={15} /> {error}
              </div>
            )}
            {success && (
              <div className="njc-success">Saved — redirecting…</div>
            )}

            {/* Submit */}
            <div className="njc-submit-row">
              <Link href={`/dashboard/jobcards/${id}`} className="g-btn g-btn-outline">
                Cancel
              </Link>
              <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                <Save size={15} /> {saving ? "Saving…" : "Save Changes"}
              </button>
            </div>

          </form>
        </div>
      </main>
    </>
  )
}
