import Link from "next/link"
import { ArrowLeft, CheckCircle2, AlertTriangle } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getReport, CLAIM_STATUS } from "@/lib/data/insurance-market"
import { formatCurrency } from "@/lib/utils"

export const metadata = { title: "Insurance marketplace reports" }

const FLOW_LABEL: Record<string, string> = {
  premium_received: "Premium received", premium_refunded: "Premium refunded", remittance_sent: "Premium remitted to insurers", remittance_received: "Premium remitted to us",
  commission_paid: "Commission paid", commission_received: "Commission received", claim_paid: "Claims paid", claim_received: "Claim payments received", excess_received: "Excess received",
}
const DAY = /^\d{4}-\d{2}-\d{2}$/

function Empty({ text }: { text: string }) { return <p className="g-td-sm" style={{ padding: 16, margin: 0 }}>{text}</p> }

export default async function InsuranceReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams
  const from = sp.from && DAY.test(sp.from) ? sp.from : undefined
  const to = sp.to && DAY.test(sp.to) ? sp.to : undefined
  const r = await getReport({ from, to })
  return (
    <>
      <Header title="Insurance marketplace reports" />
      <main className="g-main">
        <Link href="/dashboard/insurance/market" className="g-btn g-btn-ghost" style={{ marginBottom: 8 }}><ArrowLeft size={15} /> Insurance marketplace</Link>
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h1 className="jc-page-title">Marketplace <span className="jc-page-title-accent">reports</span></h1>
          <p className="jc-page-sub">Premium, remittance, commission and claims, from this workspace&apos;s own records and ledger.</p>
        </div></div></div>

        <form method="get" className="g-card" style={{ display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap", padding: 12, marginBottom: 16 }}>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">From</span><input className="g-input" type="date" name="from" defaultValue={from} /></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">To</span><input className="g-input" type="date" name="to" defaultValue={to} /></label>
          <button className="g-btn g-btn-primary">Apply</button>
          {(from || to) && <Link href="/dashboard/insurance/market/reports" className="g-btn g-btn-ghost">All time</Link>}
        </form>

        <section className="g-card" aria-labelledby="rp-ledger" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 10 }}>
          <h2 id="rp-ledger" className="g-card-title" style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}>
            {r.ledger.reconciled ? <CheckCircle2 size={18} color="var(--st-green)" aria-hidden /> : <AlertTriangle size={18} color="var(--st-red)" aria-hidden />}
            Ledger {r.ledger.reconciled ? "reconciled" : "does not reconcile"}
          </h2>
          <p className="g-td-sm" style={{ margin: 0 }}>
            {r.ledger.reconciled ? "Every payment recorded here has a matching journal for the same amount."
              : `${r.ledger.unposted_movements.length} payment(s) without a journal and ${r.ledger.mismatched_journals.length} journal(s) whose amount differs. Ask your accountant to review before closing the period.`}
          </p>
          <div className="g-table-wrap"><table className="g-table">
            <thead><tr><th>Account</th><th style={{ textAlign: "right" }}>Balance (debit − credit, all time)</th></tr></thead>
            <tbody>{r.ledger.accounts.map(a => <tr key={a.code}><td><span className="g-mono">{a.code}</span> {a.name}</td><td className="g-mono" style={{ textAlign: "right" }}>{Number(a.balance).toLocaleString()}</td></tr>)}</tbody>
          </table></div>
        </section>

        <section className="g-card" aria-labelledby="rp-sold" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="rp-sold">Cover you sold</h2></div>
          {r.as_distributor.sold.length === 0 ? <Empty text="No policies issued through this workspace in the period." /> : (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Currency</th><th>Policies</th><th>Premium</th><th>Commission earned</th><th>Premium held for insurers</th></tr></thead>
              <tbody>{r.as_distributor.sold.map(s => <tr key={s.currency}><td>{s.currency}</td><td>{s.policies}</td><td className="g-mono">{formatCurrency(s.premium, s.currency)}</td>
                <td className="g-mono">{formatCurrency(s.commission_earned, s.currency)}</td><td className="g-mono">{formatCurrency(s.premium_held_for_insurers, s.currency)}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>

        <section className="g-card" aria-labelledby="rp-written" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="rp-written">Cover you underwrote</h2></div>
          {r.as_insurer.written.length === 0 ? <Empty text="No policies issued by this workspace as insurer in the period." /> : (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Collected by</th><th>Currency</th><th>Policies</th><th>Premium</th><th>Net collected</th><th>Remitted to you</th><th>Commission settled</th></tr></thead>
              <tbody>{r.as_insurer.written.map(w => <tr key={`${w.collector}-${w.currency}`}><td>{w.collector === "insurer" ? "You" : "Distributor"}</td><td>{w.currency}</td><td>{w.policies}</td>
                <td className="g-mono">{formatCurrency(w.premium, w.currency)}</td><td className="g-mono">{formatCurrency(w.net_collected, w.currency)}</td>
                <td className="g-mono">{w.collector === "insurer" ? "—" : formatCurrency(w.remitted, w.currency)}</td><td className="g-mono">{formatCurrency(w.commission_settled, w.currency)}</td></tr>)}</tbody>
            </table></div>
          )}
          {r.as_insurer.remittance_due.length > 0 && (
            <div style={{ padding: "0 16px 16px" }}>
              <h3 style={{ fontSize: 14 }}>Premium distributors still owe you</h3>
              <ul style={{ margin: 0 }}>{r.as_insurer.remittance_due.map(d => <li key={`${d.distributor}-${d.currency}`}>{d.distributor}: <span className="g-mono">{formatCurrency(d.outstanding, d.currency)}</span></li>)}</ul>
            </div>
          )}
        </section>

        <section className="g-card" aria-labelledby="rp-flows" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="rp-flows">Money recorded here</h2></div>
          {r.flows.length === 0 ? <Empty text="No payments recorded in the period." /> : (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Movement</th><th>Currency</th><th>Count</th><th>Amount</th><th>Of which commission</th></tr></thead>
              <tbody>{r.flows.map(f => <tr key={`${f.kind}-${f.currency}`}><td>{FLOW_LABEL[f.kind] ?? f.kind}</td><td>{f.currency}</td><td>{f.n}</td>
                <td className="g-mono">{formatCurrency(f.amount, f.currency)}</td><td className="g-mono">{f.commission ? formatCurrency(f.commission, f.currency) : "—"}</td></tr>)}</tbody>
            </table></div>
          )}
          {r.refunds_owed.length > 0 && (
            <div style={{ padding: "0 16px 16px" }}>
              <h3 style={{ fontSize: 14 }}>Refunds still owed to customers</h3>
              <ul style={{ margin: 0 }}>{r.refunds_owed.map(x => <li key={x.binding_number}><span className="g-mono">{x.binding_number}</span>: {Number(x.owed).toLocaleString()}, held by the {x.holder}</li>)}</ul>
            </div>
          )}
        </section>

        <section className="g-card" aria-labelledby="rp-claims">
          <div className="g-card-header"><h2 id="rp-claims">Claims</h2></div>
          {r.claims.length === 0 ? <Empty text="No claims opened in the period." /> : (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Status</th><th>Claims</th><th>Claimed</th><th>Approved</th><th>Excess</th><th>Insurer share (paid)</th><th>Customer share (paid)</th></tr></thead>
              <tbody>{r.claims.map(c => <tr key={c.status}><td><span className={`g-badge ${CLAIM_STATUS[c.status]?.[1] ?? "g-badge-gray"}`}>{CLAIM_STATUS[c.status]?.[0] ?? c.status}</span></td><td>{c.n}</td>
                <td className="g-mono">{c.claimed.toLocaleString()}</td><td className="g-mono">{c.approved.toLocaleString()}</td><td className="g-mono">{c.excess.toLocaleString()}</td>
                <td className="g-mono">{c.insurer_payable.toLocaleString()} ({c.insurer_settled.toLocaleString()})</td><td className="g-mono">{c.customer_payable.toLocaleString()} ({c.customer_settled.toLocaleString()})</td></tr>)}</tbody>
            </table></div>
          )}
          <p className="g-td-sm" style={{ padding: "0 16px 16px", margin: 0 }}>Claim amounts are summed across currencies; filter by period to keep a single currency in view.</p>
        </section>
      </main>
    </>
  )
}
