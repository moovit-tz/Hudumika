"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft, CheckCircle2, ShieldCheck } from "lucide-react"

export default function NewLoanApplicationPage() {
  const router = useRouter()
  const [customer, setCustomer] = useState("Kilimanjaro Logistics Ltd")
  const [asset, setAsset] = useState("T 339 DKP · Toyota Hilux Double Cab 2.8 GD-6")
  const [lender, setLender] = useState("CRDB Bank Asset Finance")
  const [assetPrice, setAssetPrice] = useState(115000000)
  const [deposit, setDeposit] = useState(25000000)
  const [interestPct, setInterestPct] = useState(14.5)
  const [tenor, setTenor] = useState(36)
  const [consent, setConsent] = useState(true)
  const [submitted, setSubmitted] = useState(false)

  const principal = Math.max(0, assetPrice - deposit)
  const r = interestPct / 100 / 12
  const monthly = principal > 0 && tenor > 0
    ? Math.round((principal * r * Math.pow(1 + r, tenor)) / (Math.pow(1 + r, tenor) - 1))
    : 0
  const totalPayable = monthly * tenor
  const totalInterest = Math.max(0, totalPayable - principal)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!consent || submitted) return
    setSubmitted(true)
    const res = await fetch("/api/finance/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer,
        asset,
        lender,
        assetPrice,
        deposit,
        interestRatePct: interestPct,
        tenorMonths: tenor,
        consentRecorded: consent,
      }),
    })
    if (res.ok) {
      router.push("/dashboard/store/finance/loans")
    } else {
      setSubmitted(false)
    }
  }

  return (
    <>
      <Header title="New Financing Application" />
      <main className="g-main" style={{ maxWidth: 900 }}>
        <div style={{ marginBottom: 14 }}>
          <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ArrowLeft size={14} /> Back to Applications
          </Link>
        </div>

        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">New Loan <span className="jc-page-title-accent">Application</span>.</h1>
            <p className="jc-page-sub">Capture lender terms, borrower consent and live amortization preview</p>
          </div>
        </div>

        {submitted && (
          <div className="g-demo-banner" role="status">
            <span><CheckCircle2 size={15} style={{ verticalAlign: "middle", marginRight: 6 }} /><strong>Application Submitted:</strong> Redirecting to Loan Applications…</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="g-card" style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Customer / Borrower</label>
              <input className="g-input" value={customer} onChange={(e) => setCustomer(e.target.value)} required style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Financed Asset / Vehicle</label>
              <input className="g-input" value={asset} onChange={(e) => setAsset(e.target.value)} required style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Lender / Financier</label>
              <input className="g-input" value={lender} onChange={(e) => setLender(e.target.value)} required style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Asset Price (TZS)</label>
              <input type="number" className="g-input" value={assetPrice} onChange={(e) => setAssetPrice(Number(e.target.value) || 0)} style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Upfront Deposit (TZS)</label>
              <input type="number" className="g-input" value={deposit} onChange={(e) => setDeposit(Number(e.target.value) || 0)} style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Annual Interest Rate (%)</label>
              <input type="number" step="0.1" className="g-input" value={interestPct} onChange={(e) => setInterestPct(Number(e.target.value) || 0)} style={{ width: "100%", height: 44 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Tenor (Months)</label>
              <input type="number" min={6} max={84} className="g-input" value={tenor} onChange={(e) => setTenor(Number(e.target.value) || 12)} style={{ width: "100%", height: 44 }} />
            </div>
          </div>

          {/* Live Amortization Summary */}
          <div style={{ padding: 16, borderRadius: 12, background: "var(--row-sand)", border: "1px solid var(--g-border)", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
            <div><div style={{ fontSize: 11, color: "var(--g-text-muted)", fontWeight: 600 }}>FINANCED PRINCIPAL</div><div className="g-mono" style={{ fontSize: 16, fontWeight: 800 }}>TZS {principal.toLocaleString()}</div></div>
            <div><div style={{ fontSize: 11, color: "var(--g-text-muted)", fontWeight: 600 }}>MONTHLY INSTALMENT</div><div className="g-mono" style={{ fontSize: 16, fontWeight: 800, color: "#b86b00" }}>TZS {monthly.toLocaleString()}</div></div>
            <div><div style={{ fontSize: 11, color: "var(--g-text-muted)", fontWeight: 600 }}>TOTAL INTEREST</div><div className="g-mono" style={{ fontSize: 16, fontWeight: 700 }}>TZS {totalInterest.toLocaleString()}</div></div>
            <div><div style={{ fontSize: 11, color: "var(--g-text-muted)", fontWeight: 600 }}>TOTAL REPAYABLE</div><div className="g-mono" style={{ fontSize: 16, fontWeight: 700 }}>TZS {totalPayable.toLocaleString()}</div></div>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
            <ShieldCheck size={16} color="#b86b00" />
            <span>Borrower financing consent &amp; collateral lien acknowledgement recorded under restricted access.</span>
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>Cancel</Link>
            <button type="submit" className="g-btn g-btn-primary" style={{ minHeight: 44 }} disabled={!consent || submitted}>
              {submitted ? "Submitting…" : "Submit Financing Application"}
            </button>
          </div>
        </form>
      </main>
    </>
  )
}
