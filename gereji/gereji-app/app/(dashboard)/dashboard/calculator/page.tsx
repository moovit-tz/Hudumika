"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import { Calculator, Lock, AlertTriangle, ShieldAlert, Plus, CheckCircle2 } from "lucide-react"

type QuoteLine = {
  id: string; kind: string; description: string; sku: string; qty: number; unitPrice: number | null; source: string
}

const RECALL_LOTS = [
  { id: "lot-1", shop: "Dar Main Counter (House)", branch: "Dar Main", status: "available", qty: 4, provenance: "verified_genuine", target: "Bin A-04" },
  { id: "lot-2", shop: "Arusha Trade Counter (Independent Seller)", branch: "Arusha", status: "available", qty: 3, provenance: "supplier_declared", target: "Consignment Rack" },
  { id: "lot-3", shop: "Mwanza Transit Van", branch: "In Transit", status: "in_transit", qty: 2, provenance: "verified_genuine", target: "Transfer TRF-881" },
  { id: "lot-4", shop: "Workshop Installation", branch: "Dar Main", status: "installed", qty: 2, provenance: "verified_genuine", target: "Assets: T 482 DQX, STK 8842" },
  { id: "lot-5", shop: "Walk-in Cash Counter", branch: "Dar Main", status: "sold", qty: 1, provenance: "supplier_declared", target: "Anonymous Cash Buyer (Receipt #POS-9104)" },
]

