import Link from "next/link"
import { Plus } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listLoans, LOAN_STATUS } from "@/lib/data/financing"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance applications",
  description: "Finance applications workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

export default async function LoansPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams
  const loans = await listLoans(status && LOAN_STATUS[status] ? status : undefined)
  return (
    <>
      <Header title="Applications" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div><h2 className="jc-page-title">Finance <span className="jc-page-title-accent">applications</span></h2>
            <p className="jc-page-sub">Every application, newest first.</p></div>
          <div className="jc-page-actions"><Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary"><Plus size={15} /> New application</Link></div>
        </div></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          {[["", "All"], ["pending", "Awaiting approval"], ["approved", "Approved"]].map(([v, l]) => (
            <Link key={v} href={v ? `/dashboard/store/finance/loans?status=${v}` : "/dashboard/store/finance/loans"} className={`njc-mode-tab${(status ?? "") === v ? " active" : ""}`} aria-current={(status ?? "") === v ? "page" : undefined}>{l}</Link>))}
        </div>
        {loans.length === 0 ? <div className="g-card g-empty"><div className="g-empty-title">Nothing here</div><p className="g-empty-desc">No applications{status ? " with that status" : " yet"}.</p></div> : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>No.</th><th>Customer</th><th>Financing</th><th style={{ textAlign: "right" }}>Amount financed</th><th>Terms</th><th>Status</th></tr></thead>
              <tbody>{loans.map(l => (
                <tr key={l.id}>
                  <td className="g-mono"><Link href={`/dashboard/store/finance/loans/${l.id}`}>{l.loan_number}</Link></td>
                  <td>{l.customer_name ?? l.borrower_name}{l.customer_phone && <div className="g-td-sm">{l.customer_phone}</div>}</td>
                  <td>{l.specifications.item ?? l.collateral_desc ?? "—"}{l.specifications.price != null && <div className="g-td-sm">Price {formatCurrency(l.specifications.price, l.currency)} · deposit {formatCurrency(l.specifications.deposit ?? 0, l.currency)}</div>}</td>
                  <td style={{ textAlign: "right" }}>{formatCurrency(l.principal, l.currency)}</td>
                  <td className="g-td-sm">{l.term_months} months · {l.interest_rate}% {l.interest_method === "flat" ? "flat" : "reducing"}</td>
                  <td><span className={`g-badge ${LOAN_STATUS[l.status]?.[1] ?? "g-badge-gray"}`}>{LOAN_STATUS[l.status]?.[0] ?? l.status}</span></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
