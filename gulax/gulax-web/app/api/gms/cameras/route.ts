import { NextRequest, NextResponse } from "next/server";
import { gulaxApi } from "@/lib/hudumika/gulax-api";
import { errorResponse } from "@/lib/hudumika/client";

type RawCamera = Record<string, unknown>;
type RawLog = Record<string, unknown>;

function normalizeCamera(c: RawCamera, idx: number) {
  const code = String(c.code ?? c.camera_code ?? `CAM-0${idx + 1}`);
  const slotNum = Number.parseInt(code.replace(/\D+/g, ""), 10);
  return {
    ...c,
    id: String(c.id ?? ""),
    slot: Number.isFinite(slotNum) && slotNum > 0 ? slotNum : idx + 1,
    code,
    name: String(c.name ?? code),
    angle: String(c.angle ?? c.zone_label ?? ""),
    protocol: String(c.protocol ?? c.mode ?? "standby"),
    streamUrl: String(c.streamUrl ?? c.stream_url ?? ""),
    refreshMs: Number(c.refreshMs ?? c.refresh_interval_ms ?? 5000),
    autoLogMotion: Boolean(c.autoLogMotion ?? c.auto_log_motion ?? false),
    locationId: c.locationId ?? c.location_id ? String(c.locationId ?? c.location_id) : null,
    enabled: c.enabled !== undefined ? Boolean(c.enabled) : c.is_active !== undefined ? Boolean(c.is_active) : true,
  };
}

function normalizeLog(l: RawLog) {
  const createdRaw = l.createdAt ?? l.captured_at;
  const createdSec = typeof createdRaw === "number"
    ? createdRaw
    : createdRaw
      ? Math.floor(new Date(String(createdRaw)).getTime() / 1000)
      : Math.floor(Date.now() / 1000);
  return {
    ...l,
    id: String(l.id ?? ""),
    cameraId: String(l.cameraId ?? l.camera_id ?? ""),
    cameraCode: String(l.cameraCode ?? l.camera_code ?? ""),
    cameraName: String(l.cameraName ?? l.camera_name ?? ""),
    eventType: String(l.eventType ?? l.event_type ?? "motion"),
    severity: String(l.severity ?? "info"),
    message: String(l.message ?? ""),
    plate: l.plate ? String(l.plate) : null,
    createdAt: createdSec,
  };
}

function toSnakeCameraPayload(body: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if (body.name !== undefined) out.name = body.name;
  if (body.angle !== undefined || body.zone_label !== undefined) out.zone_label = body.zone_label ?? body.angle;
  if (body.protocol !== undefined || body.mode !== undefined) out.mode = body.mode ?? body.protocol;
  if (body.streamUrl !== undefined || body.stream_url !== undefined) out.stream_url = body.stream_url ?? body.streamUrl ?? null;
  if (body.refreshMs !== undefined || body.refresh_interval_ms !== undefined) {
    out.refresh_interval_ms = Number(body.refresh_interval_ms ?? body.refreshMs);
  }
  if (body.autoLogMotion !== undefined || body.auto_log_motion !== undefined) {
    out.auto_log_motion = Boolean(body.auto_log_motion ?? body.autoLogMotion);
  }
  if (body.enabled !== undefined || body.is_active !== undefined) {
    out.is_active = Boolean(body.is_active ?? body.enabled);
  }
  if (body.camera_code !== undefined || body.code !== undefined) {
    out.camera_code = body.camera_code ?? body.code;
  }
  if (body.locationId !== undefined || body.location_id !== undefined) {
    const loc = body.location_id ?? body.locationId;
    out.location_id = loc ? String(loc) : null;
  }
  return out;
}

export async function GET() {
  try {
    const data = await gulaxApi.get<{ cameras?: RawCamera[]; logs?: RawLog[] }>("/v1/gulax/cameras");
    return NextResponse.json({
      cameras: (data.cameras ?? []).map(normalizeCamera),
      logs: (data.logs ?? []).map(normalizeLog),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const id = String(body?.id ?? "");
    if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 });
    const data = await gulaxApi.patch<{ camera?: RawCamera }>(
      `/v1/gulax/cameras/${encodeURIComponent(id)}`,
      toSnakeCameraPayload(body),
    );
    return NextResponse.json({
      ...data,
      camera: data.camera ? normalizeCamera(data.camera, 0) : undefined,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

// Settings ▸ CCTV Cameras: add a camera (gulax-api enforces the manager role).
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const data = await gulaxApi.post<{ camera?: RawCamera }>("/v1/gulax/cameras", toSnakeCameraPayload(body));
    return NextResponse.json(
      { ...data, camera: data.camera ? normalizeCamera(data.camera, 0) : undefined },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}

// Settings ▸ CCTV Cameras: remove a camera (soft removal; its logs are kept).
export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id") ?? "";
    if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 });
    const data = await gulaxApi.delete(`/v1/gulax/cameras/${encodeURIComponent(id)}`);
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
