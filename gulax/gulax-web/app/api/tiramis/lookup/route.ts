import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import https from "node:https"

/**
 * Live TIRAMIS Cover Note Verification — Tanzania Insurance Regulatory Authority
 * Official public portal endpoint: POST https://tiramis.tira.go.tz/covernote/api/public/portal/verify
 *
 * Search types (paramType):
 *   1 = Cover Note Reference (e.g. 102261106975411)
 *   2 = Registration Number  (e.g. T418DVW)
 *   3 = Sticker Number       (e.g. 260011106624411)
 *   4 = Chassis Number       (e.g. YS2G4X20005403533)
 *
 * Strictly live queries only — zero mock or fabricated records.
 */

const TIRAMIS_VERIFY_URL = "https://tiramis.tira.go.tz/covernote/api/public/portal/verify"
const TIRAMIS_QR_PREFIX = "https://tiramis.tira.go.tz/veryfy_qr_code/ecovernote/covernote/api/public/portal/verify/qr-code/"
const TIRAMIS_AGENT = new https.Agent({ rejectUnauthorized: false })

export type TiramisSearchType = "registration" | "covernote" | "sticker" | "chassis"

const PARAM_TYPE_MAP: Record<TiramisSearchType, 1 | 2 | 3 | 4> = {
  covernote: 1,
  registration: 2,
  sticker: 3,
  chassis: 4,
}

function postTiramisVerify(paramType: 1 | 2 | 3 | 4, searchParam: string): Promise<{ status: number; body: string }> {
  const payload = JSON.stringify({ paramType, searchParam })
  const u = new URL(TIRAMIS_VERIFY_URL)

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname,
        method: "POST",
        agent: TIRAMIS_AGENT,
        timeout: 12000,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; HudumikaGulax/1.0)",
        },
      },
      (res) => {
        let body = ""
        res.on("data", (chunk) => {
          body += chunk
        })
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }))
      },
    )
    req.on("error", reject)
    req.on("timeout", () => {
      req.destroy()
      reject(new Error("timeout"))
    })
    req.write(payload)
    req.end()
  })
}

