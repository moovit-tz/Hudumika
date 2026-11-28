import { randomUUID } from 'node:crypto';
import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { chargeDayRange, type RateBand } from '../lib/tiered-rate.js';
import { findContractTariff } from './seal-billing.service.js';

/**
 * ICD charges for one consignment under the owner's tariff book (migrations
 * 925–926): container storage by size with free days and day bands, and the
 * tariff's named charges, each tied to the event that earns it.
 *
 *   gate_in       once per container that has gated in (handling, port transfer…)
 *   gate_out      once per container that has gated out (removal…)
 *   lift          once per completed yard move to a slot or the gate
 *   examination   once per completed physical/scan examination of a lot tallied from the container
 *   dg_container  once per container that produced a dangerous-goods lot
 *   manual        once per charge a clerk added (change of status, transport…)
 *
 * Every charge becomes one seal_billed_events row keyed on
 * (source_type, source_id, charge_code); that unique key is what makes a
 * repeated or concurrent billing run resolve to the original charge.
 */

type Trx = Transaction<Database>;
const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const round2 = (n: number) => Math.round(n * 100) / 100;
const is20 = (size: string) => size.startsWith('20');
const dayStr = (d: Date) => d.toISOString().slice(0, 10);

export interface PendingCharge {
  key: string; // source_type:source_id:charge_code
  sourceType: 'yard_move' | 'container' | 'examination' | 'manual_charge';
  sourceId: string;
  chargeCode: string;
  containerId: string | null;
  containerNumber: string | null;
  description: string;
  qty: number;
  rate: number;
  amount: number;
  currency: string;
  /** Container storage only: the date the watermark moves to once billed. */
  storageThrough?: string;
}

interface ChargeRow { id: string; code: string; name: string; trigger: string; unit: string; rate_20: string; rate_40: string | null; currency: string }

export async function loadConsignmentTariff(trx: Trx, tenantId: string, consignmentId: string, asOf = new Date()) {
  const k = await trx.selectFrom('seal_consignments as k')
    .innerJoin('seal_compartments as w', 'w.id', 'k.compartment_id')
    .select(['k.id', 'k.owner_id', 'k.compartment_id', 'k.transport_doc_number', 'w.lift_fee', 'w.storage_fee_currency'])
    .where('k.tenant_id', '=', tenantId).where('k.id', '=', consignmentId).executeTakeFirst();
  if (!k) throw httpError(404, 'Consignment not found.');
  const tariff = await findContractTariff(trx, tenantId, k.compartment_id, k.owner_id, asOf);
  const charges: ChargeRow[] = tariff
    ? await trx.selectFrom('seal_tariff_charges').select(['id', 'code', 'name', 'trigger', 'unit', 'rate_20', 'rate_40', 'currency'])
        .where('tenant_id', '=', tenantId).where('tariff_id', '=', tariff.id).orderBy('sort_order').execute()
    : [];
  return { consignment: k, tariff, charges };
}

function rateFor(c: ChargeRow, size: string | null) {
  if (size && !is20(size) && c.rate_40 != null) return Number(c.rate_40);
  return Number(c.rate_20);
}

