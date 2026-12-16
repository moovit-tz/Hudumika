import { hudumika, errorResponse } from "@/lib/hudumika/client"

const isAddon = (v: unknown): v is "yard" | "wash" => v === "yard" || v === "wash"
const bad = (error: string) => Response.json({ error }, { status: 400 })

/**
 * The Yard & Parking (yard) and Wash Bays (wash) add-ons: GET ?addon= its state and price, POST
 * { addon, on } to switch it. Hudumika checks the role and does the billing.
 */
export async function GET(req: Request) {
  const addon = new URL(req.url).searchParams.get("addon")
  if (!isAddon(addon)) return bad("Say which add-on")
  try { return Response.json(await hudumika.get(`/v1/gulax/addons/${addon}`)) } catch (e) { return errorResponse(e) }
}

export async function POST(req: Request) {
  try {
    const { addon, on } = await req.json().catch(() => ({})) as { addon?: unknown; on?: unknown }
    if (!isAddon(addon)) return bad("Say which add-on")
    if (typeof on !== "boolean") return bad("Say whether to switch it on or off")
    await hudumika.post(`/v1/addons/gulax-${addon}/${on ? "purchase" : "cancel"}`)
    return Response.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}
