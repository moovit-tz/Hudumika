import { randomUUID } from 'node:crypto';
import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { chargeDayRange, type RateBand, type BandCharge } from '../lib/tiered-rate.js';

// Bonded storage/handling fee billing (FinOps link) — the original spec
// deliberately deferred "no billing" from Increment 1; this is that gap
// closed. Same reproducibility discipline as the duty engine: every
// invoice traces to a stored day count and a stored rate, and a lot's
// storage_billed_through watermark means re-running this after an invoice
// exists only bills the days that haven't been billed yet — never a
// silent double-charge.

export interface StorageAccrualResult {
  lotId: string;
  fromDate: string;
  toDate: string;
  days: number;
  billingMethod: 'flat_per_lot' | 'per_cbm';
  storageFeePerDay: number;
  volumeCbm: number | null;
  storageFeeCurrency: string;
  storageAmount: number;
  handlingFeeFlat: number;
  includesHandling: boolean;
  totalAmount: number;
  /** Free days at the start of the stay under the tariff used. */
  freeDays: number;
  /** Day bands actually charged in this range (rate per lot per day, volume already applied). */
  breakdown: BandCharge[];
  /** The contract tariff used, or null for the warehouse's own rates. */
  tariff: { id: string; name: string; version: number } | null;
}

/** A customer's contract tariff, or a warehouse's defaults, in one shape. */
export interface StorageTariff {
  id: string | null; name: string | null; version: number | null;
  billingMethod: 'flat_per_lot' | 'per_cbm';
  freeDays: number;
  /** Bands of the per-lot (or per-m3) daily rate; null = one flat rate. */
  bands: RateBand[] | null;
  flatRate: number; // per lot per day, or per m3 per day
  handlingFeeFlat: number;
  liftFee: number;
  currency: string;
}

function parseBands(raw: unknown): RateBand[] | null {
  const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.map((b: any) => ({ from_day: Number(b.from_day), to_day: Number(b.to_day), daily_rate: Number(b.daily_rate) }));
}

export function compartmentTariff(c: {
  billing_method: string; storage_fee_per_day: string | number; storage_fee_per_cbm_per_day: string | number;
  storage_fee_currency: string; handling_fee_flat: string | number; free_days?: number | null; storage_rate_bands?: unknown; lift_fee?: string | number | null;
}): StorageTariff {
  const method = c.billing_method as 'flat_per_lot' | 'per_cbm';
  return {
    id: null, name: null, version: null, billingMethod: method,
    freeDays: Number(c.free_days ?? 0), bands: parseBands(c.storage_rate_bands),
    flatRate: Number(method === 'per_cbm' ? c.storage_fee_per_cbm_per_day : c.storage_fee_per_day),
    handlingFeeFlat: Number(c.handling_fee_flat), liftFee: Number(c.lift_fee ?? 0), currency: c.storage_fee_currency,
  };
}

export function contractTariff(t: {
  id: string; name: string; version: number; billing_method: string; free_days: number; rate_bands: unknown;
  handling_fee_flat: string | number; lift_fee: string | number; currency: string;
}): StorageTariff {
  const bands = parseBands(t.rate_bands) ?? [];
  return {
    id: t.id, name: t.name, version: t.version, billingMethod: t.billing_method as 'flat_per_lot' | 'per_cbm',
    freeDays: t.free_days, bands, flatRate: bands[0]?.daily_rate ?? 0,
    handlingFeeFlat: Number(t.handling_fee_flat), liftFee: Number(t.lift_fee), currency: t.currency,
  };
}

