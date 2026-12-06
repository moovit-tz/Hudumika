"use client"

import { useState, useMemo, useEffect } from "react"
import Link from "next/link"
import { Search, LayoutGrid, List, X, Wrench, Calendar, ChevronDown } from "lucide-react"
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

/* ── Theme ────────────────────────────────────────────────────────────────── */
function useDark() {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    const read = () => setDark(root.getAttribute("data-theme") === "dark")
    read()
    const obs = new MutationObserver(read)
    obs.observe(root, { attributes: true, attributeFilter: ["data-theme"] })
    return () => obs.disconnect()
  }, [])
  return dark
}

type T = ReturnType<typeof makeTheme>
function makeTheme(dark: boolean) {
  return {
    card:        dark ? "#1e2030" : "#fff",
    border:      dark ? "rgba(255,255,255,.12)" : "#e5e7eb",
    text:        dark ? "#e8e8f0" : "#111827",
    muted:       dark ? "#8b8fa8" : "#6b7280",
    faint:       dark ? "#6b6f8a" : "#9ca3af",
    chipBg:      dark ? "#13131f" : "#f1f5f9",
    chipBorder:  dark ? "rgba(255,255,255,.1)" : "#e2e8f0",
    chipText:    dark ? "#8b8fa8" : "#475569",
    footBg:      dark ? "#13131f" : "#f8fafc",
    plate:       dark ? "#60a5fa" : "#2563eb",
    input:       dark ? "#1e2030" : "#fff",
    inputText:   dark ? "#e8e8f0" : "#111827",
    greetSub:    dark ? "#8b8fa8" : "#6b7280",
  }
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */
const COLOR_MAP: Record<string, string> = {
  white: "#f9fafb", black: "#111827", silver: "#c0c0c0", grey: "#9ca3af",
  gray: "#9ca3af", red: "#dc2626", blue: "#2563eb", green: "#16a34a",
  yellow: "#ca8a04", orange: "#ea580c", brown: "#92400e", purple: "#7c3aed",
  gold: "#d97706", beige: "#d6ccb5", navy: "#1e3a5f", maroon: "#7f1d1d",
}
const STATUS_LABEL: Record<string, string> = {
  pending: "PENDING", in_progress: "IN PROGRESS", awaiting_parts: "AWAITING PARTS",
}
const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  in_progress:    { bg: "#dbeafe", text: "#1d4ed8" },
  pending:        { bg: "#fefce8", text: "#a16207" },
  awaiting_parts: { bg: "#fff7ed", text: "#c2410c" },
}
const STATUS_COLOR_DK: Record<string, { bg: string; text: string }> = {
  in_progress:    { bg: "#1e3a5f", text: "#93c5fd" },
  pending:        { bg: "#2d2000", text: "#fbbf24" },
  awaiting_parts: { bg: "#2d1500", text: "#fb923c" },
}

function fmtDate(sec: number | null) {
  if (!sec) return "NEVER"
  return new Date(sec * 1000)
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .toUpperCase()
}

function sColor(aSts: string | null, dark: boolean) {
  if (!aSts) return null
  return dark ? STATUS_COLOR_DK[aSts] : STATUS_COLOR[aSts]
}

/* ─────────────────────────────────────────────────────────────────────────── */

