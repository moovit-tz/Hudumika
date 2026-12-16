import Link from "next/link"
import { TrendingUp } from "lucide-react"
import { Header } from "@/components/layout/header"
import { fleetTco, ASSET_CLASSES, METER_LABEL } from "@/lib/data/assets"
import { activeIndustry } from "@/lib/data/industry"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Running costs & fuel",
  description: "Lifetime running costs, cost per km or hour, and fuel use across your fleet and equipment.",
  index: false,
})

export default async function TcoReportPage({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  const sp = await searchParams
  const { currency, rows } = await fleetTco({ asset_class: sp.class || undefined, industry: await activeIndustry() })
  const money = (n: number) => formatCurrency(n, currency)
  const sorted = [...rows].sort((a, b) => b.tco.net_tco - a.tco.net_tco)
  const total = rows.reduce((s, r) => s + r.tco.net_tco, 0)
  const flagged = rows.filter(r => r.fuel.status === "deterioration_observed")
  const classLabel = Object.fromEntries(ASSET_CLASSES)

  return (
    <>
      <Header title="Running costs & fuel" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h2 className="jc-page-title">Running costs <span className="jc-page-title-accent">&amp; fuel</span></h2>
            <p className="jc-page-sub">Lifetime cost per asset: recorded costs, fuel fills and invoices for its workshop vehicle (net of VAT), less recoveries and disposal proceeds. Deposits and loan principal are not costs. Per-unit cost uses only the use since the asset was taken on.</p>
          </div>
          <div className="jc-page-actions">
            <form action="/dashboard/reports/tco" style={{ display: "flex", gap: 8 }}>
              <select name="class" className="g-select" defaultValue={sp.class ?? ""} aria-label="Asset class"><option value="">All classes</option>{ASSET_CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <button type="submit" className="g-btn g-btn-outline">Show</button>
            </form>
          </div>
        </div></div>

        {rows.length === 0 ? (
          <div className="g-card g-empty">
            <span className="g-empty-icon"><TrendingUp size={22} /></span>
            <div className="g-empty-title">No assets to report on</div>
            <p className="g-empty-desc">Add equipment and log its fuel and costs; this report adds them up.</p>
            <Link href="/dashboard/assets" className="g-btn g-btn-primary">Fleet &amp; Equipment</Link>
          </div>
        ) : <>
          <div className="bld-kpi-grid" style={{ marginBottom: 16 }}>
            <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Fleet lifetime cost (net)</span></div><div className="bld-kpi-val">{money(total)}</div><div className="bld-kpi-foot"><span>{rows.length} asset{rows.length === 1 ? "" : "s"}</span></div></div>
            <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Fuel use rising</span></div><div className="bld-kpi-val">{flagged.length}</div><div className="bld-kpi-foot"><span>10%+ more per km/hour in the last 90 days than the 90 before</span></div></div>
          </div>
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Asset</th><th style={{ textAlign: "right" }}>Net lifetime cost</th><th style={{ textAlign: "right" }}>Use since taken on</th><th style={{ textAlign: "right" }}>Cost per unit</th><th style={{ textAlign: "right" }}>Fuel</th><th>Trend</th></tr></thead>
              <tbody>
                {sorted.map(r => {
                  const unit = METER_LABEL[r.tco.unit] ?? r.tco.unit
                  return (
                    <tr key={r.id}>
                      <td><Link href={`/dashboard/assets/${r.id}`}><strong>{r.name}</strong></Link><div className="g-td-sm"><span className="g-mono">{r.permanent_code}</span> · {classLabel[r.asset_class] ?? r.asset_class}{r.registration ? ` · ${r.registration}` : ""}{r.status === "disposed" ? " · disposed" : ""}</div></td>
                      <td style={{ textAlign: "right" }}>{money(r.tco.net_tco)}</td>
                      <td style={{ textAlign: "right" }} className="g-mono">{r.tco.usage_since_acquisition.toLocaleString("en-GB")} {unit}</td>
                      <td style={{ textAlign: "right" }}>{r.tco.cost_per_unit != null ? `${money(r.tco.cost_per_unit)} / ${unit}` : <span className="g-td-muted">—</span>}</td>
                      <td style={{ textAlign: "right" }} className="g-mono">{r.fuel.rate != null ? `${r.fuel.rate} ${r.fuel.unit}` : "—"}{r.fuel.rate != null && r.fuel.confidence !== "high" && <div className="g-td-sm">{r.fuel.confidence} confidence</div>}</td>
                      <td>{r.fuel.status === "deterioration_observed" ? <span className="g-badge g-badge-red">Up {r.fuel.change_percent}%</span>
                        : r.fuel.status === "normal" ? <span className="g-badge g-badge-green">{r.fuel.change_percent != null && r.fuel.change_percent > 0 ? "+" : ""}{r.fuel.change_percent}%</span>
                        : <span className="g-td-muted">Not enough fills</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>}
      </main>
    </>
  )
}
