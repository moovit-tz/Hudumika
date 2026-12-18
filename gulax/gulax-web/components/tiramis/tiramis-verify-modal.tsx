"use client"

import { useCallback, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Check, CheckCircle2, Printer, Search, ShieldAlert, X } from "lucide-react"
import { renderQrSvg } from "@/lib/qr-svg"
import "./tiramis-verify.css"

export type TiramisSearchType = "covernote" | "registration" | "sticker" | "chassis"

export type TiramisVerificationData = {
  found?: boolean
  notFound?: boolean
  unavailable?: boolean
  error?: string
  searchType?: TiramisSearchType
  query?: string
  totalRecords?: number

  plate: string
  status: string | null
  insurer: string | null
  policyNo: string | null
  coverType: string | null
  startDate: string | null
  expiryDate: string | null
  ownerName: string | null
  make: string | null
  model: string | null
  year: string | null
  color: string | null
  engineNo?: string | null
  chassisNo?: string | null

  coverNoteReference?: string | null
  coverNoteNumber?: string | null
  stickerNumber?: string | null
  transactingCompany?: string | null
  transactingCompanyType?: string | null
  classOfInsurance?: string | null
  productName?: string | null
  currency?: string | null
  premiumPaid?: number | null
  issueDateDisplay?: string | null
  startDateDisplay?: string | null
  endDateDisplay?: string | null
  startDateTimeDisplay?: string | null
  endDateTimeDisplay?: string | null
  qrVerifyUrl?: string | null
}

const SEARCH_TYPES: { id: TiramisSearchType; label: string; prompt: string; placeholder: string }[] = [
  {
    id: "covernote",
    label: "Cover Note Reference",
    prompt: "Enter Cover Note Reference",
    placeholder: "e.g. 102261106975411",
  },
  {
    id: "registration",
    label: "Registration Number",
    prompt: "Enter Registration Number",
    placeholder: "e.g. T418DVW",
  },
  {
    id: "sticker",
    label: "Sticker Number",
    prompt: "Enter Sticker Number",
    placeholder: "e.g. 260011106624411",
  },
  {
    id: "chassis",
    label: "Chassis Number",
    prompt: "Enter Chassis Number",
    placeholder: "e.g. YS2G4X20005403533",
  },
]

