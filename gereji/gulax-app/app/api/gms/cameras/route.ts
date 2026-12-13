import { NextResponse } from "next/server"
import fs from "fs"
import path from "path"
import crypto from "crypto"
import { auth } from "@/lib/auth"

export type CameraRow = {
  id: string
  companyId: string
  slot: number
  code: string
  name: string
  angle: string
  protocol: "mjpeg" | "hls" | "rtsp_bridge" | "webcam" | "standby"
  streamUrl: string
  refreshMs: number
  autoLogMotion: boolean
  enabled: boolean
  updatedAt: number
}

export type CameraLogRow = {
  id: string
  companyId: string
  cameraId: string
  cameraCode: string
  cameraName: string
  eventType: string
  severity: "info" | "warning" | "alert"
  message: string
  plate: string | null
  createdAt: number
}

type CameraStore = {
  cameras: CameraRow[]
  logs: CameraLogRow[]
}

const STORE_PATH = path.join(process.cwd(), ".gereji-cameras.json")

export function readCameraStore(): CameraStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as Partial<CameraStore>
      return {
        cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      }
    }
  } catch { /* recreate on corrupt file */ }
  return { cameras: [], logs: [] }
}

export function writeCameraStore(store: CameraStore) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), "utf8")
}

export function ensureDefaultCameras(store: CameraStore, companyId: string): boolean {
  if (store.cameras.some(c => c.companyId === companyId)) return false
  const now = Math.floor(Date.now() / 1000)
  const cams: CameraRow[] = [
    { id: crypto.randomUUID(), companyId, slot: 1, code: "CAM-01", name: "Entrance", angle: "Main Gate · Entry Lane", protocol: "standby", streamUrl: "", refreshMs: 3000, autoLogMotion: true, enabled: true, updatedAt: now },
    { id: crypto.randomUUID(), companyId, slot: 2, code: "CAM-02", name: "Garage", angle: "Workshop Floor · Bays", protocol: "standby", streamUrl: "", refreshMs: 3000, autoLogMotion: true, enabled: true, updatedAt: now },
    { id: crypto.randomUUID(), companyId, slot: 3, code: "CAM-03", name: "Office", angle: "Front Office · Reception", protocol: "standby", streamUrl: "", refreshMs: 3000, autoLogMotion: true, enabled: true, updatedAt: now },
  ]
  store.cameras.push(...cams)
  store.logs.unshift(
    { id: crypto.randomUUID(), companyId, cameraId: cams[2].id, cameraCode: cams[2].code, cameraName: cams[2].name, eventType: "motion", severity: "info", message: "Wash lane movement detected — handover prep", plate: "T 304 CZN", createdAt: now - 140 },
    { id: crypto.randomUUID(), companyId, cameraId: cams[1].id, cameraCode: cams[1].code, cameraName: cams[1].name, eventType: "bay_activity", severity: "info", message: "Hydraulic lift engaged on Bay 2 (Hilux GD-6)", plate: "T 819 EKP", createdAt: now - 480 },
    { id: crypto.randomUUID(), companyId, cameraId: cams[0].id, cameraCode: cams[0].code, cameraName: cams[0].name, eventType: "vehicle_entry", severity: "info", message: "Vehicle entered Main Gate — routed to Bay 1", plate: "T 482 DQR", createdAt: now - 920 },
  )
  return true
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const companyId = session.user.companyId
  const store = readCameraStore()
  if (ensureDefaultCameras(store, companyId)) writeCameraStore(store)

  const cameras = store.cameras
    .filter(c => c.companyId === companyId && c.enabled !== false)
    .sort((a, b) => a.slot - b.slot)
  const logs = store.logs
    .filter(l => l.companyId === companyId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 40)

  return NextResponse.json({ cameras, logs })
}