export function VehiclesClient({
  vehicles,
}: {
  vehicles: VehicleItem[]
}) {
  const dark      = useDark()
  const t         = makeTheme(dark)
  const [view, setView]       = useState<"grid" | "list">("grid")
  const [search, setSearch]   = useState("")
  const [filterMake, setMake] = useState("")
  const [filterFuel, setFuel] = useState("")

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
  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return vehicles.filter(v => {
      if (filterMake && v.make !== filterMake) return false
      if (filterFuel && v.fuelType !== filterFuel) return false
      if (!q) return true
      return (
        v.plate.toLowerCase().includes(q) || v.make.toLowerCase().includes(q) ||
        v.model.toLowerCase().includes(q) || (v.customerName?.toLowerCase() ?? "").includes(q) ||
        String(v.year ?? "").includes(q)
      )
    })
  }, [vehicles, search, filterMake, filterFuel])

  const hasFilters = Boolean(search || filterMake || filterFuel)
  const activeCnt  = vehicles.filter(v => v.activeJobStatus).length

  function clear() { setSearch(""); setMake(""); setFuel("") }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

      {/* ── Summary chips ──────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <SumChip dark={dark} t={t} val={vehicles.length} label="ALL" active={!filterMake && !filterFuel} onClick={clear} />
        {fuels.map(f => (
          <SumChip dark={dark} t={t} key={f} val={fuelCounts[f] ?? 0} label={f.toUpperCase()}
            active={filterFuel === f} onClick={() => setFuel(p => p === f ? "" : f)} />
        ))}
        {activeCnt > 0 && <SumChip dark={dark} t={t} val={activeCnt} label="ACTIVE JOBS" active={false} alert />}
      </div>

      {/* ── Filter bar ─────────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        {/* Search */}
        <div style={{ flex: "1 1 240px", position: "relative", display: "flex", alignItems: "center", minWidth: 200 }}>
          <Search size={17} style={{ position: "absolute", left: 16, color: t.faint, pointerEvents: "none", flexShrink: 0 }} />
          <input
            type="search"
            placeholder="SEARCH PLATE, MAKE, MODEL OR OWNER..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{
              width: "100%", height: 52, padding: "0 44px 0 48px",
              border: `0.5px solid ${t.border}`, borderRadius: 12,
              background: t.input, color: t.inputText,
              fontSize: 13, fontWeight: 700, letterSpacing: ".04em",
              textTransform: "uppercase", outline: "none",
            }}
          />
          {search && (
            <button type="button" onClick={() => setSearch("")}
              style={{ position: "absolute", right: 14, background: "none", border: "none", cursor: "pointer", color: t.faint, display: "flex", alignItems: "center", padding: 0 }}>
              <X size={16} />
            </button>
          )}
        </div>

        {/* Make select */}
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <select value={filterMake} onChange={e => setMake(e.target.value)}
            style={{ height: 52, padding: "0 40px 0 16px", border: `0.5px solid ${t.border}`, borderRadius: 12, background: t.input, color: t.inputText, fontSize: 13, fontWeight: 800, letterSpacing: ".05em", textTransform: "uppercase", cursor: "pointer", WebkitAppearance: "none", appearance: "none", outline: "none" }}>
            <option value="">ALL MAKES</option>
            {makes.map(m => <option key={m} value={m}>{m.toUpperCase()}</option>)}
          </select>
          <ChevronDown size={14} style={{ position: "absolute", right: 12, pointerEvents: "none", color: t.faint }} />
        </div>

        {/* Fuel select */}
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <select value={filterFuel} onChange={e => setFuel(e.target.value)}
            style={{ height: 52, padding: "0 40px 0 16px", border: `0.5px solid ${t.border}`, borderRadius: 12, background: t.input, color: t.inputText, fontSize: 13, fontWeight: 800, letterSpacing: ".05em", textTransform: "uppercase", cursor: "pointer", WebkitAppearance: "none", appearance: "none", outline: "none" }}>
            <option value="">ALL FUELS</option>
            {fuels.map(f => <option key={f} value={f}>{f.toUpperCase()}</option>)}
          </select>
          <ChevronDown size={14} style={{ position: "absolute", right: 12, pointerEvents: "none", color: t.faint }} />
        </div>

        {hasFilters && (
          <button type="button" onClick={clear}
            style={{ height: 52, padding: "0 20px", borderRadius: 12, border: `0.5px solid ${dark ? "rgba(239,68,68,.4)" : "#fecaca"}`, background: dark ? "rgba(239,68,68,.12)" : "#fef2f2", cursor: "pointer", fontSize: 13, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: dark ? "#f87171" : "#dc2626", display: "flex", alignItems: "center", gap: 6 }}>
            <X size={14} /> CLEAR
          </button>
        )}

        {/* View toggle */}
        <div style={{ display: "flex", border: `0.5px solid ${t.border}`, borderRadius: 12, overflow: "hidden", marginLeft: "auto" }}>
          {(["grid", "list"] as const).map(v => (
            <button key={v} type="button" aria-label={`${v} view`} aria-pressed={view === v} onClick={() => setView(v)}
              style={{ width: 52, height: 52, border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", background: view === v ? "#2563eb" : t.input, color: view === v ? "#fff" : t.muted, borderRight: v === "grid" ? `0.5px solid ${t.border}` : "none", transition: "background .15s, color .15s" }}>
              {v === "grid" ? <LayoutGrid size={20} /> : <List size={20} />}
            </button>
          ))}
        </div>
      </div>

      {/* Result count */}
      {hasFilters && (
        <p style={{ margin: 0, fontSize: 13, fontWeight: 800, letterSpacing: ".08em", color: t.muted, textTransform: "uppercase" }}>
          {filtered.length} OF {vehicles.length} VEHICLES
        </p>
      )}

      {/* Empty */}
      {filtered.length === 0 && (
        <div style={{ background: t.card, border: `0.5px solid ${t.border}`, borderRadius: 16, padding: "48px 24px", textAlign: "center" }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}><Glyph name="Search" size={28} /></div>
          <div style={{ fontSize: 18, fontWeight: 800, textTransform: "uppercase", color: t.text, marginBottom: 6 }}>NO VEHICLES MATCH</div>
          <div style={{ fontSize: 14, color: t.muted, marginBottom: 20 }}>ADJUST YOUR SEARCH OR FILTERS</div>
          <button type="button" onClick={clear}
            style={{ padding: "12px 24px", border: `0.5px solid ${t.border}`, borderRadius: 10, background: "none", cursor: "pointer", fontSize: 13, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: t.muted }}>
            CLEAR FILTERS
          </button>
        </div>
      )}

      {/* Grid */}
      {filtered.length > 0 && view === "grid" && (
        <div className="vl-grid">
          {filtered.map(v => (
            <VehicleCard key={v.id} v={v} dark={dark} t={t} />
          ))}
        </div>
      )}

      {/* List */}
      {filtered.length > 0 && view === "list" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {filtered.map(v => <VehicleRow key={v.id} v={v} dark={dark} t={t} />)}
        </div>
      )}
    </div>
  )
}

