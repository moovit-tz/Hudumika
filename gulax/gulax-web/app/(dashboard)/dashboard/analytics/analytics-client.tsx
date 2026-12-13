"use client"

/**
 * Analytics (/dashboard/analytics): one card filling the screen, no scrolling.
 * Period (3 / 6 / 12 months) · figures · four tabs of panels:
 *   Overview   — money in by month (workshop payments + store sales), jobs by month, job status
 *   Money      — earnings and cost by line type, money owed by age, invoice status, store sales
 *   Work       — turnaround, busiest weekdays, makes serviced, open work
 *   Rankings   — top services, top parts, top customers, technicians
 * Charts are single-hue (theme accent) with neutral graphite as the only second series; text stays
 * in text colours; every bar has a hover tooltip. Export: one CSV of every table, or print / PDF
 * (all four tabs).
 */

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  Banknote, CalendarRange, CircleDollarSign, Clock, Download, FileSpreadsheet, Gauge, Printer,
  Receipt, TrendingDown, TrendingUp, Users, Wrench,
} from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import type { DeepAnalytics } from "@/lib/data/analytics"
import "./analytics.css"

type KPIs = {
  revThis: number; revLast: number; jobsThis: number; jobsLast: number
  completionRate: number; newCustomersThis: number; totalCustomers: number; totalJobs: number; avgJobValue: number
}
type Month = { month: string; revenue: number; jobs: number; invoiced: number }
type Mechanic = { name: string; completed: number; total: number }
type Tab = "overview" | "money" | "work" | "rankings"

const KIND: Record<string, string> = { time: "Labour", material: "Parts", service: "Sublet", expense: "Other" }
const STATUS: Record<string, string> = {
  pending: "Waiting", in_progress: "In progress", awaiting_parts: "Awaiting parts", ready: "Ready",
  completed: "Completed", invoiced: "Invoiced", cancelled: "Cancelled",
}
const BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const
const BUCKET_LABEL: Record<string, string> = { current: "Not yet due", "1-30": "1–30 days late", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days" }
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym} ${ym.slice(2, 4)}`
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

function change(now: number, prev: number) {
  if (prev === 0) return now > 0 ? { text: "new this month", up: true } : null
  const d = ((now - prev) / prev) * 100
  return { text: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(0)}% vs last month`, up: d >= 0 }
}
function hours(h: number | null | undefined) {
  if (h == null) return "—"
  if (h < 24) return `${Math.round(h)} h`
  const d = h / 24
  return `${d < 10 ? d.toFixed(1) : Math.round(d)} days`
}
const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)

/* ── Small chart pieces (SVG / HTML, theme colours only) ─────────────────── */

