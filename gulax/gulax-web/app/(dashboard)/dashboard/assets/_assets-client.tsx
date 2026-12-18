"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Plus,
  Search,
  Shield,
  X,
  Car,
  Truck,
  Tractor,
  Ship,
  Plane,
  Zap,
  Wrench,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"
import { Header } from "@/components/layout/header"
import { getCarLogo } from "@/lib/car-images"
import type { AssetRow } from "@/lib/data/assets"

function resolveAssetBrandLogo(a: AssetRow): string | null {
  const mk = (a as AssetRow & { make?: string | null }).make
  if (mk) {
    const direct = getCarLogo(mk)
    if (direct) return direct
  }
  const words = (a.name ?? "").trim().split(/\s+/)
  if (words.length >= 2) {
    const two = getCarLogo(`${words[0]} ${words[1]}`)
    if (two) return two
  }
  if (words[0]) {
    const one = getCarLogo(words[0])
    if (one) return one
  }
  return null
}

const STATUS_META: Record<string, [string, string]> = {
  active: ["Active", "as-st is-active"],
  off_road: ["Off road", "as-st is-warn"],
  disposed: ["Disposed", "as-st is-muted"],
}

function AssetIcon({ assetClass }: { assetClass: string }) {
  switch (assetClass) {
    case "truck":
    case "bus":
    case "trailer":
      return <Truck size={16} />
    case "agricultural":
    case "plant":
      return <Tractor size={16} />
    case "marine":
      return <Ship size={16} />
    case "aircraft":
      return <Plane size={16} />
    case "generator":
      return <Zap size={16} />
    case "other":
      return <Wrench size={16} />
    default:
      return <Car size={16} />
  }
}

