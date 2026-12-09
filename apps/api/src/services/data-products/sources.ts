/**
 * Governed data sources for the §8 data control plane.
 *
 * A source turns operational tables into observations: one row per real event
 * (an order line, a completed job, a hire contract, an issued policy) with the
 * contributing tenant, a timestamp, dimension values and raw measure values.
 * The engine (engine.ts) aggregates, normalises currency and suppresses; it
 * never sees anything but these observations.
 *
 * Only approved measures and dimensions exist — there is no free-form SQL.
 * Every measure and dimension names the fields it reads (lineage), which the
 * field catalogue must classify before the source can be used commercially.
 *
 * Reads run as the platform role (dbPlatform), bounded by period, and return
 * no direct identifiers: no names, contacts, registrations, VINs, documents
 * or precise locations. Geography is the tenant's country.
 */
import { sql } from 'kysely';
import { dbPlatform } from '../../db/client.js';

export interface Observation {
  tenant_id: string;
  at: string;                       // ISO timestamp of the event
  currency: string | null;          // currency of the money values, if any
  dims: Record<string, string | null>;
  vals: Record<string, number | null>;
}

export type Agg =
  | { kind: 'sum'; field: string }
  | { kind: 'ratio'; num: string; den: string; scale?: number }
  | { kind: 'median'; field: string };

export interface Measure {
  key: string;
  label: string;
  unit: string;                     // 'count', 'units', 'USD', 'hours', '%', 'days'
  money?: boolean;                  // values are converted to USD before aggregation
  agg: Agg;
  definition: string;
  fields: string[];                 // lineage: table.column
}

export interface Dimension { key: string; label: string; definition: string; fields: string[] }

export interface Source {
  key: string;
  label: string;
  owner_app: string;
  restricted: boolean;              // needs explicit per-tenant rights on top of consent
  description: string;
  /** Point-in-time sources can only describe the current state, not history. */
  notes: string[];
  dimensions: Dimension[];
  measures: Measure[];
  fetch(from: string, to: string): Promise<Observation[]>;
}

const COUNTRY: Dimension = { key: 'country', label: 'Country', definition: "The contributing workspace's registered country. No finer geography is published.", fields: ['tenants.country'] };

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Latest company currency per tenant (tenant_settings.settings.company.currency). */
const tenantCurrency = sql`(select upper(coalesce(ts.settings->'company'->>'currency', 'TZS')) from tenant_settings ts where ts.tenant_id = t.id order by ts.updated_at desc nulls last limit 1)`;

