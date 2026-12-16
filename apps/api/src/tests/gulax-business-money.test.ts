import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { withTenant, dbPlatform } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { activateOffer, meterMessages, offerStatement, creditEvent } from '../services/gulax-offers.service.js';
import { generatePeriodInvoice } from '../services/subscription-billing.service.js';
import { tenantHasEntitlement } from '../middleware/entitlement.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

/** Sales figures for a lender, business insurance through to a paid claim, and bundle billing. */
const call = async (method: any, url: string, token: string, payload?: any) => {
  const r = await (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });
  return { status: r.statusCode, body: r.body ? r.json() : null };
};
const ok = (r: { status: number; body: any }, status = 200) => { expect(r.status, JSON.stringify(r.body)).toBe(status); return r.body; };
const today = () => new Date().toISOString().slice(0, 10);
async function workspace() {
  const t = await createTestTenant();
  const settings = JSON.stringify({ 'enabled-apps': { gulax: true, finops: true }, company: { currency: 'TZS' } });
  await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings } as any).onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings })).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  return t;
}
const account = (tenantId: string, code: string) => withTenant(tenantId, async trx => Number((await sql<any>`select coalesce(sum(l.debit - l.credit), 0) as b from journal_lines l
  join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id where e.tenant_id = ${tenantId} and a.code = ${code}`.execute(trx)).rows[0].b));