function escHtml(v: string | number | null | undefined): string {
  return String(v ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** Opens the official TIRA "INSURANCE VERIFICATION DETAILS" single-page print sheet (Attachment 2). */
export function printTiramisVerification(d: TiramisVerificationData) {
  const qrPayload =
    d.qrVerifyUrl ||
    `https://tiramis.tira.go.tz/veryfy_qr_code/ecovernote/covernote/api/public/portal/verify/qr-code/${d.coverNoteReference ?? d.policyNo ?? d.plate}`
  const qrSvg = renderQrSvg(qrPayload, 132)
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const premiumStr =
    d.premiumPaid != null ? `${d.currency ?? "TZS"} ${Math.round(d.premiumPaid)}` : "—"

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>TIRAMIS Verification · ${escHtml(d.plate || d.coverNoteReference)}</title>
  <style>
    @page { size: A4 portrait; margin: 18mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 36px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #111827;
      background: #ffffff;
    }
    .sheet { max-width: 720px; margin: 0 auto; }
    .crest-wrap { text-align: center; margin-bottom: 12px; }
    .crest-wrap img { width: 92px; height: 92px; object-fit: contain; }
    hr.rule { border: 0; border-top: 1.5px solid #111827; margin: 10px 0; }
    h1 {
      margin: 8px 0 10px;
      text-align: center;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .top-grid {
      display: grid;
      grid-template-columns: 1fr 148px;
      gap: 16px;
      align-items: start;
      margin-top: 18px;
    }
    table.details { width: 100%; border-collapse: collapse; }
    table.details td {
      padding: 8px 4px;
      vertical-align: top;
      font-size: 13.5px;
      line-height: 1.4;
    }
    table.details td.lbl {
      width: 210px;
      font-weight: 600;
      color: #111827;
    }
    table.details td.val { color: #111827; }
    .qr-box { display: flex; justify-content: flex-end; padding-top: 4px; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="crest-wrap">
      <img src="${origin}/tira-logo.png" alt="TIRA" />
    </div>
    <hr class="rule" />
    <h1>INSURANCE VERIFICATION DETAILS</h1>
    <hr class="rule" />

    <div class="top-grid">
      <table class="details">
        <tr><td class="lbl">Status</td><td class="val">: ${escHtml(d.status)}</td></tr>
        <tr><td class="lbl">Sticker Number</td><td class="val">: ${escHtml(d.stickerNumber)}</td></tr>
        <tr><td class="lbl">Cover Note Reference</td><td class="val">: ${escHtml(d.coverNoteReference ?? d.policyNo)}</td></tr>
        <tr><td class="lbl">Insurer</td><td class="val">: ${escHtml(d.insurer)}</td></tr>
      </table>
      <div class="qr-box">${qrSvg}</div>
    </div>

    <table class="details">
      <tr><td class="lbl">Transacting Company</td><td class="val">: ${escHtml(d.transactingCompany)}</td></tr>
      <tr><td class="lbl">Transacting Company Type</td><td class="val">: ${escHtml(d.transactingCompanyType)}</td></tr>
      <tr><td class="lbl">Class of Insurance</td><td class="val">: ${escHtml(d.classOfInsurance)}</td></tr>
      <tr><td class="lbl">Registration Number</td><td class="val">: ${escHtml(d.plate)}</td></tr>
      <tr><td class="lbl">Chassis Number</td><td class="val">: ${escHtml(d.chassisNo)}</td></tr>
      <tr><td class="lbl">Type of Cover</td><td class="val">: ${escHtml(d.coverType)}</td></tr>
      <tr><td class="lbl">Start Date</td><td class="val">: ${escHtml(d.startDateTimeDisplay ?? d.startDateDisplay ?? d.startDate)}</td></tr>
      <tr><td class="lbl">End Date</td><td class="val">: ${escHtml(d.endDateTimeDisplay ?? d.endDateDisplay ?? d.expiryDate)}</td></tr>
      <tr><td class="lbl">Premium Paid</td><td class="val">: ${escHtml(premiumStr)}</td></tr>
    </table>
  </div>
  <script>
    window.onload = function() { setTimeout(function() { window.print(); }, 180); };
  </script>
</body>
</html>`

  const win = window.open("", "_blank", "width=840,height=920")
  if (!win) return
  win.document.open()
  win.document.write(html)
  win.document.close()
}

export function TiramisVerifyModal({
  open,
  initialPlate = "",
  initialType = "registration",
  initialData = null,
  onClose,
  onApply,
}: {
  open: boolean
  initialPlate?: string
  initialType?: TiramisSearchType
  initialData?: TiramisVerificationData | null
  onClose: () => void
  onApply?: (data: TiramisVerificationData) => void
}) {
  const [mounted, setMounted] = useState(false)
  const [searchType, setSearchType] = useState<TiramisSearchType>(initialType)
  const [query, setQuery] = useState(initialPlate)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<TiramisVerificationData | null>(initialData)
  const [errorMsg, setErrorMsg] = useState("")

  useEffect(() => {
    setMounted(true)
  }, [])

  const runVerify = useCallback(async (type: TiramisSearchType, rawQ: string) => {
    const trimmed = rawQ.trim()
    if (!trimmed) {
      setErrorMsg("Select one of the search types and enter a valid number.")
      return
    }
    setLoading(true)
    setErrorMsg("")
    try {
      const r = await fetch(
        `/api/tiramis/lookup?type=${encodeURIComponent(type)}&q=${encodeURIComponent(trimmed)}`,
      )
      const data = (await r.json()) as TiramisVerificationData
      if (data.unavailable) {
        setResult(null)
        setErrorMsg(data.error || "Could not reach tiramis.tira.go.tz right now.")
      } else if (data.notFound || data.found === false) {
        setResult(null)
        setErrorMsg(data.error || `No cover note found on TIRAMIS for "${trimmed.toUpperCase()}".`)
      } else if (data.error && !data.found) {
        setResult(null)
        setErrorMsg(data.error)
      } else {
        setResult(data)
      }
    } catch {
      setResult(null)
      setErrorMsg("Network error while querying TIRAMIS.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const cleaned = initialPlate.trim().toUpperCase()
    setSearchType(initialType)
    setQuery(cleaned)
    setErrorMsg("")
    if (initialData && initialData.found && (!cleaned || initialData.plate === cleaned.replace(/\s+/g, ""))) {
      setResult(initialData)
    } else if (cleaned.replace(/\s+/g, "").length >= 4) {
      setResult(null)
      void runVerify(initialType, cleaned)
    } else {
      setResult(null)
    }
  }, [open, initialPlate, initialType, initialData, runVerify])

  if (!open || !mounted) return null

  const activeMeta = SEARCH_TYPES.find((s) => s.id === searchType) ?? SEARCH_TYPES[1]
  const stUpper = (result?.status ?? "").toUpperCase()
  const statusCls =
    stUpper === "ACTIVE" ? "is-active" : stUpper === "PENDING" ? "is-warn" : "is-expired"

  return createPortal(
    <div
      className="trm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose()
      }}
    >
      <div className="trm-modal" role="dialog" aria-modal="true" aria-label="Verify Insurance Cover Note (TIRAMIS)">
        {/* Top Navy Header (Attachment 4) */}
        <div className="trm-header">
          <div className="trm-head-left">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/tira-logo.png" alt="TIRA" className="trm-crest" />
            <div style={{ minWidth: 0 }}>
              <div className="trm-head-title">
                {result?.found
                  ? result.plate || result.coverNoteReference || "TIRAMIS Verification"
                  : "Verify Insurance Cover Note · TIRAMIS"}
              </div>
              <div className="trm-head-sub">
                {result?.found && result.coverNoteReference
                  ? `Ref: ${result.coverNoteReference}`
                  : "Live Tanzania Insurance Regulatory Authority (tiramis.tira.go.tz) verification"}
              </div>
            </div>
          </div>

          <div className="trm-head-right">
            {result?.found && result.status && (
              <span className={`trm-status-pill ${statusCls}`}>
                Insurance Cover Note Status Is {result.status}
              </span>
            )}
            {result?.found && (
              <button
                type="button"
                className="trm-icon-btn"
                onClick={() => printTiramisVerification(result)}
                title="Print TIRA Verification Details"
                aria-label="Print verification details"
              >
                <Printer size={15} />
              </button>
            )}
            <button type="button" className="trm-icon-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Search Strip: 4 Official Search Types + Input + Verify (Attachment 3) */}
        <div className="trm-search-zone">
          <div className="trm-type-grid" role="radiogroup" aria-label="Select Search Type">
            {SEARCH_TYPES.map((t) => {
              const on = searchType === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`trm-type-btn${on ? " is-on" : ""}`}
                  onClick={() => setSearchType(t.id)}
                >
                  {on && <CheckCircle2 size={13} />}
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>

          <div className="trm-input-row">
            <input
              type="text"
              className="g-input trm-query-input"
              aria-label={activeMeta.prompt}
              placeholder={`${activeMeta.prompt} (${activeMeta.placeholder})`}
              value={query}
              onChange={(e) => setQuery(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  void runVerify(searchType, query)
                }
              }}
            />
            <button
              type="button"
              className="trm-verify-btn"
              disabled={loading || !query.trim()}
              onClick={() => void runVerify(searchType, query)}
            >
              <Search size={14} />
              {loading ? "Verifying…" : "Verify"}
            </button>
          </div>
        </div>

        {/* Result Body */}
        <div className="trm-body">
          {errorMsg && (
            <div className="trm-alert" role="alert">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                <ShieldAlert size={15} />
                {errorMsg}
              </span>
            </div>
          )}

          {!result?.found && !errorMsg && (
            <div className="trm-empty">
              {loading
                ? "Querying live TIRAMIS public portal (tiramis.tira.go.tz)…"
                : "Select a search type above and press Verify to check an official TIRA insurance cover note."}
            </div>
          )}

          {result?.found && (
            <>
              <div className="trm-sec">
                <div className="trm-sec-title">Basic Information</div>
                <div className="trm-grid-3">
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Cover Note Reference</div>
                    <div className="trm-cell-val">{result.coverNoteReference ?? result.policyNo ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Sticker Number</div>
                    <div className="trm-cell-val">{result.stickerNumber ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Insurer</div>
                    <div className="trm-cell-val">{result.insurer ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Class of Insurance</div>
                    <div className="trm-cell-val">{result.classOfInsurance ?? "Motor"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Transacting Company</div>
                    <div className="trm-cell-val">{result.transactingCompany ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Company Type</div>
                    <div className="trm-cell-val">{result.transactingCompanyType ?? "—"}</div>
                  </div>
                </div>
              </div>

              <div className="trm-sec">
                <div className="trm-sec-title">Motor Information</div>
                <div className="trm-grid-2">
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Registration Number</div>
                    <div className="trm-cell-val">{result.plate || "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Chassis Number</div>
                    <div className="trm-cell-val">{result.chassisNo ?? "—"}</div>
                  </div>
                </div>
              </div>

              <div className="trm-sec">
                <div className="trm-sec-title">Coverage Details</div>
                <div className="trm-grid-2">
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Type of Cover</div>
                    <div className="trm-cell-val">{result.coverType ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Premium Paid</div>
                    <div className="trm-cell-val">
                      {result.premiumPaid != null
                        ? `${result.currency ?? "TZS"} ${result.premiumPaid.toLocaleString("en-US")}`
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="trm-sec">
                <div className="trm-sec-title">Validity Period</div>
                <div className="trm-grid-3">
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">Issue Date</div>
                    <div className="trm-cell-val">{result.issueDateDisplay ?? "—"}</div>
                  </div>
                  <div className="trm-cell is-highlight">
                    <div className="trm-cell-lbl">Start Date</div>
                    <div className="trm-cell-val">{result.startDateDisplay ?? result.startDate ?? "—"}</div>
                  </div>
                  <div className="trm-cell">
                    <div className="trm-cell-lbl">End Date</div>
                    <div className="trm-cell-val">{result.endDateDisplay ?? result.expiryDate ?? "—"}</div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="trm-footer">
          <span className="trm-foot-note">
            Source: Official TIRA Public Cover Note Portal (tiramis.tira.go.tz)
          </span>
          <div className="trm-foot-btns">
            {result?.found && (
              <button
                type="button"
                className="g-btn g-btn-outline"
                onClick={() => printTiramisVerification(result)}
              >
                <Printer size={14} /> Print Details
              </button>
            )}
            {result?.found && onApply && (
              <button
                type="button"
                className="g-btn g-btn-primary"
                onClick={() => {
                  onApply(result)
                  onClose()
                }}
              >
                <Check size={14} /> Apply Cover Details
              </button>
            )}
            <button type="button" className="g-btn g-btn-outline" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