// ── 1. Spare-parts demand and availability ──────────────────────────────────
const partsDemand: Source = {
  key: 'parts_demand',
  label: 'Spare-parts demand and availability',
  owner_app: 'gereji',
  restricted: false,
  description: 'Store order lines (observed sales, returns, cancellations), aviation RFQ lines that closed without a sale (recorded unmet demand), and the current stock and supplier-listing position.',
  notes: [
    'Observed sales are store order lines not cancelled, net of lines returned to stock. Prices are the listed unit price on the order line in the seller’s currency, converted to USD.',
    'Unmet demand is only what was recorded: aviation RFQ lines whose RFQ was lost, expired or cancelled. Demand that never reached an order or RFQ is not observed.',
    'Availability (stock-out share, listings in stock) is a point-in-time snapshot taken when the dataset runs; it has no history.',
  ],
  dimensions: [
    COUNTRY,
    { key: 'part_group', label: 'Part group', definition: 'Inventory item type of the part sold; aviation RFQ parts are grouped as "aviation". Unclassified items stay visible as "unknown".', fields: ['inventory_items.item_type'] },
    { key: 'channel', label: 'Channel', definition: 'Where demand arrived: the store order source, or "rfq" for aviation requests, or "stock" for availability snapshots.', fields: ['gereji_store_orders.source'] },
  ],
  measures: [
    { key: 'order_lines', label: 'Order lines', unit: 'count', agg: { kind: 'sum', field: 'order_line' }, definition: 'Store order lines created in the period, any status.', fields: ['gereji_store_order_items.id', 'gereji_store_orders.created_at'] },
    { key: 'sold_qty', label: 'Units sold (observed)', unit: 'units', agg: { kind: 'sum', field: 'sold_qty' }, definition: 'Units on order lines whose order was not cancelled and whose line was not returned.', fields: ['gereji_store_order_items.quantity', 'gereji_store_orders.status', 'gereji_store_order_items.return_movement_id'] },
    { key: 'returned_qty', label: 'Units returned', unit: 'units', agg: { kind: 'sum', field: 'returned_qty' }, definition: 'Units on order lines returned to stock.', fields: ['gereji_store_order_items.quantity', 'gereji_store_order_items.return_movement_id'] },
    { key: 'cancelled_qty', label: 'Units on cancelled orders', unit: 'units', agg: { kind: 'sum', field: 'cancelled_qty' }, definition: 'Units on orders cancelled before fulfilment. Reason is not recorded, so this is not counted as unmet demand.', fields: ['gereji_store_order_items.quantity', 'gereji_store_orders.status'] },
    { key: 'sales_value_usd', label: 'Sales value (USD)', unit: 'USD', money: true, agg: { kind: 'sum', field: 'sales_value' }, definition: 'Units sold × order-line unit price, converted to USD at the month’s rate.', fields: ['gereji_store_order_items.unit_price', 'gereji_store_order_items.quantity'] },
    { key: 'median_unit_price_usd', label: 'Median unit price (USD)', unit: 'USD', money: true, agg: { kind: 'median', field: 'unit_price' }, definition: 'Median order-line unit price of sold lines, in USD.', fields: ['gereji_store_order_items.unit_price'] },
    { key: 'unmet_qty', label: 'Recorded unmet demand (units)', unit: 'units', agg: { kind: 'sum', field: 'unmet_qty' }, definition: 'Units requested on aviation RFQs that were lost, expired or cancelled.', fields: ['gereji_anga_rfq_items.quantity', 'gereji_anga_rfqs.status'] },
    { key: 'stockout_share', label: 'Stock-out share', unit: '%', agg: { kind: 'ratio', num: 'at_or_below_reorder', den: 'tracked_items', scale: 100 }, definition: 'Share of tracked stock lines at or below their reorder point, at the time the dataset ran.', fields: ['inventory_stock_levels.qty_on_hand', 'inventory_items.reorder_point'] },
    { key: 'listings_in_stock', label: 'Supplier listings in stock', unit: 'count', agg: { kind: 'sum', field: 'listing_in_stock' }, definition: 'Active supplier listings with a positive available quantity, at the time the dataset ran.', fields: ['gereji_supplier_listings.available_qty', 'gereji_supplier_listings.is_active'] },
  ],
  async fetch(from, to) {
    const orders = (await sql<any>`
      select o.tenant_id, o.created_at as at, ${tenantCurrency} as currency, t.country, coalesce(ii.item_type, 'unknown') as part_group, coalesce(o.source, 'unknown') as channel,
        o.status, i.quantity, i.unit_price, i.return_movement_id
      from gereji_store_order_items i join gereji_store_orders o on o.id = i.order_id join tenants t on t.id = o.tenant_id
      left join inventory_items ii on ii.id = i.inventory_item_id
      where o.created_at >= ${from}::date and o.created_at < ${to}::date + 1`.execute(dbPlatform)).rows;
    const rfqs = (await sql<any>`
      select r.tenant_id, r.created_at as at, t.country, r.status, ri.quantity
      from gereji_anga_rfq_items ri join gereji_anga_rfqs r on r.id = ri.rfq_id join tenants t on t.id = r.tenant_id
      where r.created_at >= ${from}::date and r.created_at < ${to}::date + 1`.execute(dbPlatform)).rows;
    const out: Observation[] = [];
    for (const r of orders) {
      const q = Number(r.quantity), cancelled = r.status === 'cancelled', returned = r.return_movement_id != null;
      const sold = !cancelled && !returned;
      out.push({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: r.currency, dims: { country: r.country, part_group: r.part_group, channel: r.channel },
        vals: { order_line: 1, sold_qty: sold ? q : 0, returned_qty: returned ? q : 0, cancelled_qty: cancelled ? q : 0, sales_value: sold ? q * Number(r.unit_price) : 0, unit_price: sold ? num(r.unit_price) : null } });
    }
    for (const r of rfqs) out.push({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: null, dims: { country: r.country, part_group: 'aviation', channel: 'rfq' },
      vals: { unmet_qty: ['lost', 'expired', 'cancelled'].includes(r.status) ? Number(r.quantity) : 0 } });
    // Point-in-time availability, only when the period includes today.
    const today = new Date().toISOString().slice(0, 10);
    if (from <= today && today <= to) {
      const stock = (await sql<any>`
        select s.tenant_id, t.country, coalesce(ii.item_type, 'unknown') as part_group, s.qty_on_hand, ii.reorder_point
        from inventory_stock_levels s join inventory_items ii on ii.id = s.item_id join tenants t on t.id = s.tenant_id
        where ii.active is not false and ii.reorder_point is not null`.execute(dbPlatform)).rows;
      for (const r of stock) out.push({ tenant_id: r.tenant_id, at: new Date().toISOString(), currency: null, dims: { country: r.country, part_group: r.part_group, channel: 'stock' },
        vals: { tracked_items: 1, at_or_below_reorder: Number(r.qty_on_hand) <= Number(r.reorder_point) ? 1 : 0 } });
      const listings = (await sql<any>`
        select l.tenant_id, t.country, l.available_qty from gereji_supplier_listings l join tenants t on t.id = l.tenant_id where l.is_active`.execute(dbPlatform)).rows;
      for (const r of listings) out.push({ tenant_id: r.tenant_id, at: new Date().toISOString(), currency: null, dims: { country: r.country, part_group: 'unknown', channel: 'stock' },
        vals: { listing_in_stock: Number(r.available_qty) > 0 ? 1 : 0 } });
    }
    return out;
  },
};