/* ── Summary chip ─────────────────────────────────────────────────────────── */
function SumChip({ val, label, active, alert, onClick, t }: {
  val: number; label: string; active: boolean; alert?: boolean; onClick?: () => void; dark: boolean; t: T
}) {
  return (
    <button type="button" onClick={onClick}
      style={{
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        padding: "14px 24px", borderRadius: 16, gap: 4,
        cursor: onClick ? "pointer" : "default", minWidth: 80,
        border: `2px solid ${alert ? "#fb923c" : active ? "#2563eb" : t.border}`,
        background: alert ? (t.footBg) : active ? "#1e3a5f" : t.card,
        boxShadow: active ? "0 0 0 4px rgba(37,99,235,.15)" : "none",
        transition: "all .15s",
      }}>
      <span style={{ fontSize: 30, fontWeight: 900, lineHeight: 1, color: alert ? "#fb923c" : active ? "#93c5fd" : t.text }}>
        {val}
      </span>
      <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".1em", color: alert ? "#fb923c" : active ? "#60a5fa" : t.muted, textTransform: "uppercase" }}>
        {label}
      </span>
    </button>
  )
}

/* ── Grid card ────────────────────────────────────────────────────────────── */
function VehicleCard({ v, dark, t }: { v: VehicleItem; dark: boolean; t: T }) {
  const logo  = CAR_LOGO_MAP[v.make]
  const color = BRAND_COLORS[v.make] ?? "#0d0d24"
  const aSts  = v.activeJobStatus
  const sc    = sColor(aSts, dark)

  return (
    <Link href={`/dashboard/vehicles/${v.id}`} className="vl-card"
      style={{ textDecoration: "none", background: t.card, border: `0.5px solid ${t.border}` }}>

      {/* Banner */}
      <div style={{ height: 140, background: `linear-gradient(135deg,color-mix(in srgb,${color} 70%,#000),color-mix(in srgb,${color} 20%,#000))`, display: "flex", alignItems: "center", justifyContent: "center", position: "relative", flexShrink: 0 }}>
        {logo
          ? <img src={logo} alt={v.make} style={{ width: 80, height: 80, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: .75 }} />
          : <span style={{ fontSize: 36, fontWeight: 900, color: "rgba(255,255,255,.5)" }}>{v.make[0]}</span>
        }
        {v.color && (
          <div style={{ position: "absolute", bottom: 10, right: 12, width: 16, height: 16, borderRadius: "50%", border: "2px solid rgba(255,255,255,.5)", background: COLOR_MAP[v.color.toLowerCase()] ?? "#9ca3af" }} />
        )}
      </div>

      {/* Body */}
      <div style={{ padding: "18px 20px 14px" }}>
        <div style={{ fontFamily: "monospace", fontWeight: 900, fontSize: 22, color: t.plate, letterSpacing: ".08em", textTransform: "uppercase" }}>{v.plate}</div>
        <div style={{ fontSize: 15, fontWeight: 800, color: t.text, marginTop: 4, textTransform: "uppercase", letterSpacing: ".04em" }}>{v.make} {v.model}</div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {v.year     && <Chip t={t}>{v.year}</Chip>}
          {v.fuelType && <Chip t={t}>{v.fuelType}</Chip>}
          {v.mileage  && <Chip t={t}>{v.mileage.toLocaleString()} KM</Chip>}
        </div>
        {v.customerName && (
          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 700, color: t.muted, textTransform: "uppercase" }}>
            <span style={{ width: 26, height: 26, borderRadius: "50%", background: "var(--g-brand)", color: "var(--g-brand-ink)", fontSize: 11, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              {v.customerName[0].toUpperCase()}
            </span>
            {v.customerName.toUpperCase()}
          </div>
        )}
      </div>

      {/* Foot */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 20px", background: t.footBg, borderTop: `0.5px solid ${t.border}` }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 800, color: t.muted, letterSpacing: ".06em", textTransform: "uppercase" }}>
          <Wrench size={13} /> {v.jobCount} {v.jobCount === 1 ? "JOB" : "JOBS"}
        </span>
        {sc ? (
          <span style={{ fontSize: 11, fontWeight: 800, padding: "4px 12px", borderRadius: 100, background: sc.bg, color: sc.text, letterSpacing: ".07em", textTransform: "uppercase" }}>
            {STATUS_LABEL[aSts!]}
          </span>
        ) : (
          <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: t.faint, letterSpacing: ".05em", textTransform: "uppercase" }}>
            <Calendar size={12} /> {fmtDate(v.lastServiceSec)}
          </span>
        )}
      </div>
    </Link>
  )
}

