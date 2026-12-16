import PDFDocument from 'pdfkit';
import { withTenant } from '../db/client.js';
import { invoiceGrandTotal, invoiceNetAndTax } from './invoice-totals.js';
import { documentBankDetails } from './document-branding.service.js';

/**
 * Gulax executive Tax Invoice PDF renderer — designed for 1-to-1 visual parity
 * with `/dashboard/invoices/[id]` (clean white header, dark `#161A1E` ink,
 * structured Bill To / Reference / Invoice Details band, crisp tabular lines,
 * and dark `#161A1E` Balance Due summary bar; zero green, zero gradients).
 */

const INK = '#161A1E';
const MUTED = '#5C6775';
const LINE = '#E5E9F0';
const SOFT_BG = '#F8F9FB';
const HEADER_BG = '#F3F5F8';
const RED = '#B02840';

function fmtMoney(n: number, currency: string): string {
  const sym = currency === 'TZS' ? 'TSh' : currency;
  const formatted = Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: currency === 'TZS' ? 0 : 2,
    maximumFractionDigits: currency === 'TZS' ? 0 : 2,
  });
  return `${sym} ${formatted}`;
}

function fmtDate(d: unknown): string {
  if (!d) return '—';
  const date = d instanceof Date ? d : new Date(String(d));
  return isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('') || 'GX';
}

