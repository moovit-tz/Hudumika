import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { GLService } from './gl.service.js';
import { FinanceAdapter } from './governance/adapters/finance.js';
import { enqueueAccountingSync } from './accounting-outbox.service.js';
import { isApApprovalRequired, resolveApprovalWorkflow } from './ap-approval.service.js';
import { billJournalLines, recomputeBillPosting } from './supplier-bill-posting.service.js';
import { issueCreditNote, recomputeInvoiceStatus, type CreditNoteLine } from './credit-note.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from './invoice-totals.js';
import { defaultTaxCode } from './tax-code.service.js';
import { getNextDocNumber, getNextCustomerDocNumber } from '../lib/doc-numbering.js';
import { asTenant } from './gulax-tenant-scope.js';

/**
 * The paperwork behind a marketplace order, on both sides.
 * The buyer's supplier bill mirrors the seller's invoice: same lines, same total. The first delivery
 * creates it, a payment the seller confirms pays it, and the seller's credit note reduces it.
 * The stock receipt already credited 2050 (received, not invoiced); the bill clears that, so goods
 * are never counted twice.
 */
type Trx = Transaction<Database>;
export interface OrderLine { title: string; quantity: number; unit_price: number; unit?: string | null }
interface Draft { name: string; unit: string; category: 'STOCK' | 'TRANSPORT'; qty: number; rate: number; tax_pct: number; currency: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);

const orderLines = async (trx: Trx, orderId: string, qty: (i: any) => number): Promise<OrderLine[]> =>
  (await sql<any>`select * from gulax_marketplace_order_items where order_id = ${orderId}::uuid order by sort_order`.execute(trx)).rows
    .map(i => ({ title: i.title, unit: i.unit, quantity: qty(i), unit_price: Number(i.unit_price) })).filter(l => l.quantity > 0);
/** Everything ordered, or only what the buyer kept or refused. */
export const orderedLines = (trx: Trx, orderId: string) => orderLines(trx, orderId, i => Number(i.quantity));
export const acceptedLines = (trx: Trx, orderId: string) => orderLines(trx, orderId, i => Number(i.accepted_qty));
export const refusedLines = (trx: Trx, orderId: string) => orderLines(trx, orderId, i => Number(i.rejected_qty));

/** The seller's invoice as it stands, read with the seller's access. */
const sellerInvoice = (trx: Trx, o: any) => asTenant(trx, o.seller_tenant_id, async () => {
  const inv = await trx.selectFrom('sales_invoices').selectAll().where('tenant_id', '=', o.seller_tenant_id).where('id', '=', o.seller_invoice_id).executeTakeFirstOrThrow();
  const lines = await trx.selectFrom('sales_invoice_lines').selectAll().where('invoice_id', '=', inv.id).orderBy('sort_order').execute();
  return { inv, lines, taxPct: Number(lines[0]?.tax_pct ?? 0), taxCodeId: lines[0]?.tax_code_id ?? null };
});

const creditedOn = async (trx: Trx, tenantId: string, invoiceId: string) => Number((await sql<any>`select coalesce(sum(round(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100), 2)), 0) as n
  from credit_note_lines cl join credit_notes cn on cn.id = cl.credit_note_id where cn.tenant_id = ${tenantId}::uuid and cn.original_invoice_id = ${invoiceId}::uuid and cn.status <> 'VOID'`.execute(trx)).rows[0].n);

/** What the seller holds beyond what the invoice still asks for. An overpayment is left out: FinOps already keeps it as the customer's credit. */
async function owedBack(trx: Trx, o: any): Promise<number> {
  const { inv, lines } = await sellerInvoice(trx, o);
  const extra = Number((await sql<any>`select coalesce(sum(amount), 0) as n from customer_credits where tenant_id = ${o.seller_tenant_id}::uuid and source_invoice_id = ${inv.id}::uuid`.execute(trx)).rows[0].n);
  const stands = Math.max(0, invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1) - await creditedOn(trx, o.seller_tenant_id, inv.id));
  return Math.max(0, r2(Number(inv.received) - extra - stands));
}