function fmtDateOnly(ms: unknown): string | null {
  const n = typeof ms === "number" ? ms : Number(ms)
  if (!Number.isFinite(n) || n <= 0) return null
  const d = new Date(n)
  const dd = String(d.getDate()).padStart(2, "0")
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

function fmtDateTime(ms: unknown): string | null {
  const n = typeof ms === "number" ? ms : Number(ms)
  if (!Number.isFinite(n) || n <= 0) return null
  const d = new Date(n)
  const dd = String(d.getDate()).padStart(2, "0")
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const yyyy = d.getFullYear()
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  const ss = String(d.getSeconds()).padStart(2, "0")
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`
}

function fmtIsoDate(ms: unknown): string | null {
  const n = typeof ms === "number" ? ms : Number(ms)
  if (!Number.isFinite(n) || n <= 0) return null
  return new Date(n).toISOString().slice(0, 10)
}

function str(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  return s ? s : null
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export async function GET(req: Request) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const rawType = (searchParams.get("type") ?? "registration").toLowerCase()
  const searchType: TiramisSearchType =
    rawType === "covernote" || rawType === "sticker" || rawType === "chassis" ? rawType : "registration"

  const rawQuery = (searchParams.get("q") ?? searchParams.get("plate") ?? "").trim()
  if (!rawQuery) {
    return NextResponse.json({ error: "Enter a registration, cover note, sticker or chassis number." }, { status: 400 })
  }

  // TIRAMIS stores Tanzanian plates and chassis numbers without spaces (e.g. "T418DVW", not "T 418 DVW").
  const normalizedQuery =
    searchType === "registration" || searchType === "chassis"
      ? rawQuery.replace(/[\s-]+/g, "").toUpperCase()
      : rawQuery.trim()

  if (normalizedQuery.length < 4 || normalizedQuery.length > 36) {
    return NextResponse.json({ error: "Enter a valid search value (4–36 characters)." }, { status: 400 })
  }

  try {
    const { status, body } = await postTiramisVerify(PARAM_TYPE_MAP[searchType], normalizedQuery)
    if (status < 200 || status >= 300) {
      return NextResponse.json(
        { error: `TIRAMIS portal returned HTTP ${status}`, unavailable: true },
        { status: 503 },
      )
    }

    const parsed = JSON.parse(body) as {
      code?: number
      error?: boolean
      message?: string | null
      data?: Record<string, unknown>[]
    }

    const records = Array.isArray(parsed.data) ? parsed.data : []
    if (records.length === 0) {
      return NextResponse.json({
        found: false,
        notFound: true,
        searchType,
        query: normalizedQuery,
        plate: searchType === "registration" ? normalizedQuery : null,
        error: `No insurance cover note found on TIRAMIS for ${normalizedQuery}.`,
      })
    }

    // Match TIRAMIS portal selection priority: ACTIVE -> PENDING -> latest coverNoteEndDate
    const sorted = [...records].sort(
      (a, b) => (Number(b.coverNoteEndDate) || 0) - (Number(a.coverNoteEndDate) || 0),
    )
    const chosen =
      sorted.find((r) => str(r.statusTitle)?.toUpperCase() === "ACTIVE") ??
      sorted.find((r) => str(r.statusTitle)?.toUpperCase() === "PENDING") ??
      sorted[0]

    const company = (chosen.company ?? {}) as Record<string, unknown>
    const motor = (chosen.motor ?? {}) as Record<string, unknown>

    const coverRef = str(chosen.coverNoteReferenceNumber)
    const regNo = str(motor.registrationNumber) ?? (searchType === "registration" ? normalizedQuery : null)

    return NextResponse.json({
      found: true,
      searchType,
      query: normalizedQuery,
      totalRecords: records.length,

      // Backward-compatible keys expected by existing callers
      plate: regNo ?? normalizedQuery,
      status: str(chosen.statusTitle) ?? "UNKNOWN",
      insurer: str(company.companyName),
      policyNo: coverRef ?? str(chosen.coverNoteNumber),
      coverType: str(chosen.productItems) ?? str(chosen.productName),
      startDate: fmtIsoDate(chosen.coverNoteStartDate),
      expiryDate: fmtIsoDate(chosen.coverNoteEndDate),
      ownerName: str(motor.ownerName),
      make: str(motor.make),
      model: str(motor.model),
      year: str(motor.yearOfManufacture),
      color: str(motor.color),
      engineNo: str(motor.engineNumber),
      chassisNo: str(motor.chassisNumber),

      // Full official TIRA Cover Note Verification fields (Attachments 2 & 4)
      coverNoteReference: coverRef,
      coverNoteNumber: str(chosen.coverNoteNumber),
      stickerNumber: str(chosen.stickerNumber),
      transactingCompany: str(chosen.transactingCompany),
      transactingCompanyType: str(chosen.transactingCompanyType),
      classOfInsurance: str(chosen.classOfBusiness),
      productName: str(chosen.productName),
      currency: str(chosen.currencyCode) ?? "TZS",
      premiumPaid: num(chosen.totalPremiumAmountIncludingTax),
      premiumExclTax: num(chosen.totalPremiumAmountExcludingTax),
      engineCapacity: str(motor.engineCapacity),
      fuelUsed: str(motor.fuelUsed),
      bodyType: str(motor.bodyType),
      sittingCapacity: num(motor.sittingCapacity),
      grossWeight: num(motor.grossWeight),
      tareWeight: num(motor.tareWeight),
      issueDateDisplay: fmtDateOnly(chosen.issueDate),
      startDateDisplay: fmtDateOnly(chosen.coverNoteStartDate),
      endDateDisplay: fmtDateOnly(chosen.coverNoteEndDate),
      startDateTimeDisplay: fmtDateTime(chosen.coverNoteStartDate),
      endDateTimeDisplay: fmtDateTime(chosen.coverNoteEndDate),
      qrVerifyUrl: coverRef ? `${TIRAMIS_QR_PREFIX}${encodeURIComponent(coverRef)}` : null,
    })
  } catch {
    return NextResponse.json(
      { error: "Could not reach tiramis.tira.go.tz — check internet connectivity.", unavailable: true },
      { status: 503 },
    )
  }
}
