"use client"

import { useState, useEffect, useRef } from "react"
import styles from "./locations.module.css"
import { Header } from "@/components/layout/header"
import {
  MapPin, Plus, Pencil, Check, X, Star, Building2,
  CheckCircle2, LocateFixed, ExternalLink, Search, Loader2,
} from "lucide-react"

type Location = {
  id: string; name: string; address: string | null; code: string; type: string; isDefault: boolean
}

type PlaceHit = {
  display_name: string
  lat: string
  address?: { city?: string; town?: string; village?: string; suburb?: string }
  lon: string
}

function placeArea(place: PlaceHit) {
  const address = place.address
  const city = address?.city || address?.town || address?.village
  return [address?.suburb, city].filter(Boolean).join(", ") || place.display_name.split(",")[0]
}

export default function LocationsPage() {
  const [locations, setLocations] = useState<Location[]>([])
  const [query, setQuery] = useState("")
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading]     = useState(true)
  const [showAdd, setShowAdd]     = useState(false)
  const [editId, setEditId]       = useState<string | null>(null)
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState("")
  const [notice, setNotice]       = useState("")

  // form state
  const [fname, setFname]         = useState("")
  const [faddr, setFaddr]         = useState("")
  // Google Maps address picker state
  const [coords, setCoords]         = useState<{ lat: number; lon: number } | null>(null)
  const [showMap, setShowMap]       = useState(true)
  const [addrHits, setAddrHits]     = useState<PlaceHit[]>([])
  const [addressQuery, setAddressQuery] = useState("")
  const [searchingAddr, setSearchingAddr] = useState(false)
  const [locatingGps, setLocatingGps]     = useState(false)
  const addrWrapRef = useRef<HTMLDivElement>(null)

  function load() {
    return fetch("/api/locations")
      .then(async res => {
        if (!res.ok) throw new Error()
        const data = await res.json()
        if (!Array.isArray(data)) throw new Error()
        setLocations(data)
        setLoadError(false)
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false))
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
    const q = addressQuery.trim()
    if (!showAdd || q.length < 3) return
    let cancelled = false
    const t = setTimeout(async () => {
      setSearchingAddr(true)
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&countrycodes=tz,ke,ug,rw,bi,zm,cd,mw&q=${encodeURIComponent(q)}`,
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
  }, [addressQuery, showAdd])

  function openAdd() {
    setFname(""); setFaddr("")
    setCoords(null); setAddrHits([]); setAddressQuery(""); setSearchingAddr(false); setShowMap(true)
    setEditId(null); setError(""); setNotice(""); setShowAdd(true)
  }

  function openEdit(l: Location) {
    setFname(l.name); setFaddr(l.address === "—" ? "" : l.address ?? "")
    setCoords(null); setAddrHits([]); setAddressQuery(""); setSearchingAddr(false); setShowMap(true)
    setEditId(l.id); setError(""); setNotice(""); setShowAdd(true)
  }

  function cancelForm() { setShowAdd(false); setEditId(null); setError(""); setAddrHits([]) }

  function pickPlace(hit: PlaceHit) {
    setAddressQuery("")
    setFaddr(placeArea(hit))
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
            if (d.display_name) setFaddr(placeArea(d))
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
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fname.trim(),
          address: faddr.trim() || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? "Failed to save location"); return }
      setQuery("")
      await load()
      setNotice(editId ? `Updated "${fname.trim()}".` : `Added "${fname.trim()}".`)
      cancelForm()
    } catch { setError("Network error while saving location.") }
    finally { setSaving(false) }
  }

  const filtered = locations.filter(l =>
    [l.name, l.address, l.code, l.type].some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))
  )
  const mapQuery = coords
    ? `${coords.lat},${coords.lon}`
    : (faddr.trim() || fname.trim() || "Dar es Salaam, Tanzania")
  const googleEmbedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(mapQuery)}&t=&z=15&ie=UTF8&iwloc=&output=embed`
  const googleOpenUrl  = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`

  return (
    <>
      <Header title="Locations" />
      <main className={`g-main ${styles.page}`}>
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
          <form onSubmit={handleSave} className={`g-card ${styles.editor}`}>
            <div className="loc-iso-form-head">
              <div>
                <h2 className="loc-iso-form-title">{editId ? "Edit location" : "Add location"}</h2>
                <p className="loc-iso-form-sub">Enter the branch name and the city or area it serves.</p>
              </div>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={cancelForm}>
                <X size={14} /> Close
              </button>
            </div>

            <div className={styles.fields}>
              {/* Branch Name */}
              <div className="g-form-group" style={{ marginBottom: 0 }}>
                <label className="g-label" htmlFor="loc-name">Branch name</label>
                <input
                  id="loc-name"
                  className="g-input"
                  type="text"
                  value={fname}
                  onChange={e => setFname(e.target.value)}
                  placeholder="e.g. Masaki Service Centre"
                  maxLength={255}
                  required
                  autoFocus
                />
              </div>

              {/* Google Maps Address Search */}
              <div className="g-form-group" style={{ marginBottom: 0, position: "relative" }} ref={addrWrapRef}>
                <label className="g-label" htmlFor="loc-addr">City or area</label>
                <div className="loc-addr-wrap">
                  <Search size={15} className="loc-addr-ic" aria-hidden="true" />
                  <input
                    id="loc-addr"
                    className="g-input loc-addr-input"
                    type="text"
                    value={faddr}
                    onChange={e => {
                      setFaddr(e.target.value)
                      setAddressQuery(e.target.value)
                      setAddrHits([])
                      setSearchingAddr(false)
                      setCoords(null)
                    }}
                    maxLength={100}
                    required
                    placeholder="e.g. Masaki, Dar es Salaam"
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
                        <MapPin size={14} style={{ color: "var(--g-text-muted)", flexShrink: 0, marginTop: 2 }} />
                        <span>{hit.display_name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

            </div>

            {/* Embedded Live Google Map Preview */}
            {showMap && (
              <div className="loc-map-box">
                <div className={styles.mapBar}>
                  <span className="loc-map-label">
                    <MapPin size={14} />
                    <strong>Map preview</strong> {mapQuery}
                  </span>
                  <div className={styles.actions}>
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

        {!showAdd && (
          <section className={`g-card ${styles.directory}`} aria-labelledby="branch-directory">
            <div className={styles.toolbar}>
              <div className={styles.heading}>
                <h2 id="branch-directory">Branch directory</h2>
                {!loading && !loadError && <span className={styles.count}>{locations.length}</span>}
              </div>
              <div className={styles.actions}>
                <label className={styles.search}>
                  <Search size={16} aria-hidden="true" />
                  <input aria-label="Search branches" type="search" placeholder="Search branches" value={query} onChange={e => setQuery(e.target.value)} />
                </label>
                <button type="button" className="g-btn g-btn-primary" onClick={openAdd}><Plus size={16} /> Add location</button>
              </div>
            </div>
            {loading ? <p className={styles.state} role="status">Loading locations…</p>
              : loadError ? <div className={styles.state} role="alert">Couldn’t load locations. <button className="g-btn g-btn-outline" onClick={() => { setLoading(true); void load() }}>Retry</button></div>
              : !filtered.length ? <p className={styles.state}>{locations.length ? "No branches match your search." : "Add your first location to start your branch directory."}</p>
              : <ul className={styles.grid}>
                {filtered.map(l => {
                  const area = l.address && l.address !== "—" ? l.address : null
                  return <li className={styles.branch} key={l.id}>
                    <div className={styles.identity}>
                      <span className={styles.icon}><Building2 size={23} aria-hidden="true" /></span>
                      {l.isDefault && <span className={styles.badge}><Star size={12} /> Default</span>}
                    </div>
                    <div className={styles.meta}>{[l.type, l.code].filter(Boolean).join(" · ")}</div>
                    <h3>{l.name}</h3>
                    <p className={styles.address}><MapPin size={16} /> {area || "Area not recorded"}</p>
                    <div className={styles.footer}>
                      {area && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(area)}`} target="_blank" rel="noreferrer">View map <ExternalLink size={14} /></a>}
                      <button type="button" className="g-btn g-btn-outline" onClick={() => openEdit(l)} aria-label={`Edit ${l.name}`}><Pencil size={14} /> Edit</button>
                    </div>
                  </li>
                })}
              </ul>}
          </section>
        )}
      </main>
    </>
  )
}
