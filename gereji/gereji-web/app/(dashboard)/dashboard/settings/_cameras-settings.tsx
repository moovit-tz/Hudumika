"use client"

/**
 * Settings ▸ CCTV Cameras: the one place cameras are set up, added and removed.
 * The GMS board's CCTV rail only edits a camera that already exists.
 *
 * Shared verbatim by gereji-app (local camera store, camelCase rows) and gereji-web
 * (gereji-api Postgres, snake_case rows), so rows are normalised on read and both key
 * styles are sent on write.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { AlertCircle, Camera, Check, Pencil, Plus, Trash2, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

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
}

type Draft = Omit<Cam, "id" | "code"> & { id?: string; code?: string }

const PROTOCOL_LABEL: Record<Protocol, string> = {
  standby: "Standby (no feed)",
  mjpeg: "IP camera · MJPEG / snapshot URL",
  hls: "HTTP / HLS video stream",
  rtsp_bridge: "RTSP camera via go2rtc / MediaMTX",
  webcam: "This device's camera",
}

const EMPTY: Draft = { name: "", angle: "", protocol: "standby", streamUrl: "", refreshMs: 3000, autoLogMotion: false }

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
  }
}

async function errorOf(res: Response, fallback: string) {
  const body = await res.json().catch(() => ({}))
  return (body as { error?: string }).error ?? fallback
}

export function CamerasSettings({ canEdit }: { canEdit: boolean }) {
  const [cams, setCams] = useState<Cam[]>([])
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/gms/cameras", { cache: "no-store" })
      if (!res.ok) { setError(await errorOf(res, "Couldn't load cameras")); return }
      const d = await res.json()
      setCams((d.cameras ?? []).map(fromRow))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function flash(msg: string) {
    setNotice(msg)
    setTimeout(() => setNotice(null), 3000)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      const isNew = !draft.id
      const res = await fetch("/api/gms/cameras", {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toBody(draft)),
      })
      if (!res.ok) { setError(await errorOf(res, isNew ? "Couldn't add the camera" : "Couldn't save the camera")); return }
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
      if (draft?.id === cam.id) setDraft(null)
      flash(`Removed ${cam.code} ${cam.name}`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const needsUrl = draft && draft.protocol !== "standby" && draft.protocol !== "webcam"

  return (
    <div>
      <div className="st-mb24">
        <div className="st-sec-title">CCTV Cameras</div>
        <div className="st-sec-desc">
          Set up, add and remove the cameras shown on the <Link href="/dashboard/gms">GMS board</Link>. Feeds can be tuned from each tile there; adding and removing happens here.
        </div>
        <div className="st-divider" />
      </div>

      {error && <div className="st-logo-err st-mb20" role="alert">{error}</div>}
      {notice && <div className="st-info-blue st-mb20" role="status">{notice}</div>}

      <div className="st-cam-list">
        {loading ? (
          <div className="st-hint">Loading cameras…</div>
        ) : cams.length === 0 ? (
          <div className="st-cam-empty">
            <Camera size={18} aria-hidden="true" />
            <span>No cameras yet. Add one to show it on the GMS board.</span>
          </div>
        ) : cams.map(cam => (
          <div key={cam.id} className={`st-cam-row${draft?.id === cam.id ? " is-editing" : ""}`}>
            <span className="st-cam-code">{cam.code}</span>
            <div className="st-cam-main">
              <div className="st-cam-name">{cam.name}</div>
              <div className="st-cam-meta">{cam.angle || "No zone set"} · {PROTOCOL_LABEL[cam.protocol] ?? cam.protocol}</div>
            </div>
            <span className={`st-cam-state${cam.protocol !== "standby" ? " is-live" : ""}`}>
              {cam.protocol === "standby" ? "Standby" : "Feed set"}
            </span>
            {confirmId === cam.id ? (
              <div className="st-cam-acts" role="group" aria-label={`Confirm removing ${cam.name}`}>
                <span className="st-cam-confirm">Remove {cam.code}? Its logs are kept.</span>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirmId(null)} disabled={busy}>Keep</button>
                <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => remove(cam)} disabled={busy}>
                  <Trash2 size={13} /> Remove
                </button>
              </div>
            ) : (
              <div className="st-cam-acts">
                <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={!canEdit} onClick={() => { setConfirmId(null); setDraft({ ...cam }) }}>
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

      {!draft && (
        <button type="button" className="g-btn g-btn-primary st-mb20" disabled={!canEdit || loading} onClick={() => { setConfirmId(null); setDraft({ ...EMPTY }) }}>
          <Plus size={15} /> Add camera
        </button>
      )}

      {draft && (
        <form onSubmit={save} className="st-cam-form">
          <div className="st-cam-form-head">
            <strong>{draft.id ? `Edit ${draft.code}` : "New camera"}</strong>
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setDraft(null)} aria-label="Close"><X size={14} /></button>
          </div>
          <div className="st-grid-2">
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-name">Camera name</label>
              <input id="cam-name" className="g-input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Entrance" required minLength={2} maxLength={120} />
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
            {draft.protocol === "mjpeg" && (
              <div className="g-form-group">
                <label className="g-label" htmlFor="cam-refresh">Snapshot refresh (seconds)</label>
                <NumberInput id="cam-refresh" className="g-input" min={1} max={60} value={Math.round(draft.refreshMs / 1000)}
                  onChange={e => setDraft({ ...draft, refreshMs: Math.max(1, Math.min(60, Number(e.target.value) || 3)) * 1000 })} />
              </div>
            )}
          </div>
          {needsUrl && (
            <div className="g-form-group">
              <label className="g-label" htmlFor="cam-url">{draft.protocol === "rtsp_bridge" ? "Bridge URL (HTTP from go2rtc / MediaMTX)" : "Stream URL"}</label>
              <input id="cam-url" className="g-input" value={draft.streamUrl} onChange={e => setDraft({ ...draft, streamUrl: e.target.value })} required maxLength={500}
                placeholder={draft.protocol === "mjpeg" ? "http://192.168.1.50/ISAPI/Streaming/channels/101/picture" : draft.protocol === "rtsp_bridge" ? "http://localhost:1984/api/stream.mp4?src=cam1" : "https://camera-host/stream/cam1.m3u8"} />
            </div>
          )}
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
          <div className="st-cam-form-acts">
            <button type="button" className="g-btn g-btn-ghost" onClick={() => setDraft(null)}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary" disabled={busy}>
              <Check size={14} /> {busy ? "Saving…" : draft.id ? "Save camera" : "Add camera"}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
