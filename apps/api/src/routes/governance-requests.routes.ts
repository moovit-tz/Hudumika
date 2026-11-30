import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { GovernanceService } from '../services/governance/governance.service.js';
import { approverProfiles, entityAncestry, qualifies } from '../services/governance/authority.service.js';
import { effectiveSteps } from '../services/governance/conformance.js';
import { DECISION_TYPES } from '../services/governance/catalog.js';

/**
 * Decision requests: how any member of staff raises a decision that has no
 * workflow of its own (a campaign budget, a discount, a settlement, an
 * investment, a board matter), and how the people the authority matrix names
 * sign it — without needing access to the whole register.
 */
const REQUESTABLE = ['marketing_campaign', 'sales_discount', 'legal_settlement', 'contract', 'investment', 'risk_acceptance', 'board_resolution', 'hire', 'other'] as const;
const uuid = z.string().uuid();
const createSchema = z.object({
  decision_type: z.enum(REQUESTABLE),
  title: z.string().trim().min(4).max(200),
  description: z.string().trim().max(5000).optional(),
  justification: z.string().trim().min(10, 'Explain why this is needed in a sentence or two.').max(5000),
  entity_id: uuid.nullable().optional(),
  department_id: uuid.nullable().optional(),
  amount: z.number().nonnegative().max(1e15).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  counterparty_name: z.string().trim().max(200).optional(),
  attachments: z.array(z.object({ id: z.string().max(100), name: z.string().max(300) })).max(20).optional(),
});

