"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ZoomIn, ZoomOut, RotateCcw } from "lucide-react"

/**
 * The diagram canvas. Artwork and regions sit in ONE transformed layer: the
 * regions are an SVG overlay with viewBox 0 0 100 100 stretched over the
 * artwork, so a region drawn at (x%, y%) stays on the same spot of the
 * drawing through zoom, pan, window resize and iPad rotation.
 * Pan: drag. Zoom: pinch (two pointers), wheel, or the buttons.
 */
export type Shape =
  | { shape_type: "rect"; coords_rel: { x: number; y: number; w: number; h: number } }
  | { shape_type: "circle"; coords_rel: { x: number; y: number; r: number } }
  | { shape_type: "polygon"; coords_rel: { points: [number, number][] } }
export type Region = Shape & { id: string; region_key: string; label: string }

export function artworkSrc(d: { artwork_kind: string; artwork_svg: string; artwork_url: string | null }) {
  if (d.artwork_kind === "image" && d.artwork_url) return d.artwork_url
  // Rendered through <img>: an SVG's scripts never run here.
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.artwork_svg)}`
}

const MIN = 1, MAX = 6

/** Topmost region under a point (percent), with a touch tolerance; ties go to the nearest centre. */
function hitTest(regions: Region[], x: number, y: number, tol: number, aspect: number): string | null {
  let best: { id: string; d: number } | null = null
  for (const r of regions) {
    let inside = false, cx = 0, cy = 0
    if (r.shape_type === "rect") {
      const c = r.coords_rel; cx = c.x + c.w / 2; cy = c.y + c.h / 2
      inside = x >= c.x - tol && x <= c.x + c.w + tol && y >= c.y - tol * aspect && y <= c.y + c.h + tol * aspect
    } else if (r.shape_type === "circle") {
      const c = r.coords_rel; cx = c.x; cy = c.y
      inside = ((x - c.x) / (c.r + tol)) ** 2 + ((y - c.y) / ((c.r + tol) * aspect)) ** 2 <= 1
    } else {
      const pts = r.coords_rel.points; cx = pts.reduce((a, p) => a + p[0], 0) / pts.length; cy = pts.reduce((a, p) => a + p[1], 0) / pts.length
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j]
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
      }
    }
    if (inside) { const d = Math.hypot(x - cx, (y - cy) / aspect); if (!best || d < best.d) best = { id: r.id, d } }
  }
  return best?.id ?? null
}

export function DiagramCanvas({
  src, alt, regions, selectedId, highlighted, onSelect, drawMode = false, onDraw, height = "min(72vh, 760px)",
}: {
  src: string; alt: string; regions: Region[]; selectedId: string | null; highlighted?: Set<string>
  onSelect: (id: string | null) => void; drawMode?: boolean; onDraw?: (r: { x: number; y: number; w: number; h: number }) => void; height?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [aspect, setAspect] = useState(5 / 3)
  const [t, setT] = useState({ s: 1, x: 0, y: 0 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ s: number; x: number; y: number; dist: number; cx: number; cy: number; px: number; py: number; moved: boolean } | null>(null)
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  const clamp = useCallback((n: { s: number; x: number; y: number }) => {
    const el = box.current; if (!el) return n
    const s = Math.min(MAX, Math.max(MIN, n.s))
    const w = el.clientWidth, h = el.clientHeight
    const maxX = (w * (s - 1)) / 2 + 40, maxY = (h * (s - 1)) / 2 + 40
    return { s, x: Math.max(-maxX, Math.min(maxX, n.x)), y: Math.max(-maxY, Math.min(maxY, n.y)) }
  }, [])

  // Keep the view valid after a resize or rotation.
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (box.current) setSize({ w: box.current.clientWidth, h: box.current.clientHeight })
      setT(v => clamp(v))
    })
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [clamp])

  // Pointer position → percent of the artwork (inverse of the current transform).
  const toPct = (clientX: number, clientY: number) => {
    const r = layer.current!.getBoundingClientRect()
    return { x: Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)), y: Math.max(0, Math.min(100, ((clientY - r.top) / r.height) * 100)) }
  }

  function down(e: React.PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const ps = [...pointers.current.values()]
    if (drawMode && ps.length === 1) { const p = toPct(e.clientX, e.clientY); setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); return }
    const cx = ps.reduce((a, p) => a + p.x, 0) / ps.length, cy = ps.reduce((a, p) => a + p.y, 0) / ps.length
    const dist = ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0
    gesture.current = { ...t, dist, cx, cy, px: cx, py: cy, moved: false }
  }
  function move(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (draft) { const p = toPct(e.clientX, e.clientY); setDraft(d => (d ? { ...d, x1: p.x, y1: p.y } : d)); return }
    const g = gesture.current; if (!g) return
    const ps = [...pointers.current.values()]
    const cx = ps.reduce((a, p) => a + p.x, 0) / ps.length, cy = ps.reduce((a, p) => a + p.y, 0) / ps.length
    let s = g.s
    if (ps.length > 1 && g.dist > 0) s = g.s * (Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) / g.dist)
    if (Math.abs(cx - g.cx) + Math.abs(cy - g.cy) > 4) g.moved = true
    setT(clamp({ s, x: g.x + (cx - g.cx), y: g.y + (cy - g.cy) }))
  }
  function up(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
    if (draft) {
      const x = Math.min(draft.x0, draft.x1), y = Math.min(draft.y0, draft.y1), w = Math.abs(draft.x1 - draft.x0), h = Math.abs(draft.y1 - draft.y0)
      setDraft(null)
      if (w > 1 && h > 1) onDraw?.({ x: +x.toFixed(2), y: +y.toFixed(2), w: +w.toFixed(2), h: +h.toFixed(2) })
      return
    }
    if (pointers.current.size === 0) {
      // A tap (no drag) selects the region under the finger.
      if (!gesture.current?.moved) { const p = toPct(e.clientX, e.clientY); onSelect(hitTest(regions, p.x, p.y, 1.6 / t.s, aspect)) }
      gesture.current = null
    }
    else { const ps = [...pointers.current.values()]; gesture.current = { ...t, dist: 0, cx: ps[0].x, cy: ps[0].y, px: ps[0].x, py: ps[0].y, moved: true } }
  }
  function wheel(e: React.WheelEvent) {
    e.preventDefault()
    setT(v => clamp({ ...v, s: v.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15) }))
  }
  const zoom = (f: number) => setT(v => clamp({ ...v, s: v.s * f }))

  return (
    <div className="dg-canvas" ref={box} style={{ height }}>
      <div className="dg-toolbar" role="group" aria-label="Zoom">
        <button type="button" className="g-hdr-icon-btn" onClick={() => zoom(1 / 1.25)} aria-label="Zoom out"><ZoomOut size={18} /></button>
        <span className="dg-zoom" aria-live="polite">{Math.round(t.s * 100)}%</span>
        <button type="button" className="g-hdr-icon-btn" onClick={() => zoom(1.25)} aria-label="Zoom in"><ZoomIn size={18} /></button>
        <button type="button" className="g-hdr-icon-btn" onClick={() => setT({ s: 1, x: 0, y: 0 })} aria-label="Reset view"><RotateCcw size={18} /></button>
      </div>
      <div className="dg-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}
        style={{ touchAction: "none", cursor: drawMode ? "crosshair" : "grab" }}>
        <div ref={layer} className="dg-layer" style={{
          // Fit the artwork inside the canvas at its own proportions.
          width: Math.max(0, Math.min(size.w - 24, (size.h - 24) * aspect)), height: Math.max(0, Math.min(size.w - 24, (size.h - 24) * aspect) / aspect),
          transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`,
        }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} draggable={false} onLoad={e => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setAspect(i.naturalWidth / i.naturalHeight) }} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="dg-overlay" aria-hidden="true">
            {regions.map(r => {
              const sel = r.id === selectedId, hi = highlighted?.has(r.id)
              const cls = `dg-region${sel ? " is-selected" : ""}${hi ? " is-hit" : ""}`
              if (r.shape_type === "rect") return <rect key={r.id} className={cls} x={r.coords_rel.x} y={r.coords_rel.y} width={r.coords_rel.w} height={r.coords_rel.h} rx={0.8} />
              if (r.shape_type === "circle") return <ellipse key={r.id} className={cls} cx={r.coords_rel.x} cy={r.coords_rel.y} rx={r.coords_rel.r} ry={r.coords_rel.r * aspect} />
              return <polygon key={r.id} className={cls} points={r.coords_rel.points.map(p => p.join(",")).join(" ")} />
            })}
            {draft && <rect className="dg-region is-drawing" x={Math.min(draft.x0, draft.x1)} y={Math.min(draft.y0, draft.y1)} width={Math.abs(draft.x1 - draft.x0)} height={Math.abs(draft.y1 - draft.y0)} />}
          </svg>
        </div>
      </div>
    </div>
  )
}
