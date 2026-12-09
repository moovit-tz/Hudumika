import Link from "next/link"
import { Banknote, Plus, Info } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listLoans, LOAN_STATUS } from "@/lib/data/financing"
import { formatCurrency } from "@/lib/utils"

export const metadata = { title: "Asset finance" }

export default async function FinanceOverviewPage() {
  const loans = await listLoans()
  const by = (s: string) => loans.filter(l => l.status === s)
  const sum = (ls: typeof loans) => ls.reduce((s, l) => s + l.principal, 0)
  const currency = loans[0]?.currency ?? "TZS"
  const recent = loans.slice(0, 6)
  return (
    <>
      <Header title="Asset finance" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h1 className="jc-page-title">Asset <span className="jc-page-title-accent">finance</span></h1>
            <p className="jc-page-sub">Finance applications for vehicles and equipment, kept as FinOps lending records in Hudumika.</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/store/finance/market" className="g-btn g-btn-outline">Marketplace</Link>
            <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline">All applications</Link>
            <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary"><Plus size={15} /> New application</Link>
          </div>
        </div></div>

        <div className="g-alert" role="note" style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16 }}>
          <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>Lend from your own books here, or send a customer&apos;s purchase to verified lenders through the <Link href="/dashboard/store/finance/market">finance marketplace</Link> and compare their offers. Payouts and instalments post to your general ledger.</span>
        </div>

        <div className="bld-kpi-grid" style={{ marginBottom: 16 }}>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Awaiting approval</span></div><div className="bld-kpi-val">{by("pending").length}</div><div className="bld-kpi-foot"><span>{formatCurrency(sum(by("pending")), currency)} requested</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Approved</span></div><div className="bld-kpi-val">{by("approved").length}</div><div className="bld-kpi-foot"><span>{formatCurrency(sum(by("approved")), currency)} to finance</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>All applications</span></div><div className="bld-kpi-val">{loans.length}</div><div className="bld-kpi-foot"><span>{formatCurrency(sum(loans), currency)} in total</span></div></div>
        </div>

        {recent.length === 0 ? (
          <div className="g-card g-empty">
            <span className="g-empty-icon"><Banknote size={22} /></span>
            <div className="g-empty-title">No applications yet</div>
            <p className="g-empty-desc">Record a customer&apos;s request to finance a vehicle or machine: price, deposit, rate and term. The repayment schedule is worked out for you.</p>
            <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary"><Plus size={15} /> New application</Link>
          </div>
        ) : (
          <section className="g-card" aria-labelledby="fo-recent">
            <div className="g-card-header"><h2 id="fo-recent">Latest applications</h2></div>
            <div className="ins-detail-rows">{recent.map(l => (
              <div key={l.id} className="ins-dr"><span className="ins-dr-k"><Link href={`/dashboard/store/finance/loans/${l.id}`} className="g-mono">{l.loan_number}</Link> · {l.customer_name ?? l.borrower_name} · {l.specifications.item ?? l.collateral_desc}</span>
                <span className="ins-dr-v">{formatCurrency(l.principal, l.currency)} <span className={`g-badge ${LOAN_STATUS[l.status]?.[1] ?? "g-badge-gray"}`}>{LOAN_STATUS[l.status]?.[0] ?? l.status}</span></span></div>))}</div>
          </section>
        )}
      </main>
    </>
  )
}
