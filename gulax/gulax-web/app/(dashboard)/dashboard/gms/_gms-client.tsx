"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import Link from "next/link"
import { Car, Plus, Wrench, AlertTriangle, Clock, Package, MapPin, ChevronDown, ChevronLeft, ChevronRight, Search, Gauge, Fuel, Settings, Video, ArrowUpRight, ShieldAlert, Calendar, Droplets, BarChart3 } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { CctvRail } from "./_cctv-rail"
import { STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { useModules } from "@/lib/module-context"
import { AddonButton, AddonSwitch } from "@/components/yard-addon/yard-addon"
import { IndustrySelect, IndustryTag } from "@/components/industry/industry-select"
import { UnitArt, UnitIcon } from "@/components/industry/unit-art"
import { useIndustry } from "@/lib/industry-context"
import { equipmentType, formatSpec } from "@/lib/equipment-types"
import { formatMeter, isRoadVehicle, unitMeter } from "@/lib/units"
import "./gms-cockpit.css"

type Location = { id: string; name: string; isDefault: boolean; address: string | null }
type Stats = {
  activeJobs: number; completedToday: number; pendingJobs: number; overdueJobs: number
  vehiclesInBay: number; lowPartsCount: number; totalCustomers: number; totalVehicles: number
}
type ChartPoint = { date: string; label: string; revenue: number; jobs: number; intake: number }
type CockpitVehicle = {
  id: string; customerId: string | null; plate: string; make: string; model: string; year: number | null; color: string | null
  fuelType: string; engineSize: string | null; vin: string | null
  industry: string; name: string | null; site: string | null; meterType: string | null; meter: number | null; specs: Record<string, unknown>
  href: string; newJobHref: string
  customerName: string | null; jobCount: number; lastServiceSec: number | null; activeJobStatus: string | null
}
type CockpitJob = {
  id: string; number: string; vehicleId: string; customerId: string | null; status: string; stage: string; priority: string
  description: string | null; diagnosis: string | null; bayNumber: string | null
  mechanicName: string | null; checkinAt: string; invoiceId: string | null
  plate: string; make: string; model: string; customerName: string | null; total: number; industry: string
}
type AbosSummary = {
  openInvoicesCount: number
  openReceivable: number
  completedUnbilledCount: number
  activeWipValue: number
  lowParts: { id: string; name: string; quantity: number; minStock: number; unit: string }[]
}

const DEFAULT_VEHICLES_PER_PAGE = 5
const DEFAULT_RECENT_PER_PAGE = 3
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

/** A job's stage in words; the list status stands in when the stage is unknown. */
function stageLabel(stage: string | null | undefined) {
  if (!stage) return "—"
  const words = stage.replace(/_/g, " ")
  return STAGE_LABEL[stage as HudumikaStage] ?? words.charAt(0).toUpperCase() + words.slice(1)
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

/** "Daikin FTKF50", else the name on its equipment record, else its plate or serial. */
const unitName = (v: CockpitVehicle) => [v.make, v.model].filter(Boolean).join(" ") || v.name || v.plate

/** Up to two facts worth knowing before touching it: fuel and engine for a car, capacity and refrigerant for an aircon. */
function unitFacts(v: CockpitVehicle): string {
  const specs = equipmentType(v.industry).specs.filter(f => f.kind !== "number" || f.unit).map(f => formatSpec(f, v.specs[f.key])).filter(x => x !== "—")
  if (specs.length) return specs.slice(0, 2).join(" · ")
  return isRoadVehicle(v.industry) ? [v.fuelType, v.engineSize].filter(Boolean).join(" · ") : "No specifications yet"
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
  const { words, active, industries } = useIndustry()
  const listIndustry = active ?? (industries.length === 1 ? industries[0].key : "cars")
  const addHref = isRoadVehicle(listIndustry) && listIndustry !== "trucks_trailers" ? "/dashboard/vehicles/new" : `/dashboard/assets/new?type=${listIndustry}`
  const [now, setNow] = useState(new Date())
  const [viewMode, setViewMode] = useState<"cockpit" | "fleet" | "week" | "cctv">("cockpit")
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
  const [recentPageSize, setRecentPageSize] = useState(DEFAULT_RECENT_PER_PAGE)
  const [queuePage, setQueuePage] = useState(1)
  const [queuePageSize, setQueuePageSize] = useState(DEFAULT_QUEUE_PER_PAGE)
  const [opsTab, setOpsTab] = useState<"queue" | "alerts">("queue")
  const fleetListRef = useRef<HTMLDivElement>(null)
  const queueListRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(() => {
    const activeFirst = vehicles.find((v) => v.activeJobStatus)
    return activeFirst?.id ?? vehicles[0]?.id ?? ""
  })

  useEffect(() => {
    const measureFleet = () => {
      const h = fleetListRef.current?.clientHeight ?? 0
      if (h > 0) setFleetPageSize(Math.max(3, Math.floor((h + 7) / 82)))
    }
    const measureQueue = () => {
      const h = queueListRef.current?.clientHeight ?? 0
      if (h > 0) setQueuePageSize(Math.max(1, Math.floor((h - 4) / 54)))
    }
    // Service cards get the room left under the picture, figures and spec strip.
    const measureRecent = () => {
      const h = stageRef.current?.clientHeight ?? 0
      if (h > 0) setRecentPageSize(Math.min(5, Math.max(1, Math.floor((h - 480) / 56))))
    }
    measureFleet()
    measureQueue()
    measureRecent()
    const ro = new ResizeObserver(() => { measureFleet(); measureQueue(); measureRecent() })
    if (stageRef.current) ro.observe(stageRef.current)
    if (fleetListRef.current) ro.observe(fleetListRef.current)
    if (queueListRef.current) ro.observe(queueListRef.current)
    window.addEventListener("resize", measureFleet)
    window.addEventListener("resize", measureQueue)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", measureFleet)
      window.removeEventListener("resize", measureQueue)
    }
  }, [opsTab, viewMode])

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
        const saved = typeof window !== "undefined" ? localStorage.getItem("gulax-active-location") : null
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
    if (id) localStorage.setItem("gulax-active-location", id)
    else localStorage.removeItem("gulax-active-location")
    setLocOpen(false)
  }

  const activeLoc = locations.find((l) => l.id === activeLocId)
  const modules = useModules()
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
        (v.customerName ?? "").toLowerCase().includes(q) ||
        (v.name ?? "").toLowerCase().includes(q) ||
        (v.site ?? "").toLowerCase().includes(q)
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
  const recentTotalPages = Math.max(1, Math.ceil(vehicleJobs.length / recentPageSize))
  const safeRecentPage = Math.min(recentPage, recentTotalPages)
  const pagedVehicleJobs = vehicleJobs.slice((safeRecentPage - 1) * recentPageSize, safeRecentPage * recentPageSize)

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

  const weeklyJobsCount = weeklyChart.reduce((s, d) => s + d.intake, 0)
  const weeklyRevenue = weeklyChart.reduce((s, d) => s + d.revenue, 0)
  const maxWeekVal = Math.max(1, ...weeklyChart.map((d) => d.intake))

  const totalVeh = Math.max(1, stats?.totalVehicles ?? vehicles.length)
  const inBay = stats?.vehiclesInBay ?? 0
  const utilizationSegs = Math.min(24, Math.round((inBay / totalVeh) * 24))

  return (
    <main className={`gms-wrap gmsc-shell${viewMode === "cctv" ? " is-cctv" : ""}`} data-view={viewMode}>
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

          <IndustrySelect />

          <span className="gmsc-clock-pill">
            <span className="gmsc-live-dot" aria-hidden="true" />
            <span suppressHydrationWarning>{timeStr}</span>
          </span>

          <div className="gmsc-mode-pills" role="tablist" aria-label="Workshop view mode">
            {/* Vehicles and This week are columns on a wide screen, so their tabs only show where the columns don't fit. */}
            {([["fleet", words.Many, null, " is-phone"], ["cockpit", "Workshop", Wrench, ""], ["week", "This week", BarChart3, " is-narrow"], ["cctv", "Cameras", Video, ""]] as const).map(([v, l, Icon, cls]) => (
              <button key={v} type="button" role="tab" aria-selected={viewMode === v} className={`gmsc-mode-btn${cls}${viewMode === v ? " is-active" : ""}`} onClick={() => setViewMode(v)}>
                {Icon ? <Icon size={14} /> : <UnitIcon industry={listIndustry} size={14} />} {l}
              </button>
            ))}
          </div>
        </div>

        <div className="gmsc-top-right">
          {([["yard", "/dashboard/yard", "Yard & Parking", Car], ["wash", "/dashboard/yard/wash", "Wash Bays", Droplets]] as const).map(([key, href, label, Icon]) => (modules[key] || isAdmin) && (
            <span key={key} className="yad-pair">
              {modules[key] ? (
                <Link href={href} className="g-btn g-btn-outline g-btn-sm"><Icon size={14} /> {label}</Link>
              ) : (
                <AddonButton addon={key} className="g-btn g-btn-outline g-btn-sm"><Icon size={14} /> {label} <span className="yad-off-tag">Off</span></AddonButton>
              )}
              {isAdmin && <AddonSwitch addon={key} on={modules[key]} />}
            </span>
          ))}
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
          <section className="gmsc-card gmsc-fleet-card" aria-label={words.Many}>
            <div className="gmsc-fleet-head">
              <h2 className="gmsc-col-title">{words.Many}</h2>
              <span className="gmsc-count-muted">{filteredVehicles.length}</span>
            </div>

            <div className="gmsc-search-wrap">
              <Search size={14} className="gmsc-search-ic" aria-hidden="true" />
              <input
                type="search"
                className="gmsc-search-input"
                placeholder={words.search}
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
                  <div className="g-empty-title">No matching {words.many}</div>
                  <p className="g-td-muted" style={{ fontSize: 12 }}>Clear the search or register a new {words.one}.</p>
                  <Link href={addHref} className="g-btn g-btn-primary g-btn-sm" style={{ marginTop: 8 }}>
                    <Plus size={13} /> Add {words.one}
                  </Link>
                </div>
              ) : (
                pagedVehicles.map((v) => {
                  const selected = selectedVehicle?.id === v.id
                  const tint = isRoadVehicle(v.industry) ? tintForVehicle(v.color) : "#475569"
                  return (
                    <div
                      key={v.id}
                      className={`gmsc-vehicle-item${selected ? " is-selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="gmsc-vi-hit"
                        onClick={() => { setSelectedVehicleId(v.id); setRecentPage(1); setViewMode("cockpit") }}
                        aria-pressed={selected}
                        aria-label={`Select ${v.plate}`}
                      />
                      <div className="gmsc-vi-thumb-sm">
                        <UnitArt industry={v.industry} tint={tint} />
                      </div>
                      <div className="gmsc-vi-content">
                        <div className="gmsc-vi-top">
                          <span className="gmsc-vi-name">
                            {unitName(v)}
                          </span>
                          {v.activeJobStatus && (
                            <span className="gmsc-status-pill" style={{ height: 18, padding: "0 6px", fontSize: 10 }}>
                              Active
                            </span>
                          )}
                        </div>
                        <div className="gmsc-vi-meta">
                          <Link href={v.href} className="gmsc-inline-link">{v.plate}</Link>
                          {isRoadVehicle(v.industry) ? ` · ${v.fuelType}` : v.site ? ` · ${v.site}` : ""}{v.meter !== null ? ` · ${formatMeter(v.meter, v.industry, v.meterType)}` : ""}
                        </div>
                        <div className="gmsc-vi-meta">
                          Owner:{" "}
                          {v.customerId && v.customerName ? (
                            <Link href={`/dashboard/customers/${v.customerId}`} className="gmsc-inline-link">{v.customerName}</Link>
                          ) : (
                            v.customerName ?? (isRoadVehicle(v.industry) ? "Walk-in" : "Our own")
                          )}{" "}
                          <IndustryTag industry={v.industry} />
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
                  ? `0 ${words.many}`
                  : `${(safePage - 1) * fleetPageSize + 1}–${Math.min(safePage * fleetPageSize, filteredVehicles.length)} of ${filteredVehicles.length}`}
              </span>
              {totalPages > 1 && (
                <div className="gmsc-pager-btns">
                  <button
                    type="button"
                    className="gmsc-icon-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="gmsc-icon-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next page"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* ══ COLUMN 2: VEHICLE SPOTLIGHT & WORKSHOP STAGE ═══════════════ */}
          <section ref={stageRef} className="gmsc-card gmsc-stage-card" aria-label={`Selected ${words.one}`}>
            {selectedVehicle ? (
              <>
                <div className="gmsc-stage-head">
                  <div className="gmsc-stage-id">
                    <div className="gmsc-stage-name">
                      <h1 className="gmsc-stage-title">
                        <Link href={selectedVehicle.href} className="gmsc-stage-link">
                          {[unitName(selectedVehicle), selectedVehicle.year].filter(Boolean).join(" ")}
                        </Link>
                      </h1>
                      <span className="g-plate-pill gmsc-stage-plate">{selectedVehicle.plate}</span>
                    </div>
                    {(selectedVehicle.customerName || activeVehicleJob?.bayNumber) && (
                      <p className="gmsc-stage-sub">
                        {selectedVehicle.customerName && (selectedVehicle.customerId ? (
                          <Link href={`/dashboard/customers/${selectedVehicle.customerId}`} className="gmsc-inline-link">
                            {selectedVehicle.customerName}
                          </Link>
                        ) : selectedVehicle.customerName)}
                        {selectedVehicle.customerName && activeVehicleJob?.bayNumber ? " · " : ""}
                        {activeVehicleJob?.bayNumber ? `Bay ${activeVehicleJob.bayNumber}` : ""}
                      </p>
                    )}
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
                      {selectedVehicle.activeJobStatus ? stageLabel(activeVehicleJob?.stage ?? selectedVehicle.activeJobStatus) : "Ready / Idle"}
                    </span>
                    <Link
                      href={selectedVehicle.href}
                      className="g-btn g-btn-outline g-btn-sm"
                    >
                      Profile <ArrowUpRight size={13} />
                    </Link>
                    <Link
                      href={selectedVehicle.newJobHref}
                      className="g-btn g-btn-primary g-btn-sm"
                    >
                      <Plus size={13} /> Job Card
                    </Link>
                  </div>
                </div>

                {/* Hero Vehicle Visual Stage + Live Diagnosis Callout */}
                <div className="gmsc-hero-stage">
                  <UnitArt industry={selectedVehicle.industry} tint={isRoadVehicle(selectedVehicle.industry) ? tintForVehicle(selectedVehicle.color) : "#475569"} large />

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
                      <div className="gmsc-callout-sub">Nothing is open on it. Start a job card when it needs work.</div>
                    </div>
                  )}
                </div>

                {/* Primary Big Telemetry */}
                <div className="gmsc-big-metrics">
                  <div>
                    <div className="gmsc-big-metric-val">
                      {formatMeter(selectedVehicle.meter, selectedVehicle.industry, selectedVehicle.meterType)}
                    </div>
                    <div className="gmsc-big-metric-label">{unitMeter(selectedVehicle.industry, selectedVehicle.meterType).label}</div>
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
                    {isRoadVehicle(selectedVehicle.industry) ? <Fuel size={14} /> : <Settings size={14} />}
                    <span title={unitFacts(selectedVehicle)}>{unitFacts(selectedVehicle)}</span>
                  </div>
                  <div className="gmsc-spec-item">
                    <Calendar size={14} />
                    <span>Last visit · {fmtDateShort(selectedVehicle.lastServiceSec)}</span>
                  </div>
                  <div className="gmsc-spec-item">
                    {isRoadVehicle(selectedVehicle.industry) ? <Gauge size={14} /> : <MapPin size={14} />}
                    <span>{isRoadVehicle(selectedVehicle.industry) ? `VIN · ${selectedVehicle.vin || "Not recorded"}` : `${equipmentType(selectedVehicle.industry).locationLabel} · ${selectedVehicle.site || "Not recorded"}`}</span>
                  </div>
                </div>

                {/* Service & Job History for Selected Vehicle (Paginated) */}
                <div className="gmsc-stage-history">
                  <div className="gmsc-sc-head">
                    <h2 className="gmsc-sc-heading">Service cards <span className="gmsc-sc-count">{vehicleJobs.length}</span></h2>
                    <div className="gmsc-sc-tools">
                      {recentTotalPages > 1 && (
                        <>
                          <button
                            type="button"
                            className="gmsc-icon-btn"
                            disabled={safeRecentPage <= 1}
                            onClick={() => setRecentPage(Math.max(1, safeRecentPage - 1))}
                            aria-label="Previous service cards page"
                          >
                            <ChevronLeft size={13} />
                          </button>
                          <span className="gmsc-count-muted">{safeRecentPage}/{recentTotalPages}</span>
                          <button
                            type="button"
                            className="gmsc-icon-btn"
                            disabled={safeRecentPage >= recentTotalPages}
                            onClick={() => setRecentPage(Math.min(recentTotalPages, safeRecentPage + 1))}
                            aria-label="Next service cards page"
                          >
                            <ChevronRight size={13} />
                          </button>
                        </>
                      )}
                      <Link href={selectedVehicle.href} className="gmsc-subhead-link gmsc-sc-all">
                        Full history <ArrowUpRight size={13} />
                      </Link>
                    </div>
                  </div>
                  {vehicleJobs.length === 0 ? (
                    <div className="gmsc-sc-empty">
                      <Wrench size={16} aria-hidden="true" />
                      <span>No service cards here yet.</span>
                    </div>
                  ) : (
                    <div className="gmsc-sc-table" role="table" aria-label={`Service cards for ${selectedVehicle.plate}`}>
                      <div className="gmsc-sc-cols" role="row">
                        <span role="columnheader">Job</span>
                        <span role="columnheader">Stage</span>
                        <span role="columnheader">Checked in</span>
                        <span role="columnheader">Amount</span>
                      </div>
                      {pagedVehicleJobs.map((j) => (
                        <div key={j.id} className="gmsc-sc-row" role="row">
                          <div className="gmsc-sc-job" role="cell">
                            <Link href={`/dashboard/jobcards/${j.id}`} className="gmsc-sc-title">
                              {j.description || "General service"}
                            </Link>
                            <span className="gmsc-sc-sub">
                              {j.number}
                              {j.mechanicName && <> · <Link href="/dashboard/team" className="gmsc-inline-link gmsc-sc-over">{j.mechanicName}</Link></>}
                              {j.invoiceId && <> · <Link href={`/dashboard/invoices/${j.invoiceId}`} className="gmsc-subhead-link gmsc-sc-over">Invoice</Link></>}
                            </span>
                          </div>
                          <span className="gmsc-sc-stage" data-stage={j.stage} role="cell">{stageLabel(j.stage || j.status)}</span>
                          <span className="gmsc-sc-date" role="cell">{fmtIsoShort(j.checkinAt)}</span>
                          <span className={`gmsc-sc-amount${j.total > 0 ? "" : " is-none"}`} role="cell">
                            {j.total > 0 ? formatCurrency(j.total, currency) : "Not priced"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="g-empty" style={{ padding: "60px 20px" }}>
                <UnitArt industry={listIndustry} large />
                <div className="g-empty-title">No {words.many} registered yet</div>
                <p className="g-td-muted">Add the first {words.one} to follow its jobs, service history and unpaid work here.</p>
                <Link href={addHref} className="g-btn g-btn-primary">
                  <Plus size={15} /> Register {words.one}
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
                <span className="gmsc-week-big">{weeklyJobsCount} {weeklyJobsCount === 1 ? "job" : "jobs"}</span>
                <span className="gmsc-count-muted">checked in, last 7 days</span>
              </div>
              <div className="gmsc-week-bars" aria-label="7 day job activity">
                {(weeklyChart.length > 0 ? weeklyChart : Array.from({ length: 7 }, (_, i) => ({ date: `${i}`, label: "—", revenue: 0, jobs: 0, intake: 0 }))).map((pt, idx) => {
                  const val = pt.intake
                  const pct = Math.max(12, Math.round((val / maxWeekVal) * 100))
                  const isPeak = val > 0 && val === maxWeekVal
                  return (
                    <div key={pt.date || idx} className="gmsc-week-col" title={`${pt.label}: ${pt.intake} checked in · ${pt.jobs} finished · ${formatCurrency(pt.revenue, currency)}`}>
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
                <h3 className="gmsc-panel-title">{(active || industries.length === 1 ? isRoadVehicle(listIndustry) : industries.every(i => isRoadVehicle(i.key))) ? "Bay utilization" : "In the workshop"} · {inBay}/{stats?.totalVehicles ?? vehicles.length}</h3>
                {modules.yard && <Link href="/dashboard/yard" className="gmsc-subhead-link">Yard &amp; Parking</Link>}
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
                              <Link href={`/dashboard/vehicles/${j.vehicleId}`} className="gmsc-inline-link">{j.plate || words.One}</Link>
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
