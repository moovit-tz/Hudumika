"use client"

import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import {
  MapPin, Plus, Pencil, Trash2, Check, X, Star, Phone, Building2,
  ArrowLeft, CheckCircle2, LocateFixed, ExternalLink, Search, Loader2,
} from "lucide-react"

type Location = {
  id: string; name: string; address: string | null; phone: string | null; isDefault: boolean
}

type PlaceHit = {
  display_name: string
  lat: string
  lon: string
}

const DIAL_CODES = [
  { code: "+255", flag: "🇹🇿", label: "TZ +255" },
  { code: "+254", flag: "🇰🇪", label: "KE +254" },
  { code: "+256", flag: "🇺🇬", label: "UG +256" },
  { code: "+250", flag: "🇷🇼", label: "RW +250" },
  { code: "+257", flag: "🇧🇮", label: "BI +257" },
  { code: "+260", flag: "🇿🇲", label: "ZM +260" },
  { code: "+243", flag: "🇨🇩", label: "CD +243" },
]

function splitPhone(raw: string | null): { dial: string; local: string } {
  const s = (raw ?? "").trim()
  if (!s) return { dial: "+255", local: "" }
  for (const d of DIAL_CODES) {
    if (s.startsWith(d.code)) {
      return { dial: d.code, local: s.slice(d.code.length).trim() }
    }
    const noPlus = d.code.slice(1)
    if (s.startsWith(noPlus) && s.length > 9) {
      return { dial: d.code, local: s.slice(noPlus.length).trim() }
    }
  }
  return { dial: "+255", local: s.replace(/^0+/, "") }
}

function formatFullPhone(dial: string, local: string): string | null {
  const digits = local.replace(/[^\d]/g, "")
  if (!digits) return null
  const dialDigits = dial.replace("+", "")
  let cleaned = digits
  if (cleaned.startsWith(dialDigits) && cleaned.length > 9) cleaned = cleaned.slice(dialDigits.length)
  cleaned = cleaned.replace(/^0+/, "")
  if (!cleaned) return null
  // Format cleanly as XXX XXX XXX
  const grouped = cleaned.replace(/(\d{3})(\d{3})(\d+)/, "$1 $2 $3")
  return `${dial} ${grouped}`
}

