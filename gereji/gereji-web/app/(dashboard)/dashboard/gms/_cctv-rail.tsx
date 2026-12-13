"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import Link from "next/link"
import {
  Camera, Video, Settings, Aperture, Activity, Check, X,
  Radio, Maximize2, Minimize2, RefreshCw, AlertCircle, Eye, Download, ChevronLeft, ChevronRight,
} from "lucide-react"
import "./cctv-wall.css"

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

type PerPage = "auto" | "1" | "2" | "4" | "6" | "9"

/** Smallest watchable tile in "Fit screen" mode, by screen class (px of tile width). */
const MIN_TILE_W = { phone: 260, tablet: 300, desktop: 320 }
const GAP = 10

/** Best grid for k tiles in a w×h box at 16:9: the column count that gives the largest tile. */
function bestGrid(k: number, w: number, h: number) {
  let best = { cols: 1, rows: k, tileW: 0 }
  for (let cols = 1; cols <= k; cols++) {
    const rows = Math.ceil(k / cols)
    const cellW = (w - GAP * (cols - 1)) / cols
    const cellH = (h - GAP * (rows - 1)) / rows
    const tileW = Math.min(cellW, cellH * 16 / 9)
    if (tileW > best.tileW) best = { cols, rows, tileW }
  }
  return best
}

/** How many cameras one page holds: the setting, or for "auto" as many as stay watchable. */
function capacityFor(perPage: PerPage, total: number, w: number, h: number) {
  if (total === 0 || w <= 0 || h <= 0) return Math.max(1, total)
  if (perPage !== "auto") return Number(perPage)
  const minW = w < 640 ? MIN_TILE_W.phone : w < 1100 ? MIN_TILE_W.tablet : MIN_TILE_W.desktop
  for (let k = Math.min(total, 16); k >= 1; k--) {
    if (bestGrid(k, w, h).tileW >= Math.min(minW, w)) return k
  }
  return 1
}

const LOG_ITEM_MIN_W = 240
const MODAL_PAGE = 10