// ── 2. Maintenance and component replacement ────────────────────────────────
const machineClass = sql`coalesce(a.asset_class, case when v.id is not null then 'road_vehicle_unclassified' end, 'unknown')`;
const maintenance: Source = {
  key: 'maintenance',
  label: 'Maintenance and component replacement',
  owner_app: 'gereji',
  restricted: false,
  description: 'Completed workshop job cards (turnaround, labour, parts cost) and component removals, by machine class.',
  notes: [
    'A job counts when it reached "ready" or "delivered"; cancelled jobs are excluded. Turnaround is received → completed (or delivered when no completion time was recorded).',
    'Parts cost is quantity × unit cost of parts issued to the job and not returned, in the workshop’s currency, converted to USD.',
    'Machine class comes from the asset register; a vehicle record with no asset is "road_vehicle_unclassified", and a job with neither is "unknown".',
  ],
  dimensions: [
    COUNTRY,
    { key: 'machine_class', label: 'Machine class', definition: 'Asset class from the asset register (car, truck, plant, generator, …).', fields: ['gereji_assets.asset_class', 'finance_vehicle_records.id'] },
    { key: 'industry', label: 'Industry', definition: 'The asset’s industry key; "unknown" when not set.', fields: ['gereji_assets.industry_key'] },
  ],
  measures: [
    { key: 'jobs_completed', label: 'Jobs completed', unit: 'count', agg: { kind: 'sum', field: 'job' }, definition: 'Job cards that reached ready or delivered in the period.', fields: ['finance_job_cards.status', 'finance_job_cards.completed_at', 'finance_job_cards.delivered_at'] },
    { key: 'median_turnaround_hours', label: 'Median turnaround (hours)', unit: 'hours', agg: { kind: 'median', field: 'turnaround_h' }, definition: 'Median hours from received to completed.', fields: ['finance_job_cards.received_at', 'finance_job_cards.completed_at'] },
    { key: 'avg_labour_hours', label: 'Average labour hours per job', unit: 'hours', agg: { kind: 'ratio', num: 'labour_h', den: 'labour_job' }, definition: 'Recorded actual hours ÷ jobs that recorded hours.', fields: ['finance_job_cards.actual_hours'] },
    { key: 'median_parts_cost_usd', label: 'Median parts cost per job (USD)', unit: 'USD', money: true, agg: { kind: 'median', field: 'parts_cost' }, definition: 'Median cost of parts issued to a job (net of returns), in USD. Jobs with no parts count as zero.', fields: ['gereji_job_part_issues.quantity', 'gereji_job_part_issues.unit_cost', 'gereji_job_part_issues.returned_at'] },
    { key: 'components_replaced', label: 'Components replaced', unit: 'count', agg: { kind: 'sum', field: 'component_removed' }, definition: 'Components removed from an asset in the period.', fields: ['gereji_asset_components.removed_at'] },
    { key: 'median_component_hours_at_removal', label: 'Median component life at removal (hours)', unit: 'hours', agg: { kind: 'median', field: 'hours_at_removal' }, definition: 'Median hours since new of removed components, where recorded.', fields: ['gereji_asset_components.hours_since_new'] },
  ],
  async fetch(from, to) {
    const jobs = (await sql<any>`
      select j.tenant_id, coalesce(j.completed_at, j.delivered_at) as at, ${tenantCurrency} as currency, t.country, ${machineClass} as machine_class, coalesce(a.industry_key, 'unknown') as industry,
        extract(epoch from (coalesce(j.completed_at, j.delivered_at) - j.received_at)) / 3600 as turnaround_h, j.actual_hours,
        (select coalesce(sum(p.quantity * coalesce(p.unit_cost, 0)), 0) from gereji_job_part_issues p where p.job_card_id = j.id and p.returned_at is null) as parts_cost
      from finance_job_cards j join tenants t on t.id = j.tenant_id
      left join finance_vehicle_records v on v.id = j.vehicle_id
      left join lateral (select ga.asset_class, ga.industry_key from gereji_assets ga where ga.vehicle_record_id = j.vehicle_id and ga.tenant_id = j.tenant_id limit 1) a on true
      where j.status in ('ready', 'delivered') and coalesce(j.completed_at, j.delivered_at) >= ${from}::date and coalesce(j.completed_at, j.delivered_at) < ${to}::date + 1`.execute(dbPlatform)).rows;
    const comps = (await sql<any>`
      select c.tenant_id, c.removed_at as at, t.country, coalesce(a.asset_class, 'unknown') as machine_class, coalesce(a.industry_key, 'unknown') as industry, c.hours_since_new
      from gereji_asset_components c join tenants t on t.id = c.tenant_id left join gereji_assets a on a.id = c.asset_id
      where c.removed_at >= ${from}::date and c.removed_at < ${to}::date + 1`.execute(dbPlatform)).rows;
    const out: Observation[] = [];
    for (const r of jobs) out.push({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: r.currency, dims: { country: r.country, machine_class: r.machine_class, industry: r.industry },
      vals: { job: 1, turnaround_h: r.turnaround_h == null || Number(r.turnaround_h) < 0 ? null : Number(r.turnaround_h), labour_h: num(r.actual_hours), labour_job: r.actual_hours == null ? null : 1, parts_cost: Number(r.parts_cost) } });
    for (const r of comps) out.push({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: null, dims: { country: r.country, machine_class: r.machine_class, industry: r.industry },
      vals: { component_removed: 1, hours_at_removal: num(r.hours_since_new) } });
    return out;
  },
};

