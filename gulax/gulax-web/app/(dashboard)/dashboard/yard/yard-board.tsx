"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useModules } from "@/lib/module-context"
import {
  MapPin, Droplets, Car, Truck, Bike, Clock, ExternalLink, Copy, Check,
  Share2, MoveRight, Plus, Settings2, Calendar, AlertTriangle, ArrowUpRight, X, ChevronLeft, ChevronRight,
} from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import type { Board, Space } from "@/lib/data/yard"
import { TYPE_LABEL } from "./space-labels"

type Tariff = {
  id: string; name: string; currency: string; grace_minutes: number
  hourly_rate: string; daily_cap: string | null
}
type WashService = {
  id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string
}
type VehicleHit = { id: string; plate: string; make: string; model: string; customerName: string | null }
type VehicleContextInfo = {
  vehicle: {
    id: string; registration: string; customer_id: string | null
    make: string | null; model: string | null; year: number | null; color: string | null
    fuel_type: string | null; mileage: number | null; notes: string | null
    size_class: "small" | "medium" | "large" | "heavy"
  } | null
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  active_visit: {
    id: string; visit_number: string; branch_id: string; current_space_id: string | null
    branch_name: string | null; space_code: string | null; space_zone: string | null
    status: string; billable_total: number; parking_due: number; washes_due: number; job_due: number; currency: string
  } | null
  open_job_cards: { id: string; reference: string; status: string; reported_fault: string | null; billable_total?: number }[]
}
type WashSlot = { starts: string; free_lanes: string[] }
type WashBooking = {
  id: string; lane_space_id: string; lane_code: string; registration: string
  starts: string; ends: string; status: string; source?: string; customer_name?: string | null; service_name?: string
}

const fmtClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })

function formatElapsed(arrivedIso: string | undefined, nowMs: number) {
  if (!arrivedIso) return "00:00:00"
  const sec = Math.max(0, Math.floor((nowMs - new Date(arrivedIso).getTime()) / 1000))
  const h = String(Math.floor(sec / 3600)).padStart(2, "0")
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0")
  const s = String(sec % 60).padStart(2, "0")
  return `${h}:${m}:${s}`
}

function OverheadCarSvg({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 112" fill="none" aria-hidden="true">
      <rect x="10" y="6" width="44" height="100" rx="18" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="2.2" />
      <path d="M16 32C16 26 22 22 32 22C42 22 48 26 48 32L46 48C46 49 18 49 18 48L16 32Z" fill="currentColor" fillOpacity="0.42" />
      <rect x="18" y="48" width="28" height="28" rx="6" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.4" />
      <path d="M18 78L46 78L44 88C43 92 38 94 32 94C26 94 21 92 20 88L18 78Z" fill="currentColor" fillOpacity="0.32" />
      <rect x="6" y="34" width="4" height="10" rx="2" fill="currentColor" />
      <rect x="54" y="34" width="4" height="10" rx="2" fill="currentColor" />
    </svg>
  )
}

