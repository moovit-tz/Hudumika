"use client"

/**
 * The Digital Service Card, laid out like the paper tag a garage hangs on the
 * mirror: who serviced it, "Serviced at ___ km", "Next service ___ km", and
 * each fluid / filter ticked as Checked or Changed, signed by the technician.
 *
 *  - ServiceCardSheet: renders one issued card (customer portal, asset record).
 *  - IssueServiceCard: the popup a technician or manager fills in to issue one
 *    from a finished booking. It records the odometer through the asset's
 *    readings endpoint (so schedules recalculate) and then issues the card.
 *
 * Stored on gulax_digital_service_cards without new columns:
 *  - meter_reading / meter_unit            → "Serviced at"
 *  - next_due_summary[0]                    → { label, due_meter, meter_unit, due_at }
 *  - template_snapshot.checklist            → [{ item, result: "checked" | "changed" }]
 */

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { CalendarCheck, CalendarClock, Check, ChevronLeft, ChevronRight, Gauge, Plus, Printer, ShieldCheck, Wrench, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"
import "./service-card.css"

/* ── Shared shape ────────────────────────────────────────────────────────── */

export type CheckResult = "checked" | "changed"
export interface ServiceCardData {
  id: string
  card_number: string
  asset_id: string
  customer_id?: string | null
  owner_name?: string | null
  provider_name: string
  service_date: string
  meter_reading: number | string | null
  meter_unit: string | null
  components_serviced?: Array<{ name?: string; status?: string }> | null
  parts_fitted?: Array<{ name?: string; part_number?: string | null; quantity?: number }> | null
  findings?: string | null
  deferred_work?: Array<{ title?: string; reason?: string }> | null
  next_due_summary?: Array<Record<string, unknown>> | null
  template_snapshot?: Record<string, unknown> | null
  signed_off_name?: string | null
  signed_off_at?: string | null
  amendments?: Array<{ id?: string; reason?: string; amended_by_name?: string | null; created_at?: string }> | null
}
export interface ServiceCardAsset {
  name: string
  owner_name?: string | null
  owner_phone?: string | null
  permanent_code?: string | null
  registration_or_hull?: string | null
  serial_or_vin?: string | null
  current_meter?: number | string | null
  meter_type?: string | null
}

/* Inline SVGs for View / Download icons (avoids Turbopack lucide HMR chunk issues) */
function IconEye({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}
function IconDownload({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </svg>
  )
}

/** The rows of the paper tag, in its order. */
export const CHECK_ITEMS = [
  "Engine oil", "Gearbox oil", "Differential oil", "Brake fluid", "Coolant", "Battery",
  "Air cleaner", "Oil filter", "Fuel filter", "Grease", "Tyres & pressure", "Lights",
] as const

const ROAD_UNITS = ["km", "miles"]
const UNIT_SHORT: Record<string, string> = { km: "km", miles: "mi", engine_hours: "h", hydraulic_hours: "h", flight_hours: "FH", cycles: "cyc" }
const unitShort = (u?: string | null) => UNIT_SHORT[u ?? "km"] ?? (u ?? "")
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
const fmtNum = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-GB"))
const fmtDay = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")

export function cardChecklist(c: ServiceCardData): Array<{ item: string; result: CheckResult }> {
  const raw = (c.template_snapshot as { checklist?: unknown } | null)?.checklist
  if (!Array.isArray(raw)) return []
  return raw.flatMap(r => {
    const item = typeof r?.item === "string" ? r.item : null
    const result = r?.result === "checked" || r?.result === "changed" ? r.result : null
    return item && result ? [{ item, result: result as CheckResult }] : []
  })
}

export function cardNextDue(c: ServiceCardData): { meter: number | null; unit: string | null; at: string | null } | null {
  const first = (c.next_due_summary ?? [])[0]
  if (!first) return null
  const meter = num(first.due_meter)
  const at = typeof first.due_at === "string" ? first.due_at : null
  if (meter === null && !at) return null
  return { meter, unit: typeof first.meter_unit === "string" ? first.meter_unit : c.meter_unit, at }
}

/* ── Print & PNG Download helpers ────────────────────────────────────────── */

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function resolveOwnerName(card: ServiceCardData, asset?: ServiceCardAsset | null): string {
  const fromCard = card.owner_name?.trim()
  if (fromCard) return fromCard
  const fromAsset = asset?.owner_name?.trim()
  if (fromAsset) return fromAsset
  return asset?.name ?? "Vehicle Owner"
}

export function printServiceCard(card: ServiceCardData, asset?: ServiceCardAsset | null) {
  const unit = unitShort(card.meter_unit)
  const at = num(card.meter_reading)
  const next = cardNextDue(card)
  const checklist = cardChecklist(card)
  const done = (card.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name ?? "")
  const parts = (card.parts_fitted ?? []).filter(p => p?.name)
  const deferred = (card.deferred_work ?? []).filter(d => d?.title || d?.reason)
  const techRaw = (card.template_snapshot as { technician_name?: unknown } | null)?.technician_name
  const tech = typeof techRaw === "string" && techRaw.trim() ? techRaw : (card.signed_off_name ?? "Technician")
  const ownerName = resolveOwnerName(card, asset)
  const vehicleLine = [asset?.name ?? "Vehicle", asset?.registration_or_hull, asset?.permanent_code, asset?.serial_or_vin].filter(Boolean).join(" · ")

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Service Card ${escHtml(card.card_number)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; background: #fff; }
  .card { border: 1px solid #d1d5db; border-radius: 14px; overflow: hidden; max-width: 960px; margin: 0 auto; }
  .top { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 1px dashed #d1d5db; }
  .top h1 { margin: 0; font-size: 20px; font-weight: 800; }
  .top .sub { font-size: 13px; color: #4b5563; margin-top: 3px; }
  .top .meta { text-align: right; }
  .top .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; color: #15803d; background: #dcfce7; margin-bottom: 4px; }
  .top code { display: block; font-size: 14px; font-weight: 800; }
  .body { display: grid; grid-template-columns: 1.25fr 0.75fr; gap: 16px; padding: 16px 20px; }
  .km { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
  .km-box { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; background: #f9fafb; }
  .km-box.next { border-color: #fdba74; background: #fff7ed; }
  .lbl { font-size: 10px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #6b7280; }
  .km-box strong { display: block; font-size: 22px; font-weight: 800; margin: 2px 0; }
  .checks { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; }
  .check-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; margin-top: 8px; }
  .check-row { display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; border: 1px solid #e5e7eb; border-radius: 6px; font-size: 12px; }
  .tag { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
  .tag.changed { color: #c2410c; background: #ffedd5; }
  .tag.checked { color: #4b5563; background: #f3f4f6; }
  .box { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; background: #f9fafb; }
  .box p { margin: 5px 0 0; font-size: 12.5px; line-height: 1.45; }
  .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .part { font-size: 11.5px; padding: 3px 8px; border: 1px solid #d1d5db; border-radius: 6px; background: #fff; }
  .foot { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; border-top: 1px dashed #d1d5db; font-size: 12px; color: #4b5563; }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <div class="lbl">Vehicle Owner</div>
        <h1>${escHtml(ownerName)}</h1>
        <div class="sub">${escHtml(vehicleLine)}</div>
      </div>
      <div class="meta">
        <span class="pill">Signed Digital Service Card</span>
        <code>${escHtml(card.card_number)}</code>
      </div>
    </div>
    <div class="body">
      <div>
        <div class="km">
          <div class="km-box">
            <div class="lbl">Serviced At</div>
            <strong>${escHtml(fmtNum(at))} ${escHtml(unit)}</strong>
            <div class="sub">${escHtml(fmtDay(card.service_date))}</div>
          </div>
          <div class="km-box next">
            <div class="lbl">Next Service Due</div>
            <strong>${next?.meter != null ? `${escHtml(fmtNum(next.meter))} ${escHtml(unitShort(next.unit))}` : (next?.at ? escHtml(fmtDay(next.at)) : "Not set")}</strong>
            <div class="sub">${next?.at ? `or ${escHtml(fmtDay(next.at))}` : ""}</div>
          </div>
        </div>
        ${checklist.length > 0 ? `
        <div class="checks">
          <div class="lbl">Multi-Point Checklist (${checklist.filter(r => r.result === "changed").length} changed · ${checklist.filter(r => r.result === "checked").length} checked)</div>
          <div class="check-grid">
            ${checklist.map(r => `<div class="check-row"><span>${escHtml(r.item)}</span><span class="tag ${r.result}">${r.result === "changed" ? "Changed" : "Checked"}</span></div>`).join("")}
          </div>
        </div>` : ""}
      </div>
      <div>
        ${done.length > 0 ? `<div class="box"><div class="lbl">Work Completed</div><p>${escHtml(done.join(" · "))}</p></div>` : ""}
        ${parts.length > 0 ? `<div class="box"><div class="lbl">Parts &amp; Fluids Fitted</div><div class="parts">${parts.map(p => `<span class="part"><strong>${escHtml(p.name ?? "")}</strong>${p.part_number ? ` · ${escHtml(p.part_number)}` : ""}${Number(p.quantity) > 1 ? ` ×${Number(p.quantity)}` : ""}</span>`).join("")}</div></div>` : ""}
        ${card.findings ? `<div class="box"><div class="lbl">Technician Notes &amp; Findings</div><p>${escHtml(card.findings)}</p></div>` : ""}
        ${deferred.length > 0 ? `<div class="box"><div class="lbl">Follow-Up Recommended</div><p>${escHtml(deferred.map(d => `${d.title ?? ""}${d.reason ? ` (${d.reason})` : ""}`).join(" · "))}</p></div>` : ""}
      </div>
    </div>
    <div class="foot">
      <div>Workshop: <strong>${escHtml(card.provider_name)}</strong> · Serviced by <strong>${escHtml(tech)}</strong></div>
      <div>Signed off ${escHtml(fmtDay(card.signed_off_at ?? card.service_date))}</div>
    </div>
  </div>
  <script>window.onload = function(){ window.focus(); window.print(); };</script>
</body>
</html>`

  const w = window.open("", "_blank", "width=1024,height=720")
  if (!w) {
    window.print()
    return
  }
  w.document.open()
  w.document.write(html)
  w.document.close()
}

function cardBaseFilename(card: ServiceCardData, asset?: ServiceCardAsset | null): string {
  const safePlate = (asset?.registration_or_hull ?? "").replace(/[^A-Z0-9]+/gi, "")
  return `Service-Card-${card.card_number}${safePlate ? `-${safePlate}` : ""}`
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function renderServiceCardCanvas(card: ServiceCardData, asset?: ServiceCardAsset | null): HTMLCanvasElement | null {
  const W = 1200
  const H = 740
  const scale = 2
  const canvas = document.createElement("canvas")
  canvas.width = W * scale
  canvas.height = H * scale
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.scale(scale, scale)

  const unit = unitShort(card.meter_unit)
  const at = num(card.meter_reading)
  const next = cardNextDue(card)
  const checklist = cardChecklist(card)
  const done = (card.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name ?? "")
  const parts = (card.parts_fitted ?? []).filter(p => p?.name)
  const techRaw = (card.template_snapshot as { technician_name?: unknown } | null)?.technician_name
  const tech = typeof techRaw === "string" && techRaw.trim() ? techRaw : (card.signed_off_name ?? "Technician")
  const ownerName = resolveOwnerName(card, asset)
  const vehicleLine = [asset?.name ?? "Vehicle", asset?.registration_or_hull, asset?.permanent_code].filter(Boolean).join(" · ")

  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
  }

  const wrapText = (text: string, x: number, y: number, maxW: number, lh: number, maxLines = 4) => {
    const words = text.split(/\s+/)
    let line = ""
    let cy = y
    let count = 0
    for (const word of words) {
      const test = line ? `${line} ${word}` : word
      if (ctx.measureText(test).width > maxW && line) {
        count++
        if (count >= maxLines) { ctx.fillText(`${line}…`, x, cy); return cy + lh }
        ctx.fillText(line, x, cy)
        line = word
        cy += lh
      } else {
        line = test
      }
    }
    if (line) ctx.fillText(line, x, cy)
    return cy + lh
  }

  // Background
  ctx.fillStyle = "#f3f4f6"
  ctx.fillRect(0, 0, W, H)

  // Card frame (clean neutral border, no top accent stripe)
  rr(24, 24, W - 48, H - 48, 18)
  ctx.fillStyle = "#ffffff"
  ctx.fill()
  ctx.strokeStyle = "#d1d5db"
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Header
  ctx.fillStyle = "#6b7280"
  ctx.font = "700 11px system-ui, -apple-system, sans-serif"
  ctx.fillText("VEHICLE OWNER", 54, 62)

  ctx.fillStyle = "#111827"
  ctx.font = "800 24px system-ui, -apple-system, sans-serif"
  ctx.fillText(ownerName.slice(0, 48), 54, 90)

  ctx.fillStyle = "#4b5563"
  ctx.font = "500 14px system-ui, -apple-system, sans-serif"
  ctx.fillText(vehicleLine.slice(0, 76), 54, 113)

  // Right header: Signed badge + Card No
  rr(W - 310, 56, 92, 26, 13)
  ctx.fillStyle = "#dcfce7"
  ctx.fill()
  ctx.fillStyle = "#15803d"
  ctx.font = "700 12px system-ui, -apple-system, sans-serif"
  ctx.fillText("✓ Signed", W - 294, 73)

  ctx.fillStyle = "#6b7280"
  ctx.font = "600 11px system-ui, -apple-system, sans-serif"
  ctx.textAlign = "right"
  ctx.fillText("CARD NO.", W - 54, 66)
  ctx.fillStyle = "#111827"
  ctx.font = "800 16px ui-monospace, SFMono-Regular, monospace"
  ctx.fillText(card.card_number, W - 54, 88)
  ctx.textAlign = "left"

  // Dashed divider
  ctx.setLineDash([5, 4])
  ctx.strokeStyle = "#d1d5db"
  ctx.beginPath()
  ctx.moveTo(44, 132)
  ctx.lineTo(W - 44, 132)
  ctx.stroke()
  ctx.setLineDash([])

  // Left column: KM boxes + Checklist
  const leftX = 54
  const leftW = 640
  const kmW = (leftW - 14) / 2

  // Serviced at box
  rr(leftX, 152, kmW, 96, 12)
  ctx.fillStyle = "#f9fafb"
  ctx.fill()
  ctx.strokeStyle = "#e5e7eb"
  ctx.stroke()
  ctx.fillStyle = "#6b7280"
  ctx.font = "700 11px system-ui, -apple-system, sans-serif"
  ctx.fillText("SERVICED AT", leftX + 16, 176)
  ctx.fillStyle = "#111827"
  ctx.font = "800 28px system-ui, -apple-system, sans-serif"
  ctx.fillText(`${fmtNum(at)} ${unit}`, leftX + 16, 212)
  ctx.fillStyle = "#6b7280"
  ctx.font = "500 13px system-ui, -apple-system, sans-serif"
  ctx.fillText(fmtDay(card.service_date), leftX + 16, 234)

  // Next service box
  const nxX = leftX + kmW + 14
  rr(nxX, 152, kmW, 96, 12)
  ctx.fillStyle = "#fff7ed"
  ctx.fill()
  ctx.strokeStyle = "#fdba74"
  ctx.stroke()
  ctx.fillStyle = "#ea580c"
  ctx.font = "700 11px system-ui, -apple-system, sans-serif"
  ctx.fillText("NEXT SERVICE DUE", nxX + 16, 176)
  ctx.fillStyle = "#111827"
  ctx.font = "800 28px system-ui, -apple-system, sans-serif"
  ctx.fillText(next?.meter != null ? `${fmtNum(next.meter)} ${unitShort(next.unit)}` : (next?.at ? fmtDay(next.at) : "Not set"), nxX + 16, 212)
  ctx.fillStyle = "#6b7280"
  ctx.font = "500 13px system-ui, -apple-system, sans-serif"
  ctx.fillText(next?.at ? `or ${fmtDay(next.at)}` : "", nxX + 16, 234)

  // Multi-point checklist box
  rr(leftX, 264, leftW, 376, 12)
  ctx.fillStyle = "#f9fafb"
  ctx.fill()
  ctx.strokeStyle = "#e5e7eb"
  ctx.stroke()
  ctx.fillStyle = "#6b7280"
  ctx.font = "700 11px system-ui, -apple-system, sans-serif"
  ctx.fillText("MULTI-POINT CHECKLIST", leftX + 16, 288)

  const colW = (leftW - 44) / 2
  checklist.slice(0, 12).forEach((r, idx) => {
    const col = idx % 2
    const row = Math.floor(idx / 2)
    const cx = leftX + 16 + col * (colW + 12)
    const cy = 304 + row * 52
    rr(cx, cy, colW, 42, 8)
    ctx.fillStyle = "#ffffff"
    ctx.fill()
    ctx.strokeStyle = "#e5e7eb"
    ctx.stroke()

    ctx.fillStyle = "#111827"
    ctx.font = "600 13px system-ui, -apple-system, sans-serif"
    ctx.fillText(r.item.slice(0, 22), cx + 12, cy + 25)

    const isCh = r.result === "changed"
    const tagW = isCh ? 76 : 74
    rr(cx + colW - tagW - 8, cy + 9, tagW, 24, 12)
    ctx.fillStyle = isCh ? "#ffedd5" : "#f3f4f6"
    ctx.fill()
    ctx.fillStyle = isCh ? "#c2410c" : "#4b5563"
    ctx.font = "700 11px system-ui, -apple-system, sans-serif"
    ctx.fillText(isCh ? "✓ Changed" : "✓ Checked", cx + colW - tagW + 2, cy + 25)
  })

  // Right column: Work completed, Parts, Findings
  const rightX = leftX + leftW + 18
  const rightW = W - rightX - 54
  let ry = 152

  if (done.length > 0) {
    rr(rightX, ry, rightW, 118, 12)
    ctx.fillStyle = "#f9fafb"
    ctx.fill()
    ctx.strokeStyle = "#e5e7eb"
    ctx.stroke()
    ctx.fillStyle = "#6b7280"
    ctx.font = "700 11px system-ui, -apple-system, sans-serif"
    ctx.fillText("WORK COMPLETED", rightX + 16, ry + 24)
    ctx.fillStyle = "#111827"
    ctx.font = "500 13px system-ui, -apple-system, sans-serif"
    wrapText(done.join(" · "), rightX + 16, ry + 48, rightW - 32, 20, 3)
    ry += 132
  }

  if (parts.length > 0) {
    rr(rightX, ry, rightW, 184, 12)
    ctx.fillStyle = "#f9fafb"
    ctx.fill()
    ctx.strokeStyle = "#e5e7eb"
    ctx.stroke()
    ctx.fillStyle = "#6b7280"
    ctx.font = "700 11px system-ui, -apple-system, sans-serif"
    ctx.fillText("PARTS & FLUIDS FITTED", rightX + 16, ry + 24)
    ctx.fillStyle = "#111827"
    ctx.font = "600 12.5px system-ui, -apple-system, sans-serif"
    parts.slice(0, 5).forEach((p, idx) => {
      const label = `${p.name ?? ""}${p.part_number ? ` · ${p.part_number}` : ""}${Number(p.quantity) > 1 ? ` ×${Number(p.quantity)}` : ""}`
      ctx.fillText(`• ${label.slice(0, 52)}`, rightX + 16, ry + 50 + idx * 25)
    })
    ry += 198
  }

  if (card.findings) {
    const remH = Math.max(110, 640 - ry)
    rr(rightX, ry, rightW, remH, 12)
    ctx.fillStyle = "#f9fafb"
    ctx.fill()
    ctx.strokeStyle = "#e5e7eb"
    ctx.stroke()
    ctx.fillStyle = "#6b7280"
    ctx.font = "700 11px system-ui, -apple-system, sans-serif"
    ctx.fillText("TECHNICIAN NOTES & FINDINGS", rightX + 16, ry + 24)
    ctx.fillStyle = "#111827"
    ctx.font = "500 13px system-ui, -apple-system, sans-serif"
    wrapText(card.findings, rightX + 16, ry + 48, rightW - 32, 20, 4)
  }

  // Footer
  ctx.setLineDash([5, 4])
  ctx.strokeStyle = "#d1d5db"
  ctx.beginPath()
  ctx.moveTo(44, H - 76)
  ctx.lineTo(W - 44, H - 76)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = "#4b5563"
  ctx.font = "600 13px system-ui, -apple-system, sans-serif"
  ctx.fillText(`Workshop: ${card.provider_name}  ·  Serviced by ${tech}`, 54, H - 46)
  ctx.textAlign = "right"
  ctx.fillText(`Signed off ${fmtDay(card.signed_off_at ?? card.service_date)}`, W - 54, H - 46)
  ctx.textAlign = "left"

  return canvas
}

export function downloadServiceCardPng(card: ServiceCardData, asset?: ServiceCardAsset | null) {
  const canvas = renderServiceCardCanvas(card, asset)
  if (!canvas) return
  const filename = `${cardBaseFilename(card, asset)}.png`
  const url = canvas.toDataURL("image/png")
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** Build a single-page landscape A4 PDF 1.4 wrapping the high-DPI card image (zero external deps). */
export function downloadServiceCardPdf(card: ServiceCardData, asset?: ServiceCardAsset | null) {
  const canvas = renderServiceCardCanvas(card, asset)
  if (!canvas) return
  const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.95)
  const b64 = jpegDataUrl.split(",")[1]
  if (!b64) return
  const binStr = atob(b64)
  const imgBytes = new Uint8Array(binStr.length)
  for (let i = 0; i < binStr.length; i++) imgBytes[i] = binStr.charCodeAt(i)

  const imgW = canvas.width
  const imgH = canvas.height
  // Landscape A4 in points (841.89 x 595.28)
  const pageW = 841.89
  const pageH = 595.28
  const margin = 24
  const availW = pageW - margin * 2
  const availH = pageH - margin * 2
  const ratio = Math.min(availW / imgW, availH / imgH)
  const drawW = imgW * ratio
  const drawH = imgH * ratio
  const drawX = (pageW - drawW) / 2
  const drawY = (pageH - drawH) / 2

  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = [0]
  let byteLen = 0
  const push = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === "string" ? enc.encode(chunk) : chunk
    parts.push(bytes)
    byteLen += bytes.length
  }

  push("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n")

  // 1: Catalog
  offsets.push(byteLen)
  push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

  // 2: Pages
  offsets.push(byteLen)
  push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n")

  // 3: Page
  offsets.push(byteLen)
  push(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`)

  // 4: Image XObject (DCTDecode JPEG)
  offsets.push(byteLen)
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`)
  push(imgBytes)
  push("\nendstream\nendobj\n")

  // 5: Page Content Stream
  const content = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm\n/Im0 Do\nQ\n`
  const contentBytes = enc.encode(content)
  offsets.push(byteLen)
  push(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`)
  push(contentBytes)
  push("endstream\nendobj\n")

  const xrefPos = byteLen
  push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
  for (let i = 1; i < offsets.length; i++) {
    push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`)
  }
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`)

  const pdfBlob = new Blob(parts as BlobPart[], { type: "application/pdf" })
  triggerBlobDownload(pdfBlob, `${cardBaseFilename(card, asset)}.pdf`)
}

/** Export a clean Excel-native XML spreadsheet (.xls) with all card details, checklist & parts. */
export function downloadServiceCardExcel(card: ServiceCardData, asset?: ServiceCardAsset | null) {
  const unit = unitShort(card.meter_unit)
  const at = num(card.meter_reading)
  const next = cardNextDue(card)
  const checklist = cardChecklist(card)
  const done = (card.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name ?? "")
  const parts = (card.parts_fitted ?? []).filter(p => p?.name)
  const deferred = (card.deferred_work ?? []).filter(d => d?.title || d?.reason)
  const techRaw = (card.template_snapshot as { technician_name?: unknown } | null)?.technician_name
  const tech = typeof techRaw === "string" && techRaw.trim() ? techRaw : (card.signed_off_name ?? "Technician")
  const ownerName = resolveOwnerName(card, asset)

  const x = (v: unknown) => escHtml(String(v ?? ""))
  const row = (cells: Array<{ v: unknown; style?: string }>) =>
    `<Row>${cells.map(c => `<Cell${c.style ? ` ss:StyleID="${c.style}"` : ""}><Data ss:Type="String">${x(c.v)}</Data></Cell>`).join("")}</Row>`

  const rows: string[] = [
    row([{ v: "DIGITAL SERVICE CARD", style: "title" }, { v: card.card_number, style: "title" }, { v: "Signed", style: "ok" }]),
    row([{ v: "" }]),
    row([{ v: "Field", style: "hdr" }, { v: "Value", style: "hdr" }, { v: "Details", style: "hdr" }]),
    row([{ v: "Vehicle Owner" }, { v: ownerName }, { v: asset?.owner_phone ?? "" }]),
    row([{ v: "Vehicle / Asset" }, { v: asset?.name ?? "Vehicle" }, { v: [asset?.registration_or_hull, asset?.permanent_code, asset?.serial_or_vin].filter(Boolean).join(" · ") }]),
    row([{ v: "Workshop / Garage" }, { v: card.provider_name }, { v: `Serviced by ${tech}` }]),
    row([{ v: "Service Date" }, { v: fmtDay(card.service_date) }, { v: `Signed off ${fmtDay(card.signed_off_at ?? card.service_date)}` }]),
    row([{ v: "Serviced At" }, { v: `${fmtNum(at)} ${unit}` }, { v: "" }]),
    row([{ v: "Next Service Due" }, { v: next?.meter != null ? `${fmtNum(next.meter)} ${unitShort(next.unit)}` : "Not set" }, { v: next?.at ? `or ${fmtDay(next.at)}` : "" }]),
  ]

  if (done.length > 0) {
    rows.push(row([{ v: "Work Completed" }, { v: done.join(" · ") }, { v: "" }]))
  }
  if (card.findings) {
    rows.push(row([{ v: "Technician Notes & Findings" }, { v: card.findings }, { v: "" }]))
  }
  if (deferred.length > 0) {
    rows.push(row([{ v: "Follow-Up Recommended" }, { v: deferred.map(d => `${d.title ?? ""}${d.reason ? ` (${d.reason})` : ""}`).join(" · ") }, { v: "" }]))
  }

  if (checklist.length > 0) {
    rows.push(row([{ v: "" }]))
    rows.push(row([{ v: "MULTI-POINT CHECKLIST", style: "hdr" }, { v: "Result", style: "hdr" }, { v: "", style: "hdr" }]))
    for (const r of checklist) {
      rows.push(row([{ v: r.item }, { v: r.result === "changed" ? "Changed" : "Checked" }, { v: "" }]))
    }
  }

  if (parts.length > 0) {
    rows.push(row([{ v: "" }]))
    rows.push(row([{ v: "PARTS & FLUIDS FITTED", style: "hdr" }, { v: "Part Number", style: "hdr" }, { v: "Quantity", style: "hdr" }]))
    for (const p of parts) {
      rows.push(row([{ v: p.name ?? "" }, { v: p.part_number ?? "" }, { v: p.quantity ?? 1 }]))
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Calibri" ss:Size="11"/></Style>
    <Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1"/></Style>
    <Style ss:ID="hdr"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/></Style>
    <Style ss:ID="ok"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#15803D"/><Interior ss:Color="#DCFCE7" ss:Pattern="Solid"/></Style>
  </Styles>
  <Worksheet ss:Name="Service Card">
    <Table>
      <Column ss:Width="170"/>
      <Column ss:Width="260"/>
      <Column ss:Width="240"/>
      ${rows.join("\n      ")}
    </Table>
  </Worksheet>
</Workbook>`

  const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" })
  triggerBlobDownload(blob, `${cardBaseFilename(card, asset)}.xls`)
}

/* ── Export Dropdown Button (PNG / PDF / Excel) ──────────────────────────── */

function IconChevronDown({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}
function IconImage({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  )
}
function IconFileText({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" />
    </svg>
  )
}
function IconSheet({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h18" /><path d="M3 15h18" /><path d="M9 3v18" />
    </svg>
  )
}

function ExportMenuButton({
  card,
  asset,
  onDownload,
}: {
  card: ServiceCardData
  asset?: ServiceCardAsset | null
  onDownload?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean } | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    const onScroll = () => setOpen(false)
    window.addEventListener("mousedown", onDown)
    window.addEventListener("keydown", onKey)
    window.addEventListener("resize", onScroll)
    return () => {
      window.removeEventListener("mousedown", onDown)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("resize", onScroll)
    }
  }, [open])

  function toggle() {
    if (open) { setOpen(false); return }
    const rect = btnRef.current?.getBoundingClientRect()
    if (!rect) return
    const menuW = 200
    const menuH = 128
    const openUp = rect.bottom + menuH + 12 > window.innerHeight && rect.top > menuH + 12
    const left = Math.max(12, Math.min(rect.right - menuW, window.innerWidth - menuW - 12))
    const top = openUp ? rect.top - menuH - 6 : rect.bottom + 6
    setPos({ top, left, openUp })
    setOpen(true)
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="g-btn g-btn-outline g-btn-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <IconDownload size={13} /> Export <IconChevronDown size={11} />
      </button>
      {open && pos && createPortal(
        <div
          ref={menuRef}
          className="svc-export-menu"
          role="menu"
          aria-label="Export service card"
          style={{ top: pos.top, left: pos.left }}
        >
          <button
            type="button"
            role="menuitem"
            className="svc-export-opt"
            onClick={() => { setOpen(false); if (onDownload) onDownload(); else downloadServiceCardPng(card, asset) }}
          >
            <span><IconImage size={14} /> PNG Image</span>
            <small>.png</small>
          </button>
          <button
            type="button"
            role="menuitem"
            className="svc-export-opt"
            onClick={() => { setOpen(false); downloadServiceCardPdf(card, asset) }}
          >
            <span><IconFileText size={14} /> PDF Document</span>
            <small>.pdf</small>
          </button>
          <button
            type="button"
            role="menuitem"
            className="svc-export-opt"
            onClick={() => { setOpen(false); downloadServiceCardExcel(card, asset) }}
          >
            <span><IconSheet size={14} /> Excel Sheet</span>
            <small>.xls</small>
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}

/* ── Full-screen Card Viewer Modal ───────────────────────────────────────── */

export function ServiceCardViewerModal({
  card,
  asset,
  onClose,
}: {
  card: ServiceCardData
  asset?: ServiceCardAsset | null
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1150 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal svc-viewer-modal" role="dialog" aria-modal="true" aria-label={`View service card ${card.card_number}`}>
        <div className="g-modal-header">
          <div className="g-modal-title">
            <ShieldCheck size={16} /> Digital Service Card · <code>{card.card_number}</code>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ExportMenuButton card={card} asset={asset} />
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => printServiceCard(card, asset)}>
              <Printer size={13} /> Print
            </button>
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
          </div>
        </div>
        <div className="g-modal-body svc-viewer-body">
          <ServiceCardSheet card={card} asset={asset} hideActions />
        </div>
      </div>
    </div>,
    document.body,
  )
}

/* ── The card itself ─────────────────────────────────────────────────────── */

export function ServiceCardSheet({
  card,
  asset,
  onPrint,
  onDownload,
  onView,
  onBookNext,
  hideActions = false,
}: {
  card: ServiceCardData
  asset?: ServiceCardAsset | null
  onPrint?: () => void
  onDownload?: () => void
  onView?: () => void
  onBookNext?: () => void
  hideActions?: boolean
}) {
  const [viewerOpen, setViewerOpen] = useState(false)
  const unit = unitShort(card.meter_unit)
  const at = num(card.meter_reading)
  const next = cardNextDue(card)
  const now = num(asset?.current_meter)
  const toGo = next?.meter != null && now !== null ? next.meter - now : null
  const daysLeft = next?.at ? Math.ceil((new Date(next.at).getTime() - Date.now()) / 86_400_000) : null
  const overdue = (toGo !== null && toGo <= 0) || (daysLeft !== null && daysLeft < 0)
  const checklist = cardChecklist(card)
  const done = (card.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name ?? "")
  const notDone = (card.components_serviced ?? []).filter(x => x?.status && x.status !== "completed").map(x => x.name ?? "")
  const parts = (card.parts_fitted ?? []).filter(p => p?.name)
  const deferred = (card.deferred_work ?? []).filter(d => d?.title || d?.reason)
  const amendments = (card.amendments ?? []).filter(a => a?.reason)
  const techRaw = (card.template_snapshot as { technician_name?: unknown } | null)?.technician_name
  const tech = typeof techRaw === "string" && techRaw.trim() ? techRaw : null
  const hasSummary = done.length > 0 || notDone.length > 0 || parts.length > 0 || !!card.findings || deferred.length > 0 || amendments.length > 0
  const ownerName = resolveOwnerName(card, asset)

  const handleView = () => {
    if (onView) onView()
    else setViewerOpen(true)
  }
  const handlePrint = () => {
    if (onPrint) onPrint()
    else printServiceCard(card, asset)
  }

  return (
    <>
    <article className="svc-sheet" aria-label={`Service card ${card.card_number}`}>
      <header className="svc-top">
        <span className="svc-top-ic" aria-hidden="true"><Wrench size={18} /></span>
        <div className="svc-top-who">
          <strong>{ownerName}</strong>
          <small>
            {asset?.name ?? "Vehicle"}
            {asset?.registration_or_hull ? ` · ${asset.registration_or_hull}` : ""}
            {asset?.permanent_code ? ` · ${asset.permanent_code}` : ""}
          </small>
        </div>
        <div className="svc-top-right">
          <span className="svc-verified-pill"><ShieldCheck size={12} aria-hidden="true" /> Signed</span>
          <div className="svc-top-no">
            <small>Card No.</small>
            <code>{card.card_number}</code>
          </div>
        </div>
      </header>

      <div className={`svc-body${checklist.length === 0 || !hasSummary ? " is-single" : ""}`}>
        <div className="svc-main-col">
          <div className="svc-km">
            <div className="svc-km-box">
              <span className="svc-km-lbl"><Gauge size={13} aria-hidden="true" /> Serviced at</span>
              <strong>{fmtNum(at)} <em>{unit}</em></strong>
              <small>{fmtDay(card.service_date)}</small>
            </div>
            <div className={`svc-km-box is-next${overdue ? " is-due" : ""}`}>
              <span className="svc-km-lbl"><CalendarClock size={13} aria-hidden="true" /> Next service</span>
              <strong>{next?.meter != null ? <>{fmtNum(next.meter)} <em>{unitShort(next.unit)}</em></> : next?.at ? fmtDay(next.at) : "Not set"}</strong>
              <small>
                {next?.meter != null && next?.at ? `or ${fmtDay(next.at)}` : next ? "" : "Ask workshop"}
                {toGo !== null && (overdue ? ` · Due now` : ` · ${fmtNum(toGo)} ${unitShort(next?.unit)} left`)}
                {toGo === null && daysLeft !== null && (overdue ? " · Due now" : ` · ${daysLeft}d left`)}
              </small>
            </div>
          </div>

          {checklist.length > 0 && (
            <section className="svc-checks-card" aria-label="Inspection checklist">
              <div className="svc-sec-head">
                <span>Multi-Point Checklist</span>
                <small>{checklist.filter(r => r.result === "changed").length} changed · {checklist.filter(r => r.result === "checked").length} checked</small>
              </div>
              <div className="svc-check-grid">
                {checklist.map(r => (
                  <div key={r.item} className="svc-check-cell">
                    <span className="svc-check-name">{r.item}</span>
                    <span className={`svc-check-tag is-${r.result}`}>
                      <Check size={11} aria-hidden="true" />
                      {r.result === "changed" ? "Changed" : "Checked"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {hasSummary && (
          <div className="svc-side-col">
            {(done.length > 0 || notDone.length > 0) && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Work Completed</span>
                {done.length > 0 && <p className="svc-info-txt">{done.join(" · ")}</p>}
                {notDone.length > 0 && <p className="svc-info-txt is-muted"><strong>Not completed:</strong> {notDone.join(" · ")}</p>}
              </div>
            )}

            {parts.length > 0 && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Parts &amp; Fluids Fitted</span>
                <div className="svc-parts-list">
                  {parts.map((p, idx) => (
                    <span key={idx} className="svc-part-chip">
                      <strong>{p.name}</strong>
                      {p.part_number ? ` · ${p.part_number}` : ""}
                      {Number(p.quantity) > 1 ? ` ×${Number(p.quantity)}` : ""}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {card.findings && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Technician Notes &amp; Findings</span>
                <p className="svc-info-txt">{card.findings}</p>
              </div>
            )}

            {deferred.length > 0 && (
              <div className="svc-info-box is-warn">
                <span className="svc-sec-lbl">Follow-Up Recommended</span>
                <p className="svc-info-txt">{deferred.map(d => `${d.title ?? ""}${d.reason ? ` (${d.reason})` : ""}`).join(" · ")}</p>
              </div>
            )}

            {amendments.length > 0 && (
              <div className="svc-info-box">
                <span className="svc-sec-lbl">Amendments ({amendments.length})</span>
                <p className="svc-info-txt is-muted">{amendments.map(a => `${a.reason}${a.amended_by_name ? ` — ${a.amended_by_name}` : ""}`).join(" · ")}</p>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="svc-foot">
        <span>
          <ShieldCheck size={14} aria-hidden="true" /> Serviced by <strong>{tech ?? card.signed_off_name ?? "Technician"}</strong>
          {card.provider_name ? <> at <strong>{card.provider_name}</strong></> : null}
          {card.signed_off_at ? ` · ${fmtDay(card.signed_off_at)}` : ""}
        </span>
        {!hideActions && (
          <div className="svc-foot-acts svc-noprint">
            {onBookNext && (
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onBookNext}>
                <CalendarCheck size={13} /> Book next
              </button>
            )}
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={handleView}>
              <IconEye size={13} /> View card
            </button>
            <ExportMenuButton card={card} asset={asset} onDownload={onDownload} />
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={handlePrint}>
              <Printer size={13} /> Print
            </button>
          </div>
        )}
      </footer>
    </article>
    {viewerOpen && (
      <ServiceCardViewerModal card={card} asset={asset} onClose={() => setViewerOpen(false)} />
    )}
    </>
  )
}

/* ── Issue popup ─────────────────────────────────────────────────────────── */

type Outcome = "completed" | "deferred" | "not_done"
const OUTCOME_LABEL: Record<Outcome, string> = { completed: "Done", deferred: "Deferred", not_done: "Not done" }
type PartRow = { name: string; part_number: string; quantity: string }

export interface IssueBooking {
  id: string
  booking_number: string
  asset_id: string
  customer_id: string
  status: string
  asset_name?: string | null
  registration_or_hull?: string | null
  asset_meter?: number | string | null
  asset_meter_unit?: string | null
  requested_tasks?: Array<{ title: string; service_item_id?: string }> | null
}

const addMonths = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10) }

export function IssueServiceCard({ b, onClose, onIssued }: { b: IssueBooking; onClose: () => void; onIssued: (cardNumber: string) => void }) {
  const unit = b.asset_meter_unit ?? "km"
  const road = ROAD_UNITS.includes(unit)
  const lastMeter = num(b.asset_meter)
  const tasks = b.requested_tasks ?? []
  const [step, setStep] = useState<1 | 2>(1)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [reading, setReading] = useState(lastMeter ? String(Math.round(lastMeter)) : "")
  const [every, setEvery] = useState(road ? "5000" : "")
  const [nextBy, setNextBy] = useState(road ? addMonths(6) : "")
  const [checks, setChecks] = useState<Record<string, CheckResult>>({})
  const [outcomes, setOutcomes] = useState<Record<number, Outcome>>(() => {
    const init: Record<number, Outcome> = {}
    if (b.status === "completed") tasks.forEach((_, i) => { init[i] = "completed" })
    return init
  })
  const [deferReasons, setDeferReasons] = useState<Record<number, string>>({})
  const [parts, setParts] = useState<PartRow[]>([])
  const [notes, setNotes] = useState("")

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose, busy])

  const readingN = num(reading)
  const nextMeter = readingN !== null && num(every) ? readingN + Number(every) : null
  const checkedCount = Object.keys(checks).length

  const toggle = (item: string, r: CheckResult) =>
    setChecks(prev => { const n = { ...prev }; if (n[item] === r) delete n[item]; else n[item] = r; return n })

  function stepOneOk(): boolean {
    setErr("")
    if (readingN === null || !(readingN > 0)) { setErr(`Enter the ${road ? "odometer" : "meter"} reading the work was done at.`); return false }
    if (lastMeter !== null && readingN < lastMeter) { setErr(`The last recorded reading is ${fmtNum(lastMeter)} ${unitShort(unit)}. A lower reading needs a correction on the asset record first.`); return false }
    if (every && !(Number(every) > 0)) { setErr("The service interval must be more than zero."); return false }
    if (nextBy && new Date(nextBy).getTime() <= Date.now()) { setErr("The next service date must be in the future."); return false }
    if (road && checkedCount === 0) { setErr("Tick at least one item as Checked or Changed."); return false }
    return true
  }

  async function issue() {
    if (!stepOneOk()) { setStep(1); return }
    const unset = tasks.findIndex((_, i) => !outcomes[i])
    if (unset >= 0) { setErr(`Choose what happened to “${tasks[unset].title}”.`); return }
    const noReason = tasks.findIndex((_, i) => outcomes[i] === "deferred" && !deferReasons[i]?.trim())
    if (noReason >= 0) { setErr(`Say why “${tasks[noReason].title}” was deferred.`); return }
    if (b.status === "completed" && tasks.some((_, i) => outcomes[i] !== "completed")) {
      setErr("This booking was signed off as fully done. If some work was deferred, sign it off as Partly done instead."); return
    }
    if (b.status === "partially_completed" && tasks.length > 0 && tasks.every((_, i) => outcomes[i] === "completed")) {
      setErr("This booking was signed off as partly done, so at least one task should be deferred or not done."); return
    }
    const badPart = parts.find(p => (p.name.trim() || p.part_number.trim()) && !(Number(p.quantity) > 0))
    if (badPart) { setErr(`Enter a quantity for ${badPart.name || badPart.part_number}.`); return }

    setBusy(true); setErr("")
    // 1. The odometer goes on the asset's own record, so its service schedule recalculates.
    if (readingN !== null && (lastMeter === null || readingN > lastMeter)) {
      const r = await fetch(`/api/gulax-v2/service-plans/assets/${b.asset_id}/readings`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reading_value: readingN, unit, source: "service_visit", request_key: `svc-card-${b.id}-${readingN}` }),
      })
      if (!r.ok) {
        const d = await r.json().catch(() => ({}))
        setBusy(false); setErr(d.error ?? "Could not record the odometer reading"); return
      }
    }
    // 2. The card.
    const res = await fetch("/api/gulax-v2/service-cards", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset_id: b.asset_id,
        customer_id: b.customer_id,
        booking_id: b.id,
        meter_reading: readingN,
        meter_unit: unit,
        template_snapshot: { layout: "service_tag", checklist: CHECK_ITEMS.filter(i => checks[i]).map(item => ({ item, result: checks[item] })) },
        next_due_summary: nextMeter !== null || nextBy
          ? [{ label: "Next service", due_meter: nextMeter, meter_unit: unit, due_at: nextBy ? new Date(`${nextBy}T00:00:00`).toISOString() : null }]
          : [],
        components_serviced: tasks.map((t, i) => ({ name: t.title, status: outcomes[i], ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) })),
        deferred_work: tasks.flatMap((t, i) => outcomes[i] === "deferred"
          ? [{ title: t.title, reason: deferReasons[i].trim(), ...(t.service_item_id ? { service_item_id: t.service_item_id } : {}) }]
          : []),
        parts_fitted: parts
          .filter(p => p.name.trim() || p.part_number.trim())
          .map(p => ({ name: p.name.trim() || p.part_number.trim(), part_number: p.part_number.trim() || null, quantity: Number(p.quantity) })),
        findings: notes.trim() || null,
      }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setErr(d.error ?? "Could not issue the service card"); return }
    onIssued(d.card?.card_number ?? "")
  }

  const items = useMemo(() => (road ? [...CHECK_ITEMS] : []), [road])

  const body = (
    <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal svc-modal" role="dialog" aria-modal="true" aria-label={`Issue service card for ${b.booking_number}`}>
        <div className="g-modal-header">
          <div className="g-modal-title">Service card · {b.asset_name ?? b.booking_number}{b.registration_or_hull ? ` (${b.registration_or_hull})` : ""}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close" disabled={busy}><X size={15} /></button>
        </div>
        <ol className="svc-steps" aria-label="Steps">
          <li className={step === 1 ? "is-on" : "is-done"}><span>1</span> Readings &amp; checks</li>
          <li className={step === 2 ? "is-on" : ""}><span>2</span> Work, parts &amp; notes</li>
        </ol>
        <div className="g-modal-body svc-modal-body">
          {step === 1 ? (
            <>
              <div className="svc-form-km">
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-at">Serviced at ({unitShort(unit)})</label>
                  <NumberInput id="svc-at" className="g-input" min={0} step="1" value={reading} onChange={e => setReading(e.target.value)} autoFocus />
                  <small className="svc-hint">{lastMeter ? `Last recorded ${fmtNum(lastMeter)} ${unitShort(unit)}` : "No reading on record yet"}</small>
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-int">Next service in ({unitShort(unit)})</label>
                  <NumberInput id="svc-int" className="g-input" min={0} step="1" value={every} onChange={e => setEvery(e.target.value)} />
                  <small className="svc-hint">{nextMeter !== null ? `Next service at ${fmtNum(nextMeter)} ${unitShort(unit)}` : "Leave empty for date only"}</small>
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="svc-by">Or by date</label>
                  <input id="svc-by" type="date" className="g-input" value={nextBy} onChange={e => setNextBy(e.target.value)} />
                  <small className="svc-hint">Whichever comes first</small>
                </div>
              </div>
              {items.length > 0 && (
                <fieldset className="svc-checks">
                  <legend className="g-label">Tick each item: Checked or Changed ({checkedCount} of {items.length})</legend>
                  {items.map(item => (
                    <div key={item} className="svc-check">
                      <span>{item}</span>
                      <div role="radiogroup" aria-label={item}>
                        {(["checked", "changed"] as const).map(r => (
                          <button key={r} type="button" role="radio" aria-checked={checks[item] === r}
                            className={checks[item] === r ? "is-on" : ""} onClick={() => toggle(item, r)}>
                            {r === "checked" ? "Checked" : "Changed"}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </fieldset>
              )}
            </>
          ) : (
            <div className="svc-form-work">
              {tasks.length > 0 && (
                <fieldset className="svc-tasks">
                  <legend className="g-label">What happened to each task</legend>
                  {tasks.map((t, i) => (
                    <div key={i} className="svc-task">
                      <div className="svc-task-row">
                        <span>{t.title}</span>
                        <div role="radiogroup" aria-label={`Outcome for ${t.title}`} className="svc-seg">
                          {(Object.keys(OUTCOME_LABEL) as Outcome[]).map(o => (
                            <button key={o} type="button" role="radio" aria-checked={outcomes[i] === o} className={outcomes[i] === o ? "is-on" : ""}
                              onClick={() => setOutcomes(prev => ({ ...prev, [i]: o }))}>{OUTCOME_LABEL[o]}</button>
                          ))}
                        </div>
                      </div>
                      {outcomes[i] === "deferred" && (
                        <input className="g-input" aria-label={`Why ${t.title} was deferred`} placeholder="Why it was deferred, and when it is due"
                          value={deferReasons[i] ?? ""} onChange={e => setDeferReasons(prev => ({ ...prev, [i]: e.target.value }))} />
                      )}
                    </div>
                  ))}
                </fieldset>
              )}
              <div className="svc-parts">
                <span className="g-label">Parts fitted</span>
                {parts.map((p, i) => (
                  <div key={i} className="svc-part">
                    <input className="g-input" aria-label="Part name" placeholder="Part" value={p.name}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                    <input className="g-input" aria-label="Part number or serial" placeholder="Part no." value={p.part_number}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, part_number: e.target.value } : x))} />
                    <NumberInput className="g-input" aria-label="Quantity" min={0} step="any" value={p.quantity}
                      onChange={e => setParts(prev => prev.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost" aria-label="Remove part" onClick={() => setParts(prev => prev.filter((_, j) => j !== i))}><X size={13} /></button>
                  </div>
                ))}
                {parts.length < 4 && (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" style={{ justifySelf: "start" }} onClick={() => setParts(prev => [...prev, { name: "", part_number: "", quantity: "1" }])}><Plus size={13} /> Add part</button>
                )}
              </div>
              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="svc-notes">Notes for the owner (optional)</label>
                <textarea id="svc-notes" className="g-textarea" rows={3} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="What you found, and anything to watch before the next service" />
              </div>
            </div>
          )}
          {err && <div className="svc-alert" role="alert">{err}</div>}
        </div>
        <div className="g-modal-footer">
          {step === 1 ? (
            <>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => { if (stepOneOk()) setStep(2) }}>Next <ChevronRight size={14} /></button>
            </>
          ) : (
            <>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setErr(""); setStep(1) }} disabled={busy}><ChevronLeft size={14} /> Back</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={issue} disabled={busy}><ShieldCheck size={14} /> {busy ? "Issuing…" : "Sign and issue card"}</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
  return typeof document === "undefined" ? null : createPortal(body, document.body)
}
