"use client"

import { useState, useMemo, useRef, useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ImportButton } from "@/components/import/import-dialog"
import { X, Wrench, Plus, ChevronLeft, ChevronRight } from "lucide-react"
import { getCarLogo } from "@/lib/car-images"
import { Header } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"
import { UnitArt, UnitIcon } from "@/components/industry/unit-art"
import { useIndustry } from "@/lib/industry-context"
import { formatMeter, isRoadVehicle } from "@/lib/units"

export type VehicleItem = {
  id: string; plate: string; make: string; model: string
  year: number | null; fuelType: string | null; color: string | null
  mileage: number | null; engineSize: string | null; vin: string | null
  modelCode?: string | null; bodyType?: string | null; transmission?: string | null; steering?: string | null
  notes: string | null; customerId: string | null
  customerName: string | null; customerPhone: string | null
  jobCount: number; lastServiceSec: number | null; activeJobStatus: string | null
  industry: string; assetName: string | null; site: string | null; meterType: string | null; meter: number | null; href: string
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
  const router = useRouter()
  const { words, active, industries, multi, name: industryName } = useIndustry()
  const listIndustry = active ?? (industries.length === 1 ? industries[0].key : "cars")
  const addHref = isRoadVehicle(listIndustry) && listIndustry !== "trucks_trailers" ? "/dashboard/vehicles/new" : `/dashboard/assets/new?type=${listIndustry}`
  const [search, setSearch]     = useState("")
  const [filterMake, setMake]   = useState("")
  const [filterFuel, setFuel]   = useState("")
  const [onlyActive, setActive] = useState(false)
  const [page, setPage]         = useState(1)
  const [pageSize, setPageSize] = useState(8)
  const stageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const compute = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      // Reserve 34px for the aligned column header strip; each row + gap is 68px.
      setPageSize(Math.max(3, Math.floor((h - 34) / 68)))
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    window.addEventListener("resize", compute)
    return () => { ro.disconnect(); window.removeEventListener("resize", compute) }
  }, [])

  useEffect(() => {
    function onFilter(e: Event) {
      const q = String((e as CustomEvent).detail ?? "")
      setSearch(q)
    }
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
  }, [])

  const makes = useMemo(() => Array.from(new Set(vehicles.map(v => v.make))).sort(), [vehicles])
  const fuels = useMemo(
    () => Array.from(new Set(vehicles.filter(v => isRoadVehicle(v.industry)).map(v => v.fuelType).filter(Boolean) as string[])).sort(),
    [vehicles],
  )
  const fuelCounts = useMemo(() => {
    const m: Record<string, number> = {}
    vehicles.forEach(v => { if (v.fuelType && isRoadVehicle(v.industry)) m[v.fuelType] = (m[v.fuelType] ?? 0) + 1 })
    return m
  }, [vehicles])

  const activeCnt = useMemo(() => vehicles.filter(v => v.activeJobStatus).length, [vehicles])

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return vehicles.filter(v => {
      if (filterMake && v.make !== filterMake) return false
      if (filterFuel && (v.fuelType !== filterFuel || !isRoadVehicle(v.industry))) return false
      if (onlyActive && !v.activeJobStatus) return false
      if (!q) return true
      return (
        v.plate.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        v.model.toLowerCase().includes(q) ||
        (v.customerName?.toLowerCase() ?? "").includes(q) ||
        (v.vin?.toLowerCase() ?? "").includes(q) ||
        (v.assetName?.toLowerCase() ?? "").includes(q) ||
        (v.site?.toLowerCase() ?? "").includes(q) ||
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
  }, [search, filterMake, filterFuel, onlyActive, pageSize])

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
      <Header
        title={`Customer ${words.many}`}
        badge={`${vehicles.length} Registered`}
        actions={
          <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
            <ImportButton kind="vehicles" onImported={() => router.refresh()} />
            <Link href={addHref} className="g-btn g-btn-primary jc-new-btn">
              <Plus size={15} /> Add {words.one}
            </Link>
          </div>
        }
      />

      <div className="veh-kpi-strip">
        <button
          type="button"
          className={`veh-kpi-pill${!filterMake && !filterFuel && !onlyActive ? " is-active" : ""}`}
          onClick={clear}
        >
          <span className="veh-kpi-val">{vehicles.length}</span>
          <span className="veh-kpi-lbl">All {words.many}</span>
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

      <div className="veh-stage-wrap">
        <div ref={stageRef} className="veh-stage-body">
          {vehicles.length === 0 ? (
            <div className="g-card veh-empty-box">
              <UnitArt industry={listIndustry} large />
              <div className="g-empty-title">No {words.many} yet</div>
              <div className="g-empty-desc">Add the first {words.one} to start its service history</div>
              <Link href={addHref} className="g-btn g-btn-primary v-empty-btn" style={{ marginTop: 12 }}>
                <Plus size={14} /> Add {words.one}
              </Link>
            </div>
          ) : pageItems.length === 0 ? (
            <div className="g-card veh-empty-box">
              <div style={{ marginBottom: 8, color: "var(--g-text-muted)" }}><Glyph name="Search" size={26} /></div>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>No {words.many} match your filters</div>
              <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginBottom: 14 }}>Clear the search or the filters to see them all.</div>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={clear}>Clear Filters</button>
            </div>
          ) : (
            <div className="veh-iso-list veh-iso-list-paged">
              <div className="veh-list-head" aria-hidden="true">
                <span />
                <span className="veh-col-plate-hd">Plate</span>
                <span>{words.one}</span>
                <span className="veh-col-spec-hd">Year · Fuel</span>
                <span className="veh-col-meter-hd">Meter</span>
                <span className="veh-col-owner-hd">Owner</span>
                <span className="veh-col-workshop-hd">Workshop</span>
                <span className="veh-col-service-hd">Last Service</span>
              </div>
              {pageItems.map(v => (
                <VehicleRow
                  key={v.id}
                  v={v}
                  industryLabel={multi && !active && v.industry ? industryName(v.industry) : null}
                />
              ))}
            </div>
          )}
        </div>

        <div className="jc-pagination veh-pagination-bar">
          <div className="jc-pag-info">
            {filtered.length === 0
              ? `Showing 0 ${words.many}`
              : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, filtered.length)} of ${filtered.length} ${words.many}`}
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

function VehicleRow({ v, industryLabel }: { v: VehicleItem; industryLabel: string | null }) {
  const logo = getCarLogo(v.make)
  const st   = v.activeJobStatus ? STATUS_META[v.activeJobStatus] : null
  const title = [v.make, v.model].filter(Boolean).join(" ") || v.assetName || v.plate
  const subParts = [
    industryLabel,
    v.bodyType,
    isRoadVehicle(v.industry) ? v.transmission : v.site,
    v.modelCode,
  ].filter(Boolean) as string[]
  const yearFuel = [
    v.year ? String(v.year) : null,
    isRoadVehicle(v.industry) ? v.fuelType : v.site,
  ].filter(Boolean).join(" · ")
  const meterText = v.meter != null ? formatMeter(v.meter, v.industry, v.meterType) : "—"

  return (
    <Link href={v.href} className="veh-iso-row veh-iso-row-compact">
      <div
        className="veh-row-emblem"
        style={logo ? { background: "rgba(255,255,255,0.94)", border: "1px solid rgba(15,23,42,0.1)" } : undefined}
      >
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt={v.make} style={{ width: 26, height: 26, objectFit: "contain" }} />
        ) : (
          <span className="veh-card-monogram" style={{ fontSize: 16 }}>
            {isRoadVehicle(v.industry) && v.make ? v.make[0] : <UnitIcon industry={v.industry} size={20} />}
          </span>
        )}
      </div>

      <div className="veh-col-plate">
        <span className="veh-plate-badge veh-plate-sm">{v.plate}</span>
      </div>

      <div className="veh-col-identity">
        <strong className="veh-row-title" title={title}>{title}</strong>
        <span className={`veh-row-sub${subParts.length === 0 ? " is-empty-desktop" : ""}`} title={subParts.join(" · ") || undefined}>
          <span className="veh-mobile-plate">{v.plate}{subParts.length > 0 ? " · " : ""}</span>
          {subParts.join(" · ")}
        </span>
      </div>

      <div className="veh-col-spec" title={yearFuel || undefined}>
        {yearFuel ? <span className="veh-spec-text">{yearFuel}</span> : <span className="veh-col-muted">—</span>}
      </div>

      <div className="veh-col-meter">
        {v.meter != null ? (
          <span className="veh-meter-val">{meterText}</span>
        ) : (
          <span className="veh-col-muted">—</span>
        )}
      </div>

      <div className="veh-col-owner" title={v.customerName ?? undefined}>
        {v.customerName ? (
          <span className="veh-owner-name">{v.customerName}</span>
        ) : (
          <span className="veh-col-muted">—</span>
        )}
      </div>

      <div className="veh-col-workshop">
        {st ? (
          <span className={`g-badge ${st.cls}`}>{st.label}</span>
        ) : (
          <span className="veh-foot-jobs"><Wrench size={11} /> {v.jobCount} {v.jobCount === 1 ? "job" : "jobs"}</span>
        )}
      </div>

      <div className="veh-col-service">
        <span className={`veh-foot-date${!v.lastServiceSec ? " is-muted" : ""}`}>{fmtDate(v.lastServiceSec)}</span>
      </div>
    </Link>
  )
}
