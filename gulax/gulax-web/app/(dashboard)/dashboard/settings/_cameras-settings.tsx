"use client"

/**
 * Settings ▸ CCTV Cameras: the one place cameras are set up, added and removed.
 * The GMS board's CCTV rail only edits a camera that already exists.
 *
 * Paged to fit (no scrolling) with a location filter: each location usually has several cameras
 * (entry, service area, office). Adding and editing happen in a popup.
 *
 * Shared verbatim by gulax-app (local camera store, camelCase rows) and gulax-web
 * (gulax-api Postgres, snake_case rows), so rows are normalised on read and both key
 * styles are sent on write.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { AlertCircle, Camera, Check, ChevronLeft, ChevronRight, LayoutGrid, MapPin, Pencil, Plus, Search, Trash2, Video, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"
import { CctvWallSettings } from "./_cctv-wall-settings"
import "./cameras-settings.css"

type Protocol = "standby" | "mjpeg" | "hls" | "rtsp_bridge" | "webcam"

type Cam = {
  id: string
  code: string
  name: string
  angle: string
  protocol: Protocol
  streamUrl: string
  refreshMs: number
  autoLogMotion: boolean
  locationId: string | null
}
type Loc = { id: string; name: string; isDefault?: boolean }

type Draft = Omit<Cam, "id" | "code"> & { id?: string; code?: string }

const PROTOCOL_LABEL: Record<Protocol, string> = {
  standby: "Standby (no feed)",
  mjpeg: "IP camera · MJPEG / snapshot URL",
  hls: "HTTP / HLS video stream",
  rtsp_bridge: "RTSP camera via go2rtc / MediaMTX",
  webcam: "This device's camera",
}

const EMPTY: Draft = { name: "", angle: "", protocol: "standby", streamUrl: "", refreshMs: 3000, autoLogMotion: false, locationId: null }
const ROW_H = 66
const NONE = "__none"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromRow(r: any): Cam {
  return {
    id: String(r.id),
    code: String(r.code ?? r.camera_code ?? ""),
    name: String(r.name ?? ""),
    angle: String(r.angle ?? r.zone_label ?? ""),
    protocol: (r.protocol ?? r.mode ?? "standby") as Protocol,
    streamUrl: String(r.streamUrl ?? r.stream_url ?? ""),
    refreshMs: Number(r.refreshMs ?? r.refresh_ms ?? 3000) || 3000,
    autoLogMotion: Boolean(r.autoLogMotion ?? r.auto_log_motion),
    locationId: r.locationId ?? r.location_id ? String(r.locationId ?? r.location_id) : null,
  }
}

function toBody(d: Draft) {
  const url = d.protocol === "standby" || d.protocol === "webcam" ? "" : d.streamUrl.trim()
  return {
    id: d.id,
    name: d.name.trim(),
    angle: d.angle.trim(),
    zone_label: d.angle.trim() || undefined,
    protocol: d.protocol,
    mode: d.protocol,
    streamUrl: url,
    stream_url: url || null,
    refreshMs: d.refreshMs,
    autoLogMotion: d.autoLogMotion,
    auto_log_motion: d.autoLogMotion,
    location_id: d.locationId,
  }
}

async function errorOf(res: Response, fallback: string) {
  const body = await res.json().catch(() => ({}))
  return (body as { error?: string }).error ?? fallback
}

function useBox() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, h }
}

/** Settings ▸ CCTV Cameras: two tabs so neither part has to scroll. */
export function CctvSettings({ canEdit }: { canEdit: boolean }) {
  const [tab, setTab] = useState<"cameras" | "wall">("cameras")
  return (
    <div className="cmx">
      <div className="cmx-head">
        <div>
          <div className="st-sec-title">CCTV Cameras</div>
          <div className="st-sec-desc">Cameras for each location and how the <Link href="/dashboard/gms">GMS board</Link>&apos;s live wall shows them.</div>
        </div>
        <div className="cmx-tabs" role="tablist" aria-label="CCTV settings">
          <button type="button" role="tab" aria-selected={tab === "cameras"} className={tab === "cameras" ? "is-on" : ""} onClick={() => setTab("cameras")}><Video size={14} /> Cameras</button>
          <button type="button" role="tab" aria-selected={tab === "wall"} className={tab === "wall" ? "is-on" : ""} onClick={() => setTab("wall")}><LayoutGrid size={14} /> Wall layout</button>
        </div>
      </div>
      <div className="cmx-body" role="tabpanel">
        {tab === "cameras" ? <CamerasSettings canEdit={canEdit} /> : <CctvWallSettings canEdit={canEdit} />}
      </div>
    </div>
  )
}

