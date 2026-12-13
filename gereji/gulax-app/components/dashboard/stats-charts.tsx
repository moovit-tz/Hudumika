"use client"

type JobStats = { completed: number; in_progress: number; pending: number }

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
  const circumference = 2 * Math.PI * radius
  let offsetAngle = -90

  return (
    <svg width={size} height={size} viewBox="0 0 140 140">
      {data.map((segment, i) => {
        const pct = segment.value / total
        const dashArray = `${pct * circumference} ${circumference}`
        const rotation = offsetAngle
        offsetAngle += pct * 360
        return (
          <circle key={i} cx="70" cy="70" r={radius}
            fill="none" stroke={segment.color} strokeWidth="20"
            strokeDasharray={dashArray} strokeDashoffset="0"
            transform={`rotate(${rotation} 70 70)`}
            style={{ transition: "stroke-dasharray 0.5s" }}
          />
        )
      })}
      <text x="70" y="66" textAnchor="middle" fontSize="22" fontWeight="700" fill="#1a1a1a">{total}</text>
      <text x="70" y="82" textAnchor="middle" fontSize="11" fill="#666666">total</text>
    </svg>
  )
}

export function StatsCharts({ jobStats }: { jobStats: JobStats }) {
  const jobData = [
    { label: "Completed", value: jobStats.completed, color: "#44bf81" },
    { label: "In Progress", value: jobStats.in_progress, color: "#ff9900" },
    { label: "Booked In", value: jobStats.pending, color: "#f6b727" },
  ]

  return (
    <>
      <div className="g-card" style={{ display: "flex", gap: 24, alignItems: "center" }}>
        <DonutChart data={jobData} />
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 15, marginBottom: 16 }}>Job Statistics</div>
          {jobData.map(d => (
            <div key={d.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ width: 10, height: 10, borderRadius: "50%", background: d.color, flexShrink: 0 }} />
                <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{d.label}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ width: 60, height: 6, background: "var(--g-hover)", borderRadius: 3, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${jobData.reduce((s,x) => s+x.value,0) > 0 ? (d.value/jobData.reduce((s,x)=>s+x.value,0))*100 : 0}%`, background: d.color, borderRadius: 3 }} />
                </div>
                <span style={{ fontWeight: 700, fontSize: 14, fontFamily: "var(--font-heading)", minWidth: 24, textAlign: "right" }}>{d.value}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="g-card" style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 15, marginBottom: 20 }}>Quick Actions</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <a href="/dashboard/jobcards/new" className="g-btn g-btn-primary" style={{ justifyContent: "center" }}>+ New Job Card</a>
          <a href="/dashboard/customers/new" className="g-btn g-btn-outline" style={{ justifyContent: "center" }}>+ Add Customer</a>
          <a href="/dashboard/vehicles/new" className="g-btn g-btn-outline" style={{ justifyContent: "center" }}>+ Register Vehicle</a>
          <a href="/dashboard/invoices" className="g-btn g-btn-ghost" style={{ justifyContent: "center" }}>View Invoices →</a>
        </div>
      </div>
    </>
  )
}