export function AssetsClient({
  assets,
  isManager,
  assetClasses,
  meterLabels,
  initialQuery = "",
  initialClass = "",
  initialStatus = "",
}: {
  assets: AssetRow[]
  isManager: boolean
  assetClasses: [string, string][]
  meterLabels: Record<string, string>
  initialQuery?: string
  initialClass?: string
  initialStatus?: string
}) {
  const [query, setQuery] = useState(initialQuery)
  const [assetClass, setAssetClass] = useState(initialClass)
  const [status, setStatus] = useState(initialStatus)
  const [page, setPage] = useState(1)

  useEffect(() => {
    const onFilter = (e: Event) => {
      setQuery(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
  }, [])

  const classLabel = useMemo(() => Object.fromEntries(assetClasses), [assetClasses])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assets.filter(a => {
      if (assetClass && a.asset_class !== assetClass) return false
      if (status && a.status !== status) return false
      if (!q) return true
      const hay = [
        a.permanent_code,
        a.name,
        a.registration_or_hull,
        a.serial_or_vin,
        a.custodian_name,
        a.ministry_agency,
        a.branch,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [assets, query, assetClass, status])

  const pageSize = 8
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)
  const hasFilters = Boolean(query.trim() || assetClass || status)

  const clear = () => {
    setQuery("")
    setAssetClass("")
    setStatus("")
    setPage(1)
  }

  return (
    <>
      <Header
        title="Fleet & Equipment"
        badge={`${assets.length} Registered`}
        actions={
          <>
            <Link href="/dashboard/reports/tco" className="g-btn g-btn-outline">
              Running costs
            </Link>
            {isManager ? (
              <Link href="/dashboard/assets/new" className="g-btn g-btn-primary">
                <Plus size={15} /> Add equipment
              </Link>
            ) : null}
          </>
        }
      />

      <main className="g-main as-shell">
        {/* ── Single Joined Card: Filters + List + Pagination ──────────────── */}
        <section className="g-card as-joined-card" aria-label="Fleet and equipment records">
          <div className="as-toolbar">
            <div className="as-search-wrap">
              <Search size={14} className="as-search-ic" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search equipment"
                className="g-input as-search-input"
                value={query}
                onChange={e => {
                  setQuery(e.target.value)
                  setPage(1)
                }}
                placeholder="Code, name, plate, serial or custodian"
              />
              {query ? (
                <button
                  type="button"
                  className="as-search-clear"
                  onClick={() => {
                    setQuery("")
                    setPage(1)
                  }}
                  aria-label="Clear search"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            <div className="as-filters">
              <select
                aria-label="Filter by equipment class"
                className="g-select as-select"
                value={assetClass}
                onChange={e => {
                  setAssetClass(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">All classes</option>
                {assetClasses.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by status"
                className="g-select as-select"
                value={status}
                onChange={e => {
                  setStatus(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="off_road">Off road</option>
                <option value="disposed">Disposed</option>
              </select>

              {hasFilters ? (
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={clear}>
                  <X size={13} /> Clear
                </button>
              ) : null}
            </div>
          </div>

          {pageItems.length === 0 ? (
            <div className="g-empty" style={{ padding: "40px 20px" }}>
              <span className="g-empty-icon">
                <Shield size={22} />
              </span>
              <div className="g-empty-title">{hasFilters ? "Nothing matches" : "No equipment yet"}</div>
              <p className="g-empty-desc">
                {hasFilters
                  ? "Adjust or clear your active filters to view equipment."
                  : "Register a vehicle, generator, plant or boat to track its lifetime service record."}
              </p>
              {hasFilters ? (
                <button type="button" className="g-btn g-btn-outline" onClick={clear}>
                  Clear filters
                </button>
              ) : isManager ? (
                <Link href="/dashboard/assets/new" className="g-btn g-btn-primary">
                  <Plus size={15} /> Add equipment
                </Link>
              ) : null}
            </div>
          ) : (
            <>
              <div className="as-table-heads" aria-hidden="true">
                <span />
                <span>Asset</span>
                <span>Code</span>
                <span>Plate / Hull</span>
                <span>Custodian</span>
                <span style={{ textAlign: "right" }}>Meter</span>
                <span>Status</span>
              </div>

              <div className="as-rows-body">
                {pageItems.map(a => {
                  const st = STATUS_META[a.status] ?? [a.status, "g-badge-gray"]
                  const unit = meterLabels[a.meter_type] ?? a.meter_type
                  const custodianSub = [a.branch, a.ministry_agency].filter(Boolean).join(" · ")
                  const plateOrSerial = a.registration_or_hull || a.serial_or_vin || "—"

                  const brandLogo = resolveAssetBrandLogo(a)

                  return (
                    <Link key={a.id} href={`/dashboard/assets/${a.id}`} className="as-row-link">
                      <span
                        className="as-icon-tile"
                        aria-hidden="true"
                        style={brandLogo ? { background: "rgba(255,255,255,0.94)", border: "1px solid rgba(15,23,42,0.1)", padding: 4 } : undefined}
                      >
                        {brandLogo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={brandLogo} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                        ) : (
                          <AssetIcon assetClass={a.asset_class} />
                        )}
                      </span>

                      <div className="as-col-main">
                        <span className="as-name">{a.name}</span>
                        <div className="as-sub">
                          {classLabel[a.asset_class] ?? a.asset_class}
                          {a.fitted_components
                            ? ` · ${a.fitted_components} serialised part${a.fitted_components > 1 ? "s" : ""}`
                            : ""}
                        </div>
                        <div className="as-sub as-sub-mobile">
                          {a.permanent_code}
                          {plateOrSerial !== "—" ? ` · ${plateOrSerial}` : ""}
                          {a.custodian_name ? ` · ${a.custodian_name}` : ""}
                        </div>
                      </div>

                      <span className="as-code">{a.permanent_code}</span>

                      <span className="as-plate">{plateOrSerial}</span>

                      <div className="as-custodian">
                        <div className="as-custodian-main">{a.custodian_name ?? "—"}</div>
                        {custodianSub ? <div className="as-sub">{custodianSub}</div> : null}
                      </div>

                      <span className="as-meter">
                        {Number(a.current_meter).toLocaleString("en-GB")} {unit}
                      </span>

                      <span className={`g-badge ${st[1]}`}>{st[0]}</span>
                    </Link>
                  )
                })}
              </div>

              <div className="jc-pagination">
                <span className="jc-pag-info">
                  Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of {filtered.length}
                </span>
                <div className="jc-pag-controls" role="navigation" aria-label="Assets pagination">
                  <button
                    type="button"
                    className="jc-pag-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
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
            </>
          )}
        </section>
      </main>
    </>
  )
}
