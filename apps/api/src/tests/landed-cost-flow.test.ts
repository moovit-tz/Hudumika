// FinOps ▸ Landed cost (migration 932): estimate → quotation → proforma →
// final invoice, the invoice block rules, versions, tenant isolation, the
// PDF/XLSX exports and the agent tools' approval policy.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'kysely';
import { withTenant, dbPlatform } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';
import { runAgentTool, AGENT_TOOL_REGISTRY } from '../services/agent-registry.js';
import { decideToolPolicy } from '../services/agent-runtime.service.js';

type Who = { userId: string; token: string };
const L = '/v1/finops/landed-cost';

async function enableFinOps(tenantId: string) {
  const apps = { finops: true, clearos: true };
  await dbPlatform.insertInto('tenant_settings' as any).values({ tenant_id: tenantId, settings: JSON.stringify({ 'enabled-apps': apps, company: { currency: 'TZS' } }) } as any)
    .onConflict((oc: any) => oc.column('tenant_id').doUpdateSet({ settings: sql`jsonb_set(coalesce(tenant_settings.settings, '{}'::jsonb), '{enabled-apps}', coalesce(tenant_settings.settings->'enabled-apps', '{}'::jsonb) || ${JSON.stringify(apps)}::jsonb, true)` } as any)).execute();
  await withTenant(tenantId, trx => trx.insertInto('tenant_finance_capabilities').values({ tenant_id: tenantId, capability_key: 'finance.core', enabled: true } as any)
    .onConflict((oc: any) => oc.doNothing()).execute());
}

const sea = (customerId: string, extra: Record<string, unknown> = {}) => ({
  customer_id: customerId, mode: 'FCL', incoterm: 'FOB', fx_rate: 2700, fx_source: 'BOT selling rate (test)', declaration_date: '2026-06-30',
  shipment: { containers: [{ size: '20ft', count: 1 }], bills: 1, gross_kg: 15000, freight: { basis: 'per_container', rate: 3750 }, insurance: { basis: 'amount', amount: 15 } },
  items: [{ description: 'Flocculant, 25 kg bags', hs_code: '3906.90.90', qty: 600, unit_price: 69.475, duty_rate: 0, duty_rate_status: 'unconfirmed' }],
  document_facts: { invoice_consignee: 'Client Technosolution Limited', transport_doc_consignee: 'Client Group Limited' },
  ...extra,
});

