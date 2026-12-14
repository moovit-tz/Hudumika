import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { collect, collection, hudupayMode, HuduPayError, toMsisdn, type HuduPayMode } from '../lib/hudupay.js';
import { invoiceGrandTotal } from './invoice-totals.js';
import { recordInvoicePayment } from './invoice-payment.service.js';

export class HuduPayInvoiceError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export interface HuduPayRequestRow {
  id: string;
  reference: string;
  amount: number;
  currency: string;
  msisdn: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  failure_message: string | null;
  simulated: boolean;
  payment_id: string | null;
  requested_at: unknown;
  settled_at: unknown;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

async function payableInvoice(tenantId: string, invoiceId: string) {
  return withTenant(tenantId, async (trx) => {
    const inv = await trx.selectFrom('sales_invoices')
      .select(['id', 'invoice_number', 'currency', 'exchange_rate', 'status', 'received', 'customer_id'])
      .where('tenant_id', '=', tenantId)
      .where('id', '=', invoiceId)
      .executeTakeFirst();
    if (!inv) throw new HuduPayInvoiceError(404, 'Invoice not found');

    const lines = await trx.selectFrom('sales_invoice_lines')
      .select(['qty', 'rate', 'tax_pct', 'currency'])
      .where('invoice_id', '=', invoiceId)
      .execute();
    const total = invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1);

    const cnRow = await sql<{ credited: string }>`
      SELECT coalesce(round(sum(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100)), 2), 0) AS credited
      FROM credit_note_lines cl
      JOIN credit_notes cn ON cn.id = cl.credit_note_id
      WHERE cn.original_invoice_id = ${invoiceId}::uuid
        AND cn.status = 'POSTED'
        AND cn.tenant_id = ${tenantId}::uuid
    `.execute(trx);
    const credited = Number(cnRow.rows[0]?.credited) || 0;
    const balance = Math.max(0, r2(total - Number(inv.received || 0) - credited));

    const customerPhone = inv.customer_id
      ? (await trx.selectFrom('customers')
          .select('phone')
          .where('tenant_id', '=', tenantId)
          .where('id', '=', inv.customer_id)
          .executeTakeFirst())?.phone ?? null
      : null;

    return { inv, total, balance, customerPhone };
  });
}

/**
 * Checks pending HuduPay requests for an invoice (HTTP call outside trx),
 * then records settled payments on `sales_invoices` once via `recordInvoicePayment`.
 */
export async function reconcileInvoiceHuduPay(tenantId: string, invoiceId: string): Promise<void> {
  const pending = await withTenant(tenantId, (trx) =>
    trx.selectFrom('gulax_hudupay_requests' as any)
      .select(['id', 'reference', 'collection_id', 'requested_at'] as any)
      .where('tenant_id', '=', tenantId)
      .where('invoice_id', '=', invoiceId)
      .where('status', '=', 'PENDING')
      .orderBy('requested_at', 'desc')
      .limit(10)
      .execute(),
  ) as any[];

  for (const p of pending) {
    if (!p.collection_id) continue;
    let c;
    try {
      c = await collection(p.collection_id, new Date(p.requested_at));
    } catch {
      continue;
    }
    if (c.status === 'PENDING') continue;

    await withTenant(tenantId, async (trx) => {
      const row = await trx.selectFrom('gulax_hudupay_requests' as any)
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('id', '=', p.id)
        .forUpdate()
        .executeTakeFirst() as any;
      if (!row || row.status !== 'PENDING') return;

      if (c.status === 'FAILED') {
        await trx.updateTable('gulax_hudupay_requests' as any)
          .set({ status: 'FAILED', failure_message: c.failureMessage ?? 'Not paid', settled_at: new Date() } as any)
          .where('tenant_id', '=', tenantId)
          .where('id', '=', p.id)
          .execute();
        return;
      }

      const pay = await recordInvoicePayment(trx as any, tenantId, invoiceId, {
        amount: Number(row.amount),
        method: row.simulated ? 'hudupay_simulated' : 'hudupay',
        paymentDate: new Date().toISOString().slice(0, 10),
        note: `HuduPay ${row.reference}${row.simulated ? ' (simulated: HuduPay is not connected)' : ''}`,
        requestKey: `hudupay:${row.reference}`,
        actorId: row.requested_by,
        actorName: 'HuduPay',
      });
      const ok = pay.outcome === 'recorded' || pay.outcome === 'replayed';
      await trx.updateTable('gulax_hudupay_requests' as any)
        .set({
          status: 'SUCCESS',
          settled_at: new Date(),
          payment_id: ok ? (pay as any).paymentId ?? null : null,
          failure_message: ok
            ? null
            : `Paid on HuduPay, but the invoice couldn't take it (${pay.outcome}). Record it by hand.`,
        } as any)
        .where('tenant_id', '=', tenantId)
        .where('id', '=', p.id)
        .execute();
    });
  }
}

