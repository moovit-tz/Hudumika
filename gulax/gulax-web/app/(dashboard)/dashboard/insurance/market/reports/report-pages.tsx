"use client"

import { useState } from "react"
import Link from "next/link"
import type { Report } from "@/lib/data/insurance-market"
import { formatCurrency } from "@/lib/utils"
import styles from "./reports.module.css"

const movements: Record<string, string> = {
  premium_received: "Premium received", premium_refunded: "Premium refunded",
  remittance_sent: "Premium remitted to insurers", remittance_received: "Premium remitted to us",
  commission_paid: "Commission paid", commission_received: "Commission received",
  claim_paid: "Claims paid", claim_received: "Claim payments received", excess_received: "Excess received",
}

type Entry = { title: string; fields: Record<string, string | number> }
type Group = { title: string; entries: Entry[]; note?: string }

export function ReportPages({ report: r, from, to, claimLabels }: { report: Report; from?: string; to?: string; claimLabels: Record<string,string> }) {
  const groups: Group[] = [
    { title: "Ledger", note: r.ledger.reconciled ? "Ledger reconciled. All recorded payments match their journals." :
      `Ledger needs review. ${r.ledger.unposted_movements.length} payments without journals and ${r.ledger.mismatched_journals.length} mismatched journals.`,
      entries: r.ledger.accounts.map(a => ({ title: `${a.code} · ${a.name}`, fields: { "Balance (debit − credit, all time)": Number(a.balance).toLocaleString() } })) },
    { title: "Cover you sold", entries: r.as_distributor.sold.map(s => ({ title: s.currency, fields: {
      Policies: s.policies, Premium: formatCurrency(s.premium, s.currency), "Commission earned": formatCurrency(s.commission_earned, s.currency),
      "Premium held for insurers": formatCurrency(s.premium_held_for_insurers, s.currency) } })) },
    { title: "Cover you underwrote", entries: r.as_insurer.written.map(w => ({ title: w.currency, fields: {
      "Collected by": w.collector === "insurer" ? "You" : "Distributor", Policies: w.policies, Premium: formatCurrency(w.premium,w.currency),
      "Net collected": formatCurrency(w.net_collected,w.currency), "Remitted to you": w.collector === "insurer" ? "—" : formatCurrency(w.remitted,w.currency),
      "Commission settled": formatCurrency(w.commission_settled,w.currency) } })) },
    { title: "Outstanding remittances", entries: r.as_insurer.remittance_due.map(d => ({ title: d.distributor, fields: { Outstanding: formatCurrency(d.outstanding,d.currency) } })) },
    { title: "Money recorded here", entries: r.flows.map(f => ({ title: movements[f.kind] ?? f.kind, fields: {
      Currency: f.currency, Count: f.n, Amount: formatCurrency(f.amount,f.currency), "Of which commission": formatCurrency(f.commission,f.currency) } })) },
    { title: "Refunds owed", entries: r.refunds_owed.map(x => ({ title: x.binding_number, fields: { "Held by": x.holder, Outstanding: Number(x.owed).toLocaleString() } })) },
    { title: "Claims", note: "Claim amounts are aggregated across currencies.", entries: r.claims.map(c => ({ title: claimLabels[c.status] ?? c.status, fields: {
      Claims: c.n, Claimed: c.claimed.toLocaleString(), Approved: c.approved.toLocaleString(), Excess: c.excess.toLocaleString(),
      "Insurer share (paid)": `${c.insurer_payable.toLocaleString()} (${c.insurer_settled.toLocaleString()})`,
      "Customer share (paid)": `${c.customer_payable.toLocaleString()} (${c.customer_settled.toLocaleString()})` } })) },
  ]
  const pages = groups.flatMap((group, index) => (group.entries.length ? group.entries : [undefined]).map(entry => ({ group, index, entry })))
  const [page, setPage] = useState(0)
  const current = Math.min(page, pages.length - 1)
  const { group, index, entry } = pages[current]
  return <section className={`g-card ${styles.report}`}>
    <div className={styles.tools}>
      <select className="g-select" aria-label="Report section" value={index} onChange={e => setPage(pages.findIndex(p => p.index === Number(e.target.value)))}>
        {groups.map((g,i) => <option key={g.title} value={i}>{g.title}</option>)}
      </select>
      <details><summary>{from || to ? `${from || "Start"} – ${to || "Today"}` : "Date range"}</summary>
        <form method="get" className={styles.dates}>
          <label>From<input className="g-input" type="date" name="from" defaultValue={from} /></label>
          <label>To<input className="g-input" type="date" name="to" defaultValue={to} /></label>
          <button className="g-btn g-btn-primary">Apply</button>
          {(from || to) && <Link className="g-btn g-btn-ghost" href="/dashboard/insurance/market/reports">All time</Link>}
        </form>
      </details>
    </div>
    <article aria-live="polite">
      <h2>{entry?.title ?? group.title}</h2>
      {group.note && <p>{group.note}</p>}
      {entry ? <dl className={styles.metrics}>{Object.entries(entry.fields).map(([label,value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p>No records for this report.</p>}
    </article>
    <nav className={styles.pager} aria-label="Report pagination">
      <button className="g-btn g-btn-outline" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>Page {current + 1} of {pages.length}</span>
      <button className="g-btn g-btn-outline" disabled={current === pages.length - 1} onClick={() => setPage(current + 1)}>Next</button>
    </nav>
  </section>
}
