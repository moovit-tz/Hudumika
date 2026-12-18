import { NextResponse } from "next/server"
import fs from "node:fs"
import path from "node:path"

const CACHE_DIR = path.join(process.cwd(), "public", "car-models")
const UA = "HudumikaGulaxCatalog/1.0 (https://hudumika.com; support@hudumika.com)"

function slugifyModel(make: string, model: string): string {
  return `${make}__${model}`
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function cleanQuery(make: string, model: string): string {
  const cleanModel = model.replace(/\([^)]*\)/g, "").replace(/\b(Series|Pickup|Bus|Van|Truck)\b/gi, "").trim()
  return `${make.trim()} ${cleanModel}`.replace(/\s+/g, " ").trim()
}

async function resolveOnlineVehiclePhoto(make: string, model: string): Promise<{ buf: Buffer; mime: string } | null> {
  const query = cleanQuery(make, model)
  if (!query) return null

  const candidateUrls: string[] = []

  // 1. Direct Wikipedia pageimages lookup
  try {
    const u1 = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(query)}&prop=pageimages&piprop=thumbnail&pithumbsize=960&redirects=1&format=json`
    const r1 = await fetch(u1, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) })
    if (r1.ok) {
      const j1 = (await r1.json()) as { query?: { pages?: Record<string, { thumbnail?: { source?: string } }> } }
      for (const p of Object.values(j1.query?.pages ?? {})) {
        const s = p.thumbnail?.source
        if (s && !/logo|emblem|flag|map|\.svg/i.test(s)) candidateUrls.push(s)
      }
    }
  } catch { /* fall through */ }

  // 2. Wikipedia search generator fallback
  if (candidateUrls.length === 0) {
    try {
      const u2 = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${query} vehicle`)}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=960&format=json`
      const r2 = await fetch(u2, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) })
      if (r2.ok) {
        const j2 = (await r2.json()) as { query?: { pages?: Record<string, { title?: string; thumbnail?: { source?: string } }> } }
        const mkLow = make.trim().toLowerCase().split(/[\s-]+/)[0]
        const pages = Object.values(j2.query?.pages ?? {})
        for (const p of pages) {
          const s = p.thumbnail?.source
          const t = (p.title ?? "").toLowerCase()
          if (s && t.includes(mkLow) && !/logo|emblem|flag|map|\.svg/i.test(s)) {
            candidateUrls.push(s)
          }
        }
      }
    } catch { /* fall through */ }
  }

  // 3. Wikimedia Commons file search fallback
  if (candidateUrls.length === 0) {
    try {
      const u3 = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=5&prop=imageinfo&iiprop=url&iiurlwidth=960&format=json`
      const r3 = await fetch(u3, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) })
      if (r3.ok) {
        const j3 = (await r3.json()) as {
          query?: { pages?: Record<string, { imageinfo?: { thumburl?: string; url?: string }[] }> }
        }
        for (const p of Object.values(j3.query?.pages ?? {})) {
          const s = p.imageinfo?.[0]?.thumburl ?? p.imageinfo?.[0]?.url
          if (s && /\.(jpe?g|png|webp)$/i.test(s) && !/logo|emblem|badge|interior|steering/i.test(s)) {
            candidateUrls.push(s)
          }
        }
      }
    } catch { /* fall through */ }
  }

  for (const imgUrl of candidateUrls) {
    try {
      const res = await fetch(imgUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) })
      if (!res.ok) continue
      const ct = res.headers.get("content-type") ?? "image/jpeg"
      if (!ct.startsWith("image/") || ct.includes("svg")) continue
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > 2500) return { buf, mime: ct }
    } catch { /* try next candidate */ }
  }
  return null
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const make = (searchParams.get("make") ?? "").trim()
  const model = (searchParams.get("model") ?? "").trim()
  if (!make || !model) return new NextResponse("Missing make or model", { status: 400 })

  const slug = slugifyModel(make, model)
  if (!slug) return new NextResponse("Invalid model", { status: 400 })

  // 1. Check local bundled / cached model photo first (<2ms, zero network)
  for (const [ext, mime] of [
    ["webp", "image/webp"],
    ["jpg", "image/jpeg"],
    ["png", "image/png"],
  ] as const) {
    const filePath = path.join(CACHE_DIR, `${slug}.${ext}`)
    if (fs.existsSync(filePath)) {
      const bytes = fs.readFileSync(filePath)
      return new NextResponse(bytes, {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
        },
      })
    }
  }

  // 2. Dynamically fetch real model photo online & persist to local disk cache
  const found = await resolveOnlineVehiclePhoto(make, model)
  if (!found) {
    return new NextResponse("No model photo available", { status: 404 })
  }

  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    const ext = found.mime.includes("webp") ? "webp" : found.mime.includes("png") ? "png" : "jpg"
    fs.writeFileSync(path.join(CACHE_DIR, `${slug}.${ext}`), found.buf)
  } catch { /* read-only container fs: still stream the fetched image */ }

  return new NextResponse(new Uint8Array(found.buf), {
    status: 200,
    headers: {
      "Content-Type": found.mime,
      "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
    },
  })
}