export async function governanceRequestRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('complyos'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user?.role === 'CUSTOMER') return reply.status(403).send({ error: 'Decision requests are for staff.' });
  });

  fastify.get('/meta', async (request: any) => {
    const tenantId = request.user.tenant_id;
    const [entities, departments] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('tenant_entities').select(['id', 'legal_name', 'parent_entity_id', 'currency']).where('tenant_id', '=', tenantId).where('status', '=', 'active').orderBy('legal_name').execute(),
      trx.selectFrom('hr_departments').select(['id', 'name', 'entity_id']).where('tenant_id', '=', tenantId).orderBy('name').execute(),
    ]));
    return { types: REQUESTABLE.map(id => ({ id, ...DECISION_TYPES[id] })), entities, departments };
  });

  fastify.post('/', async (request: any, reply) => {
    const user = request.user;
    const body = createSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: body.error.issues[0]?.message ?? 'Check the request.' });
    const b = body.data;
    return withTenant(user.tenant_id, async trx => {
      if (b.entity_id && !(await trx.selectFrom('tenant_entities').select('id').where('tenant_id', '=', user.tenant_id).where('id', '=', b.entity_id).executeTakeFirst())) return reply.status(400).send({ error: 'Entity not found.' });
      if (b.department_id && !(await trx.selectFrom('hr_departments').select('id').where('tenant_id', '=', user.tenant_id).where('id', '=', b.department_id).executeTakeFirst())) return reply.status(400).send({ error: 'Department not found.' });
      const rec = await GovernanceService.recordDecision(trx, user.tenant_id, {
        decisionType: b.decision_type, sourceApp: 'complyos', sourceType: 'decision_request', sourceId: randomUUID(),
        title: b.title, description: b.description ?? null, justification: b.justification,
        entityId: b.entity_id ?? null, departmentId: b.department_id ?? null,
        amount: b.amount ?? null, currency: b.amount != null ? (b.currency ?? 'TZS') : null,
        counterparty: b.counterparty_name ? { type: 'party', name: b.counterparty_name } : null,
        requesterId: user.sub, status: 'pending', attachments: b.attachments ?? [],
      });
      const gate = await GovernanceService.gate(trx, user.tenant_id, rec.id);
      reply.status(201); return { ...rec, still_needed: gate.reasons };
    });
  });

  /** What I raised, and what is waiting for my signature. */
  fastify.get('/', async (request: any) => {
    const user = request.user;
    return withTenant(user.tenant_id, async trx => {
      const mine = await trx.selectFrom('gov_decisions').select(['id', 'decision_number', 'decision_type', 'title', 'amount', 'currency', 'status', 'conformance', 'requested_at', 'decided_at'])
        .where('tenant_id', '=', user.tenant_id).where('requester_id', '=', user.sub).where('source_type', '=', 'decision_request')
        .orderBy('requested_at', 'desc').limit(100).execute();
      // Pending decisions of any kind where I could sign an unmet step.
      const pending = await trx.selectFrom('gov_decisions as d').leftJoin('users as u', 'u.id', 'd.requester_id')
        .select(['d.id', 'd.decision_number', 'd.decision_type', 'd.title', 'd.amount', 'd.currency', 'd.requested_at', 'd.requester_id', 'u.name as requester_name', 'd.source_app'])
        .where('d.tenant_id', '=', user.tenant_id).where('d.status', '=', 'pending').where('d.rule_id', 'is not', null)
        .where(eb => eb.or([eb('d.requester_id', 'is', null), eb('d.requester_id', '!=', user.sub)]))
        .orderBy('d.requested_at', 'desc').limit(200).execute();
      const awaiting = [];
      for (const p of pending) {
        const steps = await GovernanceService.signableSteps(trx, user.tenant_id, p.id, user.sub);
        if (!steps.length) continue;
        const signed = await trx.selectFrom('gov_decision_approvals').select('id').where('decision_id', '=', p.id).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).executeTakeFirst();
        if (!signed) awaiting.push({ ...p, amount: p.amount === null ? null : Number(p.amount), can_sign: steps });
      }
      return { mine: mine.map(m => ({ ...m, amount: m.amount === null ? null : Number(m.amount) })), awaiting };
    });
  });

  /** Readable by the person who raised it and by anyone the matrix names for it. */
  fastify.get('/:id', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid request.' });
    return withTenant(user.tenant_id, async trx => {
      const d = await trx.selectFrom('gov_decisions as d').leftJoin('users as u', 'u.id', 'd.requester_id')
        .leftJoin('tenant_entities as e', 'e.id', 'd.entity_id').leftJoin('hr_departments as dp', 'dp.id', 'd.department_id')
        .selectAll('d').select(['u.name as requester_name', 'e.legal_name as entity_name', 'dp.name as department_name'])
        .where('d.tenant_id', '=', user.tenant_id).where('d.id', '=', request.params.id).executeTakeFirst();
      if (!d) return reply.status(404).send({ error: 'Not found.' });
      const can_sign = d.status === 'pending' ? await GovernanceService.signableSteps(trx, user.tenant_id, d.id, user.sub) : [];
      if (d.requester_id !== user.sub && !can_sign.length) {
        // Someone who already signed it may still look at it.
        const signed = await trx.selectFrom('gov_decision_approvals').select('id').where('decision_id', '=', d.id).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).executeTakeFirst();
        if (!signed) return reply.status(404).send({ error: 'Not found.' });
      }
      const [approvals, deviations] = await Promise.all([
        trx.selectFrom('gov_decision_approvals').selectAll().where('tenant_id', '=', user.tenant_id).where('decision_id', '=', d.id).orderBy('decided_at').execute(),
        trx.selectFrom('gov_deviations').select(['id', 'code', 'severity', 'summary', 'status']).where('tenant_id', '=', user.tenant_id).where('decision_id', '=', d.id).execute(),
      ]);
      const gate = d.status === 'pending' ? await GovernanceService.gate(trx, user.tenant_id, d.id) : null;
      // Who can sign each remaining step, so the requester knows whom to chase.
      const { ctx } = await GovernanceService.context(trx, user.tenant_id, d.id);
      let steps: { label: string; signers: { id: string; name: string }[] }[] = [];
      if (ctx.rule && d.status === 'pending') {
        const staff = await trx.selectFrom('users').select(['id', 'name']).where('tenant_id', '=', user.tenant_id).where('active', '=', true).where('role', '!=', 'CUSTOMER').execute();
        const profiles = await approverProfiles(trx, user.tenant_id, staff.map(s => s.id));
        const ancestors = (await entityAncestry(trx, user.tenant_id))(d.entity_id);
        steps = effectiveSteps(ctx).map(s => ({ label: s.step.label, signers: staff.filter(u => u.id !== d.requester_id && qualifies(s.step, profiles.get(u.id), d.entity_id, ancestors, ctx.rootEntityIds)).slice(0, 10) }));
      }
      return { ...d, amount: d.amount === null ? null : Number(d.amount), approvals, deviations, can_sign, still_needed: gate?.reasons ?? [], steps };
    });
  });

  for (const action of ['approve', 'reject'] as const) {
    fastify.post(`/:id/${action}`, async (request: any, reply) => {
      const user = request.user;
      if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid request.' });
      const body = z.object({ comment: z.string().trim().max(2000).optional() }).safeParse(request.body ?? {});
      if (!body.success) return reply.status(400).send({ error: 'Keep the comment under 2,000 characters.' });
      if (action === 'reject' && !body.data.comment) return reply.status(400).send({ error: 'Say why it is rejected.' });
      return withTenant(user.tenant_id, async trx => {
        const r = await GovernanceService.decide(trx, user.tenant_id, request.params.id, user.sub, action === 'approve' ? 'approved' : 'rejected', body.data.comment ?? null);
        if ('error' in r && r.error) return reply.status(r.error).send({ error: r.message });
        return r;
      });
    });
  }

  /** The requester withdraws a request that hasn't been decided. */
  fastify.post('/:id/withdraw', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid request.' });
    return withTenant(user.tenant_id, async trx => {
      const row = await trx.updateTable('gov_decisions').set({ status: 'cancelled', updated_at: new Date() })
        .where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).where('requester_id', '=', user.sub)
        .where('source_type', '=', 'decision_request').where('status', '=', 'pending').returning('id').executeTakeFirst();
      if (!row) return reply.status(409).send({ error: 'Only your own undecided request can be withdrawn.' });
      await GovernanceService.evaluate(trx, user.tenant_id, row.id);
      return { ok: true };
    });
  });
}
