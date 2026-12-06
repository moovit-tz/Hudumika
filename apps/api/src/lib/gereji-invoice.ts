import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { getNextDocNumber, getNextCustomerDocNumber } from './doc-numbering.js';
import { GLService } from '../services/gl.service.js';
import { defaultTaxCode } from '../services/tax-code.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from '../services/invoice-totals.js';
import { invoiceJournalLines } from '../routes/invoices.routes.js';

/**
 * One FinOps sales invoice for a Gereji charge (visit, wash, package), the
 * same way job-card billing issues one: next customer/document number, the
 * workspace's default sales tax code on every line, and the AR journal with
 * the idempotent posting key `ar.invoice:<id>`.
 */
export type GerejiInvoiceLine = { name: string; qty: number; rate: number; unit: string; line_group: string };

export async function issueGerejiInvoice(trx: Transaction<Database>, tenantId: string, actorId: string, p: {
  customerId: string; currency: string; notes: string; lines: GerejiInvoiceLine[]; workId?: string | null; description: string;
}) {
  const number = (await getNextCustomerDocNumber(trx, tenantId, p.customerId)) || await getNextDocNumber(trx, tenantId, 'invoice');
  const inv = await trx.insertInto('sales_invoices').values({
    tenant_id: tenantId, invoice_number: number, customer_id: p.customerId, client_address: JSON.stringify([]),
    currency: p.currency, exchange_rate: 1, status: 'Unpaid', received: 0, version: 1, notes: p.notes, created_by: actorId,
  } as any).returningAll().executeTakeFirstOrThrow();
  const taxCode = await defaultTaxCode(trx, tenantId, 'SALES');
  const taxPct = taxCode ? Number(taxCode.rate) : 0;
  const rows = p.lines.map((l, i) => ({
    invoice_id: inv.id, name: l.name.slice(0, 300), unit: l.unit, rate: l.rate, qty: l.qty, tax_pct: taxPct, tax_code_id: taxCode?.id ?? null,
    line_group: l.line_group, currency: p.currency, sort_order: i,
  }));
  if (rows.length) await trx.insertInto('sales_invoice_lines').values(rows as any).execute();
  const grand = invoiceGrandTotal(rows, p.currency, 1);
  if (grand > 0) {
    await GLService.post(tenantId, {
      entryDate: new Date().toISOString(), description: p.description, reference: number, sourceModule: 'AR', sourceId: inv.id, createdBy: actorId,
      postingKey: `ar.invoice:${inv.id}`,
      lines: invoiceJournalLines(grand, invoiceNetAndTax(rows, p.currency, 1), null, p.workId ?? null, p.currency, 1),
    }, trx);
  }
  return { invoice: inv, grand, lines: rows, taxPct };
}
