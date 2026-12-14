"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"
import styles from "./locations.module.css"
import { Header } from "@/components/layout/header"
import {
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  List,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Pencil,
  Plus,
  Search,
  Settings,
  Star,
  Video,
  X,
} from "lucide-react"

type Location = {
  id: string
  name: string
  address: string | null
  code: string
  type: string
  isDefault: boolean
}

type CameraProtocol = "standby" | "mjpeg" | "hls" | "rtsp_bridge" | "webcam"

type BranchCamera = {
  id: string
  code: string
  name: string
  angle: string
  protocol: CameraProtocol
  streamUrl: string
  locationId: string | null
  refreshMs: number
  autoLogMotion: boolean
  enabled: boolean
}

type PlaceHit = {
  display_name: string
  lat: string
  lon: string
  address?: { city?: string; town?: string; village?: string; suburb?: string }
}

type FilterMode = "all" | "mapped" | "with_cam"

/** A camera queued in the Add/Edit location popup, saved with the location. */
type DraftCam =
  | { key: string; kind: "new"; name: string; zone: string; protocol: CameraProtocol; url: string }
  | { key: string; kind: "link"; id: string; name: string }
const STREAM_PROTOCOLS: CameraProtocol[] = ["mjpeg", "hls", "rtsp_bridge"]
const DRAFTS_PER_PAGE = 4

const PROTOCOL_OPTIONS: { value: CameraProtocol; label: string }[] = [
  { value: "standby", label: "Standby (no stream yet)" },
  { value: "mjpeg", label: "IP camera · MJPEG / snapshot URL" },
  { value: "hls", label: "HTTP / HLS video stream" },
  { value: "rtsp_bridge", label: "RTSP via go2rtc / MediaMTX" },
  { value: "webcam", label: "This device camera" },
]

function placeArea(place: PlaceHit) {
  const address = place.address
  const city = address?.city || address?.town || address?.village
  return [address?.suburb, city].filter(Boolean).join(", ") || place.display_name.split(",")[0]
}

function cleanArea(address: string | null) {
  return address && address !== "—" ? address : null
}

/**
 * Compute optimal (cols, rows, pageSize, density) so cards always fill the
 * visible grid stage cleanly whether there is 1 location or dozens.
 */
type ViewMode = "grid" | "list"
const VIEW_KEY = "gulax.locations.view"
const LIST_ROW_H = 64
const GRID_MAX = 6

/** Page numbers to show: all of them when few, else first, last and a window round the current, with gaps. */
function pageWindow(current: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const out: (number | "gap")[] = [1]
  const from = Math.max(2, current - 1)
  const to = Math.min(total - 1, current + 1)
  if (from > 2) out.push("gap")
  for (let n = from; n <= to; n++) out.push(n)
  if (to < total - 1) out.push("gap")
  out.push(total)
  return out
}

function layoutForStage(stageWidth: number, stageHeight: number, totalItems: number) {
  // The grid holds at most GRID_MAX (3 x 2) cards, then pages.
  const maxCols = stageWidth >= 720 ? 3 : stageWidth >= 460 ? 2 : 1
  // A phone-width stage stacks one card per row, so it takes as many as the height allows.
  const maxRows = maxCols === 1 ? (stageHeight >= 560 ? 2 : 1) : maxCols === 2 ? (stageHeight >= 520 ? 3 : 2) : 2
  const pageSize = Math.min(GRID_MAX, maxCols * maxRows)
  const count = Math.max(1, Math.min(totalItems, pageSize))

  let cols = maxCols
  let rows = maxRows

  if (maxCols === 3) {
    if (count === 1) { cols = 1; rows = 1 }
    else if (count === 2) { cols = 2; rows = 1 }
    else if (count === 3) { cols = 3; rows = 1 }
    else if (count === 4) { cols = 2; rows = 2 }
    else { cols = 3; rows = 2 }
  } else if (maxCols === 2) {
    if (count === 1) { cols = 1; rows = 1 }
    else if (count === 2) { cols = 2; rows = 1 }
    else { cols = 2; rows = Math.min(maxRows, Math.ceil(count / 2)) }
  } else {
    cols = 1
    rows = Math.min(maxRows, count)
  }

  const density = count <= 2 && cols <= 2 && rows === 1 ? "hero" : count >= 7 || rows >= 3 ? "compact" : "cozy"
  return { cols, rows, pageSize, density }
}

function CameraPreviewViewport({
  cam,
  tick,
  interactive = false,
}: {
  cam: BranchCamera
  tick: number
  interactive?: boolean
}) {
  const [streamErr, setStreamErr] = useState(false)
  const hasLiveUrl =
    (cam.protocol === "mjpeg" || cam.protocol === "hls" || cam.protocol === "rtsp_bridge") &&
    !!cam.streamUrl &&
    !cam.streamUrl.startsWith("rtsp://")

  const mjpegSrc =
    hasLiveUrl && cam.protocol === "mjpeg"
      ? `${cam.streamUrl}${cam.streamUrl.includes("?") ? "&" : "?"}_t=${tick}`
      : ""

  if (cam.protocol === "mjpeg" && hasLiveUrl && !streamErr) {
    /* eslint-disable-next-line @next/next/no-img-element */
    return <img src={mjpegSrc} alt={`${cam.code} ${cam.name}`} className={styles.camMedia} onError={() => setStreamErr(true)} />
  }

  if ((cam.protocol === "hls" || cam.protocol === "rtsp_bridge") && hasLiveUrl && !streamErr) {
    return (
      <video
        src={cam.streamUrl}
        autoPlay
        muted
        playsInline
        loop
        controls={interactive}
        className={styles.camMedia}
        onError={() => setStreamErr(true)}
      />
    )
  }

  return (
    <div className={styles.camStandby}>
      <Camera size={18} style={{ opacity: 0.65 }} aria-hidden="true" />
      <span className={styles.camStandbyTitle}>
        {streamErr ? "Stream unreachable" : cam.name}
      </span>
      <span className={styles.camStandbySub}>
        {cam.angle || (cam.protocol === "webcam" ? "Local device feed" : "Standby · Ready to connect")}
      </span>
    </div>
  )
}

