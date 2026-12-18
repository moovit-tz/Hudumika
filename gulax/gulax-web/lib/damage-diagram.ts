/**
 * The plain outline staff tap to mark damage on, one per industry. Used by the New Job Card wizard
 * and the Edit page's damage map; the result is saved as a picture, so it is drawn in fixed light
 * colours in both themes. Client-only (canvas).
 */
import { baseIndustry } from "./industry-work"

const BODY = "#e5e7eb", INNER = "#d1d5db", LINE = "#9ca3af", DARK = "#4b5563", GLASS = "#eef1f5"

export function drawUnitOutline(ctx: CanvasRenderingContext2D, W: number, H: number, industry: string | null | undefined, hint = "Tap to mark damage") {
  // Drawn around the middle of a 340 × 430 sheet, then fitted to the canvas.
  const cx = 0, cy = 0, fit = Math.min(1, W / 350, (H - 34) / 430)
  ctx.save()
  ctx.clearRect(0, 0, W, H)
  ctx.fillStyle = "#f9fafb"; ctx.fillRect(0, 0, W, H)
  ctx.translate(W / 2, H / 2 - 8); ctx.scale(fit, fit)
  ctx.lineWidth = 2; ctx.lineJoin = "round"

  /** Rounded box placed from the centre. */
  const box = (x: number, y: number, w: number, h: number, r: number, fill = BODY) => {
    ctx.beginPath(); ctx.roundRect(cx + x, cy + y, w, h, r); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = LINE; ctx.stroke()
  }
  const disc = (x: number, y: number, r: number, fill = BODY) => {
    ctx.beginPath(); ctx.arc(cx + x, cy + y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = LINE; ctx.stroke()
  }
  const shape = (pts: [number, number][], fill = BODY) => {
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x, cy + y) : ctx.moveTo(cx + x, cy + y))); ctx.closePath()
    ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = LINE; ctx.stroke()
  }
  const line = (...pts: [number, number][]) => {
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x, cy + y) : ctx.moveTo(cx + x, cy + y))); ctx.strokeStyle = LINE; ctx.stroke()
  }
  const tyre = (x: number, y: number, w = 16, h = 32) => { ctx.beginPath(); ctx.roundRect(cx + x, cy + y, w, h, 3); ctx.fillStyle = DARK; ctx.fill() }
  const text = (s: string, y: number, x = 0) => { ctx.fillStyle = "#6b7280"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"; ctx.fillText(s, cx + x, cy + y) }
  const louvres = (x: number, y: number, w: number, n: number, gap: number) => { for (let i = 0; i < n; i++) line([x, y + i * gap], [x + w, y + i * gap]) }

  switch (baseIndustry(industry)) {
    case "cars":
      ;[[-78, -88], [62, -88], [-78, 56], [62, 56]].forEach(([x, y]) => tyre(x, y))
      box(-60, -120, 120, 240, 18); box(-44, -62, 88, 124, 8, INNER); box(-37, -98, 74, 36, 5, GLASS); box(-37, 62, 74, 36, 5, GLASS)
      text("FRONT", -132); text("REAR", 142)
      break
    case "motorcycles": // left side, then right side
      for (const [top, flip, name] of [[-88, 1, "LEFT SIDE"], [78, -1, "RIGHT SIDE"]] as const) {
        const f = (x: number) => x * flip
        disc(-88, top + 34, 38, GLASS); disc(88, top + 34, 38, GLASS); disc(-88, top + 34, 8, INNER); disc(88, top + 34, 8, INNER)
        shape([[f(-58), top - 20], [f(-18), top - 38], [f(14), top - 24], [f(58), top - 24], [f(84), top - 32], [f(66), top - 12], [f(6), top - 4], [f(-40), top - 2]])
        box(-28, top + 2, 56, 40, 8, INNER)
        line([f(-88), top + 34], [f(-58), top - 48], [f(-40), top - 56]); line([f(88), top + 34], [f(28), top + 30])
        text(name, top + 88)
      }
      break
    case "bajaj":
      tyre(-8, -128, 16, 30); tyre(-76, 56); tyre(60, 56)
      shape([[-26, -104], [26, -104], [60, -50], [60, 112], [-60, 112], [-60, -50]]); box(-34, -70, 68, 30, 5, GLASS); box(-44, -26, 88, 34, 6, INNER); box(-44, 30, 88, 60, 6, INNER)
      text("FRONT", -136); text("REAR", 132)
      break
    case "trucks_trailers":
      ;[-176, 44, 80, 116].forEach(y => { tyre(-66, y, 14, 28); tyre(52, y, 14, 28) })
      box(-52, -196, 104, 70, 10); box(-40, -184, 80, 24, 5, GLASS); box(-10, -126, 20, 22, 2, INNER); box(-54, -104, 108, 282, 6); line([-54, -10], [54, -10]); line([-54, 84], [54, 84])
      text("CAB", -204); text("TRAILER REAR", 194)
      break
    case "ac":
      box(-130, -150, 260, 78, 12); louvres(-112, -92, 224, 2, 9); box(82, -138, 32, 12, 3, GLASS); text("INDOOR UNIT", -158)
      box(-110, -20, 220, 150, 8); disc(-34, 55, 56, INNER); disc(-34, 55, 12, GLASS); louvres(44, 4, 52, 9, 12); text("OUTDOOR UNIT", -28)
      break
    case "generators":
      box(-140, -90, 280, 170, 10); box(-124, -70, 74, 62, 6, GLASS); line([-30, -90], [-30, 80]); line([54, -90], [54, 80]); louvres(68, -62, 56, 10, 13); box(-150, 80, 300, 18, 3, INNER); box(86, -114, 14, 24, 2, INNER)
      text("CONTROL SIDE", -122, -60); text("SKID AND FUEL TANK", 116)
      break
    case "compressors":
      box(-130, 0, 260, 84, 42); box(-100, 84, 16, 22, 2, INNER); box(84, 84, 16, 22, 2, INNER); box(-104, -86, 92, 72, 10, INNER); box(6, -96, 92, 84, 10); louvres(18, -80, 68, 5, 14); box(-12, -62, 18, 24, 3, GLASS); line([52, -12], [52, 0])
      text("MOTOR", -96, -58); text("PUMP", -106, 52); text("AIR TANK", 46)
      break
    case "marine":
    case "ships": {
      const ship = industry === "ships", w = ship ? 56 : 66
      shape([[0, -196], [w * 0.7, -130], [w, -60], [w, 160], [-w, 160], [-w, -60], [-w * 0.7, -130]])
      if (ship) { [-120, -62, -4].forEach(y => box(-34, y, 68, 46, 4, INNER)); box(-46, 62, 92, 72, 6, GLASS) }
      else { box(-42, -64, 84, 42, 8, GLASS); box(-42, -10, 84, 60, 6, INNER); box(-42, 64, 84, 34, 6, INNER); box(-28, 160, 22, 22, 4, INNER); box(6, 160, 22, 22, 4, INNER) }
      text("BOW", -204); text("STERN", ship ? 178 : 200); text("PORT", 10, -w - 24); text("STARBOARD", 10, w + 38)
      break
    }
    case "aviation":
      shape([[-158, -18], [-18, -46], [18, -46], [158, -18], [158, 8], [18, 12], [-18, 12], [-158, 8]]); shape([[-56, 128], [-8, 112], [8, 112], [56, 128], [56, 144], [-56, 144]])
      shape([[0, -158], [18, -120], [20, 0], [8, 146], [-8, 146], [-20, 0], [-18, -120]]); box(-12, -112, 24, 30, 6, GLASS); box(-40, -162, 80, 6, 3, INNER)
      text("NOSE", -174); text("TAIL", 162); text("LEFT WING", 30, -110); text("RIGHT WING", 30, 110)
      break
    case "mining_construction_ag":
      box(-112, -60, 40, 200, 10, INNER); box(72, -60, 40, 200, 10, INNER); louvres(-112, -40, 40, 10, 18); louvres(72, -40, 40, 10, 18)
      box(-68, -36, 136, 160, 10); box(-56, -24, 50, 66, 6, GLASS); box(8, -170, 24, 150, 4, INNER); box(-18, -198, 76, 32, 6)
      text("BUCKET OR BLADE", -204, 20); text("LEFT TRACK", 158, -92); text("RIGHT TRACK", 158, 92)
      break
    case "ev_storage":
      box(-124, -120, 110, 220, 10); box(-106, -100, 74, 36, 5, GLASS); louvres(-106, -40, 74, 9, 14); text("INVERTER", -128, -69)
      ;[-120, -46, 28].forEach(y => { box(10, y, 114, 68, 8); line([22, y + 22], [112, y + 22]) }); text("BATTERIES", -128, 67)
      break
    default:
      box(-130, -110, 260, 220, 14); text("FRONT", -122)
  }
  ctx.restore()
  ctx.fillStyle = "#6b7280"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"; ctx.fillText(hint, W / 2, H - 8)
}