// ── 3. Rental utilisation and pricing ───────────────────────────────────────
const rental: Source = {
  key: 'rental',
  label: 'Rental utilisation and pricing',
  owner_app: 'gereji',
  restricted: false,
  description: 'Hire contracts against the hireable fleet: days on hire, days available, advertised rate-card prices versus prices actually charged.',
  notes: [
    'Available days: for every asset with an active rate card, each day of the period it was held (acquired and not disposed).',
    'Days on hire count from release to return (or to the end of the period / today for contracts still out). Reserved and cancelled contracts add no hire days.',
    'Advertised rate is the active rate card; agreed rate is what the contract recorded; realised daily charge is the settled charge ÷ days on hire. Rates keep their basis (per day, per elapsed hour, per meter hour) — they are never converted between bases.',
  ],
  dimensions: [
    COUNTRY,
    { key: 'machine_class', label: 'Machine class', definition: 'Asset class from the asset register.', fields: ['gereji_assets.asset_class'] },
    { key: 'basis', label: 'Rate basis', definition: 'day, elapsed_hour or meter_hour.', fields: ['gereji_hire_rates.basis', 'gereji_hire_contracts.basis'] },
  ],
  measures: [
    { key: 'contracts', label: 'Hire contracts', unit: 'count', agg: { kind: 'sum', field: 'contract' }, definition: 'Contracts starting in the period, any status.', fields: ['gereji_hire_contracts.agreed_start'] },
    { key: 'cancelled_contracts', label: 'Cancelled contracts', unit: 'count', agg: { kind: 'sum', field: 'cancelled' }, definition: 'Contracts starting in the period that were cancelled.', fields: ['gereji_hire_contracts.status'] },
    { key: 'hire_days', label: 'Days on hire', unit: 'days', agg: { kind: 'sum', field: 'hire_days' }, definition: 'Days between release and return within the period.', fields: ['gereji_hire_contracts.out_at', 'gereji_hire_contracts.returned_at'] },
    { key: 'available_days', label: 'Fleet days available', unit: 'days', agg: { kind: 'sum', field: 'available_days' }, definition: 'Days in the period each rate-carded asset was held.', fields: ['gereji_hire_rates.is_active', 'gereji_assets.acquired_on', 'gereji_assets.disposed_on'] },
    { key: 'utilisation', label: 'Utilisation', unit: '%', agg: { kind: 'ratio', num: 'hire_days', den: 'available_days', scale: 100 }, definition: 'Days on hire ÷ fleet days available.', fields: ['gereji_hire_contracts.out_at', 'gereji_hire_contracts.returned_at', 'gereji_hire_rates.is_active'] },
    { key: 'median_advertised_rate_usd', label: 'Median advertised rate (USD per basis unit)', unit: 'USD', money: true, agg: { kind: 'median', field: 'advertised_rate' }, definition: 'Median active rate-card rate, per basis unit, in USD.', fields: ['gereji_hire_rates.rate', 'gereji_hire_rates.currency'] },
    { key: 'median_agreed_rate_usd', label: 'Median agreed rate (USD per basis unit)', unit: 'USD', money: true, agg: { kind: 'median', field: 'agreed_rate' }, definition: 'Median rate recorded on contracts that went out, per basis unit, in USD.', fields: ['gereji_hire_contracts.rate', 'gereji_hire_contracts.currency'] },
    { key: 'median_realised_daily_usd', label: 'Median realised charge per hire day (USD)', unit: 'USD', money: true, agg: { kind: 'median', field: 'realised_daily' }, definition: 'Settled contracts: charge total ÷ days on hire, in USD.', fields: ['gereji_hire_contracts.charge_total', 'gereji_hire_contracts.status'] },
  ],
  async fetch(from, to) {
    const contracts = (await sql<any>`
      select c.tenant_id, c.agreed_start as at, c.currency, t.country, coalesce(a.asset_class, 'unknown') as machine_class, c.basis, c.status, c.rate, c.charge_total, c.out_at,
        case when c.out_at is null then null else extract(epoch from (least(coalesce(c.returned_at, now()), ${to}::date + 1) - greatest(c.out_at, ${from}::date))) / 86400 end as hire_days
      from gereji_hire_contracts c join tenants t on t.id = c.tenant_id left join gereji_assets a on a.id = c.asset_id
      where c.agreed_start >= ${from}::date and c.agreed_start < ${to}::date + 1`.execute(dbPlatform)).rows;
    const fleet = (await sql<any>`
      select r.tenant_id, r.currency, t.country, coalesce(a.asset_class, 'unknown') as machine_class, r.basis, r.rate, r.created_at,
        greatest(0, (least(coalesce(a.disposed_on, ${to}::date), ${to}::date) - greatest(coalesce(a.acquired_on, ${from}::date), ${from}::date, r.created_at::date)) + 1) as available_days
      from gereji_hire_rates r join tenants t on t.id = r.tenant_id left join gereji_assets a on a.id = r.asset_id
      where r.is_active and r.created_at < ${to}::date + 1`.execute(dbPlatform)).rows;
    const out: Observation[] = [];
    for (const r of contracts) {
      const days = r.hire_days == null ? null : Math.max(0, Number(r.hire_days));
      const settled = r.status === 'settled' && days && days > 0 && r.charge_total != null;
      out.push({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: r.currency?.trim() ?? null, dims: { country: r.country, machine_class: r.machine_class, basis: r.basis },
        vals: { contract: 1, cancelled: r.status === 'cancelled' ? 1 : 0, hire_days: r.status === 'cancelled' ? 0 : days ?? 0,
          agreed_rate: r.out_at !== null && r.status !== 'cancelled' && r.status !== 'reserved' ? num(r.rate) : null, realised_daily: settled ? Number(r.charge_total) / days! : null } });
    }
    // One availability observation per rate-carded asset, dated at the period start (or when the rate began).
    for (const r of fleet) {
      const at = new Date(Math.max(new Date(from).getTime(), new Date(r.created_at).getTime())).toISOString();
      out.push({ tenant_id: r.tenant_id, at, currency: r.currency?.trim() ?? null, dims: { country: r.country, machine_class: r.machine_class, basis: r.basis },
        vals: { available_days: Number(r.available_days), advertised_rate: num(r.rate) } });
    }
    return out;
  },
};

