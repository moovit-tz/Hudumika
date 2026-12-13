import { NextResponse } from "next/server";

export async function GET() {
  const gulaxApiBase = (process.env.GULAX_API_URL ?? process.env.GEREJI_API_URL ?? "http://127.0.0.1:3003").replace(/\/+$/, "");
  const hudumikaApiBase = (process.env.HUDUMIKA_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");

  const probe = async (url: string) => {
    try {
      const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(3_000) });
      return r.ok;
    } catch {
      return false;
    }
  };

  const [gulaxApiReachable, hudumikaApiReachable] = await Promise.all([
    probe(`${gulaxApiBase}/ready`),
    probe(`${hudumikaApiBase}/health`),
  ]);

  const status = gulaxApiReachable && hudumikaApiReachable ? "ok" : "degraded";
  return NextResponse.json(
    {
      service: "gulax-web",
      status,
      gulaxApiReachable,
      /** Same value under the pre-rename name, for monitors that still read it. */
      gerejiApiReachable: gulaxApiReachable,
      hudumikaApiReachable,
      timestamp: new Date().toISOString(),
    },
    { status: status === "ok" ? 200 : 503 },
  );
}
