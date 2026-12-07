"use client"

import { useState, useMemo } from "react"
import Link from "next/link"
import { Search, LayoutGrid, List, X, Wrench, Calendar, Fuel, Gauge, ArrowUpRight } from "lucide-react"
import { CAR_LOGO_MAP, BRAND_COLORS } from "@/lib/car-images"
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

  const hasFilters = Boolean(search || filterMake || filterFuel || onlyActive)
  function clear() { setSearch(""); setMake(""); setFuel(""); setActive(false) }

  return (
    <div className="veh-iso-wrap">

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

      {/* ── Frosted-Glass Search & Filter Toolbar ────────────────────── */}
      <div className="veh-toolbar">
        <div className="veh-search-box">
          <Search size={16} className="veh-search-ic" aria-hidden="true" />
          <input
            type="search"
            className="veh-search-input"
            placeholder="Search plate, make, model, VIN or owner…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            aria-label="Search vehicles"
          />
          {search && (
            <button type="button" className="veh-search-clear" onClick={() => setSearch("")} aria-label="Clear search">
              <X size={15} />
            </button>
          )}
        </div>

        <select className="g-select veh-filter-sel" value={filterMake} onChange={e => setMake(e.target.value)} aria-label="Filter by make">
          <option value="">All Makes</option>
          {makes.map(m => <option key={m} value={m}>{m}</option>)}
        </select>

        <select className="g-select veh-filter-sel" value={filterFuel} onChange={e => setFuel(e.target.value)} aria-label="Filter by fuel">
          <option value="">All Fuels</option>
          {fuels.map(f => <option key={f} value={f}>{f}</option>)}
        </select>

        {hasFilters && (
          <button type="button" className="g-btn g-btn-outline" onClick={clear} style={{ minHeight: 42 }}>
            <X size={14} /> Clear
          </button>
        )}

        <div className="veh-view-toggle" role="group" aria-label="View mode">
          <button type="button" className={view === "grid" ? "is-active" : ""} onClick={() => setView("grid")} aria-label="Grid view" aria-pressed={view === "grid"}>
            <LayoutGrid size={17} />
          </button>
          <button type="button" className={view === "list" ? "is-active" : ""} onClick={() => setView("list")} aria-label="List view" aria-pressed={view === "list"}>
            <List size={17} />
          </button>
        </div>
      </div>

      {hasFilters && (
        <div className="veh-result-meta">
          Showing <strong>{filtered.length}</strong> of {vehicles.length} vehicles
        </div>
      )}

      {/* ── Empty match ──────────────────────────────────────────────── */}
      {filtered.length === 0 && (
        <div className="g-card" style={{ padding: "48px 24px", textAlign: "center" }}>
          <div style={{ marginBottom: 10, color: "var(--g-text-muted)" }}><Glyph name="Search" size={28} /></div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>No vehicles match your filters</div>
          <div style={{ fontSize: 13, color: "var(--g-text-muted)", marginBottom: 18 }}>Try clearing your search or selecting another make/fuel type.</div>
          <button type="button" className="g-btn g-btn-outline" onClick={clear}>Clear Filters</button>
        </div>
      )}

      {/* ── Grid View (Isometric Frosted-Glass Cards) ────────────────── */}
      {filtered.length > 0 && view === "grid" && (
        <div className="veh-iso-grid">
          {filtered.map(v => <VehicleCard key={v.id} v={v} />)}
        </div>
      )}

      {/* ── List View ────────────────────────────────────────────────── */}
      {filtered.length > 0 && view === "list" && (
        <div className="veh-iso-list">
          {filtered.map(v => <VehicleRow key={v.id} v={v} />)}
        </div>
      )}
    </div>
  )
}

function VehicleCard({ v }: { v: VehicleItem }) {
  const logo  = CAR_LOGO_MAP[v.make]
  const color = BRAND_COLORS[v.make] ?? "#2d200d"
  const st    = v.activeJobStatus ? STATUS_META[v.activeJobStatus] : null
  const swatch = v.color ? (COLOR_MAP[v.color.toLowerCase()] ?? "#9ca3af") : null

  return (
    <Link href={`/dashboard/vehicles/${v.id}`} className="veh-iso-card">
      {/* Compact Brand Header */}
      <div
        className="veh-card-banner"
        style={{
          background: `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #1b150c), #2b1f0e)`,
        }}
      >
        <div className="veh-card-brand-mark">
          {logo ? (
            <img src={logo} alt={v.make} style={{ width: 42, height: 42, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: 0.88 }} />
          ) : (
            <span className="veh-card-monogram">{v.make[0]}</span>
          )}
        </div>
        <div className="veh-card-banner-badges">
          {v.year && <span className="veh-year-pill">{v.year}</span>}
          {swatch && <span className="veh-color-dot" style={{ background: swatch }} title={v.color ?? ""} />}
        </div>
      </div>

      {/* Card Body */}
      <div className="veh-card-body">
        <div className="veh-plate-row">
          <span className="veh-plate-badge">{v.plate}</span>
          <ArrowUpRight size={15} className="veh-card-arr" aria-hidden="true" />
        </div>

        <div className="veh-card-title">{v.make} {v.model}</div>

        <div className="veh-spec-chips">
          {v.fuelType && (
            <span className="veh-spec-chip"><Fuel size={11} aria-hidden="true" /> {v.fuelType}</span>
          )}
          {v.mileage != null && (
            <span className="veh-spec-chip"><Gauge size={11} aria-hidden="true" /> {v.mileage.toLocaleString()} km</span>
          )}
          {v.engineSize && (
            <span className="veh-spec-chip">{v.engineSize}</span>
          )}
        </div>

        {v.customerName && (
          <div className="veh-owner-row">
            <span className="veh-owner-avatar">{v.customerName[0].toUpperCase()}</span>
            <span className="veh-owner-name">{v.customerName}</span>
          </div>
        )}
      </div>

      {/* Card Footer */}
      <div className="veh-card-foot">
        <span className="veh-foot-jobs">
          <Wrench size={12} aria-hidden="true" /> {v.jobCount} {v.jobCount === 1 ? "job" : "jobs"}
        </span>
        {st ? (
          <span className={`g-badge ${st.cls}`}>{st.label}</span>
        ) : (
          <span className="veh-foot-date">
            <Calendar size={12} aria-hidden="true" /> {fmtDate(v.lastServiceSec)}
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
    <Link href={`/dashboard/vehicles/${v.id}`} className="veh-iso-row">
      <div
        className="veh-row-emblem"
        style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #1b150c), #2b1f0e)` }}
      >
        {logo ? (
          <img src={logo} alt={v.make} style={{ width: 28, height: 28, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: 0.88 }} />
        ) : (
          <span className="veh-card-monogram" style={{ fontSize: 18 }}>{v.make[0]}</span>
        )}
      </div>

      <div className="veh-row-main">
        <div className="veh-row-top">
          <span className="veh-plate-badge veh-plate-sm">{v.plate}</span>
          <strong className="veh-row-title">{v.make} {v.model}</strong>
          {v.year && <span className="veh-spec-chip">{v.year}</span>}
        </div>
        <div className="veh-spec-chips" style={{ marginTop: 6 }}>
          {v.fuelType && <span className="veh-spec-chip">{v.fuelType}</span>}
          {v.mileage != null && <span className="veh-spec-chip">{v.mileage.toLocaleString()} km</span>}
          {v.engineSize && <span className="veh-spec-chip">{v.engineSize}</span>}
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