export function YardBoard({
  branchId,
  branchName,
  branches,
  board,
  spaces,
  tariffs,
  washServices,
  isManager,
  initialPlate,
  initialVehicleId,
  initialJobId,
}: {
  branchId: string
  branchName: string
  branches: Array<{ id: string; name: string }>
  board: Board
  spaces: Space[]
  tariffs: Tariff[]
  washServices: WashService[]
  isManager: boolean
  initialPlate?: string
  initialVehicleId?: string
  initialJobId?: string
}) {
  const router = useRouter()
  const { format } = useCurrency()
  // Wash Bays is its own add-on: without it the yard shows parking only.
  const { wash: washOn } = useModules()

  const zones = useMemo(() => {
    const z = Array.from(new Set(spaces.map(s => s.zone).filter(Boolean)))
    return ["All", ...z]
  }, [spaces])

  const [zone, setZone] = useState("All")
  const [viewMode, setViewMode] = useState<"map" | "visits" | "wash">("map")
  const [sizeFilter, setSizeFilter] = useState<"" | "small" | "medium" | "large" | "heavy">("")
  const [assignSizeClass, setAssignSizeClass] = useState<"small" | "medium" | "large" | "heavy">("medium")
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>(
    () => spaces.find(s => s.occupant)?.id ?? spaces[0]?.id ?? "",
  )

  // Live 1s timer for Currently Parked card
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Auto refresh board every 30s
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 30_000)
    return () => clearInterval(timer)
  }, [router])

  // Right-side form state (now rendered in a clean popup modal so the board never scrolls)
  const [assignOpen, setAssignOpen] = useState(() => Boolean(initialPlate || initialJobId))
  const [bayPage, setBayPage] = useState(0)
  const [listPage, setListPage] = useState(0)
  const [bookTab, setBookTab] = useState<"assign" | "wash">("assign")
  const [assignTiming, setAssignTiming] = useState<"now" | "reserve">("now")
  const [plate, setPlate] = useState(() => (initialPlate ?? "").toUpperCase())
  const [vehHits, setVehHits] = useState<VehicleHit[]>([])
  const [pickedVeh, setPickedVeh] = useState<VehicleHit | null>(() =>
    initialVehicleId && initialPlate
      ? { id: initialVehicleId, plate: initialPlate.toUpperCase(), make: "", model: "", customerName: null }
      : null,
  )
  const [vehCtx, setVehCtx] = useState<VehicleContextInfo | null>(null)
  const [assignSpaceId, setAssignSpaceId] = useState(
    () => spaces.find(s => s.active && !s.blocked_reason && !s.occupant)?.id ?? "",
  )
  const [resDate, setResDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [resStart, setResStart] = useState("09:00")
  const [resEnd, setResEnd] = useState("12:00")
  const [driverName, setDriverName] = useState("")
  const [driverPhone, setDriverPhone] = useState("")
  const [yardNote, setYardNote] = useState("")
  // The vehicle's open job cards: the visit links to one so its parking and washes bill with the job.
  const [openJobs, setOpenJobs] = useState<{ id: string; reference: string; status: string; reported_fault: string | null; billable_total?: number }[]>([])
  const [linkJobId, setLinkJobId] = useState(() => initialJobId ?? "")
  const userTouchedSizeRef = useRef(false)
  const seedClearedRef = useRef(false)

  // Wash hourly booking state
  const [washSvcId, setWashSvcId] = useState(washServices[0]?.id ?? "")
  const [washDate, setWashDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [washSlots, setWashSlots] = useState<WashSlot[]>([])
  const [washLanes, setWashLanes] = useState<Array<{ id: string; code: string }>>([])
  const [washDayBookings, setWashDayBookings] = useState<WashBooking[]>([])
  const [washPick, setWashPick] = useState<{ starts: string; lane: string } | null>(null)

  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const reqKey = useRef(crypto.randomUUID())

  // Public customer booking link sharing state
  const [bookingUrl, setBookingUrl] = useState("")
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [sharingBusy, setSharingBusy] = useState(false)

  // Live vehicle autocomplete
  useEffect(() => {
    if (plate.trim().length < 2 || pickedVeh) return
    const timer = setTimeout(async () => {
      const r = await fetch(`/api/vehicles?q=${encodeURIComponent(plate.trim())}`)
      if (r.ok) {
        const d = await r.json().catch(() => [])
        setVehHits((Array.isArray(d) ? d : []).slice(0, 5))
      }
    }, 220)
    return () => clearTimeout(timer)
  }, [plate, pickedVeh])

  // Look up and auto-confirm the vehicle, customer owner, color, class, and open job cards.
  useEffect(() => {
    const reg = plate.trim()
    const hasSeedParams = !seedClearedRef.current && !!(initialVehicleId || initialJobId)
    if (!pickedVeh && !hasSeedParams && reg.replace(/\s/g, "").length < 4) {
      setOpenJobs([])
      setLinkJobId("")
      setVehCtx(null)
      return
    }
    let live = true
    const delay = hasSeedParams && !vehCtx ? 0 : 260
    const timer = setTimeout(async () => {
      const qs = new URLSearchParams()
      if (pickedVeh?.id) qs.set("vehicle_id", pickedVeh.id)
      else if (hasSeedParams && initialVehicleId && (!reg || reg === (initialPlate ?? "").toUpperCase())) qs.set("vehicle_id", initialVehicleId)
      if (reg.length >= 2) qs.set("registration", reg)
      if (hasSeedParams && initialJobId) qs.set("job_card_id", initialJobId)
      const r = await fetch(`/api/yard/vehicle-context?${qs.toString()}`).catch(() => null)
      const d = (r?.ok ? await r.json().catch(() => null) : null) as VehicleContextInfo | null
      if (!live || !d) return
      setVehCtx(d)
      if (d.vehicle) {
        const canonicalPlate = d.vehicle.registration.toUpperCase()
        if (!plate.trim()) setPlate(canonicalPlate)
        setPickedVeh(prev => prev?.id === d.vehicle!.id
          ? { ...prev, plate: canonicalPlate, make: d.vehicle!.make ?? "", model: d.vehicle!.model ?? "", customerName: d.customer?.name ?? null }
          : { id: d.vehicle!.id, plate: canonicalPlate, make: d.vehicle!.make ?? "", model: d.vehicle!.model ?? "", customerName: d.customer?.name ?? null })
        if (!userTouchedSizeRef.current && d.vehicle.size_class) {
          const order = ["small", "medium", "large", "heavy"]
          const hasHeavyBay = spaces.some(s => s.active && !s.blocked_reason && s.size_class === "heavy")
          const fitClass = d.vehicle.size_class === "heavy" && !hasHeavyBay ? "large" : d.vehicle.size_class
          setAssignSizeClass(fitClass)
          const minIdx = order.indexOf(fitClass)
          const curBay = freeSpaces.find(s => s.id === assignSpaceId)
          if (!curBay || order.indexOf(curBay.size_class) < minIdx) {
            const compat = freeSpaces.find(s => order.indexOf(s.size_class) >= minIdx)
            if (compat) setAssignSpaceId(compat.id)
          }
        }
      }
      if (d.customer) {
        setDriverName(prev => prev.trim() ? prev : (d.customer!.name ?? ""))
        setDriverPhone(prev => prev.trim() ? prev : (d.customer!.phone ?? ""))
      }
      const jobs = Array.isArray(d.open_job_cards) ? d.open_job_cards : []
      setOpenJobs(jobs)
      const preferredJob = initialJobId ? jobs.find(j => j.id === initialJobId)?.id : undefined
      setLinkJobId(preferredJob ?? jobs[0]?.id ?? "")
      if (d.active_visit?.current_space_id && d.active_visit.branch_id === branchId) {
        setSelectedSpaceId(d.active_visit.current_space_id)
      }
    }, delay)
    return () => { live = false; clearTimeout(timer) }
  }, [plate, pickedVeh?.id, initialPlate, initialVehicleId, initialJobId, branchId])

  // Hourly wash slots loader (step_minutes=60)
  useEffect(() => {
    if (!washSvcId || !washOn) return
    let gone = false
    fetch(`/api/yard/wash/slots?branch_id=${branchId}&service_id=${washSvcId}&date=${washDate}&step_minutes=60`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (gone || !d) return
        setWashSlots(d.slots ?? [])
        setWashLanes(d.lanes ?? [])
        setWashDayBookings(d.bookings ?? [])
        setWashPick(null)
      })
      .catch(() => {})
    return () => { gone = true }
  }, [branchId, washSvcId, washDate, washOn])

  const filteredSpaces = useMemo(() => {
    const order = ["small", "medium", "large", "heavy"]
    return spaces.filter(s => {
      if (zone !== "All" && s.zone !== zone) return false
      if (sizeFilter) {
        const minIdx = order.indexOf(sizeFilter)
        const bayIdx = order.indexOf(s.size_class)
        if (minIdx >= 0 && bayIdx >= 0) return bayIdx >= minIdx
        return s.size_class === sizeFilter
      }
      return true
    })
  }, [spaces, zone, sizeFilter])

  const activeSpace = spaces.find(s => s.id === selectedSpaceId) ?? spaces.find(s => s.occupant) ?? spaces[0] ?? null
  const activeVisit = activeSpace?.visit_id
    ? board.on_site.find(v => v.id === activeSpace.visit_id) ?? null
    : board.on_site[0] ?? null

  // Occupancy metrics
  const totalSpaces = spaces.filter(s => s.active && !s.blocked_reason).length
  const occupiedCount = spaces.filter(s => !!s.occupant).length
  const reservedCount = spaces.filter(s => !s.occupant && !!s.reserved_for).length
  const freeSpaces = spaces.filter(s => s.active && !s.blocked_reason && !s.occupant)

  const usedBars = totalSpaces > 0 ? Math.round((occupiedCount / totalSpaces) * 24) : 0
  const reservedBars = totalSpaces > 0 ? Math.round((reservedCount / totalSpaces) * 24) : 0

  const topZone = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of spaces) {
      if (s.occupant) counts.set(s.zone, (counts.get(s.zone) ?? 0) + 1)
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
    return sorted[0]?.[0] ?? zones.find(z => z !== "All") ?? "Yard"
  }, [spaces, zones])

  const avgHours = useMemo(() => {
    if (!board.on_site.length) return "0 h"
    const avg = board.on_site.reduce((acc, v) => acc + (v.hours_on_site ?? 0), 0) / board.on_site.length
    return `${avg.toFixed(1)} h`
  }, [board.on_site])

  const currentTariff = tariffs[0] ?? null

  function selectBay(s: Space) {
    setSelectedSpaceId(s.id)
    if (!s.occupant && s.active && !s.blocked_reason) {
      if (s.space_type === "wash_lane") {
        setBookTab("wash")
      } else {
        setBookTab("assign")
        setAssignSpaceId(s.id)
      }
    }
  }

  async function submitAssignment() {
    setMsg(null)
    if (plate.trim().length < 2) return setMsg({ ok: false, text: "Enter vehicle registration / plate" })
    if (!assignSpaceId) return setMsg({ ok: false, text: "Choose a target space from the grid or list" })
    setBusy(true)
    const body: Record<string, unknown> = {
      branch_id: branchId,
      space_id: assignSpaceId,
      registration: plate.trim().toUpperCase(),
      vehicle_id: pickedVeh?.id || vehCtx?.vehicle?.id,
      customer_id: vehCtx?.customer?.id || undefined,
      job_card_id: linkJobId || undefined,
      size_class: sizeFilter || assignSizeClass || vehCtx?.vehicle?.size_class || "medium",
      mode: assignTiming,
      driver_name: driverName.trim() || undefined,
      driver_phone: driverPhone.trim() || undefined,
      notes: yardNote.trim() || undefined,
      request_key: reqKey.current,
    }
    if (assignTiming === "reserve") {
      body.from = new Date(`${resDate}T${resStart}:00`).toISOString()
      body.to = new Date(`${resDate}T${resEnd}:00`).toISOString()
    }
    const res = await fetch("/api/yard/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setMsg({ ok: false, text: d.error ?? "Could not assign space" })
      return
    }
    reqKey.current = crypto.randomUUID()
    seedClearedRef.current = true
    setPlate("")
    setPickedVeh(null)
    setVehCtx(null)
    userTouchedSizeRef.current = false
    setAssignSizeClass("medium")
    setSizeFilter("")
    setDriverName("")
    setDriverPhone("")
    setYardNote("")
    setOpenJobs([])
    setLinkJobId("")
    setSelectedSpaceId(assignSpaceId)
    setAssignOpen(false)
    const syncedParts = [
      d.synced?.location?.space_code ? `Bay ${d.synced.location.space_code}` : null,
      d.synced?.customer?.name ? `Owner: ${d.synced.customer.name}` : null,
      d.synced?.synced_note_id ? "Customer note synced" : null,
    ].filter(Boolean).join(" · ")
    setMsg({
      ok: true,
      text: assignTiming === "reserve"
        ? `Reserved space for ${d.visit?.registration ?? plate.toUpperCase()}${syncedParts ? ` · ${syncedParts}` : ""}`
        : `Assigned ${d.visit?.registration ?? plate.toUpperCase()} (${syncedParts || "yard updated"})`,
    })
    router.refresh()
  }

  async function submitWashBooking() {
    setMsg(null)
    if (!washPick) return setMsg({ ok: false, text: "Pick an available hourly slot" })
    if (plate.trim().length < 2) return setMsg({ ok: false, text: "Enter vehicle registration / plate" })
    setBusy(true)
    const res = await fetch("/api/yard/wash/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        branch_id: branchId,
        lane_space_id: washPick.lane,
        service_id: washSvcId,
        starts: washPick.starts,
        registration: plate.trim().toUpperCase(),
        request_key: reqKey.current,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setMsg({ ok: false, text: d.error ?? "Could not book wash bay" })
      if (res.status === 409) reqKey.current = crypto.randomUUID()
      return
    }
    reqKey.current = crypto.randomUUID()
    setWashPick(null)
    setAssignOpen(false)
    setMsg({ ok: true, text: `Booked wash bay for ${plate.trim().toUpperCase()}` })
    router.refresh()
  }

  async function generateBookingLink() {
    setSharingBusy(true)
    setMsg(null)
    const res = await fetch("/api/yard/booking-links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branch_id: branchId, label: `${branchName} · ${washOn ? "Parking & Wash" : "Parking"} Booking` }),
    })
    const d = await res.json().catch(() => ({}))
    setSharingBusy(false)
    if (!res.ok) {
      setMsg({ ok: false, text: d.error ?? "Could not create customer link" })
      return
    }
    const url = `${window.location.origin}${d.path}`
    setBookingUrl(url)
    try {
      await navigator.clipboard.writeText(url)
      setCopiedUrl(true)
      setTimeout(() => setCopiedUrl(false), 2500)
    } catch { /* user can copy manually */ }
  }

  const BAYS_PER_PAGE = 10
  const LIST_PER_PAGE = 6
  const bayPages = Math.max(1, Math.ceil(filteredSpaces.length / BAYS_PER_PAGE))
  const curBayPage = Math.min(bayPage, bayPages - 1)
  const pagedSpaces = filteredSpaces.slice(curBayPage * BAYS_PER_PAGE, (curBayPage + 1) * BAYS_PER_PAGE)

  const listItems = viewMode === "visits" ? board.on_site : board.washes_today
  const listPages = Math.max(1, Math.ceil(listItems.length / LIST_PER_PAGE))
  const curListPage = Math.min(listPage, listPages - 1)
  const pagedVisits = board.on_site.slice(curListPage * LIST_PER_PAGE, (curListPage + 1) * LIST_PER_PAGE)
  const pagedWashes = board.washes_today.slice(curListPage * LIST_PER_PAGE, (curListPage + 1) * LIST_PER_PAGE)

  return (
    <div className="yp-shell">
      {/* Top Bar: Branch Switcher + Actions */}
      <div className="yp-top-bar">
        <div className="yp-branch-pill">
          <MapPin size={15} />
          <strong>{branchName}</strong>
          {branches.length > 1 && (
            <form action="/dashboard/yard" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <select
                name="branch"
                defaultValue={branchId}
                className="g-select yp-branch-sel"
                aria-label="Switch branch"
                onChange={e => e.currentTarget.form?.submit()}
              >
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </form>
          )}
        </div>

        <div className="yp-top-actions">
          {isManager && (
            <button
              type="button"
              className="g-btn g-btn-outline g-btn-sm"
              onClick={generateBookingLink}
              disabled={sharingBusy}
            >
              <Share2 size={14} /> {sharingBusy ? "Generating…" : "Booking Link"}
            </button>
          )}
          {washOn && (
            <Link href={`/dashboard/yard/wash?branch=${branchId}`} className="g-btn g-btn-outline g-btn-sm">
              <Droplets size={14} /> Wash Bays
            </Link>
          )}
          {isManager && (
            <Link href={`/dashboard/yard/setup?branch=${branchId}`} className="g-btn g-btn-outline g-btn-sm">
              <Settings2 size={14} /> Setup
            </Link>
          )}
          <button
            type="button"
            className="g-btn g-btn-outline g-btn-sm"
            onClick={() => { setBookTab("assign"); setAssignOpen(true) }}
          >
            <MoveRight size={14} /> Assign / Book
          </button>
          <Link href={`/dashboard/yard/check-in?branch=${branchId}`} className="g-btn g-btn-primary g-btn-sm">
            <Plus size={14} /> Check in
          </Link>
        </div>
      </div>

      {msg && (
        <div
          className={`yp-toast${msg.ok ? "" : " is-err"}`}
          role={msg.ok ? "status" : "alert"}
        >
          <span>{msg.text}</span>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setMsg(null)} aria-label="Dismiss">
            <X size={13} />
          </button>
        </div>
      )}

      {/* ── VIEWPORT-FITTED 2-COLUMN WORKSPACE (ZERO SCROLLING) ───────── */}
      <div className="yp-main-grid">
        {/* Left: Paginated Floorplan / On-Site / Washes */}
        <section className="g-card yp-floor-card" aria-label="Yard floorplan and bays">
          <div className="yp-card-head">
            <h2 className="yp-card-title">{branchName} Yard</h2>
            <div className="yp-view-pills" role="tablist">
              <button
                type="button"
                className={`yp-view-pill${viewMode === "map" ? " is-active" : ""}`}
                onClick={() => { setViewMode("map"); setBayPage(0) }}
              >
                Bays ({spaces.length})
              </button>
              <button
                type="button"
                className={`yp-view-pill${viewMode === "visits" ? " is-active" : ""}`}
                onClick={() => { setViewMode("visits"); setListPage(0) }}
              >
                On site ({board.on_site.length})
              </button>
              {washOn && (
                <button
                  type="button"
                  className={`yp-view-pill${viewMode === "wash" ? " is-active" : ""}`}
                  onClick={() => { setViewMode("wash"); setListPage(0) }}
                >
                  Washes ({board.washes_today.length})
                </button>
              )}
            </div>
          </div>

          {viewMode === "map" && (
            <>
              <div className="yp-filter-bar">
                <div className="yp-zones-inline" role="group" aria-label="Filter by zone">
                  {zones.map(z => (
                    <button
                      key={z}
                      type="button"
                      className={`yp-zone-pill${zone === z ? " is-active" : ""}`}
                      onClick={() => { setZone(z); setBayPage(0) }}
                    >
                      {z}
                    </button>
                  ))}
                </div>
                <div className="yp-class-pills" role="group" aria-label="Filter by vehicle class">
                  {(
                    [
                      ["", "All", null],
                      ["small", "Small", <Bike key="b" size={13} />],
                      ["medium", "Car", <Car key="c" size={13} />],
                      ["large", "Truck", <Truck key="t" size={13} />],
                    ] as const
                  ).map(([val, lbl, icon]) => (
                    <button
                      key={val || "all"}
                      type="button"
                      className={`yp-class-pill${(sizeFilter === val || (val === "large" && sizeFilter === "heavy")) ? " is-active" : ""}`}
                      onClick={() => {
                        userTouchedSizeRef.current = true
                        setSizeFilter(p => (p === val ? "" : val as "" | "small" | "medium" | "large"))
                        setBayPage(0)
                      }}
                    >
                      {icon}
                      <span>{lbl}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="yp-bay-well">
                {filteredSpaces.length === 0 ? (
                  <div className="g-empty" style={{ margin: "auto" }}>
                    <MapPin size={24} />
                    <div className="g-empty-title">No bays match this filter</div>
                    <p className="g-empty-desc">Switch zone or vehicle class, or add bays in Setup.</p>
                  </div>
                ) : (
                  <div className="yp-bay-grid">
                    {pagedSpaces.map(s => {
                      const st = !s.active || s.blocked_reason
                        ? "blocked"
                        : s.occupant
                          ? "occupied"
                          : s.reserved_for
                            ? "reserved"
                            : "free"
                      const isSel = selectedSpaceId === s.id
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            selectBay(s)
                            if (st === "free") {
                              setBookTab("assign")
                              setAssignOpen(true)
                            }
                          }}
                          className={`yp-bay-slot${st === "occupied" ? " is-occupied" : ""}${st === "blocked" ? " is-blocked" : ""}${isSel ? " is-selected" : ""}`}
                          title={`${s.code} · ${TYPE_LABEL[s.space_type] ?? s.space_type} (${s.size_class})${st === "free" ? " — click to assign" : ""}`}
                        >
                          <div className="yp-bay-top">
                            <span>{s.code}</span>
                            <span className={`yp-bay-dot ${st}`} />
                          </div>

                          {s.occupant ? (
                            <>
                              <OverheadCarSvg className="yp-bay-car" />
                              <span className="yp-bay-plate">{s.occupant}</span>
                            </>
                          ) : s.reserved_for ? (
                            <>
                              <Calendar size={18} style={{ opacity: 0.65 }} />
                              <span className="yp-bay-plate">{s.reserved_for}</span>
                            </>
                          ) : (
                            <>
                              <span className="yp-bay-free-code">{s.code}</span>
                              <span className="yp-bay-free-type">{TYPE_LABEL[s.space_type] ?? s.space_type}</span>
                            </>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="yp-pager">
                <span>
                  {filteredSpaces.length === 0
                    ? "0 bays"
                    : `${curBayPage * BAYS_PER_PAGE + 1}–${Math.min(filteredSpaces.length, (curBayPage + 1) * BAYS_PER_PAGE)} of ${filteredSpaces.length} bays · click any free bay to assign`}
                </span>
                {bayPages > 1 && (
                  <div className="yp-pager-btns">
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curBayPage <= 0} onClick={() => setBayPage(p => Math.max(0, p - 1))} aria-label="Previous bays">
                      <ChevronLeft size={14} />
                    </button>
                    <span>{curBayPage + 1} / {bayPages}</span>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curBayPage >= bayPages - 1} onClick={() => setBayPage(p => Math.min(bayPages - 1, p + 1))} aria-label="Next bays">
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {viewMode === "visits" && (
            <>
              <div className="yp-bay-well">
                {board.on_site.length === 0 ? (
                  <div className="g-empty" style={{ margin: "auto" }}>
                    <Car size={24} />
                    <div className="g-empty-title">No vehicles on site</div>
                  </div>
                ) : (
                  <div className="yp-list-stack">
                    {pagedVisits.map(v => (
                      <Link key={v.id} href={`/dashboard/yard/visits/${v.id}`} className="yp-list-item">
                        <div>
                          <strong>{v.registration}</strong>
                          <div className="g-td-sm">
                            {[
                              v.visit_number,
                              [v.vehicle_make, v.vehicle_model, v.vehicle_color].filter(Boolean).join(" "),
                              v.customer_name ?? v.driver_name,
                              v.space_code ? `${v.space_code} (${v.space_zone ?? "Yard"})` : "Unplaced",
                              v.job_reference,
                            ].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                        <span className="yp-pill-neutral">
                          {format(v.billable_total ?? 0)} · {v.hours_on_site} h
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              {listPages > 1 && (
                <div className="yp-pager">
                  <span>{board.on_site.length} vehicles on site</span>
                  <div className="yp-pager-btns">
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curListPage <= 0} onClick={() => setListPage(p => Math.max(0, p - 1))}><ChevronLeft size={14} /></button>
                    <span>{curListPage + 1} / {listPages}</span>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curListPage >= listPages - 1} onClick={() => setListPage(p => Math.min(listPages - 1, p + 1))}><ChevronRight size={14} /></button>
                  </div>
                </div>
              )}
            </>
          )}

          {viewMode === "wash" && (
            <>
              <div className="yp-bay-well">
                {board.washes_today.length === 0 ? (
                  <div className="g-empty" style={{ margin: "auto" }}>
                    <Droplets size={24} />
                    <div className="g-empty-title">No washes scheduled today</div>
                  </div>
                ) : (
                  <div className="yp-list-stack">
                    {pagedWashes.map(w => (
                      <div key={w.id} className="yp-list-item">
                        <div>
                          <strong>{w.registration}</strong>
                          <div className="g-td-sm">{w.lane} · {w.service} · {fmtClock(w.starts)}–{fmtClock(w.ends)}</div>
                        </div>
                        <span className="yp-pill-neutral">{w.status.replaceAll("_", " ")}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {listPages > 1 && (
                <div className="yp-pager">
                  <span>{board.washes_today.length} washes today</span>
                  <div className="yp-pager-btns">
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curListPage <= 0} onClick={() => setListPage(p => Math.max(0, p - 1))}><ChevronLeft size={14} /></button>
                    <span>{curListPage + 1} / {listPages}</span>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curListPage >= listPages - 1} onClick={() => setListPage(p => Math.min(listPages - 1, p + 1))}><ChevronRight size={14} /></button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right Rail: Compact Yard Overview + Current Parked Spotlight */}
        <div className="yp-rail">
          <section className="g-card yp-overview-card" aria-label="Yard overview and tariff">
            <div className="yp-card-head">
              <h2 className="yp-card-title" style={{ fontSize: 15 }}>Yard Overview</h2>
              <span className="g-td-sm">{occupiedCount}/{totalSpaces || 0} active</span>
            </div>

            <div className="yp-seg-gauge" aria-hidden="true">
              {Array.from({ length: 24 }, (_, idx) => {
                const cls = idx < usedBars ? " is-used" : idx < usedBars + reservedBars ? " is-reserved" : ""
                return <span key={idx} className={`yp-seg-bar${cls}`} />
              })}
            </div>

            <div className="yp-mini-stats">
              <div className="yp-mini-box">
                <div className="yp-mini-top"><span>{topZone}</span><MapPin size={13} /></div>
                <span className="yp-mini-sub">{freeSpaces.length} free bays</span>
              </div>
              <div className="yp-mini-box">
                <div className="yp-mini-top"><span>{avgHours}</span><Clock size={13} /></div>
                <span className="yp-mini-sub">Avg stay{washOn ? ` · ${board.washes_today.length} wash` : ""}</span>
              </div>
              <div className="yp-mini-box">
                <div className="yp-mini-top"><span>{currentTariff ? `${format(Number(currentTariff.hourly_rate))}/h` : "Unbilled"}</span><Clock size={13} /></div>
                <span className="yp-mini-sub">{currentTariff ? `${currentTariff.grace_minutes}m grace` : "No tariff"}</span>
              </div>
              <div className="yp-mini-box">
                <div className="yp-mini-top"><span>{board.overstays.length} / {board.uncollected.length}</span><AlertTriangle size={13} /></div>
                <span className="yp-mini-sub">Overstays · Ready</span>
              </div>
            </div>
          </section>

          <section className="g-card yp-parked-card" aria-label="Current parked spotlight">
            <OverheadCarSvg className="yp-parked-watermark" />
            <div className="yp-card-head">
              <h2 className="yp-card-title" style={{ fontSize: 15 }}>Current Parked</h2>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {activeVisit?.job_reference && (
                  <Link href={`/dashboard/jobcards/${activeVisit.job_card_id}`} className="yp-pill-brand">
                    {activeVisit.job_reference}
                  </Link>
                )}
                {activeVisit && (
                  <span className="yp-pill-neutral">{activeVisit.visit_number}</span>
                )}
              </div>
            </div>

            <div className="yp-parked-meta">
              <div className="yp-parked-kv">
                <span>Vehicle</span>
                <strong>{activeSpace?.occupant ?? activeVisit?.registration ?? "No car selected"}</strong>
                <small>
                  {activeVisit
                    ? ([activeVisit.vehicle_make, activeVisit.vehicle_model, activeVisit.size_class].filter(Boolean).join(" · ") || "Standard")
                    : "Click any bay on the floor"}
                </small>
              </div>
              <div className="yp-parked-kv">
                <span>Billable</span>
                <strong>{activeVisit ? format(activeVisit.billable_total ?? 0) : (currentTariff ? `${format(Number(currentTariff.hourly_rate))}/h` : "Free")}</strong>
                <small>{activeVisit ? `Park ${format(activeVisit.parking_due ?? 0)}` : "Idle"}</small>
              </div>
              <div className="yp-parked-kv">
                <span>Location</span>
                <strong>{activeSpace ? `${activeSpace.code}` : "—"}</strong>
                <small>{activeSpace?.zone ?? branchName}</small>
              </div>
              <div className="yp-parked-kv">
                <span>Owner</span>
                <strong>{activeVisit?.customer_name ?? activeVisit?.driver_name ?? "—"}</strong>
                <small>{activeVisit?.customer_phone ?? activeVisit?.driver_phone ?? "—"}</small>
              </div>
            </div>

            <div className="yp-parked-foot">
              <div>
                <span className="yp-timer-label">Duration on site</span>
                <span className="yp-timer-val" suppressHydrationWarning>
                  {activeVisit ? formatElapsed(activeVisit.arrived_at, nowMs) : "00:00:00"}
                </span>
              </div>
              <div className="yp-parked-btns">
                {activeVisit ? (
                  <>
                    {washOn && (
                      <Link href={`/dashboard/yard/wash?branch=${branchId}&visit=${activeVisit.id}`} className="g-btn g-btn-outline g-btn-sm">
                        <Droplets size={13} /> Wash
                      </Link>
                    )}
                    <Link href={`/dashboard/yard/visits/${activeVisit.id}`} className="g-btn g-btn-primary g-btn-sm">
                      Manage <ArrowUpRight size={13} />
                    </Link>
                  </>
                ) : (
                  <button
                    type="button"
                    className="g-btn g-btn-primary g-btn-sm"
                    onClick={() => { setBookTab("assign"); setAssignOpen(true) }}
                  >
                    <MoveRight size={13} /> Assign Bay
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* ── POPUP: Assign Location or Book Hourly Wash ─────────────────── */}
      {assignOpen && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) setAssignOpen(false) }}>
          <div className="g-modal yp-modal" role="dialog" aria-modal="true" aria-label={bookTab === "assign" ? "Assign Location or Reserve" : "Book Wash Bay"}>
            <div className="g-modal-header">
              <div className="g-modal-title">
                {bookTab === "assign" ? "Assign Location or Reserve" : "Book Wash Bay (Hourly)"}
              </div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={() => setAssignOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="yp-modal-body">
              {washOn && (
                <div className="yp-mode-tabs" role="tablist">
                  <button
                    type="button"
                    className={`yp-mode-tab${bookTab === "assign" ? " is-active" : ""}`}
                    onClick={() => setBookTab("assign")}
                  >
                    <MoveRight size={14} /> Assign Bay
                  </button>
                  <button
                    type="button"
                    className={`yp-mode-tab${bookTab === "wash" ? " is-active" : ""}`}
                    onClick={() => setBookTab("wash")}
                  >
                    <Droplets size={14} /> Wash (Hourly)
                  </button>
                </div>
              )}

              <div className="yp-field-box">
                <label className="yp-field-lbl" htmlFor="yp-plate">Vehicle Plate</label>
                <input
                  id="yp-plate"
                  className="g-input"
                  placeholder="e.g. T 123 ABC"
                  value={plate}
                  onChange={e => {
                    setPlate(e.target.value.toUpperCase())
                    setPickedVeh(null)
                    setVehCtx(null)
                    userTouchedSizeRef.current = false
                  }}
                  autoComplete="off"
                />
                {plate.trim().length >= 2 && vehHits.length > 0 && !pickedVeh && (
                  <div className="g-dropdown" style={{ position: "absolute", left: 0, right: 0, top: "calc(100% + 4px)", zIndex: 30 }}>
                    {vehHits.map(v => (
                      <button
                        key={v.id}
                        type="button"
                        className="g-dropdown-item"
                        style={{ width: "100%", textAlign: "left", background: "none", border: 0, cursor: "pointer" }}
                        onClick={() => { setPickedVeh(v); setPlate(v.plate); setVehHits([]) }}
                      >
                        <strong>{v.plate}</strong> · {v.make} {v.model}
                      </button>
                    ))}
                  </div>
                )}
                {vehCtx?.vehicle && (
                  <div className="yp-confirm-card" role="status" aria-label="Confirmed vehicle profile">
                    <div className="yp-confirm-head">
                      <span className="yp-confirm-badge"><Check size={12} /> {vehCtx.vehicle.registration} confirmed</span>
                      <div className="yp-confirm-chips">
                        {vehCtx.vehicle.color && <span className="yp-chip">{vehCtx.vehicle.color}</span>}
                        <span className="yp-chip">{vehCtx.vehicle.size_class}</span>
                      </div>
                    </div>
                    <div className="yp-confirm-meta">
                      {[vehCtx.vehicle.make, vehCtx.vehicle.model, vehCtx.vehicle.year].filter(Boolean).join(" ") || "Registered vehicle"}
                      {vehCtx.customer ? ` · Owner: ${vehCtx.customer.name}` : ""}
                    </div>
                  </div>
                )}
              </div>

              {bookTab === "assign" ? (
                <>
                  {openJobs.length > 0 && (
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-job">Job card</label>
                      <select id="yp-job" className="g-select" value={linkJobId} onChange={e => setLinkJobId(e.target.value)}>
                        {openJobs.map(j => (
                          <option key={j.id} value={j.id}>{j.reference} · {j.status.replace(/_/g, " ")}{j.reported_fault ? ` · ${j.reported_fault.slice(0, 40)}` : ""}</option>
                        ))}
                        <option value="">Don&apos;t link to a job card</option>
                      </select>
                    </div>
                  )}
                  <div className="yp-form-grid-2">
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-space">Target Space</label>
                      <select id="yp-space" className="g-select" value={assignSpaceId} onChange={e => setAssignSpaceId(e.target.value)}>
                        <option value="">Select bay…</option>
                        {freeSpaces.map(s => (
                          <option key={s.id} value={s.id}>{s.code} · {TYPE_LABEL[s.space_type] ?? s.space_type}</option>
                        ))}
                      </select>
                    </div>
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-timing">Action</label>
                      <select id="yp-timing" className="g-select" value={assignTiming} onChange={e => setAssignTiming(e.target.value as "now" | "reserve")}>
                        <option value="now">Place Car Now</option>
                        <option value="reserve">Book Time Slot</option>
                      </select>
                    </div>
                  </div>

                  {assignTiming === "reserve" && (
                    <div className="yp-form-grid-3">
                      <div className="yp-field-box">
                        <label className="yp-field-lbl" htmlFor="yp-rdate">Date</label>
                        <input id="yp-rdate" type="date" className="g-input" value={resDate} onChange={e => setResDate(e.target.value)} />
                      </div>
                      <div className="yp-field-box">
                        <label className="yp-field-lbl" htmlFor="yp-rfrom">Arrive</label>
                        <input id="yp-rfrom" type="time" className="g-input" value={resStart} onChange={e => setResStart(e.target.value)} />
                      </div>
                      <div className="yp-field-box">
                        <label className="yp-field-lbl" htmlFor="yp-rto">Exit</label>
                        <input id="yp-rto" type="time" className="g-input" value={resEnd} onChange={e => setResEnd(e.target.value)} />
                      </div>
                    </div>
                  )}

                  <div className="yp-form-grid-2">
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-dn">Driver / Owner</label>
                      <input id="yp-dn" className="g-input" value={driverName} onChange={e => setDriverName(e.target.value)} placeholder="Name" />
                    </div>
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-dp">Phone</label>
                      <input id="yp-dp" className="g-input" value={driverPhone} onChange={e => setDriverPhone(e.target.value)} placeholder="+255..." />
                    </div>
                  </div>

                  <div className="yp-field-box">
                    <label className="yp-field-lbl" htmlFor="yp-note">Yard Note (syncs to Customer Notes &amp; Vehicle History)</label>
                    <input id="yp-note" className="g-input" value={yardNote} onChange={e => setYardNote(e.target.value)} placeholder="e.g. Key in office safe…" maxLength={500} />
                  </div>
                </>
              ) : (
                <>
                  <div className="yp-form-grid-2">
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-wsvc">Wash Package</label>
                      <select id="yp-wsvc" className="g-select" value={washSvcId} onChange={e => setWashSvcId(e.target.value)}>
                        {washServices.map(s => (
                          <option key={s.id} value={s.id}>{s.name} · {format(Number(s.price))}</option>
                        ))}
                      </select>
                    </div>
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-wdate">Day</label>
                      <input id="yp-wdate" type="date" className="g-input" value={washDate} onChange={e => setWashDate(e.target.value)} />
                    </div>
                  </div>
                  <div className="yp-field-box">
                    <span className="yp-field-lbl">Hourly Wash Slots ({washSlots.length} open)</span>
                    {washSlots.length === 0 ? (
                      <div className="g-td-sm">No free hourly wash bays on this date.</div>
                    ) : (
                      <div className="yp-slots-grid">
                        {washSlots.map(s => (
                          <button
                            key={s.starts}
                            type="button"
                            className={`yp-hour-btn${washPick?.starts === s.starts ? " is-active" : ""}`}
                            onClick={() => setWashPick({ starts: s.starts, lane: s.free_lanes[0] })}
                          >
                            {fmtClock(s.starts)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {washPick && washLanes.length > 0 && (
                    <div className="yp-field-box">
                      <label className="yp-field-lbl" htmlFor="yp-wlane">Wash Bay</label>
                      <select id="yp-wlane" className="g-select" value={washPick.lane} onChange={e => setWashPick({ ...washPick, lane: e.target.value })}>
                        {washSlots.find(x => x.starts === washPick.starts)?.free_lanes.map(id => (
                          <option key={id} value={id}>{washLanes.find(l => l.id === id)?.code ?? id}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="g-modal-footer">
              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => setAssignOpen(false)}>Cancel</button>
              {bookTab === "assign" ? (
                <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={submitAssignment}>
                  {busy ? "Saving…" : assignTiming === "reserve" ? "Book Location Slot" : "Assign Car to Location"}
                </button>
              ) : (
                <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !washPick} onClick={submitWashBooking}>
                  <Droplets size={14} /> {busy ? "Booking…" : "Book Hourly Wash"}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* ── POPUP: Customer Self-Booking Link ──────────────────────────── */}
      {bookingUrl && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setBookingUrl("") }}>
          <div className="g-modal yp-modal" role="dialog" aria-modal="true" aria-label="Customer Booking Link">
            <div className="g-modal-header">
              <div className="g-modal-title">Customer Booking Link</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setBookingUrl("")} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="yp-modal-body">
              <p className="g-td-sm" style={{ margin: 0 }}>
                Share this link so customers can book {washOn ? "parking or hourly wash bays" : "parking bays"} at {branchName}:
              </p>
              <code className="yp-share-url" style={{ display: "block" }}>{bookingUrl}</code>
            </div>
            <div className="g-modal-footer">
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(bookingUrl).catch(() => {})
                  setCopiedUrl(true)
                  setTimeout(() => setCopiedUrl(false), 2000)
                }}
              >
                {copiedUrl ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
              </button>
              <Link href={bookingUrl} target="_blank" className="g-btn g-btn-primary g-btn-sm">
                Open Customer App <ExternalLink size={13} />
              </Link>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
