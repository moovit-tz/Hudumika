import { getInvoice, INVOICE_BADGE } from "@/lib/data/invoices"
import { getWorkspace } from "@/lib/data/workspace"
import { notFound } from "next/navigation"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { PrintButton } from "./print-button"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { buildPageMetadata } from "@/lib/seo"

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

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currency = await getCurrency()
  const [detail, ws, session] = await Promise.all([getInvoice(id), getWorkspace(), auth()])
  if (!detail) notFound()
  const { invoice, items, job, vehicle, customer, taxRate } = detail
  // Contact details live in Hudumika's company settings.
  const company = ws.company ? { name: ws.company.name, address: null as string | null, email: null as string | null, phone: null as string | null } : null
  const statusBadge = INVOICE_BADGE

  return (
    <div style={{ background: "var(--g-bg)", minHeight: "100vh" }}>
      {/* Screen toolbar — hidden in print */}
      <div className="no-print" style={{ background: "white", padding: "12px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", boxShadow: "0 1px 3px rgba(0,0,0,0.08)", marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <a href="/dashboard/invoices" style={{ color: "var(--g-text-muted)", textDecoration: "none", fontSize: 14 }}>← Invoices</a>
          <span style={{ color: "rgba(0,0,0,0.2)" }}>/</span>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{invoice.number}</span>
          <span className={`g-badge ${statusBadge[invoice.status] ?? "g-badge-gray"}`}>{invoice.status}</span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <PrintButton />
          {invoice.status !== "Void" && session && can(session.user.role, "manage:invoices") && (
            <DeleteRecordButton endpoint={`/api/invoices/${id}/void`} method="POST" askReason label="Void" confirmText={`Void ${invoice.number}? Its ledger entries are reversed and it stays on record as Void. Only admins and finance staff can void, and not in a closed period.`} />
          )}
        </div>
      </div>

      {/* Printable Invoice */}
      <div id="invoice-print" style={{ maxWidth: 760, margin: "0 auto 40px", background: "white", borderRadius: 12, boxShadow: "0 0 0 1px rgba(0,0,0,0.08)", overflow: "hidden" }}>
        {/* Header */}
        <div style={{ background: "var(--g-blue)", color: "white", padding: "32px 40px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 28, fontWeight: 800, fontFamily: "var(--font-heading)", letterSpacing: -0.5 }}>{company?.name}</div>
            {company?.address && <div style={{ opacity: 0.85, fontSize: 13, marginTop: 4 }}>{company.address}</div>}
            {company?.email && <div style={{ opacity: 0.85, fontSize: 13 }}>{company.email}</div>}
            {company?.phone && <div style={{ opacity: 0.85, fontSize: 13 }}>{company.phone}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 13, opacity: 0.7, textTransform: "uppercase", letterSpacing: 1 }}>Invoice</div>
            <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "var(--font-heading)", margin: 0 }}>{invoice.number}</h1>
            <div style={{ fontSize: 13, opacity: 0.85, marginTop: 4 }}>Date: {formatDate(invoice.createdAt!)}</div>
            {invoice.dueDate && <div style={{ fontSize: 13, opacity: 0.85 }}>Due: {formatDate(invoice.dueDate)}</div>}
          </div>
        </div>

        {/* Bill To & Vehicle */}
        <div style={{ padding: "28px 40px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32, borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>Bill To</div>
            {customer ? (
              <>
                <div style={{ fontWeight: 700, fontSize: 15, fontFamily: "var(--font-heading)" }}>{customer.name}</div>
                {customer.email && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{customer.email}</div>}
                {customer.phone && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{customer.phone}</div>}
                {customer.address && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{customer.address}</div>}
              </>
            ) : (
              <div style={{ color: "var(--g-text-muted)", fontSize: 14 }}>Walk-in customer</div>
            )}
          </div>
          {vehicle && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>Vehicle</div>
              <div style={{ fontWeight: 700, fontSize: 15, fontFamily: "var(--font-heading)" }}>{vehicle.plate}</div>
              <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{vehicle.make} {vehicle.model} {vehicle.year ?? ""}</div>
              {vehicle.color && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{vehicle.color}</div>}
              {job && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>Job Card: {job.number}</div>}
            </div>
          )}
        </div>

        {/* Items Table */}
        <div style={{ padding: "0 40px" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 24 }}>
            <thead>
              <tr style={{ borderBottom: "2px solid rgba(0,0,0,0.08)" }}>
                <th style={{ textAlign: "left", padding: "10px 0", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--g-text-muted)" }}>Description</th>
                <th style={{ textAlign: "center", padding: "10px 0", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--g-text-muted)", width: 80 }}>Qty</th>
                <th style={{ textAlign: "right", padding: "10px 0", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--g-text-muted)", width: 120 }}>Unit Price</th>
                <th style={{ textAlign: "right", padding: "10px 0", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--g-text-muted)", width: 120 }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {items.length > 0 ? items.map(item => (
                <tr key={item.id} style={{ borderBottom: "1px solid rgba(0,0,0,0.04)" }}>
                  <td style={{ padding: "12px 0", fontSize: 14 }}>{item.description}</td>
                  <td style={{ padding: "12px 0", textAlign: "center", fontSize: 14, color: "var(--g-text-muted)" }}>{item.quantity}</td>
                  <td style={{ padding: "12px 0", textAlign: "right", fontSize: 14 }}>{formatCurrency(item.unitPrice, currency)}</td>
                  <td style={{ padding: "12px 0", textAlign: "right", fontSize: 14, fontWeight: 600 }}>{formatCurrency(item.total, currency)}</td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={4} style={{ padding: "24px 0", textAlign: "center", color: "var(--g-text-muted)", fontSize: 14 }}>
                    {job?.description ?? "Vehicle service"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div style={{ padding: "20px 40px 32px", display: "flex", justifyContent: "flex-end" }}>
          <div style={{ width: 280 }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", fontSize: 14, borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
              <span style={{ color: "var(--g-text-muted)" }}>Subtotal</span>
              <span>{formatCurrency(invoice.subtotal, currency)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", fontSize: 14, borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
              <span style={{ color: "var(--g-text-muted)" }}>{taxRate !== null ? `VAT (${taxRate}%)` : "Tax"}</span>
              <span>{formatCurrency(invoice.taxAmount, currency)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", fontSize: 18, fontWeight: 800, fontFamily: "var(--font-heading)" }}>
              <span>Total</span>
              <span style={{ color: "var(--g-brand-text)" }}>{formatCurrency(invoice.total, currency)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14 }}>
              <span style={{ color: "var(--g-text-muted)" }}>Received</span>
              <span>{formatCurrency(invoice.received, currency)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14, fontWeight: 700 }}>
              <span>Balance due</span>
              <span>{formatCurrency(invoice.balance, currency)}</span>
            </div>
            {invoice.fiscal.receipt && (
              <div style={{ fontSize: 12, color: "var(--g-text-muted)", paddingTop: 6 }}>TRA receipt {invoice.fiscal.receipt}</div>
            )}
          </div>
        </div>

        {/* Notes & Footer */}
        {invoice.notes && (
          <div style={{ padding: "0 40px 28px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>Notes</div>
            <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{invoice.notes}</div>
          </div>
        )}

        <div style={{ background: "var(--g-hover)", padding: "20px 40px", borderTop: "1px solid rgba(0,0,0,0.06)", textAlign: "center", fontSize: 12, color: "var(--g-text-muted)" }}>
          Thank you for choosing {company?.name ?? "us"}. For inquiries, contact {company?.email ?? company?.phone ?? "us"}.
        </div>
      </div>

      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: white; }
          #invoice-print { box-shadow: none; border-radius: 0; margin: 0; max-width: 100%; }
        }
      `}</style>
    </div>
  )
}
