"use client"

import { useState, useMemo, useRef, useEffect } from "react"
import Link from "next/link"
import {
  LayoutGrid, List, X, Wrench, Calendar, Fuel, Gauge,
  ArrowUpRight, Plus, ChevronLeft, ChevronRight,
} from "lucide-react"
import { CAR_LOGO_MAP, BRAND_COLORS } from "@/lib/car-images"
import { PageBanner } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"

export type VehicleItem = {
  id: string; plate: string; make: string; model: string
  year: number | null; fuelType: string | null; color: string | null
  mileage: number | null; engineSize: string | null; vin: string | null
  notes: string | null; customerId: string | null
  customerName: string | null; customerPhone: string | null
  jobCount: number; lastServiceSec: number | null; activeJobStatus: string | null
}

const COLOR_MAP: Record<string, string> = {
  white: "#f9fafb", black: "#111827", silver: "#c0c0c0", grey: "#9ca3af",
  gray: "#9ca3af", red: "#dc2626", blue: "#2563eb", green: "#16a34a",
  yellow: "#ca8a04", orange: "#ea580c", brown: "#92400e", purple: "#7c3aed",
  gold: "#d97706", beige: "#d6ccb5", "sand beige": "#d6c5a3",
  "pearl white": "#f6f4ee", "deep blue": "#1e3a5f", "graphite grey": "#4b5563",
  navy: "#1e3a5f", maroon: "#7f1d1d",
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  in_progress:    { label: "In Progress",    cls: "g-badge-yellow" },
  pending:        { label: "Pending",        cls: "g-badge-gray"   },
  awaiting_parts: { label: "Awaiting Parts", cls: "g-badge-red"    },
}

function fmtDate(sec: number | null) {
  if (!sec) return "No service yet"
  return new Date(sec * 1000).toLocaleDateString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
  })
}