describe('FinOps landed cost — estimate to invoice', () => {
  let app: Awaited<ReturnType<typeof getApp>>;
  let A: TestTenant, B: TestTenant;
  let finance: Who, sales: Who;
  let customerId: string;
  const call = (who: Who | TestTenant, method: 'GET' | 'POST', url: string, payload?: unknown) =>
    app.inject({ method, url, headers: authHeaders(who.token), ...(payload === undefined ? {} : { payload: payload as any }) });

  beforeAll(async () => {
    app = await getApp();
    A = await createTestTenant('TENANT_ADMIN');
    B = await createTestTenant('TENANT_ADMIN');
    await enableFinOps(A.tenantId); await enableFinOps(B.tenantId);
    [finance, sales] = await Promise.all([A.addUser('FINANCE'), A.addUser('SALES')]);
    customerId = (await dbPlatform.insertInto('customers').values({ tenant_id: A.tenantId, name: 'Client Group Limited' } as any).returning('id').executeTakeFirstOrThrow()).id;
  }, 180_000);
  afterAll(async () => { await A?.cleanup(); await B?.cleanup(); }, 240_000);

  let v1: string;
  let v2: string;

  it('calculates without saving, then saves an estimate priced from the seeded rate cards', async () => {
    const pre = await call(A, 'POST', `${L}/calculate`, sea(customerId));
    expect(pre.statusCode, pre.body).toBe(200);
    const p = pre.json();
    expect(p.totals.cif_usd).toBeCloseTo(45450, 2);
    // CPF is 0.6% on 30 Jun 2026 (the 1 Jul Finance Act rule isn't in force yet).
    expect(p.tax_settings.cpf_rate).toBe(0.6);
    expect(p.totals.tra_usd).toBeCloseTo(9548.7498, 3);
    expect(p.lines.some((l: any) => l.code === 'TPA_WHARFAGE')).toBe(true);
    expect(p.checks.map((c: any) => c.code)).toEqual(expect.arrayContaining(['CONSIGNEE_MISMATCH', 'DUTY_UNCONFIRMED', 'ZERO_DUTY_NO_ORIGIN']));

    const r = await call(A, 'POST', `${L}/estimates`, sea(customerId));
    expect(r.statusCode, r.body).toBe(201);
    v1 = r.json().id;
    const e = (await call(A, 'GET', `${L}/estimates/${v1}`)).json();
    expect(e.estimate_number).toMatch(/^LC-\d{4}-\d{4}$/);
    expect(e.created_via).toBe('manual');
    expect(e.invoice_blockers.join(' ')).toMatch(/unconfirmed/);
    expect(e.lines.length).toBeGreaterThan(10);
  });

  it('keeps estimates inside their tenant', async () => {
    expect((await call(B, 'GET', `${L}/estimates/${v1}`)).statusCode).toBe(404);
    expect((await call(B, 'GET', `${L}/estimates`)).json().data).toEqual([]);
    const leaked = await withTenant(B.tenantId, async trx => ({
      e: await trx.selectFrom('lc_estimates').select('id').where('id', '=', v1).execute(),
      l: await trx.selectFrom('lc_estimate_lines').select('id').where('estimate_id', '=', v1).execute(),
      c: await trx.selectFrom('lc_document_checks').select('id').where('estimate_id', '=', v1).execute(),
      r: await trx.selectFrom('lc_rate_card_items').select('id').where('tenant_id', '=', A.tenantId).execute(),
    }));
    expect(leaked).toEqual({ e: [], l: [], c: [], r: [] });
  });

  it('makes one quotation: disbursements without VAT, our fees with it', async () => {
    const q = await call(finance, 'POST', `${L}/estimates/${v1}/quotation`);
    expect(q.statusCode, q.body).toBe(201);
    const lines = await withTenant(A.tenantId, trx => trx.selectFrom('quotation_lines').select(['description', 'category', 'tax_rate']).where('quotation_id', '=', q.json().id).execute());
    expect(lines.filter(l => l.category === 'DUTY' || l.category === 'HANDLING').every(l => Number(l.tax_rate) === 0)).toBe(true);
    expect(lines.filter(l => l.category === 'CLEARANCE').every(l => Number(l.tax_rate) === 18)).toBe(true);
    expect((await call(finance, 'POST', `${L}/estimates/${v1}/quotation`)).statusCode).toBe(409);
  });

  it('asks for an advance covering disbursements, fees with VAT and the deposit', async () => {
    const p = await call(finance, 'POST', `${L}/estimates/${v1}/proforma`);
    expect(p.statusCode, p.body).toBe(201);
    const row = await withTenant(A.tenantId, trx => trx.selectFrom('lc_proformas').selectAll().where('id', '=', p.json().id).executeTakeFirstOrThrow());
    const sum = Number(row.disbursements_total) + Number(row.agent_fees_total) + Number(row.agent_vat_total) + Number(row.deposits_total);
    expect(Number(row.advance_requested)).toBeCloseTo(sum, 1);
    expect(Number(row.deposits_total)).toBe(500);
    expect((await call(sales, 'POST', `${L}/estimates/${v1}/proforma`)).statusCode).toBe(403);
    const adv = await call(finance, 'POST', `${L}/estimates/${v1}/proformas/${row.id}/advance`, { amount: 10000, received_at: '2026-11-30', reference: 'TT-001' });
    expect(adv.statusCode, adv.body).toBe(200);
  });

  it('refuses the final invoice while a duty rate is unconfirmed', async () => {
    const r = await call(finance, 'POST', `${L}/estimates/${v1}/invoice`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatch(/unconfirmed/);
  });

  it('revises into a new version and supersedes the old one', async () => {
    const body = sea(customerId, { items: [{ description: 'Flocculant, 25 kg bags', hs_code: '3906.90.90', qty: 600, unit_price: 69.475, duty_rate: 0, duty_rate_status: 'confirmed', origin_certificate: true }] });
    const r = await call(finance, 'POST', `${L}/estimates/${v1}/revise`, body);
    expect(r.statusCode, r.body).toBe(201);
    v2 = r.json().id;
    expect(r.json().version).toBe(2);
    const old = (await call(A, 'GET', `${L}/estimates/${v1}`)).json();
    expect(old.status).toBe('superseded');
    const cur = (await call(A, 'GET', `${L}/estimates/${v2}`)).json();
    expect(cur.estimate_number).toBe(old.estimate_number);
    expect(cur.versions.length).toBe(2);
    // Still blocked: disbursements have no receipts yet.
    expect(cur.invoice_blockers.join(' ')).toMatch(/no actual receipt/);
  });

  it('raises the final invoice from the actual amounts, through the real invoice route', async () => {
    const cur = (await call(A, 'GET', `${L}/estimates/${v2}`)).json();
    const disb = cur.lines.filter((l: any) => (l.line_class === 'statutory' || l.line_class === 'third_party') && Math.abs(l.amount_usd) > 0.005);
    const actuals = disb.map((l: any, i: number) => ({ line_id: l.id, amount_usd: i === 0 ? Number(l.amount_usd) + 10 : Number(l.amount_usd), reference: `REF-${i}` }));
    expect((await call(finance, 'POST', `${L}/estimates/${v2}/actuals`, { actuals })).json().updated).toBe(disb.length);

    const inv = await call(finance, 'POST', `${L}/estimates/${v2}/invoice`);
    expect(inv.statusCode, inv.body).toBe(201);
    const { id } = inv.json();
    const [head, lines] = await withTenant(A.tenantId, async trx => [
      await trx.selectFrom('sales_invoices').select(['status', 'currency', 'landed_cost_estimate_id', 'customer_id', 'notes']).where('id', '=', id).executeTakeFirstOrThrow(),
      await trx.selectFrom('sales_invoice_lines').select(['name', 'rate', 'tax_pct', 'line_group']).where('invoice_id', '=', id).execute(),
    ] as const);
    expect(head.status).toBe('Draft');
    expect(head.currency).toBe('USD');
    expect(head.landed_cost_estimate_id).toBe(v2);
    expect(head.customer_id).toBe(customerId);
    expect(head.notes).toMatch(/differ from the estimate by USD 10\.00/);
    expect(head.notes).toMatch(/advance received/i);
    const d = lines.filter(l => l.line_group === 'disbursement');
    const fees = lines.filter(l => l.line_group === 'agency');
    expect(d.length).toBe(disb.filter((l: any) => Math.abs(l.amount_usd) > 0.005).length);
    expect(d.every(l => Number(l.tax_pct) === 0)).toBe(true);
    expect(fees.length).toBeGreaterThan(0);
    expect(fees.every(l => Number(l.tax_pct) === 18)).toBe(true);
    const disbSum = d.reduce((s, l) => s + Number(l.rate), 0);
    const actualSum = actuals.reduce((s: number, a: any) => s + a.amount_usd, 0);
    expect(disbSum).toBeCloseTo(actualSum, 1);
    expect((await call(A, 'GET', `${L}/estimates/${v2}`)).json().status).toBe('invoiced');
    expect((await call(finance, 'POST', `${L}/estimates/${v2}/invoice`)).statusCode).toBe(409);
  });

  it('exports the estimate as a PDF and as an Excel workbook', async () => {
    const pdf = await call(A, 'GET', `${L}/estimates/${v2}/pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const x = await call(A, 'GET', `${L}/estimates/${v2}/xlsx`);
    expect(x.statusCode).toBe(200);
    expect(x.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });

  it('hides confidential estimates from sales staff', async () => {
    const r = await call(A, 'POST', `${L}/estimates`, sea(customerId, { confidential: true }));
    expect(r.statusCode, r.body).toBe(201);
    expect((await call(sales, 'GET', `${L}/estimates/${r.json().id}`)).statusCode).toBe(404);
    expect((await call(sales, 'GET', `${L}/estimates`)).json().data.some((x: any) => x.id === r.json().id)).toBe(false);
    expect((await call(finance, 'GET', `${L}/estimates/${r.json().id}`)).statusCode).toBe(200);
  });

  it('lets the agent draft an estimate, and never send without a person approving', async () => {
    const out = await runAgentTool({ tenantId: A.tenantId, userId: A.userId }, 'finops.landed_cost_estimate', {
      customer_name: 'Client Group', mode: 'AIR', fx_rate: 2700,
      shipment: { awbs: 1, chargeable_kg: 550, freight: { basis: 'per_kg', rate: 7 }, insurance: { basis: 'pct_of_fob', rate: 1.5 } },
      items: [{ description: 'Variable-frequency drive', hs_code: '8504.40.90', qty: 12, unit_price: 1956.33 }],
    });
    expect(out.ok, out.detail).toBe(true);
    const s = out.output as any;
    expect(s.client).toBe('Client Group Limited');
    expect(s.per_line[0].duty_rate_status).toBe('unconfirmed');
    expect(s.usd.sections.AIRPORT).toBeGreaterThan(0);
    expect(s.duty_sensitivity.length).toBe(3);
    const row = await withTenant(A.tenantId, trx => trx.selectFrom('lc_estimates').select('created_via').where('id', '=', s.id).executeTakeFirstOrThrow());
    expect(row.created_via).toBe('agent');

    const send = AGENT_TOOL_REGISTRY.find(t => t.id === 'finops.landed_cost_issue_and_send')!;
    expect(send.approvalPolicy).toBe('always');
    expect(decideToolPolicy(send.approvalPolicy, 'TENANT_ADMIN')).toBe('require_approval');
    const inv = AGENT_TOOL_REGISTRY.find(t => t.id === 'finops.landed_cost_create_invoice')!;
    expect(decideToolPolicy(inv.approvalPolicy, 'FINANCE')).toBe('require_approval');
    expect(AGENT_TOOL_REGISTRY.find(t => t.id === 'finops.landed_cost_estimate')!.approvalPolicy).toBe('never');
  });
});