export async function PATCH(req: Request) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const companyId = session.user.companyId
  const body = await req.json()
  const id = String(body.id ?? "")
  if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 })

  const store = readCameraStore()
  ensureDefaultCameras(store, companyId)
  const idx = store.cameras.findIndex(c => c.id === id && c.companyId === companyId)
  if (idx === -1) return NextResponse.json({ error: "Camera not found" }, { status: 404 })

  const existing = store.cameras[idx]
  const now = Math.floor(Date.now() / 1000)
  const protocol = ["mjpeg", "hls", "rtsp_bridge", "webcam", "standby"].includes(body.protocol)
    ? (body.protocol as CameraRow["protocol"])
    : existing.protocol

  const updated: CameraRow = {
    ...existing,
    name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
    angle: body.angle !== undefined ? String(body.angle).trim() || existing.angle : existing.angle,
    protocol,
    streamUrl: body.streamUrl !== undefined ? String(body.streamUrl).trim() : existing.streamUrl,
    refreshMs: body.refreshMs !== undefined ? Math.max(500, Math.min(60000, Number(body.refreshMs) || 3000)) : existing.refreshMs,
    autoLogMotion: body.autoLogMotion !== undefined ? Boolean(body.autoLogMotion) : existing.autoLogMotion,
    enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled,
    updatedAt: now,
  }
  store.cameras[idx] = updated

  store.logs.unshift({
    id: crypto.randomUUID(),
    companyId,
    cameraId: updated.id,
    cameraCode: updated.code,
    cameraName: updated.name,
    eventType: "config",
    severity: "info",
    message: `Updated ${updated.code} (${updated.protocol.toUpperCase()} · ${updated.angle})${updated.streamUrl ? " — stream connected" : ""}`,
    plate: null,
    createdAt: now,
  })
  store.logs = store.logs.slice(0, 200)
  writeCameraStore(store)

  return NextResponse.json({ camera: updated })
}

/** Adding and removing cameras is a Settings action: same rule as Settings' canEdit. */
const canManageCameras = (role: unknown) => role === "owner" || role === "super_admin"

const PROTOCOLS = ["mjpeg", "hls", "rtsp_bridge", "webcam", "standby"] as const

/** Settings ▸ CCTV Cameras: add a camera. The code continues past removed cameras so it is never reused. */
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const companyId = session.user.companyId
  if (!canManageCameras(session.user.role)) return NextResponse.json({ error: "Only the workspace owner can add or remove cameras" }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const name = String(body.name ?? "").trim()
  const angle = String(body.angle ?? "").trim()
  if (name.length < 2) return NextResponse.json({ error: "Camera name is required" }, { status: 400 })

  const store = readCameraStore()
  ensureDefaultCameras(store, companyId)
  const own = store.cameras.filter(c => c.companyId === companyId)
  if (own.filter(c => c.enabled !== false).length >= 12) return NextResponse.json({ error: "A workspace can have up to 12 cameras" }, { status: 409 })
  const slot = own.reduce((m, c) => Math.max(m, c.slot), 0) + 1
  const now = Math.floor(Date.now() / 1000)
  const protocol = PROTOCOLS.includes(body.protocol) ? (body.protocol as CameraRow["protocol"]) : "standby"
  const camera: CameraRow = {
    id: crypto.randomUUID(), companyId, slot, code: `CAM-${String(slot).padStart(2, "0")}`,
    name, angle: angle || "Unassigned zone", protocol,
    streamUrl: protocol === "standby" || protocol === "webcam" ? "" : String(body.streamUrl ?? "").trim(),
    refreshMs: Math.max(500, Math.min(60000, Number(body.refreshMs) || 3000)),
    autoLogMotion: Boolean(body.autoLogMotion), enabled: true, updatedAt: now,
  }
  store.cameras.push(camera)
  store.logs.unshift({ id: crypto.randomUUID(), companyId, cameraId: camera.id, cameraCode: camera.code, cameraName: camera.name, eventType: "config", severity: "info", message: `Added ${camera.code} (${camera.name})`, plate: null, createdAt: now })
  store.logs = store.logs.slice(0, 200)
  writeCameraStore(store)
  return NextResponse.json({ camera }, { status: 201 })
}

/** Settings ▸ CCTV Cameras: remove a camera. Soft removal keeps its history in the logs. */
export async function DELETE(req: Request) {
  const session = await auth()
  if (!session?.user?.companyId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const companyId = session.user.companyId
  if (!canManageCameras(session.user.role)) return NextResponse.json({ error: "Only the workspace owner can add or remove cameras" }, { status: 403 })
  const id = new URL(req.url).searchParams.get("id") ?? ""
  if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 })
  const store = readCameraStore()
  const cam = store.cameras.find(c => c.id === id && c.companyId === companyId && c.enabled !== false)
  if (!cam) return NextResponse.json({ error: "Camera not found" }, { status: 404 })
  const now = Math.floor(Date.now() / 1000)
  cam.enabled = false
  cam.updatedAt = now
  store.logs.unshift({ id: crypto.randomUUID(), companyId, cameraId: cam.id, cameraCode: cam.code, cameraName: cam.name, eventType: "config", severity: "info", message: `Removed ${cam.code} (${cam.name})`, plate: null, createdAt: now })
  store.logs = store.logs.slice(0, 200)
  writeCameraStore(store)
  return NextResponse.json({ ok: true })
}
