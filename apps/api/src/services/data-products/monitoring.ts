/**
 * Platform monitoring (data.monitor): aggregates over the viewer's customer
 * scope. Every metric says what it counts, its denominator, its unit, where
 * it comes from, how fresh it is, how many workspaces it covers, which of
 * the requested filters it honours, and how many records had unknown values.
 *
 * Money is never summed across currencies: amounts are listed per currency.
 */
import { sql, type RawBuilder } from 'kysely';
import { dbPlatform } from '../../db/client.js';
import { listDeadLetters } from '../dead-letters.service.js';
import { SOURCES } from './sources.js';

export interface MonitorFilters { from: string; to: string; country?: string; industry?: string; asset_class?: string; provider?: string; tenant?: string }
export interface Metric {
  key: string; group: string; label: string; value: number | null; unit: string; definition: string;
  denominator: { label: string; value: number | null } | null;
  by_currency?: { currency: string; amount: number }[];
  source: string; freshness: string | null; coverage: number; unknown?: { label: string; count: number } | null;
  filters_applied: string[]; limitations?: string;
}

type ScopeSql = (col: string) => RawBuilder<boolean>;

export async function platformMonitor(f: MonitorFilters, scope: ScopeSql) {
  const from = f.from, to = f.to;
  // A column name, or a raw expression for computed timestamps (only literals from this file reach it).
  const inPeriod = (col: string) => { const e = /^[a-z_]+(\.[a-z_]+)?$/.test(col) ? sql.ref(col) : sql.raw(col); return sql<boolean>`${e} >= ${from}::date and ${e} < ${to}::date + 1`; };
  // Tenant predicate shared by every metric: scope, country, single-tenant filter.
  const tenantOk = (col: string) => sql<boolean>`(${scope(col)}
    ${f.country ? sql`and exists (select 1 from tenants tt where tt.id = ${sql.ref(col)} and tt.country = ${f.country})` : sql``}
    ${f.tenant ? sql`and ${sql.ref(col)} = ${f.tenant}` : sql``})`;
  const tf = ['period', ...(f.country ? ['country'] : []), ...(f.tenant ? ['tenant'] : [])];
  const one = async (q: RawBuilder<any>) => (await q.execute(dbPlatform)).rows[0] as any;
  const n = (v: unknown) => v == null ? null : Number(v);
  const pct = (a: number | null, b: number | null) => a == null || !b ? null : Math.round(a / b * 1000) / 10;
  const metrics: Metric[] = [];

  // ── Tenants, onboarding, adoption, users ──
  const ten = await one(sql`select count(*) filter (where t.active) as total, count(*) filter (where ${inPeriod('t.created_at')}) as new_,
      count(*) filter (where t.active and exists (select 1 from users u where u.tenant_id = t.id and ${inPeriod('u.last_login_at')})) as active_,
      count(*) filter (where t.active and (exists (select 1 from gereji_assets a where a.tenant_id = t.id ${f.industry ? sql`and a.industry_key = ${f.industry}` : sql``})
        or exists (select 1 from finance_job_cards j where j.tenant_id = t.id))) as adopters,
      max(t.created_at) as fresh
    from tenants t where ${tenantOk('t.id')}`);
  metrics.push(
    { key: 'tenants_active', group: 'Adoption', label: 'Workspaces active', value: n(ten.active_), unit: 'workspaces', definition: 'Active workspaces where at least one user signed in during the period.', denominator: { label: 'Active workspaces', value: n(ten.total) }, source: 'tenants, users.last_login_at', freshness: new Date().toISOString(), coverage: n(ten.total) ?? 0, filters_applied: tf, limitations: 'Only the most recent sign-in per user is stored, so a user who signed in during the period and again after it is not counted.' },
    { key: 'tenants_new', group: 'Adoption', label: 'Workspaces onboarded', value: n(ten.new_), unit: 'workspaces', definition: 'Workspaces created in the period.', denominator: null, source: 'tenants.created_at', freshness: ten.fresh, coverage: n(ten.total) ?? 0, filters_applied: tf },
    { key: 'gereji_adoption', group: 'Adoption', label: 'Workspaces using Gulax', value: n(ten.adopters), unit: 'workspaces', definition: 'Active workspaces with at least one registered asset or job card (ever).', denominator: { label: 'Active workspaces', value: n(ten.total) }, source: 'gereji_assets, finance_job_cards', freshness: new Date().toISOString(), coverage: n(ten.total) ?? 0, filters_applied: [...tf, ...(f.industry ? ['industry'] : [])] },
  );
  const us = await one(sql`select count(*) filter (where u.active is not false) as total, count(*) filter (where ${inPeriod('u.last_login_at')}) as active_, max(u.last_login_at) as fresh
    from users u where ${tenantOk('u.tenant_id')}`);
  metrics.push({ key: 'active_users', group: 'Adoption', label: 'Active users', value: n(us.active_), unit: 'users', definition: 'Users whose latest sign-in falls in the period.', denominator: { label: 'Enabled users', value: n(us.total) }, source: 'users.last_login_at', freshness: us.fresh, coverage: n(ten.total) ?? 0, filters_applied: tf, limitations: 'Latest sign-in only (see Workspaces active).' });

  // ── Assets ──
  const assetWhere = sql`${tenantOk('a.tenant_id')} and a.status <> 'disposed' ${f.asset_class ? sql`and a.asset_class = ${f.asset_class}` : sql``} ${f.industry ? sql`and a.industry_key = ${f.industry}` : sql``}`;
  const as = await one(sql`select count(*) as total,
      count(distinct coalesce(nullif(upper(regexp_replace(a.serial_or_vin, '[^A-Za-z0-9]', '', 'g')), ''), a.id::text)) as distinct_,
      count(*) filter (where a.industry_key is null) as unknown_industry, count(distinct a.tenant_id) as cov, max(a.updated_at) as fresh
    from gereji_assets a where ${assetWhere}`);
  const byClass = (await sql<any>`select a.asset_class, count(*)::int as n from gereji_assets a where ${assetWhere} group by 1 order by 2 desc`.execute(dbPlatform)).rows;
  metrics.push({ key: 'asset_population', group: 'Assets', label: 'Asset population', value: n(as.distinct_), unit: 'assets', definition: 'Assets not disposed, counting the same VIN/serial registered in several workspaces once. Assets with no VIN/serial each count once.', denominator: { label: 'Asset records (before de-duplication)', value: n(as.total) }, source: 'gereji_assets', freshness: as.fresh, coverage: n(as.cov) ?? 0, unknown: { label: 'Assets with no industry recorded', count: n(as.unknown_industry) ?? 0 }, filters_applied: [...tf, ...(f.asset_class ? ['asset_class'] : []), ...(f.industry ? ['industry'] : [])] });

  // ── Service ──
  const jobs = await one(sql`select count(*) filter (where ${inPeriod('j.received_at')}) as received, count(*) filter (where j.status in ('ready', 'delivered') and ${inPeriod('coalesce(j.completed_at, j.delivered_at)')}) as completed,
      count(*) filter (where j.status = 'cancelled' and ${inPeriod('j.updated_at')}) as cancelled, count(distinct j.tenant_id) as cov, max(j.updated_at) as fresh
    from finance_job_cards j where ${tenantOk('j.tenant_id')}`);
  metrics.push({ key: 'service_completion', group: 'Service', label: 'Jobs completed', value: n(jobs.completed), unit: 'jobs', definition: 'Job cards that reached ready or delivered in the period (cancellations excluded).', denominator: { label: 'Jobs received in the period', value: n(jobs.received) }, source: 'finance_job_cards', freshness: jobs.fresh, coverage: n(jobs.cov) ?? 0, filters_applied: tf, limitations: 'Completed jobs may have been received before the period, so the ratio can exceed 100%.' });
  const svc = await one(sql`select count(*) filter (where s.status = 'overdue') as overdue, count(*) as total, count(distinct s.tenant_id) as cov, max(s.updated_at) as fresh
    from gereji_asset_service_items s join gereji_assets a on a.id = s.asset_id where ${assetWhere}`);
  metrics.push({ key: 'overdue_maintenance', group: 'Service', label: 'Maintenance items overdue now', value: n(svc.overdue), unit: 'service items', definition: 'Scheduled service items currently past their due date or meter reading (current state, not the period).', denominator: { label: 'Scheduled service items', value: n(svc.total) }, source: 'gereji_asset_service_items', freshness: svc.fresh, coverage: n(svc.cov) ?? 0, filters_applied: ['current', ...(f.country ? ['country'] : []), ...(f.tenant ? ['tenant'] : []), ...(f.asset_class ? ['asset_class'] : []), ...(f.industry ? ['industry'] : [])] });

  // ── Listings, stock, orders ──
  const lst = await one(sql`select (select count(*) from gereji_supplier_listings l where l.is_active and ${tenantOk('l.tenant_id')}) as listings,
      (select count(*) from gereji_store_orders o where ${tenantOk('o.tenant_id')} and ${inPeriod('o.created_at')}) as orders,
      (select count(*) from gereji_store_orders o where ${tenantOk('o.tenant_id')} and ${inPeriod('o.created_at')} and o.status = 'cancelled') as cancelled,
      (select count(*) from inventory_movements m where ${tenantOk('m.tenant_id')} and ${inPeriod('m.occurred_at')}) as movements,
      (select count(distinct o.tenant_id) from gereji_store_orders o where ${tenantOk('o.tenant_id')} and ${inPeriod('o.created_at')}) as cov,
      (select max(o.updated_at) from gereji_store_orders o where ${tenantOk('o.tenant_id')}) as fresh`);
  metrics.push(
    { key: 'store_orders', group: 'Parts and stock', label: 'Store orders', value: n(lst.orders), unit: 'orders', definition: 'Store orders placed in the period, any status.', denominator: null, source: 'gereji_store_orders', freshness: lst.fresh, coverage: n(lst.cov) ?? 0, unknown: { label: 'Cancelled', count: n(lst.cancelled) ?? 0 }, filters_applied: tf },
    { key: 'active_listings', group: 'Parts and stock', label: 'Active supplier listings', value: n(lst.listings), unit: 'listings', definition: 'Supplier listings currently active (current state).', denominator: null, source: 'gereji_supplier_listings', freshness: new Date().toISOString(), coverage: 0, filters_applied: ['current', ...(f.country ? ['country'] : []), ...(f.tenant ? ['tenant'] : [])] },
    { key: 'stock_movements', group: 'Parts and stock', label: 'Stock movements', value: n(lst.movements), unit: 'movements', definition: 'Inventory movements (receipts, issues, transfers, adjustments) in the period, all inventory not only parts.', denominator: null, source: 'inventory_movements', freshness: new Date().toISOString(), coverage: 0, filters_applied: tf },
  );

  // ── Rental utilisation (same definitions as the rental data source) ──
  const scopedTenants = new Set((await sql<any>`select t.id from tenants t where ${tenantOk('t.id')}`.execute(dbPlatform)).rows.map(r => r.id));
  const rentObs = (await SOURCES.rental.fetch(from, to)).filter(o => scopedTenants.has(o.tenant_id) && (!f.asset_class || o.dims.machine_class === f.asset_class));
  const hireDays = rentObs.reduce((s, o) => s + (o.vals.hire_days ?? 0), 0), availDays = rentObs.reduce((s, o) => s + (o.vals.available_days ?? 0), 0);
  metrics.push({ key: 'rental_utilisation', group: 'Rental', label: 'Rental utilisation', value: pct(hireDays, availDays), unit: '%', definition: 'Days on hire ÷ fleet days available for rate-carded assets (see the rental data source).', denominator: { label: 'Fleet days available', value: Math.round(availDays) }, source: 'gereji_hire_contracts, gereji_hire_rates', freshness: new Date().toISOString(), coverage: new Set(rentObs.map(o => o.tenant_id)).size, unknown: { label: 'Contracts on assets with no class', count: rentObs.filter(o => o.dims.machine_class === 'unknown' && o.vals.contract).length }, filters_applied: [...tf, ...(f.asset_class ? ['asset_class'] : [])] });

  // ── Insurance ──
  const prov = (col: string) => f.provider ? sql`and ${sql.ref(col)} = ${f.provider}` : sql``;
  const insWhere = sql`(${tenantOk('b.provider_tenant_id')} or ${tenantOk('b.origin_tenant_id')}) ${prov('b.provider_tenant_id')} ${f.asset_class ? sql`and r.asset_class = ${f.asset_class}` : sql``}`;
  const ins = await one(sql`select count(*) filter (where ${inPeriod('b.issued_at')}) as issued, count(*) filter (where ${inPeriod('b.issued_at')} and r.renewal_of_binding_id is not null) as renewals,
      count(*) filter (where b.stage = 'issuance_failed' and ${inPeriod('b.updated_at')}) as failed, count(*) filter (where ${inPeriod('b.created_at')}) as accepted,
      count(distinct b.provider_tenant_id) filter (where ${inPeriod('b.issued_at')}) as cov, max(b.updated_at) as fresh
    from gereji_ins_bindings b join gereji_ins_requests r on r.id = b.request_id where ${insWhere}`);
  const premium = (await sql<any>`select q.currency, sum(b.premium_due)::float8 as amount from gereji_ins_bindings b join gereji_ins_quotes q on q.id = b.quote_id join gereji_ins_requests r on r.id = b.request_id
    where ${insWhere} and ${inPeriod('b.issued_at')} group by 1 order by 1`.execute(dbPlatform)).rows;
  const legacy = await one(sql`select count(*) as n from finance_insurance_policies p where ${tenantOk('p.tenant_id')} and ${inPeriod('p.created_at')}`);
  metrics.push(
    { key: 'policies_issued', group: 'Insurance', label: 'Policies issued (marketplace)', value: n(ins.issued), unit: 'policies', definition: 'Marketplace bindings issued by an insurer in the period.', denominator: { label: 'Quotes accepted in the period', value: n(ins.accepted) }, by_currency: premium.map(p => ({ currency: String(p.currency).trim(), amount: Number(p.amount) })), source: 'gereji_ins_bindings', freshness: ins.fresh, coverage: n(ins.cov) ?? 0, filters_applied: [...tf, ...(f.provider ? ['provider'] : []), ...(f.asset_class ? ['asset_class'] : [])] },
    { key: 'policy_renewals', group: 'Insurance', label: 'Renewals issued', value: n(ins.renewals), unit: 'policies', definition: 'Issued bindings that renew an earlier marketplace policy.', denominator: { label: 'Policies issued', value: n(ins.issued) }, source: 'gereji_ins_bindings, gereji_ins_requests.renewal_of_binding_id', freshness: ins.fresh, coverage: n(ins.cov) ?? 0, filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
    { key: 'policies_recorded', group: 'Insurance', label: 'Policies recorded by workshops', value: n(legacy.n), unit: 'policies', definition: 'Policies a workspace recorded directly (outside the marketplace) in the period.', denominator: null, source: 'finance_insurance_policies', freshness: new Date().toISOString(), coverage: 0, filters_applied: tf },
  );

  // ── Finance ──
  const finWhere = sql`(${tenantOk('g.provider_tenant_id')} or ${tenantOk('g.origin_tenant_id')}) ${prov('g.provider_tenant_id')}`;
  const orig = (await sql<any>`select o.currency, count(*)::int as n, sum(o.amount_financed)::float8 as amount, max(g.updated_at) as fresh, count(distinct g.provider_tenant_id)::int as cov
    from gereji_finance_agreements g join gereji_finance_offers o on o.id = g.offer_id where ${finWhere} and ${inPeriod('g.disbursed_at')} group by 1`.execute(dbPlatform)).rows;
  const repay = (await sql<any>`select l.currency, count(*)::int as n, sum(r.amount)::float8 as amount, count(distinct r.tenant_id)::int as cov
    from finance_loan_repayments r join finance_loans l on l.id = r.loan_id where ${tenantOk('r.tenant_id')} ${prov('r.tenant_id')} and r.reversed_at is null and ${inPeriod('r.payment_date')} group by 1`.execute(dbPlatform)).rows;
  const dueNow = await one(sql`select count(*) filter (where s.due_date < current_date
        and coalesce(s.principal_paid, 0) + coalesce(s.interest_paid, 0) + coalesce(s.interest_waived, 0) < s.total_due - 0.005) as late,
      count(*) filter (where s.due_date < current_date) as due
    from finance_loan_schedule s join finance_loans l on l.id = s.loan_id where ${tenantOk('l.tenant_id')} ${prov('l.tenant_id')} and l.status = 'active'`);
  metrics.push(
    { key: 'loans_originated', group: 'Finance', label: 'Vehicle loans disbursed (marketplace)', value: orig.reduce((s, r) => s + r.n, 0), unit: 'agreements', definition: 'Marketplace finance agreements disbursed in the period; amounts per currency.', denominator: null, by_currency: orig.map(r => ({ currency: String(r.currency).trim(), amount: Number(r.amount) })), source: 'gereji_finance_agreements, gereji_finance_offers', freshness: orig[0]?.fresh ?? null, coverage: orig.reduce((s, r) => s + r.cov, 0), filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
    { key: 'loan_repayments', group: 'Finance', label: 'Loan repayments received', value: repay.reduce((s, r) => s + r.n, 0), unit: 'repayments', definition: 'Repayments recorded in the period and not reversed, across all lending; amounts per loan currency.', denominator: null, by_currency: repay.map(r => ({ currency: String(r.currency ?? 'unknown'), amount: Number(r.amount) })), source: 'finance_loan_repayments', freshness: new Date().toISOString(), coverage: repay.reduce((s, r) => s + r.cov, 0), filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
    { key: 'loan_arrears', group: 'Finance', label: 'Instalments in arrears now', value: n(dueNow.late), unit: 'instalments', definition: 'Instalments of active loans past due and not fully paid (current state).', denominator: { label: 'Instalments past their due date', value: n(dueNow.due) }, source: 'finance_loan_schedule', freshness: new Date().toISOString(), coverage: 0, filters_applied: ['current', ...(f.country ? ['country'] : []), ...(f.tenant ? ['tenant'] : []), ...(f.provider ? ['provider'] : [])] },
  );

  // ── Provider performance ──
  const perf = await one(sql`select
      percentile_cont(0.5) within group (order by extract(epoch from (q.first_quote - s.created_at)) / 3600) as ins_hours, count(q.first_quote) as ins_n, count(*) as ins_shares
    from gereji_ins_shares s left join lateral (select min(created_at) as first_quote from gereji_ins_quotes qq where qq.share_id = s.id) q on true
    where (${tenantOk('s.provider_tenant_id')} or ${tenantOk('s.origin_tenant_id')}) ${prov('s.provider_tenant_id')} and ${inPeriod('s.created_at')}`);
  const fperf = await one(sql`select percentile_cont(0.5) within group (order by extract(epoch from (o.first_offer - s.created_at)) / 3600) as hours, count(o.first_offer) as n, count(*) as shares
    from gereji_finance_shares s left join lateral (select min(created_at) as first_offer from gereji_finance_offers oo where oo.share_id = s.id) o on true
    where (${tenantOk('s.provider_tenant_id')} or ${tenantOk('s.origin_tenant_id')}) ${prov('s.provider_tenant_id')} and ${inPeriod('s.created_at')}`);
  metrics.push(
    { key: 'insurer_response', group: 'Providers', label: 'Insurer median time to quote', value: perf.ins_hours == null ? null : Math.round(Number(perf.ins_hours) * 10) / 10, unit: 'hours', definition: 'Median hours from a request being shared with an insurer to its first quote, for requests shared in the period.', denominator: { label: 'Requests shared (of which quoted)', value: n(perf.ins_shares) }, source: 'gereji_ins_shares, gereji_ins_quotes', freshness: new Date().toISOString(), coverage: 0, unknown: { label: 'Not yet quoted', count: (n(perf.ins_shares) ?? 0) - (n(perf.ins_n) ?? 0) }, filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
    { key: 'lender_response', group: 'Providers', label: 'Lender median time to offer', value: fperf.hours == null ? null : Math.round(Number(fperf.hours) * 10) / 10, unit: 'hours', definition: 'Median hours from an application being shared with a lender to its first offer, for applications shared in the period.', denominator: { label: 'Applications shared', value: n(fperf.shares) }, source: 'gereji_finance_shares, gereji_finance_offers', freshness: new Date().toISOString(), coverage: 0, unknown: { label: 'No offer yet', count: (n(fperf.shares) ?? 0) - (n(fperf.n) ?? 0) }, filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
  );

  // ── Integration failures ──
  const dl = await listDeadLetters({ limit: 1 }).catch(() => null);
  const runs = await one(sql`select count(*) filter (where status = 'failed') as failed, count(*) as total from data_extract_runs where ${inPeriod('queued_at')}`);
  metrics.push(
    { key: 'issuance_failures', group: 'Integrations', label: 'Policy issuance failures', value: n(ins.failed), unit: 'bindings', definition: 'Bindings an insurer marked as failed to issue in the period.', denominator: { label: 'Policies issued', value: n(ins.issued) }, source: 'gereji_ins_bindings.stage', freshness: ins.fresh, coverage: n(ins.cov) ?? 0, filters_applied: [...tf, ...(f.provider ? ['provider'] : [])] },
    { key: 'dead_letters', group: 'Integrations', label: 'Deliveries that gave up', value: dl ? Object.values(dl.counts).reduce((s, x) => s + x, 0) : null, unit: 'items', definition: 'Background deliveries and jobs parked after exhausting retries, platform-wide, now.', denominator: null, source: 'dead-letter queues', freshness: new Date().toISOString(), coverage: 0, filters_applied: ['current'], limitations: 'Platform-wide: not filtered by workspace, country or period.' },
    { key: 'dataset_run_failures', group: 'Integrations', label: 'Dataset runs failed', value: n(runs.failed), unit: 'runs', definition: 'Governed dataset extractions that failed in the period.', denominator: { label: 'Runs', value: n(runs.total) }, source: 'data_extract_runs', freshness: new Date().toISOString(), coverage: 0, filters_applied: ['period'] },
  );

  // ── Per-workspace view (names only inside scope, which tenantOk already enforces) ──
  const tenants = (await sql<any>`select t.id, t.name, t.country,
      (select count(*) from gereji_assets a where a.tenant_id = t.id and a.status <> 'disposed')::int as assets,
      (select count(*) from finance_job_cards j where j.tenant_id = t.id and j.status in ('ready','delivered') and ${inPeriod('coalesce(j.completed_at, j.delivered_at)')})::int as jobs_completed,
      (select count(*) from gereji_store_orders o where o.tenant_id = t.id and ${inPeriod('o.created_at')})::int as orders,
      (select count(*) from gereji_hire_contracts h where h.tenant_id = t.id and ${inPeriod('h.agreed_start')})::int as hire_contracts,
      (select count(*) from gereji_ins_bindings b where b.provider_tenant_id = t.id and ${inPeriod('b.issued_at')})::int as policies_underwritten,
      (select max(u.last_login_at) from users u where u.tenant_id = t.id) as last_sign_in
    from tenants t where t.active and ${tenantOk('t.id')}
    order by 4 desc, 5 desc, 6 desc limit 100`.execute(dbPlatform)).rows;

  return { period: { from, to }, filters: f, metrics, tenants: tenants.filter(t => t.assets + t.jobs_completed + t.orders + t.hire_contracts + t.policies_underwritten > 0 || f.tenant) };
}