export function CamerasSettings({ canEdit }: { canEdit: boolean }) {
  const [cams, setCams] = useState<Cam[]>([])
  const [locs, setLocs] = useState<Loc[]>([])
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loc, setLoc] = useState("all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)
  const box = useBox()

  const load = useCallback(async () => {
    try {
      const [res, lr] = await Promise.all([
        fetch("/api/gms/cameras", { cache: "no-store" }),
        fetch("/api/locations", { cache: "no-store" }).catch(() => null),
      ])
      if (!res.ok) { setError(await errorOf(res, "Couldn't load cameras")); return }
      const d = await res.json()
      setCams((d.cameras ?? []).map(fromRow))
      if (lr?.ok) {
        const l = await lr.json()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setLocs((Array.isArray(l) ? l : l.branches ?? l.locations ?? []).map((x: any) => ({ id: String(x.id), name: String(x.name), isDefault: !!x.isDefault })))
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function flash(msg: string) {
    setNotice(msg)
    setTimeout(() => setNotice(null), 3000)
  }

  // Same rule as Settings > Locations: a camera with no location sits at the default location.
  const defaultLoc = locs.find(l => l.isDefault) ?? null
  const homeOf = useCallback((c: Cam) => c.locationId ?? defaultLoc?.id ?? null, [defaultLoc])
  const locName = useCallback((id: string | null) => (id ? locs.find(l => l.id === id)?.name ?? "Unknown location" : "No location"), [locs])
  const countAt = (id: string | null) => cams.filter(c => homeOf(c) === id).length
  const unplaced = countAt(null)

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return cams.filter(c =>
      (loc === "all" || (loc === NONE ? !homeOf(c) : homeOf(c) === loc)) &&
      (!term || [c.code, c.name, c.angle, locName(homeOf(c))].some(v => v.toLowerCase().includes(term))))
  }, [cams, loc, q, locName, homeOf])
  const per = Math.max(1, Math.floor(box.h / ROW_H))
  const pages = Math.max(1, Math.ceil(shown.length / per))
  const pg = Math.min(page, pages - 1)
  const paged = shown.slice(pg * per, pg * per + per)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    setBusy(true)
    setFormError(null)
    try {
      const isNew = !draft.id
      const res = await fetch("/api/gms/cameras", {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toBody(draft)),
      })
      if (!res.ok) { setFormError(await errorOf(res, isNew ? "Couldn't add the camera" : "Couldn't save the camera")); return }
      setDraft(null)
      flash(isNew ? `Added ${draft.name.trim()}` : `Saved ${draft.name.trim()}`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function remove(cam: Cam) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/gms/cameras?id=${encodeURIComponent(cam.id)}`, { method: "DELETE" })
      if (!res.ok) { setError(await errorOf(res, "Couldn't remove the camera")); return }
      setConfirmId(null)
      flash(`Removed ${cam.code} ${cam.name}`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  function openNew() {
    setConfirmId(null); setFormError(null)
    setDraft({ ...EMPTY, locationId: loc !== "all" && loc !== NONE ? loc : locs.length === 1 ? locs[0].id : null })
  }

  return (
    <div className="cmx-cams">
      <div className="cmx-toolbar">
        <label className="cmx-field">
          <MapPin size={14} aria-hidden="true" />
          <select value={loc} onChange={e => { setLoc(e.target.value); setPage(0) }} aria-label="Location">
            <option value="all">All locations ({cams.length})</option>
            {locs.map(l => <option key={l.id} value={l.id}>{l.name} ({countAt(l.id)})</option>)}
            {unplaced > 0 && <option value={NONE}>No location ({unplaced})</option>}
          </select>
        </label>
        <label className="cmx-field is-grow">
          <Search size={14} aria-hidden="true" />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(0) }} placeholder="Search cameras" aria-label="Search cameras" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search"><X size={13} /></button>}
        </label>
        <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!canEdit || loading} onClick={openNew}>
          <Plus size={14} /> Add camera
        </button>
      </div>

      {error && <div className="st-logo-err cmx-msg" role="alert">{error}</div>}
      {notice && <div className="st-info-blue cmx-msg" role="status">{notice}</div>}

      <div ref={box.ref} className="cmx-list">
        {loading ? (
          <div className="st-hint">Loading cameras…</div>
        ) : shown.length === 0 ? (
          <div className="st-cam-empty">
            <Camera size={18} aria-hidden="true" />
            <span>{cams.length === 0 ? "No cameras yet. Add one to show it on the GMS board." : "No camera matches. Try another location or search."}</span>
          </div>
        ) : paged.map(cam => (
          <div key={cam.id} className="cmx-row">
            <span className="st-cam-code">{cam.code}</span>
            <div className="cmx-main">
              <div className="cmx-name">{cam.name}</div>
              <div className="cmx-meta">
                <span className={`cmx-loc${homeOf(cam) ? "" : " is-none"}`} title={!cam.locationId && defaultLoc ? "Not placed, so it shows at the default location" : undefined}><MapPin size={11} aria-hidden="true" />{locName(homeOf(cam))}{!cam.locationId && defaultLoc ? " · default" : ""}</span>
                <span>{cam.angle || "No zone set"}</span>
                <span>{PROTOCOL_LABEL[cam.protocol] ?? cam.protocol}</span>
              </div>
            </div>
            {confirmId === cam.id ? (
              <div className="cmx-acts" role="group" aria-label={`Confirm removing ${cam.name}`}>
                <span className="st-cam-confirm">Remove {cam.code}? Its logs are kept.</span>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirmId(null)} disabled={busy}>Keep</button>
                <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => remove(cam)} disabled={busy}><Trash2 size={13} /> Remove</button>
              </div>
            ) : (
              <div className="cmx-acts">
                <span className={`cmx-state${cam.protocol !== "standby" ? " is-live" : ""}`}>{cam.protocol === "standby" ? "Standby" : "Feed set"}</span>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={!canEdit} onClick={() => { setConfirmId(null); setFormError(null); setDraft({ ...cam }) }}>
                  <Pencil size={13} /> Edit
                </button>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={!canEdit} onClick={() => setConfirmId(cam.id)} aria-label={`Remove ${cam.name}`}>
                  <Trash2 size={13} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="cmx-pager-row">
        <span>{shown.length === 0 ? "0 cameras" : `${pg * per + 1}–${Math.min(shown.length, pg * per + per)} of ${shown.length} camera${shown.length === 1 ? "" : "s"}`}{unplaced > 0 && loc === "all" ? ` · ${unplaced} without a location` : ""}</span>
        {pages > 1 && (
          <div className="cmx-pager">
            <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous cameras"><ChevronLeft size={15} /></button>
            <span>{pg + 1} / {pages}</span>
            <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next cameras"><ChevronRight size={15} /></button>
          </div>
        )}
      </div>

      {draft && <CameraForm draft={draft} setDraft={setDraft} locs={locs} busy={busy} error={formError} onSubmit={save} onClose={() => setDraft(null)} />}
    </div>
  )
}

function CameraForm({ draft, setDraft, locs, busy, error, onSubmit, onClose }: {
  draft: Draft; setDraft: (d: Draft) => void; locs: Loc[]; busy: boolean; error: string | null
  onSubmit: (e: React.FormEvent) => void; onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  const needsUrl = draft.protocol !== "standby" && draft.protocol !== "webcam"
  if (typeof document === "undefined") return null
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <form className="g-modal cmx-modal" role="dialog" aria-modal="true" aria-label={draft.id ? `Edit ${draft.code}` : "New camera"} onSubmit={onSubmit}>
        <div className="g-modal-header">
          <div className="g-modal-title">{draft.id ? `Edit ${draft.code}` : "New camera"}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="cmx-modal-body">
          {error && <div className="st-logo-err" role="alert">{error}</div>}
          <div className="cmx-grid">
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-loc">Location</label>
              <select id="cam-loc" className="g-select" value={draft.locationId ?? ""} onChange={e => setDraft({ ...draft, locationId: e.target.value || null })}>
                <option value="">{(() => { const d = locs.find(l => l.isDefault); return d ? `Default location (${d.name})` : "No location" })()}</option>
                {locs.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-name">Camera name</label>
              <input id="cam-name" className="g-input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Entrance, Service area, Office" required minLength={2} maxLength={120} autoFocus />
            </div>
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-angle">Angle / zone</label>
              <input id="cam-angle" className="g-input" value={draft.angle} onChange={e => setDraft({ ...draft, angle: e.target.value })} placeholder="Main gate · Entry lane" maxLength={120} />
            </div>
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-proto">Feed source</label>
              <select id="cam-proto" className="g-select" value={draft.protocol} onChange={e => setDraft({ ...draft, protocol: e.target.value as Protocol })}>
                {(Object.keys(PROTOCOL_LABEL) as Protocol[]).map(p => <option key={p} value={p}>{PROTOCOL_LABEL[p]}</option>)}
              </select>
            </div>
            {needsUrl && (
              <div className={`g-form-group${draft.protocol === "mjpeg" ? "" : " cmx-full"}`}>
                <label className="g-label" htmlFor="cam-url">{draft.protocol === "rtsp_bridge" ? "Bridge URL (HTTP from go2rtc / MediaMTX)" : "Stream URL"}</label>
                <input id="cam-url" className="g-input" value={draft.streamUrl} onChange={e => setDraft({ ...draft, streamUrl: e.target.value })} required maxLength={500}
                  placeholder={draft.protocol === "mjpeg" ? "http://192.168.1.50/ISAPI/Streaming/channels/101/picture" : draft.protocol === "rtsp_bridge" ? "http://localhost:1984/api/stream.mp4?src=cam1" : "https://camera-host/stream/cam1.m3u8"} />
              </div>
            )}
            {draft.protocol === "mjpeg" && (
              <div className="g-form-group">
                <label className="g-label" htmlFor="cam-refresh">Snapshot refresh (seconds)</label>
                <NumberInput id="cam-refresh" className="g-input" min={1} max={60} value={Math.round(draft.refreshMs / 1000)}
                  onChange={e => setDraft({ ...draft, refreshMs: Math.max(1, Math.min(60, Number(e.target.value) || 3)) * 1000 })} />
              </div>
            )}
          </div>
          {draft.protocol === "rtsp_bridge" && (
            <div className="st-hint st-cam-hint">
              <AlertCircle size={13} aria-hidden="true" />
              <span>Browsers can&apos;t play <code>rtsp://</code> directly. Run the camera through go2rtc or MediaMTX and paste the HTTP URL it gives you.</span>
            </div>
          )}
          <label className="st-cam-check">
            <input type="checkbox" checked={draft.autoLogMotion} onChange={e => setDraft({ ...draft, autoLogMotion: e.target.checked })} />
            <span>Log motion and capture events automatically</span>
          </label>
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>
            <Check size={14} /> {busy ? "Saving…" : draft.id ? "Save camera" : "Add camera"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