// ── 4. Insurance portfolio (restricted) ─────────────────────────────────────
const insurancePortfolio: Source = {
  key: 'insurance_portfolio',
  label: 'Motor and asset insurance portfolio',
  owner_app: 'gereji',
  restricted: true,
  description: 'Policies issued through the insurance marketplace and their claims, attributed to the insurer’s workspace. Aggregate rates only — no individual underwriting or claims records.',
  notes: [
    'Restricted: an insurer contributes only with commercial consent AND an explicit "insurance_portfolio" right recorded against a contract, and cells need the higher restricted cohort size.',
    'Premium rate is total payable ÷ sum insured per policy. Loss ratio is claim amounts the insurer has settled ÷ premium due, for policies issued in the period (immature periods understate it).',
  ],
  dimensions: [
    COUNTRY,
    { key: 'asset_class', label: 'Asset class', definition: 'Asset class on the quote request.', fields: ['gereji_ins_requests.asset_class'] },
    { key: 'cover_type', label: 'Cover type', definition: 'Comprehensive, third party fire and theft, third party only or act only.', fields: ['gereji_ins_quotes.cover_type'] },
  ],
  measures: [
    { key: 'policies', label: 'Policies issued', unit: 'count', agg: { kind: 'sum', field: 'policy' }, definition: 'Bindings issued in the period.', fields: ['gereji_ins_bindings.issued_at'] },
    { key: 'median_rate_pct', label: 'Median premium rate (% of sum insured)', unit: '%', agg: { kind: 'median', field: 'rate_pct' }, definition: 'Median of total payable ÷ sum insured × 100.', fields: ['gereji_ins_quotes.total_payable', 'gereji_ins_quotes.sum_insured'] },
    { key: 'claim_frequency', label: 'Claims per 100 policies', unit: 'per 100', agg: { kind: 'ratio', num: 'claims', den: 'policy', scale: 100 }, definition: 'Claims lodged against these policies ÷ policies × 100.', fields: ['gereji_ins_claims.binding_id'] },
    { key: 'loss_ratio', label: 'Loss ratio (settled)', unit: '%', agg: { kind: 'ratio', num: 'claims_paid', den: 'premium', scale: 100 }, definition: 'Insurer-settled claim amounts ÷ premium due × 100 (both in USD).', fields: ['gereji_ins_claims.insurer_settled', 'gereji_ins_bindings.premium_due'] },
  ],
  async fetch(from, to) {
    const rows = (await sql<any>`
      select b.provider_tenant_id as tenant_id, b.issued_at as at, q.currency, t.country, coalesce(r.asset_class, 'unknown') as asset_class, q.cover_type,
        q.total_payable, q.sum_insured, b.premium_due,
        (select count(*) from gereji_ins_claims c where c.binding_id = b.id)::int as claims,
        (select coalesce(sum(c.insurer_settled), 0) from gereji_ins_claims c where c.binding_id = b.id) as claims_paid
      from gereji_ins_bindings b join gereji_ins_quotes q on q.id = b.quote_id join gereji_ins_requests r on r.id = b.request_id join tenants t on t.id = b.provider_tenant_id
      where b.issued_at >= ${from}::date and b.issued_at < ${to}::date + 1`.execute(dbPlatform)).rows;
    return rows.map(r => ({ tenant_id: r.tenant_id, at: new Date(r.at).toISOString(), currency: r.currency?.trim() ?? null,
      dims: { country: r.country, asset_class: r.asset_class, cover_type: r.cover_type },
      vals: { policy: 1, rate_pct: Number(r.sum_insured) > 0 ? Number(r.total_payable) / Number(r.sum_insured) * 100 : null, claims: Number(r.claims), claims_paid: Number(r.claims_paid), premium: Number(r.premium_due) } }));
  },
};
// The insurance ratio measures mix money fields; mark the money inputs for conversion.
export const MONEY_FIELDS: Record<string, string[]> = {
  parts_demand: ['sales_value', 'unit_price'],
  maintenance: ['parts_cost'],
  rental: ['advertised_rate', 'agreed_rate', 'realised_daily'],
  insurance_portfolio: ['claims_paid', 'premium'],
};

export const SOURCES: Record<string, Source> = Object.fromEntries([partsDemand, maintenance, rental, insurancePortfolio].map(s => [s.key, s]));

/** Every table.column a set of measures and dimensions reads. */
export function lineageOf(source: Source, measures: string[], dimensions: string[]): string[] {
  const f = new Set<string>();
  for (const m of source.measures) if (measures.includes(m.key)) m.fields.forEach(x => f.add(x));
  for (const d of source.dimensions) if (dimensions.includes(d.key)) d.fields.forEach(x => f.add(x));
  return [...f].sort();
}
