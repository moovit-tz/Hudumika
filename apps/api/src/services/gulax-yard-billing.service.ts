import { sql } from 'kysely';
import { computeParkingCharge, type Tariff } from '../lib/gulax-parking-fee.js';
import type { GulaxInvoiceLine } from '../lib/gulax-invoice.js';

/**
 * What a yard visit owes, shared by the yard's own settle (one invoice per visit) and the job card's
 * invoice (a linked visit's parking and washes join the job's invoice). One place prices both, so the
 * two paths can't drift. Every query is tenant-scoped; callers run inside withTenant().
 */

export async function yardTenantTz(trx: any, tenantId: string): Promise<string> {
  const r = await sql<{ tz: string | null }>`select prefs->>'timezone' as tz from gulax_workspace_settings where tenant_id = ${tenantId}`.execute(trx);
  const tz = r.rows[0]?.tz;
  return tz && /^[A-Za-z]+(\/[A-Za-z_+-]+){0,2}$/.test(tz) ? tz : 'Africa/Dar_es_Salaam';
}

/** The visit's stay as intervals per space, from its movement log. */
async function intervals(trx: any, tenantId: string, v: any, now: Date) {
  const mv = await sql<any>`select m.moved_at, m.to_space_id, s.space_type from gulax_visit_movements m left join gulax_yard_spaces s on s.id = m.to_space_id
    where m.tenant_id = ${tenantId} and m.visit_id = ${v.id} order by m.moved_at, m.id`.execute(trx);
  const out: { start: Date; end: Date | null; spaceType: string | null }[] = [];
  mv.rows.forEach((m: any, i: number) => {
    if (!m.to_space_id) return;
    const next = mv.rows[i + 1];
    out.push({ start: new Date(m.moved_at), end: next ? new Date(next.moved_at) : v.collected_at ? new Date(v.collected_at) : now, spaceType: m.space_type });
  });
  return out;
}

/** The parking charge so far under the tariff the visit arrived with (null when it has none). */
export async function visitParkingCharge(trx: any, tenantId: string, v: any, now = new Date()) {
  const t = v.tariff_id ? (await sql<any>`select * from gulax_parking_tariffs where tenant_id = ${tenantId} and id = ${v.tariff_id}`.execute(trx)).rows[0] : null;
  if (!t) return { tariff: null as any, charge: null as ReturnType<typeof computeParkingCharge> | null };
  const tariff: Tariff = {
    grace_minutes: Number(t.grace_minutes), hourly_rate: Number(t.hourly_rate), daily_cap: t.daily_cap == null ? null : Number(t.daily_cap),
    overnight_fee: Number(t.overnight_fee), overnight_cutoff: String(t.overnight_cutoff).slice(0, 5), lost_ticket_fee: Number(t.lost_ticket_fee),
    charge_during_service: !!t.charge_during_service, currency: t.currency,
  };
  const charge = computeParkingCharge({ intervals: await intervals(trx, tenantId, v, now), tariff, now, tz: await yardTenantTz(trx, tenantId), waived: v.parking_waived, lostTicket: v.lost_ticket });
  return { tariff: t, charge };
}

/**
 * The visit's own billable lines: parking so far, and completed washes not covered by a prepaid package
 * and not billed on their own. Locks the wash rows (call inside the billing transaction).
 */
export async function yardLinesForVisit(trx: any, tenantId: string, v: any, now = new Date()) {
  const lines: GulaxInvoiceLine[] = [];
  const { tariff, charge } = await visitParkingCharge(trx, tenantId, v, now);
  if (charge && charge.total > 0) lines.push({ name: `Parking ${v.registration} (${v.visit_number}): ${charge.lines.join('; ')}`.slice(0, 300), qty: 1, rate: charge.total, unit: 'visit', line_group: v.visit_number });
  const washes = await sql<any>`select b.id, b.price, w.name from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id
    where b.tenant_id = ${tenantId} and b.visit_id = ${v.id} and b.status = 'completed' and b.invoice_id is null
      and not exists (select 1 from gulax_wash_redemptions r where r.booking_id = b.id) for update of b`.execute(trx);
  for (const w of washes.rows) lines.push({ name: `${w.name} (${v.registration})`, qty: 1, rate: Number(w.price), unit: 'wash', line_group: v.visit_number });
  return { lines, washIds: washes.rows.map((w: any) => w.id as string), tariff, charge };
}

/** Marks the visit and its washes billed on this invoice, and counts wash deposits as payments (once each). */
export async function markYardBilled(trx: any, tenantId: string, visitId: string, washIds: string[], invoiceId: string) {
  if (washIds.length) await sql`update gulax_wash_bookings set invoice_id = ${invoiceId} where tenant_id = ${tenantId} and id = any(${washIds})`.execute(trx);
  await sql`update gulax_visits set invoice_id = ${invoiceId}, updated_at = now() where tenant_id = ${tenantId} and id = ${visitId}`.execute(trx);
  const deposits = await sql<any>`select id, deposit_amount from gulax_wash_bookings where tenant_id = ${tenantId} and visit_id = ${visitId} and deposit_amount > 0 and invoice_id = ${invoiceId}`.execute(trx);
  return deposits.rows.map((d: any) => ({ id: d.id as string, amount: Number(d.deposit_amount) }));
}