export async function getInvoiceHuduPayState(tenantId: string, invoiceId: string) {
  await reconcileInvoiceHuduPay(tenantId, invoiceId);
  const { inv, total, balance, customerPhone } = await payableInvoice(tenantId, invoiceId);
  const requests = await withTenant(tenantId, (trx) =>
    trx.selectFrom('gulax_hudupay_requests' as any)
      .select([
        'id', 'reference', 'amount', 'currency', 'msisdn', 'status',
        'failure_message', 'simulated', 'payment_id', 'requested_at', 'settled_at',
      ] as any)
      .where('tenant_id', '=', tenantId)
      .where('invoice_id', '=', invoiceId)
      .orderBy('requested_at', 'desc')
      .limit(20)
      .execute(),
  ) as any[];

  return {
    mode: hudupayMode() as HuduPayMode,
    currency: inv.currency,
    total,
    received: Number(inv.received || 0),
    balance,
    status: inv.status,
    customer_phone: customerPhone,
    requests: requests.map((r) => ({ ...r, amount: Number(r.amount) })) as HuduPayRequestRow[],
  };
}

export async function startInvoiceHuduPay(
  tenantId: string,
  opts: { invoiceId: string; phone: string; amount?: number; actorId: string | null },
): Promise<{ request: HuduPayRequestRow; mode: HuduPayMode }> {
  const msisdn = toMsisdn(opts.phone);
  if (!msisdn) {
    throw new HuduPayInvoiceError(400, 'Use a Tanzanian mobile number, like 0712 345 678.');
  }

  const { inv, balance } = await payableInvoice(tenantId, opts.invoiceId);
  if (!['Unpaid', 'Partial', 'Overdue'].includes(inv.status)) {
    throw new HuduPayInvoiceError(409, 'Only an issued, unpaid invoice can be paid with HuduPay.');
  }
  if (balance <= 0) {
    throw new HuduPayInvoiceError(409, 'This invoice has nothing left to pay.');
  }
  const amount = r2(opts.amount ?? balance);
  if (amount > balance) {
    throw new HuduPayInvoiceError(400, `That is more than the ${inv.currency} ${balance.toLocaleString()} still due.`);
  }
  if (inv.currency !== 'TZS') {
    throw new HuduPayInvoiceError(400, 'HuduPay takes Tanzanian shillings only.');
  }

  const waiting = await withTenant(tenantId, (trx) =>
    trx.selectFrom('gulax_hudupay_requests' as any)
      .select('id' as any)
      .where('tenant_id', '=', tenantId)
      .where('invoice_id', '=', opts.invoiceId)
      .where('status', '=', 'PENDING')
      .executeTakeFirst(),
  );
  if (waiting) {
    throw new HuduPayInvoiceError(409, "A HuduPay request is already waiting on the customer's phone. Let it finish or fail first.");
  }

  const reference = `HP-${String(inv.invoice_number).replace(/[^\w]+/g, '')}-${Date.now().toString(36).toUpperCase()}`;
  let c;
  try {
    c = await collect({ reference, amount, currency: 'TZS', msisdn, narration: `${inv.invoice_number}` });
  } catch (e) {
    if (e instanceof HuduPayError) throw new HuduPayInvoiceError(e.status, e.message);
    throw e;
  }

  const row = await withTenant(tenantId, (trx) =>
    trx.insertInto('gulax_hudupay_requests' as any)
      .values({
        tenant_id: tenantId,
        invoice_id: opts.invoiceId,
        reference,
        collection_id: c.id,
        amount,
        currency: 'TZS',
        msisdn,
        status: c.status,
        failure_message: c.failureMessage,
        simulated: c.simulated,
        requested_by: opts.actorId,
      } as any)
      .returningAll()
      .executeTakeFirstOrThrow(),
  ) as any;

  return { request: { ...row, amount: Number(row.amount) } as HuduPayRequestRow, mode: hudupayMode() };
}
