"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import Link from "next/link"
import {
  Camera, Video, Settings, Aperture, Activity, Check, X,
  Radio, Maximize2, Minimize2, RefreshCw, AlertCircle, Eye, Download,
} from "lucide-react"

export type CctvCamera = {
  id: string
  slot: number
  code: string
  name: string
  angle: string
  protocol: "mjpeg" | "hls" | "rtsp_bridge" | "webcam" | "standby"
  streamUrl: string
  refreshMs: number
  autoLogMotion: boolean
  enabled: boolean
}

export type CctvLog = {
  id: string
  cameraId: string
  cameraCode: string
  cameraName: string
  eventType: string
  severity: "info" | "warning" | "alert"
  message: string
  plate: string | null
  createdAt: number
}

function fmtLogTime(sec: number) {
  return new Date(sec * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  })
}

const EVENT_LABEL: Record<string, string> = {
  vehicle_entry: "Entry",
  bay_activity: "Bay",
  motion: "Motion",
  snapshot: "Snapshot",
  config: "Config",
}

export function CctvRail() {
  const [cameras, setCameras]       = useState<CctvCamera[]>([])
  const [logs, setLogs]             = useState<CctvLog[]>([])
  const [loading, setLoading]       = useState(true)
  const [activeId, setActiveId]     = useState<string | null>(null)
  const [expanded, setExpanded]     = useState(false)
  const [editing, setEditing]       = useState<CctvCamera | null>(null)
  const [saving, setSaving]         = useState(false)
  const [logFilter, setLogFilter]   = useState<string>("CAM-01")
  const [showAllLogs, setShowAllLogs] = useState(false)
  const [modalFilter, setModalFilter] = useState<string>("all")
  const [nowStr, setNowStr]         = useState("")

  const loadAll = useCallback(async () => {
    try {
      const r = await fetch("/api/gms/cameras")
      if (!r.ok) return
      const d = await r.json()
      setCameras(d.cameras ?? [])
      setLogs(d.logs ?? [])
      if (!activeId && d.cameras?.length > 0) setActiveId(d.cameras[0].id)
    } finally {
      setLoading(false)
    }
  }, [activeId])

  useEffect(() => { loadAll() }, [loadAll])

  // Live HUD clock for camera overlays
  useEffect(() => {
    const tick = () => setNowStr(new Date().toLocaleTimeString("en-GB", { hour12: false }))
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [])

  const recordLog = useCallback(async (payload: {
    cameraId: string; eventType: string; message: string; severity?: "info" | "warning" | "alert"; plate?: string
  }) => {
    const res = await fetch("/api/gms/cameras/logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      const { log } = await res.json()
      setLogs(prev => [log, ...prev].slice(0, 50))
    }
  }, [])

  async function saveCameraConfig(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    setSaving(true)
    try {
      const res = await fetch("/api/gms/cameras", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing),
      })
      if (res.ok) {
        setEditing(null)
        await loadAll()
      }
    } finally {
      setSaving(false)
    }
  }

  function exportLogsCsv() {
    const header = "Time,Camera,Angle,Type,Severity,Plate,Message"
    const rows = logs.map(l =>
      [
        new Date(l.createdAt * 1000).toISOString(),
        l.cameraCode,
        `"${l.cameraName.replace(/"/g, '""')}"`,
        l.eventType,
        l.severity,
        l.plate ?? "",
        `"${l.message.replace(/"/g, '""')}"`,
      ].join(","),
    )
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `gereji-cctv-logs-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const visibleLogs = logs.filter(l => l.cameraCode === logFilter)
  const modalLogs = modalFilter === "all" ? logs : logs.filter(l => l.cameraCode === modalFilter)

  return (
    <aside className="gms-cctv-rail" aria-label="Garage CCTV Monitor and Auto-Logs">
      {/* ── Rail Header ──────────────────────────────────────────────── */}
      <div className="gms-cctv-head">
        <div className="gms-cctv-title-wrap">
          <span className="gms-cctv-badge-ic" aria-hidden="true"><Video size={16} /></span>
          <div>
            <h2 className="gms-cctv-title">Garage CCTV</h2>
            <div className="gms-cctv-sub">{cameras.length} {cameras.length === 1 ? "Angle" : "Angles"} · Auto-Logging</div>
          </div>
        </div>
        <div className="gms-cctv-head-acts">
          {cameras.some(c => c.protocol && c.protocol !== "standby") ? (
            <span className="gms-cctv-rec"><Radio size={11} /> LIVE</span>
          ) : (
            <span className="gms-cctv-rec" style={{ background: "rgba(138, 118, 88, 0.14)", color: "var(--g-text-muted)", borderColor: "var(--g-border)" }}>STANDBY</span>
          )}
          <Link href="/dashboard/settings?section=cameras" className="gms-cctv-icon-btn" title="Add or remove cameras in Settings" aria-label="Manage cameras in Settings">
            <Settings size={14} />
          </Link>
          <button type="button" className="gms-cctv-icon-btn" onClick={loadAll} title="Refresh feeds & logs" aria-label="Refresh CCTV">
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* ── Inline Camera Configuration Drawer ───────────────────────── */}
      {editing && (
        <form onSubmit={saveCameraConfig} className="gms-cctv-config">
          <div className="gms-cctv-config-head">
            <strong>Configure {editing.code}</strong>
            <button type="button" onClick={() => setEditing(null)} aria-label="Close"><X size={14} /></button>
          </div>
          <div className="gms-cctv-cfg-grid">
            <label>
              <span>Camera Name</span>
              <input className="g-input" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} required />
            </label>
            <label>
              <span>Angle / Zone</span>
              <input className="g-input" value={editing.angle} onChange={e => setEditing({ ...editing, angle: e.target.value })} required />
            </label>
            <label>
              <span>Feed Source</span>
              <select
                className="g-select"
                value={editing.protocol}
                onChange={e => setEditing({ ...editing, protocol: e.target.value as CctvCamera["protocol"] })}
              >
                <option value="standby">Standby HUD</option>
                <option value="mjpeg">IP Camera MJPEG / Snapshot URL</option>
                <option value="hls">HTTP / HLS Video Stream (.mp4 / .m3u8)</option>
                <option value="rtsp_bridge">RTSP Camera (via go2rtc / MediaMTX)</option>
                <option value="webcam">Local USB / Device Camera</option>
              </select>
            </label>
            {editing.protocol !== "standby" && editing.protocol !== "webcam" && (
              <label>
                <span>{editing.protocol === "rtsp_bridge" ? "Bridge HTTP / RTSP URL" : "Camera Stream URL"}</span>
                <input
                  className="g-input g-mono"
                  value={editing.streamUrl}
                  onChange={e => setEditing({ ...editing, streamUrl: e.target.value })}
                  placeholder={
                    editing.protocol === "mjpeg"
                      ? "http://192.168.1.50/ISAPI/Streaming/channels/101/picture"
                      : editing.protocol === "rtsp_bridge"
                        ? "http://localhost:1984/api/stream.mp4?src=cam1"
                        : "https://camera-host/stream/cam1.m3u8"
                  }
                />
              </label>
            )}
            {editing.protocol === "rtsp_bridge" && (
              <div className="gms-cctv-hint">
                <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>Browsers cannot decode raw TCP <code>rtsp://</code> directly. Point your Hikvision/Dahua RTSP stream through local <strong>go2rtc</strong> or <strong>MediaMTX</strong> and paste its HTTP/MP4/MJPEG URL above.</span>
              </div>
            )}
            <label className="gms-cctv-check">
              <input
                type="checkbox"
                checked={editing.autoLogMotion}
                onChange={e => setEditing({ ...editing, autoLogMotion: e.target.checked })}
              />
              <span>Auto-log motion &amp; capture events</span>
            </label>
          </div>
          <div className="gms-cctv-cfg-actions">
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>
              <Check size={13} /> {saving ? "Saving…" : "Save Camera"}
            </button>
          </div>
        </form>
      )}

      {/* ── Camera Feed Tiles ──────────────────────────────────────── */}
      <div className={`gms-cctv-feeds${expanded ? " is-expanded" : ""}`}>
        {loading ? (
          <div className="gms-cctv-loading">Connecting to CCTV channels…</div>
        ) : cameras.length === 0 ? (
          <div className="gms-cctv-loading">No cameras set up. <Link href="/dashboard/settings?section=cameras">Add one in Settings</Link></div>
        ) : (
          cameras.map(cam => (
            <CameraTile
              key={cam.id}
              cam={cam}
              nowStr={nowStr}
              isFocused={expanded && activeId === cam.id}
              onFocus={() => { setActiveId(cam.id); setExpanded(prev => activeId === cam.id ? !prev : true) }}
              onConfigure={() => setEditing({ ...cam })}
              onCapture={() =>
                recordLog({
                  cameraId: cam.id,
                  eventType: "snapshot",
                  message: `Manual frame captured on ${cam.name} (${cam.angle})`,
                })
              }
              onMotion={() =>
                recordLog({
                  cameraId: cam.id,
                  eventType: "motion",
                  severity: "warning",
                  message: `Auto-detected movement on ${cam.name} (${cam.angle})`,
                })
              }
            />
          ))
        )}
      </div>

      {/* ── Logs Card (CAM-01 / CAM-02 / CAM-03 + View Logs) ─────────── */}
      <div className="gms-cctv-logs-card">
        <div className="gms-cctv-logs-head">
          <span className="gms-cctv-logs-title">
            <Activity size={14} color="#b86b00" /> Logs
          </span>
          <button
            type="button"
            className="gms-cctv-mini-btn"
            onClick={() => setShowAllLogs(true)}
            title="View full CCTV log history"
          >
            <Eye size={12} /> View Logs
          </button>
        </div>

        <div className="gms-cctv-log-tabs">
          {["CAM-01", "CAM-02", "CAM-03"].map(code => (
            <button
              key={code}
              type="button"
              className={logFilter === code ? "is-active" : ""}
              onClick={() => setLogFilter(code)}
            >
              {code}
            </button>
          ))}
        </div>

        <div className="gms-cctv-log-list">
          {visibleLogs.length === 0 ? (
            <div className="gms-cctv-log-empty">No events logged yet for {logFilter}.</div>
          ) : (
            visibleLogs.slice(0, 12).map(l => (
              <div key={l.id} className="gms-cctv-log-item">
                <div className="gms-cctv-log-top">
                  <span className="gms-cctv-log-cam">{l.cameraCode}</span>
                  <span className={`gms-cctv-log-type is-${l.severity}`}>
                    {EVENT_LABEL[l.eventType] ?? l.eventType}
                  </span>
                  {l.plate && <span className="gms-cctv-log-plate">{l.plate}</span>}
                  <span className="gms-cctv-log-time">{fmtLogTime(l.createdAt)}</span>
                </div>
                <div className="gms-cctv-log-msg">{l.message}</div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Full CCTV Logs Modal ─────────────────────────────────────── */}
      {showAllLogs && (
        <>
          <div className="g-srch-backdrop" onClick={() => setShowAllLogs(false)} aria-hidden="true" />
          <div className="g-srch-panel" role="dialog" aria-modal="true" aria-label="CCTV Activity Logs" style={{ maxHeight: "80vh" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, paddingBottom: 12, borderBottom: "1px solid var(--g-border)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Activity size={17} color="#b86b00" />
                <strong style={{ fontSize: 15 }}>Garage CCTV Logs ({modalLogs.length})</strong>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={exportLogsCsv}>
                  <Download size={13} /> Export CSV
                </button>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setShowAllLogs(false)} aria-label="Close">
                  <X size={14} /> Close
                </button>
              </div>
            </div>

            <div className="gms-cctv-log-tabs" style={{ marginTop: 12 }}>
              {["all", "CAM-01", "CAM-02", "CAM-03"].map(code => (
                <button
                  key={code}
                  type="button"
                  className={modalFilter === code ? "is-active" : ""}
                  onClick={() => setModalFilter(code)}
                >
                  {code === "all" ? "All Cameras" : code}
                </button>
              ))}
            </div>

            <div className="gms-cctv-log-list" style={{ marginTop: 12, maxHeight: "55vh" }}>
              {modalLogs.length === 0 ? (
                <div className="gms-cctv-log-empty">No logs recorded yet.</div>
              ) : (
                modalLogs.map(l => (
                  <div key={l.id} className="gms-cctv-log-item">
                    <div className="gms-cctv-log-top">
                      <span className="gms-cctv-log-cam">{l.cameraCode} · {l.cameraName}</span>
                      <span className={`gms-cctv-log-type is-${l.severity}`}>
                        {EVENT_LABEL[l.eventType] ?? l.eventType}
                      </span>
                      {l.plate && <span className="gms-cctv-log-plate">{l.plate}</span>}
                      <span className="gms-cctv-log-time">{new Date(l.createdAt * 1000).toLocaleString("en-GB")}</span>
                    </div>
                    <div className="gms-cctv-log-msg">{l.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  )
}

function CameraTile({
  cam, nowStr, isFocused, onFocus, onConfigure, onCapture, onMotion,
}: {
  cam: CctvCamera
  nowStr: string
  isFocused: boolean
  onFocus: () => void
  onConfigure: () => void
  onCapture: () => void
  onMotion: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const prevFrameRef = useRef<Uint8ClampedArray | null>(null)
  const lastMotionRef = useRef<number>(0)
  const [streamErr, setStreamErr] = useState(false)
  const [tick, setTick] = useState(0)

  // Refresh snapshot MJPEG URLs periodically
  useEffect(() => {
    if (cam.protocol !== "mjpeg" || !cam.streamUrl) return
    const t = setInterval(() => setTick(n => n + 1), cam.refreshMs || 3000)
    return () => clearInterval(t)
  }, [cam.protocol, cam.streamUrl, cam.refreshMs])

  // Local webcam feed + real frame-difference motion detection
  useEffect(() => {
    if (cam.protocol !== "webcam") return
    let active = true
    let mediaStream: MediaStream | null = null
    setStreamErr(false)

    navigator.mediaDevices?.getUserMedia({ video: { width: 480, height: 270 }, audio: false })
      .then(s => {
        if (!active) { s.getTracks().forEach(t => t.stop()); return }
        mediaStream = s
        if (videoRef.current) videoRef.current.srcObject = s
      })
      .catch(() => { if (active) setStreamErr(true) })

    const motionTimer = cam.autoLogMotion ? setInterval(() => {
      const v = videoRef.current
      const c = canvasRef.current
      if (!v || !c || v.readyState < 2) return
      const ctx = c.getContext("2d", { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(v, 0, 0, 64, 36)
      const data = ctx.getImageData(0, 0, 64, 36).data
      if (prevFrameRef.current) {
        let diff = 0
        for (let i = 0; i < data.length; i += 4) {
          diff += Math.abs(data[i] - prevFrameRef.current[i])
        }
        const avgDiff = diff / (64 * 36)
        const now = Date.now()
        if (avgDiff > 24 && now - lastMotionRef.current > 15_000) {
          lastMotionRef.current = now
          onMotion()
        }
      }
      prevFrameRef.current = new Uint8ClampedArray(data)
    }, 2000) : null

    return () => {
      active = false
      if (motionTimer) clearInterval(motionTimer)
      mediaStream?.getTracks().forEach(t => t.stop())
    }
  }, [cam.protocol, cam.autoLogMotion, onMotion])

  const hasLiveUrl = (cam.protocol === "mjpeg" || cam.protocol === "hls" || cam.protocol === "rtsp_bridge") && !!cam.streamUrl && !cam.streamUrl.startsWith("rtsp://")
  const mjpegSrc = hasLiveUrl && cam.protocol === "mjpeg"
    ? `${cam.streamUrl}${cam.streamUrl.includes("?") ? "&" : "?"}_t=${tick}`
    : ""

  return (
    <div className={`gms-cam-tile${isFocused ? " is-focused" : ""}`}>
      <div className="gms-cam-viewport">
        {cam.protocol === "webcam" && !streamErr ? (
          <>
            <video ref={videoRef} autoPlay muted playsInline className="gms-cam-media" />
            <canvas ref={canvasRef} width={64} height={36} style={{ display: "none" }} />
          </>
        ) : cam.protocol === "mjpeg" && hasLiveUrl && !streamErr ? (
          <img src={mjpegSrc} alt={cam.name} className="gms-cam-media" onError={() => setStreamErr(true)} />
        ) : (cam.protocol === "hls" || cam.protocol === "rtsp_bridge") && hasLiveUrl && !streamErr ? (
          <video src={cam.streamUrl} autoPlay muted playsInline loop className="gms-cam-media" onError={() => setStreamErr(true)} />
        ) : (
          <div className="gms-cam-standby">
            <div className="gms-cam-crosshair" aria-hidden="true" />
            <Camera size={20} style={{ opacity: 0.55 }} />
            <span>{streamErr ? "Stream unreachable" : `${cam.angle}`}</span>
            <button type="button" className="gms-cam-cfg-cta" onClick={onConfigure}>
              Configure CCTV
            </button>
          </div>
        )}

        {/* HUD Overlay */}
        <div className="gms-cam-hud-top">
          <span className="gms-cam-code">
            <span className={`gms-cam-dot${hasLiveUrl || cam.protocol === "webcam" ? " is-live" : ""}`} />
            {cam.code}
          </span>
          <span className="gms-cam-ts">{nowStr}</span>
        </div>

        <div className="gms-cam-hud-bot">
          <div className="gms-cam-meta">
            <strong>{cam.name}</strong>
            <small>{cam.angle}</small>
          </div>
          <div className="gms-cam-btns">
            <button type="button" onClick={onCapture} title="Capture & log frame" aria-label={`Capture ${cam.code}`}>
              <Aperture size={13} />
            </button>
            <button type="button" onClick={onConfigure} title="Configure camera" aria-label={`Configure ${cam.code}`}>
              <Settings size={13} />
            </button>
            <button type="button" onClick={onFocus} title={isFocused ? "Minimize" : "Expand"} aria-label={`Toggle ${cam.code} size`}>
              {isFocused ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