export default function CalculatorAndRecallPage() {
  const params = useSearchParams()
  const initSku = params.get("sku") ?? "TOY-43512-60191"
  const initName = params.get("name") ?? "Ventilated Front Brake Rotor Set (338mm)"
  const initPrice = Number(params.get("price") ?? 340000)

  const [cataloguePrice, setCataloguePrice] = useState(initPrice)
  const [lines, setLines] = useState<QuoteLine[]>([
    { id: "l1", kind: "part", description: initName, sku: initSku, qty: 2, unitPrice: initPrice, source: "Diagram / Catalogue" },
    { id: "l2", kind: "labour", description: "Front Brake Overhaul & Road Test", sku: "LAB-BRK-01", qty: 2.5, unitPrice: 85000, source: "Branch Rate Card" },
    { id: "l3", kind: "wash", description: "Executive Full Detail Wash", sku: "WSH-SUV-01", qty: 1, unitPrice: 35000, source: "Wash Tariff" },
    { id: "l4", kind: "part", description: "Brake Caliper Guide Pin Boot (Price Missing)", sku: "TOY-47775-60040", qty: 1, unitPrice: null, source: "Catalogue (Unpriced)" },
  ])
  const [approvedSnapshot, setApprovedSnapshot] = useState<{ calcNo: string; grandTotal: number; lockedPrice: number } | null>(null)
  const [lots, setLots] = useState(RECALL_LOTS)
  const [recallMsg, setRecallMsg] = useState<string | null>(null)

  const subtotal = lines.reduce((s, l) => s + (l.unitPrice != null ? l.qty * l.unitPrice : 0), 0)
  const vat = Math.round(subtotal * 0.18)
  const grandTotal = subtotal + vat
  const missingCount = lines.filter((l) => l.unitPrice === null).length

  function approveAndLock() {
    setApprovedSnapshot({
      calcNo: `EST-LOCK-${Date.now().toString().slice(-5)}`,
      grandTotal,
      lockedPrice: lines[0].unitPrice ?? 0,
    })
  }

  function simulateCataloguePriceHike() {
    setCataloguePrice((p) => p + 95000)
  }

  function quarantineBatch() {
    setLots((prev) => prev.map((l) => (l.status === "available" || l.status === "in_transit" ? { ...l, status: "quarantined" } : l)))
    setRecallMsg("Batch BATCH-BRK-2026-X9 quarantined across all counters & transit vans; outreach alerts queued for installed assets & anonymous POS receipt #POS-9104.")
  }

  return (
    <>
      <Header title="Quick Cost Calculator & Batch Recalls" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">Quick Calculator &amp; <span className="jc-page-title-accent">Traceability</span>.</h1>
            <p className="jc-page-sub">Immutable approved quote snapshots · Explicit missing-price warnings · Multi-shop batch recall accounting</p>
          </div>
        </div>

        {/* 1. Quick Cost Calculator */}
        <div className="g-card" style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17, display: "flex", alignItems: "center", gap: 8 }}>
                <Calculator size={18} /> Quick Cost Calculator
              </h2>
              <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginTop: 2 }}>
                Live catalogue price for <span className="g-mono">{initSku}</span>: <strong>TZS {cataloguePrice.toLocaleString()}</strong>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="g-btn g-btn-outline" style={{ minHeight: 42 }} onClick={simulateCataloguePriceHike}>
                Simulate Catalogue Price +95k
              </button>
              <button type="button" className="g-btn g-btn-primary" style={{ minHeight: 42 }} onClick={approveAndLock}>
                <Lock size={14} /> Approve &amp; Lock Estimate
              </button>
            </div>
          </div>

          {missingCount > 0 && (
            <div className="g-low-stock-banner" style={{ marginBottom: 14 }}>
              <AlertTriangle size={16} /> <strong>{missingCount} line</strong> has a missing catalogue price and is flagged explicitly (never silently zeroed).
            </div>
          )}

          {approvedSnapshot && (
            <div className="g-demo-banner" style={{ marginBottom: 14 }}>
              <span>
                <CheckCircle2 size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
                <strong>Approved Snapshot {approvedSnapshot.calcNo}:</strong> Locked Total <strong>TZS {approvedSnapshot.grandTotal.toLocaleString()}</strong> (Rotor locked at TZS {approvedSnapshot.lockedPrice.toLocaleString()} even though current catalogue price is now TZS {cataloguePrice.toLocaleString()}).
              </span>
            </div>
          )}

          <div className="g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Type</th><th>Description</th><th>SKU / Source</th><th>Qty</th><th>Unit Price</th><th>Line Total</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td><span className="g-badge g-badge-gray">{l.kind}</span></td>
                    <td style={{ fontWeight: 600 }}>{l.description}</td>
                    <td><span className="g-mono" style={{ fontSize: 12 }}>{l.sku}</span><div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>{l.source}</div></td>
                    <td className="g-mono">{l.qty}</td>
                    <td className="g-mono">
                      {l.unitPrice !== null ? `TZS ${l.unitPrice.toLocaleString()}` : <span className="g-badge g-badge-yellow">Missing Price</span>}
                    </td>
                    <td className="g-mono" style={{ fontWeight: 700 }}>
                      {l.unitPrice !== null ? `TZS ${(l.qty * l.unitPrice).toLocaleString()}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 24, marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--g-border)", fontSize: 13.5 }}>
            <span>Subtotal: <strong className="g-mono">TZS {subtotal.toLocaleString()}</strong></span>
            <span>VAT (18%): <strong className="g-mono">TZS {vat.toLocaleString()}</strong></span>
            <span style={{ fontSize: 15 }}>Grand Total: <strong className="g-mono" style={{ color: "#b86b00" }}>TZS {grandTotal.toLocaleString()}</strong></span>
          </div>
        </div>

        {/* 2. Multi-Shop Batch Recall & Provenance Accounting */}
        <div className="g-card" style={{ padding: 20 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17, display: "flex", alignItems: "center", gap: 8 }}>
                <ShieldAlert size={18} /> Batch Recall &amp; Genuine-Part Provenance Tracer
              </h2>
              <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginTop: 2 }}>
                Recalled Batch: <span className="g-plate-pill">BATCH-BRK-2026-X9</span> · 12 Total Units Accounted (2 Counters, 1 Transit Van, 2 Installed Assets, 1 Anonymous Buyer)
              </div>
            </div>
            <button type="button" className="g-btn g-btn-primary" style={{ minHeight: 42 }} onClick={quarantineBatch}>
              Quarantine Remaining Stock &amp; Trigger Outreach
            </button>
          </div>

          {recallMsg && <div className="g-demo-banner" style={{ marginBottom: 14 }}><span><strong>Recall Campaign:</strong> {recallMsg}</span></div>}

          <div className="g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Counter / Location</th><th>Branch</th><th>Qty</th><th>Provenance Tier</th><th>Status</th><th>Traceable Target</th></tr></thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 600 }}>{l.shop}</td>
                    <td>{l.branch}</td>
                    <td className="g-mono" style={{ fontWeight: 700 }}>{l.qty}</td>
                    <td>
                      <span className={`g-badge ${l.provenance === "verified_genuine" ? "g-badge-green" : "g-badge-yellow"}`}>
                        {l.provenance.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td><span className={`g-badge ${l.status === "quarantined" ? "g-badge-red" : "g-badge-gray"}`}>{l.status.replace(/_/g, " ")}</span></td>
                    <td style={{ fontSize: 12.5 }}>{l.target}</td>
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
