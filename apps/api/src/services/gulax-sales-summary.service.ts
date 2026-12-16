import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { invoiceGrandTotal } from './invoice-totals.js';
import { MARKETPLACE_SOURCE } from './gulax-store-orders.service.js';

/**
 * The sales figures a business may show a lender. Every number comes from records the business already
 * keeps: its issued invoices with their payments and posted credit notes, and its counter (POS) sales
 * with their voids and returns.
 *
 * For every sale: gross = settled + refunded + outstanding. So the totals tie to each other, per channel
 * and per month as well. Nothing is netted or estimated; what can't be counted is listed in data_gaps.
 */

type Trx = Transaction<Database>;
export type SalesChannel = 'counter' | 'online_store' | 'marketplace' | 'workshop' | 'hire' | 'other';
interface Sale { channel: SalesChannel; month: string; gross: number; settled: number; refunded: number; outstanding: number }
export interface SalesBucket { gross: number; settled: number; refunds: number; outstanding: number; sales: number }

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);
const DAY_ZONE = 'Africa/Dar_es_Salaam';

function bucket(sales: Sale[]): SalesBucket {
  const t = sales.reduce((a, s) => ({ gross: a.gross + s.gross, settled: a.settled + s.settled, refunds: a.refunds + s.refunded, outstanding: a.outstanding + s.outstanding }),
    { gross: 0, settled: 0, refunds: 0, outstanding: 0 });
  return { gross: r2(t.gross), settled: r2(t.settled), refunds: r2(t.refunds), outstanding: r2(t.outstanding), sales: sales.length };
}

function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

