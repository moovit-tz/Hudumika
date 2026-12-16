import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

export interface NewParcel {
  name?: string; description?: string; weight?: number; value?: number; price?: number; units?: number;
  sender_name: string; sender_phone: string; recipient_name: string; recipient_phone: string;
  origin_office_id: string; dest_office_id: string;
  vehicle_id?: string; parcel_type_id?: string; travel_date?: string; shipment_case_id?: string;
}

/** Books a parcel in at its origin office. Used by Tuma's counter and by marketplace dispatch. */
export async function createParcel(trx: Transaction<Database>, tenantId: string, actorId: string, p: NewParcel) {
  // Highest number + 1, one at a time: a count repeats a number as soon as one is missing.
  await sql`select pg_advisory_xact_lock(hashtext(${`tuma_parcels:${tenantId}`}))`.execute(trx);
  const last = (await sql<{ n: number }>`select coalesce(max(substring(parcel_number from 5)::int), 0) as n from tuma_parcels
    where tenant_id = ${tenantId}::uuid and parcel_number ~ '^PCL-[0-9]+$'`.execute(trx)).rows[0].n;
  const offices = await trx.selectFrom('tuma_booking_offices').select('id').where('tenant_id', '=', tenantId)
    .where('id', 'in', [p.origin_office_id, p.dest_office_id]).execute();
  if (offices.length !== new Set([p.origin_office_id, p.dest_office_id]).size) throw { statusCode: 422, message: 'Choose offices from this workspace' };

  const parcel = await trx.insertInto('tuma_parcels').values({
    tenant_id: tenantId, parcel_number: `PCL-${String(Number(last) + 1).padStart(6, '0')}`,
    name: p.name, description: p.description, weight: p.weight ?? null, value: p.value ?? null, price: p.price ?? null, units: p.units ?? 1,
    sender_name: p.sender_name, sender_phone: p.sender_phone, recipient_name: p.recipient_name, recipient_phone: p.recipient_phone,
    origin_office_id: p.origin_office_id, dest_office_id: p.dest_office_id, vehicle_id: p.vehicle_id, parcel_type_id: p.parcel_type_id,
    travel_date: p.travel_date ? new Date(p.travel_date) : null, shipment_case_id: p.shipment_case_id ?? null,
    created_by: actorId, status: 'RECEIVED',
  }).returningAll().executeTakeFirstOrThrow();
  await trx.insertInto('tuma_parcel_tracking').values({
    tenant_id: tenantId, parcel_id: parcel.id, status: 'RECEIVED', description: 'Parcel received at origin office', actor_id: actorId,
  }).execute();
  return parcel;
}