export function CctvRail() {
  const [cameras, setCameras]       = useState<CctvCamera[]>([])
  const [logs, setLogs]             = useState<CctvLog[]>([])
  const [loading, setLoading]       = useState(true)
  const [focusId, setFocusId]       = useState<string | null>(null)
  const [editing, setEditing]       = useState<CctvCamera | null>(null)
  const [saving, setSaving]         = useState(false)
  const [logFilter, setLogFilter]   = useState<string>("all")
  const [showAllLogs, setShowAllLogs] = useState(false)
  const [modalFilter, setModalFilter] = useState<string>("all")
  const [modalPage, setModalPage]   = useState(0)
  const [nowStr, setNowStr]         = useState("")
  const [perPage, setPerPage]       = useState<PerPage>("auto")
  const [showLogs, setShowLogs]     = useState(true)
  const [page, setPage]             = useState(0)
  const [area, setArea]             = useState({ w: 0, h: 0 })
  const [logsW, setLogsW]           = useState(0)
  const gridRef = useRef<HTMLDivElement>(null)
  const logsRef = useRef<HTMLDivElement>(null)

  const loadAll = useCallback(async () => {
    try {
      const r = await fetch("/api/gms/cameras")
      if (!r.ok) return
      const d = await r.json()
      setCameras(d.cameras ?? [])
      setLogs(d.logs ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadAll() }, [loadAll])

  // Wall layout from Settings ▸ CCTV Cameras.
  useEffect(() => {
    fetch("/api/settings")
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const pp = d?.meta?.cctvPerPage
        if (["auto", "1", "2", "4", "6", "9"].includes(pp)) setPerPage(pp)
        if (typeof d?.meta?.cctvShowLogs === "boolean") setShowLogs(d.meta.cctvShowLogs)
      })
      .catch(() => {})
  }, [])

  // Measure the space the cameras (and the log strip) actually have.
  useEffect(() => {
    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        const { width, height } = e.contentRect
        if (e.target === gridRef.current) setArea({ w: Math.floor(width), h: Math.floor(height) })
        if (e.target === logsRef.current) setLogsW(Math.floor(width))
      }
    })
    if (gridRef.current) ro.observe(gridRef.current)
    if (logsRef.current) ro.observe(logsRef.current)
    return () => ro.disconnect()
  }, [showLogs, loading])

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

  // ── Paging: cameras always fit; extra cameras go to the next page, never below the fold ──
  const focused = focusId ? cameras.find(c => c.id === focusId) ?? null : null
  const capacity = focused ? 1 : capacityFor(perPage, cameras.length, area.w, area.h)
  const pageCount = focused ? 1 : Math.max(1, Math.ceil(cameras.length / capacity))
  const safePage = Math.min(page, pageCount - 1)
  const pageCams = focused ? [focused] : cameras.slice(safePage * capacity, safePage * capacity + capacity)
  const grid = bestGrid(Math.max(1, pageCams.length), Math.max(area.w, 1), Math.max(area.h, 1))
  useEffect(() => { if (page !== safePage) setPage(safePage) }, [page, safePage])

  // Log strip: as many latest events as fit across, no scrolling.
  const logCols = Math.max(1, Math.min(4, Math.floor((logsW + GAP) / (LOG_ITEM_MIN_W + GAP)) || 1))
  const tabCodes = ["all", ...cameras.map(c => c.code)]
  const visibleLogs = (logFilter === "all" ? logs : logs.filter(l => l.cameraCode === logFilter)).slice(0, logCols)
  const modalAll = modalFilter === "all" ? logs : logs.filter(l => l.cameraCode === modalFilter)
  const modalPages = Math.max(1, Math.ceil(modalAll.length / MODAL_PAGE))
  const modalLogs = modalAll.slice(modalPage * MODAL_PAGE, modalPage * MODAL_PAGE + MODAL_PAGE)
  const first = safePage * capacity + 1
  const last = Math.min(cameras.length, safePage * capacity + capacity)

  return (
    <section className="cctv-wall" aria-label="Garage CCTV wall">
      {/* ── Header ──────────────────────────────────────────────────── */}
      <div className="gms-cctv-head">
        <div className="gms-cctv-title-wrap">
          <span className="gms-cctv-badge-ic" aria-hidden="true"><Video size={16} /></span>
          <div>
            <h2 className="gms-cctv-title">Garage CCTV</h2>
            <div className="gms-cctv-sub">
              {cameras.length} {cameras.length === 1 ? "camera" : "cameras"}
              {cameras.some(c => c.autoLogMotion) ? " · Auto-logging" : ""}
              {perPage === "auto" ? " · Fit screen" : ` · ${perPage} per page`}
            </div>
          </div>
        </div>
        <div className="gms-cctv-head-acts">
          {cameras.some(c => c.protocol && c.protocol !== "standby") ? (
            <span className="gms-cctv-rec"><Radio size={11} /> LIVE</span>
          ) : (
            <span className="gms-cctv-rec is-standby">STANDBY</span>
          )}
          <Link href="/dashboard/settings?section=cameras" className="gms-cctv-icon-btn" title="Cameras and wall layout in Settings" aria-label="Cameras and wall layout in Settings">
            <Settings size={14} />
          </Link>
          <button type="button" className="gms-cctv-icon-btn" onClick={loadAll} title="Refresh feeds & logs" aria-label="Refresh CCTV">
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* ── Camera wall (fills the space; pages instead of scrolling) ── */}
      <div className="cctv-stage">
        <div
          ref={gridRef}
          className="cctv-grid"
          style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))` }}
        >
          {loading ? (
            <div className="cctv-empty">Connecting to CCTV channels…</div>
          ) : cameras.length === 0 ? (
            <div className="cctv-empty">No cameras set up. <Link href="/dashboard/settings?section=cameras">Add one in Settings</Link></div>
          ) : (
            pageCams.map(cam => (
              <CameraTile
                key={cam.id}
                cam={cam}
                nowStr={nowStr}
                isFocused={focusId === cam.id}
                onFocus={() => setFocusId(prev => (prev === cam.id ? null : cam.id))}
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

        {/* Camera config opens over the wall, so the wall never has to scroll. */}
        {editing && (
          <form onSubmit={saveCameraConfig} className="gms-cctv-config cctv-config-panel">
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
      </div>

      {/* ── Pager (only when the cameras need more than one page) ─────── */}
      {(pageCount > 1 || focused) && (
        <nav className="cctv-pager" aria-label="Camera pages">
          {focused ? (
            <>
              <span className="cctv-pager-info">{focused.code} · {focused.name}</span>
              <button type="button" className="cctv-pager-btn" onClick={() => setFocusId(null)}>
                <Minimize2 size={14} /> Back to all cameras
              </button>
            </>
          ) : (
            <>
              <button type="button" className="cctv-pager-btn" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={safePage === 0} aria-label="Previous cameras">
                <ChevronLeft size={16} />
              </button>
              <div className="cctv-pager-dots">
                {Array.from({ length: pageCount }, (_, i) => (
                  <button key={i} type="button" className={`cctv-dot${i === safePage ? " is-on" : ""}`}
                    onClick={() => setPage(i)} aria-label={`Page ${i + 1}`} aria-current={i === safePage ? "page" : undefined} />
                ))}
              </div>
              <span className="cctv-pager-info">{first}–{last} of {cameras.length}</span>
              <button type="button" className="cctv-pager-btn" onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={safePage >= pageCount - 1} aria-label="Next cameras">
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </nav>
      )}

      {/* ── Event log strip (latest events that fit; full history in View Logs) ── */}
      {showLogs && (
        <div className="cctv-logs">
          <div className="cctv-logs-head">
            <span className="gms-cctv-logs-title"><Activity size={14} /> Latest events</span>
            <div className="cctv-log-tabs" role="tablist" aria-label="Filter events by camera">
              {tabCodes.map(code => (
                <button key={code} type="button" role="tab" aria-selected={logFilter === code}
                  className={logFilter === code ? "is-active" : ""} onClick={() => setLogFilter(code)}>
                  {code === "all" ? "All" : code}
                </button>
              ))}
            </div>
            <button type="button" className="gms-cctv-mini-btn" onClick={() => { setModalFilter(logFilter); setModalPage(0); setShowAllLogs(true) }}>
              <Eye size={12} /> View Logs
            </button>
          </div>
          <div ref={logsRef} className="cctv-log-row" style={{ gridTemplateColumns: `repeat(${logCols}, minmax(0, 1fr))` }}>
            {visibleLogs.length === 0 ? (
              <div className="gms-cctv-log-empty" style={{ gridColumn: "1 / -1" }}>
                No events logged yet{logFilter === "all" ? "" : ` for ${logFilter}`}.
              </div>
            ) : (
              visibleLogs.map(l => (
                <div key={l.id} className="gms-cctv-log-item">
                  <div className="gms-cctv-log-top">
                    <span className="gms-cctv-log-cam">{l.cameraCode}</span>
                    <span className={`gms-cctv-log-type is-${l.severity}`}>{EVENT_LABEL[l.eventType] ?? l.eventType}</span>
                    {l.plate && <span className="gms-cctv-log-plate">{l.plate}</span>}
                    <span className="gms-cctv-log-time">{fmtLogTime(l.createdAt)}</span>
                  </div>
                  <div className="gms-cctv-log-msg">{l.message}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ── Full CCTV Logs dialog (paged, not scrolled) ─────────────────── */}
      {showAllLogs && (
        <>
          <div className="g-srch-backdrop" onClick={() => setShowAllLogs(false)} aria-hidden="true" />
          <div className="g-srch-panel cctv-log-dialog" role="dialog" aria-modal="true" aria-label="CCTV Activity Logs">
            <div className="cctv-log-dialog-head">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Activity size={17} />
                <strong style={{ fontSize: 15 }}>Garage CCTV Logs ({modalAll.length})</strong>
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

            <div className="cctv-log-tabs" style={{ marginTop: 12 }}>
              {tabCodes.map(code => (
                <button key={code} type="button" className={modalFilter === code ? "is-active" : ""}
                  onClick={() => { setModalFilter(code); setModalPage(0) }}>
                  {code === "all" ? "All cameras" : code}
                </button>
              ))}
            </div>

            <div className="cctv-log-dialog-list">
              {modalLogs.length === 0 ? (
                <div className="gms-cctv-log-empty">No logs recorded yet.</div>
              ) : (
                modalLogs.map(l => (
                  <div key={l.id} className="gms-cctv-log-item">
                    <div className="gms-cctv-log-top">
                      <span className="gms-cctv-log-cam">{l.cameraCode} · {l.cameraName}</span>
                      <span className={`gms-cctv-log-type is-${l.severity}`}>{EVENT_LABEL[l.eventType] ?? l.eventType}</span>
                      {l.plate && <span className="gms-cctv-log-plate">{l.plate}</span>}
                      <span className="gms-cctv-log-time">{new Date(l.createdAt * 1000).toLocaleString("en-GB")}</span>
                    </div>
                    <div className="gms-cctv-log-msg">{l.message}</div>
                  </div>
                ))
              )}
            </div>

            {modalPages > 1 && (
              <nav className="cctv-pager" aria-label="Log pages">
                <button type="button" className="cctv-pager-btn" onClick={() => setModalPage(p => Math.max(0, p - 1))} disabled={modalPage === 0} aria-label="Newer events">
                  <ChevronLeft size={16} />
                </button>
                <span className="cctv-pager-info">Page {modalPage + 1} of {modalPages}</span>
                <button type="button" className="cctv-pager-btn" onClick={() => setModalPage(p => Math.min(modalPages - 1, p + 1))} disabled={modalPage >= modalPages - 1} aria-label="Older events">
                  <ChevronRight size={16} />
                </button>
              </nav>
            )}
          </div>
        </>
      )}
    </section>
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