export default function LocationsPage() {
  const [locations, setLocations] = useState<Location[]>([])
  const [loading, setLoading]     = useState(true)
  const [showAdd, setShowAdd]     = useState(false)
  const [editId, setEditId]       = useState<string | null>(null)
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState("")
  const [notice, setNotice]       = useState("")

  // form state
  const [fname, setFname]         = useState("")
  const [faddr, setFaddr]         = useState("")
  const [dialCode, setDialCode]   = useState("+255")
  const [localPhone, setLocalPhone] = useState("")
  const [fdefault, setFdefault]   = useState(false)

  // Google Maps address picker state
  const [coords, setCoords]         = useState<{ lat: number; lon: number } | null>(null)
  const [showMap, setShowMap]       = useState(true)
  const [addrHits, setAddrHits]     = useState<PlaceHit[]>([])
  const [searchingAddr, setSearchingAddr] = useState(false)
  const [locatingGps, setLocatingGps]     = useState(false)
  const addrWrapRef = useRef<HTMLDivElement>(null)

  async function load() {
    setLoading(true)
    try {
      const data = await fetch("/api/locations").then(r => r.json())
      setLocations(Array.isArray(data) ? data : [])
    } catch {}
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  // Close address autocomplete on outside click
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (addrWrapRef.current && !addrWrapRef.current.contains(e.target as Node)) setAddrHits([])
    }
    document.addEventListener("mousedown", onDocClick)
    return () => document.removeEventListener("mousedown", onDocClick)
  }, [])

  // Debounced East & Central Africa address autocomplete
  useEffect(() => {
    const q = faddr.trim()
    if (!showAdd || q.length < 3) { setAddrHits([]); return }
    let cancelled = false
    const t = setTimeout(async () => {
      setSearchingAddr(true)
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=tz,ke,ug,rw,bi,zm,cd,mw&q=${encodeURIComponent(q)}`,
          { headers: { Accept: "application/json" } },
        )
        if (res.ok && !cancelled) {
          const items = (await res.json()) as PlaceHit[]
          setAddrHits(Array.isArray(items) ? items : [])
        }
      } catch {
        if (!cancelled) setAddrHits([])
      } finally {
        if (!cancelled) setSearchingAddr(false)
      }
    }, 350)
    return () => { cancelled = true; clearTimeout(t) }
  }, [faddr, showAdd])

  function openAdd() {
    setFname(""); setFaddr(""); setDialCode("+255"); setLocalPhone("")
    setCoords(null); setAddrHits([]); setShowMap(true)
    setFdefault(locations.length === 0)
    setEditId(null); setError(""); setNotice(""); setShowAdd(true)
  }

  function openEdit(l: Location) {
    const parsed = splitPhone(l.phone)
    setFname(l.name); setFaddr(l.address ?? ""); setDialCode(parsed.dial); setLocalPhone(parsed.local)
    setCoords(null); setAddrHits([]); setShowMap(true)
    setFdefault(l.isDefault)
    setEditId(l.id); setError(""); setNotice(""); setShowAdd(true)
  }

  function cancelForm() { setShowAdd(false); setEditId(null); setError(""); setAddrHits([]) }

  function pickPlace(hit: PlaceHit) {
    setFaddr(hit.display_name)
    setCoords({ lat: Number(hit.lat), lon: Number(hit.lon) })
    setAddrHits([])
    setShowMap(true)
  }

  function useCurrentGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Browser geolocation is unavailable on this device.")
      return
    }
    setLocatingGps(true); setError("")
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords
        setCoords({ lat: latitude, lon: longitude })
        setShowMap(true)
        try {
          const r = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`,
            { headers: { Accept: "application/json" } },
          )
          if (r.ok) {
            const d = await r.json()
            if (d.display_name) setFaddr(d.display_name)
          }
        } catch {
          setFaddr(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`)
        } finally {
          setLocatingGps(false)
        }
      },
      () => {
        setError("Could not read GPS location — allow location access or search above.")
        setLocatingGps(false)
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  async function handleSave(e?: React.FormEvent) {
    e?.preventDefault()
    if (!fname.trim()) { setError("Branch name is required."); return }
    setSaving(true); setError(""); setNotice("")
    try {
      const url    = editId ? `/api/locations/${editId}` : "/api/locations"
      const method = editId ? "PATCH" : "POST"
      const fullPhone = formatFullPhone(dialCode, localPhone)
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fname.trim(),
          address: faddr.trim() || null,
          phone: fullPhone,
          isDefault: fdefault,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? "Failed to save location"); return }
      await load()
      setNotice(editId ? `Updated "${fname.trim()}".` : `Added "${fname.trim()}".`)
      cancelForm()
    } catch { setError("Network error while saving location.") }
    finally { setSaving(false) }
  }

  async function handleDelete(l: Location) {
    if (!confirm(`Remove branch "${l.name}"?`)) return
    setError(""); setNotice("")
    const res = await fetch(`/api/locations/${l.id}`, { method: "DELETE" })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      setError(d.error ?? "Couldn't remove this branch.")
    } else {
      setNotice(`Removed "${l.name}".`)
    }
    await load()
  }

  async function setDefault(l: Location) {
    setError(""); setNotice("")
    const res = await fetch(`/api/locations/${l.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: true }),
    })
    if (res.ok) setNotice(`"${l.name}" is now your default branch.`)
    await load()
  }

  const defaultBranch = locations.find(l => l.isDefault) ?? locations[0]
  const mapQuery = coords
    ? `${coords.lat},${coords.lon}`
    : (faddr.trim() || fname.trim() || "Dar es Salaam, Tanzania")
  const googleEmbedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(mapQuery)}&t=&z=15&ie=UTF8&iwloc=&output=embed`
  const googleOpenUrl  = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`

  return (
    <>
      <Header title="Locations" />
      <main className="g-main">
        {/* ── Page Header ───────────────────────────────────────────── */}
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div style={{ marginBottom: 8 }}>
              <Link href="/dashboard/settings" className="g-btn g-btn-outline g-btn-sm" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <ArrowLeft size={14} /> Settings
              </Link>
            </div>
            <h1 className="jc-page-title">
              Branches &amp; <span className="jc-page-title-accent">Locations</span>.
            </h1>
            <p className="jc-page-sub">Manage your garage branches, service bays and regional hubs</p>
          </div>
          <div className="jc-page-actions">
            {!showAdd && (
              <button type="button" className="g-btn g-btn-primary" onClick={openAdd}>
                <Plus size={15} /> Add Location
              </button>
            )}
          </div>
        </div>

        {/* ── KPI Strip ─────────────────────────────────────────────── */}
        <div className="loc-iso-kpis">
          <div className="loc-iso-kpi">
            <span className="loc-iso-kpi-ic"><Building2 size={18} /></span>
            <div>
              <div className="loc-iso-kpi-lbl">Active Branches</div>
              <div className="loc-iso-kpi-val">{loading ? "—" : locations.length}</div>
            </div>
          </div>
          <div className="loc-iso-kpi">
            <span className="loc-iso-kpi-ic loc-iso-kpi-gold"><Star size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <div className="loc-iso-kpi-lbl">Default Service Centre</div>
              <div className="loc-iso-kpi-val loc-iso-kpi-text">{loading ? "—" : (defaultBranch?.name ?? "Not set")}</div>
            </div>
          </div>
          <div className="loc-iso-kpi">
            <span className="loc-iso-kpi-ic"><MapPin size={18} /></span>
            <div>
              <div className="loc-iso-kpi-lbl">Yard &amp; Job Card Routing</div>
              <div className="loc-iso-kpi-val loc-iso-kpi-text">Multi-branch ready</div>
            </div>
          </div>
        </div>

        {notice && (
          <div className="loc-iso-banner loc-iso-banner-ok" role="status">
            <CheckCircle2 size={16} />
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button>
          </div>
        )}

        {error && !showAdd && (
          <div className="loc-iso-banner loc-iso-banner-err" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button>
          </div>
        )}

        {/* ── Add / Edit Frosted-Glass Form Card ────────────────────── */}
        {showAdd && (
          <form onSubmit={handleSave} className="loc-iso-form">
            <div className="loc-iso-form-head">
              <div>
                <h2 className="loc-iso-form-title">{editId ? "Edit Branch Location" : "Add New Branch Location"}</h2>
                <p className="loc-iso-form-sub">Search or pin an address on Google Maps and enter the local phone number — country code is added automatically.</p>
              </div>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={cancelForm}>
                <X size={14} /> Close
              </button>
            </div>

            <div className="loc-iso-form-grid">
              {/* Branch Name */}
              <div className="g-form-group" style={{ marginBottom: 0 }}>
                <label className="g-label" htmlFor="loc-name">Location Name *</label>
                <input
                  id="loc-name"
                  className="g-input"
                  type="text"
                  value={fname}
                  onChange={e => setFname(e.target.value)}
                  placeholder="e.g. Masaki Service Centre"
                  required
                  autoFocus
                />
              </div>

              {/* Google Maps Address Search */}
              <div className="g-form-group" style={{ marginBottom: 0, position: "relative" }} ref={addrWrapRef}>
                <label className="g-label" htmlFor="loc-addr">Physical Address (Google Maps)</label>
                <div className="loc-addr-wrap">
                  <Search size={15} className="loc-addr-ic" aria-hidden="true" />
                  <input
                    id="loc-addr"
                    className="g-input loc-addr-input"
                    type="text"
                    value={faddr}
                    onChange={e => { setFaddr(e.target.value); setCoords(null) }}
                    placeholder="Search street, area or landmark…"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="loc-gps-btn"
                    onClick={useCurrentGps}
                    disabled={locatingGps}
                    title="Use my current GPS location"
                    aria-label="Use my current GPS location"
                  >
                    {locatingGps || searchingAddr ? <Loader2 size={15} className="gms-spin" /> : <LocateFixed size={15} />}
                  </button>
                </div>

                {addrHits.length > 0 && (
                  <div className="g-dropdown loc-addr-menu" role="listbox" aria-label="Address suggestions">
                    {addrHits.map((hit, i) => (
                      <button
                        key={`${hit.lat}-${hit.lon}-${i}`}
                        type="button"
                        role="option"
                        aria-selected="false"
                        className="g-dropdown-item loc-addr-opt"
                        onClick={() => pickPlace(hit)}
                      >
                        <MapPin size={14} style={{ color: "#b86b00", flexShrink: 0, marginTop: 2 }} />
                        <span>{hit.display_name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Phone with pre-configured +255 prefix */}
              <div className="g-form-group" style={{ marginBottom: 0 }}>
                <label className="g-label" htmlFor="loc-phone">Branch Phone</label>
                <div className="loc-phone-wrap">
                  <select
                    className="g-select loc-dial-sel"
                    value={dialCode}
                    onChange={e => setDialCode(e.target.value)}
                    aria-label="Country dial code"
                  >
                    {DIAL_CODES.map(d => (
                      <option key={d.code} value={d.code}>{d.flag} {d.code}</option>
                    ))}
                  </select>
                  <input
                    id="loc-phone"
                    className="g-input loc-phone-input"
                    type="tel"
                    inputMode="numeric"
                    value={localPhone}
                    onChange={e => setLocalPhone(e.target.value.replace(/[^\d\s-]/g, ""))}
                    placeholder="712 345 678"
                  />
                </div>
              </div>
            </div>

            {/* Embedded Live Google Map Preview */}
            {showMap && (
              <div className="loc-map-box">
                <div className="loc-map-bar">
                  <span className="loc-map-label">
                    <MapPin size={14} color="#b86b00" />
                    <strong>Google Maps Pin:</strong> {mapQuery}
                  </span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={useCurrentGps} disabled={locatingGps}>
                      <LocateFixed size={13} /> {locatingGps ? "Locating…" : "Use My Location"}
                    </button>
                    <a href={googleOpenUrl} target="_blank" rel="noreferrer" className="g-btn g-btn-outline g-btn-sm">
                      <ExternalLink size={13} /> Open in Google Maps
                    </a>
                  </div>
                </div>
                <iframe
                  title="Google Maps Branch Location"
                  src={googleEmbedUrl}
                  className="loc-map-iframe"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            )}

            <div className="loc-iso-form-foot">
              <label className="loc-iso-default-toggle">
                <input type="checkbox" checked={fdefault} onChange={e => setFdefault(e.target.checked)} />
                <span>Set as default workspace branch</span>
              </label>

              {error && <span className="loc-iso-form-err" role="alert">{error}</span>}

              <div style={{ display: "flex", gap: 10, marginLeft: "auto" }}>
                <button type="button" className="g-btn g-btn-outline" onClick={cancelForm}>Cancel</button>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  <Check size={15} /> {saving ? "Saving…" : editId ? "Save Changes" : "Create Location"}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* ── Branch Cards Grid ─────────────────────────────────────── */}
        {loading ? (
          <div className="g-card" style={{ padding: 40, textAlign: "center", color: "var(--g-text-muted)" }}>
            Loading branch locations…
          </div>
        ) : locations.length === 0 ? (
          <div className="g-card" style={{ padding: "52px 24px", textAlign: "center" }}>
            <div style={{ display: "inline-grid", placeItems: "center", width: 56, height: 56, borderRadius: 16, background: "rgba(255, 153, 0, 0.14)", color: "#b86b00", marginBottom: 14 }}>
              <MapPin size={26} />
            </div>
            <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>No branches configured yet</h2>
            <p style={{ margin: "0 0 20px", fontSize: 13.5, color: "var(--g-text-muted)" }}>
              Add your main garage or regional service centres to route job cards and yard bays.
            </p>
            <button type="button" className="g-btn g-btn-primary" onClick={openAdd}>
              <Plus size={15} /> Add First Location
            </button>
          </div>
        ) : (
          <div className="loc-iso-grid">
            {locations.map(l => (
              <div key={l.id} className={`loc-iso-card${l.isDefault ? " is-default" : ""}`}>
                <div className="loc-iso-card-top">
                  <span className="loc-iso-pin">
                    <MapPin size={19} />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="loc-iso-name-row">
                      <h3 className="loc-iso-name">{l.name}</h3>
                      {l.isDefault && (
                        <span className="loc-iso-default-pill">
                          <Star size={11} /> Default
                        </span>
                      )}
                    </div>
                    <div className="loc-iso-meta">
                      {l.address ? (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address)}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "inherit", textDecoration: "none" }}
                          title="View on Google Maps"
                        >
                          {l.address}
                        </a>
                      ) : (
                        <span style={{ opacity: 0.6 }}>No address recorded</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="loc-iso-card-foot">
                  <span className="loc-iso-phone">
                    <Phone size={13} /> {l.phone || "No phone listed"}
                  </span>
                  <div className="loc-iso-actions">
                    {!l.isDefault && (
                      <button type="button" className="loc-iso-act" onClick={() => setDefault(l)} title="Set as default branch" aria-label={`Set ${l.name} as default`}>
                        <Star size={15} />
                      </button>
                    )}
                    <button type="button" className="loc-iso-act" onClick={() => openEdit(l)} title="Edit branch" aria-label={`Edit ${l.name}`}>
                      <Pencil size={15} />
                    </button>
                    <button type="button" className="loc-iso-act is-danger" onClick={() => handleDelete(l)} title="Remove branch" aria-label={`Remove ${l.name}`}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </>
  )
}