const draft = (o: any, goods: OrderLine[], withDelivery: boolean, taxPct: number): Draft[] => [
  ...goods.map(g => ({ name: g.title, unit: g.unit || 'each', category: 'STOCK' as const, qty: g.quantity, rate: g.unit_price, tax_pct: taxPct, currency: o.currency })),
  ...(withDelivery && Number(o.delivery_fee) > 0 ? [{ name: 'Delivery', unit: 'service', category: 'TRANSPORT' as const, qty: 1, rate: Number(o.delivery_fee), tax_pct: taxPct, currency: o.currency }] : []),
];

async function supplierFor(trx: Trx, o: any, actorId: string): Promise<{ id: string; name: string; status: string }> {
  const buyer = o.buyer_tenant_id as string;
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax_mkt_supplier:${buyer}:${o.seller_tenant_id}`}))`.execute(trx);
  // The supplier used last time, even if renamed since; then one with the same name; then a new one.
  const last = (await sql<any>`select s.id, s.name, s.status from gulax_marketplace_orders m
    join supplier_bills b on b.id = m.buyer_bill_id and b.tenant_id = m.buyer_tenant_id join suppliers s on s.id = b.supplier_id and s.tenant_id = b.tenant_id
    where m.buyer_tenant_id = ${buyer}::uuid and m.seller_tenant_id = ${o.seller_tenant_id}::uuid order by m.created_at desc limit 1`.execute(trx)).rows[0];
  if (last) return last;
  const same = (await sql<any>`select id, name, status from suppliers where tenant_id = ${buyer}::uuid and lower(name) = lower(${o.seller_tenant_name}) order by created_at limit 1`.execute(trx)).rows[0];
  if (same) return same;
  return await trx.insertInto('suppliers').values({ tenant_id: buyer, name: o.seller_tenant_name, currency: o.currency, notes: 'Seller on the Gulax marketplace', created_by: actorId } as any)
    .returning(['id', 'name', 'status']).executeTakeFirstOrThrow() as any;
}

const billLog = (trx: Trx, tenantId: string, billId: string, action: string, detail: string, actorId: string | null = null) =>
  trx.insertInto('bill_activity_log').values({ tenant_id: tenantId, bill_id: billId, actor_id: actorId, actor_name: 'Gulax marketplace', action, detail, created_at: new Date() } as any).execute();

async function writeLines(trx: Trx, billId: string, lines: Draft[], taxCodeId: string | null) {
  await trx.insertInto('supplier_bill_lines').values(lines.map((l, i) => ({
    bill_id: billId, description: l.name, category: l.category, qty: l.qty, unit_price: l.rate, tax_rate: l.tax_pct, tax_code_id: taxCodeId, sort_order: i,
  })) as any).execute();
}
const totals = (lines: Draft[], currency: string) => ({ total: invoiceGrandTotal(lines, currency, 1), ...invoiceNetAndTax(lines, currency, 1) });