export function VehiclesClient({ vehicles }: { vehicles: VehicleItem[] }) {
  const [view, setView]         = useState<"grid" | "list">("grid")
  const [search, setSearch]     = useState("")
  const [filterMake, setMake]   = useState("")
  const [filterFuel, setFuel]   = useState("")
  const [onlyActive, setActive] = useState(false)
  const [page, setPage]         = useState(1)
  const [pageSize, setPageSize] = useState(8)
  const [gridCols, setGridCols] = useState(4)
  const stageRef = useRef<HTMLDivElement | null>(null)

  // Dynamically compute exact items per page to fill the viewport with ZERO scrolling
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const compute = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (view === "list") {
        const rowH = 68
        setPageSize(Math.max(3, Math.floor((h - 8) / rowH)))
      } else {
        const cols = Math.max(1, Math.min(4, Math.floor((w + 14) / 280)))
        const rows = Math.max(1, Math.floor((h + 14) / 242))
        setGridCols(cols)
        setPageSize(Math.max(cols, cols * rows))
      }
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    window.addEventListener("resize", compute)
    return () => { ro.disconnect(); window.removeEventListener("resize", compute) }
  }, [view])

  useEffect(() => {
    function onFilter(e: Event) {
      const q = String((e as CustomEvent).detail ?? "")
      setSearch(q)
    }
    window.addEventListener("gereji:filter-query", onFilter)
    return () => window.removeEventListener("gereji:filter-query", onFilter)
  }, [])

  const makes = useMemo(() => Array.from(new Set(vehicles.map(v => v.make))).sort(), [vehicles])
  const fuels = useMemo(
    () => Array.from(new Set(vehicles.map(v => v.fuelType).filter(Boolean) as string[])).sort(),
    [vehicles],
  )
  const fuelCounts = useMemo(() => {
    const m: Record<string, number> = {}
    vehicles.forEach(v => { if (v.fuelType) m[v.fuelType] = (m[v.fuelType] ?? 0) + 1 })
    return m
  }, [vehicles])

  const activeCnt = useMemo(() => vehicles.filter(v => v.activeJobStatus).length, [vehicles])

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return vehicles.filter(v => {
      if (filterMake && v.make !== filterMake) return false
      if (filterFuel && v.fuelType !== filterFuel) return false
      if (onlyActive && !v.activeJobStatus) return false
      if (!q) return true
      return (
        v.plate.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        v.model.toLowerCase().includes(q) ||
        (v.customerName?.toLowerCase() ?? "").includes(q) ||
        (v.vin?.toLowerCase() ?? "").includes(q) ||
        String(v.year ?? "").includes(q)
      )
    })
  }, [vehicles, search, filterMake, filterFuel, onlyActive])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const startIdx = (safePage - 1) * pageSize
  const pageItems = filtered.slice(startIdx, startIdx + pageSize)

  useEffect(() => {
    setPage(1)
  }, [search, filterMake, filterFuel, onlyActive, view, pageSize])

  const hasFilters = Boolean(search || filterMake || filterFuel || onlyActive)
  function clear() { setSearch(""); setMake(""); setFuel(""); setActive(false); setPage(1) }

  const pageNumbers = useMemo(() => {
    const maxBtns = 5
    if (totalPages <= maxBtns) return Array.from({ length: totalPages }, (_, i) => i + 1)
    let start = Math.max(1, safePage - 2)
    const end = Math.min(totalPages, start + maxBtns - 1)
    start = Math.max(1, end - maxBtns + 1)
    return Array.from({ length: end - start + 1 }, (_, i) => start + i)
  }, [safePage, totalPages])

  return (
    <div className="veh-viewport-shell">
      <PageBanner
        title="Customer Vehicles"
        crumb="Customer Vehicles"
        badge={`${vehicles.length} Registered`}
        actions={
          <>
            <div className="veh-view-toggle" role="group" aria-label="View mode">
              <button type="button" className={view === "grid" ? "is-active" : ""} onClick={() => setView("grid")} aria-label="Grid view" aria-pressed={view === "grid"}>
                <LayoutGrid size={16} />
              </button>
              <button type="button" className={view === "list" ? "is-active" : ""} onClick={() => setView("list")} aria-label="List view" aria-pressed={view === "list"}>
                <List size={16} />
              </button>
            </div>
            <Link href="/dashboard/vehicles/new" className="g-btn g-btn-primary jc-new-btn">
              <Plus size={15} /> Add Vehicle
            </Link>
          </>
        }
      />

      {/* ── Isometric Glass Summary Filter Strip ─────────────────────── */}
      <div className="veh-kpi-strip">
        <button
          type="button"
          className={`veh-kpi-pill${!filterMake && !filterFuel && !onlyActive ? " is-active" : ""}`}
          onClick={clear}
        >
          <span className="veh-kpi-val">{vehicles.length}</span>
          <span className="veh-kpi-lbl">All Vehicles</span>
        </button>

        {fuels.map(f => (
          <button
            key={f}
            type="button"
            className={`veh-kpi-pill${filterFuel === f ? " is-active" : ""}`}
            onClick={() => { setActive(false); setFuel(p => p === f ? "" : f) }}
          >
            <span className="veh-kpi-val">{fuelCounts[f] ?? 0}</span>
            <span className="veh-kpi-lbl">{f}</span>
          </button>
        ))}

        {activeCnt > 0 && (
          <button
            type="button"
            className={`veh-kpi-pill veh-kpi-alert${onlyActive ? " is-active" : ""}`}
            onClick={() => { setFuel(""); setActive(p => !p) }}
          >
            <span className="veh-kpi-val">{activeCnt}</span>
            <span className="veh-kpi-lbl">In Workshop</span>
          </button>
        )}
      </div>

      {/* ── Viewport-Fitted Paginated Stage (Zero Scroll) ────────────── */}
      <div className="veh-stage-wrap">
        <div ref={stageRef} className="veh-stage-body">
          {vehicles.length === 0 ? (
            <div className="g-card veh-empty-box">
              <div className="v-empty-icon"><Glyph name="Car" size={28} /></div>
              <div className="g-empty-title">No vehicles yet</div>
              <div className="g-empty-desc">Add your first vehicle to start managing service history</div>
              <Link href="/dashboard/vehicles/new" className="g-btn g-btn-primary v-empty-btn" style={{ marginTop: 12 }}>
                <Plus size={14} /> Add Vehicle
              </Link>
            </div>
          ) : pageItems.length === 0 ? (
            <div className="g-card veh-empty-box">
              <div style={{ marginBottom: 8, color: "var(--g-text-muted)" }}><Glyph name="Search" size={26} /></div>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>No vehicles match your filters</div>
              <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginBottom: 14 }}>Try clearing your search or selecting another make/fuel type.</div>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={clear}>Clear Filters</button>
            </div>
          ) : view === "grid" ? (
            <div
              className="veh-iso-grid veh-iso-grid-paged"
              style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
            >
              {pageItems.map(v => <VehicleCard key={v.id} v={v} />)}
            </div>
          ) : (
            <div className="veh-iso-list veh-iso-list-paged">
              {pageItems.map(v => <VehicleRow key={v.id} v={v} />)}
            </div>
          )}
        </div>

        {/* ── Pagination Bar ──────────────────────────────────────────── */}
        <div className="jc-pagination veh-pagination-bar">
          <div className="jc-pag-info">
            {filtered.length === 0
              ? "Showing 0 vehicles"
              : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, filtered.length)} of ${filtered.length} vehicles`}
            {hasFilters && (
              <button type="button" className="jc-active-q-chip" onClick={clear} title="Clear active filter">
                {search ? `"${search}"` : "Filtered"} <X size={11} />
              </button>
            )}
          </div>
          <div className="jc-pag-controls" role="navigation" aria-label="Vehicles pagination">
            <button
              type="button"
              className="jc-pag-btn"
              disabled={safePage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            {pageNumbers.map(n => (
              <button
                key={n}
                type="button"
                className={`jc-pag-num${n === safePage ? " is-active" : ""}`}
                onClick={() => setPage(n)}
                aria-current={n === safePage ? "page" : undefined}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              className="jc-pag-btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function VehicleCard({ v }: { v: VehicleItem }) {
  const logo  = CAR_LOGO_MAP[v.make]
  const color = BRAND_COLORS[v.make] ?? "#2d200d"
  const st    = v.activeJobStatus ? STATUS_META[v.activeJobStatus] : null
  const swatch = v.color ? (COLOR_MAP[v.color.toLowerCase()] ?? "#9ca3af") : null

  return (
    <Link href={`/dashboard/vehicles/${v.id}`} className="veh-iso-card veh-iso-card-compact">
      <div
        className="veh-card-banner"
        style={{
          background: `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #1b150c), #2b1f0e)`,
        }}
      >
        <div className="veh-card-brand-mark">
          {logo ? (
            <img src={logo} alt={v.make} style={{ width: 34, height: 34, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: 0.88 }} />
          ) : (
            <span className="veh-card-monogram" style={{ fontSize: 22 }}>{v.make[0]}</span>
          )}
        </div>
        <div className="veh-card-banner-badges">
          {v.year && <span className="veh-year-pill">{v.year}</span>}
          {swatch && <span className="veh-color-dot" style={{ background: swatch }} title={v.color ?? ""} />}
        </div>
      </div>

      <div className="veh-card-body">
        <div className="veh-plate-row">
          <span className="veh-plate-badge veh-plate-sm">{v.plate}</span>
          <ArrowUpRight size={14} className="veh-card-arr" aria-hidden="true" />
        </div>

        <div className="veh-card-title">{v.make} {v.model}</div>

        <div className="veh-spec-chips">
          {v.fuelType && <span className="veh-spec-chip"><Fuel size={10} aria-hidden="true" /> {v.fuelType}</span>}
          {v.mileage != null && <span className="veh-spec-chip"><Gauge size={10} aria-hidden="true" /> {v.mileage.toLocaleString()} km</span>}
        </div>

        {v.customerName && (
          <div className="veh-owner-row">
            <span className="veh-owner-avatar">{v.customerName[0].toUpperCase()}</span>
            <span className="veh-owner-name">{v.customerName}</span>
          </div>
        )}
      </div>

      <div className="veh-card-foot">
        <span className="veh-foot-jobs">
          <Wrench size={11} aria-hidden="true" /> {v.jobCount} {v.jobCount === 1 ? "job" : "jobs"}
        </span>
        {st ? (
          <span className={`g-badge ${st.cls}`}>{st.label}</span>
        ) : (
          <span className="veh-foot-date">
            <Calendar size={11} aria-hidden="true" /> {fmtDate(v.lastServiceSec)}
          </span>
        )}
      </div>
    </Link>
  )
}

