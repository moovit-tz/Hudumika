import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { validateSealReferences } from '../middleware/seal-references.js';
import { SealTerminalService, TerminalOperationError } from '../services/seal-terminal.service.js';

const uuid = z.string().uuid();

function fail(reply: any, err: any) {
  if (err instanceof TerminalOperationError) return reply.status(err.httpStatus).send({ error: err.message });
  if (err?.code === '23505') return reply.status(409).send({ error: 'Unique constraint conflict: record already exists.' });
  if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'Request'}: ${i.message}`).join(' ') });
  return reply.status(500).send({ error: err?.message ?? 'Unexpected terminal operation error' });
}

export async function sealTerminalRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));

  // 1. Container Visit Timeline & CIMS Asset
  fastify.get('/containers/:id/timeline', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found.' });
    try {
      const data = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.getContainerVisitTimeline(trx, request.user.tenant_id, request.params.id)
      );
      return reply.send(data);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/container-assets', async (request: any, reply) => {
    const schema = z.object({
      containerNumber: z.string().min(4).max(15),
      isoType: z.string().optional(),
      fleetType: z.enum(['CARRIER_OWNED', 'SHIPPER_OWNED', 'LEASING_COMPANY']).optional(),
      ownerCarrier: z.string().nullable().optional(),
      tareWeightKg: z.number().optional(),
      maxGrossWeightKg: z.number().optional(),
      cscPlateCertDate: z.string().nullable().optional(),
      cscPlateExpiryDate: z.string().nullable().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const asset = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.getOrCreateContainerAsset(trx, request.user.tenant_id, body)
      );
      return reply.status(201).send(asset);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 2. Explainable Yard Slot Recommendation (CYMS)
  fastify.post('/yard-slots/recommend', async (request: any, reply) => {
    const schema = z.object({
      compartmentId: uuid,
      containerSize: z.string().min(2).max(10),
      isReefer: z.boolean().optional(),
      expectedDepartureDate: z.string().nullable().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const recs = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.getRecommendedSlot(trx, request.user.tenant_id, body.compartmentId, body)
      );
      return reply.send(recs);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 3. Gate Camera OCR Scans (Camera-based container recognition)
  fastify.get('/gate/ocr', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string; status?: string };
    try {
      const rows = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_gate_ocr_scans')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id);
        if (q.compartment_id && uuid.safeParse(q.compartment_id).success) {
          query = query.where('compartment_id', '=', q.compartment_id);
        }
        if (q.status) {
          query = query.where('review_status', '=', q.status);
        }
        return await query.orderBy('created_at', 'desc').limit(100).execute();
      });
      return reply.send(rows);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/gate/ocr/ingest', async (request: any, reply) => {
    const schema = z.object({
      compartmentId: uuid,
      cameraSource: z.string().optional(),
      imageUrl: z.string().url().max(2000).nullable().optional(),
      candidateNumber: z.string().min(4).max(15),
      confidenceScore: z.number().min(0).max(100),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const scan = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.ingestGateOcrScan(trx, request.user.tenant_id, body)
      );
      return reply.status(201).send(scan);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.patch('/gate/ocr/:id/review', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'OCR scan record not found.' });
    const schema = z.object({
      correctedNumber: z.string().min(4).max(15),
      decision: z.enum(['APPROVE', 'CORRECT', 'REJECT']),
      notes: z.string().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const result = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.reviewGateOcrScan(trx, request.user.tenant_id, request.user.sub, request.params.id, body)
      );
      return reply.send(result);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 4. Damage Surveys & Estimates (CDMS)
  fastify.post('/containers/:id/surveys', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Container not found.' });
    const schema = z.object({
      compartmentId: uuid,
      surveyType: z.enum(['GATE_IN', 'GATE_OUT', 'YARD_ROUTINE', 'CUSTOMER_REQUEST']),
      overallCondition: z.enum(['SOUND', 'MINOR_DAMAGE', 'MAJOR_DAMAGE', 'TOTAL_LOSS', 'SCRAP']),
      inspectorName: z.string().optional(),
      surveyNotes: z.string().optional(),
      damages: z.array(z.object({
        face: z.enum(['FRONT', 'REAR_DOOR', 'LEFT', 'RIGHT', 'ROOF', 'UNDER_FLOOR', 'INTERNAL']),
        component: z.string(),
        damageType: z.string(),
        lengthCm: z.number().optional(),
        widthCm: z.number().optional(),
        depthMm: z.number().optional(),
        cedexCode: z.string().optional(),
        photoUrl: z.string().optional(),
        repairMethod: z.string().optional(),
        notes: z.string().optional(),
      })).default([]),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const survey = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.recordDamageSurvey(trx, request.user.tenant_id, request.user.sub, {
          ...body,
          containerId: request.params.id,
        })
      );
      return reply.status(201).send(survey);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/surveys/:id/estimates', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Survey not found.' });
    const schema = z.object({
      laborHours: z.number().min(0),
      laborRatePerHour: z.number().min(0),
      materialCost: z.number().min(0),
      currency: z.string().min(3).max(3).optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const est = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.createOrReviseRepairEstimate(trx, request.user.tenant_id, request.user.sub, request.params.id, body)
      );
      return reply.status(201).send(est);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.patch('/estimates/:id/decision', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Estimate not found.' });
    const schema = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      approverName: z.string().min(2),
      notes: z.string().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const est = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.decideRepairEstimate(trx, request.user.tenant_id, request.user.sub, request.params.id, body)
      );
      return reply.send(est);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/estimates/:id/complete', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Estimate not found.' });
    const schema = z.object({
      technicianName: z.string().optional(),
      completionNotes: z.string().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const est = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.completeRepairWorkOrder(trx, request.user.tenant_id, request.user.sub, request.params.id, body)
      );
      return reply.send(est);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 5. Reefer Telemetry & Alerts
  fastify.post('/reefer/readings', async (request: any, reply) => {
    const schema = z.object({
      compartmentId: uuid,
      containerId: uuid,
      plugId: uuid.nullable().optional(),
      setpointC: z.number(),
      supplyAirC: z.number(),
      returnAirC: z.number(),
      ambientC: z.number().optional(),
      powerStatus: z.enum(['ON', 'OFF']).optional(),
      alarmCodes: z.array(z.string()).optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const row = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.recordReeferReading(trx, request.user.tenant_id, body)
      );
      return reply.status(201).send(row);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.get('/reefer/alerts', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string; status?: string };
    try {
      const rows = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_reefer_alerts')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id);
        if (q.compartment_id && uuid.safeParse(q.compartment_id).success) {
          query = query.where('compartment_id', '=', q.compartment_id);
        }
        if (q.status) {
          query = query.where('alert_status', '=', q.status);
        }
        return await query.orderBy('created_at', 'desc').limit(100).execute();
      });
      return reply.send(rows);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.patch('/reefer/alerts/:id/acknowledge', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Alert not found.' });
    try {
      const updated = await withTenant(request.user.tenant_id, trx =>
        trx.updateTable('seal_reefer_alerts')
          .set({
            alert_status: 'ACKNOWLEDGED',
            acknowledged_by: request.user.sub,
            acknowledged_at: new Date(),
          })
          .where('tenant_id', '=', request.user.tenant_id)
          .where('id', '=', request.params.id)
          .returningAll()
          .executeTakeFirstOrThrow()
      );
      return reply.send(updated);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 6. Railway Operations (RTMS)
  fastify.get('/rail/trains', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string };
    try {
      const trains = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_rail_trains')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id);
        if (q.compartment_id && uuid.safeParse(q.compartment_id).success) {
          query = query.where('compartment_id', '=', q.compartment_id);
        }
        return await query.orderBy('created_at', 'desc').limit(50).execute();
      });
      return reply.send(trains);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/rail/trains', async (request: any, reply) => {
    const schema = z.object({
      compartmentId: uuid,
      trackId: uuid.nullable().optional(),
      trainNumber: z.string().min(2).max(50),
      railOperator: z.string().min(2).max(100),
      serviceType: z.enum(['INBOUND', 'OUTBOUND', 'SHUTTLE']).default('INBOUND'),
      eta: z.string().nullable().optional(),
      etd: z.string().nullable().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const train = await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_rail_trains').values({
          tenant_id: request.user.tenant_id,
          compartment_id: body.compartmentId,
          track_id: body.trackId ?? null,
          train_number: body.trainNumber,
          carrier_operator: body.railOperator,
          direction: body.serviceType,
          train_status: 'SCHEDULED',
          eta: body.eta ? new Date(body.eta) : null,
          etd: body.etd ? new Date(body.etd) : null,
        }).returningAll().executeTakeFirstOrThrow()
      );
      return reply.status(201).send(train);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.patch('/rail/trains/:id/consist', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Train not found.' });
    const schema = z.object({
      reason: z.string().min(3).max(500),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const invalidated = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.updateConsistAndInvalidate(trx, request.user.tenant_id, request.params.id, body.reason)
      );
      return reply.send({ invalidatedPlans: invalidated.length, invalidated });
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 7. General Cargo Handling Units (Parent/Child Lineage)
  fastify.get('/handling-units', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string; container_id?: string; lot_id?: string };
    try {
      const units = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_handling_units')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id);
        if (q.compartment_id && uuid.safeParse(q.compartment_id).success) {
          query = query.where('compartment_id', '=', q.compartment_id);
        }
        if (q.container_id && uuid.safeParse(q.container_id).success) {
          query = query.where('source_container_id', '=', q.container_id);
        }
        if (q.lot_id && uuid.safeParse(q.lot_id).success) {
          query = query.where('lot_id', '=', q.lot_id);
        }
        return await query.orderBy('created_at', 'desc').limit(100).execute();
      });
      return reply.send(units);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/handling-units', async (request: any, reply) => {
    const schema = z.object({
      compartmentId: uuid,
      unitCode: z.string().trim().min(2).max(50),
      unitType: z.enum(['PALLET', 'CRATE', 'BUNDLE', 'DRUM', 'COIL', 'BAG', 'VEHICLE_RORO', 'OVERSIZED_OOG']),
      lotId: uuid.nullable().optional(),
      sourceContainerId: uuid.nullable().optional(),
      ownerId: uuid.nullable().optional(),
      quantity: z.number().min(0.0001),
      uom: z.string().min(1).max(20),
      grossWeightKg: z.number().optional(),
      customsStatus: z.string().optional(),
      notes: z.string().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const unit = await withTenant(request.user.tenant_id, trx =>
        trx.insertInto('seal_handling_units').values({
          tenant_id: request.user.tenant_id,
          compartment_id: body.compartmentId,
          unit_code: body.unitCode,
          unit_type: body.unitType,
          lot_id: body.lotId ?? null,
          source_container_id: body.sourceContainerId ?? null,
          owner_id: body.ownerId ?? null,
          quantity: String(body.quantity) as any,
          uom: body.uom,
          gross_weight_kg: body.grossWeightKg ? String(body.grossWeightKg) : null,
          customs_status: body.customsStatus ?? 'DOMESTIC',
          notes: body.notes ?? null,
        }).returningAll().executeTakeFirstOrThrow()
      );
      return reply.status(201).send(unit);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/handling-units/:id/split', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'Handling unit not found.' });
    const schema = z.object({
      splits: z.array(z.object({
        unitCode: z.string().trim().min(2).max(50),
        unitType: z.enum(['PALLET', 'CRATE', 'BUNDLE', 'DRUM', 'COIL', 'BAG']),
        quantity: z.number().positive(),
        uom: z.string().min(1).max(20),
        grossWeightKg: z.number().optional(),
      })).min(2),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const result = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.splitHandlingUnit(trx, request.user.tenant_id, request.user.sub, request.params.id, body.splits)
      );
      return reply.status(201).send(result);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 8. UN/EDIFACT CODECO & Transmission Logs
  fastify.get('/edi/messages', async (request: any, reply) => {
    const q = request.query as { container_number?: string; partner_code?: string };
    try {
      const rows = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_edi_messages')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id);
        if (q.container_number) query = query.where('container_number', '=', q.container_number);
        if (q.partner_code) query = query.where('partner_code', '=', q.partner_code);
        return await query.orderBy('created_at', 'desc').limit(50).execute();
      });
      return reply.send(rows);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/edi/codeco', async (request: any, reply) => {
    const schema = z.object({
      containerId: uuid,
      eventType: z.enum(['GATE_IN', 'GATE_OUT']),
      partnerCode: z.string().min(2).max(50),
      isTest: z.boolean().optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const edi = await withTenant(request.user.tenant_id, trx =>
        SealTerminalService.queueCodecoGateEvent(trx, request.user.tenant_id, body)
      );
      return reply.status(201).send(edi);
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post('/edi/messages/:id/replay', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(404).send({ error: 'EDI message not found.' });
    try {
      const replayed = await withTenant(request.user.tenant_id, async trx => {
        const msg = await trx.selectFrom('seal_edi_messages')
          .selectAll()
          .where('tenant_id', '=', request.user.tenant_id)
          .where('id', '=', request.params.id)
          .executeTakeFirst();
        if (!msg) throw new TerminalOperationError('EDI message not found.', 404);

        return await trx.updateTable('seal_edi_messages').set({
          transmission_status: 'QUEUED',
          error_detail: null,
          transmitted_at: null,
          updated_at: new Date()
        }).where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).returningAll().executeTakeFirstOrThrow();
      });
      return reply.send(replayed);
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 9. Real-world ICD Storage Pricing Benchmark Calculator
  fastify.post('/tariffs/calculate-icd', async (request: any, reply) => {
    const schema = z.object({
      containerSize: z.string().min(2).max(10),
      daysInYard: z.number().int().min(0),
      freeDays: z.number().int().min(0).optional(),
      isDangerousGoods: z.boolean().optional(),
      icdBenchmark: z.enum(['PMM_ICD', 'AFRI_ICD', 'HESU_ICD', 'ZAMCARGO_ICD', 'TPA_STANDARD']).optional(),
    });
    try {
      const body = schema.parse(request.body ?? {});
      const calc = SealTerminalService.calculateIcdStorageCharge(body);
      return reply.send(calc);
    } catch (err) {
      return fail(reply, err);
    }
  });
}