/** The buyer's bill for an order, once. Runs with the buyer's access, with the order locked, when goods first arrive. */
export async function billBuyer(trx: Trx, o: any, actorId: string): Promise<{ id: string; number: string }> {
  if (o.buyer_bill_id) return { id: o.buyer_bill_id, number: o.buyer_bill_number };
  const buyer = o.buyer_tenant_id as string;
  const { taxPct } = await sellerInvoice(trx, o);
  const lines = draft(o, await orderedLines(trx, o.id), true, taxPct);
  const { total, net, tax } = totals(lines, o.currency);
  const supplier = await supplierFor(trx, o, actorId);
  // Tax is only claimed when the buyer's own default treatment is for the same rate.
  const code = tax > 0 ? await defaultTaxCode(trx, buyer, 'PURCHASE') : undefined;
  const taxCodeId = code && Number(code.rate) === taxPct ? code.id : null;

  // A blocked supplier's bill waits as a draft; the goods are still counted in.
  let status = supplier.status === 'blocked' || total <= 0 ? 'DRAFT' : 'POSTED';
  let workflowId: string | null = null;
  if (status === 'POSTED' && await isApApprovalRequired(trx, buyer)) {
    const w = await resolveApprovalWorkflow(trx, buyer, total);
    if (w) { status = 'PENDING_APPROVAL'; workflowId = w.id; }
  }
  const number = await getNextCustomerDocNumber(trx, buyer, supplier.id, 'bill', 'suppliers') || await getNextDocNumber(trx, buyer, 'bill');
  const bill = await trx.insertInto('supplier_bills').values({
    tenant_id: buyer, bill_number: number, supplier_id: supplier.id, supplier_name: supplier.name, bill_date: today(), due_date: today(), status, currency: o.currency,
    subtotal: net, tax_amount: tax, total, paid_amount: 0, created_by: actorId, approval_workflow_id: workflowId, submitted_for_approval_at: workflowId ? new Date() : null,
    notes: `Marketplace order ${o.order_number}, seller's invoice ${o.seller_invoice_number}`,
  } as any).returningAll().executeTakeFirstOrThrow();
  await writeLines(trx, bill.id, lines, taxCodeId);
  if (status === 'POSTED') {
    await GLService.post(buyer, {
      entryDate: today(), description: `Supplier bill: ${number}`, reference: number, sourceModule: 'AP', sourceId: bill.id, createdBy: actorId, postingKey: `ap.bill:${bill.id}`,
      lines: billJournalLines({ ...await recomputeBillPosting(trx, buyer, bill.id), total, currency: o.currency }),
    }, trx);
    await enqueueAccountingSync(trx, buyer, 'BILL', bill.id);
  }
  await billLog(trx, buyer, bill.id, 'created', `Bill ${number} created as ${status} from marketplace order ${o.order_number}`, actorId);
  await FinanceAdapter.supplierBill(trx, buyer, bill.id);
  await sql`update gulax_marketplace_orders set buyer_bill_id = ${bill.id}::uuid, buyer_bill_number = ${number} where id = ${o.id}::uuid and buyer_tenant_id = ${buyer}::uuid`.execute(trx);
  await payBill(trx, { ...o, buyer_bill_id: bill.id, buyer_bill_number: number });
  return { id: bill.id, number };
}

/** Records on the buyer's bill what the seller has confirmed receiving. Anything the buyer already recorded is not added again. */
async function payBill(trx: Trx, o: any) {
  const received = Number((await sellerInvoice(trx, o)).inv.received);
  const buyer = o.buyer_tenant_id as string;
  await asTenant(trx, buyer, async () => {
    const bill = await trx.selectFrom('supplier_bills').selectAll().where('tenant_id', '=', buyer).where('id', '=', o.buyer_bill_id).forUpdate().executeTakeFirst();
    if (!bill || !['POSTED', 'PARTIAL'].includes(bill.status)) return;
    const open = Number(bill.total) - Number(bill.paid_amount) - Number(bill.credited_amount);
    const amount = r2(Math.min(received - Number(bill.paid_amount), open));
    if (amount < 0.01) return;
    const pay = await trx.insertInto('bill_payments').values({
      tenant_id: buyer, bill_id: bill.id, amount, currency: bill.currency, payment_date: today(), method: o.payment_method, reference: o.payment_reference ?? null,
      note: `Confirmed by ${o.seller_tenant_name} for ${o.order_number}`, request_key: `mkt:${o.id}:${received}`,
    } as any).returning('id').executeTakeFirstOrThrow();
    await trx.updateTable('supplier_bills').set({ paid_amount: r2(Number(bill.paid_amount) + amount), status: open - amount < 0.01 ? 'PAID' : 'PARTIAL', updated_at: new Date() })
      .where('tenant_id', '=', buyer).where('id', '=', bill.id).execute();
    await GLService.post(buyer, {
      entryDate: today(), description: `Bill payment: ${bill.bill_number}`, reference: bill.bill_number, sourceModule: 'AP', sourceId: bill.id, postingKey: `ap.payment:${pay.id}`,
      lines: [
        { accountCode: '2000', debit: amount, credit: 0, description: 'Clear AP', currency: bill.currency, exchangeRate: 1 },
        { accountCode: '1010', debit: 0, credit: amount, description: 'Cash paid', currency: bill.currency, exchangeRate: 1 },
      ],
    }, trx);
    await billLog(trx, buyer, bill.id, 'payment_recorded', `Payment of ${amount} ${bill.currency} confirmed by the seller`);
    await enqueueAccountingSync(trx, buyer, 'BILL', bill.id);
    await enqueueAccountingSync(trx, buyer, 'BILL_PAYMENT', pay.id);
  });
}

