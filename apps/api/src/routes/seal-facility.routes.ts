import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { validateSealReferences } from '../middleware/seal-references.js';
import {
  FacilityRuleError, gateOutContainer, rewarehouseLot, complianceReport, emptyStockReport,
} from '../services/seal-facility.service.js';

// Facility profiles (migration 928): licences per facility, the deadline
// list (licences, bonded periods, uncleared cargo, boxes), re-warehousing,
// container gate-out and the empty-container stock report for lines.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-28.');
const licenceSchema = z.object({
  authority: z.string().trim().min(2).max(60),
  category: z.string().trim().min(2).max(120),
  licenceNumber: z.string().trim().max(100).nullable().optional(),
  issuedOn: day.nullable().optional(),
  expiresOn: day.nullable().optional(),
  conditions: z.string().trim().max(2000).nullable().optional(),
});
const gateOutSchema = z.object({
  releaseReference: z.string().trim().max(120).nullable().optional(),
  vehicleReg: z.string().trim().max(30).nullable().optional(),
  driverName: z.string().trim().max(120).nullable().optional(),
  sealNumber: z.string().trim().max(50).nullable().optional(),
});
const rewarehouseSchema = z.object({ approvalReference: z.string().trim().min(3).max(120) });

function fail(reply: any, err: any) {
  if (err instanceof FacilityRuleError) return reply.status(err.httpStatus).send({ error: err.message });
  if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'Request'}: ${i.message}`).join(' ') });
  return reply.status(500).send({ error: err?.message ?? 'Unexpected error' });
}

const licenceValues = (b: z.infer<typeof licenceSchema>) => ({
  authority: b.authority, category: b.category, licence_number: b.licenceNumber ?? null,
  issued_on: b.issuedOn ? new Date(b.issuedOn) : null, expires_on: b.expiresOn ? new Date(b.expiresOn) : null,
  conditions: b.conditions ?? null,
});

export async function sealFacilityRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });

  fastify.get('/compartments/:id/licences', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Warehouse not found.' });
    try {
      return await withTenant(request.user.tenant_id, trx => trx.selectFrom('seal_facility_licences').selectAll()
        .where('tenant_id', '=', request.user.tenant_id).where('compartment_id', '=', request.params.id)
        .orderBy('expires_on', 'asc').execute());
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/compartments/:id/licences', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Warehouse not found.' });
      const b = licenceSchema.parse(request.body ?? {});
      if (b.issuedOn && b.expiresOn && b.expiresOn < b.issuedOn) return reply.status(400).send({ error: 'Expiry date is before the issue date.' });
      const row = await withTenant(request.user.tenant_id, async trx => {
        const c = await trx.selectFrom('seal_compartments').select('id').where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).executeTakeFirst();
        if (!c) throw new FacilityRuleError('Warehouse not found.', 404);
        return trx.insertInto('seal_facility_licences').values({ ...licenceValues(b), tenant_id: request.user.tenant_id, compartment_id: c.id, created_by: request.user.sub })
          .returningAll().executeTakeFirstOrThrow();
      });
      return reply.status(201).send(row);
    } catch (err) { return fail(reply, err); }
  });

  fastify.patch('/licences/:id', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Licence not found.' });
      const b = licenceSchema.parse(request.body ?? {});
      if (b.issuedOn && b.expiresOn && b.expiresOn < b.issuedOn) return reply.status(400).send({ error: 'Expiry date is before the issue date.' });
      const row = await withTenant(request.user.tenant_id, trx => trx.updateTable('seal_facility_licences')
        .set({ ...licenceValues(b), updated_at: new Date() })
        .where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).returningAll().executeTakeFirst());
      if (!row) return reply.status(404).send({ error: 'Licence not found.' });
      return row;
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete('/licences/:id', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Licence not found.' });
      const row = await withTenant(request.user.tenant_id, trx => trx.deleteFrom('seal_facility_licences')
        .where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).returning('id').executeTakeFirst());
      if (!row) return reply.status(404).send({ error: 'Licence not found.' });
      return { deleted: row.id };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get('/facility-compliance', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string };
    if (q.compartment_id && !uuid.safeParse(q.compartment_id).success) return reply.status(400).send({ error: 'Invalid warehouse.' });
    try {
      return await withTenant(request.user.tenant_id, trx => complianceReport(trx, request.user.tenant_id, q.compartment_id));
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/lots/:id/rewarehouse', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Lot not found.' });
      const b = rewarehouseSchema.parse(request.body ?? {});
      return await withTenant(request.user.tenant_id, trx => rewarehouseLot(trx, request.user.tenant_id, request.params.id, b.approvalReference));
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/containers/:id/gate-out', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found.' });
      const b = gateOutSchema.parse(request.body ?? {});
      return await withTenant(request.user.tenant_id, trx => gateOutContainer(trx, request.user.tenant_id, request.user.sub, request.params.id, b));
    } catch (err) { return fail(reply, err); }
  });

  fastify.get('/compartments/:id/empty-stock-report', async (request: any, reply) => {
    const q = request.query as { date?: string };
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Warehouse not found.' });
    const date = q.date ?? new Date().toISOString().slice(0, 10);
    if (!day.safeParse(date).success) return reply.status(400).send({ error: 'Use a date like 2026-11-28.' });
    try {
      return await withTenant(request.user.tenant_id, trx => emptyStockReport(trx, request.user.tenant_id, request.params.id, date));
    } catch (err) { return fail(reply, err); }
  });
}
