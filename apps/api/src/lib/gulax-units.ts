import { z } from 'zod';
import { sql, type RawBuilder } from 'kysely';

/**
 * Units the workshop works on, whatever the industry.
 *
 * Job cards, estimates and warranty claims point at finance_vehicle_records. An aircon, generator or
 * boat lives in gulax_assets, so it gets a workshop record the first time work is opened on it
 * (recordForAsset) and not before: nothing is written for equipment that never comes in.
 */

export const industryParam = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,60}$/);

const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

/** The workshop record of an asset, created and linked on first use. */
export async function recordForAsset(trx: any, tenantId: string, assetId: string): Promise<string> {
  const a = (await sql<any>`select * from gulax_assets where tenant_id = ${tenantId} and id = ${assetId} for update`.execute(trx)).rows[0];
  if (!a) throw fail(404, 'Equipment not found');
  if (a.vehicle_record_id) return a.vehicle_record_id;
  if (a.status === 'disposed') throw fail(409, 'This equipment has been disposed of, so no new work can be opened on it');

  const industry = a.industry_key ?? 'custom';
  // Registrations are unique per workspace. The passport's own code is the fallback when the plate or
  // serial is missing or already used by another record.
  const tag = String(a.registration_or_hull ?? a.serial_or_vin ?? a.permanent_code).trim();
  const clash = (await sql<{ id: string }>`select id from finance_vehicle_records where tenant_id = ${tenantId} and registration = ${tag}`.execute(trx)).rows[0];
  if (clash && a.registration_or_hull) {
    const linked = (await sql<{ id: string }>`select id from gulax_assets where tenant_id = ${tenantId} and vehicle_record_id = ${clash.id}`.execute(trx)).rows[0];
    if (!linked) {
      // The same plate is already on file as a customer vehicle: it is the same unit.
      await sql`update finance_vehicle_records set industry_key = ${industry}, updated_at = now() where tenant_id = ${tenantId} and id = ${clash.id}`.execute(trx);
      await sql`update gulax_assets set vehicle_record_id = ${clash.id} where tenant_id = ${tenantId} and id = ${assetId}`.execute(trx);
      return clash.id;
    }
  }
  const rec = (await sql<{ id: string }>`insert into finance_vehicle_records (tenant_id, customer_id, registration, make, model, year, vin, mileage, industry_key)
    values (${tenantId}, ${a.owner_customer_id}, ${clash ? a.permanent_code : tag}, ${a.make}, ${a.model ?? (a.make ? null : a.name)}, ${a.model_year},
      ${a.serial_or_vin}, ${Math.round(Number(a.current_meter ?? 0))}, ${industry}) returning id`.execute(trx)).rows[0];
  await sql`update gulax_assets set vehicle_record_id = ${rec.id} where tenant_id = ${tenantId} and id = ${assetId}`.execute(trx);
  return rec.id;
}

/** "vehicle_id or asset_id" on a create body, resolved to the workshop record. */
export async function resolveUnit(trx: any, tenantId: string, body: { vehicle_id?: string; asset_id?: string }): Promise<string> {
  if (body.vehicle_id) return body.vehicle_id;
  if (body.asset_id) return recordForAsset(trx, tenantId, body.asset_id);
  throw fail(400, 'Choose the vehicle or equipment this is for');
}

type Cond = RawBuilder<boolean>;
const ANY = sql<boolean>`true`;

/** True when the job card (by table alias) is for a unit of this industry. No industry: always true. */
export const jobInIndustry = (tenantId: string, industry: string | undefined, alias = 'j'): Cond =>
  industry
    ? sql<boolean>`exists (select 1 from finance_vehicle_records iv where iv.tenant_id = ${tenantId} and iv.id = ${sql.ref(`${alias}.vehicle_id`)} and iv.industry_key = ${industry})`
    : ANY;

/** Same for a work order, through its job card. */
export const workInIndustry = (tenantId: string, industry: string | undefined, alias = 'w'): Cond =>
  industry
    ? sql<boolean>`exists (select 1 from finance_job_cards ij join finance_vehicle_records iv on iv.id = ij.vehicle_id and iv.tenant_id = ij.tenant_id
        where ij.tenant_id = ${tenantId} and ij.work_id = ${sql.ref(`${alias}.id`)} and iv.industry_key = ${industry})`
    : ANY;

/** A customer who owns at least one unit of this industry. */
export const customerInIndustry = (tenantId: string, industry: string | undefined, alias = 'customers'): Cond =>
  industry
    ? sql<boolean>`(exists (select 1 from finance_vehicle_records iv where iv.tenant_id = ${tenantId} and iv.customer_id = ${sql.ref(`${alias}.id`)} and iv.industry_key = ${industry})
        or exists (select 1 from gulax_assets ia where ia.tenant_id = ${tenantId} and ia.owner_customer_id = ${sql.ref(`${alias}.id`)} and ia.industry_key = ${industry}))`
    : ANY;

/** A product marked for this industry, or not marked for any (it suits them all). */
export const productInIndustry = (tenantId: string, industry: string | undefined, alias = 'p'): Cond =>
  industry
    ? sql<boolean>`(${sql.ref(`${alias}.industry_key`)} = ${industry}
        or exists (select 1 from gulax_catalog_item_industries ci where ci.tenant_id = ${tenantId} and ci.item_id::text = ${sql.ref(`${alias}.id`)} and ci.industry_key = ${industry})
        or (${sql.ref(`${alias}.industry_key`)} is null and not exists (select 1 from gulax_catalog_item_industries ci where ci.tenant_id = ${tenantId} and ci.item_id::text = ${sql.ref(`${alias}.id`)})))`
    : ANY;

/** Only products marked for this industry. For money, so one sale never counts under every industry. */
export const productMarkedForIndustry = (tenantId: string, industry: string | undefined, alias = 'p'): Cond =>
  industry
    ? sql<boolean>`(${sql.ref(`${alias}.industry_key`)} = ${industry}
        or exists (select 1 from gulax_catalog_item_industries ci where ci.tenant_id = ${tenantId} and ci.item_id::text = ${sql.ref(`${alias}.id`)} and ci.industry_key = ${industry}))`
    : ANY;