/** Called whenever an invoice is paid: if it is for a marketplace order already billed, the buyer's bill is paid too. */
export async function mirrorInvoicePayment(trx: Trx, sellerId: string, invoiceId: string) {
  // Locked, so a payment and a delivery at the same moment can't each miss the other.
  const o = (await sql<any>`select * from gulax_marketplace_orders where seller_invoice_id = ${invoiceId}::uuid and seller_tenant_id = ${sellerId}::uuid for update`.execute(trx)).rows[0];
  if (o?.buyer_bill_id) await payBill(trx, o);
}
/** Called when a held bill is approved: the order may have been paid in the meantime. */
export async function settleMarketplaceBill(trx: Trx, buyerId: string, billId: string) {
  const o = (await sql<any>`select * from gulax_marketplace_orders where buyer_bill_id = ${billId}::uuid and buyer_tenant_id = ${buyerId}::uuid`.execute(trx)).rows[0];
  if (o) await payBill(trx, o);
}

/**
 * The seller's credit note for goods that came back, and the same reduction on the buyer's bill.
 * `goods` is what came back; `rest` means nothing of the order stands any more, so delivery is credited too.
 * Returns what the seller now owes back to the buyer. Runs with the seller's access.
 */
export async function creditOrder(trx: Trx, o: any, goods: OrderLine[], rest: boolean, reason: string, actor: { sub: string; name?: string }) {
  const seller = o.seller_tenant_id as string;
  // Locked first, as a payment does, so a payment and a credit can't both see the old balance.
  await trx.selectFrom('sales_invoices').select('id').where('tenant_id', '=', seller).where('id', '=', o.seller_invoice_id).forUpdate().executeTakeFirstOrThrow();
  const { inv, lines: invoiceLines, taxPct, taxCodeId } = await sellerInvoice(trx, o);
  const fx = Number(inv.exchange_rate) || 1;
  const invoiceTotal = invoiceGrandTotal(invoiceLines, inv.currency, fx);
  const lines = draft(o, goods, rest, taxPct);
  const { total } = totals(lines, o.currency);
  // The seller may have credited some of this by hand already: never credit more than the invoice.
  const left = r2(invoiceTotal - await creditedOn(trx, seller, inv.id));
  const asNote = (l: { name: string; unit: string; rate: number; qty: number }, i: number): CreditNoteLine =>
    ({ description: null, name: l.name, unit: l.unit, rate: l.rate, qty: l.qty, tax_pct: taxPct, tax_code_id: taxCodeId, line_group: 'other', currency: inv.currency, sort_order: i });
  let note: { id: string; credit_note_number: string } | null = null;
  if (left >= 0.01 && !['Void', 'Draft'].includes(inv.status)) {
    const noteLines = total <= left + 0.01 ? lines.map(asNote) : [asNote({ name: `Balance of ${o.order_number}`, unit: 'each', rate: r2(left / (1 + taxPct / 100)), qty: 1 }, 0)];
    note = await issueCreditNote(trx, seller, {
      invoiceId: inv.id, customerId: inv.customer_id, clientName: o.buyer_tenant_name, currency: inv.currency, exchangeRate: fx, reason,
      notes: `Marketplace order ${o.order_number}`, lines: noteLines, actorId: actor.sub, actorName: actor.name ?? null,
    });
  }
  const refundDue = await owedBack(trx, o);
  await asTenant(trx, o.buyer_tenant_id, () => creditBill(trx, o, lines, rest, note?.credit_note_number ?? o.order_number));
  return { note, refundDue };
}

