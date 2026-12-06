"use client"

import { useState } from "react"
import { Header } from "@/components/layout/header"
import { Fuel, TrendingUp, AlertTriangle, DollarSign, ShieldCheck } from "lucide-react"

export default function LifetimeTcoAndFuelPage() {
  const [baseRate, setBaseRate] = useState(10.0)
  const [currRate, setCurrRate] = useState(12.5)
  const [distanceKm, setDistanceKm] = useState(4000)
  const [fuelPrice, setFuelPrice] = useState(3200)
  const [incompleteFills, setIncompleteFills] = useState(0)

  const changePct = baseRate > 0 ? Number((((currRate - baseRate) / baseRate) * 100).toFixed(1)) : 0
  const baselineLitres = (baseRate * distanceKm) / 100
  const currentLitres = (currRate * distanceKm) / 100
  const excessLitres = Number(Math.max(0, currentLitres - baselineLitres).toFixed(1))
  const excessCost = Math.round(excessLitres * fuelPrice)
  const confidence = incompleteFills === 0 ? "High (Full-Tank Verified)" : incompleteFills === 1 ? "Medium (1 Partial Fill)" : "Low (Multiple Incomplete Fills)"

  const tcoRows = [
    { category: "Acquisition (Capital)", amount: 118000000, excluded: false, note: "2021 Purchase Invoice" },
    { category: "Fuel & Lubricants", amount: 34200000, excluded: false, note: "42 Verified Receipts & Card Feeds" },
    { category: "Parts, Tyres & Workshop Labour", amount: 18950000, excluded: false, note: "14 Closed Job Cards" },
    { category: "Insurance, Licences & Finance Interest", amount: 12400000, excluded: false, note: "Policies + Interest only" },
    { category: "Warranty & Insurance Recoveries", amount: -3850000, excluded: false, note: "Credit Notes Applied" },
    { category: "Refundable Security Deposits", amount: 4500000, excluded: true, note: "Excluded from Lifetime TCO (Cash Upfront)" },
    { category: "Loan Principal Repayments", amount: 42000000, excluded: true, note: "Excluded from Lifetime TCO (Already in Acquisition)" },
  ]

  const netTco = tcoRows.filter((r) => !r.excluded).reduce((s, r) => s + r.amount, 0)
  const excludedCash = tcoRows.filter((r) => r.excluded).reduce((s, r) => s + r.amount, 0)
  const matchedKm = 124000
  const costPerKm = Math.round(netTco / matchedKm)

  return (
    <>
      <Header title="Lifetime Cost & Fuel Intelligence" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">Lifetime TCO &amp; <span className="jc-page-title-accent">Fuel Analytics</span>.</h1>
            <p className="jc-page-sub">Matched-period L/100km &amp; L/kWh efficiency · Deterioration detection · Deposit &amp; principal-safe TCO reconciliation</p>
          </div>
        </div>

        <div className="bld-kpi-grid">
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Net Lifetime TCO</span><DollarSign size={15} /></div><div className="bld-kpi-val">TZS {(netTco / 1_000_000).toFixed(1)}M</div><div className="bld-kpi-foot"><span>TZS {costPerKm.toLocaleString()} / km matched</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Excluded Cashflows</span><ShieldCheck size={15} /></div><div className="bld-kpi-val">TZS {(excludedCash / 1_000_000).toFixed(1)}M</div><div className="bld-kpi-foot"><span>Deposits &amp; loan principal excluded</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Fuel Consumption Shift</span><Fuel size={15} /></div><div className="bld-kpi-val" style={{ color: changePct >= 10 ? "#b45309" : undefined }}>{changePct > 0 ? `+${changePct}%` : `${changePct}%`}</div><div className="bld-kpi-foot"><span>{baseRate.toFixed(1)} → {currRate.toFixed(1)} L/100km</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Excess Fuel Burn</span><TrendingUp size={15} /></div><div className="bld-kpi-val">{excessLitres} L</div><div className="bld-kpi-foot"><span>TZS {excessCost.toLocaleString()} extra cost</span></div></div>
        </div>

        {/* Interactive Fuel Deterioration & Confidence Panel */}
        <div className="g-card" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 17 }}>Fuel Consumption &amp; Deterioration Comparator</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12, marginBottom: 14 }}>
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>Baseline (L/100km)</label>
              <input type="number" step="0.5" className="g-input" value={baseRate} onChange={(e) => setBaseRate(Number(e.target.value) || 0)} style={{ height: 42, width: "100%" }} />
            </div>
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>Current (L/100km)</label>
              <input type="number" step="0.5" className="g-input" value={currRate} onChange={(e) => setCurrRate(Number(e.target.value) || 0)} style={{ height: 42, width: "100%" }} />
            </div>
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>Comparable Distance (km)</label>
              <input type="number" step="500" className="g-input" value={distanceKm} onChange={(e) => setDistanceKm(Number(e.target.value) || 0)} style={{ height: 42, width: "100%" }} />
            </div>
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>Incomplete Fills in Period</label>
              <input type="number" min={0} max={10} className="g-input" value={incompleteFills} onChange={(e) => setIncompleteFills(Number(e.target.value) || 0)} style={{ height: 42, width: "100%" }} />
            </div>
          </div>

          <div className="g-demo-banner">
            <span>
              <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
              <strong>Observed Deterioration (Not Yet Confirmed Diagnosis):</strong> {changePct}% rise ({baseRate.toFixed(1)} → {currRate.toFixed(1)} L/100km) = <strong>{excessLitres} excess litres</strong> (TZS {excessCost.toLocaleString()}) over {distanceKm.toLocaleString()} km · Confidence: <strong>{confidence}</strong>.
            </span>
          </div>
        </div>

        {/* Lifetime Ownership Cost Reconciliation Table */}
        <div className="g-card" style={{ padding: 20 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 17 }}>Asset Lifetime Ownership Cost Reconciliation</h2>
          <div className="g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Cost Category</th><th>TCO Treatment</th><th>Amount (TZS)</th><th>Audit Trail / Basis</th></tr></thead>
              <tbody>
                {tcoRows.map((r) => (
                  <tr key={r.category}>
                    <td style={{ fontWeight: 600 }}>{r.category}</td>
                    <td>
                      <span className={`g-badge ${r.excluded ? "g-badge-gray" : "g-badge-green"}`}>
                        {r.excluded ? "Excluded (Cashflow Only)" : "Included in Lifetime TCO"}
                      </span>
                    </td>
                    <td className="g-mono" style={{ fontWeight: 700 }}>{r.amount.toLocaleString()}</td>
                    <td style={{ fontSize: 12.5, color: "var(--g-text-muted)" }}>{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </>
  )
}
