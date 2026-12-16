import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { billableSeats, periodBounds, prorationFactor, nextInvoiceNumber, type InvoiceLine } from './subscription-billing.service.js';

/**
 * Gulax bundles in the billing sandbox (migration 1047).
 *
 * Activation copies the agreed price, grants the bundle's apps (hasOfferGrant in middleware/entitlement.ts) and bills through the platform's own subscription invoices: the rest of this period now, then a
 * line on each period invoice. Message overage is metered from the messages the platform really sent.
 * A workspace never reports its own usage or sets its own rate.
 *
 * Grants only ever add. Cancelling a bundle leaves every app the workspace holds another way alone.
 */

type Trx = Transaction<Database>;
export class OfferError extends Error { constructor(public statusCode: number, message: string, public detail: Record<string, unknown> = {}) { super(message); } }
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
const json = (v: any) => (typeof v === 'string' ? JSON.parse(v) : v);
const LIVE = ['trial', 'active', 'grace'];

interface Snapshot { name: string; currency: string; monthly: number; annual: number; seat: number; branch: number; included_messages: number; message_rate: number; apps: string[] }
type Cycle = 'monthly' | 'annual';
const snapshotOf = (o: any): Snapshot => ({ name: o.name, currency: o.currency, monthly: num(o.base_price_monthly), annual: num(o.base_price_annual), seat: num(o.extra_seat_price),
  branch: num(o.extra_branch_price), included_messages: num(o.included_messages), message_rate: num(o.overage_message_rate), apps: json(o.included_apps) ?? [] });

/** Shillings have no cents. */
const whole = (n: number, currency: string) => (currency === 'TZS' ? Math.round(n) : r2(n));
function charges(s: Snapshot, seats: number, branches: number, cycle: Cycle, factor = 1) {
  const m = cycle === 'annual' ? 12 : 1;
  return [
    { type: 'subscription_base', label: s.name, qty: 1, rate: whole((cycle === 'annual' ? s.annual : s.monthly) * factor, s.currency) },
    { type: 'extra_seat', label: `${s.name}: extra seat`, qty: seats, rate: whole(s.seat * m * factor, s.currency) },
    { type: 'extra_branch', label: `${s.name}: extra branch`, qty: branches, rate: whole(s.branch * m * factor, s.currency) },
  ].filter(c => c.qty > 0 && c.rate > 0).map(c => ({ ...c, amount: r2(c.qty * c.rate) }));
}

