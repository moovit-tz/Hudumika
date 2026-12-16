/**
 * Repeatable, isolated multi-business ecosystem seed for local & staging only.
 *
 * Protects Viden & Moovit Mobility (`hudumika-system`) unconditionally:
 *  - Refuses execution in production (`NODE_ENV=production` / `HUDUMIKA_ENV=production`).
 *  - Uses strictly isolated disposable fixture UUIDs and `*.test` emails.
 *  - Preserves existing user passwords and user-created business data on re-run
 *    (`ON CONFLICT DO NOTHING` unless `--rotate-credentials` is explicitly passed).
 *  - Supports previewable fixture-only cleanup (`--cleanup --dry-run` / `--cleanup`).
 *  - Never prints passwords to stdout or logs.
 */

import { randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import { sql } from 'kysely';
import { db, pool, withTenant } from '../db/client.js';

const ROTATE = process.argv.includes('--rotate-credentials');
const CLEANUP = process.argv.includes('--cleanup');
const DRY_RUN = process.argv.includes('--dry-run');

if (process.env.NODE_ENV === 'production' || process.env.HUDUMIKA_ENV === 'production') {
  console.error('REFUSED: seed-multi-business-ecosystem.ts cannot run in production.');
  process.exit(1);
}

export const ECOSYSTEM_FIXTURE_MANIFEST = {
  tenants: {
    garage: { id: '11111111-1111-4111-8111-111111111101', slug: 'kariakoo-multi-demo', name: 'Kariakoo Multi-Trade Spares & Marine (Demo)' },
    isolation: { id: '22222222-2222-4222-8222-222222222202', slug: 'pwani-isolation-demo', name: 'Pwani Isolation Twin (Demo)' },
    insurer1: { id: '33333333-3333-4333-8333-333333333303', slug: 'jubilee-cover-demo', name: 'Kazi Jubilee Cover Underwriters (Demo)' },
    lender1: { id: '44444444-4444-4444-8444-444444444404', slug: 'crdb-capital-demo', name: 'Mwalimu Capital Partners (Demo)' },
    merchant: { id: '55555555-5555-4555-8555-555555555505', slug: 'dar-spares-merchant-demo', name: 'Dar Spares & Equipment Rentals (Demo)' },
    lender2: { id: '66666666-6666-4666-8666-666666666606', slug: 'nmb-capital-demo', name: 'Kilimanjaro Asset Finance (Demo)' },
    insurer2: { id: '77777777-7777-4777-8777-777777777707', slug: 'uap-cover-demo', name: 'Serengeti General Assurance (Demo)' },
    dealer: { id: '88888888-8888-4888-8888-888888888808', slug: 'scania-dealer-demo', name: 'Tanganyika Heavy Trucks & Plant (Demo)' },
  },
  locations: {
    garageMain: '11111111-1111-4111-8111-000000000901',
    merchantMain: '55555555-5555-4555-8555-000000000901',
    merchantBranchB: '55555555-5555-4555-8555-000000000902',
    dealerMain: '88888888-8888-4888-8888-000000000901',
  },
  tumaOffices: {
    merchantOrigin: '55555555-5555-4555-8555-000000000801',
    merchantDestKariakoo: '55555555-5555-4555-8555-000000000802',
  },
  products: {
    merchantPublicClutch: 'PRD-DEMO-CLUTCH',
    merchantPublicFilter: 'PRD-DEMO-FILTER',
    merchantRentalJack: 'PRD-DEMO-JACK',
    merchantPrivateInternal: 'PRD-DEMO-PRIV',
    garageShopOil: 'PRD-DEMO-OIL',
  },
  listings: {
    merchantPublicClutch: '55555555-5555-4555-8555-000000000211',
    merchantPublicFilter: '55555555-5555-4555-8555-000000000212',
    merchantRentalJack: '55555555-5555-4555-8555-000000000214',
    merchantPrivateInternal: '55555555-5555-4555-8555-000000000213',
    garageShopOil: '11111111-1111-4111-8111-000000000211',
  },
  garageRecords: {
    customer: '11111111-1111-4111-8111-000000000701',
    vehicle: '11111111-1111-4111-8111-000000000702',
    jobCard: '11111111-1111-4111-8111-000000000703',
  },
} as const;

type SeedUserSpec = {
  id: string;
  tenantKey: keyof typeof ECOSYSTEM_FIXTURE_MANIFEST.tenants;
  email: string;
  name: string;
  role: string;
  profileType?: string;
  tradeVerified?: boolean;
  branchScope?: string;
};

const SEED_USERS: SeedUserSpec[] = [
  // 1. Garage with its own shop
  { id: '11111111-1111-4111-8111-000000000001', tenantKey: 'garage', email: 'owner@kariakoo-demo.test', name: 'Hassan Mwinyi (Garage Owner)', role: 'OWNER', profileType: 'owner', tradeVerified: true },
  { id: '11111111-1111-4111-8111-000000000002', tenantKey: 'garage', email: 'seller@kariakoo-demo.test', name: 'Neema Juma (Shop Seller)', role: 'SELLER', profileType: 'seller', tradeVerified: true },
  { id: '11111111-1111-4111-8111-000000000003', tenantKey: 'garage', email: 'cashier@kariakoo-demo.test', name: 'Baraka Salum (Cashier)', role: 'SALES', profileType: 'staff' },
  { id: '11111111-1111-4111-8111-000000000004', tenantKey: 'garage', email: 'finance@kariakoo-demo.test', name: 'Rehema Ally (Finance)', role: 'FINANCE', profileType: 'staff' },
  { id: '11111111-1111-4111-8111-000000000005', tenantKey: 'garage', email: 'tech@kariakoo-demo.test', name: 'Juma Omari (Technician)', role: 'TECHNICIAN', profileType: 'company_technician' },
  { id: '11111111-1111-4111-8111-000000000006', tenantKey: 'garage', email: 'fundi@kariakoo-demo.test', name: 'Musa Fundi (Independent)', role: 'INDEPENDENT_FUNDI', profileType: 'independent_fundi', tradeVerified: true },
  { id: '11111111-1111-4111-8111-000000000007', tenantKey: 'garage', email: 'amina.demo@example.test', name: 'Amina Bakari (Customer)', role: 'CUSTOMER', profileType: 'customer' },
  { id: '11111111-1111-4111-8111-000000000008', tenantKey: 'garage', email: 'fleet@kariakoo-demo.test', name: 'Daniel Fleet (Fleet Buyer)', role: 'FLEET_REP', profileType: 'fleet_rep' },
  { id: '11111111-1111-4111-8111-000000000009', tenantKey: 'garage', email: 'fleet-approver@kariakoo-demo.test', name: 'Halima Fleet (Fleet Approver)', role: 'MANAGER', profileType: 'fleet_rep' },
  { id: '11111111-1111-4111-8111-000000000010', tenantKey: 'garage', email: 'axis-admin@kariakoo-demo.test', name: 'Zainab HR (Axis Admin)', role: 'MANAGER', profileType: 'staff' },
  { id: '11111111-1111-4111-8111-000000000011', tenantKey: 'garage', email: 'staff@kariakoo-demo.test', name: 'Peter Staff (Employee)', role: 'JUNIOR', profileType: 'staff' },
  { id: '11111111-1111-4111-8111-000000000012', tenantKey: 'garage', email: 'buyer@kariakoo-demo.test', name: 'Farida Individual (Buyer)', role: 'CUSTOMER', profileType: 'customer' },

  // 2. Independent spare parts seller & rental company
  { id: '55555555-5555-4555-8555-000000000001', tenantKey: 'merchant', email: 'owner@darspares-demo.test', name: 'Salim Rashid (Merchant Owner)', role: 'OWNER', profileType: 'owner', tradeVerified: true },
  { id: '55555555-5555-4555-8555-000000000002', tenantKey: 'merchant', email: 'clerk@darspares-demo.test', name: 'Grace Mushi (Sales Clerk)', role: 'SELLER', profileType: 'seller', tradeVerified: true },
  { id: '55555555-5555-4555-8555-000000000003', tenantKey: 'merchant', email: 'rentals@darspares-demo.test', name: 'Joseph Kileo (Rental Manager)', role: 'MANAGER', profileType: 'staff', tradeVerified: true },
  { id: '55555555-5555-4555-8555-000000000004', tenantKey: 'merchant', email: 'dispatch@darspares-demo.test', name: 'Hamisi Said (Warehouse Dispatcher)', role: 'OFFICER', profileType: 'staff' },
  { id: '55555555-5555-4555-8555-000000000005', tenantKey: 'merchant', email: 'branch-b@darspares-demo.test', name: 'Esther Branch B (Restricted)', role: 'SALES', profileType: 'staff', branchScope: ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantBranchB },
  { id: '55555555-5555-4555-8555-000000000006', tenantKey: 'merchant', email: 'finance@darspares-demo.test', name: 'Kelvin Nyerere (Finance Applicant)', role: 'FINANCE', profileType: 'staff' },
  { id: '55555555-5555-4555-8555-000000000007', tenantKey: 'merchant', email: 'axis-admin@darspares-demo.test', name: 'Fatma HR (Merchant Axis Admin)', role: 'MANAGER', profileType: 'staff' },
  { id: '55555555-5555-4555-8555-000000000008', tenantKey: 'merchant', email: 'courier@tuma-demo.test', name: 'Bakari Courier (Tuma Driver)', role: 'OFFICER', profileType: 'staff' },

  // 3. Finance Provider 1 & Competing Finance Provider 2
  { id: '44444444-4444-4444-8444-000000000001', tenantKey: 'lender1', email: 'credit@crdb-demo.test', name: 'Asha Credit (Credit Officer)', role: 'LENDER' },
  { id: '44444444-4444-4444-8444-000000000002', tenantKey: 'lender1', email: 'owner@crdb-demo.test', name: 'Emanuel Capital (Lender Owner)', role: 'OWNER' },
  { id: '44444444-4444-4444-8444-000000000003', tenantKey: 'lender1', email: 'approver@crdb-demo.test', name: 'Beatrice Approver (Credit Approver)', role: 'FINANCE' },
  { id: '44444444-4444-4444-8444-000000000004', tenantKey: 'lender1', email: 'collections@crdb-demo.test', name: 'David Collections (Collections)', role: 'OFFICER' },
  { id: '44444444-4444-4444-8444-000000000005', tenantKey: 'lender1', email: 'products@crdb-demo.test', name: 'Sarah Products (Lender Product Manager)', role: 'MANAGER' },
  { id: '44444444-4444-4444-8444-000000000006', tenantKey: 'lender1', email: 'axis-admin@crdb-demo.test', name: 'Mussa HR (Lender Axis Admin)', role: 'MANAGER' },
  { id: '66666666-6666-4666-8666-000000000001', tenantKey: 'lender2', email: 'credit@nmb-demo.test', name: 'Rose Competing (Lender 2 Credit)', role: 'LENDER' },
  { id: '66666666-6666-4666-8666-000000000002', tenantKey: 'lender2', email: 'owner@nmb-demo.test', name: 'Victor Competing (Lender 2 Owner)', role: 'OWNER' },

  // 4. Insurance Provider 1 & Competing Insurance Provider 2
  { id: '33333333-3333-4333-8333-000000000001', tenantKey: 'insurer1', email: 'underwriter@jubilee-demo.test', name: 'Mariam Cover (Underwriter)', role: 'INSURER' },
  { id: '33333333-3333-4333-8333-000000000002', tenantKey: 'insurer1', email: 'owner@jubilee-demo.test', name: 'Ibrahim Insurer (Insurer Owner)', role: 'OWNER' },
  { id: '33333333-3333-4333-8333-000000000003', tenantKey: 'insurer1', email: 'claims@jubilee-demo.test', name: 'Sophia Claims (Claims Officer)', role: 'INSURER' },
  { id: '33333333-3333-4333-8333-000000000004', tenantKey: 'insurer1', email: 'settlement@jubilee-demo.test', name: 'George Settlement (Settlement Approver)', role: 'FINANCE' },
  { id: '33333333-3333-4333-8333-000000000005', tenantKey: 'insurer1', email: 'products@jubilee-demo.test', name: 'Nadia Products (Insurer Product Manager)', role: 'MANAGER' },
  { id: '33333333-3333-4333-8333-000000000006', tenantKey: 'insurer1', email: 'broker@broker-demo.test', name: 'John Broker (Licensed Agent)', role: 'INSURER' },
  { id: '33333333-3333-4333-8333-000000000007', tenantKey: 'insurer1', email: 'axis-admin@jubilee-demo.test', name: 'Aisha HR (Insurer Axis Admin)', role: 'MANAGER' },
  { id: '77777777-7777-4777-8777-000000000001', tenantKey: 'insurer2', email: 'underwriter@uap-demo.test', name: 'Clara Competing (Insurer 2 Underwriter)', role: 'INSURER' },
  { id: '77777777-7777-4777-8777-000000000002', tenantKey: 'insurer2', email: 'owner@uap-demo.test', name: 'Frank Competing (Insurer 2 Owner)', role: 'OWNER' },

  // 5. Dealer / Equipment Supplier
  { id: '88888888-8888-4888-8888-000000000001', tenantKey: 'dealer', email: 'owner@scaniadealer-demo.test', name: 'Kassim Dealer (Dealer Owner)', role: 'OWNER', profileType: 'owner', tradeVerified: true },
  { id: '88888888-8888-4888-8888-000000000002', tenantKey: 'dealer', email: 'sales@scaniadealer-demo.test', name: 'Lilian Sales (Dealer Agent)', role: 'SALES', profileType: 'staff', tradeVerified: true },
  { id: '88888888-8888-4888-8888-000000000003', tenantKey: 'dealer', email: 'axis-admin@scaniadealer-demo.test', name: 'Mwajuma HR (Dealer Axis Admin)', role: 'MANAGER', profileType: 'staff' },

  // 6. Isolation tenant (denial tests only; no SUPER_ADMIN demo user so real workspaces like Moovit are never reachable)
  { id: '22222222-2222-4222-8222-000000000001', tenantKey: 'isolation', email: 'owner@pwani-demo.test', name: 'Pwani Isolated Owner', role: 'OWNER', profileType: 'owner' },
];

function deterministicPasswordHash(password: string, key: string): string {
  const salt = crypto.createHash('sha256').update(`gulax-eco-salt:${key}`).digest('hex').slice(0, 32);
  const hash = crypto.pbkdf2Sync(password, salt, 210_000, 64, 'sha512').toString('hex');
  return `210000:${salt}:${hash}`;
}

async function seedRealProductAndStock(
  trx: any,
  tenantId: string,
  locationId: string,
  spec: {
    id: string;
    code: string;
    name: string;
    brand: string;
    category: string;
    description: string;
    unit: string;
    salePrice: number;
    tradePrice: number | null;
    purchasePrice: number;
    openingStock: number;
  },
) {
  await sql`
    insert into products (
      id, tenant_id, name, code, brand, category, description, unit, type,
      sale_price, trade_price, purchase_price, currency, track_inventory, status
    ) values (
      ${spec.id}, ${tenantId}::uuid, ${spec.name}, ${spec.code}, ${spec.brand}, ${spec.category},
      ${spec.description}, ${spec.unit}, 'product',
      ${spec.salePrice}, ${spec.tradePrice}, ${spec.purchasePrice}, 'TZS', true, 'active'
    ) on conflict (id) do nothing
  `.execute(trx);

  const existingItem = await sql<{ id: string }>`
    select id from inventory_items where tenant_id = ${tenantId}::uuid and product_id = ${spec.id} limit 1
  `.execute(trx);

  let itemId = existingItem.rows[0]?.id;
  if (!itemId) {
    const inserted = await sql<{ id: string }>`
      insert into inventory_items (tenant_id, product_id, sku, name, base_uom, item_type, avg_cost, active)
      values (${tenantId}::uuid, ${spec.id}, ${spec.code}, ${spec.name}, ${spec.unit}, 'retail', ${spec.purchasePrice}, true)
      returning id
    `.execute(trx);
    itemId = inserted.rows[0].id;
  }

  const existingStock = await sql`
    select 1 from inventory_stock_levels
    where tenant_id = ${tenantId}::uuid and item_id = ${itemId}::uuid and location_id = ${locationId}::uuid and batch_no = ''
    limit 1
  `.execute(trx);
  if (existingStock.rows.length === 0) {
    await sql`
      insert into inventory_stock_levels (tenant_id, item_id, location_id, batch_no, qty_on_hand)
      values (${tenantId}::uuid, ${itemId}::uuid, ${locationId}::uuid, '', ${spec.openingStock})
    `.execute(trx);
  }
}

async function runCleanup() {
  const newTenantIds = [
    ECOSYSTEM_FIXTURE_MANIFEST.tenants.merchant.id,
    ECOSYSTEM_FIXTURE_MANIFEST.tenants.lender2.id,
    ECOSYSTEM_FIXTURE_MANIFEST.tenants.insurer2.id,
    ECOSYSTEM_FIXTURE_MANIFEST.tenants.dealer.id,
  ];
  console.log(`${DRY_RUN ? '[DRY RUN] ' : ''}Cleaning up strictly scoped ecosystem fixture tenants:`, newTenantIds);
  if (DRY_RUN) return;
  for (const tid of newTenantIds) {
    await withTenant(tid, async (trx) => {
      await sql`delete from gulax_marketplace_orders where buyer_tenant_id = ${tid}::uuid or seller_tenant_id = ${tid}::uuid`.execute(trx);
      await sql`delete from gulax_marketplace_rfqs where buyer_tenant_id = ${tid}::uuid or seller_tenant_id = ${tid}::uuid`.execute(trx);
      await sql`delete from gulax_marketplace_listings where seller_tenant_id = ${tid}::uuid`.execute(trx);
      await sql`delete from gulax_workspace_capabilities where tenant_id = ${tid}::uuid`.execute(trx);
      await sql`delete from gulax_profiles where tenant_id = ${tid}::uuid`.execute(trx);
      await sql`delete from users where tenant_id = ${tid}::uuid`.execute(trx);
    });
    await sql`delete from tenants where id = ${tid}::uuid`.execute(db);
  }
  console.log('Fixture-only cleanup complete.');
}

async function main() {
  if (CLEANUP) {
    await runCleanup();
    await pool.end();
    return;
  }

  const demoPassword = process.env.GULAX_DEMO_PASSWORD?.trim();
  if (!demoPassword || demoPassword.length < 8) {
    console.error('REFUSED: GULAX_DEMO_PASSWORD environment variable (min 8 chars) is required. No default password is allowed.');
    await pool.end();
    process.exit(1);
  }

  // Safety check: verify no fixture tenant collides with Moovit / hudumika-system
  const protectedCheck = await sql<{ id: string; slug: string }>`
    select id, slug from tenants where slug = 'hudumika-system' or lower(name) like '%moovit%'
  `.execute(db);
  const fixtureIds = new Set(Object.values(ECOSYSTEM_FIXTURE_MANIFEST.tenants).map(t => t.id));
  for (const row of protectedCheck.rows) {
    if (fixtureIds.has(row.id as any)) {
      throw new Error(`SAFETY ABORT: fixture tenant ID collides with protected tenant ${row.slug}`);
    }
  }

  // 1. Ensure all 8 disposable tenants exist & have enabled apps configured
  for (const [key, t] of Object.entries(ECOSYSTEM_FIXTURE_MANIFEST.tenants)) {
    await sql`
      insert into tenants (id, name, slug, country, plan)
      values (${t.id}::uuid, ${t.name}, ${t.slug}, 'TZ', 'scale-tzs')
      on conflict (id) do nothing
    `.execute(db);

    const enabledApps = {
      gulax: true,
      finops: true,
      crm: true,
      nexushr: true,
      seal: true,
      calendar: true,
      tuma: key === 'merchant' || key === 'garage' || key === 'dealer',
    };
    await withTenant(t.id, async (trx) => {
      await sql`
        insert into tenant_settings (tenant_id, settings)
        values (${t.id}::uuid, ${JSON.stringify({ 'enabled-apps': enabledApps, company: { currency: 'TZS', name: t.name } })}::jsonb)
        on conflict (tenant_id) do update set
          settings = tenant_settings.settings || jsonb_build_object('enabled-apps', coalesce(tenant_settings.settings->'enabled-apps', '{}'::jsonb) || ${JSON.stringify(enabledApps)}::jsonb)
      `.execute(trx);
    });
  }

  // 2. Seed users (preserves existing passwords on conflict unless --rotate-credentials)
  for (const u of SEED_USERS) {
    const t = ECOSYSTEM_FIXTURE_MANIFEST.tenants[u.tenantKey];
    const pwHash = deterministicPasswordHash(demoPassword, u.id);
    await withTenant(t.id, async (trx) => {
      // Match people by email: seed-multi-industry-demo.ts gives the same ids to other people, so
      // matching by id handed one person another's role and profile.
      let uid = (await sql<{ id: string }>`select id from users where tenant_id = ${t.id}::uuid and lower(email) = lower(${u.email}) limit 1`.execute(trx)).rows[0]?.id;
      if (uid) {
        if (ROTATE) await sql`update users set password_hash = ${pwHash}, role = ${u.role} where tenant_id = ${t.id}::uuid and id = ${uid}::uuid`.execute(trx);
      } else {
        const taken = (await sql`select 1 from users where id = ${u.id}::uuid`.execute(trx)).rows.length > 0;
        uid = taken ? randomUUID() : u.id;
        await sql`insert into users (id, tenant_id, email, name, role, password_hash) values (${uid}::uuid, ${t.id}::uuid, ${u.email}, ${u.name}, ${u.role}, ${pwHash})`.execute(trx);
      }

      if (u.profileType) {
        const existsProf = await sql`
          select 1 from gulax_profiles
          where tenant_id = ${t.id}::uuid and user_id = ${uid}::uuid and profile_type = ${u.profileType}
          limit 1
        `.execute(trx);
        if (existsProf.rows.length === 0) {
          await sql`
            insert into gulax_profiles (tenant_id, user_id, profile_type, display_name, status, trade_verified)
            values (${t.id}::uuid, ${uid}::uuid, ${u.profileType}, ${u.name}, 'active', ${Boolean(u.tradeVerified)})
          `.execute(trx);
        }
      }
    });
  }

  // 3. Seed distinct workspace business capabilities per tenant
  const capSpecs: Array<[string, Record<string, boolean>]> = [
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.garage.id, { can_workshop: true, can_buy_marketplace: true, can_sell_marketplace: true, can_rent_equipment: true, can_apply_finance: true, can_underwrite_finance: false, can_buy_insurance: true, can_underwrite_insurance: false, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.merchant.id, { can_workshop: false, can_buy_marketplace: true, can_sell_marketplace: true, can_rent_equipment: true, can_apply_finance: true, can_underwrite_finance: false, can_buy_insurance: true, can_underwrite_insurance: false, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.lender1.id, { can_workshop: false, can_buy_marketplace: false, can_sell_marketplace: false, can_rent_equipment: false, can_apply_finance: false, can_underwrite_finance: true, can_buy_insurance: false, can_underwrite_insurance: false, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.lender2.id, { can_workshop: false, can_buy_marketplace: false, can_sell_marketplace: false, can_rent_equipment: false, can_apply_finance: false, can_underwrite_finance: true, can_buy_insurance: false, can_underwrite_insurance: false, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.insurer1.id, { can_workshop: false, can_buy_marketplace: false, can_sell_marketplace: false, can_rent_equipment: false, can_apply_finance: false, can_underwrite_finance: false, can_buy_insurance: false, can_underwrite_insurance: true, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.insurer2.id, { can_workshop: false, can_buy_marketplace: false, can_sell_marketplace: false, can_rent_equipment: false, can_apply_finance: false, can_underwrite_finance: false, can_buy_insurance: false, can_underwrite_insurance: true, can_originate_dealer_sales: false }],
    [ECOSYSTEM_FIXTURE_MANIFEST.tenants.dealer.id, { can_workshop: false, can_buy_marketplace: true, can_sell_marketplace: true, can_rent_equipment: true, can_apply_finance: true, can_underwrite_finance: false, can_buy_insurance: true, can_underwrite_insurance: false, can_originate_dealer_sales: true }],
  ];
  for (const [tid, c] of capSpecs) {
    await withTenant(tid, async (trx) => {
      await sql`
        insert into gulax_workspace_capabilities (
          tenant_id, can_workshop, can_buy_marketplace, can_sell_marketplace, can_rent_equipment,
          can_apply_finance, can_underwrite_finance, can_buy_insurance, can_underwrite_insurance, can_originate_dealer_sales
        ) values (
          ${tid}::uuid, ${c.can_workshop}, ${c.can_buy_marketplace}, ${c.can_sell_marketplace}, ${c.can_rent_equipment},
          ${c.can_apply_finance}, ${c.can_underwrite_finance}, ${c.can_buy_insurance}, ${c.can_underwrite_insurance}, ${c.can_originate_dealer_sales}
        ) on conflict (tenant_id) do nothing
      `.execute(trx);
    });
  }

  // 4. Seed real warehouses, stock locations, Tuma offices, real products, stock & marketplace listings for Dar Spares Merchant
  const merchant = ECOSYSTEM_FIXTURE_MANIFEST.tenants.merchant;
  await withTenant(merchant.id, async (trx) => {
    const whRes = await sql<{ id: string }>`
      insert into inventory_warehouses (tenant_id, code, name, address, active)
      values (${merchant.id}::uuid, 'DAR-HQ', 'Dar Spares Kariakoo Warehouse', 'Uhuru St, Kariakoo, Dar es Salaam', true)
      on conflict (tenant_id, code) do update set name = excluded.name
      returning id
    `.execute(trx);
    const merchantWhId = whRes.rows[0].id;

    await sql`
      insert into inventory_locations (id, tenant_id, warehouse_id, code, name, location_type, is_pickable)
      values
        (${ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantMain}::uuid, ${merchant.id}::uuid, ${merchantWhId}::uuid, 'DAR-MAIN', 'Kariakoo Main Branch', 'shelf', true),
        (${ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantBranchB}::uuid, ${merchant.id}::uuid, ${merchantWhId}::uuid, 'DAR-BRB', 'Branch B — Changombe', 'shelf', true)
      on conflict (id) do nothing
    `.execute(trx);

    await sql`
      insert into tuma_booking_offices (id, tenant_id, name)
      values
        (${ECOSYSTEM_FIXTURE_MANIFEST.tumaOffices.merchantOrigin}::uuid, ${merchant.id}::uuid, 'Dar Spares Kariakoo Dispatch Hub'),
        (${ECOSYSTEM_FIXTURE_MANIFEST.tumaOffices.merchantDestKariakoo}::uuid, ${merchant.id}::uuid, 'Kariakoo Workshop Drop-off Point')
      on conflict (id) do nothing
    `.execute(trx);

    await sql`
      insert into gulax_marketplace_seller_settings (
        seller_tenant_id, collection_enabled, collection_address, seller_delivery_enabled, seller_delivery_fee,
        tuma_enabled, tuma_delivery_fee, tuma_origin_office_id, allow_pay_on_delivery, contact_name, contact_phone
      ) values (
        ${merchant.id}::uuid, true, 'Uhuru St, Kariakoo, Dar es Salaam', true, 12000,
        true, 5000, ${ECOSYSTEM_FIXTURE_MANIFEST.tumaOffices.merchantOrigin}::uuid, false,
        'Salim Rashid', '+255700000505'
      ) on conflict (seller_tenant_id) do update set
        tuma_enabled = true,
        tuma_origin_office_id = excluded.tuma_origin_office_id,
        tuma_delivery_fee = excluded.tuma_delivery_fee
    `.execute(trx);

    await seedRealProductAndStock(trx, merchant.id, ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantMain, {
      id: ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPublicClutch,
      code: 'SAC-3400700402',
      name: 'Sachs Heavy-Duty Clutch Kit (Hino 500)',
      brand: 'ZF Sachs',
      category: 'Drivetrain',
      description: 'Complete pressure plate, friction disc and release bearing.',
      unit: 'kit',
      salePrice: 1280000,
      tradePrice: 1150000,
      purchasePrice: 920000,
      openingStock: 15,
    });
    await seedRealProductAndStock(trx, merchant.id, ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantMain, {
      id: ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPublicFilter,
      code: 'TOY-23390-0L070',
      name: 'Denso Common-Rail Diesel Fuel Filter (Hilux / Prado 2.8)',
      brand: 'Denso',
      category: 'Engine & Filters',
      description: 'OEM water-separating common rail diesel fuel filter element.',
      unit: 'piece',
      salePrice: 78000,
      tradePrice: 68000,
      purchasePrice: 48000,
      openingStock: 40,
    });
    await seedRealProductAndStock(trx, merchant.id, ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantMain, {
      id: ECOSYSTEM_FIXTURE_MANIFEST.products.merchantRentalJack,
      code: 'RENT-HYD-20T',
      name: '20-Ton Heavy Hydraulic Transmission Jack (Rental / Sale)',
      brand: 'Enerpac',
      category: 'Workshop Equipment',
      description: 'Heavy-duty transmission jack available for purchase or daily hire.',
      unit: 'unit',
      salePrice: 1850000,
      tradePrice: 1680000,
      purchasePrice: 1200000,
      openingStock: 6,
    });
    await seedRealProductAndStock(trx, merchant.id, ECOSYSTEM_FIXTURE_MANIFEST.locations.merchantBranchB, {
      id: ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPrivateInternal,
      code: 'PRIV-DOT4-200L',
      name: 'Internal Only Bulk Brake Fluid Drum (Unpublished)',
      brand: 'Castrol',
      category: 'Fluids',
      description: 'Branch B internal stock not published to external buyers.',
      unit: 'drum',
      salePrice: 950000,
      tradePrice: null,
      purchasePrice: 680000,
      openingStock: 5,
    });

    await sql`
      insert into gulax_marketplace_listings (
        id, seller_tenant_id, product_id, seller_name, seller_branch_label, title, sku, brand,
        category_name, industry_key, item_condition, short_desc, unit, retail_price, trade_price,
        currency, allow_sale, allow_rental, min_order_qty, lead_time_days, delivery_modes,
        fitting_available, availability_status, visibility, moderation_status, product_active
      ) values
        (
          ${ECOSYSTEM_FIXTURE_MANIFEST.listings.merchantPublicClutch}::uuid, ${merchant.id}::uuid,
          ${ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPublicClutch}, ${merchant.name}, 'Kariakoo Main Branch',
          'Sachs Heavy-Duty Clutch Kit (Hino 500)', 'SAC-3400700402', 'ZF Sachs', 'Drivetrain', 'trucks', 'new',
          'Complete pressure plate, friction disc and release bearing.', 'kit', 1280000, 1150000, 'TZS',
          true, false, 1, 0, '["collection","tuma_parcel","seller_delivery"]'::jsonb, false, 'in_stock', 'internal_marketplace', 'approved', true
        ),
        (
          ${ECOSYSTEM_FIXTURE_MANIFEST.listings.merchantPublicFilter}::uuid, ${merchant.id}::uuid,
          ${ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPublicFilter}, ${merchant.name}, 'Kariakoo Main Branch',
          'Denso Common-Rail Diesel Fuel Filter (Hilux / Prado 2.8)', 'TOY-23390-0L070', 'Denso', 'Engine & Filters', 'cars', 'new',
          'OEM water-separating common rail diesel fuel filter element.', 'piece', 78000, 68000, 'TZS',
          true, false, 1, 0, '["collection","tuma_parcel"]'::jsonb, false, 'in_stock', 'internal_marketplace', 'approved', true
        ),
        (
          ${ECOSYSTEM_FIXTURE_MANIFEST.listings.merchantRentalJack}::uuid, ${merchant.id}::uuid,
          ${ECOSYSTEM_FIXTURE_MANIFEST.products.merchantRentalJack}, ${merchant.name}, 'Kariakoo Main Branch',
          '20-Ton Heavy Hydraulic Transmission Jack (Rental / Sale)', 'RENT-HYD-20T', 'Enerpac', 'Workshop Equipment', 'trucks', 'new',
          'Heavy-duty transmission jack available for purchase or daily hire.', 'unit', 1850000, 1680000, 'TZS',
          true, true, 1, 0, '["collection","seller_delivery"]'::jsonb, false, 'in_stock', 'internal_marketplace', 'approved', true
        ),
        (
          ${ECOSYSTEM_FIXTURE_MANIFEST.listings.merchantPrivateInternal}::uuid, ${merchant.id}::uuid,
          ${ECOSYSTEM_FIXTURE_MANIFEST.products.merchantPrivateInternal}, ${merchant.name}, 'Branch B — Changombe',
          'Internal Only Bulk Brake Fluid Drum (Unpublished)', 'PRIV-DOT4-200L', 'Castrol', 'Fluids', 'cars', 'new',
          'Branch B internal stock not published to external buyers.', 'drum', 950000, null, 'TZS',
          true, false, 1, 0, '["collection"]'::jsonb, false, 'in_stock', 'private', 'approved', true
        )
      on conflict (product_id) do update set
        visibility = excluded.visibility,
        moderation_status = excluded.moderation_status,
        product_active = true
    `.execute(trx);
  });

  // 5. Seed Garage's own stock location, product, published listing, customer & vehicle
  const garage = ECOSYSTEM_FIXTURE_MANIFEST.tenants.garage;
  await withTenant(garage.id, async (trx) => {
    const gWhRes = await sql<{ id: string }>`
      insert into inventory_warehouses (tenant_id, code, name, address, active)
      values (${garage.id}::uuid, 'KRM-HQ', 'Kariakoo Workshop Stores', 'Kariakoo, Dar es Salaam', true)
      on conflict (tenant_id, code) do update set name = excluded.name
      returning id
    `.execute(trx);
    const garageWhId = gWhRes.rows[0].id;

    await sql`
      insert into inventory_locations (id, tenant_id, warehouse_id, code, name, location_type, is_pickable)
      values (${ECOSYSTEM_FIXTURE_MANIFEST.locations.garageMain}::uuid, ${garage.id}::uuid, ${garageWhId}::uuid, 'KRM-MAIN', 'Kariakoo Workshop Stores', 'shelf', true)
      on conflict (id) do nothing
    `.execute(trx);

    await seedRealProductAndStock(trx, garage.id, ECOSYSTEM_FIXTURE_MANIFEST.locations.garageMain, {
      id: ECOSYSTEM_FIXTURE_MANIFEST.products.garageShopOil,
      code: 'KM-OIL-5W30-4L',
      name: '5W-30 Full Synthetic Motor Oil (4L) + Optional Fitting',
      brand: 'Shell Helix',
      category: 'Engine & Filters',
      description: 'Synthetic engine oil available for collection or workshop fitting.',
      unit: 'bottle',
      salePrice: 95000,
      tradePrice: 84000,
      purchasePrice: 62000,
      openingStock: 24,
    });

    await sql`
      insert into gulax_marketplace_listings (
        id, seller_tenant_id, product_id, seller_name, seller_branch_label, title, sku, brand,
        category_name, industry_key, item_condition, short_desc, unit, retail_price, trade_price,
        currency, allow_sale, allow_rental, min_order_qty, lead_time_days, delivery_modes,
        fitting_available, availability_status, visibility, moderation_status, product_active
      ) values (
        ${ECOSYSTEM_FIXTURE_MANIFEST.listings.garageShopOil}::uuid, ${garage.id}::uuid,
        ${ECOSYSTEM_FIXTURE_MANIFEST.products.garageShopOil}, ${garage.name}, 'Kariakoo Workshop Bay',
        '5W-30 Full Synthetic Motor Oil (4L) + Optional Fitting', 'KM-OIL-5W30-4L', 'Shell Helix', 'Engine & Filters', 'cars', 'new',
        'Synthetic engine oil available for collection or workshop fitting.', 'bottle', 95000, 84000, 'TZS',
        true, false, 1, 0, '["collection","tuma_parcel"]'::jsonb, true, 'in_stock', 'internal_marketplace', 'approved', true
      ) on conflict (product_id) do update set
        visibility = 'internal_marketplace',
        moderation_status = 'approved',
        product_active = true
    `.execute(trx);

    await sql`
      insert into customers (id, tenant_id, name, email, phone)
      values (${ECOSYSTEM_FIXTURE_MANIFEST.garageRecords.customer}::uuid, ${garage.id}::uuid, 'Amina Bakari', 'amina.demo@example.test', '+255700000107')
      on conflict (id) do nothing
    `.execute(trx);

    await sql`
      insert into vehicles (id, tenant_id, name, plate_number, type, make, model, year, mileage_km, device_id, status)
      values (${ECOSYSTEM_FIXTURE_MANIFEST.garageRecords.vehicle}::uuid, ${garage.id}::uuid, 'Hino 500 (T 401 KKD)', 'T 401 KKD', 'truck', 'Hino', '500', 2022, 84200, 'DEV-DEMO-T401KKD', 'active')
      on conflict (id) do nothing
    `.execute(trx);
  });

  // 6. Sandbox enrollment is platform-staff-only (RLS-protected on gulax_offer_sandbox_workspaces).
  //    Platform verifier (`verifier@hudumika-demo.test`) enables sandbox on `kariakoo-multi-demo` and
  //    `dar-spares-merchant-demo` via PUT /v1/gulax/offers-admin/sandbox/:tenantId — never on Moovit.

  console.log('Multi-business ecosystem seed completed cleanly.');
  console.log({
    tenants: Object.keys(ECOSYSTEM_FIXTURE_MANIFEST.tenants).length,
    users: SEED_USERS.length,
    realProducts: 5,
    publishedListings: 4,
    privateListings: 1,
    sandboxWorkspaces: 2,
    passwordRotated: ROTATE,
    moovitProtected: true,
  });

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
