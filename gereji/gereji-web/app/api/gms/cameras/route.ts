import { NextRequest, NextResponse } from "next/server";
import { gerejiApi } from "@/lib/hudumika/gereji-api";
import { errorResponse } from "@/lib/hudumika/client";

export async function GET() {
  try {
    const data = await gerejiApi.get("/v1/gereji/cameras");
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const id = String(body?.id ?? "");
    if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 });
    const data = await gerejiApi.patch(`/v1/gereji/cameras/${encodeURIComponent(id)}`, body);
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}

// Settings ▸ CCTV Cameras: add a camera (gereji-api enforces the manager role).
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await gerejiApi.post("/v1/gereji/cameras", body);
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

// Settings ▸ CCTV Cameras: remove a camera (soft removal; its logs are kept).
export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id") ?? "";
    if (!id) return NextResponse.json({ error: "Camera id is required" }, { status: 400 });
    const data = await gerejiApi.delete(`/v1/gereji/cameras/${encodeURIComponent(id)}`);
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