/** The owner's contract tariff for this warehouse effective on `asOf`, if any. */
export async function findContractTariff(trx: Transaction<Database>, tenantId: string, compartmentId: string, ownerId: string, asOf: Date) {
  const day = asOf.toISOString().slice(0, 10);
  return trx.selectFrom('seal_customer_tariffs').selectAll()
    .where('tenant_id', '=', tenantId).where('compartment_id', '=', compartmentId).where('owner_id', '=', ownerId)
    .where('active', '=', true)
    .where('effective_from', '<=', day as any)
    .where(eb => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>=', day as any)]))
    .orderBy('effective_from', 'desc').orderBy('version', 'desc')
    .executeTakeFirst();
}

function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export class LotHasNoVolume extends Error {
  constructor() {
    super('This compartment bills storage per CBM, but this lot has no recorded volume — record its volume or switch the compartment to flat per-lot billing.');
    this.name = 'LotHasNoVolume';
  }
}

export function computeStorageAccrual(input: {
  lotId: string;
  warehousedOn: Date;
  billedThrough: Date | null;
  asOfDate: Date;
  billingMethod: 'flat_per_lot' | 'per_cbm';
  storageFeePerDay: number;
  storageFeePerCbmPerDay: number;
  volumeCbm: number | null;
  storageFeeCurrency: string;
  handlingFeeFlat: number;
  /** Optional tariff (contract, or warehouse bands). Without it: flat rate, no free days, as before. */
  tariff?: StorageTariff | null;
}): StorageAccrualResult {
  const tariff = input.tariff ?? null;
  const method = tariff?.billingMethod ?? input.billingMethod;
  const fromDate = input.billedThrough
    ? new Date(input.billedThrough.getTime() + 86400000)
    : input.warehousedOn;
  const days = Math.max(0, Math.floor((input.asOfDate.getTime() - fromDate.getTime()) / 86400000) + 1);

  // Bands are per lot per day, or per m3 per day; per_cbm is scaled by volume.
  const unitRate = tariff ? tariff.flatRate : method === 'per_cbm' ? input.storageFeePerCbmPerDay : input.storageFeePerDay;
  let scale = 1;
  if (method === 'per_cbm') {
    if (input.volumeCbm == null) throw new LotHasNoVolume();
    scale = input.volumeCbm;
  }
  const unitBands: RateBand[] = tariff?.bands?.length ? tariff.bands : [{ from_day: 1, to_day: 100000, daily_rate: unitRate }];
  const bands = unitBands.map(b => ({ ...b, daily_rate: Math.round(b.daily_rate * scale * 10000) / 10000 }));
  const freeDays = tariff?.freeDays ?? 0;

  // Day 1 is the receipt date; charge the elapsed days fromDate..asOfDate.
  const dayIndex = (d: Date) => Math.floor((d.getTime() - input.warehousedOn.getTime()) / 86400000) + 1;
  const charge = days > 0
    ? chargeDayRange(dayIndex(fromDate), dayIndex(input.asOfDate), freeDays, bands)
    : { amount: 0, chargeableDays: 0, breakdown: [] as BandCharge[] };

  const storageAmount = charge.amount;
  const includesHandling = input.billedThrough === null; // handling fee is one-time, only on the first invoice
  const handlingBase = tariff ? tariff.handlingFeeFlat : input.handlingFeeFlat;
  const handlingFeeFlat = includesHandling ? handlingBase : 0;
  const storageFeePerDay = charge.chargeableDays > 0
    ? Math.round((storageAmount / charge.chargeableDays) * 10000) / 10000
    : bands[0].daily_rate;

  return {
    lotId: input.lotId,
    fromDate: dateOnly(fromDate),
    toDate: dateOnly(input.asOfDate),
    days,
    billingMethod: method,
    storageFeePerDay,
    volumeCbm: input.volumeCbm,
    storageFeeCurrency: tariff?.currency ?? input.storageFeeCurrency,
    storageAmount,
    handlingFeeFlat,
    includesHandling,
    totalAmount: Math.round((storageAmount + handlingFeeFlat) * 100) / 100,
    freeDays,
    breakdown: charge.breakdown,
    tariff: tariff?.id ? { id: tariff.id, name: tariff.name ?? '', version: tariff.version ?? 1 } : null,
  };
}

export class NothingToBill extends Error {
  constructor() {
    super('This lot has already been billed through today — nothing new has accrued.');
    this.name = 'NothingToBill';
  }
}

// HUD-0099: previewAccrual/generateStorageInvoice both looked up a lot with
// executeTakeFirstOrThrow() and no prior check — a wrong/stale lot id
// crashed with a raw 500 instead of a clean 404. Same "crash instead of
// 404" family HUD-0097 already found and fixed across ~40 route files, but
// this one lives in a service the route only calls into, so neither of
// that sweep's two grep passes (both scoped to apps/api/src/routes) ever
// saw it.
export class LotNotFound extends Error {
  constructor() {
    super('Lot not found');
    this.name = 'LotNotFound';
  }
}

export class SealBillingService {
  /** `tenantId` is required, not optional: `lotId` arrives from the URL, so
   *  without it any workspace can price — and, through
   *  generateStorageInvoice below, bill itself for — another workspace's
   *  bonded goods, and move that workspace's storage_billed_through
   *  watermark while doing it. */
  static async previewAccrual(trx: Transaction<Database>, tenantId: string, lotId: string, asOfDate?: Date) {
    const lot = await trx.selectFrom('seal_lots')
      .innerJoin('seal_compartments', 'seal_compartments.id', 'seal_lots.compartment_id')
      .select([
        'seal_lots.id', 'seal_lots.warehoused_on', 'seal_lots.storage_billed_through', 'seal_lots.volume_cbm',
        'seal_lots.owner_id', 'seal_lots.compartment_id',
        'seal_compartments.storage_fee_per_day', 'seal_compartments.storage_fee_currency', 'seal_compartments.handling_fee_flat',
        'seal_compartments.storage_fee_per_cbm_per_day', 'seal_compartments.billing_method',
        'seal_compartments.free_days', 'seal_compartments.storage_rate_bands', 'seal_compartments.lift_fee',
      ])
      .where('seal_lots.tenant_id', '=', tenantId)
      .where('seal_lots.id', '=', lotId)
      .executeTakeFirst();
    if (!lot) throw new LotNotFound();
    const asOf = asOfDate ?? new Date();
    const contract = await findContractTariff(trx, tenantId, lot.compartment_id, lot.owner_id, asOf);
    // A per-container tariff prices boxes (seal-charges.service.ts), not lots:
    // lots then keep the warehouse's own rate, so nothing is charged twice by
    // the same contract.
    const tariff = contract && contract.billing_method !== 'per_container' ? contractTariff(contract) : compartmentTariff(lot);

    return computeStorageAccrual({
      tariff,
      lotId: lot.id,
      // Both are DATE columns, so they arrive as 'YYYY-MM-DD' strings; the
      // accrual calculator works in Dates.
      warehousedOn: lot.warehoused_on ? new Date(lot.warehoused_on) : new Date(),
      billedThrough: lot.storage_billed_through ? new Date(lot.storage_billed_through) : null,
      asOfDate: asOf,
      billingMethod: lot.billing_method as 'flat_per_lot' | 'per_cbm',
      storageFeePerDay: Number(lot.storage_fee_per_day),
      storageFeePerCbmPerDay: Number(lot.storage_fee_per_cbm_per_day),
      volumeCbm: lot.volume_cbm != null ? Number(lot.volume_cbm) : null,
      storageFeeCurrency: lot.storage_fee_currency,
      handlingFeeFlat: Number(lot.handling_fee_flat),
    });
  }

  /** Creates a DRAFT sales invoice for the accrued storage/handling fees and
   *  advances the lot's storage_billed_through watermark. Left as DRAFT
   *  deliberately — invoice finalization (GL posting, accounting sync) stays
   *  entirely inside FinOps's own POST /v1/invoices flow, not duplicated
   *  here, so there's exactly one place that logic lives. */
  static async generateStorageInvoice(trx: Transaction<Database>, tenantId: string, actorId: string | null, lotId: string) {
    const lot = await trx.selectFrom('seal_lots').selectAll().where('tenant_id', '=', tenantId).where('id', '=', lotId).forUpdate().executeTakeFirst();
    if (!lot) throw new LotNotFound();
    const accrual = await SealBillingService.previewAccrual(trx, tenantId, lotId);
    if (accrual.days <= 0 || accrual.totalAmount <= 0) throw new NothingToBill();

    const invoice = await trx.insertInto('sales_invoices').values({
      tenant_id: tenantId,
      invoice_number: `SEAL-STG-${Date.now()}-${randomUUID().slice(0, 8)}`,
      shipment_ref: lot.entry_reference ?? lot.id,
      customer_id: lot.owner_id,
      client_name: null,
      client_address: '[]',
      bl_number: null,
      origin: null,
      destination: null,
      bill_date: new Date(),
      due_date: null,
      sale_agent: null,
      payment_terms: null,
      status: 'Draft',
      received: 0,
      version: 1,
      ref_code: null,
      notes: `Bonded storage fee — lot ${lot.description} (${accrual.fromDate} to ${accrual.toDate}, ${accrual.days} day(s)).`,
      created_by: actorId,
    }).returningAll().executeTakeFirstOrThrow();

    // One line per day band, naming the tariff and version it came from, so
    // the draft shows its own basis.
    const basis = accrual.tariff ? `${accrual.tariff.name} v${accrual.tariff.version}` : 'warehouse rate';
    const volume = accrual.billingMethod === 'per_cbm' ? `${accrual.volumeCbm} CBM, ` : '';
    const free = accrual.freeDays ? `, first ${accrual.freeDays} days free` : '';
    const lines = accrual.breakdown.filter(b => b.amount > 0).map((b, idx) => ({
      invoice_id: invoice.id,
      name: `Bonded Storage — ${lot.description} (${volume}chargeable days ${b.from_day}–${b.to_day} @ ${b.daily_rate}/day, ${basis}${free})`,
      unit: 'PER DAY',
      rate: b.daily_rate,
      qty: b.days,
      line_group: 'other',
      currency: accrual.storageFeeCurrency,
      sort_order: idx,
    }));
    if (accrual.includesHandling && accrual.handlingFeeFlat > 0) {
      lines.push({
        invoice_id: invoice.id, name: `Warehousing Handling Fee — ${lot.description}`,
        unit: 'FLAT', rate: accrual.handlingFeeFlat, qty: 1, line_group: 'other',
        currency: accrual.storageFeeCurrency, sort_order: lines.length,
      });
    }
    await trx.insertInto('sales_invoice_lines').values(lines).execute();

    await trx.updateTable('seal_lots').set({ storage_billed_through: new Date(accrual.toDate), updated_at: new Date() })
      .where('tenant_id', '=', tenantId).where('id', '=', lotId).execute();

    return { invoice, accrual };
  }
}
