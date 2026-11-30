import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import type { UserRole } from '@hudumika/types';
import { withTenant, type GovApproverStep } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRoleOrOrgPermission, hasOrgPermission, ORG_PERMISSIONS } from '../lib/org-rbac.js';
import { DECISION_TYPES, DECISION_TYPE_IDS, DEVIATIONS } from '../services/governance/catalog.js';
import { approverProfiles, entityAncestry, qualifies, resolveRule } from '../services/governance/authority.service.js';
import { GovernanceService } from '../services/governance/governance.service.js';
import { ProcurementAdapter } from '../services/governance/adapters/procurement.js';
import { FinanceAdapter } from '../services/governance/adapters/finance.js';
import { PeopleAdapter } from '../services/governance/adapters/people.js';
import { ProjectsAdapter } from '../services/governance/adapters/projects.js';
import { STARTER_RULES } from '../services/governance/starter-rules.js';

const MGMT_ROLES: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'];
const ADMIN_ROLES: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'];
const uuid = z.string().uuid();

const stepSchema = z.object({
  label: z.string().trim().min(1).max(80),
  roles: z.array(z.string().max(30)).max(10).optional(),
  permission: z.string().max(60).nullable().optional(),
  user_ids: z.array(uuid).max(20).optional(),
  count: z.number().int().min(1).max(10),
  scope: z.enum(['entity', 'group']).optional(),
}).refine(s => (s.roles?.length ?? 0) + (s.user_ids?.length ?? 0) + (s.permission ? 1 : 0) > 0, { message: 'Each approval step needs at least one role, permission or named person.' });
const ruleSchema = z.object({
  rule_code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9][A-Z0-9_-]*$/, 'Use capital letters, digits, - or _.'),
  name: z.string().trim().min(2).max(160),
  decision_type: z.enum(DECISION_TYPE_IDS as [string, ...string[]]),
  scope_entity_id: uuid.nullable().optional(),
  include_children: z.boolean().optional(),
  department_id: uuid.nullable().optional(),
  min_amount: z.number().nonnegative().nullable().optional(),
  max_amount: z.number().nonnegative().nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  approvers: z.array(stepSchema).min(1).max(8),
  distinct_people: z.boolean().optional(),
  reserved: z.boolean().optional(),
  process: z.object({
    tender: z.object({ min_quotes: z.number().int().min(1).max(10).optional(), lowest_or_reason: z.boolean().optional(), respect_deadline: z.boolean().optional() }).nullable().optional(),
    split_window_days: z.number().int().min(1).max(365).optional(),
    require_request_approval: z.boolean().optional(),
  }).optional(),
  notes: z.string().max(2000).nullable().optional(),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).refine(r => r.min_amount == null || r.max_amount == null || r.max_amount >= r.min_amount, { message: 'The upper amount must be at least the lower amount.', path: ['max_amount'] })
  .refine(r => !r.effective_from || !r.effective_to || r.effective_to >= r.effective_from, { message: 'The end date must be on or after the start date.', path: ['effective_to'] });

