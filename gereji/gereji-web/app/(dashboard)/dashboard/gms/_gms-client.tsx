"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import Link from "next/link"
import {
  Car, Users, Receipt, Plus, Wrench, Kanban, AlertTriangle, Clock,
  Package, MapPin, ChevronDown, ChevronLeft, ChevronRight, Search,
  Gauge, Fuel, Settings, Video, ArrowUpRight, ShieldAlert, Calendar,
} from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { CctvRail } from "./_cctv-rail"
import "./gms-cockpit.css"

type Location = { id: string; name: string; isDefault: boolean; address: string | null }
type Stats = {
  activeJobs: number; completedToday: number; pendingJobs: number; overdueJobs: number
  vehiclesInBay: number; lowPartsCount: number; totalCustomers: number; totalVehicles: number
}
type ChartPoint = { date: string; label: string; revenue: number; jobs: number; intake: number }
type CockpitVehicle = {
  id: string; customerId: string | null; plate: string; make: string; model: string; year: number | null; color: string | null
  fuelType: string; engineSize: string | null; mileage: number | null; vin: string | null
  customerName: string | null; jobCount: number; lastServiceSec: number | null; activeJobStatus: string | null
}
type CockpitJob = {
  id: string; number: string; vehicleId: string; customerId: string | null; status: string; stage: string; priority: string
  description: string | null; diagnosis: string | null; bayNumber: string | null
  mechanicName: string | null; checkinAt: string; invoiceId: string | null
  plate: string; make: string; model: string; customerName: string | null; total: number
}
type AbosSummary = {
  openInvoicesCount: number
  openReceivable: number
  completedUnbilledCount: number
  activeWipValue: number
  lowParts: { id: string; name: string; quantity: number; minStock: number; unit: string }[]
}

const DEFAULT_VEHICLES_PER_PAGE = 5
const RECENT_JOBS_PER_PAGE = 2
const DEFAULT_QUEUE_PER_PAGE = 3

