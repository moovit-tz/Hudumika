/**
 * DPO (Data Protection Officer) admin API — PII access audit,
 * data retention policies, and the privacy manifest registry.
 *
 * All routes require ADMIN/TENANT_ADMIN role.
 * Routes gated on 'ondi.governance' are optional enrichments.
 *
 *   GET  /v1/admin/privacy/pii-access-log            — filtered PII access audit
 *   GET  /v1/admin/privacy/retention-policies        — list retention policies
 *   POST /v1/admin/privacy/retention-policies        — create/update a policy
 *   GET  /v1/admin/privacy/pii-domains               — data domain catalog
 *   GET  /v1/admin/privacy/pii-fields                — field registry for a table
 *   GET  /v1/admin/privacy/app-manifests             — OAuth app privacy manifests
 *   GET  /v1/admin/privacy/resource-scopes           — OAuth resource scope catalog
 */

import { GovernanceService } from '../services/governance/governance.service.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { db, dbPlatform } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';

const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] as const;

export async function privacyAdminRoutes(fastify: FastifyInstance) {

  // ── PII access audit ───────────────────────────────────────────────────────

  fastify.get('/admin/privacy/pii-access-log', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const user = (req as any).user;
    const parsed = z.object({
      subject_id: z.string().uuid().optional(),
      domain: z.string().max(100).optional(),
      sensitivity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
      from: z.string().max(40).refine(value => /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && Number.isFinite(Date.parse(value))).optional(),
      to: z.string().max(40).refine(value => /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && Number.isFinite(Date.parse(value))).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    }).safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid audit filters' });
    const { subject_id, domain, sensitivity, from, to, limit, offset } = parsed.data;

    const rows = await withTenant(user.tenant_id, async (trx) => {
      let q = trx.selectFrom('pii_access_log')
        .where('tenant_id', '=', user.tenant_id)
        .select(['id', 'accessor_id', 'accessor_type', 'accessor_ref', 'subject_id', 'subject_table', 'fields_accessed', 'data_domain', 'sensitivity_level', 'purpose', 'route', 'created_at'])
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset);
      if (subject_id) q = q.where('subject_id', '=', subject_id);
      if (domain) q = q.where('data_domain', '=', domain);
      if (sensitivity) q = q.where('sensitivity_level', '=', sensitivity as any);
      if (from) q = q.where('created_at', '>=', new Date(from));
      if (to) q = q.where('created_at', '<=', new Date(to));
      return q.execute();
    });

    return reply.send(rows);
  });

  // ── Data retention policies ────────────────────────────────────────────────

  fastify.get('/admin/privacy/retention-policies', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const user = (req as any).user;

    // Return both platform defaults (tenant_id IS NULL) and tenant-specific overrides.
    const [defaults, overrides] = await Promise.all([
      dbPlatform.selectFrom('data_retention_policies')
        .selectAll()
        .where('tenant_id', 'is', null)
        .execute(),
      withTenant(user.tenant_id, async (trx) =>
        trx.selectFrom('data_retention_policies')
          .selectAll()
          .where('tenant_id', '=', user.tenant_id)
          .execute(),
      ),
    ]);

    return reply.send({ platform_defaults: defaults, tenant_overrides: overrides });
  });

  fastify.post('/admin/privacy/retention-policies', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const user = (req as any).user;
    const parsed = z.object({
      table_name: z.string().regex(/^[a-z][a-z0-9_]*$/).max(63),
      data_domain: z.string().trim().min(1).max(100),
      retention_days: z.number().int().min(1).max(36500),
      action_on_expiry: z.enum(['ANONYMISE', 'PSEUDONYMISE', 'DELETE', 'ARCHIVE']),
      target_columns: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/).max(63)).max(100).optional(),
      legal_hold: z.boolean().optional(),
    }).safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid retention policy', message: parsed.error.issues.map(issue => issue.message).join('; ') });
    const body = parsed.data;

    const row = await withTenant(user.tenant_id, async (trx) => {
      const before = await trx.selectFrom('data_retention_policies').selectAll().where('tenant_id', '=', user.tenant_id)
        .where('table_name', '=', body.table_name).where('data_domain', '=', body.data_domain).executeTakeFirst();
      const saved = await trx.insertInto('data_retention_policies').values({
        tenant_id: user.tenant_id,
        table_name: body.table_name,
        data_domain: body.data_domain,
        retention_days: body.retention_days,
        action_on_expiry: body.action_on_expiry,
        target_columns: body.target_columns ?? [],
        legal_hold: body.legal_hold ?? false,
      } as any)
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'table_name', 'data_domain']).doUpdateSet({
          retention_days: body.retention_days,
          action_on_expiry: body.action_on_expiry,
          target_columns: body.target_columns ?? [],
          legal_hold: body.legal_hold ?? false,
        }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
      const shape = (r: any) => r && ({ retention_days: Number(r.retention_days), action_on_expiry: r.action_on_expiry, target_columns: r.target_columns ?? [], legal_hold: !!r.legal_hold });
      await GovernanceService.recordGovernedChange(trx, user.tenant_id, { area: 'retention', key: `${body.table_name} · ${body.data_domain}`, title: `Retention policy ${before ? 'changed' : 'added'}: ${body.data_domain}`, before: shape(before) ?? null, after: shape(body), actorId: user.sub });
      return saved;
    });

    return reply.status(201).send({ id: row.id });
  });

  // ── PII domain catalog ─────────────────────────────────────────────────────

  fastify.get('/admin/privacy/pii-domains', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const domains = await db.selectFrom('pii_data_domains').selectAll().execute();
    return reply.send(domains);
  });

  // ── PII field registry ─────────────────────────────────────────────────────

  fastify.get('/admin/privacy/pii-fields', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const { table_name, domain } = req.query as { table_name?: string; domain?: string };
    let q = db.selectFrom('pii_field_registry').selectAll();
    if (table_name) q = q.where('table_name', '=', table_name);
    if (domain) q = q.where('data_domain', '=', domain);
    return reply.send(await q.execute());
  });

  // ── App privacy manifests ──────────────────────────────────────────────────

  fastify.get('/admin/privacy/app-manifests', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const rows = await db
      .selectFrom('app_privacy_manifests as m')
      .innerJoin('ondi_oauth_clients as c', 'c.client_id', 'm.client_id')
      .select([
        'm.id', 'm.client_id', 'c.name as app_name', 'c.logo_url',
        'm.version', 'm.data_access', 'm.purposes', 'm.external_processing',
        'm.ai_processing', 'm.retention_days', 'm.deletion_supported',
        'm.is_current', 'm.published_at',
      ])
      .where('m.is_current', '=', true)
      .execute();
    return reply.send(rows);
  });

  // ── OAuth resource scope catalog ───────────────────────────────────────────

  fastify.get('/admin/privacy/resource-scopes', {
    preHandler: [fastify.authenticate, requireRole(...ADMIN_ROLES)],
  }, async (req, reply) => {
    const { domain, sensitivity } = req.query as { domain?: string; sensitivity?: string };
    let q = db.selectFrom('oauth_resource_scopes').selectAll().where('is_active', '=', true);
    if (domain) q = q.where('data_domain', '=', domain);
    if (sensitivity) q = q.where('sensitivity_level', '=', sensitivity as any);
    return reply.send(await q.execute());
  });
}
