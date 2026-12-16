import { getInvoice, INVOICE_BADGE } from "@/lib/data/invoices"
import { getWorkspace } from "@/lib/data/workspace"
import { notFound } from "next/navigation"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { buildPageMetadata } from "@/lib/seo"
import { InvoiceView } from "./invoice-view"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = await getInvoice(id).catch(() => null)
  const label = detail?.invoice?.number
    ? `Invoice ${detail.invoice.number}${detail.customer?.name ? ` · ${detail.customer.name}` : ""}`
    : "Invoice"
  return buildPageMetadata({
    title: label,
    description: "Printable workshop tax invoice, line items, and payment settlement details.",
    index: false,
  })
}

function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? "").join("") || "GX"
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currency = await getCurrency()
  const [detail, ws, session] = await Promise.all([getInvoice(id), getWorkspace(), auth()])
  if (!detail) notFound()
  const { invoice, items, job, vehicle, customer, taxRate } = detail
  const wsCompany = ws.company as { name: string; logoUrl?: string | null; email?: string | null; phone?: string | null; address?: string | null } | null
  const company = wsCompany
    ? {
        name: wsCompany.name,
        logo: wsCompany.logoUrl ?? null,
        email: wsCompany.email ?? null,
        phone: wsCompany.phone ?? null,
        address: wsCompany.address ?? null,
      }
    : null
  const role = session?.user.role
  const companyName = company?.name ?? "Gulax"
  const statusUpper = String(invoice.status || "Unpaid").toUpperCase()
  const statusTone = statusUpper === "PAID" ? "is-paid" : statusUpper === "VOID" || statusUpper === "OVERDUE" ? "is-err" : "is-open"

  return (
    <InvoiceView
      invoice={{
        id,
        number: invoice.number,
        status: invoice.status,
        badge: INVOICE_BADGE[invoice.status] ?? "g-badge-gray",
        currency,
        total: invoice.total,
        received: invoice.received,
        balance: invoice.balance,
        subtotal: invoice.subtotal,
        taxAmount: invoice.taxAmount,
        dueDate: invoice.dueDate ? invoice.dueDate.toISOString() : null,
        customerName: customer?.name ?? null,
        customerPhone: customer?.phone ?? null,
        workReference: invoice.workReference ?? null,
        jobCardId: invoice.jobCardId ?? null,
        hireContractId: invoice.hireContractId,
      }}
      items={items.map(i => ({ description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, total: i.total }))}
      canVoid={invoice.status !== "Void" && !!role && can(role, "manage:invoices")}
    >
      {/* Printable & On-Screen Executive Tax Invoice (1-to-1 parity with exported PDF) */}
      <article id="invoice-print" className="ivp-sheet">
        <header className="ivp-head">
          <div className="ivp-brand">
            {company?.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={company.logo} alt={companyName} className="ivp-logo" />
            ) : (
              <div className="ivp-monogram" aria-hidden="true">{initialsOf(companyName)}</div>
            )}
            <div className="ivp-company">
              <div className="ivp-company-name">{companyName}</div>
              {company?.address && <div className="ivp-company-meta">{company.address}</div>}
              {(company?.email || company?.phone) && (
                <div className="ivp-company-meta">{[company.email, company.phone].filter(Boolean).join(" · ")}</div>
              )}
            </div>
          </div>

          <div className="ivp-doc">
            <div className="ivp-eyebrow">Tax Invoice</div>
            <h1 className="ivp-number">{invoice.number}</h1>
            <span className={`ivp-pill ${statusTone}`}>{statusUpper}</span>
          </div>
        </header>

        <section className="ivp-meta-band" aria-label="Invoice parties and details">
          <div className="ivp-meta-col">
            <div className="ivp-k">Bill To</div>
            {customer ? (
              <>
                <div className="ivp-v-strong">{customer.name}</div>
                {customer.phone && <div className="ivp-v">{customer.phone}</div>}
                {customer.email && <div className="ivp-v">{customer.email}</div>}
                {customer.address && <div className="ivp-v">{customer.address}</div>}
              </>
            ) : (
              <div className="ivp-v">Walk-in customer</div>
            )}
          </div>

          <div className="ivp-meta-col">
            <div className="ivp-k">{vehicle ? "Vehicle & Job" : "Reference"}</div>
            {vehicle ? (
              <>
                <div className="ivp-v-strong">{vehicle.plate}</div>
                <div className="ivp-v">{[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(" ")}</div>
                {job && <div className="ivp-v">Job Card: {job.number}</div>}
              </>
            ) : invoice.workReference ? (
              <div className="ivp-v-strong">{invoice.workReference}</div>
            ) : (
              <div className="ivp-v">Direct Sale / Store Order</div>
            )}
          </div>

          <div className="ivp-meta-col ivp-meta-kv">
            <div><span>Issue Date</span><strong>{formatDate(invoice.createdAt!)}</strong></div>
            <div><span>Due Date</span><strong>{invoice.dueDate ? formatDate(invoice.dueDate) : "—"}</strong></div>
            <div><span>Currency</span><strong>{currency}</strong></div>
          </div>
        </section>

        <section className="ivp-items" aria-label="Line items">
          <table className="ivp-table">
            <thead>
              <tr>
                <th className="ivp-c-idx">#</th>
                <th>Description</th>
                <th className="ivp-c-qty">Qty</th>
                <th className="ivp-c-num">Unit Price</th>
                <th className="ivp-c-num">Total</th>
              </tr>
            </thead>
            <tbody>
              {items.length > 0 ? items.map((item, idx) => (
                <tr key={item.id}>
                  <td className="ivp-c-idx">{idx + 1}</td>
                  <td className="ivp-c-desc">{item.description}</td>
                  <td className="ivp-c-qty">{item.quantity}</td>
                  <td className="ivp-c-num">{formatCurrency(item.unitPrice, currency)}</td>
                  <td className="ivp-c-num ivp-c-total">{formatCurrency(item.total, currency)}</td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={5} className="ivp-empty">{job?.description ?? "Service / supply"}</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="ivp-settle">
          <div className="ivp-notes">
            {invoice.notes && (
              <>
                <div className="ivp-k">Notes</div>
                <p>{invoice.notes}</p>
              </>
            )}
            {invoice.fiscal.receipt && (
              <div className="ivp-fiscal">TRA Fiscal Receipt: <strong>{invoice.fiscal.receipt}</strong></div>
            )}
          </div>

          <div className="ivp-totals">
            <div className="ivp-t-row"><span>Subtotal</span><span>{formatCurrency(invoice.subtotal, currency)}</span></div>
            <div className="ivp-t-row"><span>{taxRate !== null ? `VAT (${taxRate}%)` : "VAT / Tax"}</span><span>{formatCurrency(invoice.taxAmount, currency)}</span></div>
            <div className="ivp-t-row is-bold"><span>Total</span><span>{formatCurrency(invoice.total, currency)}</span></div>
            <div className="ivp-t-row"><span>Amount Received</span><span>{formatCurrency(invoice.received, currency)}</span></div>
            <div className="ivp-balance-bar">
              <span>Balance Due</span>
              <strong>{formatCurrency(invoice.balance, currency)}</strong>
            </div>
          </div>
        </section>

        <footer className="ivp-foot">
          <span>Thank you for choosing {companyName}. For inquiries, contact {company?.email ?? company?.phone ?? "us"}.</span>
          <span>Powered by Gulax</span>
        </footer>
      </article>
    </InvoiceView>
  )
}
