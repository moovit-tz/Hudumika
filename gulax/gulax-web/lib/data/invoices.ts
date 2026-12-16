import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Workshop invoices are Hudumika FinOps sales invoices on automotive work
 * orders (raised by a job card's "Create Invoice"). Status is FinOps's own
 * (Draft, Unpaid, Partial, Paid, Overdue, Void); payment, tax treatment and
 * TRA fiscalisation all live there, so Gulax only reads them.
 */

type ApiInvoice = {
  id: string; invoice_number: string; status: string; currency: string; received: number | string
  bill_date: string | null; due_date: string | null; notes: string | null; created_at: string
  customer_id: string | null; tra_status: string | null; tra_rctvnum: string | null; tra_qr_url: string | null
  work_reference: string; job_card_id: string | null; hire_contract_id?: string | null; vehicle_id: string | null
  registration: string | null; make: string | null; model: string | null
  customer_name: string | null; customer_email: string | null; customer_phone: string | null
  net?: number; tax?: number; total?: number; industry_key?: string | null
}

export type Invoice = {
  id: string; number: string; status: string; currency: string
  subtotal: number; taxAmount: number; total: number; received: number; balance: number
  dueDate: Date | null; createdAt: Date; notes: string | null; jobCardId: string | null; hireContractId: string | null; workReference: string
  customerId: string | null; vehicleId: string | null
  fiscal: { status: string | null; receipt: string | null; qrUrl: string | null }
  customerName: string | null; plate: string | null; vehicleLabel: string | null; industry: string | null
}

function toInvoice(i: ApiInvoice): Invoice {
  const total = Number(i.total ?? 0)
  const received = Number(i.received ?? 0)
  return {
    id: i.id, number: i.invoice_number, status: i.status, currency: i.currency,
    subtotal: Number(i.net ?? 0), taxAmount: Number(i.tax ?? 0), total, received,
    balance: Math.max(0, Math.round((total - received) * 100) / 100),
    dueDate: i.due_date ? new Date(i.due_date) : null, createdAt: new Date(i.created_at), notes: i.notes,
    jobCardId: i.job_card_id, hireContractId: i.hire_contract_id ?? null, workReference: i.work_reference,
    customerId: i.customer_id ?? null, vehicleId: i.vehicle_id ?? null,
    fiscal: { status: i.tra_status, receipt: i.tra_rctvnum, qrUrl: i.tra_qr_url },
    industry: i.industry_key ?? null, customerName: i.customer_name, plate: i.registration,
    vehicleLabel: i.registration ? [i.make, i.model].filter(Boolean).join(" ") : null,
  }
}

/** FinOps statuses → the badge colours the invoice screens use. */
export const INVOICE_BADGE: Record<string, string> = {
  Draft: "g-badge-gray", Unpaid: "g-badge-blue", Partial: "g-badge-yellow", Paid: "g-badge-green",
  Overdue: "g-badge-red", Void: "g-badge-gray",
}
export const OPEN_INVOICE_STATUSES = ["Draft", "Unpaid", "Partial", "Overdue"]

export async function listInvoices(opts: { customerId?: string; industry?: string } = {}): Promise<Invoice[]> {
  const { invoices } = await hudumika.get<{ invoices: ApiInvoice[] }>("/v1/gulax/invoices", { customer_id: opts.customerId, industry: opts.industry, limit: 500 })
  return invoices.map(toInvoice)
}

export type InvoiceDetail = {
  invoice: Invoice
  items: { id: string; description: string; quantity: number; unitPrice: number; taxPct: number; taxCode: string | null; total: number }[]
  vehicle: { plate: string; make: string; model: string; year: number | null; color: string | null } | null
  customer: { name: string; email: string | null; phone: string | null; address: string | null } | null
  job: { number: string; description: string | null } | null
  /** The VAT rate on the lines, when they all share one. */
  taxRate: number | null
}

export async function getInvoice(id: string): Promise<InvoiceDetail | null> {
  try {
    const res = await hudumika.get<{
      invoice: ApiInvoice
      lines: { id: string; name: string; description: string | null; qty: number | string; rate: number | string; tax_pct: number | string; tax_code: string | null; tax_name: string | null }[]
    }>(`/v1/gulax/invoices/${encodeURIComponent(id)}`)
    const i = res.invoice
    const items = res.lines.map(l => {
      const quantity = Number(l.qty); const unitPrice = Number(l.rate)
      return { id: l.id, description: l.description ? `${l.name} — ${l.description}` : l.name, quantity, unitPrice, taxPct: Number(l.tax_pct), taxCode: l.tax_name ?? l.tax_code, total: Math.round(quantity * unitPrice * 100) / 100 }
    })
    const rates = [...new Set(items.map(x => x.taxPct))]
    return {
      invoice: toInvoice(i),
      items,
      vehicle: i.registration ? { plate: i.registration, make: i.make ?? "", model: i.model ?? "", year: null, color: null } : null,
      customer: i.customer_name ? { name: i.customer_name, email: i.customer_email, phone: i.customer_phone, address: null } : null,
      job: i.job_card_id ? { number: i.work_reference, description: null } : null,
      taxRate: rates.length === 1 ? rates[0] : null,
    }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}