export async function buildSalesSummary(trx: Trx, tenantId: string, p: { from: string; to: string; currency: string }) {
  const { from, to, currency } = p;
  const invoiceDay = sql`coalesce(i.bill_date, (i.created_at at time zone ${DAY_ZONE})::date)`;
  const inPeriod = sql`${invoiceDay} between ${from}::date and ${to}::date`;
  // Status text is mixed case across the apps that write invoices.
  const issued = sql`lower(i.status) not in ('draft', 'void', 'voided', 'cancelled')`;

  const invoices = (await sql<any>`
    select i.id, i.received, i.exchange_rate, to_char(${invoiceDay}, 'YYYY-MM') as month,
      o.source as order_source, o.status as order_status, o.payment_verification_status as verification,
      exists (select 1 from gulax_hire_contracts h where h.tenant_id = i.tenant_id and h.invoice_id = i.id) as is_hire,
      exists (select 1 from finance_job_cards j where j.tenant_id = i.tenant_id and j.work_id = i.industry_work_id) as is_job
    from sales_invoices i
    left join lateral (select source, status, payment_verification_status from gulax_store_orders o
      where o.tenant_id = i.tenant_id and o.invoice_id = i.id order by o.created_at desc limit 1) o on true
    where i.tenant_id = ${tenantId}::uuid and upper(i.currency) = ${currency} and ${issued} and ${inPeriod}`.execute(trx)).rows;
  const ids = invoices.map(i => i.id as string);

  const lines = ids.length ? (await sql<any>`select l.invoice_id, l.qty, l.rate, l.tax_pct, l.currency from sales_invoice_lines l
    join sales_invoices i on i.id = l.invoice_id and i.tenant_id = ${tenantId}::uuid where l.invoice_id = any(${ids}::uuid[])`.execute(trx)).rows : [];
  const linesOf = new Map<string, any[]>();
  for (const l of lines) linesOf.set(l.invoice_id, [...(linesOf.get(l.invoice_id) ?? []), l]);

  const credits = new Map<string, number>(ids.length ? (await sql<any>`
    select cn.original_invoice_id as id, round(sum(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100)), 2) as credited
    from credit_notes cn join credit_note_lines cl on cl.credit_note_id = cn.id
    where cn.tenant_id = ${tenantId}::uuid and cn.status = 'POSTED' and cn.original_invoice_id = any(${ids}::uuid[])
    group by cn.original_invoice_id`.execute(trx)).rows.map(c => [c.id as string, num(c.credited)]) : []);

  const sales: Sale[] = [];
  let unverified = 0, unverifiedCount = 0, cancelledPaid = 0;
  for (const i of invoices) {
    const total = r2(invoiceGrandTotal(linesOf.get(i.id) ?? [], currency, num(i.exchange_rate) || 1));
    if (total <= 0) continue;
    if (i.order_status === 'cancelled') { if (num(i.received) > 0) cancelledPaid += num(i.received); continue; }
    if (['unverified', 'rejected'].includes(i.verification)) { unverified += total; unverifiedCount++; continue; }
    const refunded = Math.min(total, credits.get(i.id) ?? 0);
    const settled = Math.max(0, Math.min(num(i.received), total - refunded));
    const channel: SalesChannel = i.is_hire ? 'hire' : i.is_job ? 'workshop' : i.order_source === MARKETPLACE_SOURCE ? 'marketplace'
      : i.order_source === 'pos' ? 'counter' : i.order_source ? 'online_store' : 'other';
    sales.push({ channel, month: i.month, gross: total, settled: r2(settled), refunded: r2(refunded), outstanding: r2(total - refunded - settled) });
  }

  // Counter sales never become invoices; they are paid at the till, so nothing is outstanding.
  const soldDay = sql`(s.sold_at at time zone ${DAY_ZONE})::date`;
  const counter = (await sql<any>`
    select s.status, s.grand_total, s.discount_total, to_char(${soldDay}, 'YYYY-MM') as month,
      coalesce((select sum(r.refund_total) from pos_sale_line_returns r where r.tenant_id = s.tenant_id and r.sale_id = s.id), 0) as returned
    from pos_sales s
    where s.tenant_id = ${tenantId}::uuid and upper(s.currency) = ${currency} and s.status <> 'VOIDED' and ${soldDay} between ${from}::date and ${to}::date`.execute(trx)).rows;
  let discounts = 0;
  for (const s of counter) {
    const gross = r2(num(s.grand_total));
    if (gross <= 0) continue;
    discounts += num(s.discount_total);
    const refunded = s.status === 'REFUNDED' ? gross : r2(Math.min(gross, num(s.returned)));
    sales.push({ channel: 'counter', month: s.month, gross, settled: r2(gross - refunded), refunded, outstanding: 0 });
  }

  const reversals = ids.length ? num((await sql<any>`select coalesce(sum(-amount), 0) as t from invoice_payments
    where tenant_id = ${tenantId}::uuid and reverses_payment_id is not null and invoice_id = any(${ids}::uuid[])`.execute(trx)).rows[0]?.t) : 0;
  // A deposit still held is owed back to the customer. One already used on the invoice is counted there.
  const deposits = num((await sql<any>`select coalesce(sum(greatest(0, deposit_held - deposit_applied - deposit_refunded)), 0) as t from gulax_hire_contracts
    where tenant_id = ${tenantId}::uuid and upper(currency) = ${currency} and status <> 'cancelled'
      and (created_at at time zone ${DAY_ZONE})::date between ${from}::date and ${to}::date`.execute(trx)).rows[0]?.t);

  const otherCurrencies = (await sql<any>`
    select currency, sum(n)::int as n from (
      select upper(i.currency) as currency, count(*) as n from sales_invoices i where i.tenant_id = ${tenantId}::uuid and upper(i.currency) <> ${currency} and ${issued} and ${inPeriod} group by 1
      union all
      select upper(s.currency), count(*) from pos_sales s where s.tenant_id = ${tenantId}::uuid and upper(s.currency) <> ${currency} and s.status <> 'VOIDED'
        and ${soldDay} between ${from}::date and ${to}::date group by 1) x
    group by currency order by currency`.execute(trx)).rows;
  const looseCredits = num((await sql<any>`select count(*)::int as n from credit_notes where tenant_id = ${tenantId}::uuid and status = 'POSTED' and original_invoice_id is null
    and upper(currency) = ${currency} and credit_date between ${from}::date and ${to}::date`.execute(trx)).rows[0]?.n);

  const money = (n: number) => `${currency} ${r2(n).toLocaleString('en-US')}`;
  const gaps: string[] = [];
  if (unverifiedCount) gaps.push(`${unverifiedCount} order${unverifiedCount === 1 ? '' : 's'} worth ${money(unverified)} left out: the payment has not been verified.`);
  if (deposits > 0) gaps.push(`${money(deposits)} in refundable hire deposits left out: it is owed back to customers.`);
  if (cancelledPaid > 0) gaps.push(`${money(cancelledPaid)} received on cancelled orders left out: it is due back to customers.`);
  for (const c of otherCurrencies) gaps.push(`${c.n} sale${Number(c.n) === 1 ? '' : 's'} in ${c.currency} left out: this summary covers ${currency} only.`);
  if (looseCredits) gaps.push(`${looseCredits} credit note${looseCredits === 1 ? '' : 's'} not linked to an invoice; not deducted.`);
  if (invoices.length) gaps.push('Discounts are known for counter sales only. Invoices record the price after any discount.');
  if (!sales.length) gaps.push('No sales were recorded in this period.');

  const all = bucket(sales);
  const channels = Object.fromEntries((['counter', 'online_store', 'marketplace', 'workshop', 'hire', 'other'] as SalesChannel[])
    .map(c => [c, bucket(sales.filter(s => s.channel === c))] as const).filter(([, b]) => b.sales > 0));
  const trend = monthsBetween(from, to).map(month => ({ month, ...bucket(sales.filter(s => s.month === month)) }));
  const summary = {
    period_start: from, period_end: to, currency,
    gross_sales: all.gross, net_settled_sales: all.settled, refunds_total: all.refunds, reversals_total: r2(reversals), discounts_total: r2(discounts),
    outstanding_receivables: all.outstanding, verified_order_count: sales.filter(s => s.settled > 0).length,
    excluded_deposits_total: r2(deposits), excluded_unverified_total: r2(unverified),
    channel_breakdown: channels, monthly_trend: trend, data_gaps: gaps,
    methodology_notes: 'Built from issued invoices with their recorded payments and posted credit notes, plus counter sales with their returns. Dated by invoice or sale date. '
      + 'Amounts include tax. Settled means money received, up to the invoice value after credit notes. Gross equals settled plus refunds plus outstanding. Drafts, voids and cancelled orders are left out. No customer is named.',
  };
  return { ...summary, immutable_hash: createHash('sha256').update(JSON.stringify({ tenantId, ...summary })).digest('hex') };
}