function fmtDateShort(sec: number | null) {
  if (!sec) return "No visits"
  return new Date(sec * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" })
}

function fmtIsoShort(iso: string | null) {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

function tintForVehicle(color: string | null): string {
  const c = (color ?? "").toLowerCase()
  if (c.includes("red") || c.includes("burgundy")) return "#dc2626"
  if (c.includes("blue") || c.includes("navy")) return "#2563eb"
  if (c.includes("green")) return "#3f434b"
  if (c.includes("black") || c.includes("dark") || c.includes("charcoal")) return "#334155"
  if (c.includes("silver") || c.includes("grey") || c.includes("gray")) return "#64748b"
  if (c.includes("gold") || c.includes("beige") || c.includes("yellow")) return "#d97706"
  return "#2563eb"
}

function VehicleSideVector({ tint, large }: { tint: string; large?: boolean }) {
  return (
    <svg
      viewBox="0 0 340 124"
      width={large ? 360 : 120}
      height={large ? 132 : 44}
      aria-hidden="true"
      style={{ maxWidth: "100%", height: "auto" }}
    >
      <defs>
        <linearGradient id={`carBody-${tint.replace("#", "")}-${large ? "lg" : "sm"}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={tint} stopOpacity="0.92" />
          <stop offset="100%" stopColor={tint} stopOpacity="0.62" />
        </linearGradient>
      </defs>
      {/* Ground shadow */}
      <ellipse cx="170" cy="108" rx="134" ry="8" fill="currentColor" opacity="0.1" />
      {/* Chassis silhouette */}
      <path
        d="M36 86 C32 86 28 82 28 77 L30 64 C32 58 40 53 56 50 L102 31 C116 25 138 22 168 22 L220 22 C245 22 268 35 286 49 L307 53 C315 55 318 62 318 71 L317 79 C316 84 311 86 304 86 L284 86 A26 26 0 0 0 232 86 L108 86 A26 26 0 0 0 56 86 Z"
        fill={`url(#carBody-${tint.replace("#", "")}-${large ? "lg" : "sm"})`}
      />
      {/* Cabin glass */}
      <path
        d="M108 48 L122 31 C134 28 152 27 174 27 L212 27 C232 27 252 36 266 48 Z"
        fill="#e2e8f0"
        opacity="0.88"
      />
      {/* B-pillar */}
      <rect x="176" y="27" width="7" height="21" rx="2" fill={tint} opacity="0.85" />
      {/* Headlight & Tail lamp */}
      <path d="M32 62 L44 59 L42 68 L30 68 Z" fill="#fef3c7" opacity="0.92" />
      <path d="M304 60 L316 62 L315 69 L302 68 Z" fill="#fca5a5" opacity="0.9" />
      {/* Wheels */}
      <circle cx="82" cy="86" r="22" fill="#0f172a" />
      <circle cx="82" cy="86" r="13" fill="#cbd5e1" />
      <circle cx="82" cy="86" r="5" fill="#475569" />
      <circle cx="258" cy="86" r="22" fill="#0f172a" />
      <circle cx="258" cy="86" r="13" fill="#cbd5e1" />
      <circle cx="258" cy="86" r="5" fill="#475569" />
    </svg>
  )
}

export function GmsDashboard({
  currency,
  role,
  initialStats,
  weeklyChart,
  vehicles,
  jobCards,
  abos,
}: {
  currency: string
  role: string
  initialStats: Stats | null
  weeklyChart: ChartPoint[]
  vehicles: CockpitVehicle[]
  jobCards: CockpitJob[]
  abos: AbosSummary
}) {
  const [now, setNow] = useState(new Date())
  const [viewMode, setViewMode] = useState<"cockpit" | "cctv">("cockpit")
  const [locations, setLocations] = useState<Location[]>([])
  const [activeLocId, setActiveLocId] = useState<string | null>(null)
  const [locOpen, setLocOpen] = useState(false)
  const locRef = useRef<HTMLDivElement>(null)

  const [stats, setStats] = useState<Stats | null>(initialStats)
  const [search, setSearch] = useState("")
  const [fleetFilter, setFleetFilter] = useState<"all" | "in_workshop" | "with_history">("all")
  const [page, setPage] = useState(1)
  const [fleetPageSize, setFleetPageSize] = useState(DEFAULT_VEHICLES_PER_PAGE)
  const [recentPage, setRecentPage] = useState(1)
  const [queuePage, setQueuePage] = useState(1)
  const [queuePageSize, setQueuePageSize] = useState(DEFAULT_QUEUE_PER_PAGE)
  const [opsTab, setOpsTab] = useState<"queue" | "alerts">("queue")
  const fleetListRef = useRef<HTMLDivElement>(null)
  const queueListRef = useRef<HTMLDivElement>(null)
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(() => {
    const activeFirst = vehicles.find((v) => v.activeJobStatus)
    return activeFirst?.id ?? vehicles[0]?.id ?? ""
  })

  useEffect(() => {
    const measureFleet = () => {
      const h = fleetListRef.current?.clientHeight ?? 0
      if (h > 0) setFleetPageSize(Math.max(3, Math.floor((h + 7) / 69)))
    }
    const measureQueue = () => {
      const h = queueListRef.current?.clientHeight ?? 0
      if (h > 0) setQueuePageSize(Math.max(1, Math.floor((h - 4) / 54)))
    }
    measureFleet()
    measureQueue()
    const ro = new ResizeObserver(() => { measureFleet(); measureQueue() })
    if (fleetListRef.current) ro.observe(fleetListRef.current)
    if (queueListRef.current) ro.observe(queueListRef.current)
    window.addEventListener("resize", measureFleet)
    window.addEventListener("resize", measureQueue)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", measureFleet)
      window.removeEventListener("resize", measureQueue)
    }
  }, [opsTab])

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (locRef.current && !locRef.current.contains(e.target as Node)) setLocOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  useEffect(() => {
    fetch("/api/locations")
      .then((r) => (r.ok ? r.json() : []))
      .then((raw: unknown) => {
        const data: Location[] = Array.isArray(raw) ? raw : []
        setLocations(data)
        const saved = typeof window !== "undefined" ? localStorage.getItem("gereji-active-location") : null
        const valid = data.find((l) => l.id === saved)
        if (valid) setActiveLocId(saved)
        else if (data.length === 1) setActiveLocId(data[0].id)
      })
      .catch(() => {})
  }, [])

  const fetchStats = useCallback(async () => {
    try {
      const qs = activeLocId ? `?locationId=${activeLocId}` : ""
      const res = await fetch(`/api/gms/stats${qs}`)
      if (res.ok) setStats((await res.json()) as Stats)
    } catch {
      /* keep initial stats */
    }
  }, [activeLocId])

  useEffect(() => {
    const initial = setTimeout(() => {
      void fetchStats()
    }, 0)
    const t = setInterval(() => {
      void fetchStats()
    }, 30_000)
    return () => {
      clearTimeout(initial)
      clearInterval(t)
    }
  }, [fetchStats])

  function switchLocation(id: string | null) {
    setActiveLocId(id)
    if (id) localStorage.setItem("gereji-active-location", id)
    else localStorage.removeItem("gereji-active-location")
    setLocOpen(false)
  }

  const activeLoc = locations.find((l) => l.id === activeLocId)
  const isAdmin = ["owner", "super_admin", "admin"].includes(role)
  const timeStr = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })

  // Filtered & paginated vehicles (no endless scrolling)
  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase()
    return vehicles.filter((v) => {
      if (fleetFilter === "in_workshop" && !v.activeJobStatus) return false
      if (fleetFilter === "with_history" && v.jobCount === 0) return false
      if (!q) return true
      return (
        v.plate.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        v.model.toLowerCase().includes(q) ||
        (v.customerName ?? "").toLowerCase().includes(q)
      )
    })
  }, [vehicles, search, fleetFilter])

  const totalPages = Math.max(1, Math.ceil(filteredVehicles.length / fleetPageSize))
  const safePage = Math.min(page, totalPages)
  const pagedVehicles = filteredVehicles.slice((safePage - 1) * fleetPageSize, safePage * fleetPageSize)

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? filteredVehicles[0] ?? vehicles[0] ?? null,
    [vehicles, filteredVehicles, selectedVehicleId]
  )

  const vehicleJobs = useMemo(
    () => (selectedVehicle ? jobCards.filter((j) => j.vehicleId === selectedVehicle.id) : []),
    [jobCards, selectedVehicle]
  )
  const recentTotalPages = Math.max(1, Math.ceil(vehicleJobs.length / RECENT_JOBS_PER_PAGE))
  const safeRecentPage = Math.min(recentPage, recentTotalPages)
  const pagedVehicleJobs = vehicleJobs.slice((safeRecentPage - 1) * RECENT_JOBS_PER_PAGE, safeRecentPage * RECENT_JOBS_PER_PAGE)

  const activeVehicleJob = useMemo(
    () => vehicleJobs.find((j) => j.stage !== "delivered" && j.stage !== "cancelled") ?? vehicleJobs[0] ?? null,
    [vehicleJobs]
  )

  const openQueue = useMemo(
    () => jobCards.filter((j) => j.stage !== "delivered" && j.stage !== "cancelled"),
    [jobCards]
  )
  const queueTotalPages = Math.max(1, Math.ceil(openQueue.length / queuePageSize))
  const safeQueuePage = Math.min(queuePage, queueTotalPages)
  const serviceQueue = openQueue.slice((safeQueuePage - 1) * queuePageSize, safeQueuePage * queuePageSize)

  const weeklyJobsCount = weeklyChart.reduce((s, d) => s + d.jobs, 0)
  const weeklyRevenue = weeklyChart.reduce((s, d) => s + d.revenue, 0)
  const maxWeekVal = Math.max(1, ...weeklyChart.map((d) => d.jobs || d.intake || 0))

  const totalVeh = Math.max(1, stats?.totalVehicles ?? vehicles.length)
  const inBay = stats?.vehiclesInBay ?? 0
  const utilizationSegs = Math.min(24, Math.round((inBay / totalVeh) * 24))

  return (
    <main className={`gms-wrap gmsc-shell${viewMode === "cctv" ? " is-cctv" : ""}`}>
      {/* ── Top Control & Navigation Bar ────────────────────────────────── */}
      <header className="gmsc-topbar">
        <div className="gmsc-top-left">
          <div className="gms-loc-wrap" ref={locRef}>
            <button
              type="button"
              className="gms-loc-btn"
              onClick={() => setLocOpen((o) => !o)}
              aria-expanded={locOpen}
            >
              <MapPin size={14} />
              <span>{activeLoc ? activeLoc.name : "All locations"}</span>
              <ChevronDown size={13} />
            </button>
            {locOpen && (
              <div className="gms-loc-menu" role="menu">
                <button
                  type="button"
                  className={`gms-loc-opt${!activeLocId ? " is-active" : ""}`}
                  onClick={() => switchLocation(null)}
                >
                  <Building2Dot />
                  <span>All Locations</span>
                </button>
                {locations.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    className={`gms-loc-opt${activeLocId === loc.id ? " is-active" : ""}`}
                    onClick={() => switchLocation(loc.id)}
                  >
                    <MapPin size={14} />
                    <span>{loc.name}</span>
                  </button>
                ))}
                {isAdmin && (
                  <Link href="/dashboard/settings/locations" className="gms-loc-manage">
                    <Settings size={13} /> Manage branches
                  </Link>
                )}
              </div>
            )}
          </div>

          <span className="gmsc-clock-pill">
            <span className="gmsc-live-dot" aria-hidden="true" />
            <span suppressHydrationWarning>{timeStr}</span>
          </span>

          <div className="gmsc-mode-pills" role="tablist" aria-label="Workshop view mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "cockpit"}
              className={`gmsc-mode-btn${viewMode === "cockpit" ? " is-active" : ""}`}
              onClick={() => setViewMode("cockpit")}
            >
              <Wrench size={14} /> Cockpit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "cctv"}
              className={`gmsc-mode-btn${viewMode === "cctv" ? " is-active" : ""}`}
              onClick={() => setViewMode("cctv")}
            >
              <Video size={14} /> Live CCTV (3)
            </button>
          </div>
        </div>

        <div className="gmsc-top-right">
          <Link href="/dashboard/jobcards" className="g-btn g-btn-outline g-btn-sm">
            <Kanban size={14} /> Job cards
          </Link>
          <Link href="/dashboard/yard" className="g-btn g-btn-outline g-btn-sm">
            <Car size={14} /> Yard &amp; Wash
          </Link>
          <Link href="/dashboard/customers" className="g-btn g-btn-outline g-btn-sm">
            <Users size={14} /> Customers
          </Link>
          <Link href="/dashboard/invoices" className="g-btn g-btn-outline g-btn-sm">
            <Receipt size={14} /> Invoices
          </Link>
          <Link href="/dashboard/jobcards/new" className="g-btn g-btn-primary g-btn-sm">
            <Plus size={14} /> New Job Card
          </Link>
        </div>
      </header>

      {viewMode === "cctv" ? (
        <div className="gmsc-card gmsc-cctv-card">
          <CctvRail />
        </div>
      ) : (
        /* ── Carline 3-Column Cockpit + ABOS Control Tower ─────────────── */
        <div className="gmsc-grid">
          {/* ══ COLUMN 1: YOUR FLEET (Paginated) ═══════════════════════════ */}
          <section className="gmsc-card gmsc-fleet-card" aria-label="Workshop fleet">
            <div className="gmsc-fleet-head">
              <h2 className="gmsc-col-title">Your fleet</h2>
              <span className="gmsc-count-muted">{filteredVehicles.length} vehicles</span>
            </div>

            <div className="gmsc-search-wrap">
              <Search size={14} className="gmsc-search-ic" aria-hidden="true" />
              <input
                type="search"
                className="gmsc-search-input"
                placeholder="Search plate, model, owner..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
              />
            </div>

            <div className="gmsc-filter-chips">
              <button
                type="button"
                className={`gmsc-chip${fleetFilter === "all" ? " is-active" : ""}`}
                onClick={() => { setFleetFilter("all"); setPage(1) }}
              >
                All ({vehicles.length})
              </button>
              <button
                type="button"
                className={`gmsc-chip${fleetFilter === "in_workshop" ? " is-active" : ""}`}
                onClick={() => { setFleetFilter("in_workshop"); setPage(1) }}
              >
                In workshop ({vehicles.filter((v) => v.activeJobStatus).length})
              </button>
              <button
                type="button"
                className={`gmsc-chip${fleetFilter === "with_history" ? " is-active" : ""}`}
                onClick={() => { setFleetFilter("with_history"); setPage(1) }}
              >
                Repeat
              </button>
            </div>

            <div ref={fleetListRef} className="gmsc-fleet-list">
              {pagedVehicles.length === 0 ? (
                <div className="g-empty" style={{ padding: "20px 10px" }}>
                  <div className="g-empty-title">No matching vehicles</div>
                  <p className="g-td-muted" style={{ fontSize: 12 }}>Clear search or register a vehicle.</p>
                  <Link href="/dashboard/vehicles/new" className="g-btn g-btn-primary g-btn-sm" style={{ marginTop: 8 }}>
                    <Plus size={13} /> Add Vehicle
                  </Link>
                </div>
              ) : (
                pagedVehicles.map((v) => {
                  const selected = selectedVehicle?.id === v.id
                  const tint = tintForVehicle(v.color)
                  return (
                    <div
                      key={v.id}
                      className={`gmsc-vehicle-item${selected ? " is-selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="gmsc-vi-hit"
                        onClick={() => { setSelectedVehicleId(v.id); setRecentPage(1) }}
                        aria-pressed={selected}
                        aria-label={`Select ${v.plate}`}
                      />
                      <div className="gmsc-vi-thumb-sm">
                        <VehicleSideVector tint={tint} />
                      </div>
                      <div className="gmsc-vi-content">
                        <div className="gmsc-vi-top">
                          <span className="gmsc-vi-name">
                            {[v.make, v.model].filter(Boolean).join(" ") || v.plate}
                          </span>
                          {v.activeJobStatus && (
                            <span className="gmsc-status-pill" style={{ height: 18, padding: "0 6px", fontSize: 10 }}>
                              Active
                            </span>
                          )}
                        </div>
                        <div className="gmsc-vi-meta">
                          <Link href={`/dashboard/vehicles/${v.id}`} className="gmsc-inline-link">{v.plate}</Link>
                          {" · "}{v.fuelType}{v.mileage !== null ? ` · ${v.mileage.toLocaleString()} km` : ""}
                        </div>
                        <div className="gmsc-vi-meta">
                          Owner:{" "}
                          {v.customerId && v.customerName ? (
                            <Link href={`/dashboard/customers/${v.customerId}`} className="gmsc-inline-link">{v.customerName}</Link>
                          ) : (
                            v.customerName ?? "Walk-in"
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <div className="gmsc-pager">
              <span>
                {filteredVehicles.length === 0
                  ? "0 vehicles"
                  : `${(safePage - 1) * fleetPageSize + 1}–${Math.min(safePage * fleetPageSize, filteredVehicles.length)} of ${filteredVehicles.length}`}
              </span>
              {totalPages > 1 && (
                <div className="gmsc-pager-btns">
                  <button
                    type="button"
                    className="gmsc-icon-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous fleet page"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="gmsc-icon-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next fleet page"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* ══ COLUMN 2: VEHICLE SPOTLIGHT & WORKSHOP STAGE ═══════════════ */}
          <section className="gmsc-card gmsc-stage-card" aria-label="Selected vehicle telemetry">
            {selectedVehicle ? (
              <>
                <div className="gmsc-stage-head">
                  <div>
                    <h1 className="gmsc-stage-title">
                      <Link href={`/dashboard/vehicles/${selectedVehicle.id}`} className="gmsc-stage-link">
                        {[selectedVehicle.make, selectedVehicle.model, selectedVehicle.year].filter(Boolean).join(" ") || selectedVehicle.plate}
                      </Link>
                    </h1>
                    <p className="gmsc-stage-sub">
                      <Link href={`/dashboard/vehicles/${selectedVehicle.id}`} className="gmsc-inline-link">{selectedVehicle.plate}</Link>
                      {selectedVehicle.customerName && (
                        <>
                          {" · "}
                          {selectedVehicle.customerId ? (
                            <Link href={`/dashboard/customers/${selectedVehicle.customerId}`} className="gmsc-inline-link">
                              {selectedVehicle.customerName}
                            </Link>
                          ) : selectedVehicle.customerName}
                        </>
                      )}
                      {activeVehicleJob?.bayNumber ? ` · Bay ${activeVehicleJob.bayNumber}` : ""}
                    </p>
                  </div>
                  <div className="gmsc-stage-actions">
                    <span className={`gmsc-status-pill${selectedVehicle.activeJobStatus ? "" : " is-idle"}`}>
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: selectedVehicle.activeJobStatus ? "#3f434b" : "currentColor",
                        }}
                      />
                      {selectedVehicle.activeJobStatus ? selectedVehicle.activeJobStatus : "Ready / Idle"}
                    </span>
                    <Link
                      href={`/dashboard/vehicles/${selectedVehicle.id}`}
                      className="g-btn g-btn-outline g-btn-sm"
                    >
                      Profile <ArrowUpRight size={13} />
                    </Link>
                    <Link
                      href={`/dashboard/jobcards/new?vehicleId=${selectedVehicle.id}`}
                      className="g-btn g-btn-primary g-btn-sm"
                    >
                      <Plus size={13} /> Job Card
                    </Link>
                  </div>
                </div>

                {/* Hero Vehicle Visual Stage + Live Diagnosis Callout */}
                <div className="gmsc-hero-stage">
                  <VehicleSideVector tint={tintForVehicle(selectedVehicle.color)} large />

                  {activeVehicleJob ? (
                    <Link
                      href={`/dashboard/jobcards/${activeVehicleJob.id}`}
                      className="gmsc-callout"
                      style={{ textDecoration: "none" }}
                    >
                      <div className="gmsc-callout-title">
                        {activeVehicleJob.number} — {activeVehicleJob.diagnosis || activeVehicleJob.description || "Inspection in progress"}
                      </div>
                      <div className="gmsc-callout-sub">
                        {activeVehicleJob.mechanicName ? `Tech: ${activeVehicleJob.mechanicName} · ` : ""}
                        Est. {formatCurrency(activeVehicleJob.total, currency)}
                      </div>
                    </Link>
                  ) : (
                    <div className="gmsc-callout">
                      <div className="gmsc-callout-title">No open job card</div>
                      <div className="gmsc-callout-sub">Vehicle is clear for intake or wash booking.</div>
                    </div>
                  )}
                </div>

                {/* Primary Big Telemetry */}
                <div className="gmsc-big-metrics">
                  <div>
                    <div className="gmsc-big-metric-val">
                      {selectedVehicle.mileage !== null ? `${selectedVehicle.mileage.toLocaleString()} km` : "—"}
                    </div>
                    <div className="gmsc-big-metric-label">Odometer reading</div>
                  </div>
                  <div>
                    <div className="gmsc-big-metric-val">{selectedVehicle.jobCount}</div>
                    <div className="gmsc-big-metric-label">Workshop visits</div>
                  </div>
                  <div>
                    <div className="gmsc-big-metric-val">
                      {activeVehicleJob ? formatCurrency(activeVehicleJob.total, currency) : formatCurrency(0, currency)}
                    </div>
                    <div className="gmsc-big-metric-label">Latest job value</div>
                  </div>
                </div>

                {/* Spec Strip */}
                <div className="gmsc-spec-strip">
                  <div className="gmsc-spec-item">
                    <Fuel size={14} />
                    <span>{selectedVehicle.fuelType} · {selectedVehicle.engineSize || "Std Engine"}</span>
                  </div>
                  <div className="gmsc-spec-item">
                    <Calendar size={14} />
                    <span>Last visit · {fmtDateShort(selectedVehicle.lastServiceSec)}</span>
                  </div>
                  <div className="gmsc-spec-item">
                    <Gauge size={14} />
                    <span>VIN · {selectedVehicle.vin || "Not recorded"}</span>
                  </div>
                </div>

                {/* Service & Job History for Selected Vehicle (Paginated) */}
                <div className="gmsc-stage-history">
                  <div className="gmsc-subhead" style={{ marginBottom: 6 }}>
                    <span>Recent service cards for {selectedVehicle.plate} ({vehicleJobs.length})</span>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {recentTotalPages > 1 && (
                        <>
                          <button
                            type="button"
                            className="gmsc-icon-btn"
                            disabled={safeRecentPage <= 1}
                            onClick={() => setRecentPage((p) => Math.max(1, p - 1))}
                            aria-label="Previous service cards page"
                          >
                            <ChevronLeft size={13} />
                          </button>
                          <span className="gmsc-count-muted">{safeRecentPage}/{recentTotalPages}</span>
                          <button
                            type="button"
                            className="gmsc-icon-btn"
                            disabled={safeRecentPage >= recentTotalPages}
                            onClick={() => setRecentPage((p) => Math.min(recentTotalPages, p + 1))}
                            aria-label="Next service cards page"
                          >
                            <ChevronRight size={13} />
                          </button>
                        </>
                      )}
                      <Link href={`/dashboard/vehicles/${selectedVehicle.id}`} className="gmsc-subhead-link">
                        Full history
                      </Link>
                    </div>
                  </div>
                  {vehicleJobs.length === 0 ? (
                    <p className="g-td-muted" style={{ fontSize: 12.5, margin: 0 }}>
                      No job cards recorded for this vehicle yet.
                    </p>
                  ) : (
                    <div className="gmsc-mini-table">
                      {pagedVehicleJobs.map((j) => (
                        <div key={j.id} className="gmsc-mini-row">
                          <div style={{ minWidth: 0 }}>
                            <Link href={`/dashboard/jobcards/${j.id}`} className="gmsc-mini-row-title gmsc-inline-link">
                              {j.number} · {j.description || "General service"}
                            </Link>
                            <div className="gmsc-mini-row-sub">
                              {j.mechanicName ? (
                                <><Link href="/dashboard/team" className="gmsc-inline-link">{j.mechanicName}</Link>{" · "}</>
                              ) : null}
                              {j.status}
                              {j.invoiceId && (
                                <>
                                  {" · "}
                                  <Link href={`/dashboard/invoices/${j.invoiceId}`} className="gmsc-subhead-link">Invoice</Link>
                                </>
                              )}
                            </div>
                          </div>
                          <span className="gmsc-mini-row-sub">{fmtIsoShort(j.checkinAt)}</span>
                          <Link href={`/dashboard/jobcards/${j.id}`} style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "inherit", textDecoration: "none" }}>
                            {formatCurrency(j.total, currency)}
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="g-empty" style={{ padding: "60px 20px" }}>
                <Car size={32} />
                <div className="g-empty-title">No vehicles registered yet</div>
                <p className="g-td-muted">Add your first customer vehicle to monitor bays, service history, and revenue protection here.</p>
                <Link href="/dashboard/vehicles/new" className="g-btn g-btn-primary">
                  <Plus size={15} /> Register Vehicle
                </Link>
              </div>
            )}
          </section>

          {/* ══ COLUMN 3: OPERATIONS & ABOS CONTROL TOWER (Viewport-Fitted) ═══ */}
          <aside className="gmsc-right-col" aria-label="Workshop metrics and ABOS controls">
            {/* 1. Pulse & Utilization Combined Card */}
            <div className="gmsc-card gmsc-compact-card">
              <div className="gmsc-fleet-head">
                <h3 className="gmsc-panel-title">Workshop this week</h3>
                <Link href="/dashboard/invoices" className="gmsc-subhead-link">{formatCurrency(weeklyRevenue, currency)}</Link>
              </div>
              <div className="gmsc-week-figure">
                <span className="gmsc-week-big">{weeklyJobsCount} jobs</span>
                <span className="gmsc-count-muted">last 7 days</span>
              </div>
              <div className="gmsc-week-bars" aria-label="7 day job activity">
                {(weeklyChart.length > 0 ? weeklyChart : Array.from({ length: 7 }, (_, i) => ({ date: `${i}`, label: "—", revenue: 0, jobs: 0, intake: 0 }))).map((pt, idx) => {
                  const val = pt.jobs || pt.intake
                  const pct = Math.max(12, Math.round((val / maxWeekVal) * 100))
                  const isPeak = val > 0 && val === maxWeekVal
                  return (
                    <div key={pt.date || idx} className="gmsc-week-col" title={`${pt.label}: ${pt.jobs} jobs · ${formatCurrency(pt.revenue, currency)}`}>
                      <div className="gmsc-week-track">
                        <div className={`gmsc-week-bar${isPeak ? " is-peak" : ""}`} style={{ height: `${pct}%` }} />
                      </div>
                      <span className="gmsc-week-lbl">{pt.label.split(" ")[0]}</span>
                    </div>
                  )
                })}
              </div>

              <div className="gmsc-card-divider" />

              <div className="gmsc-fleet-head">
                <h3 className="gmsc-panel-title">Bay utilization · {inBay}/{stats?.totalVehicles ?? vehicles.length}</h3>
                <Link href="/dashboard/yard" className="gmsc-subhead-link">Yard &amp; Bays</Link>
              </div>
              <div className="gmsc-seg-bar" aria-hidden="true">
                {Array.from({ length: 24 }, (_, idx) => (
                  <span key={idx} className={`gmsc-seg${idx < utilizationSegs ? " is-on" : ""}`} />
                ))}
              </div>
            </div>

            {/* 2. ABOS Revenue Protection */}
            <div className="gmsc-card gmsc-compact-card">
              <div className="gmsc-fleet-head">
                <h3 className="gmsc-panel-title">Revenue protection</h3>
                <ShieldAlert size={14} color={abos.completedUnbilledCount > 0 ? "#d97706" : "#3f434b"} />
              </div>
              <div className="gmsc-week-figure" style={{ marginTop: 2 }}>
                <Link href="/dashboard/invoices" className="gmsc-week-big gmsc-stage-link" style={{ fontSize: 19 }}>
                  {formatCurrency(abos.openReceivable, currency)}
                </Link>
                <span className="gmsc-count-muted">open invoices</span>
              </div>
              <div className="gmsc-ledger-rows">
                <Link href="/dashboard/jobcards?status=completed" className="gmsc-ledger-row">
                  <span>Completed w/o invoice</span>
                  <strong style={{ color: abos.completedUnbilledCount > 0 ? "#d97706" : undefined }}>
                    {abos.completedUnbilledCount}
                  </strong>
                </Link>
                <Link href="/dashboard/invoices" className="gmsc-ledger-row">
                  <span>Unpaid / partial invoices</span>
                  <strong>{abos.openInvoicesCount}</strong>
                </Link>
                <Link href="/dashboard/jobcards" className="gmsc-ledger-row">
                  <span>Active WIP value</span>
                  <strong>{formatCurrency(abos.activeWipValue, currency)}</strong>
                </Link>
              </div>
            </div>

            {/* 3. Tabbed & Paginated Live Operations (Queue | Alerts) */}
            <div className="gmsc-card gmsc-ops-card">
              <div className="gmsc-subhead">
                <div className="gmsc-filter-chips" role="tablist" aria-label="Operations view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={opsTab === "queue"}
                    className={`gmsc-chip${opsTab === "queue" ? " is-active" : ""}`}
                    onClick={() => setOpsTab("queue")}
                  >
                    Queue ({openQueue.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={opsTab === "alerts"}
                    className={`gmsc-chip${opsTab === "alerts" ? " is-active" : ""}`}
                    onClick={() => setOpsTab("alerts")}
                  >
                    Alerts ({(stats?.overdueJobs ?? 0) + (stats?.lowPartsCount ?? 0)})
                  </button>
                </div>
                <Link href={opsTab === "queue" ? "/dashboard/jobcards" : "/dashboard/reminders"} className="gmsc-subhead-link">
                  View all
                </Link>
              </div>

              {opsTab === "queue" ? (
                <>
                  <div ref={queueListRef} className="gmsc-queue-list">
                    {serviceQueue.length === 0 ? (
                      <p className="g-td-muted" style={{ fontSize: 12, margin: 0 }}>Queue is clear.</p>
                    ) : (
                      serviceQueue.map((j) => (
                        <div key={j.id} className={`gmsc-queue-item${j.priority === "urgent" ? " is-urgent" : ""}`}>
                          <Link href={`/dashboard/jobcards/${j.id}`} className="gmsc-queue-item-title gmsc-inline-link">
                            {j.number} · {j.description || "General service"}
                          </Link>
                          <div className="gmsc-queue-item-meta">
                            <span>
                              <Link href={`/dashboard/vehicles/${j.vehicleId}`} className="gmsc-inline-link">{j.plate || "Vehicle"}</Link>
                              {j.customerId && j.customerName ? (
                                <> · <Link href={`/dashboard/customers/${j.customerId}`} className="gmsc-inline-link">{j.customerName}</Link></>
                              ) : j.customerName ? ` · ${j.customerName}` : ""}
                            </span>
                            <span>{fmtIsoShort(j.checkinAt)}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  {queueTotalPages > 1 && (
                    <div className="gmsc-pager" style={{ marginTop: "auto" }}>
                      <span>{safeQueuePage}/{queueTotalPages}</span>
                      <div className="gmsc-pager-btns">
                        <button type="button" className="gmsc-icon-btn" disabled={safeQueuePage <= 1} onClick={() => setQueuePage(p => Math.max(1, p - 1))} aria-label="Previous queue page">
                          <ChevronLeft size={13} />
                        </button>
                        <button type="button" className="gmsc-icon-btn" disabled={safeQueuePage >= queueTotalPages} onClick={() => setQueuePage(p => Math.min(queueTotalPages, p + 1))} aria-label="Next queue page">
                          <ChevronRight size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ display: "grid", gap: 4 }}>
                  <Link href="/dashboard/jobcards?status=pending" className="gmsc-alert-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <Clock size={14} /> Overdue job cards
                    </span>
                    <span className={`gmsc-alert-badge${(stats?.overdueJobs ?? 0) > 0 ? " is-hot" : ""}`}>
                      {stats?.overdueJobs ?? 0}
                    </span>
                  </Link>
                  <Link href="/dashboard/parts" className="gmsc-alert-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <Package size={14} /> Low stock parts
                    </span>
                    <span className={`gmsc-alert-badge${(stats?.lowPartsCount ?? 0) > 0 ? " is-hot" : ""}`}>
                      {stats?.lowPartsCount ?? 0}
                    </span>
                  </Link>
                  <Link href="/dashboard/customers" className="gmsc-alert-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <AlertTriangle size={14} /> Pending intake queue
                    </span>
                    <span className="gmsc-alert-badge">{stats?.pendingJobs ?? 0}</span>
                  </Link>
                  {abos.lowParts.slice(0, 2).map((pt) => (
                    <Link key={pt.id} href={`/dashboard/parts`} className="gmsc-alert-row">
                      <span style={{ fontSize: 12, color: "var(--g-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        Part: {pt.name}
                      </span>
                      <span className="gmsc-alert-badge">{pt.quantity} {pt.unit}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  )
}

function Building2Dot() {
  return <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--vx-primary, var(--g-amber))", display: "inline-block" }} />
}