async function creditBill(trx: Trx, o: any, lines: Draft[], rest: boolean, reference: string) {
  if (!o.buyer_bill_id) return;
  const buyer = o.buyer_tenant_id as string;
  const bill = await trx.selectFrom('supplier_bills').selectAll().where('tenant_id', '=', buyer).where('id', '=', o.buyer_bill_id).forUpdate().executeTakeFirst();
  if (!bill || bill.status === 'VOID') return;
  const taxCodeId = (await trx.selectFrom('supplier_bill_lines').select('tax_code_id').where('bill_id', '=', bill.id).orderBy('sort_order').executeTakeFirst())?.tax_code_id ?? null;

  if (!['POSTED', 'PARTIAL', 'PAID'].includes(bill.status)) {
    // Not in the ledger yet: cancel it, or leave only what the buyer kept.
    if (rest) await trx.updateTable('supplier_bills').set({ status: 'VOID', updated_at: new Date() } as any).where('tenant_id', '=', buyer).where('id', '=', bill.id).execute();
    else {
      const kept = draft(o, await acceptedLines(trx, o.id), true, lines[0]?.tax_pct ?? 0);
      const t = totals(kept, o.currency);
      await trx.deleteFrom('supplier_bill_lines').where('bill_id', '=', bill.id).execute();
      await writeLines(trx, bill.id, kept, taxCodeId);
      await trx.updateTable('supplier_bills').set({ subtotal: t.net, tax_amount: t.tax, total: t.total, updated_at: new Date() } as any).where('tenant_id', '=', buyer).where('id', '=', bill.id).execute();
    }
    await billLog(trx, buyer, bill.id, rest ? 'voided' : 'updated', rest ? `Order ${o.order_number} was returned` : `Refused units taken off (${reference})`);
    await FinanceAdapter.supplierBill(trx, buyer, bill.id);
    return;
  }

  const amount = r2(Math.min(totals(lines, o.currency).total, Number(bill.total) - Number(bill.credited_amount)));
  if (amount < 0.01) return;
  // The mirror image of the bill's own journal, for these lines only.
  const recoverable = taxCodeId ? (await trx.selectFrom('tax_codes').select('input_tax_recoverable').where('tenant_id', '=', buyer).where('id', '=', taxCodeId).executeTakeFirst())?.input_tax_recoverable ?? false : false;
  const credit = new Map<string, number>();
  const add = (code: string, n: number) => { if (n) credit.set(code, r2((credit.get(code) ?? 0) + n)); };
  for (const l of lines) {
    const t = totals([l], o.currency);
    const account = l.category === 'STOCK' ? '2050' : '5002';
    add(account, t.net);
    add(recoverable ? '1150' : account === '2050' ? '5010' : account, t.tax);
  }
  // A bill the buyer edited may be smaller than the credit: the goods still clear, the difference is a cost.
  add('5010', -r2([...credit.values()].reduce((s, n) => s + n, 0) - amount));
  const meta = { currency: bill.currency, exchangeRate: 1 };
  await GLService.post(buyer, {
    entryDate: today(), description: `Supplier credit: ${reference}`, reference, sourceModule: 'AP', sourceId: bill.id, postingKey: `ap.credit:${bill.id}:${reference}`,
    lines: [
      { accountCode: '2000', debit: amount, credit: 0, description: 'Supplier payable reduced', ...meta },
      ...[...credit].filter(([, n]) => n !== 0).map(([accountCode, n]) => ({ accountCode, debit: n < 0 ? -n : 0, credit: n > 0 ? n : 0, description: 'Purchase reversed', ...meta })),
    ],
  }, trx);
  const credited = r2(Number(bill.credited_amount) + amount);
  const settled = Number(bill.paid_amount) + credited;
  await trx.updateTable('supplier_bills').set({ credited_amount: credited, status: settled >= Number(bill.total) - 0.005 ? 'PAID' : 'PARTIAL', updated_at: new Date() })
    .where('tenant_id', '=', buyer).where('id', '=', bill.id).execute();
  await billLog(trx, buyer, bill.id, 'credited', `Credit of ${amount} ${bill.currency} from ${o.seller_tenant_name} (${reference})`);
  await enqueueAccountingSync(trx, buyer, 'BILL', bill.id);
}