/** Vertical bars, optionally two stacked series (accent + graphite), with a hover tooltip. */
function Columns({ data, money, legend }: {
  data: { label: string; a: number; b?: number; tip: string }[]
  money?: (n: number) => string
  legend?: [string, string]
}) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...data.map(d => d.a + (d.b ?? 0)))
  const fmt = money ?? ((n: number) => n.toLocaleString("en-GB"))
  return (
    <div className="anx-cols-wrap">
      {legend && (
        <div className="anx-legend" aria-hidden="true">
          <span><i className="is-a" />{legend[0]}</span><span><i className="is-b" />{legend[1]}</span>
        </div>
      )}
      <div className="anx-cols" role="img" aria-label={data.map(d => d.tip).join("; ")}>
        <div className="anx-grid" aria-hidden="true"><span>{fmt(max)}</span><span>{fmt(max / 2)}</span><span>0</span></div>
        {data.map((d, i) => (
          <div key={d.label} className={`anx-col${hover === i ? " is-hover" : ""}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="anx-col-bar">
              {d.b ? <i className="is-b" style={{ height: `${(d.b / max) * 100}%` }} /> : null}
              <i className="is-a" style={{ height: `${(d.a / max) * 100}%` }} />
            </div>
            <span className="anx-col-label">{d.label}</span>
            {hover === i && <span className="anx-tip">{d.tip}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Horizontal bars with the value at the end, for rankings and breakdowns. */
function Bars({ rows, empty }: { rows: { label: string; value: number; display: string; sub?: string; href?: string }[]; empty: string }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  if (rows.length === 0) return <div className="anx-none">{empty}</div>
  return (
    <div className="anx-bars">
      {rows.map(r => {
        const label = r.href ? <Link href={r.href}>{r.label}</Link> : r.label
        return (
          <div key={r.label} className="anx-bar-row" title={`${r.label}: ${r.display}${r.sub ? ` · ${r.sub}` : ""}`}>
            <div className="anx-bar-top"><span className="anx-bar-label">{label}</span><span className="anx-bar-val">{r.display}</span></div>
            <div className="anx-bar-track"><i style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></div>
            {r.sub && <small>{r.sub}</small>}
          </div>
        )
      })}
    </div>
  )
}

function Panel({ title, sub, children, action, className = "" }: { title: string; sub?: string; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <section className={`anx-panel ${className}`} aria-label={title}>
      <div className="anx-panel-head">
        <div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
        {action}
      </div>
      <div className="anx-panel-body">{children}</div>
    </section>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export function AnalyticsClient({ months, periods, workshop, kpis, monthly, statusCounts, mechanics, invoiceStats, invoiceCount, isEmpty, deep, currency }: {
  months: number; periods: number[]; workshop: string
  kpis: KPIs; monthly: Month[]; statusCounts: Record<string, number>; mechanics: Mechanic[]
  invoiceStats: Record<string, number>; invoiceCount: number; isEmpty: boolean
  deep: DeepAnalytics | null; currency: string
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>("overview")
  const money = (n: number) => formatCurrency(n, currency)
  const short = (n: number) => {
    const a = Math.abs(n)
    if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`
    if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`
    if (a >= 1e3) return `${Math.round(n / 1e3)}K`
    return String(Math.round(n))
  }

  const d = deep
  const storeByMonth = useMemo(() => new Map((d?.store ?? []).map(s => [s.month, s])), [d])
  const series = monthly.map(m => ({ ...m, store: storeByMonth.get(m.month)?.revenue ?? 0, orders: storeByMonth.get(m.month)?.orders ?? 0 }))
  const periodIn = series.reduce((s, m) => s + m.revenue + m.store, 0)
  const workshopIn = series.reduce((s, m) => s + m.revenue, 0)
  const storeIn = series.reduce((s, m) => s + m.store, 0)
  const billed = (d?.mix ?? []).reduce((s, x) => s + x.billed, 0)
  const cost = (d?.mix ?? []).reduce((s, x) => s + x.cost, 0)
  const gm = pctOf(billed - cost, billed)
  const owed = (d?.receivables ?? []).reduce((s, r) => s + r.owed, 0)
  const late = (d?.receivables ?? []).filter(r => r.bucket !== "current").reduce((s, r) => s + r.owed, 0)
  const rev = change(kpis.revThis, kpis.revLast)
  const jobs = change(kpis.jobsThis, kpis.jobsLast)
  const t = d?.turnaround

  function exportCsv() {
    const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const out: (string | number)[][] = []
    const section = (title: string, head: string[], rows: (string | number | null)[][]) => {
      out.push([title]); out.push(head); rows.forEach(r => out.push(r.map(v => v ?? ""))); out.push([])
    }
    out.push([`${workshop} analytics`, `Last ${months} months`, `Exported ${new Date().toLocaleString("en-GB")}`, `Currency ${currency}`]); out.push([])
    section("Headline figures", ["Measure", "Value"], [
      ["Money in (workshop payments + store sales)", periodIn], ["Workshop payments", workshopIn], ["Store sales", storeIn],
      ["Revenue this month", kpis.revThis], ["Revenue last month", kpis.revLast], ["Jobs this month", kpis.jobsThis], ["Jobs last month", kpis.jobsLast],
      ["Average invoice", kpis.avgJobValue], ["Invoices", invoiceCount], ["Completion rate %", kpis.completionRate],
      ["Billed (job lines)", billed], ["Cost (job lines)", cost], ["Gross margin %", gm], ["Owed to you", owed], ["Owed and past due", late],
      ["Customers", kpis.totalCustomers], ["New customers this month", kpis.newCustomersThis],
    ])
    section("By month", ["Month", "Workshop payments", "Store sales", "Store orders", "Jobs received", "Invoices raised"],
      series.map(m => [m.month, m.revenue, m.store, m.orders, m.jobs, m.invoiced]))
    section("Earnings by line type", ["Type", "Billed", "Cost", "Margin", "Margin %", "Lines"],
      (d?.mix ?? []).map(x => [KIND[x.kind] ?? x.kind, x.billed, x.cost, x.billed - x.cost, pctOf(x.billed - x.cost, x.billed), x.lines]))
    section("Money owed by age", ["Age", "Owed", "Invoices"], BUCKETS.map(b => { const r = d?.receivables.find(x => x.bucket === b); return [BUCKET_LABEL[b], r?.owed ?? 0, r?.invoices ?? 0] }))
    section("Invoice status", ["Status", "Invoices"], Object.entries(invoiceStats).map(([k, v]) => [cap(k), v]))
    section("Job status", ["Status", "Jobs"], Object.entries(statusCounts).map(([k, v]) => [STATUS[k] ?? cap(k), v]))
    section("Turnaround", ["Measure", "Hours"], [["Jobs finished", t?.done ?? 0], ["Average", t?.avg_h ?? null], ["Median", t?.median_h ?? null], ["Slowest 10% take at least", t?.p90_h ?? null], ["Open jobs", t?.open ?? 0], ["Open jobs, average age", t?.open_avg_age_h ?? null]])
    section("Jobs by weekday", ["Day", "Jobs"], DOW.map((n, i) => [n, d?.weekdays.find(w => w.dow === i + 1)?.jobs ?? 0]))
    section("Makes serviced", ["Make", "Jobs"], (d?.makes ?? []).map(m => [m.make, m.jobs]))
    section("Top services", ["Service", "Billed", "Cost", "Times"], (d?.services ?? []).map(s => [s.name, s.billed, s.cost, s.times]))
    section("Top parts", ["Part", "Billed", "Cost", "Quantity"], (d?.parts ?? []).map(p => [p.name, p.billed, p.cost, p.qty]))
    section("Top customers", ["Customer", "Billed", "Jobs"], (d?.customers ?? []).map(c => [c.name, c.billed, c.jobs]))
    section("Technicians", ["Technician", "Billed", "Jobs", "Finished", "Average turnaround (hours)"],
      d?.technicians.length ? d.technicians.map(x => [x.name ?? "Unnamed", x.billed, x.jobs, x.done, x.avg_h]) : mechanics.map(m => [m.name, "", m.total, m.completed, ""]))
    const csv = "﻿" + out.map(r => r.map(esc).join(",")).join("\r\n")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url; a.download = `analytics-${months}m-${new Date().toISOString().slice(0, 10)}.csv`
    a.click(); URL.revokeObjectURL(url)
  }

  const TABS: { v: Tab; l: string }[] = [
    { v: "overview", l: "Overview" }, { v: "money", l: "Money" }, { v: "work", l: "Work" }, { v: "rankings", l: "Rankings" },
  ]
  const jobStatusRows = Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: STATUS[k] ?? cap(k), value: v, display: String(v) }))
  const invoiceRows = Object.entries(invoiceStats).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: cap(k), value: v, display: `${v} invoice${v === 1 ? "" : "s"}` }))
  const weekMax = Math.max(0, ...(d?.weekdays ?? []).map(w => w.jobs))
  const busiest = (d?.weekdays ?? []).find(w => w.jobs === weekMax && weekMax > 0)

  return (
    <section className="g-card anx anx-print-root" aria-label="Analytics">
      <div className="anx-print-head" aria-hidden="true"><strong>{workshop}</strong> · Analytics · last {months} months · {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</div>

      <div className="anx-top">
        <div className="anx-seg" role="radiogroup" aria-label="Period">
          {periods.map(p => (
            <button key={p} type="button" role="radio" aria-checked={months === p} className={months === p ? "is-on" : ""} onClick={() => router.push(`/dashboard/analytics?months=${p}`)}>
              <CalendarRange size={13} aria-hidden="true" /> {p} months
            </button>
          ))}
        </div>
        <div className="anx-tabs" role="tablist" aria-label="Analysis">
          {TABS.map(x => <button key={x.v} type="button" role="tab" aria-selected={tab === x.v} className={tab === x.v ? "is-on" : ""} onClick={() => setTab(x.v)}>{x.l}</button>)}
        </div>
        <div className="anx-exports">
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={exportCsv}><FileSpreadsheet size={14} /> Export CSV</button>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => window.print()}><Printer size={14} /> Print / PDF</button>
        </div>
      </div>

      <div className="anx-stats">
        <div className="anx-stat"><span className="anx-stat-ic"><Banknote size={16} /></span>
          <span><strong>{money(periodIn)}</strong><small>Money in · {months} months{storeIn ? ` · ${money(storeIn)} from the store` : ""}</small></span></div>
        <div className="anx-stat"><span className="anx-stat-ic">{rev?.up === false ? <TrendingDown size={16} /> : <TrendingUp size={16} />}</span>
          <span><strong>{money(kpis.revThis)}</strong><small className={rev?.up === false ? "is-down" : ""}>This month{rev ? ` · ${rev.text}` : ""}</small></span></div>
        <div className="anx-stat"><span className="anx-stat-ic"><Wrench size={16} /></span>
          <span><strong>{kpis.jobsThis} job{kpis.jobsThis === 1 ? "" : "s"}</strong><small className={jobs?.up === false ? "is-down" : ""}>This month{jobs ? ` · ${jobs.text}` : ""}</small></span></div>
        <div className="anx-stat"><span className="anx-stat-ic"><CircleDollarSign size={16} /></span>
          <span><strong>{gm != null ? `${gm}%` : "—"}</strong><small>Gross margin on job lines</small></span></div>
        <button type="button" className={`anx-stat${late > 0 ? " is-warn" : ""}`} onClick={() => setTab("money")}>
          <span className="anx-stat-ic"><Receipt size={16} /></span>
          <span><strong>{money(owed)}</strong><small>Owed to you{late > 0 ? ` · ${money(late)} past due` : ""}</small></span></button>
        <button type="button" className="anx-stat" onClick={() => setTab("work")}>
          <span className="anx-stat-ic"><Clock size={16} /></span>
          <span><strong>{hours(t?.median_h)}</strong><small>Typical job turnaround</small></span></button>
      </div>

      {isEmpty && <div className="anx-note">No job cards or invoices yet. These fill in from your real work as soon as there is some.</div>}
      {!d && <div className="anx-note">The in-depth figures couldn&apos;t be loaded, so only the headline numbers are shown.</div>}

      <div className="anx-body">
        {/* Overview */}
        <div className={`anx-grid-3${tab === "overview" ? "" : " anx-hide"}`} role="tabpanel" aria-label="Overview">
          <Panel title="Money in by month" sub="Workshop payments received and store sales" className="span-2">
            <Columns money={short} legend={["Workshop payments", "Store sales"]}
              data={series.map(m => ({ label: monthLabel(m.month), a: m.revenue, b: m.store, tip: `${monthLabel(m.month)}: workshop ${money(m.revenue)} · store ${money(m.store)}` }))} />
          </Panel>
          <Panel title="Job status" sub={`${kpis.totalJobs} jobs · ${kpis.completionRate}% finished`}>
            <Bars rows={jobStatusRows} empty="No jobs yet." />
          </Panel>
          <Panel title="Jobs received by month" className="span-2">
            <Columns data={series.map(m => ({ label: monthLabel(m.month), a: m.jobs, tip: `${monthLabel(m.month)}: ${m.jobs} job${m.jobs === 1 ? "" : "s"} received, ${m.invoiced} invoiced` }))} />
          </Panel>
          <Panel title="Customers" sub={`${kpis.totalCustomers} in total`}>
            <div className="anx-kv">
              <div><span>New this month</span><strong>{kpis.newCustomersThis}</strong></div>
              <div><span>Average invoice</span><strong>{money(kpis.avgJobValue)}</strong></div>
              <div><span>Invoices raised</span><strong>{invoiceCount}</strong></div>
              <div><span>Biggest customer</span><strong>{d?.customers[0]?.name ?? "—"}</strong></div>
            </div>
          </Panel>
        </div>

        {/* Money */}
        <div className={`anx-grid-3${tab === "money" ? "" : " anx-hide"}`} role="tabpanel" aria-label="Money">
          <Panel title="Earnings by line type" sub={`Billed on job cards · ${money(billed)} billed, ${money(cost)} cost`} className="span-2">
            {(d?.mix.length ?? 0) === 0 ? <div className="anx-none">No billed job lines in this period.</div> : (
              <table className="anx-table">
                <thead><tr><th>Type</th><th className="num">Billed</th><th className="num">Cost</th><th className="num">Margin</th><th className="anx-share">Share of billing</th></tr></thead>
                <tbody>
                  {d!.mix.map(x => {
                    const m = pctOf(x.billed - x.cost, x.billed)
                    return (
                      <tr key={x.kind}>
                        <td><strong>{KIND[x.kind] ?? cap(x.kind)}</strong><small>{x.lines} line{x.lines === 1 ? "" : "s"}</small></td>
                        <td className="num">{money(x.billed)}</td>
                        <td className="num">{x.cost ? money(x.cost) : <span className="anx-muted">not recorded</span>}</td>
                        <td className="num">{m != null ? `${m}%` : "—"}</td>
                        <td className="anx-share"><div className="anx-bar-track"><i style={{ width: `${pctOf(x.billed, billed) ?? 0}%` }} /></div><small>{pctOf(x.billed, billed)}%</small></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {(d?.mix ?? []).some(x => x.kind === "time" && x.cost === 0) && <p className="anx-foot">Labour has no cost recorded, so its margin shows as 100%. Set technician cost rates to see the true margin.</p>}
          </Panel>
          <Panel title="Money owed, by age" sub={`${money(owed)} on unpaid workshop invoices`}>
            <Bars empty="Nothing owed. Every workshop invoice is paid."
              rows={owed === 0 ? [] : BUCKETS.map(b => { const r = d?.receivables.find(x => x.bucket === b); return { label: BUCKET_LABEL[b], value: r?.owed ?? 0, display: money(r?.owed ?? 0), sub: r ? `${r.invoices} invoice${r.invoices === 1 ? "" : "s"}` : undefined } })} />
          </Panel>
          <Panel title="Store sales by month" sub={`${money(storeIn)} · ${series.reduce((s, m) => s + m.orders, 0)} orders`} className="span-2">
            <Columns money={short} data={series.map(m => ({ label: monthLabel(m.month), a: m.store, tip: `${monthLabel(m.month)}: ${money(m.store)} from ${m.orders} order${m.orders === 1 ? "" : "s"}` }))} />
          </Panel>
          <Panel title="Invoice status" sub="Workshop invoices in FinOps">
            <Bars rows={invoiceRows} empty="No workshop invoices yet." />
          </Panel>
        </div>

        {/* Work */}
        <div className={`anx-grid-3${tab === "work" ? "" : " anx-hide"}`} role="tabpanel" aria-label="Work">
          <Panel title="How long jobs take" sub={`${t?.done ?? 0} finished in the period`}>
            <div className="anx-kv">
              <div><span>Typical (median)</span><strong>{hours(t?.median_h)}</strong></div>
              <div><span>Average</span><strong>{hours(t?.avg_h)}</strong></div>
              <div><span>Slowest 10% take</span><strong>{t?.p90_h != null ? `${hours(t.p90_h)} or more` : "—"}</strong></div>
              <div><span>Open jobs now</span><strong>{t?.open ?? 0}</strong></div>
              <div><span>Open for, on average</span><strong>{hours(t?.open_avg_age_h)}</strong></div>
            </div>
          </Panel>
          <Panel title="Busiest days" sub={busiest ? `Most jobs arrive on ${DOW[busiest.dow - 1]}` : "Jobs received by weekday"} className="span-2">
            <Columns data={DOW.map((n, i) => { const j = d?.weekdays.find(w => w.dow === i + 1)?.jobs ?? 0; return { label: n, a: j, tip: `${n}: ${j} job${j === 1 ? "" : "s"}` } })} />
          </Panel>
          <Panel title="Makes serviced" sub="Jobs received in the period">
            <Bars empty="No jobs in this period." rows={(d?.makes ?? []).slice(0, 7).map(m => ({ label: m.make, value: m.jobs, display: `${m.jobs} job${m.jobs === 1 ? "" : "s"}` }))} />
          </Panel>
          <Panel title="Job status now" className="span-2">
            <Bars rows={jobStatusRows} empty="No jobs yet." />
          </Panel>
        </div>

        {/* Rankings */}
        <div className={`anx-grid-4${tab === "rankings" ? "" : " anx-hide"}`} role="tabpanel" aria-label="Rankings">
          <Panel title="Top services" sub="By amount billed">
            <Bars empty="No services billed in this period." rows={(d?.services ?? []).slice(0, 7).map(s => ({ label: s.name, value: s.billed, display: short(s.billed), sub: `${s.times}×` }))} />
          </Panel>
          <Panel title="Top parts" sub="By amount billed">
            <Bars empty="No parts billed in this period." rows={(d?.parts ?? []).slice(0, 7).map(p => ({ label: p.name, value: p.billed, display: short(p.billed), sub: `${p.qty} fitted${p.cost ? ` · ${pctOf(p.billed - p.cost, p.billed)}% margin` : ""}` }))} />
          </Panel>
          <Panel title="Top customers" sub="By amount billed">
            <Bars empty="No billed work in this period." rows={(d?.customers ?? []).slice(0, 7).map(c => ({ label: c.name, value: c.billed, display: short(c.billed), sub: `${c.jobs} job${c.jobs === 1 ? "" : "s"}`, href: `/dashboard/customers/${c.id}` }))} />
          </Panel>
          <Panel title="Technicians" sub="Billed on their jobs">
            {d?.technicians.length ? (
              <Bars empty="" rows={d.technicians.slice(0, 7).map(x => ({ label: x.name ?? "Unnamed", value: x.billed, display: short(x.billed), sub: `${x.done}/${x.jobs} finished${x.avg_h != null ? ` · ${hours(x.avg_h)} each` : ""}` }))} />
            ) : mechanics.length ? (
              <Bars empty="" rows={mechanics.slice(0, 7).map(m => ({ label: m.name, value: m.completed, display: `${m.completed}/${m.total}`, sub: "jobs finished" }))} />
            ) : (
              <div className="anx-none"><Users size={22} aria-hidden="true" /> No technician is assigned to a job yet. Assign them on the job card to see who does what.</div>
            )}
          </Panel>
        </div>
      </div>

      <footer className="anx-foot-bar">
        <span><Gauge size={13} aria-hidden="true" /> Real records only: job cards, FinOps invoices and payments, store orders. Last {months} months, Dar es Salaam time.</span>
        <button type="button" className="anx-link" onClick={exportCsv}><Download size={13} /> CSV</button>
      </footer>
    </section>
  )
}
