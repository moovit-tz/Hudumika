import { NextResponse } from "next/server";

export async function GET() {
  const apiBase = (process.env.GEREJI_API_URL ?? "http://127.0.0.1:3003").replace(/\/+$/, "");
  let apiOk = false;
  try {
    const r = await fetch(`${apiBase}/health`, { cache: "no-store" });
    apiOk = r.ok;
  } catch {
    apiOk = false;
  }
  return NextResponse.json({
    service: "gereji-web",
    status: "ok",
    gerejiApiReachable: apiOk,
    timestamp: new Date().toISOString(),
  });
}