/**
 * The seller has paid the buyer back: the invoice holds less money, and receivables and bank go back to where they belong.
 * Runs with the seller's access and the order locked. Returns null when FinOps shows nothing left to pay back.
 */
export async function paySellerRefund(trx: Trx, o: any, b: { method: string; reference?: string | null; request_key: string }, actor: { sub: string; name?: string }) {
  const seller = o.seller_tenant_id as string;
  await trx.selectFrom('sales_invoices').select('id').where('tenant_id', '=', seller).where('id', '=', o.seller_invoice_id).forUpdate().executeTakeFirstOrThrow();
  const amount = await owedBack(trx, o);
  if (amount < 0.01) return null;
  const { inv } = await sellerInvoice(trx, o);
  const pay = await trx.insertInto('invoice_payments').values({
    tenant_id: seller, invoice_id: inv.id, amount: -amount, method: b.method, payment_date: today(), request_key: `mkt-refund:${o.id}:${b.request_key}`,
    note: `Refund to ${o.buyer_tenant_name} for ${o.order_number}${b.reference ? `, ${b.reference}` : ''}`, created_by: actor.sub,
  } as any).returning('id').executeTakeFirstOrThrow();
  await trx.updateTable('sales_invoices').set({ received: r2(Number(inv.received) - amount), updated_at: new Date() } as any).where('tenant_id', '=', seller).where('id', '=', inv.id).execute();
  await recomputeInvoiceStatus(trx, seller, inv.id);
  // The ledger is kept in the workspace's own currency, as the payment was.
  const ts = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', seller).executeTakeFirst();
  const settings: any = typeof ts?.settings === 'string' ? JSON.parse(ts.settings) : ts?.settings;
  const fx = Number(inv.exchange_rate) || 1;
  const n = inv.currency.toUpperCase() !== String(settings?.company?.currency || 'TZS').toUpperCase() ? r2(amount * fx) : amount;
  const meta = { currency: inv.currency, exchangeRate: fx };
  await GLService.post(seller, {
    entryDate: today(), description: `Refund paid: ${inv.invoice_number}`, reference: inv.invoice_number, sourceModule: 'AR', sourceId: inv.id, createdBy: actor.sub, postingKey: `ar.refund:${pay.id}`,
    lines: [
      { accountCode: '1100', debit: n, credit: 0, description: `Refund for ${o.order_number}`, ...meta },
      { accountCode: '1010', debit: 0, credit: n, description: 'Cash refunded', ...meta },
    ],
  }, trx);
  await trx.insertInto('invoice_activity_log').values({
    tenant_id: seller, invoice_id: inv.id, actor_id: actor.sub, actor_name: actor.name ?? null, action: 'refund_paid', detail: `Refund of ${amount} ${inv.currency} recorded for ${o.order_number}`,
  } as any).execute();
  await enqueueAccountingSync(trx, seller, 'INVOICE', inv.id);
  return { amount, paymentId: pay.id };
}

