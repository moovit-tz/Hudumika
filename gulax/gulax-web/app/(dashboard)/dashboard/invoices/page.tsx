import Link from "next/link"
import { listInvoices, INVOICE_BADGE, OPEN_INVOICE_STATUSES } from "@/lib/data/invoices"
import { Header } from "@/components/layout/header"
import { FileText, Plus } from "lucide-react"
import { formatDate, formatCurrency } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Invoices",
  description: "Invoices workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

const statusBadge = INVOICE_BADGE

export default async function InvoicesPage() {
  const currency = await getCurrency()
  // FinOps invoices raised from job cards; payments recorded in FinOps count.
  const rows = await listInvoices()

  const paid = rows.filter((i) => i.status !== "Void").reduce((s, i) => s + i.received, 0)
  const pending = rows.filter((i) => OPEN_INVOICE_STATUSES.includes(i.status)).reduce((s, i) => s + i.balance, 0)

  return (
    <>
      <Header title="Invoices" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">All <span className="jc-page-title-accent">Invoices</span>.</h2>
            <p className="jc-page-sub">{rows.length} Total · {formatCurrency(paid, currency)} Paid · {formatCurrency(pending, currency)} Pending</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/jobcards" className="g-btn g-btn-primary jc-new-btn" title="Invoices are raised from a job card"><Plus size={15} /> Invoice a Job Card</Link>
          </div>
        </div>
        <div className="g-stats-grid" style={{ marginBottom: 20 }}>
          <div className="g-stat"><div className="g-stat-label">Total Paid</div><div className="g-stat-value" style={{ fontSize: 20, color: "var(--st-green)" }}>{formatCurrency(paid, currency)}</div></div>
          <div className="g-stat"><div className="g-stat-label">Pending</div><div className="g-stat-value" style={{ fontSize: 20, color: "var(--st-amber)" }}>{formatCurrency(pending, currency)}</div></div>
        </div>
        <div className="g-card">
          {rows.length === 0 ? (
            <div className="g-empty">
              <FileText size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No invoices yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Invoice #</th><th>Customer</th><th>Vehicle</th><th>Subtotal</th><th>Tax</th><th>Total</th><th>Balance</th><th>Status</th><th>Due Date</th></tr></thead>
                <tbody>
                  {rows.map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        <Link href={`/dashboard/invoices/${inv.id}`} style={{ color: "var(--g-brand-text)", fontWeight: 700 }}>{inv.number}</Link>
                        {inv.jobCardId && (
                          <div className="g-td-sm">
                            <Link href={`/dashboard/jobcards/${inv.jobCardId}`} style={{ color: "inherit" }}>
                              {inv.workReference || "Job Card"}
                            </Link>
                          </div>
                        )}
                      </td>
                      <td>
                        {inv.customerId && inv.customerName ? (
                          <Link href={`/dashboard/customers/${inv.customerId}`} className="g-link">{inv.customerName}</Link>
                        ) : (
                          inv.customerName ?? "—"
                        )}
                      </td>
                      <td>
                        {inv.vehicleId && inv.plate ? (
                          <Link href={`/dashboard/vehicles/${inv.vehicleId}`} className="g-link">{inv.plate}</Link>
                        ) : (
                          inv.plate ?? "—"
                        )}
                      </td>
                      <td>{formatCurrency(inv.subtotal, currency)}</td>
                      <td>{formatCurrency(inv.taxAmount, currency)}</td>
                      <td style={{ fontWeight: 600 }}>{formatCurrency(inv.total, currency)}</td>
                      <td>{formatCurrency(inv.balance, currency)}</td>
                      <td><span className={`g-badge ${statusBadge[inv.status]}`}>{inv.status}</span></td>
                      <td style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{inv.dueDate ? formatDate(inv.dueDate) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
