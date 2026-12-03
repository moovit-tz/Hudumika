/**
 * The final invoice and "issue and send" for landed cost documents.
 *
 * The final invoice is created by the real POST /v1/invoices route (through
 * app-bridge.ts) as a Draft. Issuing it uses the real PATCH, so the GL
 * posting, numbering and PDF filing are exactly what a hand-made invoice gets.
 * Sending goes through MailService, with the PDF attached.
 */
import { withTenant } from '../../db/client.js';
import { MailService } from '../mail.service.js';
import { MinioIntegration } from '../../integrations/minio.js';
import { renderInvoicePdf } from '../invoice-pdf.service.js';
import { renderQuotationPdf, renderLandedCostEstimatePdf, renderLandedCostProformaPdf } from '../finance-document-pdf.service.js';
import { callAsUser } from './app-bridge.js';
import { getEstimate, finalInvoiceBlockers, finalInvoicePayload, linkInvoice, LandedCostError } from './estimates.service.js';

export async function createFinalInvoice(tenantId: string, userId: string, estimateId: string) {
  const e = await getEstimate(tenantId, estimateId);
  if (!e) throw new LandedCostError(404, 'Estimate not found.');
  const blockers = finalInvoiceBlockers(e);
  if (blockers.length) throw new LandedCostError(409, `The final invoice can't be raised yet. ${blockers.join(' ')}`);
  const payload = await finalInvoicePayload(tenantId, e);
  const res = await callAsUser<{ id: string; invoice_number: string }>(tenantId, userId, 'POST', '/v1/invoices', payload);
  const inv = res.body;
  await linkInvoice(tenantId, e.id, inv.id);
  return { id: inv.id, invoice_number: inv.invoice_number, status: 'Draft' };
}

export type SendableDocument = 'estimate' | 'quotation' | 'proforma' | 'invoice';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/**
 * Issues one document built from an estimate and emails it, with its PDF, to
 * the client. Issuing is the consequential step: a quotation goes to PENDING
 * (awaiting the customer), a proforma to issued, an invoice from Draft to
 * Unpaid (which posts it to the ledger).
 */
export async function issueAndSend(tenantId: string, userId: string, estimateId: string, args: { document: SendableDocument; to: string; cc?: string[]; message?: string }) {
  const e = await getEstimate(tenantId, estimateId);
  if (!e) throw new LandedCostError(404, 'Estimate not found.');
  let pdf: Buffer;
  let number: string;
  let subject: string;

  if (args.document === 'estimate') {
    pdf = await renderLandedCostEstimatePdf(tenantId, e.id);
    number = `${e.estimate_number}${e.version > 1 ? ` v${e.version}` : ''}`;
    subject = `Landed cost estimate ${number}`;
  } else if (args.document === 'quotation') {
    if (!e.quotation) throw new LandedCostError(409, 'Create the quotation first.');
    if (String(e.quotation.status).toUpperCase() === 'DRAFT') {
      await callAsUser(tenantId, userId, 'PATCH', `/v1/quotations/${e.quotation.id}/status`, { status: 'PENDING' });
    }
    pdf = await renderQuotationPdf(tenantId, e.quotation.id);
    number = e.quotation.quote_number;
    subject = `Quotation ${number}`;
  } else if (args.document === 'proforma') {
    const p = e.proformas.find(x => x.status !== 'cancelled');
    if (!p) throw new LandedCostError(409, 'Create the proforma first.');
    await withTenant(tenantId, trx => trx.updateTable('lc_proformas')
      .set({ status: p.status === 'paid' ? 'paid' : 'issued', issued_at: p.issued_at ?? new Date(), sent_at: new Date() })
      .where('tenant_id', '=', tenantId).where('id', '=', p.id).execute());
    pdf = await renderLandedCostProformaPdf(tenantId, p.id);
    number = p.proforma_number;
    subject = `Proforma invoice ${number}`;
  } else {
    if (!e.invoice) throw new LandedCostError(409, 'Create the final invoice first.');
    if (e.invoice.status === 'Draft') {
      await callAsUser(tenantId, userId, 'PATCH', `/v1/invoices/${e.invoice.id}`, { status: 'Unpaid' });
    }
    pdf = await renderInvoicePdf(tenantId, e.invoice.id);
    number = e.invoice.invoice_number;
    subject = `Invoice ${number}`;
  }

  const filename = `${number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
  const stored = await MinioIntegration.uploadEmailAttachment(tenantId, userId, filename, pdf);
  const company = await withTenant(tenantId, trx => trx.selectFrom('tenants').select('name').where('id', '=', tenantId).executeTakeFirst());
  const body = [
    `<p>Dear ${esc(e.client_name ?? 'client')},</p>`,
    args.message ? `<p>${esc(args.message).replace(/\n/g, '<br>')}</p>` : `<p>Please find attached ${esc(subject.toLowerCase())} for ${esc(e.title ?? 'your shipment')}.</p>`,
    `<p>Kind regards,<br>${esc(company?.name ?? '')}</p>`,
  ].join('');
  const outboxId = await MailService.enqueue(tenantId, {
    to: args.to, cc: args.cc, subject: `${subject} — ${company?.name ?? ''}`.trim(), bodyHtml: body,
    sourceApp: 'finops', attachments: [{ storageKey: stored.storageKey, filename }],
  });
  return { document: args.document, number, to: args.to, outbox_id: outboxId };
}
