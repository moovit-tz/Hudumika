"use client"

import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, PieChart, Pie, Cell, Legend,
  BarChart, Bar,
} from "recharts"
import { formatCurrency } from "@/lib/utils"
import { TrendingUp, CheckCircle2, ClipboardList, Clock } from "lucide-react"

type ChartPt  = { date: string; label: string; revenue: number; jobs: number; intake: number }
type StatusRow = { status: string; count: number }

// Sample data shown when DB has no records yet

const STATUS_META: Record<string, { label: string; color: string }> = {
  in_progress: { label: "In Progress", color: "var(--g-chart-1)" },
  pending:     { label: "Pending",     color: "var(--g-chart-3)" },
  completed:   { label: "Completed",   color: "var(--g-chart-2)" },
  invoiced:    { label: "Invoiced",    color: "var(--g-chart-4)" },
  cancelled:   { label: "Cancelled",   color: "var(--g-chart-5)" },
}

// Custom tooltip for area chart
function AreaTooltip({ active, payload, label, currency }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="gms-tooltip">
      <div className="gms-tooltip-title">{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="gms-tooltip-row">
          <span className="gms-tooltip-dot" style={{ "--dot-bg": p.color } as React.CSSProperties} />
          <span className="gms-tooltip-name">{p.name}</span>
          <span className="gms-tooltip-val">
            {p.dataKey === "revenue" ? formatCurrency(p.value, currency) : p.value}
          </span>
        </div>
      ))}
    </div>
  )
}

// Custom legend for doughnut
function StatusLegend({ data }: { data: StatusRow[] }) {
  return (
    <div className="gms-pie-legend">
      {data.map(d => {
        const meta = STATUS_META[d.status] ?? { label: d.status, color: "var(--g-chart-neutral)" }
        return (
          <div key={d.status} className="gms-pie-legend-item">
            <span className="gms-pie-dot" style={{ "--dot-bg": meta.color } as React.CSSProperties} />
            <span className="gms-pie-legend-label">{meta.label}</span>
            <span className="gms-pie-legend-val">{d.count}</span>
          </div>
        )
      })}
    </div>
  )
}