export async function pendingCharges(trx: Trx, tenantId: string, consignmentId: string, asOf = new Date()) {
  const { consignment, tariff, charges } = await loadConsignmentTariff(trx, tenantId, consignmentId, asOf);
  const basis = tariff ? `${tariff.name} v${tariff.version}` : 'warehouse rate';
  const containers = await trx.selectFrom('seal_containers')
    .select(['id', 'container_number', 'container_size', 'gate_in_at', 'gate_out_at', 'devanned_at', 'storage_billed_through'])
    .where('tenant_id', '=', tenantId).where('consignment_id', '=', consignmentId).execute();
  const byId = new Map(containers.map(c => [c.id, c]));
  const billed = new Set((await trx.selectFrom('seal_billed_events').select(['source_type', 'source_id', 'charge_code'])
    .where('tenant_id', '=', tenantId)
    .where((eb: any) => eb.or([
      eb('container_id', 'in', containers.length ? containers.map(c => c.id) : ['00000000-0000-0000-0000-000000000000']),
      eb('source_type', '=', 'manual_charge'),
    ])).execute()).map(b => `${b.source_type}:${b.source_id}:${b.charge_code}`));
  const out: PendingCharge[] = [];
  const push = (p: Omit<PendingCharge, 'key' | 'amount'>) => {
    const key = `${p.sourceType}:${p.sourceId}:${p.chargeCode}`;
    if (billed.has(key) || p.rate <= 0) return;
    out.push({ ...p, key, amount: round2(p.qty * p.rate) });
  };

  // 1. Container storage by size, gate-in to gate-out (or today), free days and bands.
  // A box stripped here stops accruing when it is destuffed: from then on the
  // cargo accrues lot storage, so the same days are never charged twice.
  if (tariff && tariff.billing_method === 'per_container') {
    const raw = typeof tariff.rate_bands === 'string' ? JSON.parse(tariff.rate_bands) : tariff.rate_bands;
    const bands = (raw as RateBand[]) ?? [];
    for (const c of containers) {
      if (!c.gate_in_at) continue;
      const start = new Date(dayStr(new Date(c.gate_in_at)));
      const closedAt = [c.gate_out_at, c.devanned_at].filter(Boolean).map(d => new Date(d as Date)).sort((x, y) => x.getTime() - y.getTime())[0] ?? null;
      const end = new Date(dayStr(closedAt ?? asOf));
      const from = c.storage_billed_through ? new Date(new Date(c.storage_billed_through).getTime() + 86400000) : start;
      if (from > end) continue;
      const idx = (d: Date) => Math.floor((d.getTime() - start.getTime()) / 86400000) + 1;
      const sized = bands.map(b => ({ from_day: b.from_day, to_day: b.to_day, daily_rate: is20(c.container_size) ? b.daily_rate : b.daily_rate_40 ?? b.daily_rate }));
      const charge = chargeDayRange(idx(from), idx(end), tariff.free_days, sized);
      // Free days still move the watermark, so they are never re-examined.
      const through = dayStr(end);
      for (const band of charge.breakdown) {
        push({
          sourceType: 'container', sourceId: c.id, chargeCode: `storage_${dayStr(from)}_${band.from_day}`, containerId: c.id, containerNumber: c.container_number,
          description: `Storage — ${c.container_number} (${c.container_size}), chargeable days ${band.from_day}–${band.to_day} after ${tariff.free_days} free, ${basis}`,
          qty: band.days, rate: band.daily_rate, currency: tariff.currency, storageThrough: through,
        });
      }
      if (!charge.breakdown.length && !closedAt) continue; // still inside free days: nothing to move yet
    }
  }

  // 2. Event charges from the tariff book.
  for (const ch of charges) {
    const containerScoped = ch.unit === 'per_container';
    if (ch.trigger === 'gate_in' || ch.trigger === 'gate_out') {
      const field = ch.trigger === 'gate_in' ? 'gate_in_at' : 'gate_out_at';
      if (containerScoped) {
        for (const c of containers) if (c[field]) push({ sourceType: 'container', sourceId: c.id, chargeCode: ch.code, containerId: c.id, containerNumber: c.container_number,
          description: `${ch.name} — ${c.container_number} (${c.container_size}), ${basis}`, qty: 1, rate: rateFor(ch, c.container_size), currency: ch.currency });
      } else if (containers.some(c => c[field])) {
        const first = containers.find(c => c[field])!;
        push({ sourceType: 'container', sourceId: first.id, chargeCode: ch.code, containerId: first.id, containerNumber: null,
          description: `${ch.name} — consignment, ${basis}`, qty: 1, rate: Number(ch.rate_20), currency: ch.currency });
      }
    }
    if (ch.trigger === 'lift') {
      const moves = await liftMoves(trx, tenantId, consignmentId);
      for (const m of moves) push({ sourceType: 'yard_move', sourceId: m.id, chargeCode: ch.code === 'lift' ? 'lift' : ch.code, containerId: m.container_id, containerNumber: m.container_number,
        description: `${ch.name} — ${m.container_number}${m.to_slot_code ? ` to ${m.to_slot_code}` : ' to gate'} on ${dayStr(new Date(m.completed_at as any))}, ${basis}`,
        qty: 1, rate: rateFor(ch, m.container_size), currency: ch.currency });
    }
    if (ch.trigger === 'examination') {
      const exams = await trx.selectFrom('seal_examinations as e')
        .innerJoin('seal_customs_entries as ce', 'ce.id', 'e.customs_entry_id')
        .innerJoin('seal_lots as l', 'l.id', 'ce.lot_id')
        .select(['e.id', 'e.examination_type', 'e.completed_at', 'l.source_container_id'])
        .where('e.tenant_id', '=', tenantId).where('e.status', '=', 'COMPLETED').where('e.examination_type', 'in', ['PHYSICAL', 'SCAN'])
        .where('l.source_container_id', 'in', containers.length ? containers.map(c => c.id) : ['00000000-0000-0000-0000-000000000000'])
        .execute();
      for (const e of exams) {
        const c = byId.get(e.source_container_id!);
        push({ sourceType: 'examination', sourceId: e.id, chargeCode: ch.code, containerId: c?.id ?? null, containerNumber: c?.container_number ?? null,
          description: `${ch.name} — ${c?.container_number ?? 'container'} (${e.examination_type.toLowerCase()} examination), ${basis}`,
          qty: 1, rate: rateFor(ch, c?.container_size ?? null), currency: ch.currency });
      }
    }
    if (ch.trigger === 'dg_container') {
      const dg = await trx.selectFrom('seal_lots').select('source_container_id').distinct()
        .where('tenant_id', '=', tenantId).where('is_dangerous_goods', '=', true)
        .where('source_container_id', 'in', containers.length ? containers.map(c => c.id) : ['00000000-0000-0000-0000-000000000000'])
        .execute();
      for (const r of dg) {
        const c = byId.get(r.source_container_id!);
        if (c) push({ sourceType: 'container', sourceId: c.id, chargeCode: ch.code, containerId: c.id, containerNumber: c.container_number,
          description: `${ch.name} — ${c.container_number} (${c.container_size}), ${basis}`, qty: 1, rate: rateFor(ch, c.container_size), currency: ch.currency });
      }
    }
  }

  // 3. Lift fee from the tariff's own field or the warehouse, when the book has no 'lift' charge.
  if (!charges.some(ch => ch.trigger === 'lift')) {
    const fee = tariff ? Number(tariff.lift_fee) : Number(consignment.lift_fee);
    const currency = tariff?.currency ?? consignment.storage_fee_currency;
    if (fee > 0) {
      for (const m of await liftMoves(trx, tenantId, consignmentId)) push({ sourceType: 'yard_move', sourceId: m.id, chargeCode: 'lift', containerId: m.container_id, containerNumber: m.container_number,
        description: `Container lift — ${m.container_number}${m.to_slot_code ? ` to ${m.to_slot_code}` : ' to gate'} on ${dayStr(new Date(m.completed_at as any))}, ${basis}`,
        qty: 1, rate: fee, currency });
    }
  }

  // 4. Manual charges a clerk added.
  const manual = await trx.selectFrom('seal_consignment_charges as m')
    .innerJoin('seal_tariff_charges as ch', 'ch.id', 'm.charge_id')
    .leftJoin('seal_containers as c', 'c.id', 'm.container_id')
    .select(['m.id', 'm.qty', 'm.note', 'm.container_id', 'c.container_number', 'c.container_size', 'ch.code', 'ch.name', 'ch.rate_20', 'ch.rate_40', 'ch.currency', 'ch.trigger', 'ch.unit', 'ch.id as charge_id'])
    .where('m.tenant_id', '=', tenantId).where('m.consignment_id', '=', consignmentId).execute();
  for (const m of manual) {
    push({ sourceType: 'manual_charge', sourceId: m.id, chargeCode: m.code, containerId: m.container_id, containerNumber: m.container_number,
      description: `${m.name}${m.container_number ? ` — ${m.container_number}` : ''}${m.note ? ` (${m.note})` : ''}, ${basis}`,
      qty: Number(m.qty), rate: rateFor(m as any, m.container_size), currency: m.currency });
  }

  return { consignment, tariff, charges, pending: out };
}

