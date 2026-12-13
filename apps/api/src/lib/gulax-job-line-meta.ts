import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/client.js';

/**
 * Who pays for a job line, and which component it was done on (migration 966).
 *
 * charge_to 'customer' (default) is billable as before. 'warranty', 'goodwill' and 'internal'
 * are made non-billable, so they never reach the customer's invoice; a warranty line names its
 * claim. component_id ties the line to one fitted component (port engine, onboard generator…),
 * which must be installed on the job card's own vehicle/vessel. The cost stays on the job card;
 * the component only gets the line in its service history, so nothing is counted twice.
 */
export const lineMetaSchema = z.object({
  charge_to: z.enum(['customer', 'warranty', 'goodwill', 'internal']).optional(),
  warranty_claim_id: z.string().uuid().optional(),
  component_id: z.string().uuid().optional(),
});
export type LineMeta = z.infer<typeof lineMetaSchema>;

class MetaError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

export function hasLineMeta(m: LineMeta) { return Boolean(m.charge_to && m.charge_to !== 'customer') || Boolean(m.warranty_claim_id) || Boolean(m.component_id); }

/** Validates and records the meta for a line just created on `jobCardId`. Throws {statusCode,message}. */
export async function applyLineMeta(trx: Transaction<Database>, tenantId: string, jobCardId: string, lineId: string, m: LineMeta) {
  if (!hasLineMeta(m)) return null;
  const chargeTo = m.charge_to ?? (m.warranty_claim_id ? 'warranty' : 'customer');
  if (chargeTo === 'warranty' && !m.warranty_claim_id) throw new MetaError(400, 'A warranty line needs its warranty claim');
  const job = (await sql<{ vehicle_id: string }>`select vehicle_id from finance_job_cards where tenant_id = ${tenantId} and id = ${jobCardId}`.execute(trx)).rows[0];
  if (!job) throw new MetaError(404, 'Job card not found');
  if (m.warranty_claim_id) {
    const claim = (await sql<{ vehicle_id: string; status: string }>`select vehicle_id, status from gereji_warranty_claims where tenant_id = ${tenantId} and id = ${m.warranty_claim_id}`.execute(trx)).rows[0];
    if (!claim) throw new MetaError(404, 'Warranty claim not found');
    if (claim.vehicle_id !== job.vehicle_id) throw new MetaError(409, 'That warranty claim is for a different vehicle');
    if (claim.status === 'rejected') throw new MetaError(409, 'That warranty claim was rejected; charge the line to the customer or as goodwill');
  }
  let position: string | null = null;
  if (m.component_id) {
    const c = (await sql<{ position_code: string; status: string; vehicle_record_id: string | null }>`select c.position_code, c.status, a.vehicle_record_id
      from gereji_asset_components c join gereji_assets a on a.id = c.asset_id and a.tenant_id = c.tenant_id
      where c.tenant_id = ${tenantId} and c.id = ${m.component_id}`.execute(trx)).rows[0];
    if (!c) throw new MetaError(404, 'Component not found');
    if (c.vehicle_record_id !== job.vehicle_id) throw new MetaError(409, 'That component is not fitted to this job card\'s vehicle or vessel');
    position = c.position_code;
  }
  if (chargeTo !== 'customer') {
    await sql`update finance_industry_work_lines set billable = false where tenant_id = ${tenantId} and id = ${lineId}`.execute(trx);
  }
  await sql`insert into gereji_job_line_meta (work_line_id, tenant_id, charge_to, warranty_claim_id, component_id, position_code)
    values (${lineId}, ${tenantId}, ${chargeTo}, ${m.warranty_claim_id ?? null}, ${m.component_id ?? null}, ${position})`.execute(trx);
  return { charge_to: chargeTo, warranty_claim_id: m.warranty_claim_id ?? null, component_id: m.component_id ?? null, position_code: position };
}