export async function renderGulaxInvoicePdf(tenantId: string, invoiceId: string): Promise<Buffer> {
  return withTenant(tenantId, async (trx) => {
    const inv: any = await trx.selectFrom('sales_invoices').selectAll()
      .where('id', '=', invoiceId).where('tenant_id', '=', tenantId).executeTakeFirst();
    if (!inv) throw new Error('Invoice not found');

    const lines: any[] = await trx.selectFrom('sales_invoice_lines').selectAll()
      .where('invoice_id', '=', invoiceId).orderBy('sort_order', 'asc').execute();

    const customer: any = inv.customer_id
      ? await trx.selectFrom('customers').select(['name', 'email', 'phone', 'address'])
          .where('tenant_id', '=', tenantId).where('id', '=', inv.customer_id).executeTakeFirst()
      : null;

    const work: any = inv.industry_work_id
      ? await trx.selectFrom('finance_industry_work').select(['reference', 'name'])
          .where('tenant_id', '=', tenantId).where('id', '=', inv.industry_work_id).executeTakeFirst()
      : null;

    const settingsRow = await trx.selectFrom('tenant_settings').select('settings')
      .where('tenant_id', '=', tenantId).executeTakeFirst();
    const tenant = await trx.selectFrom('tenants').select('name').where('id', '=', tenantId).executeTakeFirst();
    const settings = settingsRow
      ? (typeof settingsRow.settings === 'string' ? JSON.parse(settingsRow.settings) : settingsRow.settings)
      : {};
    const company = settings?.company ?? {};
    const companyName: string = company.name || tenant?.name || 'Gulax';
    const companyContact = [company.email, company.phone].filter(Boolean).join(' · ');
    const companyReg = [company.tin ? `TIN ${company.tin}` : null, company.vrn ? `VRN ${company.vrn}` : null].filter(Boolean).join(' · ');
    const bankLines = documentBankDetails(settings);

    const exchangeRate = Number(inv.exchange_rate) || 1;
    const currency = inv.currency || 'TZS';
    const grandTotal = invoiceGrandTotal(lines, currency, exchangeRate);
    const { net, tax } = invoiceNetAndTax(lines, currency, exchangeRate);
    const received = Number(inv.received) || 0;
    const balance = Math.max(0, grandTotal - received);
    const taxPcts = [...new Set(lines.map(l => Number(l.tax_pct || 0)))];
    const taxLabel = taxPcts.length === 1 ? `VAT (${taxPcts[0]}%)` : 'VAT / Tax';
    const statusLabel = String(inv.status || 'UNPAID').toUpperCase();

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on('data', b => chunks.push(b));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const M = 40;
      const W = 595.28 - M * 2;
      let y = M;

      // ── 1. Top Header Band (White paper, crisp dark monogram + company on left, TAX INVOICE + number + status on right)
      doc.roundedRect(M, y, 36, 36, 7).fill(INK);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#FFFFFF')
        .text(initialsOf(companyName), M, y + 11, { width: 36, align: 'center' });

      const compX = M + 46;
      const compW = W * 0.56;
      doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(companyName, compX, y, { width: compW });
      let cy = doc.y + 2;
      if (company.address) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(String(company.address), compX, cy, { width: compW });
        cy = doc.y + 1;
      }
      if (companyContact) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(companyContact, compX, cy, { width: compW });
        cy = doc.y + 1;
      }
      if (companyReg) {
        doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(companyReg, compX, cy, { width: compW });
        cy = doc.y + 1;
      }

      // Right side: TAX INVOICE + number + status pill
      const rightX = M + W * 0.62;
      const rightW = W * 0.38;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED)
        .text('TAX INVOICE', rightX, y, { width: rightW, align: 'right', characterSpacing: 1.2 });
      doc.font('Helvetica-Bold').fontSize(20).fillColor(INK)
        .text(String(inv.invoice_number || 'INV'), rightX, y + 13, { width: rightW, align: 'right' });

      const pillW = Math.max(58, doc.font('Helvetica-Bold').fontSize(8).widthOfString(statusLabel) + 18);
      const pillX = M + W - pillW;
      const pillY = y + 38;
      const isVoidOrOverdue = statusLabel === 'VOID' || statusLabel === 'OVERDUE';
      const isPaid = statusLabel === 'PAID';
      doc.roundedRect(pillX, pillY, pillW, 17, 8.5)
        .fill(isPaid ? INK : isVoidOrOverdue ? '#FBECEF' : HEADER_BG);
      doc.font('Helvetica-Bold').fontSize(7.5)
        .fillColor(isPaid ? '#FFFFFF' : isVoidOrOverdue ? RED : INK)
        .text(statusLabel, pillX, pillY + 4.5, { width: pillW, align: 'center', characterSpacing: 0.6 });

      y = Math.max(cy, pillY + 24) + 12;
      doc.moveTo(M, y).lineTo(M + W, y).strokeColor(INK).lineWidth(1.25).stroke();
      y += 16;

      // ── 2. Structured Metadata & Parties Card (Bill To | Reference | Invoice Details)
      const cardY = y;
      const col1X = M + 14;
      const col1W = W * 0.40;
      const col2X = col1X + col1W + 12;
      const col2W = W * 0.25;
      const col3X = col2X + col2W + 12;
      const col3W = M + W - 14 - col3X;

      const clientName = customer?.name || inv.client_name || 'Walk-in customer';
      const clientPhone = customer?.phone || '';
      const clientEmail = customer?.email || '';
      const rawAddr = customer?.address || (Array.isArray(inv.client_address) ? inv.client_address.join(', ') : '');

      // Estimate card height cleanly
      let c1H = 14 + doc.font('Helvetica-Bold').fontSize(10.5).heightOfString(clientName, { width: col1W });
      if (clientPhone) c1H += 13;
      if (clientEmail) c1H += 13;
      if (rawAddr) c1H += doc.font('Helvetica').fontSize(8.5).heightOfString(String(rawAddr), { width: col1W }) + 3;
      const cardH = Math.max(76, c1H + 24);

      doc.roundedRect(M, cardY, W, cardH, 8).fillAndStroke(SOFT_BG, LINE);

      // Column 1: Bill To
      let ty = cardY + 12;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(MUTED).text('BILL TO', col1X, ty, { width: col1W, characterSpacing: 0.8 });
      ty += 12;
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(clientName, col1X, ty, { width: col1W });
      ty = doc.y + 2;
      if (clientPhone) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(clientPhone, col1X, ty, { width: col1W });
        ty = doc.y + 1;
      }
      if (clientEmail) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(clientEmail, col1X, ty, { width: col1W });
        ty = doc.y + 1;
      }
      if (rawAddr) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(String(rawAddr), col1X, ty, { width: col1W });
      }

      // Column 2: Reference
      let ry = cardY + 12;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(MUTED).text('REFERENCE', col2X, ry, { width: col2W, characterSpacing: 0.8 });
      ry += 12;
      if (work?.reference) {
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(work.reference, col2X, ry, { width: col2W });
        ry = doc.y + 2;
        if (work.name) doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(work.name, col2X, ry, { width: col2W });
      } else {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text('Direct Sale / Store Order', col2X, ry, { width: col2W });
      }

      // Column 3: Dates & Currency
      const metaRows: [string, string][] = [
        ['Issue Date', fmtDate(inv.bill_date || inv.created_at)],
        ['Due Date', fmtDate(inv.due_date)],
        ['Currency', currency],
      ];
      let my = cardY + 12;
      for (const [k, v] of metaRows) {
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(k, col3X, my, { width: col3W * 0.48 });
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK).text(v, col3X + col3W * 0.48, my, { width: col3W * 0.52, align: 'right' });
        my += 16;
      }

      y = cardY + cardH + 20;

      // ── 3. Line Items Table
      const cols = [
        { label: '#', w: 26, align: 'left' as const },
        { label: 'DESCRIPTION', w: W - 26 - 44 - 96 - 104, align: 'left' as const },
        { label: 'QTY', w: 44, align: 'center' as const },
        { label: 'UNIT PRICE', w: 96, align: 'right' as const },
        { label: 'TOTAL', w: 104, align: 'right' as const },
      ];

      doc.roundedRect(M, y, W, 24, 5).fill(HEADER_BG);
      let cx = M;
      for (const c of cols) {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(MUTED)
          .text(c.label, cx + 8, y + 8, { width: c.w - 16, align: c.align, characterSpacing: 0.6 });
        cx += c.w;
      }
      y += 28;

      lines.forEach((l, idx) => {
        const desc = [l.name, l.description].filter(Boolean).join(' — ') || 'Item';
        const qty = Number(l.qty || 0);
        const rate = Number(l.rate || 0);
        const lineTotal = qty * rate * (1 + Number(l.tax_pct || 0) / 100);
        const lineCur = l.currency || currency;
        const rowH = Math.max(28, doc.font('Helvetica').fontSize(9.5).heightOfString(desc, { width: cols[1].w - 16 }) + 16);
        if (y + rowH > 730) { doc.addPage(); y = M; }

        cx = M;
        doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(String(idx + 1), cx + 8, y + 8, { width: cols[0].w - 16 });
        cx += cols[0].w;
        doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(desc, cx + 8, y + 8, { width: cols[1].w - 16 });
        cx += cols[1].w;
        doc.font('Helvetica').fontSize(9.5).fillColor(MUTED).text(String(qty), cx + 4, y + 8, { width: cols[2].w - 8, align: 'center' });
        cx += cols[2].w;
        doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(fmtMoney(rate, lineCur), cx + 4, y + 8, { width: cols[3].w - 12, align: 'right' });
        cx += cols[3].w;
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(fmtMoney(lineTotal, lineCur), cx + 4, y + 8, { width: cols[4].w - 12, align: 'right' });

        y += rowH;
        doc.moveTo(M, y).lineTo(M + W, y).strokeColor(LINE).lineWidth(0.75).stroke();
      });

      y += 20;
      if (y + 145 > 760) { doc.addPage(); y = M; }

      // ── 4. Bottom 2-Column Settlement Block (Notes/Bank on left, Totals + Dark Hero Bar on right)
      const sumW = 232;
      const sumX = M + W - sumW;
      const notesW = W - sumW - 24;
      let ny = y;

      if (inv.notes) {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(MUTED).text('NOTES', M, ny, { width: notesW, characterSpacing: 0.8 });
        ny += 12;
        doc.font('Helvetica').fontSize(9).fillColor(INK).text(String(inv.notes), M, ny, { width: notesW });
        ny = doc.y + 14;
      }
      if (Array.isArray(bankLines) && bankLines.length > 0) {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(MUTED).text('PAYMENT DETAILS', M, ny, { width: notesW, characterSpacing: 0.8 });
        ny += 12;
        for (const bl of bankLines.slice(0, 4)) {
          doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(bl, M, ny, { width: notesW });
          ny = doc.y + 2;
        }
      }

      // Right Totals Box
      let sy = y;
      const totalsRows: [string, string, boolean][] = [
        ['Subtotal', fmtMoney(net, currency), false],
        [taxLabel, fmtMoney(tax, currency), false],
        ['Total', fmtMoney(grandTotal, currency), true],
        ['Amount Received', fmtMoney(received, currency), false],
      ];
      for (const [label, val, bold] of totalsRows) {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor(bold ? INK : MUTED)
          .text(label, sumX + 10, sy, { width: sumW * 0.48 });
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor(INK)
          .text(val, sumX + sumW * 0.48, sy, { width: sumW * 0.52 - 10, align: 'right' });
        sy += 20;
        doc.moveTo(sumX, sy - 4).lineTo(sumX + sumW, sy - 4).strokeColor(LINE).lineWidth(0.5).stroke();
      }

      // Dark Charcoal Balance Due Hero Bar
      sy += 4;
      doc.roundedRect(sumX, sy, sumW, 34, 7).fill(INK);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#D1D5DB')
        .text('BALANCE DUE', sumX + 12, sy + 12, { width: sumW * 0.42, characterSpacing: 0.6 });
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#FFFFFF')
        .text(fmtMoney(balance, currency), sumX + sumW * 0.42, sy + 10, { width: sumW * 0.58 - 12, align: 'right' });

      // ── 5. Footer on every page
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i);
        const fy = 790;
        doc.moveTo(M, fy).lineTo(M + W, fy).strokeColor(LINE).lineWidth(0.75).stroke();
        doc.font('Helvetica').fontSize(8).fillColor(MUTED)
          .text(`Thank you for choosing ${companyName}.${companyContact ? ` Inquiries: ${companyContact}` : ''}`, M, fy + 8, { width: W * 0.72 });
        doc.font('Helvetica').fontSize(8).fillColor(MUTED)
          .text(`Page ${i + 1} of ${range.count}`, M + W * 0.72, fy + 8, { width: W * 0.28, align: 'right' });
      }

      doc.end();
    });
  });
}
