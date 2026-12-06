"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import Link from "next/link"
import {
  Car, Users, Receipt, Plus, Wrench,
  Kanban, TrendingUp, AlertTriangle, Clock, CheckCircle2,
  Package, MapPin, ChevronDown, RotateCcw, Loader2,
  Building2, Settings, Gauge, ArrowUpRight,
} from "lucide-react"

type Location  = { id: string; name: string; isDefault: boolean; address: string | null }
type Stats = {
  activeJobs: number; completedToday: number; pendingJobs: number; overdueJobs: number
  vehiclesInBay: number; lowPartsCount: number; totalCustomers: number; totalVehicles: number
}

export function GmsDashboard({ currency, role }: { currency: string; role: string }) {
  const [now, setNow]               = useState(new Date())
  const [locations, setLocations]   = useState<Location[]>([])
  const [activeLocId, setActiveLocId] = useState<string | null>(null)
  const [locOpen, setLocOpen]       = useState(false)
  const locRef = useRef<HTMLDivElement>(null)

  const [stats, setStats]   = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)

  // Live clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // Close location dropdown on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (locRef.current && !locRef.current.contains(e.target as Node)) setLocOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  // Load locations
  useEffect(() => {
    fetch("/api/locations")
      .then(r => r.json())
      .then((data: Location[]) => {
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

  // Auto-refresh every 30 s (POS always-on)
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
  const dateStr = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })

  return (
    <main className="gms-wrap">

      {/* ── Hero banner ───────────────────────────────────────── */}
      <div className="gms-hero">
        {/* Decorative SVG art — positioned absolute behind content */}
        <svg className="gms-hero-art" viewBox="0 0 900 200" aria-hidden="true" fill="none" preserveAspectRatio="none">
          <circle cx="800" cy="100" r="160" fill="white" fillOpacity="0.06" />
          <circle cx="860" cy="20"  r="100" fill="white" fillOpacity="0.05" />
          <circle cx="740" cy="185" r="80"  fill="white" fillOpacity="0.07" />
          <circle cx="900" cy="190" r="120" fill="white" fillOpacity="0.04" />
          <circle cx="20"  cy="185" r="130" fill="white" fillOpacity="0.03" />
          <circle cx="180" cy="-15" r="140" fill="white" fillOpacity="0.03" />
          <path d="M640 0 L615 200" stroke="white" strokeOpacity="0.06" strokeWidth="2" />
          <path d="M675 0 L650 200" stroke="white" strokeOpacity="0.04" strokeWidth="1.5" />
          <path d="M710 0 L685 200" stroke="white" strokeOpacity="0.03" strokeWidth="1" />
        </svg>

        {/* Top row: location switcher + right controls */}
        <div className="gms-hero-toprow">
          <div className="gms-loc-wrap" ref={locRef}>
            <button
              type="button"
              className="gms-loc-btn"
              onClick={() => setLocOpen(v => !v)}
              aria-expanded={locOpen ? "true" : "false"}
              aria-label="Switch location"
            >
              <MapPin size={15} aria-hidden="true" />
              <span>{activeLoc?.name ?? (locations.length > 1 ? "All Locations" : "My Garage")}</span>
              {locations.length > 1 && <ChevronDown size={14} aria-hidden="true" />}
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

          <div className="gms-hero-controls">
            <div className="gms-clock">
              <div className="gms-clock-time">{timeStr}</div>
              <div className="gms-clock-date">{dateStr}</div>
            </div>
            <button
              type="button" className="gms-refresh-btn"
              onClick={fetchStats} disabled={loading}
              aria-label="Refresh dashboard"
            >
              {loading ? <Loader2 size={17} className="gms-spin" /> : <RotateCcw size={20} />}
            </button>
          </div>
        </div>

        {/* Identity + live stats */}
        <div className="gms-hero-content">
          <div className="gms-hero-icon">
            <Wrench size={40} aria-hidden="true" />
          </div>
          <div className="gms-hero-text">
            <h1 className="gms-hero-title">
              {activeLoc?.name ?? "Garage Management"}
            </h1>
            <p className="gms-hero-sub">
              {loading
                ? "Loading operations…"
                : `${stats?.activeJobs ?? 0} active · ${stats?.pendingJobs ?? 0} pending · ${stats?.completedToday ?? 0} done today`}
            </p>
          </div>
        </div>

      </div>

      {/* ── Quick actions ─────────────────────────────────────── */}
      <div className="gms-actions">
        {[
          { href: "/dashboard/jobcards/new",   icon: <Plus size={22} />,      label: "New Job Card",  cls: "gms-act-blue",   spark: "blue"   },
          { href: "/dashboard/vehicles/new",   icon: <Car size={22} />,        label: "Add Vehicle",   cls: "gms-act-teal",   spark: "teal"   },
          { href: "/dashboard/customers/new",  icon: <Users size={22} />,      label: "New Customer",  cls: "gms-act-purple", spark: "purple" },
          { href: "/dashboard/invoices/new",   icon: <Receipt size={22} />,    label: "New Invoice",   cls: "gms-act-amber",  spark: "amber"  },
          { href: "/dashboard/jobcards",        icon: <Kanban size={22} />,     label: "Job Board",     cls: "gms-act-green",  spark: "green"  },
          { href: "/dashboard/analytics",      icon: <TrendingUp size={22} />, label: "Analytics",     cls: "gms-act-red",    spark: "red"    },
        ].map(a => (
          <Link key={a.href} href={a.href} className={`gms-act ${a.cls}`}>
            <div className="gms-act-icon">{a.icon}</div>
            <span className="gms-act-label">{a.label}</span>
            <svg className="gms-act-spark" viewBox="0 0 120 48" preserveAspectRatio="none" aria-hidden="true">
              <path d={SPARKS[a.spark].area} className="gms-act-spark-area" />
              <path d={SPARKS[a.spark].line} className="gms-act-spark-line" />
            </svg>
          </Link>
        ))}
      </div>

      {/* ── Metric grid ───────────────────────────────────────── */}
      <div className="gms-metrics">
        <MetricCard icon={<Wrench        size={20} />} value={stats?.activeJobs}     label="Active Jobs"     color="blue"   href="/dashboard/jobcards?status=in_progress" loading={loading} />
        <MetricCard icon={<CheckCircle2  size={20} />} value={stats?.completedToday}  label="Done Today"     color="green"  href="/dashboard/jobcards?status=completed"   loading={loading} />
        <MetricCard icon={<Clock         size={20} />} value={stats?.pendingJobs}    label="Pending"         color="amber"  href="/dashboard/jobcards?status=pending"     loading={loading} />
        <MetricCard icon={<AlertTriangle size={20} />} value={stats?.overdueJobs}    label="Overdue"         color="red"    href="/dashboard/jobcards?status=pending"     loading={loading} urgent={!!stats && stats.overdueJobs > 0} />
        <MetricCard icon={<Car           size={20} />} value={stats?.vehiclesInBay}  label="Vehicles in Bay" color="teal"   href="/dashboard/vehicles"                    loading={loading} />
        <MetricCard icon={<Package       size={20} />} value={stats?.lowPartsCount}  label="Low Stock"       color={stats && stats.lowPartsCount > 0 ? "red" : "gray"} href="/dashboard/parts" loading={loading} urgent={!!stats && stats.lowPartsCount > 0} />
        <MetricCard icon={<Users         size={20} />} value={stats?.totalCustomers} label="Customers"       color="purple" href="/dashboard/customers"                   loading={loading} />
        <MetricCard icon={<Gauge         size={20} />} value={stats?.totalVehicles}  label="Total Vehicles"  color="teal"   href="/dashboard/vehicles"                    loading={loading} />
      </div>


    </main>
  )
}

const SPARKS: Record<string, { line: string; area: string }> = {
  blue: {
    line: "M0,30 C25,26 50,18 75,12 C95,7 110,6 120,4",
    area: "M0,30 C25,26 50,18 75,12 C95,7 110,6 120,4 L120,48 L0,48 Z",
  },
  green: {
    line: "M0,40 C22,32 42,16 65,10 C85,5 105,8 120,5",
    area: "M0,40 C22,32 42,16 65,10 C85,5 105,8 120,5 L120,48 L0,48 Z",
  },
  amber: {
    line: "M0,8 C18,10 36,20 54,28 C70,33 88,27 105,30 C114,32 118,30 120,30",
    area: "M0,8 C18,10 36,20 54,28 C70,33 88,27 105,30 C114,32 118,30 120,30 L120,48 L0,48 Z",
  },
  red: {
    line: "M0,24 C12,14 24,34 38,12 C50,4 62,30 76,14 C88,4 100,28 112,14 C116,9 119,16 120,14",
    area: "M0,24 C12,14 24,34 38,12 C50,4 62,30 76,14 C88,4 100,28 112,14 C116,9 119,16 120,14 L120,48 L0,48 Z",
  },
  teal: {
    line: "M0,24 C20,18 42,28 64,20 C82,14 102,24 120,18",
    area: "M0,24 C20,18 42,28 64,20 C82,14 102,24 120,18 L120,48 L0,48 Z",
  },
  purple: {
    line: "M0,38 C28,34 52,26 76,18 C96,11 112,8 120,6",
    area: "M0,38 C28,34 52,26 76,18 C96,11 112,8 120,6 L120,48 L0,48 Z",
  },
  gray: {
    line: "M0,22 C22,24 44,17 66,21 C86,25 104,17 120,20",
    area: "M0,22 C22,24 44,17 66,21 C86,25 104,17 120,20 L120,48 L0,48 Z",
  },
}

function MetricCard({
  icon, value, label, color, href, loading, urgent,
}: {
  icon: React.ReactNode
  value: number | string | undefined
  label: string
  color: string
  href: string
  loading: boolean
  urgent?: boolean
}) {
  const sp = SPARKS[color] ?? SPARKS.gray
  return (
    <Link href={href} className={`gms-metric gms-mc-${color}${urgent ? " gms-mc-urgent" : ""}`}>
      <div className="gms-mc-top">
        <span className="gms-mi-icon" aria-hidden="true">{icon}</span>
        <span className="gms-ml">{label}</span>
        <span className="gms-mc-arr" aria-hidden="true"><ArrowUpRight size={14} /></span>
      </div>
      <div className="gms-mv">
        {loading && value === undefined ? <span className="gms-mv-skel" /> : (value ?? "—")}
      </div>
      <svg className="gms-mc-spark" viewBox="0 0 120 48" preserveAspectRatio="none" aria-hidden="true">
        <path d={sp.area} className="gms-mc-spark-area" />
        <path d={sp.line} className="gms-mc-spark-line" />
      </svg>
    </Link>
  )
}