/* ── List row ─────────────────────────────────────────────────────────────── */
function VehicleRow({ v, dark, t }: { v: VehicleItem; dark: boolean; t: T }) {
  const logo  = CAR_LOGO_MAP[v.make]
  const color = BRAND_COLORS[v.make] ?? "#0d0d24"
  const aSts  = v.activeJobStatus
  const sc    = sColor(aSts, dark)

  return (
    <Link href={`/dashboard/vehicles/${v.id}`} className="vl-row"
      style={{ textDecoration: "none", color: "inherit", display: "grid", gridTemplateColumns: "72px 1fr auto", alignItems: "stretch", background: t.card, border: `0.5px solid ${t.border}`, borderRadius: 16, overflow: "hidden", minHeight: 80 }}>
      <div style={{ background: `linear-gradient(135deg,color-mix(in srgb,${color} 70%,#000),color-mix(in srgb,${color} 20%,#000))`, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {logo ? <img src={logo} alt={v.make} style={{ width: 36, height: 36, objectFit: "contain", filter: "brightness(0) invert(1)", opacity: .75 }} /> : <span style={{ fontSize: 22, fontWeight: 900, color: "rgba(255,255,255,.6)" }}>{v.make[0]}</span>}
      </div>
      <div style={{ padding: "14px 18px", minWidth: 0 }}>
        <div style={{ fontFamily: "monospace", fontWeight: 900, fontSize: 18, color: t.plate, letterSpacing: ".1em", textTransform: "uppercase" }}>{v.plate}</div>
        <div style={{ fontSize: 14, fontWeight: 800, textTransform: "uppercase", color: t.text, marginTop: 2, letterSpacing: ".04em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.make} {v.model}</div>
        <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
          {v.year       && <Chip t={t}>{v.year}</Chip>}
          {v.fuelType   && <Chip t={t}>{v.fuelType}</Chip>}
          {v.mileage    && <Chip t={t}>{v.mileage.toLocaleString()} KM</Chip>}
          {v.engineSize && <Chip t={t}>{v.engineSize.toUpperCase()}</Chip>}
        </div>
      </div>
      <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", alignItems: "flex-end", justifyContent: "center", gap: 5, minWidth: 130 }}>
        {sc ? <span style={{ fontSize: 11, fontWeight: 800, padding: "5px 12px", borderRadius: 100, background: sc.bg, color: sc.text, letterSpacing: ".07em", textTransform: "uppercase" }}>{STATUS_LABEL[aSts!]}</span>
           : <span style={{ fontSize: 12, fontWeight: 800, color: t.muted, textTransform: "uppercase", letterSpacing: ".06em" }}>{v.jobCount} {v.jobCount === 1 ? "JOB" : "JOBS"}</span>}
        {v.customerName && <span style={{ fontSize: 12, fontWeight: 700, color: t.muted, textTransform: "uppercase", letterSpacing: ".04em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 130 }}>{v.customerName.toUpperCase()}</span>}
        <span style={{ fontSize: 11, fontWeight: 700, color: t.faint, textTransform: "uppercase" }}>{fmtDate(v.lastServiceSec)}</span>
      </div>
    </Link>
  )
}

/* ── Tiny helpers ─────────────────────────────────────────────────────────── */
function Chip({ children, t }: { children: React.ReactNode; t: T }) {
  return (
    <span style={{ fontSize: 12, padding: "4px 10px", borderRadius: 100, background: t.chipBg, border: `1px solid ${t.chipBorder}`, color: t.chipText, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase" }}>
      {children}
    </span>
  )
}