export async function inBillingSandbox(trx: Trx, tenantId: string) {
  return !!(await sql`select 1 from gulax_offer_sandbox_workspaces where tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0];
}

async function tenantCycle(trx: Trx, tenantId: string) {
  const t = await trx.selectFrom('tenants').select(['plan', 'billing_cycle', 'created_at']).where('id', '=', tenantId).executeTakeFirstOrThrow();
  const cycle = (t.billing_cycle ?? 'monthly') as Cycle;
  return { plan: t.plan, cycle, anniversary: cycle === 'annual' && t.created_at ? new Date(t.created_at as any).getUTCMonth() : undefined };
}

/** What activating (or changing) the bundle costs today, and each period after. Nothing is written. */
export async function previewOffer(trx: Trx, tenantId: string, code: string, b: { extra_seats: number; extra_branches: number }, now = new Date()) {
  const offer = (await sql<any>`select * from gulax_commercial_offers where code = ${code}`.execute(trx)).rows[0];
  if (!offer || offer.status === 'retired') throw new OfferError(404, 'That bundle is not available');
  const { cycle, anniversary, plan } = await tenantCycle(trx, tenantId);
  const sub = (await sql<any>`select * from gulax_tenant_offer_subscriptions where tenant_id = ${tenantId}::uuid and offer_code = ${code}`.execute(trx)).rows[0] ?? null;
  const ended = !sub || !sub.price_snapshot || !LIVE.includes(sub.status) || (sub.ends_at && new Date(sub.ends_at) <= now);
  // A live bundle keeps the price it was bought at.
  const snap: Snapshot = ended ? snapshotOf(offer) : json(sub.price_snapshot);
  const factor = prorationFactor(now, cycle, anniversary);
  const added = ended ? { seats: b.extra_seats, branches: b.extra_branches } : { seats: Math.max(0, b.extra_seats - sub.extra_seats), branches: Math.max(0, b.extra_branches - sub.extra_branches) };
  const today = charges(snap, added.seats, added.branches, cycle, factor).filter(c => ended || c.type !== 'subscription_base');
  const recurring = charges(snap, b.extra_seats, b.extra_branches, cycle);
  const sum = (l: { amount: number }[]) => r2(l.reduce((s, c) => s + c.amount, 0));
  return { offer, sub, ended, snap, cycle, anniversary, plan, today, charge_today: sum(today), recurring, recurring_total: sum(recurring), version: ended ? num(offer.version) : num(sub.offer_version) };
}

export async function activateOffer(trx: Trx, tenantId: string, actor: string, code: string, b: { extra_seats: number; extra_branches: number; confirm_charge: number }, now = new Date()) {
  // One change at a time per workspace, so a double click can't bill twice.
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax-offer:${tenantId}`}))`.execute(trx);
  if (!await inBillingSandbox(trx, tenantId)) throw new OfferError(409, 'Bundles are not on sale yet. These are sample prices.', { code: 'SANDBOX_ONLY' });
  const p = await previewOffer(trx, tenantId, code, b, now);
  const unchanged = !p.ended && !p.sub.ends_at && p.sub.extra_seats === b.extra_seats && p.sub.extra_branches === b.extra_branches;
  if (unchanged) return { subscription: p.sub, invoice: null, charged: 0, replayed: true };
  if (Math.abs(p.charge_today - b.confirm_charge) > 0.005) throw new OfferError(409, `The charge today is ${p.snap.currency} ${p.charge_today.toLocaleString('en-US')}. Check it and confirm again.`, { charge_today: p.charge_today, currency: p.snap.currency });

  const sub = (await sql<any>`
    insert into gulax_tenant_offer_subscriptions (tenant_id, offer_code, status, billing_cycle, extra_seats, extra_branches, activated_by, activated_at, updated_at, offer_version, price_snapshot)
    values (${tenantId}::uuid, ${code}, 'active', ${p.cycle}, ${b.extra_seats}, ${b.extra_branches}, ${actor}::uuid, ${now}, ${now}, ${p.version}, ${JSON.stringify(p.snap)}::jsonb)
    on conflict (tenant_id, offer_code) do update set status = 'active', billing_cycle = excluded.billing_cycle, extra_seats = excluded.extra_seats, extra_branches = excluded.extra_branches,
      activated_by = excluded.activated_by, activated_at = case when ${p.ended} then excluded.activated_at else gulax_tenant_offer_subscriptions.activated_at end,
      offer_version = excluded.offer_version, price_snapshot = excluded.price_snapshot, cancelled_at = null, ends_at = null, updated_at = excluded.updated_at
    returning *`.execute(trx)).rows[0];
  if (!p.today.length) return { subscription: sub, invoice: null, charged: 0, replayed: false };

  const { start, end, key } = periodBounds(now, p.cycle, p.anniversary);
  const events = [];
  for (const c of p.today) events.push(await writeEvent(trx, tenantId, sub.id, `offer:${sub.id}:${key}`, c, p.snap.currency, monthKey(now)));
  const lines: InvoiceLine[] = p.today.map(c => ({ description: `${c.label}${c.qty > 1 ? ` × ${c.qty}` : ''} — ${iso(now)} to ${iso(end)} (sandbox)`, quantity: c.qty, unit_price: c.rate, amount: c.amount, kind: 'proration' }));
  const invoice = await trx.insertInto('subscription_invoices').values({
    tenant_id: tenantId, invoice_number: await nextInvoiceNumber(trx, tenantId, key), plan_code: p.plan, seats: await billableSeats(trx, tenantId), currency: p.snap.currency, amount: p.charge_today, addons_amount: p.charge_today,
    period_start: iso(start), period_end: iso(end), due_date: iso(now), status: 'due', kind: 'proration', line_items: JSON.stringify(lines),
  } as any).returningAll().executeTakeFirstOrThrow();
  await sql`update gulax_billable_events set status = 'invoiced', invoice_id = ${invoice.id}::uuid where tenant_id = ${tenantId}::uuid and id = any(${events}::uuid[])`.execute(trx);
  return { subscription: sub, invoice, charged: p.charge_today, replayed: false };
}

/** A charge already written under the same source gets the next version (seats added later the same period). */
async function writeEvent(trx: Trx, tenantId: string, subId: string, source: string, c: { type: string; qty: number; rate: number; amount: number }, currency: string, period: string): Promise<string> {
  return (await sql<{ id: string }>`insert into gulax_billable_events (tenant_id, subscription_id, source_transaction_id, charge_type, event_version, quantity, unit_rate, amount, currency, billing_period)
    select ${tenantId}::uuid, ${subId}::uuid, ${source}, ${c.type}, coalesce(max(event_version), 0) + 1, ${c.qty}, ${c.rate}, ${c.amount}, ${currency}, ${period}
    from gulax_billable_events where tenant_id = ${tenantId}::uuid and source_transaction_id = ${source} and charge_type = ${c.type} returning id`.execute(trx)).rows[0].id;
}

/** Stops at the end of the period already paid for. Nothing is refunded and no other app is touched. */
export async function cancelOffer(trx: Trx, tenantId: string, code: string, now = new Date()) {
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax-offer:${tenantId}`}))`.execute(trx);
  const sub = (await sql<any>`select * from gulax_tenant_offer_subscriptions where tenant_id = ${tenantId}::uuid and offer_code = ${code}`.execute(trx)).rows[0];
  if (!sub || !LIVE.includes(sub.status) || (sub.ends_at && new Date(sub.ends_at) <= now)) throw new OfferError(404, 'That bundle is not active');
  if (sub.ends_at) return { subscription: sub, replayed: true };
  const { cycle, anniversary } = await tenantCycle(trx, tenantId);
  const ends = new Date(periodBounds(now, cycle, anniversary).end.getTime() + 86_400_000);
  // A bundle that was never billed (switched on before the sandbox existed) ends now.
  const at = sub.price_snapshot ? ends : now;
  return { subscription: (await sql<any>`update gulax_tenant_offer_subscriptions set ends_at = ${at}, cancelled_at = ${now}, updated_at = ${now} where id = ${sub.id} and tenant_id = ${tenantId}::uuid returning *`.execute(trx)).rows[0], replayed: false };
}

/**
 * Message overage for one calendar month: each delivered message above the allowance is one event, keyed
 * on the message, so running this again changes nothing. A message that later fails is credited, and the
 * credit is taken back if the network then reports it delivered.
 */
export async function meterMessages(trx: Trx, tenantId: string, period: string) {
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax-offer:${tenantId}`}))`.execute(trx);
  const from = `${period}-01`;
  const subs = (await sql<any>`select * from gulax_tenant_offer_subscriptions where tenant_id = ${tenantId}::uuid and price_snapshot is not null
    and activated_at < ${from}::date + interval '1 month' and (ends_at is null or ends_at > ${from}::date) order by activated_at`.execute(trx)).rows;
  if (!subs.length || !await inBillingSandbox(trx, tenantId)) return;
  const snaps = subs.map(s => json(s.price_snapshot) as Snapshot);
  const allowance = snaps.reduce((s, x) => s + x.included_messages, 0);
  const cheapest = snaps.reduce((a, x) => (x.message_rate < a.message_rate ? x : a));
  const over = sql`select m.id::text as source from sms_messages m where m.tenant_id = ${tenantId}::uuid and m.status in ('sent', 'delivered')
    and m.created_at >= greatest(${from}::date::timestamptz, ${subs[0].activated_at}::timestamptz) and m.created_at < ${from}::date + interval '1 month'
    order by m.created_at, m.id offset ${allowance}`;
  if (cheapest.message_rate > 0) {
    await sql`insert into gulax_billable_events (tenant_id, subscription_id, source_transaction_id, charge_type, quantity, unit_rate, amount, currency, billing_period)
      select ${tenantId}::uuid, ${subs[0].id}::uuid, o.source, 'sms_overage', 1, ${cheapest.message_rate}, ${cheapest.message_rate}, ${cheapest.currency}, ${period} from (${over}) o
      on conflict (tenant_id, source_transaction_id, charge_type, event_version) do nothing`.execute(trx);
  }
  await sql`update gulax_billable_events e set credited_quantity = quantity, credited_amount = amount, status = case when status = 'recorded' then 'credited' else status end, metadata = metadata || '{"auto_credit": true}'
    where e.tenant_id = ${tenantId}::uuid and e.charge_type = 'sms_overage' and e.billing_period = ${period} and e.credited_quantity < e.quantity
      and e.source_transaction_id not in (select source from (${over}) o)`.execute(trx);
  await sql`update gulax_billable_events e set credited_quantity = 0, credited_amount = 0, status = case when status = 'credited' then 'recorded' else status end, metadata = metadata - 'auto_credit'
    where e.tenant_id = ${tenantId}::uuid and e.charge_type = 'sms_overage' and e.billing_period = ${period} and e.metadata ? 'auto_credit' and e.credit_billed_amount = 0
      and e.source_transaction_id in (select source from (${over}) o)`.execute(trx);
}

/** Platform staff credit part of a charge. The workspace can't. */
export async function creditEvent(trx: Trx, tenantId: string, id: string, quantity: number, reason: string, actor: string) {
  const e = (await sql<any>`select * from gulax_billable_events where id = ${id}::uuid and tenant_id = ${tenantId}::uuid for update`.execute(trx)).rows[0];
  if (!e) throw new OfferError(404, 'Charge not found');
  const left = r2(num(e.quantity) - num(e.credited_quantity));
  if (quantity > left + 0.00005) throw new OfferError(409, `Only ${left} can still be credited`);
  const qty = num(e.credited_quantity) + quantity;
  return (await sql<any>`update gulax_billable_events set credited_quantity = ${qty}, credited_amount = ${r2(qty * num(e.unit_rate))},
      status = case when status = 'recorded' and ${qty}::numeric >= quantity then 'credited' else status end,
      metadata = metadata || ${JSON.stringify({ credit_reason: reason, credited_by: actor })}::jsonb
    where id = ${id}::uuid and tenant_id = ${tenantId}::uuid returning *`.execute(trx)).rows[0];
}

export async function offerStatement(trx: Trx, tenantId: string, period: string) {
  await meterMessages(trx, tenantId, period);
  const events = (await sql<any>`select * from gulax_billable_events where tenant_id = ${tenantId}::uuid and billing_period = ${period} and status <> 'void' order by created_at, charge_type`.execute(trx)).rows;
  const gross = r2(events.reduce((s, e) => s + num(e.amount), 0)), credits = r2(events.reduce((s, e) => s + num(e.credited_amount), 0));
  const by = (type: string) => { const l = events.filter(e => e.charge_type === type); return { quantity: l.reduce((s, e) => s + num(e.quantity) - num(e.credited_quantity), 0), amount: r2(l.reduce((s, e) => s + num(e.amount) - num(e.credited_amount), 0)) }; };
  return { billing_period: period, gross_total: gross, credits_total: credits, net_total: r2(gross - credits),
    by_charge: Object.fromEntries([...new Set(events.map(e => e.charge_type as string))].map(t => [t, by(t)])), events };
}

/**
 * The bundle lines for a period invoice, by currency: this period's price, message overage from earlier
 * months not billed yet, and credits given since. Call `billed` with the invoice each currency went on.
 */
export async function offerInvoiceLines(trx: Trx, tenantId: string, bounds: { start: Date; key: string }, cycle: Cycle) {
  const out = new Map<string, { lines: InvoiceLine[]; events: string[] }>();
  const none = { byCurrency: out, billed: async (_c: string, _invoiceId: string) => {} };
  const known = (await sql<any>`select * from gulax_tenant_offer_subscriptions where tenant_id = ${tenantId}::uuid and price_snapshot is not null and activated_at < ${bounds.start}`.execute(trx)).rows;
  if (!known.length || !await inBillingSandbox(trx, tenantId)) return none;
  const on = (c: string) => { const e = out.get(c) ?? { lines: [], events: [] }; out.set(c, e); return e; };

  const first = known.reduce((a, s) => (new Date(s.activated_at) < a ? new Date(s.activated_at) : a), bounds.start);
  for (let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); m < bounds.start; m.setUTCMonth(m.getUTCMonth() + 1)) await meterMessages(trx, tenantId, monthKey(m));

  for (const s of known) {
    if (!LIVE.includes(s.status) || (s.ends_at && new Date(s.ends_at) <= bounds.start)) continue;
    const snap = json(s.price_snapshot) as Snapshot;
    for (const c of charges(snap, s.extra_seats, s.extra_branches, cycle)) {
      const e = on(snap.currency);
      e.events.push(await writeEvent(trx, tenantId, s.id, `offer:${s.id}:${bounds.key}`, c, snap.currency, monthKey(bounds.start)));
      e.lines.push({ description: `${c.label}${c.qty > 1 ? ` × ${c.qty}` : ''} (sandbox)`, quantity: c.qty, unit_price: c.rate, amount: c.amount, kind: 'addon' });
    }
  }
  const usage = (await sql<any>`select currency, billing_period, unit_rate, sum(quantity - credited_quantity) as qty, sum(amount - credited_amount) as amount, array_agg(id) as ids from gulax_billable_events
    where tenant_id = ${tenantId}::uuid and charge_type = 'sms_overage' and status = 'recorded' and invoice_id is null and billing_period < ${monthKey(bounds.start)}
    group by 1, 2, 3 having sum(amount - credited_amount) > 0 order by 2`.execute(trx)).rows;
  for (const u of usage) {
    const e = on(u.currency); e.events.push(...u.ids);
    e.lines.push({ description: `Messages above the allowance, ${u.billing_period} (sandbox)`, quantity: num(u.qty), unit_price: num(u.unit_rate), amount: r2(num(u.amount)), kind: 'addon' });
  }
  const owed = (await sql<any>`select id, currency, billing_period, credited_amount - credit_billed_amount as amount from gulax_billable_events
    where tenant_id = ${tenantId}::uuid and status = 'invoiced' and credited_amount > credit_billed_amount order by created_at`.execute(trx)).rows;
  for (const c of owed) {
    const e = out.get(c.currency);
    // A credit never turns an invoice negative; what doesn't fit waits for the next one.
    if (!e || e.lines.reduce((s, l) => s + l.amount, 0) < num(c.amount)) continue;
    e.events.push(c.id);
    e.lines.push({ description: `Credit for ${c.billing_period} (sandbox)`, quantity: 1, unit_price: -num(c.amount), amount: -num(c.amount), kind: 'addon' });
  }
  return { byCurrency: out, billed: async (currency: string, invoiceId: string) => {
    const ids = out.get(currency)?.events ?? [];
    if (ids.length) await sql`update gulax_billable_events set status = 'invoiced', invoice_id = coalesce(invoice_id, ${invoiceId}::uuid), credit_billed_amount = credited_amount
      where tenant_id = ${tenantId}::uuid and id = any(${ids}::uuid[])`.execute(trx);
  } };
}
