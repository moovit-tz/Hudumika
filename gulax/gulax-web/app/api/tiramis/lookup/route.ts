import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import https from "https"

// TIRAMIS — TIRA Motor Insurance System (tiramis.tira.go.tz)
// SSL cert is self-signed / chain-incomplete, so we bypass verification server-side.
const TIRAMIS_AGENT = new https.Agent({ rejectUnauthorized: false })

// Candidate API endpoints to try in order. The site is a SPA; actual endpoint
// is discovered at runtime — whichever returns a 2xx JSON response wins.
const ENDPOINTS = [
  (plate: string) => `https://tiramis.tira.go.tz/api/motor-insurance/verify?regNo=${encodeURIComponent(plate)}`,
  (plate: string) => `https://tiramis.tira.go.tz/api/v1/motorvehicle/search?registrationNumber=${encodeURIComponent(plate)}`,
  (plate: string) => `https://tiramis.tira.go.tz/portal/api/query?plate=${encodeURIComponent(plate)}`,
  (plate: string) => `https://tiramis.tira.go.tz/api/search?regNo=${encodeURIComponent(plate)}`,
  (plate: string) => `https://tiramis.tira.go.tz/api/v1/policy/vehicle?registrationNumber=${encodeURIComponent(plate)}`,
]

function fetchWithAgent(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: TIRAMIS_AGENT, timeout: 8000 }, (res) => {
      let body = ""
      res.on("data", (chunk) => { body += chunk })
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on("error", reject)
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")) })
  })
}

export async function GET(req: Request) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const plate = searchParams.get("plate")?.trim().toUpperCase()
  if (!plate) return NextResponse.json({ error: "plate is required" }, { status: 400 })

  for (const buildUrl of ENDPOINTS) {
    const url = buildUrl(plate)
    try {
      const { status, body } = await fetchWithAgent(url)
      if (status >= 200 && status < 300) {
        const data = JSON.parse(body)
        return NextResponse.json(normaliseTiramis(data, plate))
      }
    } catch {
      // try next endpoint
    }
  }

  return NextResponse.json(
    { error: "TIRAMIS service unavailable", unavailable: true },
    { status: 503 }
  )
}

// Normalise whatever TIRAMIS returns into a consistent shape
function normaliseTiramis(raw: Record<string, unknown>, plate: string) {
  // Handle different possible response shapes
  const d = (raw.data ?? raw.result ?? raw.vehicle ?? raw) as Record<string, unknown>
  const ins = (raw.insurance ?? raw.policy ?? raw.motorInsurance ?? d.insurance ?? d.policy ?? {}) as Record<string, unknown>

  return {
    plate,
    ownerName:         str(d.ownerName ?? d.owner ?? d.registeredOwner ?? d.holderName),
    make:              str(d.make ?? d.vehicleMake ?? d.brand),
    model:             str(d.model ?? d.vehicleModel),
    year:              str(d.year ?? d.yearOfManufacture ?? d.modelYear),
    color:             str(d.color ?? d.colour ?? d.vehicleColor),
    engineNo:          str(d.engineNo ?? d.engineNumber),
    chassisNo:         str(d.chassisNo ?? d.chassisNumber ?? d.vin),
    insurer:           str(ins.insurer ?? ins.insuranceCompany ?? ins.company ?? ins.insurerName),
    policyNo:          str(ins.policyNo ?? ins.policyNumber ?? ins.certificateNo ?? ins.certificateNumber),
    coverType:         str(ins.coverType ?? ins.cover ?? ins.type ?? ins.policyType),
    expiryDate:        str(ins.expiryDate ?? ins.expiry ?? ins.endDate ?? ins.validUpto),
    startDate:         str(ins.startDate ?? ins.inceptionDate ?? ins.commencementDate),
    status:            str(ins.status ?? ins.policyStatus),
  }
}

function str(v: unknown): string | null {
  if (v == null || v === "") return null
  return String(v).trim()
}