async function liftMoves(trx: Trx, tenantId: string, consignmentId: string) {
  return trx.selectFrom('seal_yard_moves as m')
    .innerJoin('seal_containers as c', 'c.id', 'm.container_id')
    .leftJoin('seal_yard_slots as ts', 'ts.id', 'm.to_slot_id')
    .select(['m.id', 'm.container_id', 'm.completed_at', 'c.container_number', 'c.container_size', 'ts.code as to_slot_code'])
    .where('m.tenant_id', '=', tenantId).where('c.consignment_id', '=', consignmentId).where('m.status', '=', 'done')
    .where((eb: any) => eb.or([eb('m.to_slot_id', 'is not', null), eb('m.move_type', '=', 'to_gate')]))
    .orderBy('m.completed_at').execute();
}

/** Draft invoice(s) for everything pending, one per currency. Throws 422 when nothing is due. */
export async function billConsignmentCharges(trx: Trx, tenantId: string, actorId: string, consignmentId: string, asOf = new Date()) {
  await trx.selectFrom('seal_consignments').select('id').where('tenant_id', '=', tenantId).where('id', '=', consignmentId).forUpdate().execute();
  const { consignment, tariff, pending } = await pendingCharges(trx, tenantId, consignmentId, asOf);
  if (!pending.length) throw httpError(422, 'Nothing is waiting to be billed on this consignment.');
  const byCurrency = new Map<string, PendingCharge[]>();
  for (const p of pending) byCurrency.set(p.currency, [...(byCurrency.get(p.currency) ?? []), p]);
  const invoices = [];
  for (const [currency, items] of byCurrency) {
    const invoice = await trx.insertInto('sales_invoices').values({
      tenant_id: tenantId, invoice_number: `SEAL-SVC-${Date.now()}-${randomUUID().slice(0, 8)}`,
      shipment_ref: consignment.transport_doc_number ?? consignment.id, customer_id: consignment.owner_id,
      client_name: null, client_address: '[]', bl_number: consignment.transport_doc_number, origin: null, destination: null,
      bill_date: new Date(), due_date: tariff?.payment_terms_days != null ? new Date(Date.now() + tariff.payment_terms_days * 86400000) : null,
      sale_agent: null, payment_terms: tariff?.payment_terms_days != null ? `${tariff.payment_terms_days} days` : null,
      status: 'Draft', received: 0, version: 1, ref_code: tariff?.contract_ref ?? null,
      notes: `ICD charges — ${items.length} item(s) under ${tariff ? `${tariff.name} v${tariff.version}` : 'the warehouse rate'}.`, created_by: actorId,
    }).returningAll().executeTakeFirstOrThrow();
    await trx.insertInto('sales_invoice_lines').values(items.map((p, i) => ({
      invoice_id: invoice.id, name: p.description, unit: p.sourceType === 'container' && p.chargeCode.startsWith('storage_') ? 'PER DAY' : 'EACH',
      rate: p.rate, qty: p.qty, line_group: 'other', currency, sort_order: i,
    }))).execute();
    // Unique (tenant, source_type, source_id, charge_code): a concurrent run
    // that already billed any of these rolls this whole invoice back.
    await trx.insertInto('seal_billed_events').values(items.map(p => ({
      tenant_id: tenantId, source_type: p.sourceType, source_id: p.sourceId, charge_code: p.chargeCode, container_id: p.containerId,
      invoice_id: invoice.id, tariff_id: tariff?.id ?? null, tariff_version: tariff?.version ?? null, amount: String(p.amount), currency,
    }))).execute();
    invoices.push({ invoice, currency, items: items.length, total: round2(items.reduce((s, p) => s + p.amount, 0)) });
  }
  // Advance container storage watermarks.
  const through = new Map<string, string>();
  for (const p of pending) if (p.storageThrough && p.containerId) through.set(p.containerId, p.storageThrough);
  for (const [containerId, day] of through) {
    await trx.updateTable('seal_containers').set({ storage_billed_through: day as any }).where('tenant_id', '=', tenantId).where('id', '=', containerId).execute();
  }
  return invoices;
}