function VehicleRow({ v }: { v: VehicleItem }) {
  const logo  = CAR_LOGO_MAP[v.make]
  const color = BRAND_COLORS[v.make] ?? "#2d200d"
  const st    = v.activeJobStatus ? STATUS_META[v.activeJobStatus] : null

  return (
    <Link href={`/dashboard/vehicles/${v.id}`} className="veh-iso-row veh-iso-row-compact">
      <div
        className="veh-row-emblem"
        style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #1b150c), #2b1f0e)` }}
      >
        {logo ? (
          <img src={logo} alt={v.make} style={{ width: 24, height: 24, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: 0.88 }} />
        ) : (
          <span className="veh-card-monogram" style={{ fontSize: 16 }}>{v.make[0]}</span>
        )}
      </div>

      <div className="veh-row-main">
        <div className="veh-row-top">
          <span className="veh-plate-badge veh-plate-sm">{v.plate}</span>
          <strong className="veh-row-title">{v.make} {v.model}</strong>
          {v.year && <span className="veh-spec-chip">{v.year}</span>}
          {v.fuelType && <span className="veh-spec-chip">{v.fuelType}</span>}
          {v.mileage != null && <span className="veh-spec-chip">{v.mileage.toLocaleString()} km</span>}
          {v.customerName && <span className="veh-spec-chip">Owner: {v.customerName}</span>}
        </div>
      </div>

      <div className="veh-row-right">
        {st ? (
          <span className={`g-badge ${st.cls}`}>{st.label}</span>
        ) : (
          <span className="veh-foot-jobs"><Wrench size={12} /> {v.jobCount} {v.jobCount === 1 ? "job" : "jobs"}</span>
        )}
        <span className="veh-foot-date">{fmtDate(v.lastServiceSec)}</span>
      </div>
    </Link>
  )
}