/** The buyer has the refund: the bill holds less payment and the money is back in the bank. Runs with the buyer's access. */
export async function receiveBuyerRefund(trx: Trx, o: any, refund: { id: string; amount: unknown; method: string; reference: string | null }, actor: { sub: string }) {
  const buyer = o.buyer_tenant_id as string;
  if (!o.buyer_bill_id) return null;
  const bill = await trx.selectFrom('supplier_bills').selectAll().where('tenant_id', '=', buyer).where('id', '=', o.buyer_bill_id).forUpdate().executeTakeFirst();
  if (!bill || !['POSTED', 'PARTIAL', 'PAID'].includes(bill.status)) return null;
  // Only what this side recorded as paid too much: a bill that was never paid here has nothing to take back.
  const amount = r2(Math.min(Number(refund.amount), Number(bill.paid_amount) - Math.max(0, Number(bill.total) - Number(bill.credited_amount))));
  if (amount < 0.01) return null;
  const pay = await trx.insertInto('bill_payments').values({
    tenant_id: buyer, bill_id: bill.id, amount: -amount, currency: bill.currency, payment_date: today(), method: refund.method, reference: refund.reference,
    note: `Refund from ${o.seller_tenant_name} for ${o.order_number}`, request_key: `mkt-refund:${refund.id}`, created_by: actor.sub,
  } as any).returning('id').executeTakeFirstOrThrow();
  await trx.updateTable('supplier_bills').set({ paid_amount: r2(Number(bill.paid_amount) - amount), updated_at: new Date() }).where('tenant_id', '=', buyer).where('id', '=', bill.id).execute();
  await GLService.post(buyer, {
    entryDate: today(), description: `Supplier refund: ${bill.bill_number}`, reference: bill.bill_number, sourceModule: 'AP', sourceId: bill.id, createdBy: actor.sub, postingKey: `ap.refund:${pay.id}`,
    lines: [
      { accountCode: '1010', debit: amount, credit: 0, description: 'Refund received', currency: bill.currency, exchangeRate: 1 },
      { accountCode: '2000', debit: 0, credit: amount, description: 'Supplier balance settled', currency: bill.currency, exchangeRate: 1 },
    ],
  }, trx);
  await billLog(trx, buyer, bill.id, 'refund_received', `Refund of ${amount} ${bill.currency} from ${o.seller_tenant_name}`, actor.sub);
  await enqueueAccountingSync(trx, buyer, 'BILL', bill.id);
  return pay.id;
}

/** Where the money stands on this side's own document: the buyer's bill, or the seller's invoice. */
export async function orderPaperwork(trx: Trx, o: any, side: 'buyer' | 'seller') {
  const figures = (total: number, paid: number, credited: number) => ({ total: r2(total), paid: r2(paid), credited: r2(credited), due: Math.max(0, r2(total - paid - credited)) });
  if (side === 'buyer') {
    if (!o.buyer_bill_id) return null;
    const b = await trx.selectFrom('supplier_bills').select(['id', 'bill_number', 'status', 'total', 'paid_amount', 'credited_amount']).where('tenant_id', '=', o.buyer_tenant_id).where('id', '=', o.buyer_bill_id).executeTakeFirst();
    return b ? { kind: 'bill' as const, id: b.id, number: b.bill_number, status: b.status, ...figures(Number(b.total), Number(b.paid_amount), Number(b.credited_amount)) } : null;
  }
  const { inv, lines } = await sellerInvoice(trx, o);
  return { kind: 'invoice' as const, id: inv.id, number: inv.invoice_number, status: inv.status, ...figures(invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1), Number(inv.received), await creditedOn(trx, o.seller_tenant_id, inv.id)) };
}
