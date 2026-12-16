/**
 * Sample data for every Gulax business type: garage, parts seller, dealer, lender and insurer.
 *
 *   cd apps/api && node --import tsx src/scripts/seed-gulax-business-demo.ts
 *
 * It walks the real API on this computer as the demo users, so every figure passes the same checks a
 * person's click would. Only the eight demo workspaces below are ever touched. Each step has a fixed
 * request key or is looked up first, so running it again adds nothing.
 * Run gulax-api's seed-multi-business-ecosystem.ts first: it creates the workspaces and users.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createSigner } from 'fast-jwt';
import { sql } from 'kysely';
import { dbPlatform } from '../db/client.js';

const API = process.env.GULAX_DEMO_API ?? 'http://127.0.0.1:3001';
if (process.env.NODE_ENV === 'production' || process.env.HUDUMIKA_ENV === 'production' || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(API)) {
  console.error('REFUSED: demo data is only for a development computer.');
  process.exit(1);
}

const TENANTS = {
  garage: ['11111111-1111-4111-8111-111111111101', 'kariakoo-multi-demo', 'garage'],
  isolation: ['22222222-2222-4222-8222-222222222202', 'pwani-isolation-demo', 'garage'],
  insurer1: ['33333333-3333-4333-8333-333333333303', 'jubilee-cover-demo', 'insurance'],
  lender1: ['44444444-4444-4444-8444-444444444404', 'crdb-capital-demo', 'finance'],
  shop: ['55555555-5555-4555-8555-555555555505', 'dar-spares-merchant-demo', 'parts'],
  lender2: ['66666666-6666-4666-8666-666666666606', 'nmb-capital-demo', 'finance'],
  insurer2: ['77777777-7777-4777-8777-777777777707', 'uap-cover-demo', 'insurance'],
  dealer: ['88888888-8888-4888-8888-888888888808', 'scania-dealer-demo', 'dealer'],
} as const;
type Key = keyof typeof TENANTS;

/** The same label always gives the same uuid, so a second run replays instead of adding. */
const key = (label: string) => {
  const h = createHash('sha1').update(`gulax-business-demo:${label}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

const tokens = {} as Record<Key, string>;
const finance = {} as Partial<Record<Key, string>>;
async function signIn() {
  const sign = createSigner({ key: process.env.JWT_SECRET!, expiresIn: 3_600_000 });
  for (const k of Object.keys(TENANTS) as Key[]) {
    const [id, slug] = TENANTS[k];
    const t = await dbPlatform.selectFrom('tenants').select(['id']).where('id', '=', id).where('slug', '=', slug).executeTakeFirst();
    if (!t) throw new Error(`Demo workspace ${slug} is missing. Run seed-multi-business-ecosystem.ts first.`);
    // The small plan's 100 items a month run out while people try the demo.
    await sql`update tenants set plan = 'scale-tzs' where id = ${id}::uuid and slug = ${slug} and plan = 'starter'`.execute(dbPlatform);
    const u = (await sql<any>`select id, email, name, role from users where tenant_id = ${id}::uuid and email like 'owner@%-demo.test' limit 1`.execute(dbPlatform)).rows[0];
    if (!u) throw new Error(`No demo owner in ${slug}`);
    if (u.role === 'SUPER_ADMIN') throw new Error(`Refusing to act as a platform admin in ${slug}`);
    tokens[k] = sign({ sub: u.id, tenant_id: id, role: u.role, email: u.email, name: u.name });
    const f = (await sql<any>`select id, email, name, role from users where tenant_id = ${id}::uuid and email like 'finance@%-demo.test' and role = 'FINANCE' limit 1`.execute(dbPlatform)).rows[0];
    if (f) finance[k] = sign({ sub: f.id, tenant_id: id, role: f.role, email: f.email, name: f.name });
  }
}

async function call(as: Key, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API}/v1/gulax${path}`, { method, headers: { authorization: `Bearer ${tokens[as]}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${as} ${method} ${path} → ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}
/** The other Hudumika apps, as the owner or as the finance person. */
async function hud(as: Key, method: string, path: string, body?: unknown, who: 'owner' | 'finance' = 'owner'): Promise<any> {
  const r = await fetch(`${API}/v1${path}`, { method, headers: { authorization: `Bearer ${who === 'owner' ? tokens[as] : finance[as]}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${as} ${method} ${path} → ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}
const get = (as: Key, path: string) => call(as, 'GET', path);
const post = (as: Key, path: string, body: unknown = {}) => call(as, 'POST', path, body);
const step = async (name: string, run: () => Promise<unknown>) => { await run(); console.log(`  ok  ${name}`); };

/** The platform's licence check, recorded as a demo check on the demo provider only. */
async function verify(table: 'gulax_finance_providers' | 'gulax_ins_providers', tenantId: string) {
  await sql`update ${sql.table(table)} set verification_status = 'verified', verified_at = now(), verification_note = 'Demo provider, verified by the demo data script'
    where provider_tenant_id = ${tenantId}::uuid and verification_status <> 'verified'`.execute(dbPlatform);
}

async function provider(kind: 'finance' | 'insurance', as: Key, profile: Record<string, unknown>, products: Record<string, unknown>[]) {
  const base = `/${kind}-market`;
  const have = (await get(as, `${base}/provider`)).provider;
  if (!have) await call(as, 'PUT', `${base}/provider`, profile);
  await verify(kind === 'finance' ? 'gulax_finance_providers' : 'gulax_ins_providers', TENANTS[as][0]);
  if (have?.status !== 'published') await post(as, `${base}/provider/publish`, { publish: true });
  const existing = (await get(as, `${base}/products`)).products as any[];
  for (const p of products) {
    if (existing.some(e => e.product_key === p.product_key && e.status === 'published')) continue;
    const draft = existing.find(e => e.product_key === p.product_key && e.status === 'draft') ?? (await post(as, `${base}/products`, p)).product;
    await post(as, `${base}/products/${draft.id}/publish`);
  }
  return Object.fromEntries(((await get(as, `${base}/products`)).products as any[]).filter(p => p.status === 'published').map(p => [p.product_key, p.id])) as Record<string, string>;
}

const loan = (product_key: string, name: string, min: number, max: number, months: [number, number], rate: number, asset_classes: string[], more: Record<string, unknown> = {}) => ({
  product_key, name, currency: 'TZS', min_amount: min, max_amount: max, min_term_months: months[0], max_term_months: months[1], rate_pct: rate, rate_method: 'reducing_balance',
  arrangement_fee_pct: 1.5, min_deposit_pct: 0, asset_classes, insurance_required: false, required_documents: ['national_id', 'bank_statement'], ...more });
const cover = (product_key: string, name: string, line: string, asset_classes: string[], rate: number, max: number, more: Record<string, unknown> = {}) => ({
  product_key, name, line, cover_type: 'comprehensive', currency: 'TZS', asset_classes, min_sum_insured: 500_000, max_sum_insured: max, base_rate_pct: rate, min_premium: 60_000,
  policy_fee: 10_000, levy_pct: 18, excess_pct: 5, excess_min: 100_000, limits: [{ label: 'Any one event', amount: max }], exclusions: ['Wear and tear', 'Loss without forced entry'],
  required_documents: ['national_id'], terms_text: `Sample terms for ${name}. Demo product only: no real cover is given.`, ...more });

const CONSENT_F = { text_version: 'gulax-finance-consent-2026-12', customer_agreed: true };
const CONSENT_I = { text_version: 'gulax-insurance-consent-2026-12', customer_agreed: true };

/** A business applying for itself, optionally with its sales record, to one or more lenders. */
async function apply(as: Key, label: string, purpose: string, asset_class: string, facility_kind: string, price: number, deposit: number, term: number, products: string[], summary?: string) {
  const a = await post(as, '/finance-market/applications', { applicant_type: 'tenant_business', business_purpose: purpose, asset_class, facility_kind, currency: 'TZS', cash_price: price, deposit,
    requested_term_months: term, sales_summary_id: summary, request_key: key(`fa:${label}`) });
  const d = await get(as, `/finance-market/applications/${a.id}`);
  if (d.application.status === 'draft') await post(as, `/finance-market/applications/${a.id}/submit`, { consent: CONSENT_F, lenders: products.map(product_id => ({ product_id, document_kinds: [] })) });
  return a.id as string;
}
const myShare = async (as: Key, id: string) => (await get(as, `/finance-market/applications/${id}`)).shares[0];

async function ask(as: Key, label: string, asset_class: string, description: string, sum: number, use_type: string, products: string[], more: Record<string, unknown> = {}) {
  const r = await post(as, '/insurance-market/requests', { source: 'storefront', application_mode: 'direct_business', asset_class, asset_description: description, use_type, sum_insured: sum,
    currency: 'TZS', cover_start: day(1), request_key: key(`iq:${label}`), ...more });
  if (r.request.status === 'draft') await post(as, `/insurance-market/requests/${r.request.id}/submit`, { consent: CONSENT_I, insurers: products.map(product_id => ({ product_id, document_kinds: [] })) });
  return r.request.id as string;
}
const insShare = async (as: Key, id: string) => (await get(as, `/insurance-market/requests/${id}`)).shares[0];

/** From an open quote to a delivered policy. Returns the binding. */
async function issue(buyer: Key, insurer: Key, requestId: string, policy: string) {
  const view = () => get(buyer, `/insurance-market/requests/${requestId}`);
  let v = await view();
  if (!v.bindings.length) {
    const q = v.quotes.find((x: any) => x.status === 'open' && x.provider_tenant_id === TENANTS[insurer][0]);
    await post(buyer, `/insurance-market/quotes/${q.id}/accept`, { version: q.version, customer_confirmed: true, collector: 'insurer', request_key: key(`bind:${requestId}`) });
    v = await view();
  }
  const b = v.bindings[0];
  const at = `/insurance-market/bindings/${b.id}`;
  if (b.stage === 'accepted') {
    if (Number(b.premium_collected) < Number(b.premium_due)) await post(insurer, `${at}/collect`, { amount: Number(b.premium_due), reference: `DEMO-${policy}`, request_key: `demo-collect-${b.id}` });
    await post(insurer, `${at}/decide`, { decision: 'bound', note: 'Demo: risk accepted on standard terms' });
  }
  if (['accepted', 'bound'].includes(b.stage)) await post(insurer, `${at}/issue`, { policy_number: policy, certificate_ref: `${policy}-CERT` });
  if (b.stage !== 'delivered') await post(buyer, `${at}/deliver`, { channel: 'portal' });
  return (await view()).bindings[0];
}

/** Payroll, expenses, petty cash and campaigns in the other Hudumika apps. No campaign is ever launched here. */
async function runTheBusiness(as: 'garage' | 'shop') {
  console.log(`${as === 'garage' ? 'Garage' : 'Parts shop'}: payroll, expenses and campaigns`);
  const SALARY: Record<string, number> = { OWNER: 2_400_000, MANAGER: 1_350_000, FINANCE: 1_150_000, TECHNICIAN: 820_000, AVIATION_QUALITY: 1_450_000, SELLER: 560_000, SALES: 480_000, OFFICER: 620_000, JUNIOR: 390_000, INDEPENDENT_FUNDI: 700_000 };
  await step('monthly salaries', async () => {
    const staff = await hud(as, 'GET', '/hr/staff');
    for (const p of staff.data ?? staff) {
      if (!SALARY[p.role]) continue;
      const past = await hud(as, 'GET', `/hr/employments/${p.id}/compensation`);
      if (!(past.data ?? past).length) await hud(as, 'POST', `/hr/employments/${p.id}/compensation`, { base_salary: SALARY[p.role], effective_date: '2026-01-01' });
    }
  });
  await step('Tanzania payroll rates', () => hud(as, 'POST', '/payroll/settings/load-rates', {}));
  // Finance prepares the run and the owner approves it: one person may not do both.
  const run = async (offset: number, finish: boolean) => {
    const now = new Date(), d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const [y, m] = [d.getUTCFullYear(), d.getUTCMonth() + 1];
    const find = async () => (await hud(as, 'GET', '/payroll/runs')).find((r: any) => r.period_year === y && r.period_month === m);
    if (!await find()) await hud(as, 'POST', '/payroll/runs', { period_year: y, period_month: m }, 'finance');
    let r = await find();
    if (r.status === 'DRAFT') { await hud(as, 'POST', `/payroll/runs/${r.id}/calculate`, {}, 'finance'); r = await find(); }
    if (finish && r.status === 'CALCULATED') { await hud(as, 'POST', `/payroll/runs/${r.id}/approve`, {}); r = await find(); }
    if (finish && r.status === 'APPROVED') await hud(as, 'POST', `/payroll/runs/${r.id}/mark-paid`, {});
  };
  await step("last month's payroll, approved and paid", () => run(-1, true));
  await step("this month's payroll, waiting for the owner", () => run(0, false));

  await step('expense categories for the trade', async () => {
    if (!(await hud(as, 'GET', '/finance/capabilities/configuration')).industries.length)
      await hud(as, 'PUT', '/finance/capabilities/configuration/industries', { industries: as === 'garage' ? ['automotive'] : ['retail', 'automotive'] });
  });
  await step('expenses', async () => {
    const have = new Set(((await hud(as, 'GET', '/finance/expenses')).data ?? []).map((e: any) => e.name));
    const list: [string, number, string, number, string][] = as === 'garage'
      ? [['Workshop rent', 1_200_000, 'Rent', -12, 'Bank Transfer'], ['Electricity (LUKU)', 340_000, 'Utilities', -9, 'Mobile Money'], ['Engine oil drums', 1_860_000, 'Workshop consumables', -7, 'Bank Transfer'],
        ['Radiator repair by a specialist', 220_000, 'Outsourced repairs', -5, 'Cash'], ['Torque wrench set', 415_000, 'Tools', -4, 'Mobile Money'], ['Used oil collection', 90_000, 'Waste disposal', -2, 'Cash']]
      : [['Shop rent', 900_000, 'Rent', -12, 'Bank Transfer'], ['Electricity (LUKU)', 180_000, 'Utilities', -8, 'Mobile Money'], ['Boxes and packing tape', 145_000, 'Packaging', -6, 'Cash'],
        ['Boda deliveries', 210_000, 'Delivery costs', -3, 'Mobile Money'], ['Card machine fees', 64_000, 'Merchant fees', -1, 'Bank Transfer']];
    for (const [name, amount, category, when, payment_mode] of list) if (!have.has(name)) await hud(as, 'POST', '/finance/expenses', { name, amount, category, expense_date: day(when), payment_mode });
  });
  await step('petty cash box with a request to approve', async () => {
    const name = as === 'garage' ? 'Workshop petty cash' : 'Shop petty cash';
    const find = async () => ((await hud(as, 'GET', '/petti/wallets')).data ?? []).find((w: any) => w.name === name);
    if (await find()) return;
    await hud(as, 'POST', '/petti/wallets', { name, description: 'Small daily spending', currency: 'TZS' });
    const w = await find();
    await hud(as, 'POST', `/petti/wallets/${w.id}/deposits`, { amount: 500_000, reference: 'Opening float' });
    await hud(as, 'POST', `/petti/wallets/${w.id}/withdrawals`, { amount: 45_000, purpose: as === 'garage' ? 'Bolts and washers for the Hilux job' : 'Lunch for the stock count', payee_name: 'Demo duka' }, 'finance');
  });
  await step('sales campaigns, as drafts', async () => {
    const segs = (await hud(as, 'GET', '/pulse/segments')).data ?? [];
    const sname = as === 'garage' ? 'Customers with a phone number' : 'Trade customers';
    const seg = segs.find((x: any) => x.name === sname) ?? (await hud(as, 'POST', '/pulse/segments', { name: sname, source: 'customers', match_type: 'all', rules: [{ field: 'has_phone', op: 'is_true' }] })).data;
    const have = new Set(((await hud(as, 'GET', '/pulse/campaigns')).data ?? []).map((c: any) => c.name));
    const drafts = as === 'garage'
      ? [{ name: 'Service is due', channel: 'sms', body_text: 'Habari {{first_name}}, your vehicle is due for service. Book this week and get a free brake check. Karibu!' },
        { name: 'Rainy season check', channel: 'email', subject: 'Are your brakes and wipers ready for the rain?', body_html: '<p>Hello {{first_name}},</p><p>Bring your vehicle in for a free ten-point check before the long rains.</p>' }]
      : [{ name: 'Filter week', channel: 'sms', body_text: 'Habari {{first_name}}, 10% off oil and air filters this week. Reply or visit the shop. Karibu!' },
        { name: 'New clutch kits in stock', channel: 'email', subject: 'New clutch kits have arrived', body_html: '<p>Hello {{first_name}},</p><p>Clutch kits for Hilux and Hiace are back in stock. Ask us for a trade price.</p>' }];
    for (const d of drafts) if (!have.has(d.name)) await hud(as, 'POST', '/pulse/campaigns', { ...d, segment_id: seg.id });
  });
}

async function main() {
  await signIn();
  console.log('Business types');
  for (const k of Object.keys(TENANTS) as Key[]) await step(`${TENANTS[k][1]} is ${TENANTS[k][2]}`, async () => {
    const current = (await get(k, '/me')).business;
    if (current?.type !== TENANTS[k][2] || current?.declared === false) await post(k, '/business', { business_type: TENANTS[k][2] });
  });

  // The main branch takes everything; the slipway and the hangar only their own trade.
  console.log('What each garage location works on');
  for (const [branch, industry] of [['11111111-1111-4111-8111-400000000002', 'marine'], ['11111111-1111-4111-8111-400000000003', 'aviation']]) await step(industry, () => call('garage', 'PUT', `/branches/${branch}/industries`, { industries: [industry] }))
    .catch(e => console.log(`  --  ${industry} skipped: ${(e as Error).message}`));

  console.log('Lenders and insurers');
  let l1 = {} as Record<string, string>, l2 = l1, dl = l1, i1 = l1, i2 = l1;
  await step('Mwalimu Capital: bank loans', async () => { l1 = await provider('finance', 'lender1', { display_name: 'Mwalimu Capital Partners (Demo)', kind: 'bank', licence_ref: 'DEMO-BANK-01', jurisdictions: ['TZ'] }, [
    loan('stock-loan', 'Stock loan for spare parts shops', 2_000_000, 80_000_000, [3, 24], 18, ['inventory', 'other'], { required_documents: ['bank_statement'] }),
    loan('workshop-tools', 'Workshop tools and equipment loan', 1_000_000, 60_000_000, [6, 36], 17, ['tools', 'workshop', 'compressor', 'generator'], { min_deposit_pct: 10 }),
    loan('vehicle-loan', 'Business vehicle loan', 10_000_000, 400_000_000, [12, 60], 16.5, ['car', 'truck', 'bus', 'three_wheeler', 'motorcycle', 'trailer'], { min_deposit_pct: 20, insurance_required: true }),
  ]); });
  await step('Kilimanjaro Asset Finance: microfinance loans', async () => { l2 = await provider('finance', 'lender2', { display_name: 'Kilimanjaro Asset Finance (Demo)', kind: 'microfinance', licence_ref: 'DEMO-MFI-02', jurisdictions: ['TZ'] }, [
    loan('quick-stock', 'Quick stock top-up', 500_000, 15_000_000, [1, 12], 26, ['inventory', 'tools', 'other'], { arrangement_fee_pct: 2 }),
    loan('working-capital', 'Working capital for garages', 1_000_000, 30_000_000, [3, 18], 24, ['workshop', 'premises', 'other']),
    loan('boda-bajaj', 'Bajaj and motorcycle loan', 1_500_000, 14_000_000, [6, 24], 25, ['motorcycle', 'three_wheeler'], { min_deposit_pct: 15, insurance_required: true }),
  ]); });
  await step('Tanganyika Trucks: dealer credit', async () => { dl = await provider('finance', 'dealer', { display_name: 'Tanganyika Heavy Trucks (Demo)', kind: 'dealer_finance', licence_ref: 'DEMO-DLR-03', jurisdictions: ['TZ'] }, [
    loan('truck-hire-purchase', 'Truck hire purchase', 50_000_000, 600_000_000, [12, 60], 15, ['truck', 'trailer', 'bus'], { min_deposit_pct: 25, insurance_required: true }),
    loan('plant-hire-purchase', 'Plant and machinery hire purchase', 30_000_000, 500_000_000, [12, 48], 15.5, ['plant', 'agricultural', 'generator'], { min_deposit_pct: 25 }),
  ]); }).catch(e => console.log(`  --  dealer credit skipped: ${(e as Error).message}`));
  await step('Jubilee Cover: business policies', async () => { i1 = await provider('insurance', 'insurer1', { display_name: 'Kazi Jubilee Cover Underwriters (Demo)', kind: 'insurer', licence_ref: 'DEMO-INS-01', jurisdictions: ['TZ'] }, [
    cover('shop-stock', 'Shop stock cover', 'shop_stock', ['inventory', 'other'], 1.1, 300_000_000, { addons: [{ key: 'burglary', label: 'Burglary', rate_pct: 0.3 }, { key: 'flood', label: 'Flood', rate_pct: 0.2 }] }),
    cover('tools-equipment', 'Tools and equipment cover', 'tools_equipment', ['tools', 'compressor', 'generator', 'workshop'], 1.6, 150_000_000, { addons: [{ key: 'breakdown', label: 'Machine breakdown', rate_pct: 0.4 }] }),
    cover('customer-vehicles', 'Customer vehicles in your care', 'customer_custody', ['custody'], 0.9, 500_000_000),
    cover('motor-comprehensive', 'Motor comprehensive', 'motor', ['car', 'truck', 'bus', 'three_wheeler', 'motorcycle'], 3.5, 400_000_000, { required_documents: ['national_id', 'logbook'] }),
  ]); });
  await step('Serengeti Assurance: business policies', async () => { i2 = await provider('insurance', 'insurer2', { display_name: 'Serengeti General Assurance (Demo)', kind: 'insurer', licence_ref: 'DEMO-INS-02', jurisdictions: ['TZ'] }, [
    cover('shop-stock-plus', 'Shop stock plus', 'shop_stock', ['inventory', 'other'], 1.35, 250_000_000, { excess_pct: 2.5, addons: [{ key: 'transit', label: 'Goods on the way', rate_pct: 0.25 }] }),
    cover('premises', 'Garage and shop premises', 'garage_premises', ['premises', 'workshop'], 0.6, 900_000_000, { addons: [{ key: 'glass', label: 'Glass and signs', flat: 45_000 }] }),
    cover('tools-basic', 'Tools basic', 'tools_equipment', ['tools', 'compressor', 'generator'], 1.3, 60_000_000, { excess_pct: 10 }),
    cover('third-party', 'Motor third party', 'motor', ['car', 'truck', 'bus', 'three_wheeler', 'motorcycle'], 1.2, 200_000_000, { cover_type: 'tpo' }),
  ]); });

  console.log('Counter sales');
  const sales: [string, string, string, number, boolean][] = [
    ['s1', 'Ilala Motors', 'PRD-DEMO-FILTER', 2, true], ['s2', 'Walk-in customer', 'PRD-DEMO-FILTER', 1, true], ['s3', 'Temeke Haulage', 'PRD-DEMO-CLUTCH', 1, true],
    ['s4', 'Mbagala Garage', 'PRD-DEMO-FILTER', 3, true], ['s5', 'Kigamboni Fleet', 'PRD-DEMO-JACK', 1, true], ['s6', 'Ubungo Transporters', 'PRD-DEMO-CLUTCH', 1, false],
  ];
  for (const [ref, customer_name, product_id, quantity, paid] of sales) await step(`sale to ${customer_name}`, async () => {
    const r = await post('shop', '/store/orders', { request_key: `demo-sale-${ref}`, customer_name, payment_method: paid ? 'cash' : 'credit', source: 'counter', items: [{ product_id, quantity }] });
    const o = r.order ?? r;
    const total = Number(o.total ?? o.total_amount ?? r.invoice?.total ?? 0);
    if (paid && total > 0 && !['paid', 'completed'].includes(String(o.payment_status))) await post('shop', `/store/orders/${o.id}/payments`, { amount: total, method: 'cash', request_key: `demo-pay-${ref}` });
  }).catch(e => console.log(`  --  ${(e as Error).message}`));
  let summary: string | undefined;
  await step('sales record for lenders', async () => {
    const have = (await get('shop', '/finance-market/sales-summaries')).summaries[0];
    const made = have ?? await post('shop', '/finance-market/sales-summaries', { period_start: day(-90), period_end: day(), currency: 'TZS' });
    summary = (made.summary ?? made).id;
  });

  console.log('Loans');
  await step('new application waiting for a decision', () => apply('shop', 'stock-new', 'Brake pads and filters for the festive season', 'inventory', 'merchant_inventory', 12_000_000, 0, 12, [l1['stock-loan'], l2['quick-stock']], summary));
  await step('lender asked for more information', async () => {
    const id = await apply('shop', 'van', 'Delivery van for parts orders', 'car', 'asset_purchase', 38_000_000, 9_000_000, 36, [l1['vehicle-loan']], summary);
    const s = await myShare('lender1', id);
    if (['received', 'submitted', 'new'].includes(s.status)) await post('lender1', `/finance-market/shares/${s.id}/request-info`, { note: 'Please send the pro forma invoice for the van and your last three bank statements.' });
  });
  await step('offer waiting for the garage', async () => {
    const id = await apply('garage', 'lift', 'Two-post lift and compressor', 'tools', 'equipment', 18_000_000, 3_000_000, 24, [l1['workshop-tools']]);
    const s = await myShare('lender1', id);
    if (!(await get('lender1', `/finance-market/applications/${id}`)).offers.length) await post('lender1', `/finance-market/shares/${s.id}/offers`, { kind: 'approved', conditions: ['Equipment stays at the registered branch'] });
  });
  await step('accepted loan', async () => {
    const id = await apply('garage', 'capital', 'Working capital for the marine workshop', 'workshop', 'working_capital', 9_000_000, 0, 12, [l2['working-capital']]);
    const s = await myShare('lender2', id);
    let d = await get('garage', `/finance-market/applications/${id}`);
    if (!d.offers.length) { await post('lender2', `/finance-market/shares/${s.id}/offers`, { kind: 'approved' }); d = await get('garage', `/finance-market/applications/${id}`); }
    const o = d.offers.find((x: any) => x.status === 'open');
    if (o && !d.agreement) await post('garage', `/finance-market/offers/${o.id}/accept`, { customer_confirmed: true, request_key: key('accept-capital') });
  });
  await step('declined application', async () => {
    const id = await apply('garage', 'premises', 'Extension of the Kariakoo workshop', 'premises', 'working_capital', 28_000_000, 0, 18, [l2['working-capital']]);
    const s = await myShare('lender2', id);
    if (s.status !== 'declined') await post('lender2', `/finance-market/shares/${s.id}/decline`, { note: 'Building work is outside this loan. Please apply for a property loan.' });
  });
  if (dl['truck-hire-purchase']) await step('truck hire purchase request to the dealer', () => apply('garage', 'truck', 'Recovery truck for breakdown jobs', 'truck', 'asset_purchase', 120_000_000, 35_000_000, 48, [dl['truck-hire-purchase']]));

  console.log('Insurance');
  await step('new request with two insurers', () => ask('garage', 'premises', 'premises', 'Kariakoo workshop building and fittings', 180_000_000, 'premises', [i2['premises']]));
  await step('quotes to compare', async () => {
    const id = await ask('shop', 'stock-quotes', 'inventory', 'Spare parts stock at the second store', 45_000_000, 'garage_operations', [i1['shop-stock'], i2['shop-stock-plus']]);
    for (const [who, addons] of [['insurer1', ['burglary']], ['insurer2', ['transit']]] as const) {
      const s = await insShare(who, id);
      if (!(await get(who, `/insurance-market/requests/${id}`)).quotes.length) await post(who, `/insurance-market/shares/${s.id}/quotes`, { addons });
    }
  });
  await step('insurer asked a question', async () => {
    const id = await ask('garage', 'custody', 'custody', 'Customer vehicles parked overnight', 150_000_000, 'custody', [i1['customer-vehicles']]);
    const s = await insShare('insurer1', id);
    if (s.status === 'received') await post('insurer1', `/insurance-market/shares/${s.id}/request-info`, { note: 'How many vehicles stay overnight, and is there a guard?' });
  });
  let shopPolicy: any, garagePolicy: any;
  await step('issued stock policy', async () => {
    const id = await ask('shop', 'stock-policy', 'inventory', 'Spare parts stock at the main store', 60_000_000, 'garage_operations', [i1['shop-stock']], { cover_start: day() });
    const s = await insShare('insurer1', id);
    if (!(await get('insurer1', `/insurance-market/requests/${id}`)).quotes.length) await post('insurer1', `/insurance-market/shares/${s.id}/quotes`, { addons: ['burglary', 'flood'] });
    shopPolicy = await issue('shop', 'insurer1', id, 'DEMO-STK-0001');
  });
  await step('issued tools policy', async () => {
    const id = await ask('garage', 'tools-policy', 'tools', 'Diagnostic tools and hydraulic jacks', 22_000_000, 'garage_operations', [i1['tools-equipment']], { cover_start: day() });
    const s = await insShare('insurer1', id);
    if (!(await get('insurer1', `/insurance-market/requests/${id}`)).quotes.length) await post('insurer1', `/insurance-market/shares/${s.id}/quotes`, { addons: [] });
    garagePolicy = await issue('garage', 'insurer1', id, 'DEMO-TLS-0001');
  });
  await step('new claim on the stock policy', () => post('shop', `/insurance-market/bindings/${shopPolicy.id}/claims`, { incident_date: day(), incident_type: 'flood',
    description: 'Rain water reached the lower shelves and damaged boxed filters.', claimed_amount: 1_400_000, request_key: key('claim-flood') }));
  await step('assessed claim on the tools policy', async () => {
    const r = await post('garage', `/insurance-market/bindings/${garagePolicy.id}/claims`, { incident_date: day(), incident_type: 'theft',
      description: 'A diagnostic scanner was taken from the workshop bay during the night.', police_ref: 'DEMO/RB/221', claimed_amount: 2_600_000, request_key: key('claim-theft') });
    const c = r.claim ?? r;
    if ((c.status ?? 'reported') === 'reported') await post('insurer1', `/insurance-market/claims/${c.id}/assess`, { assessor_name: 'Demo Assessors', assessed_amount: 2_300_000, note: 'Scanner value agreed at the depreciated price.' });
  });

  console.log('Spare parts marketplace');
  const FILTER = '55555555-5555-4555-8555-000000000212', CLUTCH = '55555555-5555-4555-8555-000000000211';
  const price = async (id: string) => { const l = await get('garage', `/marketplace/listings/${id}`); return Number((l.listing ?? l).your_price ?? (l.listing ?? l).unit_price ?? (l.listing ?? l).price); };
  const buyer = { recipient_name: 'Hassan Mwinyi', recipient_phone: '+255700000101' };
  const order = async (label: string, listing_id: string, quantity: number, ref: string) => {
    const r = await post('garage', '/marketplace/orders', { request_key: `demo-order-${label}`, items: [{ listing_id, quantity, expected_unit_price: await price(listing_id) }],
      fulfilments: [{ seller_tenant_id: TENANTS.shop[0], mode: 'collection' }], ...buyer, payment_method: 'mpesa', payment_reference: ref });
    return (r.orders ?? [r])[0];
  };
  await step('order waiting for the shop', () => order('new', FILTER, 4, 'DEMO-MPESA-001'));
  await step('second order waiting for the shop', () => order('new2', CLUTCH, 1, 'DEMO-MPESA-002'));
  // Orders taken all the way: each one leaves a supplier bill in the garage, and a credit note in the shop where goods came back.
  const complete = async (label: string, listing_id: string, quantity: number, ref: string, refused = 0) => {
    const o = await order(label, listing_id, quantity, ref);
    const now = async () => (await get('shop', `/marketplace/orders/${o.id}`)).order;
    if ((await now()).payment_status !== 'verified') await post('shop', `/store/orders/${o.seller_order_id}/verify-payment`, { action: 'verify', record_payment_amount: Number(o.total_amount), request_key: `pay-${o.id}` });
    if (['placed', 'confirmed'].includes((await now()).status)) await post('shop', `/marketplace/orders/${o.id}/dispatch`, {});
    if ((await now()).status === 'dispatched') await post('garage', `/marketplace/orders/${o.id}/receive`, { request_key: `demo-receive-${label}`,
      lines: [{ item_id: o.items[0].id, accepted: quantity - refused, rejected: refused }], ...(refused ? { note: 'One filter arrived with a crushed box.' } : {}) });
    return now();
  };
  await step('order received, with its supplier bill', () => complete('received', FILTER, 2, 'DEMO-MPESA-003'));
  await step('order with a refused item, credited', async () => {
    const o = await complete('refused', FILTER, 3, 'DEMO-MPESA-004', 1);
    if (o.status === 'discrepancy') await post('shop', `/marketplace/orders/${o.id}/accept-refused`, {});
  });
  await step('order returned, with its credit note', async () => {
    const o = await complete('returned', FILTER, 1, 'DEMO-MPESA-005');
    if (o.status === 'returned') return;
    if (!o.return_requested_at) await post('garage', `/marketplace/orders/${o.id}/return`, { reason: 'The customer cancelled the job.' });
    await post('shop', `/marketplace/orders/${o.id}/accept-return`, {});
  });
  // The refused filter's refund is left for the shop to record; this one waits for the garage to confirm.
  await step('refund sent for the returned order', async () => {
    const o = (await get('shop', '/marketplace/orders?side=seller&page_size=100')).orders.find((x: any) => x.status === 'returned' && Number(x.refund_due) > 0);
    if (o) await post('shop', `/marketplace/orders/${o.id}/refund`, { method: 'mpesa', reference: 'DEMO-MPESA-R01', request_key: `demo-refund-${o.id}` });
  });
  await step('quote request waiting for a price', async () => {
    const list = await get('garage', '/marketplace/rfqs');
    if ((list.rfqs ?? list.items ?? []).length < 2) {
      const ask2 = (quantity: number, notes: string) => post('garage', '/marketplace/rfqs', { items: [{ listing_id: FILTER, quantity }], delivery_mode: 'collection', ...buyer, notes });
      const first = (await ask2(20, 'Price for a box of twenty, please.')).rfq;
      await post('shop', `/marketplace/rfqs/${first.id}/quote`, { prices: [{ listing_id: FILTER, unit_price: 70_000 }], valid_days: 14, notes: 'Box price for twenty.' });
      await ask2(8, 'We service eight Hilux this week.');
    }
  });

  for (const as of ['garage', 'shop'] as const) await runTheBusiness(as);
  console.log('Done.');
}

main().then(() => process.exit(0), e => { console.error(e.message ?? e); process.exit(1); });