export default function GmsCharts({
  chartData, jobsByStatus, currency, loading,
}: {
  chartData: ChartPt[]
  jobsByStatus: StatusRow[]
  currency: string
  loading: boolean
}) {
  // Real figures only: an empty workshop shows zeros, never sample numbers.
  const displayData = chartData
  const displayStatus = jobsByStatus

  const totalJobs      = displayStatus.reduce((s, r) => s + Number(r.count), 0)
  const totalRevenue   = displayData.reduce((s, d) => s + d.revenue, 0)
  const totalCompleted = displayData.reduce((s, d) => s + d.jobs, 0)
  const totalIntake    = displayData.reduce((s, d) => s + d.intake, 0)

  // Show last 7 labels for bar chart ticks (avoid crowding)
  const xTicks = displayData
    .filter((_, i) => i % 2 === 0)
    .map(d => d.label)

  return (
    <div className="gms-charts-row">

      {/* ── Area chart: Revenue & Jobs ─────────────────── */}
      <div className="gms-chart-card gms-chart-main">
        <div className="gms-chart-head">
          <div>
            <div className="gms-chart-title">Revenue & Job Activity</div>
            <div className="gms-chart-sub">Last 14 days</div>
          </div>
          <div className="gms-chart-legend-row">
            <span className="gms-cleg gms-cleg-indigo">
              <span className="gms-cleg-dot" />Revenue
            </span>
            <span className="gms-cleg gms-cleg-green">
              <span className="gms-cleg-dot" />Completed
            </span>
            <span className="gms-cleg gms-cleg-amber">
              <span className="gms-cleg-dot" />Intake
            </span>
          </div>
        </div>

        {/* Stat summary strips */}
        <div className="gms-chart-strips">
          <div className="gms-strip gms-strip-indigo">
            <TrendingUp size={16} />
            <span className="gms-strip-label">Total Revenue</span>
            <span className="gms-strip-val">{formatCurrency(totalRevenue, currency)}</span>
          </div>
          <div className="gms-strip gms-strip-green">
            <CheckCircle2 size={16} />
            <span className="gms-strip-label">Jobs Completed</span>
            <span className="gms-strip-val">{totalCompleted}</span>
          </div>
          <div className="gms-strip gms-strip-amber">
            <ClipboardList size={16} />
            <span className="gms-strip-label">Jobs Checked In</span>
            <span className="gms-strip-val">{totalIntake}</span>
          </div>
        </div>

        {!loading && !displayData.some(d => d.revenue > 0 || d.jobs > 0 || d.intake > 0) && <div className="gms-chart-demo-notice">No job cards or payments in this period yet</div>}
        <div className="gms-chart-body">
          {loading ? (
            <div className="gms-chart-skel" />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={displayData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="var(--g-chart-1)" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="var(--g-chart-1)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gJobs" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="var(--g-chart-2)" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="var(--g-chart-2)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gIntake" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="var(--g-chart-3)" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="var(--g-chart-3)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--g-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "var(--g-text-muted)" }}
                  axisLine={false} tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  yAxisId="rev"
                  orientation="left"
                  tick={{ fontSize: 10, fill: "var(--g-text-muted)" }}
                  axisLine={false} tickLine={false}
                  tickFormatter={v => v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)}
                  width={44}
                />
                <YAxis
                  yAxisId="cnt"
                  orientation="right"
                  tick={{ fontSize: 10, fill: "var(--g-text-muted)" }}
                  axisLine={false} tickLine={false}
                  allowDecimals={false}
                  width={28}
                />
                <Tooltip content={<AreaTooltip currency={currency} />} />
                <Area
                  yAxisId="rev" type="monotone" dataKey="revenue"
                  name="Revenue" stroke="var(--g-chart-1)" strokeWidth={2.5}
                  fill="url(#gRevenue)" dot={false} activeDot={{ r: 5, strokeWidth: 0 }}
                />
                <Area
                  yAxisId="cnt" type="monotone" dataKey="jobs"
                  name="Completed" stroke="var(--g-chart-2)" strokeWidth={2.5}
                  fill="url(#gJobs)" dot={false} activeDot={{ r: 5, strokeWidth: 0 }}
                />
                <Area
                  yAxisId="cnt" type="monotone" dataKey="intake"
                  name="Intake" stroke="var(--g-chart-3)" strokeWidth={2}
                  fill="url(#gIntake)" dot={false} activeDot={{ r: 5, strokeWidth: 0 }}
                  strokeDasharray="4 3"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* ── Jobs by status doughnut ──────────────────────── */}
      <div className="gms-chart-card gms-chart-side">
        <div className="gms-chart-head">
          <div>
            <div className="gms-chart-title">Jobs by Status</div>
            <div className="gms-chart-sub">Current snapshot</div>
          </div>
        </div>

        <div className="gms-chart-body">
          {loading ? (
            <div className="gms-chart-skel" />
          ) : totalJobs === 0 ? (
            <div className="gms-chart-empty">
              <Clock size={32} />
              <p>No active jobs</p>
            </div>
          ) : (
            <>
              <div className="gms-donut-wrap">
                <ResponsiveContainer width="100%" height={180}>
                  <PieChart>
                    <Pie
                      data={displayStatus}
                      dataKey="count"
                      nameKey="status"
                      cx="50%" cy="50%"
                      innerRadius={52} outerRadius={80}
                      paddingAngle={3}
                      strokeWidth={0}
                    >
                      {jobsByStatus.map(row => (
                        <Cell
                          key={row.status}
                          fill={STATUS_META[row.status]?.color ?? "var(--g-chart-neutral)"}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v) => [v, ""]}
                      contentStyle={{
                        background: "var(--g-white)", border: "1px solid var(--g-border)",
                        borderRadius: 8, fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                {/* Centre label */}
                <div className="gms-donut-centre">
                  <div className="gms-donut-total">{totalJobs}</div>
                  <div className="gms-donut-label">Total</div>
                </div>
              </div>
              <StatusLegend data={displayStatus} />
            </>
          )}
        </div>
      </div>

      {/* ── Intake bar chart ──────────────────────────────── */}
      <div className="gms-chart-card gms-chart-bar">
        <div className="gms-chart-head">
          <div>
            <div className="gms-chart-title">Daily Job Intake</div>
            <div className="gms-chart-sub">Check-ins per day</div>
          </div>
          <div className="gms-chart-badge gms-badge-amber">{totalIntake} total</div>
        </div>
        <div className="gms-chart-body">
          {loading ? (
            <div className="gms-chart-skel" />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={displayData} barSize={14} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="gBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%"   stopColor="var(--g-chart-1)" stopOpacity={0.9} />
                    <stop offset="100%" stopColor="var(--g-chart-6)" stopOpacity={0.6} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--g-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: "var(--g-text-muted)" }}
                  axisLine={false} tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--g-text-muted)" }}
                  axisLine={false} tickLine={false}
                  allowDecimals={false} width={24}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--g-white)", border: "1px solid var(--g-border)",
                    borderRadius: 8, fontSize: 12,
                  }}
                  formatter={(v) => [v, "Jobs checked in"]}
                  labelStyle={{ fontSize: 11, color: "var(--g-text-muted)" }}
                />
                <Bar dataKey="intake" name="Intake" fill="url(#gBar)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

    </div>
  )
}