describe('Sales summary for a lender', () => {
  let shop: TestTenant; let lender: TestTenant; let credit: { token: string };
  const F = '/v1/gulax/finance-market';
  const invoice = (trx: any, v: { total: number; received?: number; currency?: string; status?: string; date?: string; credited?: number; order?: { source: string; status?: string; verification: string } }) => (async () => {
    const inv = (await sql<any>`insert into sales_invoices (tenant_id, invoice_number, client_name, status, currency, received, bill_date) values (${shop.tenantId}, ${`ZZ-${randomUUID().slice(0, 8)}`}, 'ZZ Secret Buyer',
      ${v.status ?? 'Unpaid'}, ${v.currency ?? 'TZS'}, ${v.received ?? 0}, ${v.date ?? '2026-10-10'}) returning id`.execute(trx)).rows[0].id;
    await sql`insert into sales_invoice_lines (invoice_id, name, qty, rate, tax_pct, currency) values (${inv}, 'ZZ', 1, ${v.total}, 0, ${v.currency ?? 'TZS'})`.execute(trx);
    if (v.credited) {
      const cn = (await sql<any>`insert into credit_notes (tenant_id, credit_note_number, original_invoice_id, client_name, currency, credit_date, status) values (${shop.tenantId}, ${`ZZCN-${randomUUID().slice(0, 8)}`}, ${inv}, 'ZZ', 'TZS', '2026-10-12', 'POSTED') returning id`.execute(trx)).rows[0].id;
      await sql`insert into credit_note_lines (credit_note_id, name, qty, rate, tax_pct, currency) values (${cn}, 'ZZ', 1, ${v.credited}, 0, 'TZS')`.execute(trx);
    }
    if (v.order) await sql`insert into gulax_store_orders (tenant_id, order_number, invoice_id, customer_name, status, payment_verification_status, source)
      values (${shop.tenantId}, ${`ZZ-${randomUUID().slice(0, 8)}`}, ${inv}, 'ZZ', ${v.order.status ?? 'confirmed'}, ${v.order.verification}, ${v.order.source})`.execute(trx);
  })();

  beforeAll(async () => {
    shop = await workspace(); lender = await workspace(); credit = await lender.addUser('LENDER');
    await registerGulaxBusiness(lender.tenantId, 'finance');
    await withTenant(shop.tenantId, async trx => {
      await invoice(trx, { total: 100000, received: 100000, status: 'Paid', credited: 30000, order: { source: 'marketplace', verification: 'verified' } });
      await invoice(trx, { total: 50000, received: 20000, status: 'Partial', date: '2026-11-05', order: { source: 'online', verification: 'verified' } });
      await invoice(trx, { total: 40000, order: { source: 'online', verification: 'unverified' } });
      await invoice(trx, { total: 9000, received: 9000, order: { source: 'online', verification: 'verified', status: 'cancelled' } });
      await invoice(trx, { total: 70000, status: 'Draft' });
      await invoice(trx, { total: 71000, status: 'Void' });
      await invoice(trx, { total: 500, received: 500, currency: 'USD', status: 'Paid' });
      await invoice(trx, { total: 60000, received: 60000, status: 'Paid', date: '2026-08-01' });
      const shift = (await sql<any>`insert into pos_shifts (tenant_id, opened_by) values (${shop.tenantId}, ${shop.userId}) returning id`.execute(trx)).rows[0].id;
      for (const [n, total, discount, status] of [['1', 25000, 5000, 'COMPLETED'], ['2', 8000, 0, 'REFUNDED'], ['3', 99000, 0, 'VOIDED']] as const)
        await sql`insert into pos_sales (tenant_id, shift_id, sale_number, status, subtotal, discount_total, grand_total, amount_paid, sold_by, sold_at) values (${shop.tenantId}, ${shift}, ${n}, ${status}, ${total + discount}, ${discount}, ${total}, ${total}, ${shop.userId}, '2026-10-20T09:00:00Z')`.execute(trx);
    });
  });
  afterAll(async () => {
    for (const table of ['pos_sales', 'pos_shifts']) await dbPlatform.deleteFrom(table as any).where('tenant_id' as any, '=', shop.tenantId).execute().catch(() => {});
    for (const t of [shop, lender]) await t?.cleanup();
  });

  let summary: any;
  it('counts what was sold, and the totals tie together', async () => {
    summary = ok(await call('POST', `${F}/sales-summaries`, shop.token, { period_start: '2026-10-01', period_end: '2026-11-30' }), 201).summary;
    const n = (k: string) => Number(summary[k]);
    expect(n('gross_sales')).toBe(183000);         // 100,000 + 50,000 + counter 25,000 + 8,000
    expect(n('net_settled_sales')).toBe(115000);   // 70,000 + 20,000 + 25,000
    expect(n('refunds_total')).toBe(38000);
    expect(n('outstanding_receivables')).toBe(30000);
    expect(n('gross_sales')).toBe(n('net_settled_sales') + n('refunds_total') + n('outstanding_receivables'));
    expect(n('discounts_total')).toBe(5000);
    expect(n('excluded_unverified_total')).toBe(40000);
    expect(summary.channel_breakdown.counter).toMatchObject({ gross: 33000, settled: 25000, sales: 2 });
    expect(summary.channel_breakdown.marketplace).toMatchObject({ gross: 100000, settled: 70000 });
    expect(summary.monthly_trend.map((m: any) => [m.month, m.gross])).toEqual([['2026-10', 133000], ['2026-11', 50000]]);
    expect(summary.data_gaps.join(' ')).toMatch(/not been verified.*cancelled orders.*1 sale in USD/);
    expect(JSON.stringify(summary)).not.toMatch(/Secret Buyer/);
  });

  it('only managers and finance make or share it, only with a verified lender, and consent can be withdrawn', async () => {
    const seller = await shop.addUser('SELLER');
    expect((await call('POST', `${F}/sales-summaries`, seller.token, { period_start: '2026-10-01', period_end: '2026-10-31' })).status).toBe(403);
    expect((await call('GET', `${F}/sales-summaries`, seller.token)).status).toBe(403);
    expect((await call('POST', `${F}/sales-summaries`, shop.token, { period_start: '2026-10-01', period_end: '2999-01-01' })).status).toBe(400);
    const share = { provider_tenant_id: lender.tenantId, consent: { text_version: 'gulax-finance-consent-2026-12', agreed: true } };
    const url = `${F}/sales-summaries/${summary.id}`;
    expect((await call('POST', `${url}/share`, shop.token, share)).status).toBe(404);   // not a lender yet
    await withTenant(lender.tenantId, trx => sql`insert into gulax_finance_providers (provider_tenant_id, display_name, kind, status, verification_status) values (${lender.tenantId}, 'ZZ Lender', 'bank', 'published', 'verified')`.execute(trx));
    expect((await call('POST', `${url}/share`, shop.token, { provider_tenant_id: lender.tenantId })).status).toBe(400);   // no consent
    expect((await call('POST', `${url}/share`, seller.token, share)).status).toBe(403);
    ok(await call('POST', `${url}/share`, shop.token, share));
    const read = () => call('GET', `${F}/lender/sales-summaries/${summary.id}`, credit.token);
    expect(ok(await read()).summary.immutable_hash).toBe(summary.immutable_hash);
    ok(await call('POST', `${url}/revoke`, shop.token, { provider_tenant_id: lender.tenantId }));
    expect((await read()).status).toBe(403);
  });
});

