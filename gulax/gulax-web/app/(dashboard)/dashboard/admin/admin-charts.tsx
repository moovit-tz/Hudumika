"use client"

function DonutChart({ data, size = 140 }: { data: { label: string; value: number; color: string }[]; size?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0)
  if (total === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 140 140">
        <circle cx="70" cy="70" r="50" fill="none" stroke="#e7dccb" strokeWidth="20" />
        <text x="70" y="74" textAnchor="middle" fontSize="12" fill="#a39b88">No data</text>
      </svg>
    )
  }
  const radius = 50
  const circ = 2 * Math.PI * radius
  let angle = -90
  return (
    <svg width={size} height={size} viewBox="0 0 140 140">
      {data.map((seg, i) => {
        const pct = seg.value / total
        const dash = `${pct * circ} ${circ}`
        const rot = angle
        angle += pct * 360
        return <circle key={i} cx="70" cy="70" r={radius} fill="none" stroke={seg.color} strokeWidth="20" strokeDasharray={dash} transform={`rotate(${rot} 70 70)`} />
      })}
      <text x="70" y="66" textAnchor="middle" fontSize="22" fontWeight="700" fill="#1a1a1a">{total}</text>
      <text x="70" y="82" textAnchor="middle" fontSize="11" fill="#666">total</text>
    </svg>
  )
}

export function AdminCharts({ active, trial, dormant }: { active: number; trial: number; dormant: number }) {
  const data = [
    { label: "Active", value: active, color: "#44bf81" },
    { label: "Trial", value: trial, color: "#f6b727" },
    { label: "Dormant", value: dormant, color: "#e0705c" },
  ]
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
      <div className="g-card" style={{ display: "flex", gap: 24, alignItems: "center" }}>
        <DonutChart data={data} />
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 15, marginBottom: 16 }}>Subscription Status</div>
          {data.map(d => (
            <div key={d.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ width: 10, height: 10, borderRadius: "50%", background: d.color }} />
                <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{d.label}</span>
              </div>
              <span style={{ fontWeight: 700, fontSize: 14, fontFamily: "var(--font-heading)" }}>{d.value}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="g-card">
        <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 15, marginBottom: 20 }}>Growth Rate</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {data.map(d => {
            const pct = (active + trial + dormant) > 0 ? Math.round((d.value / (active + trial + dormant)) * 100) : 0
            return (
              <div key={d.label}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>{d.label}</span>
                  <span style={{ fontWeight: 700 }}>{pct}%</span>
                </div>
                <div style={{ height: 8, background: "var(--g-hover)", borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${pct}%`, background: d.color, borderRadius: 4, transition: "width 0.5s" }} />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
