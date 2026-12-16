import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { GLService } from './gl.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from './invoice-totals.js';
import { getNextDocNumber, getNextCustomerDocNumber } from '../lib/doc-numbering.js';

export async function recomputeInvoiceStatus(trx: Transaction<Database>, tenantId: string, invoiceId: string) {
  const inv = await trx.selectFrom('sales_invoices')
    .select(['id', 'received', 'currency', 'exchange_rate'])
    .where('id', '=', invoiceId).where('tenant_id', '=', tenantId)
    .forUpdate().executeTakeFirst();
  if (!inv) return;

  const lines = await trx.selectFrom('sales_invoice_lines').selectAll().where('invoice_id', '=', invoiceId).execute();
  const grandTotal = invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1);
  const totalPaid = Number(inv.received) || 0;

  const creditResult = await sql<{ credited: string }>`
    SELECT coalesce(round(sum(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100)), 2), 0) credited
    FROM credit_note_lines cl JOIN credit_notes cn ON cn.id = cl.credit_note_id
    WHERE cn.original_invoice_id = ${invoiceId}::uuid AND cn.status = 'POSTED' AND cn.tenant_id = ${tenantId}
  `.execute(trx);
  const totalCredited = Number(creditResult.rows[0]?.credited) || 0;

  const effectiveTotal = Math.max(0, grandTotal - totalCredited);
  let newStatus: string;
  if (effectiveTotal <= 0 && totalCredited > 0) newStatus = 'Credited';
  else if (totalPaid <= 0) newStatus = 'Unpaid';
  else if (totalPaid >= effectiveTotal) newStatus = 'Paid';
  else newStatus = 'Partial';

  await trx.updateTable('sales_invoices')
    .set({ status: newStatus, updated_at: new Date() })
    .where('id', '=', invoiceId).where('tenant_id', '=', tenantId).execute();
}

export interface CreditNoteLine {
  description: string | null; name: string; unit: string; rate: number; qty: number; tax_pct: number; tax_code_id: string | null;
  line_group: string; currency: string; sort_order: number;
}
export interface CreditNoteDraft {
  invoiceId?: string | null; customerId?: string | null; clientName?: string | null; currency: string; exchangeRate: number; creditDate?: string | null;
  reason?: string | null; notes?: string | null; lines: CreditNoteLine[]; actorId: string; actorName?: string | null;
}

/** Writes a posted credit note with its journal and settles the invoice it belongs to. The caller has checked the amount. */
export async function issueCreditNote(trx: Transaction<Database>, tenantId: string, d: CreditNoteDraft) {
  const { currency, exchangeRate, lines } = d;
  const grandTotal = invoiceGrandTotal(lines, currency, exchangeRate);
  const { net, tax } = invoiceNetAndTax(lines, currency, exchangeRate);
  const creditNoteNumber = (d.customerId
      ? await getNextCustomerDocNumber(trx, tenantId, d.customerId, 'credit_note')
      : null)
    || await getNextDocNumber(trx, tenantId, 'credit_note');

  const cn = await trx.insertInto('credit_notes').values({
    tenant_id: tenantId,
    credit_note_number: creditNoteNumber,
    original_invoice_id: d.invoiceId || null,
    customer_id: d.customerId || null,
    client_name: d.clientName || null,
    currency,
    exchange_rate: exchangeRate,
    credit_date: d.creditDate || new Date().toISOString().slice(0, 10),
    reason: d.reason || null,
    status: 'POSTED',
    notes: d.notes || null,
    created_by: d.actorId,
  }).returningAll().executeTakeFirstOrThrow();

  await trx.insertInto('credit_note_lines').values(lines.map(l => ({ ...l, credit_note_id: cn.id }))).execute();

  if (grandTotal > 0) {
    const cnFxMeta = { currency, exchangeRate };
    const tsCn = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
    const sCn = tsCn ? (typeof tsCn.settings === 'string' ? JSON.parse(tsCn.settings) : tsCn.settings) : {};
    const reportingCcyCn = (sCn?.company?.currency || 'TZS').toUpperCase();
    const needsCnConversion = currency.toUpperCase() !== reportingCcyCn && exchangeRate !== 1 && exchangeRate > 0;
    const glCnGrand = needsCnConversion ? Math.round(grandTotal * exchangeRate * 100) / 100 : grandTotal;
    const glCnNet   = needsCnConversion ? Math.round(net * exchangeRate * 100) / 100 : net;
    const glCnTax   = needsCnConversion ? Math.round(tax * exchangeRate * 100) / 100 : tax;

    await GLService.post(tenantId, {
      entryDate: cn.credit_date ?? new Date().toISOString().slice(0, 10),
      description: `Credit note: ${cn.credit_note_number}`,
      reference: cn.credit_note_number,
      sourceModule: 'AR',
      sourceId: cn.id,
      createdBy: d.actorId,
      lines: [
        { accountCode: '4000', debit: glCnNet, credit: 0, description: 'Revenue reversed', ...cnFxMeta },
        ...(glCnTax > 0 ? [{ accountCode: '2200', debit: glCnTax, credit: 0, description: 'VAT output reversed', ...cnFxMeta }] : []),
        { accountCode: '1100', debit: 0, credit: glCnGrand, description: 'Accounts receivable reduced', ...cnFxMeta },
      ],
    }, trx);
  }

  if (d.invoiceId) {
    await trx.insertInto('invoice_activity_log').values({
      tenant_id: tenantId, invoice_id: d.invoiceId, actor_id: d.actorId, actor_name: d.actorName ?? null,
      action: 'credit_note_issued', detail: `Credit note ${cn.credit_note_number} issued for ${grandTotal} ${currency}${d.reason ? `: ${d.reason}` : ''}`,
    }).execute();
    // Recompute source invoice status after credit
    await recomputeInvoiceStatus(trx, tenantId, d.invoiceId);
  }
  return cn;
}