export default function LocationsPage() {
  const [locations, setLocations] = useState<Location[]>([])
  const [cameras, setCameras] = useState<BranchCamera[]>([])
  const [camIndexByLoc, setCamIndexByLoc] = useState<Record<string, number>>({})
  const [tick, setTick] = useState(0)

  const [query, setQuery] = useState("")
  const [filterMode, setFilterMode] = useState<FilterMode>("all")
  const [page, setPage] = useState(1)
  const [view, setView] = useState<ViewMode>("grid")
  useEffect(() => {
    const saved = window.localStorage.getItem(VIEW_KEY)
    if (saved === "list" || saved === "grid") setView(saved)
  }, [])
  const chooseView = (v: ViewMode) => {
    setView(v)
    setPage(1)
    try { window.localStorage.setItem(VIEW_KEY, v) } catch { /* private mode: the choice just isn't kept */ }
  }
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [notice, setNotice] = useState("")
  const [bannerError, setBannerError] = useState("")

  // Stage size observer so cards adapt dynamically to the visible area
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ width: 1120, height: 600 })

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height })
      }
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Periodic tick for MJPEG snapshot URLs
  useEffect(() => {
    if (!cameras.some(c => c.protocol === "mjpeg" && c.streamUrl)) return
    const t = setInterval(() => setTick(n => n + 1), 4000)
    return () => clearInterval(t)
  }, [cameras])

  // Popup 1: Add / Edit Location State
  const [editorOpen, setEditorOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [fname, setFname] = useState("")
  const [faddr, setFaddr] = useState("")
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null)
  const [addrHits, setAddrHits] = useState<PlaceHit[]>([])
  const [addressQuery, setAddressQuery] = useState("")
  const [searchingAddr, setSearchingAddr] = useState(false)
  const [locatingGps, setLocatingGps] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const addrWrapRef = useRef<HTMLDivElement>(null)

  // Popup 1, step 2: cameras saved with the location
  const [editorStep, setEditorStep] = useState<"details" | "cameras">("details")
  const [drafts, setDrafts] = useState<DraftCam[]>([])
  const [draftMode, setDraftMode] = useState<"new" | "link">("new")
  const [dName, setDName] = useState("")
  const [dZone, setDZone] = useState("")
  const [dProtocol, setDProtocol] = useState<CameraProtocol>("standby")
  const [dUrl, setDUrl] = useState("")
  const [dLinkId, setDLinkId] = useState("")
  const [dErr, setDErr] = useState("")
  const [draftPage, setDraftPage] = useState(0)

  // Popup 2: Expanded Map Preview State
  const [mapPreviewLoc, setMapPreviewLoc] = useState<Location | null>(null)

  // Popup 3: Camera Feed / Setup per Location State
  const [camModalLoc, setCamModalLoc] = useState<Location | null>(null)
  const [camModalTab, setCamModalTab] = useState<"edit" | "assign" | "new">("edit")
  const [camId, setCamId] = useState<string>("")
  const [assignCamId, setAssignCamId] = useState<string>("")
  const [camName, setCamName] = useState("")
  const [camZone, setCamZone] = useState("")
  const [camProtocol, setCamProtocol] = useState<CameraProtocol>("standby")
  const [camUrl, setCamUrl] = useState("")
  const [camBusy, setCamBusy] = useState(false)
  const [camErr, setCamErr] = useState("")

  const reloadAll = useCallback(async () => {
    try {
      const [locRes, camRes] = await Promise.all([
        fetch("/api/locations"),
        fetch("/api/gms/cameras", { cache: "no-store" }).catch(() => null),
      ])
      if (!locRes.ok) throw new Error()
      const locData = await locRes.json()
      if (!Array.isArray(locData)) throw new Error()
      setLocations(locData as Location[])
      if (camRes?.ok) {
        const camData = (await camRes.json()) as { cameras?: BranchCamera[] }
        setCameras(Array.isArray(camData.cameras) ? camData.cameras : [])
      }
      setLoadError(false)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetch("/api/locations").then(async r => (r.ok ? r.json() : Promise.reject())),
      fetch("/api/gms/cameras", { cache: "no-store" }).then(async r => (r.ok ? r.json() : { cameras: [] })).catch(() => ({ cameras: [] })),
    ])
      .then(([locData, camData]) => {
        if (cancelled) return
        if (!Array.isArray(locData)) throw new Error()
        setLocations(locData as Location[])
        setCameras(Array.isArray(camData?.cameras) ? (camData.cameras as BranchCamera[]) : [])
        setLoadError(false)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Close address autocomplete on outside click
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (addrWrapRef.current && !addrWrapRef.current.contains(e.target as Node)) setAddrHits([])
    }
    document.addEventListener("mousedown", onDocClick)
    return () => document.removeEventListener("mousedown", onDocClick)
  }, [])

  // Escape closes any open modal
  useEffect(() => {
    if (!editorOpen && !mapPreviewLoc && !camModalLoc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditorOpen(false)
        setMapPreviewLoc(null)
        setCamModalLoc(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [editorOpen, mapPreviewLoc, camModalLoc])

  // Debounced East & Central Africa address autocomplete
  useEffect(() => {
    const q = addressQuery.trim()
    if (!editorOpen || q.length < 3) return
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
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [addressQuery, editorOpen])

  const camerasForLocation = useCallback(
    (loc: Location): BranchCamera[] => {
      // A camera with no location belongs to the default location (same rule as Settings > CCTV Cameras).
      return cameras.filter(c => c.locationId === loc.id || (loc.isDefault && !c.locationId))
    },
    [cameras],
  )

  function openAdd() {
    setFname("")
    setFaddr("")
    setCoords(null)
    setAddrHits([])
    setAddressQuery("")
    setSearchingAddr(false)
    setEditId(null)
    setFormError("")
    resetCameraStep("")
    setEditorOpen(true)
  }

  function resetCameraStep(branchName: string) {
    setEditorStep("details")
    setDrafts([])
    setDraftPage(0)
    setDraftMode("new")
    setDName(branchName ? `${branchName} Gate` : "")
    setDZone(branchName ? `${branchName} · Main Entry` : "")
    setDProtocol("standby")
    setDUrl("")
    setDLinkId("")
    setDErr("")
  }

  /** Puts the camera form's contents on the list that is saved with the location. */
  function queueCamera() {
    setDErr("")
    if (draftMode === "link") {
      const cam = cameras.find(c => c.id === dLinkId)
      if (!cam) return setDErr("Choose a camera to link.")
      setDrafts(d => [...d, { key: crypto.randomUUID(), kind: "link", id: cam.id, name: cam.name }])
      setDLinkId("")
      return
    }
    const name = dName.trim() || (fname.trim() ? `${fname.trim()} camera ${drafts.length + 1}` : "")
    if (!name) return setDErr("Give the camera a name.")
    const url = dUrl.trim()
    if (STREAM_PROTOCOLS.includes(dProtocol) && url && !/^(https?|rtsp):\/\//i.test(url)) {
      return setDErr("The stream address should start with http://, https:// or rtsp://.")
    }
    setDrafts(d => [...d, { key: crypto.randomUUID(), kind: "new", name, zone: dZone.trim(), protocol: dProtocol, url: STREAM_PROTOCOLS.includes(dProtocol) ? url : "" }])
    setDName("")
    setDZone("")
    setDUrl("")
    setDProtocol("standby")
  }

  function openEdit(loc: Location) {
    setFname(loc.name)
    setFaddr(cleanArea(loc.address) ?? "")
    setCoords(null)
    setAddrHits([])
    setAddressQuery("")
    setSearchingAddr(false)
    setEditId(loc.id)
    setFormError("")
    resetCameraStep(loc.name)
    setEditorOpen(true)
  }

  function openCameraModal(loc: Location, activeCam: BranchCamera | null) {
    setCamErr("")
    setCamModalLoc(loc)
    if (activeCam) {
      setCamModalTab("edit")
      setCamId(activeCam.id)
      setCamName(activeCam.name)
      setCamZone(activeCam.angle || `${loc.name} Zone`)
      setCamProtocol(activeCam.protocol)
      setCamUrl(activeCam.streamUrl)
    } else {
      const here = camerasForLocation(loc)
      const assignable = cameras.find(c => !here.includes(c))
      setCamModalTab(assignable ? "assign" : "new")
      setAssignCamId(assignable?.id ?? "")
      setCamId("")
      setCamName(`${loc.name} Gate`)
      setCamZone(`${loc.name} · Main Entry`)
      setCamProtocol("standby")
      setCamUrl("")
    }
  }

  function pickPlace(hit: PlaceHit) {
    setAddressQuery("")
    setFaddr(placeArea(hit))
    setCoords({ lat: Number(hit.lat), lon: Number(hit.lon) })
    setAddrHits([])
  }

  function useCurrentGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setFormError("Browser geolocation is unavailable on this device.")
      return
    }
    setLocatingGps(true)
    setFormError("")
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const { latitude, longitude } = pos.coords
        setCoords({ lat: latitude, lon: longitude })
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
        setFormError("Could not read GPS location — allow location access or search above.")
        setLocatingGps(false)
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!fname.trim()) {
      setFormError("Branch name is required.")
      return
    }
    setSaving(true)
    setFormError("")
    setNotice("")
    setBannerError("")
    try {
      const url = editId ? `/api/locations/${editId}` : "/api/locations"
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
      if (!res.ok) {
        setFormError(data.error ?? "Failed to save location.")
        return
      }
      // Then its cameras: new ones are created on it, existing ones are moved to it.
      const locId = String((data as { id?: string }).id ?? editId ?? "")
      const failed: string[] = []
      let saved = 0
      for (const d of locId ? drafts : []) {
        const r = d.kind === "new"
          ? await fetch("/api/gms/cameras", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: d.name, zone_label: d.zone || `${fname.trim()} Zone`, mode: d.protocol, stream_url: d.url || null, location_id: locId }),
            }).catch(() => null)
          : await fetch("/api/gms/cameras", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: d.id, location_id: locId }),
            }).catch(() => null)
        if (r?.ok) saved++
        else {
          const why = r ? ((await r.json().catch(() => ({}))) as { error?: string }).error : "network error"
          failed.push(`${d.name}${why ? ` (${why})` : ""}`)
        }
      }
      setQuery("")
      setFilterMode("all")
      setPage(1)
      await reloadAll()
      const camNote = saved ? ` with ${saved} camera${saved === 1 ? "" : "s"}` : ""
      setNotice(editId ? `Updated "${fname.trim()}"${camNote}.` : `Added "${fname.trim()}"${camNote}.`)
      if (failed.length) setBannerError(`The location was saved, but ${failed.length === 1 ? "this camera wasn't" : "these cameras weren't"}: ${failed.join("; ")}. Add ${failed.length === 1 ? "it" : "them"} from the location's camera button.`)
      setEditorOpen(false)
      setEditId(null)
      setAddrHits([])
    } catch {
      setFormError("Network error while saving location.")
    } finally {
      setSaving(false)
    }
  }

  async function handleCameraSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!camModalLoc) return
    setCamBusy(true)
    setCamErr("")
    try {
      if (camModalTab === "assign") {
        if (!assignCamId) {
          setCamErr("Select a camera to link.")
          return
        }
        const res = await fetch("/api/gms/cameras", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: assignCamId, location_id: camModalLoc.id }),
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          setCamErr((d as { error?: string }).error ?? "Couldn't link camera.")
          return
        }
        setNotice(`Linked camera to ${camModalLoc.name}.`)
      } else if (camModalTab === "edit") {
        if (!camName.trim()) {
          setCamErr("Camera name is required.")
          return
        }
        const res = await fetch("/api/gms/cameras", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: camId,
            name: camName.trim(),
            zone_label: camZone.trim() || "Main Zone",
            mode: camProtocol,
            stream_url: camProtocol === "standby" || camProtocol === "webcam" ? null : camUrl.trim() || null,
            location_id: camModalLoc.id,
          }),
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          setCamErr((d as { error?: string }).error ?? "Couldn't update camera.")
          return
        }
        setNotice(`Updated camera for ${camModalLoc.name}.`)
      } else {
        if (!camName.trim()) {
          setCamErr("Camera name is required.")
          return
        }
        const res = await fetch("/api/gms/cameras", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: camName.trim(),
            zone_label: camZone.trim() || `${camModalLoc.name} Zone`,
            mode: camProtocol,
            stream_url: camProtocol === "standby" || camProtocol === "webcam" ? null : camUrl.trim() || null,
            location_id: camModalLoc.id,
          }),
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          setCamErr((d as { error?: string }).error ?? "Couldn't add camera.")
          return
        }
        setNotice(`Added camera to ${camModalLoc.name}.`)
      }
      await reloadAll()
      setCamModalLoc(null)
    } finally {
      setCamBusy(false)
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return locations.filter(l => {
      if (filterMode === "mapped" && !cleanArea(l.address)) return false
      if (filterMode === "with_cam" && camerasForLocation(l).length === 0) return false
      if (!q) return true
      return [l.name, l.address, l.code, l.type].some(v => v?.toLowerCase().includes(q))
    })
  }, [locations, filterMode, query, camerasForLocation])

  const stageCapacity = layoutForStage(stageSize.width, stageSize.height, filtered.length)
  // The list takes as many rows as fit the stage (less its 12px top and bottom padding).
  const pageSize = view === "list" ? Math.max(1, Math.floor((stageSize.height - 24) / LIST_ROW_H)) : stageCapacity.pageSize
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageStart = (safePage - 1) * pageSize
  const pageItems = filtered.slice(pageStart, pageStart + pageSize)
  const gridPlan = layoutForStage(stageSize.width, stageSize.height, pageItems.length)

  const editorMapQuery = coords
    ? `${coords.lat},${coords.lon}`
    : faddr.trim() || fname.trim() || "Dar es Salaam, Tanzania"
  const editorEmbedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(editorMapQuery)}&t=&z=15&ie=UTF8&iwloc=&output=embed`
  const editorGoogleUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(editorMapQuery)}`

  const previewArea = mapPreviewLoc ? cleanArea(mapPreviewLoc.address) ?? mapPreviewLoc.name : ""
  const previewEmbedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(previewArea)}&t=&z=15&ie=UTF8&iwloc=&output=embed`
  const previewGoogleUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(previewArea)}`

  const liveModalCamPreview: BranchCamera | null = camModalLoc
    ? {
        id: camId || "preview",
        code: cameras.find(c => c.id === camId)?.code ?? "CAM",
        name: camName || camModalLoc.name,
        angle: camZone || "Main Zone",
        protocol: camProtocol,
        streamUrl: camUrl,
        locationId: camModalLoc.id,
        refreshMs: 4000,
        autoLogMotion: false,
        enabled: true,
      }
    : null

  /** Step 2 of the Add/Edit popup: cameras queued here are saved with the location. */
  function renderCameraStep() {
    const editLoc = editId ? locations.find(l => l.id === editId) : undefined
    const current = editLoc ? camerasForLocation(editLoc) : []
    const rows: ({ kind: "current"; cam: BranchCamera } | { kind: "draft"; d: DraftCam })[] = [
      ...current.map(cam => ({ kind: "current" as const, cam })),
      ...drafts.map(d => ({ kind: "draft" as const, d })),
    ]
    const pages = Math.max(1, Math.ceil(rows.length / DRAFTS_PER_PAGE))
    const pg = Math.min(draftPage, pages - 1)
    // Any camera not already at this location (a new location has none yet, so every camera qualifies).
    const linkable = cameras.filter(c => !current.includes(c) && !drafts.some(d => d.kind === "link" && d.id === c.id))
    const branchName = fname.trim() || "this location"
    const enterQueues = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); queueCamera() } }
    const protoLabel = (p: CameraProtocol) => PROTOCOL_OPTIONS.find(o => o.value === p)?.label ?? p
    return (
      <div className={`${styles.modalBody} ${styles.camStep}`}>
        <div className={styles.camStepForm}>
          <div className={styles.filterGroup} role="group" aria-label="Camera source">
            <button type="button" aria-pressed={draftMode === "new"} className={`${styles.filterBtn} ${draftMode === "new" ? styles.isOn : ""}`} onClick={() => { setDraftMode("new"); setDErr("") }}>New camera</button>
            <button type="button" aria-pressed={draftMode === "link"} className={`${styles.filterBtn} ${draftMode === "link" ? styles.isOn : ""}`} onClick={() => { setDraftMode("link"); setDErr("") }} disabled={linkable.length === 0}
              title={linkable.length === 0 ? "Every camera is already here" : undefined}>Link existing</button>
          </div>
          {draftMode === "new" ? (
            <div className={styles.modalFields}>
              <div className="g-form-group">
                <label className="g-label" htmlFor="dc-name">Camera name</label>
                <input id="dc-name" className="g-input" value={dName} onChange={e => setDName(e.target.value)} onKeyDown={enterQueues} placeholder={`${branchName} Gate`} maxLength={120} />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="dc-zone">Zone it watches</label>
                <input id="dc-zone" className="g-input" value={dZone} onChange={e => setDZone(e.target.value)} onKeyDown={enterQueues} placeholder="e.g. Main entry, Workshop bay 2" maxLength={120} />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="dc-proto">Feed</label>
                <select id="dc-proto" className="g-select" value={dProtocol} onChange={e => setDProtocol(e.target.value as CameraProtocol)}>
                  {PROTOCOL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="dc-url">Stream address</label>
                <input id="dc-url" className="g-input" value={dUrl} onChange={e => setDUrl(e.target.value)} onKeyDown={enterQueues} disabled={!STREAM_PROTOCOLS.includes(dProtocol)}
                  placeholder={dProtocol === "rtsp_bridge" ? "http://go2rtc.local:1984/stream.html?src=gate" : dProtocol === "hls" ? "https://…/index.m3u8" : dProtocol === "mjpeg" ? "http://192.168.1.20/snapshot.jpg" : "Not needed for this feed"} maxLength={1000} />
              </div>
            </div>
          ) : (
            <div className="g-form-group">
              <label className="g-label" htmlFor="dc-link">Camera</label>
              <select id="dc-link" className="g-select" value={dLinkId} onChange={e => setDLinkId(e.target.value)}>
                <option value="">Choose…</option>
                {linkable.map(c => {
                  const at = locations.find(l => l.id === c.locationId)?.name
                  return <option key={c.id} value={c.id}>{c.name} · {c.code}{at ? ` (now at ${at})` : " (not placed)"}</option>
                })}
              </select>
              <span className="g-td-sm">Linking moves the camera here; it keeps its feed settings.</span>
            </div>
          )}
          {dErr && <span className={styles.modalErr} role="alert">{dErr}</span>}
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={queueCamera} style={{ justifySelf: "start" }}>
            <Plus size={14} aria-hidden="true" /> {draftMode === "new" ? "Add this camera" : "Link this camera"}
          </button>
        </div>

        <div className={styles.camStepList}>
          <div className={styles.camStepHead}>
            <strong>Cameras at {branchName}</strong>
            {pages > 1 && (
              <span className={styles.camStepPager}>
                <button type="button" aria-label="Previous cameras" disabled={pg <= 0} onClick={() => setDraftPage(pg - 1)}><ChevronLeft size={13} aria-hidden="true" /></button>
                {pg + 1} / {pages}
                <button type="button" aria-label="Next cameras" disabled={pg >= pages - 1} onClick={() => setDraftPage(pg + 1)}><ChevronRight size={13} aria-hidden="true" /></button>
              </span>
            )}
          </div>
          {rows.length === 0 ? (
            <div className={styles.camStepEmpty}>
              <Video size={26} aria-hidden="true" />
              <span>No cameras yet. Add one, or create the location now and add cameras later.</span>
            </div>
          ) : (
            <ul className={styles.camStepRows}>
              {rows.slice(pg * DRAFTS_PER_PAGE, pg * DRAFTS_PER_PAGE + DRAFTS_PER_PAGE).map(r => r.kind === "current" ? (
                <li key={r.cam.id}>
                  <span className={styles.camStepIc}><Video size={14} aria-hidden="true" /></span>
                  <span className={styles.camStepTxt}><b>{r.cam.name}</b><small>{r.cam.code} · {protoLabel(r.cam.protocol)}</small></span>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setEditorOpen(false); const loc = locations.find(l => l.id === editId); if (loc) openCameraModal(loc, r.cam) }}>
                    <Settings size={13} aria-hidden="true" /> Configure
                  </button>
                </li>
              ) : (
                <li key={r.d.key} className={styles.camStepDraft}>
                  <span className={styles.camStepIc}>{r.d.kind === "link" ? <ExternalLink size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}</span>
                  <span className={styles.camStepTxt}>
                    <b>{r.d.name}</b>
                    <small>{r.d.kind === "link" ? "Moves here on save" : `New · ${protoLabel(r.d.protocol)}${r.d.zone ? ` · ${r.d.zone}` : ""}`}</small>
                  </span>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${r.d.name}`}
                    onClick={() => setDrafts(ds => ds.filter(x => x.key !== r.d.key))}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <span className="g-td-sm">{editId ? "New and linked cameras are saved with your changes." : "Saved when you create the location."}</span>
        </div>
      </div>
    )
  }

  return (
    <>
      <Header
        title="Locations"
        badge={!loading && !loadError ? `${locations.length} total` : undefined}
        actions={
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={openAdd}>
            <Plus size={14} aria-hidden="true" /> Add location
          </button>
        }
      />

      <main className={`g-main locv-main ${styles.main}`}>
        {notice && (
          <div className={styles.bannerOk} role="status">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notice">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {bannerError && (
          <div className={styles.bannerErr} role="alert">
            <span>{bannerError}</span>
            <button type="button" onClick={() => setBannerError("")} aria-label="Dismiss error">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <section className={`g-card ${styles.directory}`} aria-label="Branch locations">
          <div className={styles.toolbar}>
            <div className={styles.searchWrap}>
              <Search size={15} className={styles.searchIcon} aria-hidden="true" />
              <input
                aria-label="Search locations"
                type="search"
                className={`g-input ${styles.searchInput}`}
                placeholder="Search branch name, code, or city…"
                value={query}
                onChange={e => {
                  setQuery(e.target.value)
                  setPage(1)
                }}
              />
              {query && (
                <button
                  type="button"
                  className={styles.searchClear}
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("")
                    setPage(1)
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className={styles.toolbarRight}>
              <div className={styles.filterGroup} role="group" aria-label="Filter locations">
                {(
                  [
                    ["all", "All"],
                    ["mapped", "With map"],
                    ["with_cam", "With camera"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filterMode === key}
                    className={`${styles.filterBtn} ${filterMode === key ? styles.isOn : ""}`}
                    onClick={() => {
                      setFilterMode(key)
                      setPage(1)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className={styles.filterGroup} role="group" aria-label="View">
                <button type="button" aria-pressed={view === "grid"} aria-label="Grid view" title="Grid view"
                  className={`${styles.filterBtn} ${styles.viewBtn} ${view === "grid" ? styles.isOn : ""}`} onClick={() => chooseView("grid")}>
                  <LayoutGrid size={15} aria-hidden="true" />
                </button>
                <button type="button" aria-pressed={view === "list"} aria-label="List view" title="List view"
                  className={`${styles.filterBtn} ${styles.viewBtn} ${view === "list" ? styles.isOn : ""}`} onClick={() => chooseView("list")}>
                  <List size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div ref={stageRef} className={styles.gridStage}>
            {loading ? (
              <div className={styles.state} role="status">
                <Loader2 size={24} className="gms-spin" />
                <span>Loading locations &amp; camera feeds…</span>
              </div>
            ) : loadError ? (
              <div className={styles.state} role="alert">
                <strong>Couldn&apos;t load locations</strong>
                <button
                  type="button"
                  className="g-btn g-btn-outline g-btn-sm"
                  onClick={() => {
                    setLoading(true)
                    void reloadAll()
                  }}
                >
                  Retry
                </button>
              </div>
            ) : pageItems.length === 0 ? (
              <div className={styles.state}>
                <Building2 size={34} style={{ opacity: 0.35 }} aria-hidden="true" />
                <strong>{locations.length ? "No locations match your filter" : "No locations added yet"}</strong>
                <span>
                  {locations.length
                    ? "Try clearing the search query or switching back to All."
                    : "Add your first workshop branch, slipway, or warehouse location."}
                </span>
                {!locations.length && (
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={openAdd}>
                    <Plus size={14} aria-hidden="true" /> Add location
                  </button>
                )}
              </div>
            ) : view === "list" ? (
              <ul className={styles.list}>
                {pageItems.map(loc => {
                  const area = cleanArea(loc.address)
                  const locCams = camerasForLocation(loc)
                  const live = locCams.some(c => c.protocol === "webcam" || ((c.protocol === "mjpeg" || c.protocol === "hls" || c.protocol === "rtsp_bridge") && c.streamUrl))
                  return (
                    <li key={loc.id} className={styles.row}>
                      <span className={styles.icon}><Building2 size={17} aria-hidden="true" /></span>
                      <div className={styles.rowMain}>
                        <strong title={loc.name}>{loc.name}</strong>
                        <small>{[loc.type, loc.code].filter(Boolean).join(" · ") || "Branch"}</small>
                      </div>
                      <span className={styles.rowArea} title={area ?? "Area not recorded"}>
                        <MapPin size={12} aria-hidden="true" /> {area || "Area not recorded"}
                      </span>
                      <span className={styles.rowCams}>
                        <span className={`${styles.liveDot} ${live ? styles.isLive : ""}`} aria-hidden="true" />
                        {locCams.length === 0 ? "No camera" : `${locCams.length} camera${locCams.length === 1 ? "" : "s"}${live ? " · live" : ""}`}
                      </span>
                      <span className={styles.rowBadge}>
                        {loc.isDefault && <span className={styles.defaultBadge}><Star size={10} aria-hidden="true" /> Default</span>}
                      </span>
                      <span className={styles.rowActs}>
                        <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-haspopup="dialog" disabled={!area}
                          aria-label={`Map for ${loc.name}`} title={area ? "Show the map" : "No area pinned"} onClick={() => setMapPreviewLoc(loc)}>
                          <MapPin size={14} aria-hidden="true" />
                        </button>
                        <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-haspopup="dialog"
                          aria-label={`${locCams.length ? "Cameras" : "Link a camera"} for ${loc.name}`} title={locCams.length ? "Cameras" : "Link a camera"}
                          onClick={() => openCameraModal(loc, locCams[0] ?? null)}>
                          <Video size={14} aria-hidden="true" />
                        </button>
                        <button type="button" className="g-btn g-btn-outline g-btn-sm" aria-haspopup="dialog" onClick={() => openEdit(loc)} aria-label={`Edit ${loc.name}`}>
                          <Pencil size={12} aria-hidden="true" /> <span className={styles.rowEditLbl}>Edit</span>
                        </button>
                      </span>
                    </li>
                  )
                })}
                <li className={styles.listFill} aria-hidden="true">
                  <div className={styles.listFillIn}>
                    <span className={styles.listFillArt}><MapPin size={34} strokeWidth={1.6} /></span>
                    <strong>{locations.length} location{locations.length === 1 ? "" : "s"}</strong>
                    <span>Pin each one&apos;s area for the map, and link its cameras for the CCTV wall.</span>
                  </div>
                </li>
              </ul>
            ) : (
              <ul
                className={styles.grid}
                data-density={gridPlan.density}
                style={
                  {
                    "--loc-cols": gridPlan.cols,
                    "--loc-rows": gridPlan.rows,
                  } as CSSProperties
                }
              >
                {pageItems.map(loc => {
                  const area = cleanArea(loc.address)
                  const mapSrc = area
                    ? `https://maps.google.com/maps?q=${encodeURIComponent(area)}&t=&z=14&ie=UTF8&iwloc=&output=embed`
                    : ""
                  const locCams = camerasForLocation(loc)
                  const camIdx = locCams.length ? (camIndexByLoc[loc.id] ?? 0) % locCams.length : 0
                  const activeCam = locCams[camIdx] ?? null
                  const isLiveCam = Boolean(
                    activeCam &&
                      (activeCam.protocol === "webcam" ||
                        ((activeCam.protocol === "mjpeg" ||
                          activeCam.protocol === "hls" ||
                          activeCam.protocol === "rtsp_bridge") &&
                          activeCam.streamUrl)),
                  )

                  return (
                    <li key={loc.id} className={styles.branch}>
                      {/* Card Header */}
                      <div className={styles.branchHead}>
                        <div className={styles.branchIdGroup}>
                          <span className={styles.icon}>
                            <Building2 size={gridPlan.density === "compact" ? 15 : 19} aria-hidden="true" />
                          </span>
                          <div className={styles.branchTitles}>
                            <span className={styles.meta}>
                              {[loc.type, loc.code].filter(Boolean).join(" · ") || "Branch"}
                            </span>
                            <h2 className={styles.branchTitle} title={loc.name}>
                              {loc.name}
                            </h2>
                            <p className={styles.address} title={area ?? "Area not recorded"}>
                              <MapPin size={12} aria-hidden="true" />
                              <span className={styles.addressText}>{area || "Area not recorded"}</span>
                            </p>
                          </div>
                        </div>

                        <div className={styles.headActions}>
                          {loc.isDefault && (
                            <span className={styles.defaultBadge}>
                              <Star size={10} aria-hidden="true" /> Default
                            </span>
                          )}
                          <button
                            type="button"
                            className="g-btn g-btn-outline g-btn-sm"
                            onClick={() => openEdit(loc)}
                            aria-label={`Edit ${loc.name}`}
                          >
                            <Pencil size={12} aria-hidden="true" /> Edit
                          </button>
                        </div>
                      </div>

                      {/* Inline Map & Camera Feed Inside Card */}
                      <div className={styles.mediaSplit}>
                        {/* Map Pane */}
                        <div className={styles.mediaPane} aria-label={`${loc.name} map`}>
                          {area ? (
                            <>
                              <iframe
                                title={`Map for ${loc.name}`}
                                src={mapSrc}
                                className={styles.mapFrame}
                                loading="lazy"
                                referrerPolicy="no-referrer-when-downgrade"
                              />
                              <div className={styles.paneOverlayBottom}>
                                <span className={styles.panePill}>
                                  <MapPin size={11} aria-hidden="true" /> Map
                                </span>
                                <button
                                  type="button"
                                  className={styles.paneIconBtn}
                                  onClick={() => setMapPreviewLoc(loc)}
                                  aria-label={`Expand map for ${loc.name}`}
                                  title="Expand map"
                                >
                                  <Maximize2 size={11} aria-hidden="true" />
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className={styles.paneOverlayTop}>
                                <span className={styles.panePill}>
                                  <MapPin size={11} aria-hidden="true" /> Map
                                </span>
                              </div>
                              <div className={styles.paneEmpty}>
                                <MapPin size={18} aria-hidden="true" style={{ opacity: 0.45 }} />
                                <span>No area pinned</span>
                                <button
                                  type="button"
                                  className="g-btn g-btn-outline g-btn-sm"
                                  onClick={() => openEdit(loc)}
                                >
                                  Pin area
                                </button>
                              </div>
                            </>
                          )}
                        </div>

                        {/* Camera Feed Pane */}
                        <div className={`${styles.mediaPane} ${styles.camPane}`} aria-label={`${loc.name} camera feed`}>
                          <div className={styles.paneOverlayTop}>
                            <span className={styles.panePill}>
                              <span className={`${styles.liveDot} ${isLiveCam ? styles.isLive : ""}`} aria-hidden="true" />
                              {activeCam ? activeCam.code : "CCTV"}
                            </span>
                            <div className={styles.paneBtns}>
                              {locCams.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    className={styles.paneIconBtn}
                                    aria-label={`Previous camera for ${loc.name}`}
                                    onClick={() =>
                                      setCamIndexByLoc(prev => ({
                                        ...prev,
                                        [loc.id]: (camIdx - 1 + locCams.length) % locCams.length,
                                      }))
                                    }
                                  >
                                    <ChevronLeft size={12} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.paneIconBtn}
                                    aria-label={`Next camera for ${loc.name}`}
                                    onClick={() =>
                                      setCamIndexByLoc(prev => ({
                                        ...prev,
                                        [loc.id]: (camIdx + 1) % locCams.length,
                                      }))
                                    }
                                  >
                                    <ChevronRight size={12} aria-hidden="true" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className={styles.paneIconBtn}
                                aria-label={`Configure camera for ${loc.name}`}
                                title="Configure or switch camera"
                                onClick={() => openCameraModal(loc, activeCam)}
                              >
                                <Settings size={11} aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          {activeCam ? (
                            <>
                              <CameraPreviewViewport cam={activeCam} tick={tick} />
                              <div className={styles.camBottomBar}>
                                <span className={styles.camNameChip} title={`${activeCam.name} · ${activeCam.angle}`}>
                                  {activeCam.name}
                                  {locCams.length > 1 ? ` (${camIdx + 1}/${locCams.length})` : ""}
                                </span>
                                <button
                                  type="button"
                                  className={styles.camConfigLink}
                                  onClick={() => openCameraModal(loc, activeCam)}
                                >
                                  {isLiveCam ? "Feed" : "Connect"}
                                </button>
                              </div>
                            </>
                          ) : (
                            <div className={styles.camStandby}>
                              <Video size={18} style={{ opacity: 0.55 }} aria-hidden="true" />
                              <span className={styles.camStandbyTitle}>No camera linked</span>
                              <button
                                type="button"
                                className={styles.camConfigLink}
                                onClick={() => openCameraModal(loc, null)}
                              >
                                Link camera
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <footer className={styles.footer}>
            <span>
              {filtered.length === 0
                ? "0 locations"
                : `Showing ${pageStart + 1}–${pageStart + pageItems.length} of ${filtered.length} locations`}
            </span>

            {totalPages > 1 && (
              <div className={styles.pager}>
                <button
                  type="button"
                  className="g-btn g-btn-outline g-btn-sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" /> Prev
                </button>
                <div className={styles.pageNums}>
                  <span className={styles.pageCompact}>{safePage} / {totalPages}</span>
                  {pageWindow(safePage, totalPages).map((n, i) => n === "gap" ? (
                    <span key={`gap-${i}`} className={styles.pageGap} aria-hidden="true">…</span>
                  ) : (
                    <button
                      key={n}
                      type="button"
                      className={`${styles.pageNum} ${n === safePage ? styles.isCurrent : ""}`}
                      aria-current={n === safePage ? "page" : undefined}
                      onClick={() => setPage(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="g-btn g-btn-outline g-btn-sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                >
                  Next <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {/* ── Popup 1: Add / Edit Location Modal ──────────────────────────── */}
      {editorOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.modalBackdrop}
            onMouseDown={e => {
              if (e.target === e.currentTarget) setEditorOpen(false)
            }}
          >
            <div className={`${styles.modal} ${editorStep === "cameras" ? styles.modalWide : ""}`} role="dialog" aria-modal="true" aria-label={editId ? "Edit location" : "Add location"}>
              <div className={styles.modalHead}>
                <h2 className={styles.modalTitle}>
                  <Building2 size={17} aria-hidden="true" /> {editId ? "Edit location" : "Add location"}
                </h2>
                <button type="button" className={styles.modalClose} aria-label="Close modal" onClick={() => setEditorOpen(false)}>
                  <X size={15} aria-hidden="true" />
                </button>
              </div>

              <div className={styles.stepTabs} role="tablist" aria-label="Location setup">
                <button type="button" role="tab" aria-selected={editorStep === "details"} className={editorStep === "details" ? styles.isOn : ""} onClick={() => setEditorStep("details")}>
                  <span className={styles.stepNum}>1</span> Details
                </button>
                <button type="button" role="tab" aria-selected={editorStep === "cameras"} className={editorStep === "cameras" ? styles.isOn : ""}
                  onClick={() => { if (!fname.trim()) { setFormError("Name the branch first."); return } setFormError(""); setEditorStep("cameras") }}>
                  <span className={styles.stepNum}>2</span> Cameras
                  {(editId ? camerasForLocation(locations.find(l => l.id === editId) ?? ({ id: editId, isDefault: false } as Location)).length : 0) + drafts.length > 0 && (
                    <span className={styles.stepCount}>{(editId ? camerasForLocation(locations.find(l => l.id === editId) ?? ({ id: editId, isDefault: false } as Location)).length : 0) + drafts.length}</span>
                  )}
                </button>
              </div>

              <form onSubmit={handleSave}>
                {editorStep === "cameras" ? renderCameraStep() : (
                <div className={styles.modalBody}>
                  <div className={styles.modalFields}>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="loc-name">
                        Branch name
                      </label>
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

                    <div className="g-form-group" style={{ position: "relative" }} ref={addrWrapRef}>
                      <label className="g-label" htmlFor="loc-addr">
                        City or area
                      </label>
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

                  <div className={styles.modalMapBox}>
                    <div className={styles.modalMapBar}>
                      <span>
                        <MapPin size={13} aria-hidden="true" style={{ display: "inline", marginRight: 5 }} />
                        <strong>Map preview:</strong> {editorMapQuery}
                      </span>
                      <a href={editorGoogleUrl} target="_blank" rel="noreferrer" className="g-btn g-btn-outline g-btn-sm">
                        <ExternalLink size={13} aria-hidden="true" /> Open in Google Maps
                      </a>
                    </div>
                    <iframe
                      title="Branch location map preview"
                      src={editorEmbedUrl}
                      className={styles.modalMapFrame}
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                    />
                  </div>
                </div>
                )}

                <div className={styles.modalFoot}>
                  {formError && (
                    <span className={styles.modalErr} role="alert">
                      {formError}
                    </span>
                  )}
                  <div className={styles.modalFootBtns}>
                    {editorStep === "cameras" ? (
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setEditorStep("details")}>
                        <ChevronLeft size={14} aria-hidden="true" /> Details
                      </button>
                    ) : (
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setEditorOpen(false)}>
                        Cancel
                      </button>
                    )}
                    {editorStep === "details" && (
                      <button type="button" className="g-btn g-btn-outline g-btn-sm"
                        onClick={() => { if (!fname.trim()) { setFormError("Name the branch first."); return } setFormError(""); setEditorStep("cameras") }}>
                        <Camera size={14} aria-hidden="true" /> Cameras <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    )}
                    <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>
                      <Check size={14} aria-hidden="true" /> {saving ? "Saving…" : editId ? "Save Changes" : drafts.length ? `Create with ${drafts.length} camera${drafts.length === 1 ? "" : "s"}` : "Create Location"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* ── Popup 2: Expanded Map Preview Modal ─────────────────────────── */}
      {mapPreviewLoc &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.modalBackdrop}
            onMouseDown={e => {
              if (e.target === e.currentTarget) setMapPreviewLoc(null)
            }}
          >
            <div className={styles.modal} role="dialog" aria-modal="true" aria-label={`Map for ${mapPreviewLoc.name}`}>
              <div className={styles.modalHead}>
                <h2 className={styles.modalTitle}>
                  <MapPin size={17} aria-hidden="true" /> {mapPreviewLoc.name}
                </h2>
                <button type="button" className={styles.modalClose} aria-label="Close map preview" onClick={() => setMapPreviewLoc(null)}>
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
              <div className={styles.modalBody}>
                <div className={styles.modalMapBox}>
                  <div className={styles.modalMapBar}>
                    <span>
                      <strong>Area:</strong> {previewArea}
                    </span>
                    <a href={previewGoogleUrl} target="_blank" rel="noreferrer" className="g-btn g-btn-outline g-btn-sm">
                      <ExternalLink size={13} aria-hidden="true" /> Open in Google Maps
                    </a>
                  </div>
                  <iframe
                    title={`Expanded map for ${mapPreviewLoc.name}`}
                    src={previewEmbedUrl}
                    className={`${styles.modalMapFrame} ${styles.modalMapFrameTall}`}
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              </div>
              <div className={styles.modalFoot}>
                <div className={styles.modalFootBtns}>
                  <button
                    type="button"
                    className="g-btn g-btn-outline g-btn-sm"
                    onClick={() => {
                      const target = mapPreviewLoc
                      setMapPreviewLoc(null)
                      openEdit(target)
                    }}
                  >
                    <Pencil size={13} aria-hidden="true" /> Edit location
                  </button>
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setMapPreviewLoc(null)}>
                    Done
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* ── Popup 3: Camera Feed & Setup per Location Modal ─────────────── */}
      {camModalLoc &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.modalBackdrop}
            onMouseDown={e => {
              if (e.target === e.currentTarget) setCamModalLoc(null)
            }}
          >
            <div className={styles.modal} role="dialog" aria-modal="true" aria-label={`Camera for ${camModalLoc.name}`}>
              <div className={styles.modalHead}>
                <h2 className={styles.modalTitle}>
                  <Video size={17} aria-hidden="true" /> {camModalLoc.name} · Camera feed
                </h2>
                <button type="button" className={styles.modalClose} aria-label="Close camera modal" onClick={() => setCamModalLoc(null)}>
                  <X size={15} aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={e => void handleCameraSubmit(e)}>
                <div className={styles.modalBody}>
                  {liveModalCamPreview && camModalTab !== "assign" && (
                    <div className={`${styles.mediaPane} ${styles.camPane}`} style={{ height: 185 }}>
                      <CameraPreviewViewport cam={liveModalCamPreview} tick={tick} interactive />
                    </div>
                  )}

                  <div className={styles.camModalTabs} role="tablist" aria-label="Camera setup mode">
                    {camId && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={camModalTab === "edit"}
                        className={`${styles.camModalTab} ${camModalTab === "edit" ? styles.isOn : ""}`}
                        onClick={() => setCamModalTab("edit")}
                      >
                        Configure feed
                      </button>
                    )}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={camModalTab === "assign"}
                      className={`${styles.camModalTab} ${camModalTab === "assign" ? styles.isOn : ""}`}
                      onClick={() => setCamModalTab("assign")}
                    >
                      Link existing camera
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={camModalTab === "new"}
                      className={`${styles.camModalTab} ${camModalTab === "new" ? styles.isOn : ""}`}
                      onClick={() => {
                        setCamModalTab("new")
                        setCamName(`${camModalLoc.name} Gate`)
                        setCamZone(`${camModalLoc.name} · Main Entry`)
                        setCamProtocol("standby")
                        setCamUrl("")
                      }}
                    >
                      Add new camera
                    </button>
                  </div>

                  {camModalTab === "assign" ? (
                    <div className="g-form-group" style={{ marginBottom: 0 }}>
                      <label className="g-label" htmlFor="loc-cam-select">
                        Workspace camera
                      </label>
                      <select
                        id="loc-cam-select"
                        className="g-select"
                        value={assignCamId}
                        onChange={e => setAssignCamId(e.target.value)}
                      >
                        <option value="">Choose a camera…</option>
                        {cameras.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.code} · {c.name} ({c.angle})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className={styles.modalFields}>
                      <div className="g-form-group">
                        <label className="g-label" htmlFor="loc-cam-name">
                          Camera name
                        </label>
                        <input
                          id="loc-cam-name"
                          className="g-input"
                          value={camName}
                          onChange={e => setCamName(e.target.value)}
                          placeholder="e.g. Entrance Gate"
                          required
                        />
                      </div>
                      <div className="g-form-group">
                        <label className="g-label" htmlFor="loc-cam-zone">
                          Angle / zone label
                        </label>
                        <input
                          id="loc-cam-zone"
                          className="g-input"
                          value={camZone}
                          onChange={e => setCamZone(e.target.value)}
                          placeholder="e.g. Main Gate · Entry Lane"
                        />
                      </div>
                      <div className="g-form-group">
                        <label className="g-label" htmlFor="loc-cam-proto">
                          Feed source
                        </label>
                        <select
                          id="loc-cam-proto"
                          className="g-select"
                          value={camProtocol}
                          onChange={e => setCamProtocol(e.target.value as CameraProtocol)}
                        >
                          {PROTOCOL_OPTIONS.map(o => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      {camProtocol !== "standby" && camProtocol !== "webcam" && (
                        <div className="g-form-group">
                          <label className="g-label" htmlFor="loc-cam-url">
                            Stream URL
                          </label>
                          <input
                            id="loc-cam-url"
                            className="g-input"
                            value={camUrl}
                            onChange={e => setCamUrl(e.target.value)}
                            placeholder="http://.../snapshot.jpg or .m3u8"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className={styles.modalFoot}>
                  {camErr && (
                    <span className={styles.modalErr} role="alert">
                      {camErr}
                    </span>
                  )}
                  <div className={styles.modalFootBtns}>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setCamModalLoc(null)}>
                      Cancel
                    </button>
                    <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={camBusy}>
                      <Check size={14} aria-hidden="true" /> {camBusy ? "Saving…" : "Save camera"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