describe('Business insurance, from quote to a cash claim', () => {
  let garage: TestTenant; let insurer: TestTenant; let under: { token: string }; let productId = ''; let bindingId = '';
  const I = '/v1/gulax/insurance-market';
  beforeAll(async () => {
    garage = await workspace(); insurer = await workspace(); under = await insurer.addUser('INSURER');
    await registerGulaxBusiness(insurer.tenantId, 'insurance');
    productId = await withTenant(insurer.tenantId, async trx => {
      await sql`insert into gulax_ins_providers (provider_tenant_id, display_name, kind, status, verification_status) values (${insurer.tenantId}, 'ZZ Insurer', 'insurer', 'published', 'verified')`.execute(trx);
      return (await sql<any>`insert into gulax_ins_products (provider_tenant_id, product_key, version, name, line, cover_type, currency, asset_classes, min_sum_insured, max_sum_insured, base_rate_pct, min_premium,
          policy_fee, levy_pct, excess_pct, excess_min, term_months, quote_valid_days, terms_text, status)
        values (${insurer.tenantId}, 'zz-tools', 1, 'ZZ Tools', 'tools_equipment', 'comprehensive', 'TZS', ARRAY['tools']::text[], 1000000, 90000000, 2, 100000, 0, 0, 10, 100000, 12, 14, 'ZZ fixture wording for tools cover.', 'published') returning id`.execute(trx)).rows[0].id;
    });
  });
  afterAll(async () => { for (const t of [garage, insurer]) await t?.cleanup(); });

  it('buys and issues cover for the business itself', async () => {
    const r = ok(await call('POST', `${I}/requests`, garage.token, { application_mode: 'direct_business', asset_class: 'tools', asset_description: 'ZZ workshop tools', use_type: 'garage_operations', sum_insured: 20000000, currency: 'TZS', cover_start: today(), request_key: randomUUID() }), 201).request;
    ok(await call('POST', `${I}/requests/${r.id}/submit`, garage.token, { consent: { text_version: 'gulax-insurance-consent-2026-12', customer_agreed: true }, insurers: [{ product_id: productId, document_kinds: [] }] }));
    const share = ok(await call('GET', `${I}/requests`, under.token)).received[0].share_id;
    const q = ok(await call('POST', `${I}/shares/${share}/quotes`, under.token, {}), 201).quote;
    expect(Number(q.total_payable)).toBe(400000);
    const accept = { version: q.version, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() };
    const tech = await garage.addUser('TECHNICIAN');
    expect((await call('POST', `${I}/quotes/${q.id}/accept`, tech.token, accept)).status).toBe(403);
    bindingId = ok(await call('POST', `${I}/quotes/${q.id}/accept`, garage.token, accept), 201).binding.id;
    ok(await call('POST', `${I}/bindings/${bindingId}/collect`, insurer.token, { amount: 400000, received_into: '1010', reference: 'ZZ-BANK-1', request_key: 'zz-premium-1' }));
    ok(await call('POST', `${I}/bindings/${bindingId}/decide`, under.token, { decision: 'bound', note: 'ZZ accepted' }));
    ok(await call('POST', `${I}/bindings/${bindingId}/issue`, under.token, { policy_number: 'ZZ-POL-1', certificate_ref: 'ZZ-CERT-1' }));
    // The garage books the premium as its own cost, once.
    const premium = ok(await call('GET', `${I}/requests/${r.id}`, garage.token)).bindings[0].money[0];
    const paid = { account: '1010', reference: 'ZZ-BANK-1' };
    ok(await call('POST', `${I}/money/${premium.id}/acknowledge`, garage.token, paid));
    expect(ok(await call('POST', `${I}/money/${premium.id}/acknowledge`, garage.token, paid)).replayed).toBe(true);
    expect(await account(garage.tenantId, '5740')).toBe(400000);
  });

  it('pays a theft claim in cash without a job card or an invoice', async () => {
    const c = ok(await call('POST', `${I}/bindings/${bindingId}/claims`, garage.token, { incident_date: today(), incident_type: 'theft', description: 'ZZ tools stolen overnight', claimed_amount: 3000000, request_key: randomUUID() }), 201).claim;
    ok(await call('POST', `${I}/claims/${c.id}/assess`, under.token, { assessor_name: 'ZZ Assessor', assessed_amount: 2500000, note: 'ZZ checked receipts' }));
    const d = ok(await call('POST', `${I}/claims/${c.id}/decide`, under.token, { decision: 'authorised', approved_amount: 2500000, authorisation_ref: 'ZZ-AUTH-1', settlement_basis: 'cash' }));
    expect(d).toMatchObject({ excess: 250000, insurer_payable: 2250000, settlement_basis: 'cash' });
    expect((await call('POST', `${I}/claims/${c.id}/repair`, garage.token, { job_card_id: randomUUID() })).status).toBe(409);
    const got = (amount: number, key: string) => call('POST', `${I}/claims/${c.id}/receive`, garage.token, { payer: 'insurer', amount, received_into: '1010', reference: 'ZZ-IN', request_key: key });
    expect((await got(2250000, 'zz-receive-0')).status).toBe(409);   // nothing has been paid yet
    const pay = { paid_from: '1010', reference: 'ZZ-OUT', request_key: 'zz-claim-pay-1' };
    expect((await call('POST', `${I}/claims/${c.id}/pay`, under.token, pay)).status).toBe(403);
    ok(await call('POST', `${I}/claims/${c.id}/pay`, insurer.token, pay));
    expect(ok(await call('POST', `${I}/claims/${c.id}/pay`, insurer.token, pay)).replayed).toBe(true);
    expect(ok(await got(2250000, 'zz-receive-1')).status).toBe('settled');
    expect(ok(await got(2250000, 'zz-receive-1')).replayed).toBe(true);
    expect(await account(insurer.tenantId, '5730')).toBe(2250000);
    expect(await account(garage.tenantId, '4640')).toBe(-2250000);
    ok(await call('POST', `${I}/claims/${c.id}/close`, under.token, { note: 'ZZ finished' }));
    expect(ok(await call('GET', `${I}/claims/${c.id}`, garage.token)).reconciliation).toMatchObject({ balanced: true, insurer_outstanding: 0, customer_outstanding: 0 });
  });
});