const listSchema = z.object({
  conformance: z.enum(['followed', 'deviated', 'pending', 'unverified', 'not_governed']).optional(),
  decision_type: z.string().max(40).optional(),
  entity_id: uuid.optional(),
  department_id: uuid.optional(),
  source_app: z.string().max(40).optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  open_only: z.coerce.boolean().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
const resolveSchema = z.object({
  status: z.enum(['explained', 'accepted_exception', 'false_positive', 'remediated', 'open']),
  resolution: z.string().trim().max(2000).optional(),
  exception_expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).refine(r => r.status === 'open' || (r.resolution && r.resolution.length >= 5), { message: 'Explain the decision in a sentence or two.', path: ['resolution'] })
  .refine(r => r.status !== 'accepted_exception' || !!r.exception_expires_at, { message: 'An accepted exception needs an expiry date.', path: ['exception_expires_at'] });

const toNum = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Which entities this person may see in the register. null = everything
 * (admins, managers, and holders of an unscoped governance.view grant);
 * otherwise the entities their scoped grants cover plus all descendants.
 */
async function visibleEntities(tenantId: string, user: { sub: string; role: UserRole }): Promise<Set<string> | null> {
  if (MGMT_ROLES.includes(user.role)) return null;
  return withTenant(tenantId, async trx => {
    const profile = (await approverProfiles(trx, tenantId, [user.sub])).get(user.sub);
    const grants = profile?.permissions.filter(p => p.permission === ORG_PERMISSIONS.GOVERNANCE_VIEW) ?? [];
    if (grants.some(g => !g.scopeEntityId)) return null;
    const all = await trx.selectFrom('tenant_entities').select(['id', 'parent_entity_id']).where('tenant_id', '=', tenantId).execute();
    const allowed = new Set(grants.map(g => g.scopeEntityId!));
    let grew = true;
    while (grew) { grew = false; for (const e of all) if (e.parent_entity_id && allowed.has(e.parent_entity_id) && !allowed.has(e.id)) { allowed.add(e.id); grew = true; } }
    return allowed;
  });
}
async function can(user: { tenant_id: string; sub: string; role: UserRole }, permission: (typeof ORG_PERMISSIONS)[keyof typeof ORG_PERMISSIONS]) {
  return ADMIN_ROLES.includes(user.role) || hasOrgPermission(user.tenant_id, user.sub, permission);
}

export async function governanceRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('complyos'));
  fastify.addHook('preHandler', requireRoleOrOrgPermission(ORG_PERMISSIONS.GOVERNANCE_VIEW, ...MGMT_ROLES));

  // ── Reference data ──
  fastify.get('/meta', async (request: any) => {
    const { tenant_id: tenantId } = request.user;
    const [entities, departments] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('tenant_entities').select(['id', 'legal_name', 'short_name', 'entity_type', 'parent_entity_id', 'country_code', 'currency', 'region', 'status'])
        .where('tenant_id', '=', tenantId).orderBy('legal_name').execute(),
      trx.selectFrom('hr_departments').select(['id', 'name', 'entity_id', 'status']).where('tenant_id', '=', tenantId).orderBy('name').execute(),
    ]));
    return {
      decision_types: Object.entries(DECISION_TYPES).map(([id, v]) => ({ id, ...v })),
      deviations: Object.entries(DEVIATIONS).map(([code, v]) => ({ code, ...v })),
      entities, departments,
      can: {
        manage_rules: await can(request.user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE),
        approve: await can(request.user, ORG_PERMISSIONS.GOVERNANCE_APPROVE),
        resolve: await can(request.user, ORG_PERMISSIONS.GOVERNANCE_RESOLVE),
      },
    };
  });

  // ── Authority matrix ──
  fastify.get('/rules', async (request: any) => {
    const { tenant_id: tenantId } = request.user;
    return withTenant(tenantId, trx => trx.selectFrom('gov_authority_rules as r')
      .leftJoin('users as c', 'c.id', 'r.created_by').leftJoin('users as a', 'a.id', 'r.activated_by')
      .selectAll('r').select(['c.name as created_by_name', 'a.name as activated_by_name'])
      .where('r.tenant_id', '=', tenantId).orderBy('r.decision_type').orderBy('r.min_amount').orderBy('r.rule_code').orderBy('r.version', 'desc').execute());
  });

  fastify.post('/rules', async (request: any, reply) => {
    const user = request.user;
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can draft rules.' });
    const body = ruleSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: body.error.issues[0]?.message ?? 'Check the rule.', details: body.error.issues });
    const r = body.data;
    return withTenant(user.tenant_id, async trx => {
      const taken = await trx.selectFrom('gov_authority_rules').select('id').where('tenant_id', '=', user.tenant_id).where('rule_code', '=', r.rule_code).executeTakeFirst();
      if (taken) return reply.status(409).send({ error: `Rule ${r.rule_code} already exists. Start a new version of it instead.` });
      const row = await trx.insertInto('gov_authority_rules').values({
        tenant_id: user.tenant_id, rule_code: r.rule_code, version: 1, name: r.name, decision_type: r.decision_type,
        scope_entity_id: r.scope_entity_id ?? null, include_children: r.include_children ?? true, department_id: r.department_id ?? null,
        min_amount: r.min_amount ?? null, max_amount: r.max_amount ?? null, currency: r.currency ?? 'TZS',
        approvers: JSON.stringify(r.approvers) as any, distinct_people: r.distinct_people ?? true, reserved: r.reserved ?? false,
        process: JSON.stringify(r.process ?? {}) as any, notes: r.notes ?? null,
        effective_from: r.effective_from ?? null, effective_to: r.effective_to ?? null, status: 'draft', created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
      reply.status(201); return row;
    });
  });

  fastify.patch('/rules/:id', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can edit rules.' });
    const body = ruleSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: body.error.issues[0]?.message ?? 'Check the rule.', details: body.error.issues });
    const r = body.data;
    return withTenant(user.tenant_id, async trx => {
      const rule = await trx.selectFrom('gov_authority_rules').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).forUpdate().executeTakeFirst();
      if (!rule) return reply.status(404).send({ error: 'Rule not found.' });
      if (rule.status !== 'draft') return reply.status(409).send({ error: 'Only a draft can be edited. Start a new version to change an active rule.' });
      if (r.rule_code !== rule.rule_code) return reply.status(400).send({ error: 'A rule code cannot change once created.' });
      const row = await trx.updateTable('gov_authority_rules').set({
        name: r.name, decision_type: r.decision_type, scope_entity_id: r.scope_entity_id ?? null, include_children: r.include_children ?? true,
        department_id: r.department_id ?? null, min_amount: r.min_amount ?? null, max_amount: r.max_amount ?? null, currency: r.currency ?? 'TZS',
        approvers: JSON.stringify(r.approvers) as any, distinct_people: r.distinct_people ?? true, reserved: r.reserved ?? false,
        process: JSON.stringify(r.process ?? {}) as any, notes: r.notes ?? null,
        effective_from: r.effective_from ?? null, effective_to: r.effective_to ?? null, updated_at: new Date(),
      }).where('id', '=', rule.id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      return row;
    });
  });

  fastify.post('/rules/:id/new-version', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can change rules.' });
    return withTenant(user.tenant_id, async trx => {
      const rule = await trx.selectFrom('gov_authority_rules').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).executeTakeFirst();
      if (!rule) return reply.status(404).send({ error: 'Rule not found.' });
      const open = await trx.selectFrom('gov_authority_rules').select('id').where('tenant_id', '=', user.tenant_id).where('rule_code', '=', rule.rule_code).where('status', 'in', ['draft', 'pending_approval']).executeTakeFirst();
      if (open) return reply.status(409).send({ error: `${rule.rule_code} already has a version waiting. Finish or delete that one first.`, id: open.id });
      const top = await trx.selectFrom('gov_authority_rules').select(sql<number>`MAX(version)`.as('v')).where('tenant_id', '=', user.tenant_id).where('rule_code', '=', rule.rule_code).executeTakeFirst();
      const { id: _id, created_at: _c, updated_at: _u, activated_at: _a, activated_by: _b, ...copy } = rule as any;
      const row = await trx.insertInto('gov_authority_rules').values({
        ...copy, version: Number(top?.v ?? rule.version) + 1, status: 'draft', created_by: user.sub,
        approvers: JSON.stringify(rule.approvers) as any, process: JSON.stringify(rule.process) as any,
      }).returningAll().executeTakeFirstOrThrow();
      reply.status(201); return row;
    });
  });

  fastify.delete('/rules/:id', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can delete drafts.' });
    return withTenant(user.tenant_id, async trx => {
      const del = await trx.deleteFrom('gov_authority_rules').where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).where('status', '=', 'draft').executeTakeFirst();
      if (!Number(del.numDeletedRows)) return reply.status(409).send({ error: 'Only a draft can be deleted. Retire an active rule instead.' });
      return { ok: true };
    });
  });

  fastify.post('/rules/:id/submit', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can submit rules.' });
    return withTenant(user.tenant_id, async trx => {
      const row = await trx.updateTable('gov_authority_rules').set({ status: 'pending_approval', updated_at: new Date() })
        .where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).where('status', '=', 'draft').returningAll().executeTakeFirst();
      if (!row) return reply.status(409).send({ error: 'Only a draft can be submitted for approval.' });
      return row;
    });
  });

  /**
   * Activating a rule is itself a governed policy change: it is logged with
   * before/after values and recorded as a policy_change decision, so a
   * person activating their own draft shows up as self-approval.
   */
  fastify.post('/rules/:id/activate', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_APPROVE))) return reply.status(403).send({ error: 'Only an approver can activate a rule.' });
    const result = await withTenant(user.tenant_id, async trx => {
      const rule = await trx.selectFrom('gov_authority_rules').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).forUpdate().executeTakeFirst();
      if (!rule) return { error: 404 as const };
      if (rule.status !== 'pending_approval') return { error: 409 as const };
      const previous = await trx.selectFrom('gov_authority_rules').selectAll().where('tenant_id', '=', user.tenant_id).where('rule_code', '=', rule.rule_code).where('status', '=', 'active').execute();
      if (previous.length) await trx.updateTable('gov_authority_rules').set({ status: 'retired', updated_at: new Date() }).where('id', 'in', previous.map(p => p.id)).where('tenant_id', '=', user.tenant_id).execute();
      const now = new Date();
      const active = await trx.updateTable('gov_authority_rules').set({ status: 'active', activated_by: user.sub, activated_at: now, updated_at: now, effective_from: rule.effective_from ?? now.toISOString().slice(0, 10) })
        .where('id', '=', rule.id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      const decision = await GovernanceService.recordDecision(trx, user.tenant_id, {
        decisionType: 'policy_change', sourceApp: 'complyos', sourceType: 'authority_rule', sourceId: rule.id,
        sourceRef: `${rule.rule_code} v${rule.version}`, title: `Authority rule ${rule.rule_code} v${rule.version} activated · ${rule.name}`,
        entityId: rule.scope_entity_id, departmentId: rule.department_id, requesterId: rule.created_by,
        status: 'executed', executedAt: now, decidedAt: now,
      }, [{ userId: user.sub, decision: 'approved', decidedAt: now, stepLabel: 'Activation' }]);
      const strip = (r: any) => r && ({ name: r.name, scope_entity_id: r.scope_entity_id, department_id: r.department_id, min_amount: toNum(r.min_amount), max_amount: toNum(r.max_amount), currency: r.currency, approvers: r.approvers, distinct_people: r.distinct_people, reserved: r.reserved, process: r.process, version: r.version });
      await GovernanceService.recordPolicyChange(trx, user.tenant_id, {
        area: 'authority_matrix', key: rule.rule_code, before: strip(previous[0]) ?? null, after: strip(active),
        changedBy: user.sub, entityId: rule.scope_entity_id, approvalDecisionId: decision.id,
      });
      return { rule: active };
    });
    if ('error' in result) return result.error === 404 ? reply.status(404).send({ error: 'Rule not found.' }) : reply.status(409).send({ error: 'Submit the draft for approval before activating it.' });
    // Re-check existing decisions of this kind against the new rule, after the response.
    setImmediate(() => { GovernanceService.reevaluateAll(user.tenant_id, { decisionType: result.rule.decision_type }).catch(err => fastify.log.error({ err }, 'governance re-evaluation failed')); });
    return result.rule;
  });

  fastify.post('/rules/:id/retire', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid rule.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_APPROVE))) return reply.status(403).send({ error: 'Only an approver can retire a rule.' });
    const row = await withTenant(user.tenant_id, async trx => {
      const r = await trx.updateTable('gov_authority_rules').set({ status: 'retired', updated_at: new Date() })
        .where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).where('status', '=', 'active').returningAll().executeTakeFirst();
      if (r) await GovernanceService.recordPolicyChange(trx, user.tenant_id, { area: 'authority_matrix', key: r.rule_code, before: { status: 'active', version: r.version }, after: { status: 'retired', version: r.version }, changedBy: user.sub, entityId: r.scope_entity_id });
      return r;
    });
    if (!row) return reply.status(409).send({ error: 'Only an active rule can be retired.' });
    setImmediate(() => { GovernanceService.reevaluateAll(user.tenant_id, { decisionType: row.decision_type }).catch(err => fastify.log.error({ err }, 'governance re-evaluation failed')); });
    return row;
  });

  /** "Who must approve TZS 7M of purchasing for this entity?" — the rule, its steps, and the people who can sign each one. */
  fastify.post('/rules/simulate', async (request: any, reply) => {
    const body = z.object({ decision_type: z.string().max(40), entity_id: uuid.nullable().optional(), department_id: uuid.nullable().optional(), amount: z.number().nonnegative().nullable().optional(), currency: z.string().length(3).optional() }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Choose a decision type and amount.' });
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const b = body.data;
      const res = await resolveRule(trx, tenantId, { decisionType: b.decision_type, entityId: b.entity_id ?? null, departmentId: b.department_id ?? null, amount: b.amount ?? null, currency: b.currency ?? 'TZS' });
      if (!res.rule) return { rule: null, reason: res.reason, steps: [] };
      const users = await trx.selectFrom('users').select(['id', 'name', 'role']).where('tenant_id', '=', tenantId).where('role', 'not in', ['CUSTOMER']).where('active', '=', true).execute();
      const profiles = await approverProfiles(trx, tenantId, users.map(u => u.id));
      const ancestors = (await entityAncestry(trx, tenantId))(b.entity_id ?? null);
      const roots = new Set((await trx.selectFrom('tenant_entities').select('id').where('tenant_id', '=', tenantId).where('parent_entity_id', 'is', null).execute()).map(r => r.id));
      const steps = [res.rule, ...res.reserved].flatMap(r => (r.approvers as GovApproverStep[]).map(step => ({
        rule: `${r.rule_code} v${r.version}`, reserved_from_group: r !== res.rule, ...step,
        eligible: users.filter(u => qualifies(step, profiles.get(u.id), b.entity_id ?? null, ancestors, roots)).map(u => ({ id: u.id, name: u.name, role: u.role })),
      })));
      return { rule: res.rule, reserved: res.reserved.map(r => `${r.rule_code} v${r.version}`), steps };
    });
  });

  /** Inserts the illustrative starter rules as drafts — nothing applies until someone activates them. */
  fastify.post('/rules/starter', async (request: any, reply) => {
    const user = request.user;
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RULES_MANAGE))) return reply.status(403).send({ error: 'Only people who manage the authority matrix can add rules.' });
    return withTenant(user.tenant_id, async trx => {
      const existing = new Set((await trx.selectFrom('gov_authority_rules').select('rule_code').where('tenant_id', '=', user.tenant_id).execute()).map(r => r.rule_code));
      const added: string[] = [];
      for (const r of STARTER_RULES) {
        if (existing.has(r.rule_code)) continue;
        await trx.insertInto('gov_authority_rules').values({
          tenant_id: user.tenant_id, rule_code: r.rule_code, version: 1, name: r.name, decision_type: r.decision_type,
          min_amount: r.min_amount ?? null, max_amount: r.max_amount ?? null, currency: 'TZS',
          approvers: JSON.stringify(r.approvers) as any, distinct_people: true, reserved: !!r.reserved,
          process: JSON.stringify(r.process ?? {}) as any, notes: r.notes, status: 'draft', created_by: user.sub,
        }).execute();
        added.push(r.rule_code);
      }
      reply.status(201); return { added };
    });
  });

  // ── Decision register ──
  fastify.get('/decisions', async (request: any, reply) => {
    const parsed = listSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ error: 'Check the filters.' });
    const f = parsed.data;
    const tenantId = request.user.tenant_id;
    const scope = await visibleEntities(tenantId, request.user);
    return withTenant(tenantId, async trx => {
      let q = trx.selectFrom('gov_decisions as d')
        .leftJoin('users as u', 'u.id', 'd.requester_id')
        .leftJoin('tenant_entities as e', 'e.id', 'd.entity_id')
        .leftJoin('hr_departments as dp', 'dp.id', 'd.department_id')
        .where('d.tenant_id', '=', tenantId);
      if (scope) q = scope.size ? q.where('d.entity_id', 'in', [...scope]) : q.where(sql<boolean>`false`);
      if (f.conformance) q = q.where('d.conformance', '=', f.conformance);
      if (f.decision_type) q = q.where('d.decision_type', '=', f.decision_type);
      if (f.entity_id) q = q.where('d.entity_id', '=', f.entity_id);
      if (f.department_id) q = q.where('d.department_id', '=', f.department_id);
      if (f.source_app) q = q.where('d.source_app', '=', f.source_app);
      if (f.from) q = q.where('d.requested_at', '>=', new Date(`${f.from}T00:00:00`));
      if (f.to) q = q.where('d.requested_at', '<=', new Date(`${f.to}T23:59:59`));
      if (f.q) { const like = `%${f.q.replace(/[%_]/g, '\\$&')}%`; q = q.where(eb => eb.or([eb('d.title', 'ilike', like), eb('d.source_ref', 'ilike', like), eb('d.decision_number', 'ilike', like), eb('d.counterparty_name', 'ilike', like)])); }
      if (f.severity || f.open_only) {
        q = q.where(eb => eb.exists(eb.selectFrom('gov_deviations as v').select('v.id').whereRef('v.decision_id', '=', 'd.id')
          .$if(!!f.severity, qq => qq.where('v.severity', '=', f.severity!)).$if(!!f.open_only, qq => qq.where('v.status', '=', 'open'))));
      }
      const total = await q.select(eb => eb.fn.countAll<number>().as('n')).executeTakeFirst();
      const rows = await q.select([
        'd.id', 'd.decision_number', 'd.decision_type', 'd.source_app', 'd.source_type', 'd.source_id', 'd.source_ref', 'd.title',
        'd.amount', 'd.currency', 'd.counterparty_name', 'd.counterparty_id', 'd.status', 'd.conformance', 'd.rule_code', 'd.rule_version',
        'd.requested_at', 'd.executed_at', 'd.reconstructed', 'd.entity_id', 'd.department_id', 'd.requester_id',
        'u.name as requester_name', 'e.legal_name as entity_name', 'dp.name as department_name',
        sql<number>`(SELECT COUNT(*) FROM gov_deviations v WHERE v.decision_id = d.id AND v.status = 'open')`.as('open_deviations'),
        sql<string | null>`(SELECT v.severity FROM gov_deviations v WHERE v.decision_id = d.id AND v.status = 'open' ORDER BY CASE v.severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC LIMIT 1)`.as('top_severity'),
      ]).orderBy('d.requested_at', 'desc').limit(f.limit).offset(f.offset).execute();
      return { total: Number(total?.n ?? 0), rows: rows.map(r => ({ ...r, amount: toNum(r.amount), open_deviations: Number(r.open_deviations) })) };
    });
  });

  /** The register as CSV (same filters as the list, up to 5,000 rows) for audit packs. */
  fastify.get('/decisions.csv', async (request: any, reply) => {
    const parsed = listSchema.safeParse({ ...request.query, limit: 500, offset: 0 });
    if (!parsed.success) return reply.status(400).send({ error: 'Check the filters.' });
    const f = parsed.data;
    const tenantId = request.user.tenant_id;
    const scope = await visibleEntities(tenantId, request.user);
    const rows = await withTenant(tenantId, async trx => {
      let q = trx.selectFrom('gov_decisions as d').leftJoin('users as u', 'u.id', 'd.requester_id').leftJoin('tenant_entities as e', 'e.id', 'd.entity_id').where('d.tenant_id', '=', tenantId);
      if (scope) q = scope.size ? q.where('d.entity_id', 'in', [...scope]) : q.where(sql<boolean>`false`);
      if (f.conformance) q = q.where('d.conformance', '=', f.conformance);
      if (f.decision_type) q = q.where('d.decision_type', '=', f.decision_type);
      if (f.entity_id) q = q.where('d.entity_id', '=', f.entity_id);
      if (f.from) q = q.where('d.requested_at', '>=', new Date(`${f.from}T00:00:00`));
      if (f.to) q = q.where('d.requested_at', '<=', new Date(`${f.to}T23:59:59`));
      return q.select(['d.decision_number', 'd.decision_type', 'd.source_app', 'd.source_ref', 'd.title', 'd.amount', 'd.currency', 'd.counterparty_name', 'u.name as requester', 'e.legal_name as entity', 'd.status', 'd.conformance', 'd.rule_code', 'd.rule_version', 'd.requested_at', 'd.executed_at', 'd.reconstructed',
        sql<string>`(SELECT string_agg(v.code || ' (' || v.status || ')', '; ') FROM gov_deviations v WHERE v.decision_id = d.id)`.as('deviations'),
        sql<string>`(SELECT string_agg(COALESCE(a.user_name, '?') || ' ' || a.decision, '; ' ORDER BY a.decided_at) FROM gov_decision_approvals a WHERE a.decision_id = d.id)`.as('approvals'),
      ]).orderBy('d.requested_at', 'desc').limit(5000).execute();
    });
    const cols = ['decision_number', 'decision_type', 'source_app', 'source_ref', 'title', 'amount', 'currency', 'counterparty_name', 'requester', 'entity', 'status', 'conformance', 'rule_code', 'rule_version', 'requested_at', 'executed_at', 'reconstructed', 'deviations', 'approvals'] as const;
    const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v); const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
    const csv = [cols.join(','), ...rows.map(r => cols.map(c => cell((r as any)[c])).join(','))].join('\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="decision-register-${new Date().toISOString().slice(0, 10)}.csv"`);
    return csv;
  });

  fastify.get('/decisions/:id', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid decision.' });
    const tenantId = request.user.tenant_id;
    const scope = await visibleEntities(tenantId, request.user);
    return withTenant(tenantId, async trx => {
      const d = await trx.selectFrom('gov_decisions as d').leftJoin('users as u', 'u.id', 'd.requester_id')
        .leftJoin('tenant_entities as e', 'e.id', 'd.entity_id').leftJoin('hr_departments as dp', 'dp.id', 'd.department_id')
        .selectAll('d').select(['u.name as requester_name', 'e.legal_name as entity_name', 'dp.name as department_name'])
        .where('d.tenant_id', '=', tenantId).where('d.id', '=', request.params.id).executeTakeFirst();
      if (!d || (scope && (!d.entity_id || !scope.has(d.entity_id)))) return reply.status(404).send({ error: 'Decision not found.' });
      const [approvals, deviations, rule, changes] = await Promise.all([
        trx.selectFrom('gov_decision_approvals').selectAll().where('tenant_id', '=', tenantId).where('decision_id', '=', d.id).orderBy('decided_at').execute(),
        trx.selectFrom('gov_deviations as v').leftJoin('users as r', 'r.id', 'v.resolved_by').selectAll('v').select('r.name as resolved_by_name')
          .where('v.tenant_id', '=', tenantId).where('v.decision_id', '=', d.id).orderBy('v.created_at').execute(),
        d.rule_id ? trx.selectFrom('gov_authority_rules').selectAll().where('tenant_id', '=', tenantId).where('id', '=', d.rule_id).executeTakeFirst() : null,
        trx.selectFrom('gov_policy_changes').selectAll().where('tenant_id', '=', tenantId).where('approval_decision_id', '=', d.id).execute(),
      ]);
      // What the viewer can do here, and what still stands between this decision and going ahead.
      const can_sign = d.status === 'pending' ? await GovernanceService.signableSteps(trx, tenantId, d.id, request.user.sub) : [];
      const gate = d.status === 'pending' ? await GovernanceService.gate(trx, tenantId, d.id) : null;
      return { ...d, amount: toNum(d.amount), approvals, deviations, rule: rule ?? null, policy_changes: changes, can_sign, still_needed: gate?.reasons ?? [] };
    });
  });

  fastify.post('/decisions/:id/reevaluate', async (request: any, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid decision.' });
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const d = await trx.selectFrom('gov_decisions').select('id').where('tenant_id', '=', tenantId).where('id', '=', request.params.id).executeTakeFirst();
      if (!d) return reply.status(404).send({ error: 'Decision not found.' });
      return GovernanceService.evaluate(trx, tenantId, d.id);
    });
  });

  /** An approver named by the authority matrix signs or rejects a pending decision. */
  for (const action of ['approve', 'reject'] as const) {
    fastify.post(`/decisions/:id/${action}`, async (request: any, reply) => {
      const user = request.user;
      if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid decision.' });
      const body = z.object({ comment: z.string().trim().max(2000).optional() }).safeParse(request.body ?? {});
      if (!body.success) return reply.status(400).send({ error: 'Keep the comment under 2,000 characters.' });
      if (action === 'reject' && !body.data.comment) return reply.status(400).send({ error: 'Say why it is rejected.' });
      const scope = await visibleEntities(user.tenant_id, user);
      return withTenant(user.tenant_id, async trx => {
        const d = await trx.selectFrom('gov_decisions').select(['id', 'entity_id']).where('tenant_id', '=', user.tenant_id).where('id', '=', request.params.id).executeTakeFirst();
        if (!d || (scope && (!d.entity_id || !scope.has(d.entity_id)))) return reply.status(404).send({ error: 'Decision not found.' });
        const r = await GovernanceService.decide(trx, user.tenant_id, d.id, user.sub, action === 'approve' ? 'approved' : 'rejected', body.data.comment ?? null);
        if ('error' in r && r.error) return reply.status(r.error).send({ error: r.message });
        return r;
      });
    });
  }

  fastify.post('/deviations/:id/resolve', async (request: any, reply) => {
    const user = request.user;
    if (!uuid.safeParse(request.params.id).success) return reply.status(400).send({ error: 'Invalid deviation.' });
    if (!(await can(user, ORG_PERMISSIONS.GOVERNANCE_RESOLVE))) return reply.status(403).send({ error: 'Only people who resolve deviations can do this.' });
    const body = resolveSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: body.error.issues[0]?.message ?? 'Check the resolution.' });
    return withTenant(user.tenant_id, async trx => {
      const v = await trx.selectFrom('gov_deviations as v').innerJoin('gov_decisions as d', 'd.id', 'v.decision_id')
        .select(['v.id', 'd.requester_id']).where('v.tenant_id', '=', user.tenant_id).where('v.id', '=', request.params.id).executeTakeFirst();
      if (!v) return reply.status(404).send({ error: 'Deviation not found.' });
      if (v.requester_id === user.sub && body.data.status !== 'open') return reply.status(403).send({ error: 'You raised this decision, so someone else must resolve its deviations.' });
      const reopen = body.data.status === 'open';
      return trx.updateTable('gov_deviations').set({
        status: body.data.status, resolution: reopen ? null : body.data.resolution ?? null,
        exception_expires_at: body.data.status === 'accepted_exception' ? body.data.exception_expires_at ?? null : null,
        resolved_by: reopen ? null : user.sub, resolved_at: reopen ? null : new Date(), updated_at: new Date(),
      }).where('id', '=', v.id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirst();
    });
  });

  /** Rebuilds the register from records already in the system. Safe to run again. */
  fastify.post('/backfill', async (request: any, reply) => {
    const user = request.user;
    if (!ADMIN_ROLES.includes(user.role)) return reply.status(403).send({ error: 'Only an administrator can rebuild the register.' });
    const procurement = await ProcurementAdapter.backfill(user.tenant_id);
    const finance = await FinanceAdapter.backfill(user.tenant_id);
    const people = await PeopleAdapter.backfill(user.tenant_id);
    const projects = await ProjectsAdapter.backfill(user.tenant_id);
    return { procurement, finance, people, projects };
  });

  // ── Summary and policy changes ──
  fastify.get('/summary', async (request: any) => {
    const tenantId = request.user.tenant_id;
    const scope = await visibleEntities(tenantId, request.user);
    return withTenant(tenantId, async trx => {
      const base = () => {
        let q = trx.selectFrom('gov_decisions as d').where('d.tenant_id', '=', tenantId);
        if (scope) q = scope.size ? q.where('d.entity_id', 'in', [...scope]) : q.where(sql<boolean>`false`);
        return q;
      };
      const [byConformance, byType, bySeverity, rules, byEntity] = await Promise.all([
        base().select(['d.conformance', sql<number>`COUNT(*)`.as('n')]).groupBy('d.conformance').execute(),
        base().select(['d.decision_type', 'd.conformance', sql<number>`COUNT(*)`.as('n'), sql<number>`COALESCE(SUM(d.amount), 0)`.as('amount')]).groupBy(['d.decision_type', 'd.conformance']).execute(),
        base().innerJoin('gov_deviations as v', 'v.decision_id', 'd.id').where('v.status', '=', 'open').select(['v.severity', sql<number>`COUNT(*)`.as('n')]).groupBy('v.severity').execute(),
        trx.selectFrom('gov_authority_rules').select(['status', sql<number>`COUNT(*)`.as('n')]).where('tenant_id', '=', tenantId).groupBy('status').execute(),
        base().leftJoin('tenant_entities as e', 'e.id', 'd.entity_id')
          .select(['d.entity_id', 'e.legal_name as entity_name', 'd.conformance', sql<number>`COUNT(*)`.as('n')])
          .groupBy(['d.entity_id', 'e.legal_name', 'd.conformance']).execute(),
      ]);
      const n = (rows: { n: number }[]) => rows.map(r => ({ ...r, n: Number(r.n) }));
      return { by_conformance: n(byConformance), by_type: byType.map(r => ({ ...r, n: Number(r.n), amount: Number(r.amount) })), open_by_severity: n(bySeverity), rules: n(rules), by_entity: n(byEntity) };
    });
  });

  fastify.get('/policy-changes', async (request: any) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, trx => trx.selectFrom('gov_policy_changes as c').leftJoin('gov_decisions as d', 'd.id', 'c.approval_decision_id')
      .selectAll('c').select(['d.decision_number', 'd.conformance'])
      .where('c.tenant_id', '=', tenantId).orderBy('c.created_at', 'desc').limit(300).execute());
  });
}
