"use client"

import { useState } from "react"
import { formatCurrency } from "@/lib/utils"

type KPIs = {
  revThis: number; revLast: number
  jobsThis: number; jobsLast: number
  completionRate: number; newCustomersThis: number
  totalCustomers: number; totalJobs: number; avgJobValue: number
}
type MonthRevenue = { month: string; total: number }
type Mechanic = { name: string; completed: number; total: number }

function pct(now: number, prev: number) {
  if (prev === 0) return now > 0 ? "+100%" : "—"
  const d = ((now - prev) / prev) * 100
  return (d >= 0 ? "+" : "") + d.toFixed(1) + "%"
}
function pctColor(now: number, prev: number) {
  if (prev === 0) return now > 0 ? "#16a34a" : "#6b7280"
  return now >= prev ? "#16a34a" : "#dc2626"
}

function KPICard({ title, value, sub, trend, trendColor, icon, iconBg }: {
  title: string; value: string; sub?: string
  trend?: string; trendColor?: string
  icon: string; iconBg: string
}) {
  return (
    <div className="g-card" style={{ padding: "22px 24px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <div className="g-stat-label">{title}</div>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1, marginBottom: 6 }}>{value}</div>
          {trend && <div style={{ fontSize: 12, color: trendColor }}>{trend} vs last month</div>}
          {sub && <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{sub}</div>}
        </div>
        <div className="g-icon-box" style={{ background: iconBg }}>
          <i className={`ki-outline ${icon} fs-4`} style={{ color: "white" }} />
        </div>
      </div>
    </div>
  )
}

function LineChart({ data, currency }: { data: MonthRevenue[]; currency: string }) {
  const max = Math.max(...data.map(d => d.total), 1)
  const W = 600; const H = 160; const PAD = 40
  const pts = data.map((d, i) => ({
    x: PAD + (i / (data.length - 1)) * (W - PAD * 2),
    y: H - PAD - (d.total / max) * (H - PAD * 2),
    ...d,
  }))
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ")
  const area = `${path} L ${pts[pts.length - 1].x} ${H - PAD} L ${pts[0].x} ${H - PAD} Z`
  const [hovered, setHovered] = useState<number | null>(null)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
      {/* Gridlines */}
      {[0, 0.25, 0.5, 0.75, 1].map(t => {
        const y = H - PAD - t * (H - PAD * 2)
        return (
          <g key={t}>
            <line x1={PAD} y1={y} x2={W - PAD} y2={y} stroke="rgba(0,0,0,0.06)" strokeWidth={1} />
            <text x={PAD - 6} y={y + 4} textAnchor="end" fontSize={10} fill="#a39b88">
              {formatCurrency(max * t, currency).replace(currency, "").trim()}
            </text>
          </g>
        )
      })}
      {/* Area fill */}
      <path d={area} fill="rgba(9,113,254,0.07)" />
      {/* Line */}
      <path d={path} fill="none" stroke="#ff9900" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {/* Points */}
      {pts.map((p, i) => (
        <g key={i}
          onMouseEnter={() => setHovered(i)}
          onMouseLeave={() => setHovered(null)}
          style={{ cursor: "pointer" }}
        >
          <circle cx={p.x} cy={p.y} r={hovered === i ? 6 : 4} fill={hovered === i ? "#0558cc" : "#0971FE"} stroke="white" strokeWidth={2} />
          <text x={p.x} y={H - 8} textAnchor="middle" fontSize={10} fill="#a39b88">{p.month}</text>
          {hovered === i && (
            <g>
              <rect x={p.x - 44} y={p.y - 32} width={88} height={24} rx={5} fill="#1b1b29" />
              <text x={p.x} y={p.y - 16} textAnchor="middle" fontSize={11} fontWeight="700" fill="white">
                {formatCurrency(p.total, currency)}
              </text>
            </g>
          )}
        </g>
      ))}
    </svg>
  )
}

function DonutChart({ data, size = 120 }: { data: { label: string; value: number; color: string }[]; size?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1
  const r = 45; const c = size / 2; const circ = 2 * Math.PI * r
  let offset = 0
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={c} cy={c} r={r} fill="none" stroke="#ece4d4" strokeWidth={14} />
      {data.map((d, i) => {
        const dash = (d.value / total) * circ
        const gap = circ - dash
        const seg = (
          <circle key={i} cx={c} cy={c} r={r} fill="none"
            stroke={d.color} strokeWidth={14}
            strokeDasharray={`${dash} ${gap}`}
            strokeDashoffset={-offset}
            strokeLinecap="butt"
            transform={`rotate(-90 ${c} ${c})`}
          />
        )
        offset += dash
        return seg
      })}
      <text x={c} y={c + 5} textAnchor="middle" fontSize={16} fontWeight="800" fill="#2a2b25">{total}</text>
    </svg>
  )
}

const STATUS_COLORS: Record<string, string> = {
  pending: "#6b7280", in_progress: "#0971FE", awaiting_parts: "#ea580c",
  ready: "#16a34a", completed: "#7c3aed", invoiced: "#0891b2", cancelled: "#dc2626",
}

export function AnalyticsClient({ kpis, monthlyRevenue, statusCounts, mechanics, invoiceStats, currency }: {
  kpis: KPIs
  monthlyRevenue: MonthRevenue[]
  statusCounts: Record<string, number>
  mechanics: Mechanic[]
  invoiceStats: Record<string, number>
  currency: string
}) {
  const donutData = Object.entries(statusCounts).map(([label, value]) => ({
    label, value, color: STATUS_COLORS[label] ?? "#9ca3af",
  }))

  return (
    <div>
      {/* KPI row */}
      <div className="g-stats-grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", marginBottom: 24 }}>
        <KPICard title="Revenue This Month" value={formatCurrency(kpis.revThis, currency)}
          trend={pct(kpis.revThis, kpis.revLast)} trendColor={pctColor(kpis.revThis, kpis.revLast)}
          icon="ki-dollar" iconBg="#ff9900" />
        <KPICard title="Jobs This Month" value={String(kpis.jobsThis)}
          trend={pct(kpis.jobsThis, kpis.jobsLast)} trendColor={pctColor(kpis.jobsThis, kpis.jobsLast)}
          icon="ki-clipboard" iconBg="#44bf81" />
        <KPICard title="Completion Rate" value={`${kpis.completionRate}%`}
          sub={`${kpis.totalJobs} total jobs`}
          icon="ki-verify" iconBg="#9b7bc4" />
        <KPICard title="Avg Job Value" value={formatCurrency(kpis.avgJobValue, currency)}
          sub={`${kpis.totalCustomers} customers`}
          icon="ki-chart-line-up" iconBg="#ef8a4c" />
      </div>

      {/* Charts row */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 20, marginBottom: 20 }}>
        <div className="g-card">
          <div className="g-card-header">
            <span className="g-card-title">Monthly Revenue</span>
            <span style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Last 6 months</span>
          </div>
          <LineChart data={monthlyRevenue} currency={currency} />
        </div>

        <div className="g-card">
          <div className="g-card-header">
            <span className="g-card-title">Job Status</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
            <DonutChart data={donutData} size={130} />
            <div style={{ width: "100%" }}>
              {donutData.map(d => (
                <div key={d.label} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", fontSize: 12, borderBottom: "1px solid rgba(0,0,0,0.04)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: d.color, display: "inline-block" }} />
                    <span style={{ textTransform: "capitalize", color: "var(--g-text-muted)" }}>{d.label.replace("_", " ")}</span>
                  </div>
                  <span style={{ fontWeight: 700 }}>{d.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom row */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
        {/* Mechanic performance */}
        <div className="g-card">
          <div className="g-card-header">
            <span className="g-card-title">Mechanic Performance</span>
          </div>
          {mechanics.length === 0 ? (
            <div style={{ textAlign: "center", padding: "32px 0", color: "var(--g-text-muted)", fontSize: 13 }}>
              No mechanics assigned to jobs yet
            </div>
          ) : (
            <div>
              {mechanics.map((m, i) => {
                const rate = m.total ? Math.round((m.completed / m.total) * 100) : 0
                return (
                  <div key={m.name} style={{ padding: "12px 0", borderBottom: i < mechanics.length - 1 ? "1px solid rgba(0,0,0,0.05)" : "none" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="g-avatar" style={{ width: 30, height: 30, fontSize: 11 }}>
                          {m.name.split(" ").map(n => n[0]).join("").slice(0, 2)}
                        </div>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</span>
                      </div>
                      <span style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{m.completed}/{m.total} jobs</span>
                    </div>
                    <div style={{ height: 5, background: "var(--g-hover)", borderRadius: 10 }}>
                      <div style={{ height: "100%", width: `${rate}%`, background: rate > 70 ? "#16a34a" : rate > 40 ? "#0971FE" : "#ea580c", borderRadius: 10, transition: "width 0.4s" }} />
                    </div>
                    <div style={{ fontSize: 11, color: "var(--g-text-muted)", marginTop: 3 }}>{rate}% completion rate</div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Invoice breakdown */}
        <div className="g-card">
          <div className="g-card-header">
            <span className="g-card-title">Invoice Status</span>
          </div>
          {Object.entries(invoiceStats).length === 0 ? (
            <div style={{ textAlign: "center", padding: "32px 0", color: "var(--g-text-muted)", fontSize: 13 }}>No invoices yet</div>
          ) : (
            <div>
              {[
                { key: "paid",    label: "Paid",     color: "var(--st-green)", bg: "var(--st-green-bg)" },
                { key: "sent",    label: "Sent",     color: "var(--g-brand-text)", bg: "var(--g-blue-light)" },
                { key: "draft",   label: "Draft",    color: "var(--g-text-muted)", bg: "var(--g-hover)" },
                { key: "overdue", label: "Overdue",  color: "var(--st-red)", bg: "var(--st-red-bg)" },
              ].map(s => {
                const count = invoiceStats[s.key] ?? 0
                if (!count) return null
                const total = Object.values(invoiceStats).reduce((a, b) => a + b, 0)
                const pctVal = total ? Math.round((count / total) * 100) : 0
                return (
                  <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 0", borderBottom: "1px solid rgba(0,0,0,0.05)" }}>
                    <div style={{ width: 40, height: 40, borderRadius: 10, background: s.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <span style={{ fontSize: 16, fontWeight: 800, color: s.color }}>{count}</span>
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                        <span>{s.label}</span>
                        <span style={{ color: s.color }}>{pctVal}%</span>
                      </div>
                      <div style={{ height: 4, background: "var(--g-hover)", borderRadius: 10 }}>
                        <div style={{ height: "100%", width: `${pctVal}%`, background: s.color, borderRadius: 10 }} />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