describe('Bundles in the billing sandbox', () => {
  let shop: TestTenant; let staff: { userId: string; token: string };
  const E = '/v1/gulax/ecosystem'; const A = '/v1/platform/gulax-offers';
  const month = (n: number, d = 1) => { const x = new Date(); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, d)); };
  const period = (n: number) => month(n).toISOString().slice(0, 7);
  const sms = (n: number, at: Date) => withTenant(shop.tenantId, async trx => (await sql<any>`insert into sms_messages (tenant_id, to_number, body, status, source_app, created_at)
    select ${shop.tenantId}, '+255700000000', 'ZZ fixture row, never sent', 'delivered', 'zz-test', ${at}::timestamptz + (g || ' seconds')::interval from generate_series(1, ${n}) g returning id`.execute(trx)).rows.map(r => r.id as string));
  const inShop = <R,>(fn: (trx: any) => Promise<R>) => withTenant(shop.tenantId, fn);
  beforeAll(async () => { shop = await workspace(); staff = await shop.addUser('SUPER_ADMIN'); });
  afterAll(async () => { await shop?.cleanup(); });

  it('an ordinary workspace sees prices and can change nothing', async () => {
    expect(ok(await call('GET', `${E}/offers`, shop.token))).toMatchObject({ can_purchase: false, sandbox: false });
    expect((await call('POST', `${E}/offers/workshop_essentials/activate`, shop.token, { confirm_charge: 0 })).body.code).toBe('SANDBOX_ONLY');
    expect((await call('PUT', `${A}/sandbox/${shop.tenantId}`, shop.token, { enabled: true, reason: 'ZZ self service' })).status).toBe(403);
    expect((await call('POST', `${E}/billable-events`, shop.token, {})).status).toBe(404);   // usage is never self-reported
    const n = await inShop(async trx => (await sql<any>`select count(*)::int as n from subscription_invoices where tenant_id = ${shop.tenantId}`.execute(trx)).rows[0].n);
    expect(n).toBe(0);
  });

  it('needs the price confirmed, then grants the apps and bills once', async () => {
    ok(await call('PUT', `${A}/sandbox/${shop.tenantId}`, staff.token, { enabled: true, reason: 'ZZ automated test' }));
    expect(await tenantHasEntitlement(shop.tenantId, 'lexcore')).toBe(false);
    const url = `${E}/offers/enterprise_controls`;
    const p = ok(await call('GET', `${url}/preview?extra_seats=0`, shop.token));
    expect(p.apps_already_held).toContain('gulax'); expect(p.apps_added).toContain('lexcore');
    const wrong = await call('POST', `${url}/activate`, shop.token, { confirm_charge: p.charge_today + 1 });
    expect(wrong.status).toBe(409); expect(wrong.body.charge_today).toBe(p.charge_today);
    const both = await Promise.all([1, 2].map(() => call('POST', `${url}/activate`, shop.token, { confirm_charge: p.charge_today })));
    expect(both.map(r => r.body.replayed).sort()).toEqual([false, true]);
    expect(await tenantHasEntitlement(shop.tenantId, 'lexcore')).toBe(true);
    // Cancelling keeps what was paid for, and touches nothing the workspace holds another way.
    const c = ok(await call('POST', `${url}/cancel`, shop.token));
    expect(new Date(c.subscription.ends_at).toISOString().slice(0, 10)).toBe(period(1) + '-01');
    expect(await tenantHasEntitlement(shop.tenantId, 'lexcore')).toBe(true);
    await inShop(trx => sql`update gulax_tenant_offer_subscriptions set ends_at = now() - interval '1 minute' where tenant_id = ${shop.tenantId}`.execute(trx));
    expect(await tenantHasEntitlement(shop.tenantId, 'lexcore')).toBe(false);
    expect(await tenantHasEntitlement(shop.tenantId, 'gulax')).toBe(true);
  });

  it('bills 61,000, the same again on replay, and 60,750 after crediting five messages', async () => {
    const b = { extra_seats: 2, extra_branches: 0 };
    const first = month(1);
    const a = await inShop(trx => activateOffer(trx, shop.tenantId, shop.userId, 'workshop_essentials', { ...b, confirm_charge: 60000 }, first));
    expect(a.charged).toBe(60000);
    const ids = await sms(120, month(1, 3));
    const read = () => inShop(trx => offerStatement(trx, shop.tenantId, period(1)));
    expect((await read()).net_total).toBe(61000);
    expect((await read()).net_total).toBe(61000);
    const failed = (s: string) => inShop(async trx => { await sql`update sms_messages set status = ${s} where tenant_id = ${shop.tenantId} and id = any(${ids.slice(-5)}::uuid[])`.execute(trx); });
    await failed('failed');
    expect((await read()).net_total).toBe(60750);
    await failed('delivered');   // a late callback
    expect((await read()).net_total).toBe(61000);
  });

  it('puts the bundle, last month\'s messages and later credits on the period invoices, once each', async () => {
    const invoiceFor = (n: number) => inShop(async trx => {
      await generatePeriodInvoice(trx, shop.tenantId, month(n, 2)); await generatePeriodInvoice(trx, shop.tenantId, month(n, 2));
      const rows = (await sql<any>`select currency, line_items from subscription_invoices where tenant_id = ${shop.tenantId} and kind in ('period', 'addons') and period_start = ${month(n).toISOString().slice(0, 10)}`.execute(trx)).rows;
      return rows.flatMap(r => (typeof r.line_items === 'string' ? JSON.parse(r.line_items) : r.line_items).filter((l: any) => /sandbox/.test(l.description)));
    });
    const sum = (l: any[]) => l.reduce((s, x) => s + Number(x.amount), 0);
    const second = await invoiceFor(2);
    expect(sum(second)).toBe(61000);   // 60,000 for the new month + 1,000 messages from the last
    const ev = await inShop(async trx => (await sql<any>`select id from gulax_billable_events where tenant_id = ${shop.tenantId} and charge_type = 'extra_seat' order by created_at limit 1`.execute(trx)).rows[0].id);
    expect((await call('POST', `${A}/billable-events/${shop.tenantId}/${ev}/credit`, shop.token, { quantity: 1, reason: 'ZZ not staff' })).status).toBe(403);
    ok(await call('POST', `${A}/billable-events/${shop.tenantId}/${ev}/credit`, staff.token, { quantity: 1, reason: 'ZZ seat not used' }));
    await expect(inShop(trx => creditEvent(trx, shop.tenantId, ev, 5, 'ZZ too many', staff.userId))).rejects.toThrow(/can still be credited/);
    expect(sum(await invoiceFor(3))).toBe(55000);
    expect(sum(await invoiceFor(4))).toBe(60000);
    await inShop(trx => meterMessages(trx, shop.tenantId, period(1)));
    expect((await inShop(trx => offerStatement(trx, shop.tenantId, period(1)))).net_total).toBe(56000);
  });
});
