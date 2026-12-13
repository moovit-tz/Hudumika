import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, Info } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getLoan, getMoneyAccounts, LOAN_STATUS } from "@/lib/data/financing"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { ApproveLoan } from "./approve-loan"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { DisburseLoan, RecordRepayment, ReverseRepayment, RefundCredit } from "./loan-money"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance application",
  description: "Finance application workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})
const d = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function LoanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const data = await getLoan(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!data) notFound()
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  // Hudumika FINANCE users arrive as "receptionist"; Hudumika checks the real role on every write.
  const takesMoney = manager || role === "receptionist"
  const { loan: l, asset, schedule, repayments = [], credits = [], balance } = data
  const live = ["active", "arrears", "disbursed"].includes(l.status)
  const heldCredit = credits.some(c => c.status === "held")
  const money$ = (manager && (l.status === "approved" || heldCredit)) || (takesMoney && live) ? await getMoneyAccounts() : null
  const foreign = money$ ? money$.reporting_currency !== l.currency.toUpperCase() : false
  const money = (n: number) => formatCurrency(n, l.currency)
  const totalInterest = schedule.total_interest ?? schedule.rows.reduce((s, r) => s + r.interest_due, 0)

  return (
    <>
      <Header title={l.loan_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Applications</Link>
            <h2 className="jc-page-title">{l.loan_number} · {l.customer_name ?? l.borrower_name}</h2>
            <p className="jc-page-sub">{l.specifications.item ?? l.collateral_desc} · recorded {d(l.created_at)} · <span className={`g-badge ${LOAN_STATUS[l.status]?.[1] ?? "g-badge-gray"}`}>{LOAN_STATUS[l.status]?.[0] ?? l.status}</span>
              {l.approved_at && <> · approved {d(l.approved_at)}{l.approved_by_name ? ` by ${l.approved_by_name}` : ""}</>}</p>
          </div>
          {(l.status === "pending" || l.status === "approved") && !l.disbursed_at && manager && <div className="jc-page-actions">
            {l.status === "pending" && <ApproveLoan id={l.id} />}
            <DeleteRecordButton endpoint={`/api/financing/${l.id}/cancel`} method="POST" askReason size="md" label="Cancel application" confirmText="Cancel this application? Nothing has been paid out, so nothing is posted to the books." />
          </div>}
        </div></div>
        {l.specifications.cancel_reason && <div className="g-alert" role="note" style={{ marginBottom: 16 }}>Cancelled{l.specifications.cancelled_at ? ` ${d(l.specifications.cancelled_at)}` : ""}: {l.specifications.cancel_reason}</div>}

        {l.status === "approved" && (
          <div className="g-alert" role="note" style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16, flexWrap: "wrap" }}>
            <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span style={{ flex: "1 1 260px" }}>Approved and ready to pay out. {manager ? "Paying out posts it to the books and starts the repayment schedule." : "A manager pays it out."}</span>
            {manager && money$ && <DisburseLoan id={l.id} amount={money(l.principal)} currency={l.currency} accounts={money$.accounts} foreign={foreign} />}
          </div>
        )}

        {balance && (
          <div className="g-stats-grid" style={{ marginBottom: 16 }}>
            <div className="g-stat"><div className="g-stat-label">Principal outstanding</div><div className="g-stat-value">{money(balance.principal_outstanding)}</div></div>
            <div className="g-stat"><div className="g-stat-label">Interest outstanding</div><div className="g-stat-value">{money(balance.interest_outstanding)}</div></div>
            <div className="g-stat"><div className="g-stat-label">Overdue</div><div className="g-stat-value" style={balance.overdue > 0 ? { color: "var(--st-red)" } : undefined}>{money(balance.overdue)}</div></div>
            <div className="g-stat"><div className="g-stat-label">Next due</div><div className="g-stat-value">{balance.next_due ? money(balance.next_due.amount) : "Nothing"}</div>{balance.next_due && <div className="g-td-sm">{d(balance.next_due.due_date)}</div>}</div>
          </div>
        )}
        {live && takesMoney && money$ && <div style={{ marginBottom: 16 }}><RecordRepayment id={l.id} suggested={balance?.next_due?.amount ?? null} currency={l.currency} accounts={money$.accounts} foreign={foreign} /></div>}

        <div className="est-grid">
          <section className="g-card" aria-labelledby="ln-s" style={{ minWidth: 0 }}>
            <div className="g-card-header"><h2 id="ln-s">Repayment schedule</h2><span className="g-td-muted">{schedule.stored ? "Stored" : "Worked out from the terms; dated from today until paid out"}</span></div>
            <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
              <thead><tr><th>#</th><th>Due</th><th style={{ textAlign: "right" }}>Principal</th><th style={{ textAlign: "right" }}>Interest</th><th style={{ textAlign: "right" }}>Instalment</th>{schedule.rows[0]?.balance_after !== undefined && <th style={{ textAlign: "right" }}>Balance after</th>}{schedule.stored && <th style={{ textAlign: "right" }}>Paid</th>}</tr></thead>
              <tbody>{schedule.rows.map(r => (
                <tr key={r.instalment_no}><td>{r.instalment_no}</td><td>{d(r.due_date)}</td><td style={{ textAlign: "right" }}>{money(r.principal_due)}</td><td style={{ textAlign: "right" }}>{money(r.interest_due)}</td>
                  <td style={{ textAlign: "right" }}><strong>{money(r.total_due)}</strong></td>{r.balance_after !== undefined && <td style={{ textAlign: "right" }}>{money(r.balance_after)}</td>}
                  {schedule.stored && <td style={{ textAlign: "right" }}>{money((r.principal_paid ?? 0) + (r.interest_paid ?? 0))}{r.status === "paid" ? <span className="g-badge g-badge-green" style={{ marginLeft: 6 }}>Paid</span> : r.status === "partial" ? <span className="g-badge g-badge-yellow" style={{ marginLeft: 6 }}>Part</span> : null}</td>}</tr>))}</tbody>
            </table></div>
          </section>
          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <section className="g-card" aria-labelledby="ln-t">
              <div className="g-card-header"><h2 id="ln-t">Terms</h2></div>
              <div className="ins-detail-rows">
                {l.specifications.price != null && <div className="ins-dr"><span className="ins-dr-k">Price</span><span className="ins-dr-v">{money(l.specifications.price)}</span></div>}
                {l.specifications.deposit != null && <div className="ins-dr"><span className="ins-dr-k">Deposit</span><span className="ins-dr-v">{money(l.specifications.deposit)}</span></div>}
                <div className="ins-dr"><span className="ins-dr-k">Amount financed</span><span className="ins-dr-v"><strong>{money(l.principal)}</strong></span></div>
                <div className="ins-dr"><span className="ins-dr-k">Rate</span><span className="ins-dr-v">{l.interest_rate}% a year, {l.interest_method === "flat" ? "flat" : "reducing balance"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Term</span><span className="ins-dr-v">{l.term_months} months</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Total interest</span><span className="ins-dr-v">{money(totalInterest)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Total to repay</span><span className="ins-dr-v">{money(l.principal + totalInterest)}</span></div>
                {l.guarantor_name && <div className="ins-dr"><span className="ins-dr-k">Guarantor</span><span className="ins-dr-v">{l.guarantor_name}</span></div>}
                {l.collateral_desc && <div className="ins-dr"><span className="ins-dr-k">Security</span><span className="ins-dr-v">{l.collateral_desc}</span></div>}
                {asset && <div className="ins-dr"><span className="ins-dr-k">Asset</span><span className="ins-dr-v"><Link href={`/dashboard/assets/${asset.id}`}>{asset.permanent_code} · {asset.name}</Link></span></div>}
                <div className="ins-dr"><span className="ins-dr-k">Customer</span><span className="ins-dr-v"><Link href={`/dashboard/customers/${l.customer_id}`}>{l.customer_name ?? l.borrower_name}</Link>{l.customer_phone ? ` · ${l.customer_phone}` : ""}</span></div>
              </div>
            </section>
          </aside>
        </div>

        {(repayments.length > 0 || credits.length > 0) && (
          <section className="g-card" aria-labelledby="ln-r" style={{ marginTop: 16, minWidth: 0 }}>
            <div className="g-card-header"><h2 id="ln-r">Repayments</h2><span className="g-td-muted">Each one is posted to the ledger; a reversal posts its mirror entry</span></div>
            <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
              <thead><tr><th>Date</th><th style={{ textAlign: "right" }}>Amount</th><th style={{ textAlign: "right" }}>Principal</th><th style={{ textAlign: "right" }}>Interest</th><th>Into</th><th>Reference</th><th>Recorded by</th><th /></tr></thead>
              <tbody>{repayments.map(p => (
                <tr key={p.id} style={p.reversed_at ? { opacity: 0.6 } : undefined}>
                  <td>{d(p.payment_date)}</td>
                  <td style={{ textAlign: "right" }}>{p.reversed_at ? <s>{money(p.amount)}</s> : money(p.amount)}</td>
                  <td style={{ textAlign: "right" }}>{money(p.principal_part)}</td>
                  <td style={{ textAlign: "right" }}>{money(p.interest_part)}</td>
                  <td className="g-td-sm">{p.received_into_account ?? "—"}{!p.journal_id && <div className="g-td-sm">Not posted (recorded before ledger posting)</div>}</td>
                  <td className="g-td-sm g-mono">{p.reference ?? "—"}</td>
                  <td className="g-td-sm">{p.received_by_name ?? "—"}</td>
                  <td>{p.reversed_at ? <span className="g-td-sm">Reversed: {p.reversal_reason}</span> : manager ? <ReverseRepayment id={p.id} /> : null}</td>
                </tr>))}</tbody>
            </table></div>
            {credits.length > 0 && (
              <div style={{ padding: 16, display: "grid", gap: 8 }}>
                <strong>Overpayments held for the customer</strong>
                {credits.map(c => (
                  <div key={c.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <span>{money(c.amount)}</span>
                    <span className={`g-badge ${c.status === "held" ? "g-badge-yellow" : "g-badge-gray"}`}>{c.status === "held" ? "Held" : c.status === "refunded" ? "Refunded" : "Cancelled (repayment reversed)"}</span>
                    {c.status === "held" && manager && money$ && <RefundCredit id={c.id} amount={money(c.amount)} accounts={money$.accounts} />}
                  </div>))}
              </div>
            )}
          </section>
        )}
      </main>
    </>
  )
}
