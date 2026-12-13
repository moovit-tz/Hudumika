import React from "react"

export type IsoSlabInput = {
  key: string
  label: string
  active: boolean
  tone: "brand" | "emerald" | "indigo" | "amber" | "sky"
}

const TONE_GLOW: Record<IsoSlabInput["tone"], string> = {
  brand: "#ff9900",
  emerald: "#3f434b",
  indigo: "#818cf8",
  amber: "#f59e0b",
  sky: "#38bdf8",
}

/**
 * Isometric 3D machined chromium plate stack representing the workspace's
 * active Gulax modules layered on top of Hudumika Core.
 */
export function ChromiumIsometricStack({ slabs }: { slabs: IsoSlabInput[] }) {
  // Draw from bottom plate to top crown so painter's algorithm overlaps crisply.
  const ordered = [...slabs]
  const stepY = 26
  const baseCenterY = 178

  return (
    <div className="bl-chr-iso-svg-wrap">
      <svg
        viewBox="0 0 340 230"
        className="bl-chr-iso-svg"
        role="img"
        aria-label={`Isometric module stack: ${slabs.filter(s => s.active).length} of ${slabs.length} layers active`}
      >
        <defs>
          <linearGradient id="chrPlateTopActive" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
            <stop offset="46%" stopColor="#dbe4ee" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="chrPlateTopOff" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#334155" stopOpacity="0.82" />
            <stop offset="55%" stopColor="#1e293b" stopOpacity="0.88" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="chrEdgeLeftActive" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#cbd5e1" />
            <stop offset="100%" stopColor="#64748b" />
          </linearGradient>
          <linearGradient id="chrEdgeRightActive" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
          <linearGradient id="chrEdgeLeftOff" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="chrEdgeRightOff" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#020617" />
          </linearGradient>
          <radialGradient id="chrFloorHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Ground reflection pedestal */}
        <ellipse cx="170" cy="196" rx="126" ry="26" fill="url(#chrFloorHalo)" />

        {/* Vertical axis spine */}
        <line
          x1="170"
          y1="26"
          x2="170"
          y2="196"
          stroke="rgba(148,163,184,0.22)"
          strokeWidth="1"
          strokeDasharray="3 4"
        />

        {ordered.map((slab, i) => {
          const cy = baseCenterY - i * stepY
          const rx = 104 - i * 4
          const ry = 32 - i * 1.1
          const thick = slab.active ? 10 : 7
          const topX = 170
          const topY = cy - ry
          const rightX = 170 + rx
          const rightY = cy
          const botX = 170
          const botY = cy + ry
          const leftX = 170 - rx
          const leftY = cy
          const glow = TONE_GLOW[slab.tone]

          return (
            <g key={slab.key}>
              {/* Left extruded face */}
              <polygon
                points={`${leftX},${leftY} ${botX},${botY} ${botX},${botY + thick} ${leftX},${leftY + thick}`}
                fill={slab.active ? "url(#chrEdgeLeftActive)" : "url(#chrEdgeLeftOff)"}
                stroke={slab.active ? "rgba(255,255,255,0.35)" : "rgba(148,163,184,0.16)"}
                strokeWidth="0.8"
              />
              {/* Right extruded face */}
              <polygon
                points={`${botX},${botY} ${rightX},${rightY} ${rightX},${rightY + thick} ${botX},${botY + thick}`}
                fill={slab.active ? "url(#chrEdgeRightActive)" : "url(#chrEdgeRightOff)"}
                stroke={slab.active ? "rgba(255,255,255,0.22)" : "rgba(148,163,184,0.14)"}
                strokeWidth="0.8"
              />
              {/* Top specular isometric diamond */}
              <polygon
                points={`${topX},${topY} ${rightX},${rightY} ${botX},${botY} ${leftX},${leftY}`}
                fill={slab.active ? "url(#chrPlateTopActive)" : "url(#chrPlateTopOff)"}
                stroke={slab.active ? "#ffffff" : "rgba(148,163,184,0.25)"}
                strokeWidth={slab.active ? "1.1" : "0.8"}
              />
              {/* Inner etched bevel */}
              <polygon
                points={`${topX},${topY + 5} ${rightX - 16},${rightY} ${botX},${botY - 5} ${leftX + 16},${leftY}`}
                fill="none"
                stroke={slab.active ? "rgba(15,23,42,0.18)" : "rgba(148,163,184,0.09)"}
                strokeWidth="0.9"
              />
              {/* Accent status strip along front-right beveled chamfer */}
              <line
                x1={botX + 10}
                y1={botY - 1 + thick / 2}
                x2={rightX - 18}
                y2={rightY + 8 + thick / 2}
                stroke={slab.active ? glow : "rgba(100,116,139,0.3)"}
                strokeWidth={slab.active ? "2.6" : "1.5"}
                strokeLinecap="round"
              />
              {/* Side callout pill on right / alternating left */}
              <circle
                cx={rightX + 8}
                cy={rightY + thick / 2}
                r="2.6"
                fill={slab.active ? glow : "#475569"}
              />
            </g>
          )
        })}
      </svg>
    </div>
  )
}
