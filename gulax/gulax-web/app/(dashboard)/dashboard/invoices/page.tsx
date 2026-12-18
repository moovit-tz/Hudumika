import { listInvoices, INVOICE_BADGE, OPEN_INVOICE_STATUSES } from "@/lib/data/invoices"
import { getWorkspace } from "@/lib/data/workspace"
import { Header } from "@/components/layout/header"
import { formatDate, formatCurrency } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"
import { InvoicesClient, NewFromJob } from "./invoices-client"

export const metadata = buildPageMetadata({
  title: "Invoices",
  description: "Invoices workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function InvoicesPage() {
  // A garage's invoices come from job cards and hire, a shop's from its sales. Payments recorded in FinOps count.
  const industry = undefined /* Not filtered by the industry selector: this list covers the whole business. */
  const [currency, rows, ws] = await Promise.all([getCurrency(), listInvoices({ industry }), getWorkspace()])
  const garage = ws.business.type === "garage"
  const received = rows.filter(i => i.status !== "Void").reduce((s, i) => s + i.received, 0)
  const owed = rows.filter(i => OPEN_INVOICE_STATUSES.includes(i.status)).reduce((s, i) => s + i.balance, 0)
  return (
    <>
      <Header title="Invoices" />
      <main className="g-main isx-main">
        <InvoicesClient key={industry ?? "all"} garage={garage} action={garage ? <NewFromJob /> : undefined} received={formatCurrency(received, currency)} owed={formatCurrency(owed, currency)}
          rows={rows.map(i => ({
            id: i.id, number: i.number, ref: i.workReference ?? "", customer: i.customerName ?? "—", plate: i.plate ?? "", vehicle: i.vehicleLabel ?? "", total: formatCurrency(i.total, i.currency), balance: formatCurrency(i.balance, i.currency),
            status: i.status, badge: INVOICE_BADGE[i.status] ?? "g-badge-gray", day: formatDate(i.createdAt), due: i.dueDate ? formatDate(i.dueDate) : "—", open: OPEN_INVOICE_STATUSES.includes(i.status),
          }))} />
      </main>
    </>
  )
}
