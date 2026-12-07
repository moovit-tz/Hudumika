import { sql, type Expression, type SqlBool, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * SEAL lot alerts: ONE definition per alert, used both for the dashboard count and for the
 * register rows it opens (so "2 lots" always opens exactly those 2 lots).
 *
 * Two different dates live on a lot and must never be mixed up:
 *   - expiry_date: the PRODUCT's shelf-life / best-before date (any warehouse);
 *   - expires_on:  the CUSTOMS storage limit (warehoused_on + the warehousing period), which only
 *     binds goods held under duty suspension (customs_status FOREIGN_DUTY_SUSPENDED).
 *
 * "Today" is the facility's local date (seal_compartments.timezone, migration 954). A date equal
 * to today is "due", not "overdue"; the window is inclusive: today ≤ date ≤ today + window.
 * Only lots with stock on hand alert: an empty lot has nothing left to expire or release.
 */
export const LOT_ALERTS = ['product_expired', 'product_expiring', 'customs_overdue', 'customs_due', 'awaiting_putaway', 'aged'] as const;
export type LotAlert = (typeof LOT_ALERTS)[number];

export const LOT_ALERT_LABELS: Record<LotAlert, { label: string; detail: string; windowed: boolean }> = {
  product_expired:  { label: 'Product past its expiry date', detail: 'Shelf-life / best-before date already passed', windowed: false },
  product_expiring: { label: 'Product expiring', detail: 'Shelf-life / best-before date within the window', windowed: true },
  customs_overdue:  { label: 'Past the customs limit', detail: 'Duty-suspended goods held beyond the customs warehousing period', windowed: false },
  customs_due:      { label: 'Customs limit due', detail: 'Duty-suspended goods whose customs warehousing period ends within the window', windowed: true },
  awaiting_putaway: { label: 'Awaiting putaway', detail: 'Received with stock on hand but no storage location', windowed: false },
  aged:             { label: 'Stored 90 days or more', detail: 'In the warehouse for at least the aged-stock threshold', windowed: false },
};
export const AGED_DAYS = 90;

/** The facility's local "today", as a SQL date expression (alias `c` = seal_compartments). */
const today = sql<string>`(now() at time zone c.timezone)::date`;

/** The predicate for one alert, over aliases `l` (seal_lots) and `c` (seal_compartments). */
export function lotAlertPredicate(alert: LotAlert, windowDays: number): Expression<SqlBool> {
  const onHand = sql<SqlBool>`l.qty_on_hand > 0`;
  const end = sql`(${today} + ${windowDays}::int)`;
  switch (alert) {
    case 'product_expired': return sql<SqlBool>`${onHand} and l.expiry_date is not null and l.expiry_date < ${today}`;
    case 'product_expiring': return sql<SqlBool>`${onHand} and l.expiry_date is not null and l.expiry_date >= ${today} and l.expiry_date <= ${end}`;
    case 'customs_overdue': return sql<SqlBool>`${onHand} and l.customs_status = 'FOREIGN_DUTY_SUSPENDED' and l.expires_on is not null and l.expires_on < ${today}`;
    case 'customs_due': return sql<SqlBool>`${onHand} and l.customs_status = 'FOREIGN_DUTY_SUSPENDED' and l.expires_on is not null and l.expires_on >= ${today} and l.expires_on <= ${end}`;
    case 'awaiting_putaway': return sql<SqlBool>`${onHand} and l.current_location_id is null`;
    case 'aged': return sql<SqlBool>`${onHand} and l.warehoused_on is not null and l.warehoused_on <= ${today} - ${AGED_DAYS}::int`;
  }
}

export function clampWindow(v: unknown): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : 30;
}

/** Counts for every alert, scoped to the tenant and (optionally) one facility. */
export async function lotAlertCounts(trx: Transaction<Database>, tenantId: string, opts: { compartmentId?: string | null; windowDays: number }) {
  const cols = LOT_ALERTS.map(a => sql`count(*) filter (where ${lotAlertPredicate(a, opts.windowDays)})::int`.as(a));
  const row = await trx.selectFrom('seal_lots as l')
    .innerJoin('seal_compartments as c', join => join.onRef('c.id', '=', 'l.compartment_id').on('c.tenant_id', '=', tenantId))
    .select(cols as any)
    .select(sql<string>`min((now() at time zone c.timezone)::date)::text`.as('today_min'))
    .select(sql<string>`max((now() at time zone c.timezone)::date)::text`.as('today_max'))
    .select(sql<string[]>`array_agg(distinct c.timezone)`.as('timezones'))
    .where('l.tenant_id', '=', tenantId)
    .$if(!!opts.compartmentId, q => q.where('l.compartment_id', '=', opts.compartmentId!))
    .executeTakeFirst() as any;
  const counts = Object.fromEntries(LOT_ALERTS.map(a => [a, Number(row?.[a] ?? 0)])) as Record<LotAlert, number>;
  return {
    asOf: new Date().toISOString(), windowDays: opts.windowDays, agedDays: AGED_DAYS,
    // Facilities in different zones can be on different calendar days around midnight; say so.
    localDate: row?.today_min && row.today_min === row.today_max ? row.today_min : null,
    timezones: (row?.timezones ?? []).filter(Boolean) as string[],
    counts,
  };
}
