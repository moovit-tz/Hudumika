"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import Link from "next/link"
import {
  Car, Users, Receipt, Plus, Wrench,
  Kanban, TrendingUp, AlertTriangle, Clock, CheckCircle2,
  Package, MapPin, ChevronDown, RotateCcw, Loader2,
  Building2, Settings, Gauge, ArrowUpRight,
} from "lucide-react"
import { CctvRail } from "./_cctv-rail"

type Location  = { id: string; name: string; isDefault: boolean; address: string | null }
type Stats = {
  activeJobs: number; completedToday: number; pendingJobs: number; overdueJobs: number
  vehiclesInBay: number; lowPartsCount: number; totalCustomers: number; totalVehicles: number
}

export function GmsDashboard({ currency: _currency, role }: { currency: string; role: string }) {
  const [now, setNow]                 = useState(new Date())
  const [locations, setLocations]     = useState<Location[]>([])
  const [activeLocId, setActiveLocId] = useState<string | null>(null)
  const [locOpen, setLocOpen]         = useState(false)
  const locRef = useRef<HTMLDivElement>(null)

  const [stats, setStats]   = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)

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
      .then(r => (r.ok ? r.json() : []))
      .then((raw: unknown) => {
        // An error body ({ error }) is not a list: show no locations rather than crash.
        const data: Location[] = Array.isArray(raw) ? raw : []
        setLocations(data)
        const saved = typeof window !== "undefined" ? localStorage.getItem("gereji-active-location") : null
        const valid = data.find(l => l.id === saved)
        if (valid) setActiveLocId(saved)
        else if (data.length === 1) setActiveLocId(data[0].id)
      })
      .catch(() => {})
  }, [])

  const fetchStats = useCallback(async () => {
    setLoading(true)
    try {
      const qs = activeLocId ? `?locationId=${activeLocId}` : ""
      const res = await fetch(`/api/gms/stats${qs}`)
      setStats(res.ok ? await res.json() as Stats : null)
    } catch { setStats(null) }
    finally { setLoading(false) }
  }, [activeLocId])

  useEffect(() => { fetchStats() }, [fetchStats])

  useEffect(() => {
    const t = setInterval(() => { fetchStats() }, 30_000)
    return () => clearInterval(t)
  }, [fetchStats])

  function switchLocation(id: string | null) {
    setActiveLocId(id)
    if (id) localStorage.setItem("gereji-active-location", id)
    else localStorage.removeItem("gereji-active-location")
    setLocOpen(false)
  }

  const activeLoc = locations.find(l => l.id === activeLocId)
  const isAdmin   = ["owner", "super_admin", "admin"].includes(role)

  const timeStr = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  const dateStr = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })

  const totalLoad = Math.max(1, (stats?.activeJobs ?? 0) + (stats?.pendingJobs ?? 0) + (stats?.completedToday ?? 0))

  return (
    <main className="gms-wrap gms-iso-shell">
      <div className="gms-ab-layout">
        {/* ── ZONE A: Command Hero + Quick Actions + Live KPIs ─────── */}
        <div className="gms-zone-a">

      {/* ── Isometric Frosted-Glass Command Hero ─────────────────────── */}
      <section className="gms-iso-hero">
        <div className="gms-iso-hero-left">
          <div className="gms-iso-toprow">
            {/* Location Switcher */}
            <div className="gms-loc-wrap" ref={locRef}>
              <button
                type="button"
                className="gms-iso-loc-btn"
                onClick={() => setLocOpen(v => !v)}
                aria-expanded={locOpen ? "true" : "false"}
                aria-label="Switch location"
              >
                <MapPin size={14} aria-hidden="true" />
                <span>{activeLoc?.name ?? (locations.length > 1 ? "All Locations" : "My Garage")}</span>
                {locations.length > 1 && <ChevronDown size={13} aria-hidden="true" />}
              </button>

              {locOpen && (
                <div className="gms-loc-menu" role="listbox" aria-label="Select location">
                  {locations.length > 1 && (
                    <button
                      type="button" role="option"
                      className={`gms-loc-item${!activeLocId ? " active" : ""}`}
                      onClick={() => switchLocation(null)}
                    >
                      <Building2 size={15} aria-hidden="true" />
                      <span>All Locations</span>
                      {!activeLocId && <CheckCircle2 size={13} className="gms-loc-check" aria-hidden="true" />}
                    </button>
                  )}
                  {locations.map(l => (
                    <button
                      key={l.id} type="button" role="option"
                      className={`gms-loc-item${activeLocId === l.id ? " active" : ""}`}
                      onClick={() => switchLocation(l.id)}
                    >
                      <MapPin size={15} aria-hidden="true" />
                      <div className="gms-loc-item-info">
                        <span>{l.name}</span>
                        {l.address && <span className="gms-loc-addr">{l.address}</span>}
                      </div>
                      {activeLocId === l.id && <CheckCircle2 size={13} className="gms-loc-check" aria-hidden="true" />}
                    </button>
                  ))}
                  {isAdmin && (
                    <>
                      <div className="gms-loc-sep" />
                      <Link href="/dashboard/settings/locations" className="gms-loc-item gms-loc-manage">
                        <Settings size={14} aria-hidden="true" />
                        <span>Manage Locations</span>
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>

            <span className="gms-iso-live-pill">
              <span className="gms-iso-pulse" />
              Live Bay Telemetry
            </span>
          </div>

          <div className="gms-iso-title-row">
            <div className="gms-iso-emblem" aria-hidden="true">
              <Wrench size={26} />
            </div>
            <div>
              <h1 className="gms-iso-title">
                {activeLoc?.name ?? "Garage Management"}<span style={{ color: "#ff9900" }}>.</span>
              </h1>
              <p className="gms-iso-sub">
                {loading
                  ? "Syncing live workshop telemetry…"
                  : `${stats?.activeJobs ?? 0} active jobs · ${stats?.vehiclesInBay ?? 0} in bay · ${stats?.pendingJobs ?? 0} pending · ${stats?.completedToday ?? 0} completed today`}
              </p>
            </div>
          </div>

          <div className="gms-iso-hero-actions">
            <Link href="/dashboard/jobcards/new" className="g-btn g-btn-primary">
              <Plus size={15} /> New Job Card
            </Link>
            <Link href="/dashboard/jobcards" className="g-btn g-btn-outline">
              <Kanban size={15} /> Open Job Board
            </Link>
            <Link href="/dashboard/yard" className="g-btn g-btn-outline">
              <MapPin size={15} /> Yard &amp; Bays
            </Link>
          </div>
        </div>

        {/* Right: Isometric 3D Workshop Bay Art + Crisp Clock */}
        <div className="gms-iso-hero-right">
          <div className="gms-iso-clock-bar">
            <div className="gms-iso-clock">
              <span className="gms-iso-clock-time" suppressHydrationWarning>{timeStr}</span>
              <span className="gms-iso-clock-date" suppressHydrationWarning>{dateStr}</span>
            </div>
            <button
              type="button"
              className="gms-iso-refresh"
              onClick={fetchStats}
              disabled={loading}
              aria-label="Refresh dashboard"
              title="Refresh live counts"
            >
              {loading ? <Loader2 size={16} className="gms-spin" /> : <RotateCcw size={16} />}
            </button>
          </div>

          {/* Original Isometric 3D Glass Workshop Platform Illustration */}
          <svg className="gms-iso-art" viewBox="0 0 320 156" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="isoGold" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffb84d" />
                <stop offset="100%" stopColor="#ff9900" />
              </linearGradient>
              <linearGradient id="isoGlass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
                <stop offset="100%" stopColor="#f4e6cc" stopOpacity="0.58" />
              </linearGradient>
              <linearGradient id="isoSide" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#e8d5b5" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#d2b68a" stopOpacity="0.55" />
              </linearGradient>
            </defs>

            {/* Isometric floor grid base */}
            <polygon points="160,148 36,96 160,44 284,96" fill="url(#isoGlass)" stroke="rgba(168,138,96,0.32)" strokeWidth="1.2" />
            <polygon points="36,96 160,148 160,155 36,103" fill="url(#isoSide)" />
            <polygon points="284,96 160,148 160,155 284,103" fill="rgba(168,138,96,0.28)" />

            {/* Subtle isometric floor grid lines */}
            <line x1="98" y1="70" x2="222" y2="122" stroke="rgba(168,138,96,0.20)" strokeWidth="1" />
            <line x1="222" y1="70" x2="98" y2="122" stroke="rgba(168,138,96,0.20)" strokeWidth="1" />

            {/* Hydraulic lift platform (floating isometric gold deck) */}
            <polygon points="160,108 94,80 160,52 226,80" fill="rgba(255,153,0,0.18)" stroke="#ff9900" strokeWidth="1.4" />
            <polygon points="94,80 160,108 160,115 94,87" fill="#d97f00" fillOpacity="0.55" />
            <polygon points="226,80 160,108 160,115 226,87" fill="#b86b00" fillOpacity="0.45" />

            {/* Lift columns */}
            <rect x="106" y="34" width="6" height="48" rx="3" fill="url(#isoGold)" />
            <rect x="208" y="34" width="6" height="48" rx="3" fill="url(#isoGold)" />

            {/* Isometric vehicle silhouette cube on lift */}
            <polygon points="160,88 118,70 160,52 202,70" fill="url(#isoGold)" stroke="#fff4d6" strokeWidth="1.2" />
            <polygon points="118,70 160,88 160,101 118,83" fill="#e68a00" />
            <polygon points="202,70 160,88 160,101 202,83" fill="#b86b00" />
            {/* Vehicle cabin glass */}
            <polygon points="160,72 134,61 160,50 186,61" fill="#fffdf8" fillOpacity="0.90" stroke="#ff9900" strokeWidth="1" />

            {/* Floating isometric diagnostic HUD card */}
            <g transform="translate(216, 12)">
              <polygon points="36,44 0,28 36,12 72,28" fill="#fffdf8" fillOpacity="0.92" stroke="#ff9900" strokeWidth="1.2" />
              <circle cx="36" cy="28" r="7" fill="#ff9900" fillOpacity="0.22" stroke="#ff9900" strokeWidth="1.4" />
              <circle cx="36" cy="28" r="2.5" fill="#ff9900" />
            </g>

            {/* Floating isometric parts cube */}
            <g transform="translate(26, 20)">
              <polygon points="24,28 0,18 24,8 48,18" fill="#fffdf8" fillOpacity="0.9" stroke="rgba(168,138,96,0.45)" strokeWidth="1" />
              <polygon points="0,18 24,28 24,42 0,32" fill="#f3e5cc" />
              <polygon points="48,18 24,28 24,42 48,32" fill="#e2cca8" />
            </g>
          </svg>
        </div>
      </section>

      {/* ── Isometric Floating Quick-Launch Dock (6 tactile tiles) ────── */}
      <section className="gms-iso-dock" aria-label="Quick actions">
        {[
          { href: "/dashboard/jobcards/new",  icon: <Plus size={19} />,       label: "New Job Card",  tone: "gold"   },
          { href: "/dashboard/vehicles/new",  icon: <Car size={19} />,        label: "Add Vehicle",   tone: "amber"  },
          { href: "/dashboard/customers/new", icon: <Users size={19} />,      label: "New Customer",  tone: "sand"   },
          { href: "/dashboard/invoices/new",  icon: <Receipt size={19} />,    label: "New Invoice",   tone: "gold"   },
          { href: "/dashboard/jobcards",      icon: <Kanban size={19} />,     label: "Job Board",     tone: "amber"  },
          { href: "/dashboard/analytics",     icon: <TrendingUp size={19} />, label: "Analytics",     tone: "sand"   },
        ].map(a => (
          <Link key={a.href} href={a.href} className={`gms-iso-tile gms-tone-${a.tone}`}>
            <span className="gms-iso-cube" aria-hidden="true">{a.icon}</span>
            <span className="gms-iso-tile-label">{a.label}</span>
            <ArrowUpRight size={14} className="gms-iso-tile-arr" aria-hidden="true" />
          </Link>
        ))}
      </section>

      {/* ── Primary Live Workshop KPIs (4 Isometric Glass Cards) ──────── */}
      <section className="gms-iso-primary-grid" aria-label="Primary workshop metrics">
        <IsoKpiCard
          icon={<Wrench size={19} />}
          label="Active Jobs"
          value={stats?.activeJobs}
          pct={Math.round(((stats?.activeJobs ?? 0) / totalLoad) * 100)}
          sub="Currently assigned in bays"
          href="/dashboard/jobcards?status=in_progress"
          loading={loading}
          accent="gold"
        />
        <IsoKpiCard
          icon={<Car size={19} />}
          label="Vehicles in Bay"
          value={stats?.vehiclesInBay}
          pct={Math.min(100, Math.round(((stats?.vehiclesInBay ?? 0) / Math.max(1, stats?.totalVehicles ?? 1)) * 100))}
          sub="On-site workshop occupancy"
          href="/dashboard/vehicles"
          loading={loading}
          accent="amber"
        />
        <IsoKpiCard
          icon={<Clock size={19} />}
          label="Pending Queue"
          value={stats?.pendingJobs}
          pct={Math.round(((stats?.pendingJobs ?? 0) / totalLoad) * 100)}
          sub="Awaiting bay or parts"
          href="/dashboard/jobcards?status=pending"
          loading={loading}
          accent="sand"
        />
        <IsoKpiCard
          icon={<CheckCircle2 size={19} />}
          label="Done Today"
          value={stats?.completedToday}
          pct={Math.round(((stats?.completedToday ?? 0) / totalLoad) * 100)}
          sub="Ready for handover / invoice"
          href="/dashboard/jobcards?status=completed"
          loading={loading}
          accent="emerald"
        />
      </section>

      {/* ── Secondary Fleet & Alerts Strip (4 Compact Glass Tiles) ────── */}
      <section className="gms-iso-secondary-grid" aria-label="Fleet and alert counters">
        <IsoMiniCard
          icon={<AlertTriangle size={17} />}
          label="Overdue Jobs"
          value={stats?.overdueJobs}
          href="/dashboard/jobcards?status=pending"
          loading={loading}
          urgent={!!stats && stats.overdueJobs > 0}
        />
        <IsoMiniCard
          icon={<Package size={17} />}
          label="Low Stock Parts"
          value={stats?.lowPartsCount}
          href="/dashboard/parts"
          loading={loading}
          urgent={!!stats && stats.lowPartsCount > 0}
        />
        <IsoMiniCard
          icon={<Users size={17} />}
          label="Total Customers"
          value={stats?.totalCustomers}
          href="/dashboard/customers"
          loading={loading}
        />
        <IsoMiniCard
          icon={<Gauge size={17} />}
          label="Registered Vehicles"
          value={stats?.totalVehicles}
          href="/dashboard/vehicles"
          loading={loading}
        />
      </section>

        </div>{/* /gms-zone-a */}

        {/* ── ZONE B: 3-Camera CCTV Live Monitor & Auto-Log Rail ───── */}
        <CctvRail />
      </div>{/* /gms-ab-layout */}
    </main>
  )
}

function IsoKpiCard({
  icon, label, value, pct, sub, href, loading, accent,
}: {
  icon: React.ReactNode
  label: string
  value: number | undefined
  pct: number
  sub: string
  href: string
  loading: boolean
  accent: "gold" | "amber" | "sand" | "emerald"
}) {
  return (
    <Link href={href} className={`gms-iso-kpi gms-iso-kpi-${accent}`}>
      <div className="gms-iso-kpi-head">
        <span className="gms-iso-kpi-icon" aria-hidden="true">{icon}</span>
        <span className="gms-iso-kpi-label">{label}</span>
        <ArrowUpRight size={15} className="gms-iso-kpi-arr" aria-hidden="true" />
      </div>
      <div className="gms-iso-kpi-val">
        {loading && value === undefined ? "—" : (value ?? 0)}
      </div>
      <div className="gms-iso-kpi-bar">
        <div className="gms-iso-kpi-fill" style={{ width: `${Math.max(6, Math.min(100, pct))}%` }} />
      </div>
      <div className="gms-iso-kpi-sub">{sub}</div>
    </Link>
  )
}

function IsoMiniCard({
  icon, label, value, href, loading, urgent,
}: {
  icon: React.ReactNode
  label: string
  value: number | undefined
  href: string
  loading: boolean
  urgent?: boolean
}) {
  return (
    <Link href={href} className={`gms-iso-mini${urgent ? " is-urgent" : ""}`}>
      <span className="gms-iso-mini-ic" aria-hidden="true">{icon}</span>
      <div className="gms-iso-mini-text">
        <span className="gms-iso-mini-label">{label}</span>
        <strong className="gms-iso-mini-val">{loading && value === undefined ? "—" : (value ?? 0)}</strong>
      </div>
      <ArrowUpRight size={15} className="gms-iso-mini-arr" aria-hidden="true" />
    </Link>
  )
}
