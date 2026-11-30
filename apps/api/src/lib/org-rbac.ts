import type { FastifyRequest, FastifyReply } from 'fastify';
import type { UserRole } from '@hudumika/types';
import type { Kysely } from 'kysely';
import type { Database } from '../db/client.js';
import { withTenant, dbPlatform } from '../db/client.js';

/**
 * Ondi M5's custom-roles permission catalog — small and code-defined, not
 * admin-extensible. This is deliberately narrow: only permissions that
 * actually gate something real belong here. Adding a permission that
 * nothing checks would repeat the exact mistake org_permissions.routes.ts
 * already made — a role/permission editor writing to a table nothing
 * reads (found while researching this milestone; left alone, not fixed,
 * since rewiring ~100 existing route files' auth checks is a different,
 * much larger, unrelated project).
 *
 * Deliberately still excluded: anything that lets a holder create/delete
 * custom roles or grant/revoke role membership (POST/DELETE
 * /org/roles*, in ondi.routes.ts). Gating those with a custom-role
 * permission would let a non-admin holder mint a new role carrying any
 * permission — including that same one — and grant it to themselves or
 * anyone else, a straightforward self-escalation path. Role
 * administration stays ADMIN/TENANT_ADMIN-only; every permission below
 * only ever narrows what an *already-defined, admin-created* role can do.
 */
export const ORG_PERMISSIONS = {
  KYC_REVIEW: 'kyc.review',
  ACCESS_REQUESTS_REVIEW: 'access_requests.review',
  API_KEYS_MANAGE: 'api_keys.manage',
  ORG_CHART_MANAGE: 'org_chart.manage',
  SSO_PROVIDERS_MANAGE: 'sso_providers.manage',
  ACCESS_REVIEWS_MANAGE: 'access_reviews.manage',
  ORG_TRUST_VIEW: 'org_trust.view',
  AUTOMATION_MANAGE: 'automation.manage',
  COMPLIANCE_REVIEW: 'compliance.review',
  POLICIES_MANAGE: 'policies.manage',
  ASSETS_MANAGE: 'assets.manage',
  INTEGRATIONS_MANAGE: 'integrations.manage',
  VISITORS_MANAGE: 'visitors.manage',
  GROUPS_MANAGE: 'groups.manage',
  COMPLY_MANAGE: 'comply.manage',
  // Delegated admin roles (Workspace/Admin app) — each narrows one of that
  // app's four surfaces (Settings, Team, Billing, Reports) rather than
  // handing out the flat MGMT_ROLES gate those routes used to be all-or-
  // nothing behind. Purely additive: every existing MGMT_ROLES holder keeps
  // exactly the access they had — this only lets a TENANT_ADMIN grant ONE
  // of these four to someone who isn't already SUPER_ADMIN/ADMIN/
  // TENANT_ADMIN/MANAGER, without making them a full admin.
  SETTINGS_MANAGE: 'settings.manage',
  TEAM_MANAGE: 'team.manage',
  BILLING_MANAGE: 'billing.manage',
  REPORTS_MANAGE: 'reports.manage',
  HR_CASES_MANAGE: 'hr.cases.manage',
  HR_DOCUMENTS_MANAGE: 'hr.documents.manage',
  ORG_MODEL_MANAGE: 'org_model.manage',
  ORG_MODEL_VIEW: 'org_model.view',
  // Projects: an equipment custodian runs the register (assets, reservations,
  // issue/return, inspections, maintenance, cost rates); a portfolio manager
  // creates and edits portfolios and programs. Neither grants project access.
  PROJECT_EQUIPMENT_MANAGE: 'projects.equipment.manage',
  PROJECT_PORTFOLIOS_MANAGE: 'projects.portfolios.manage',
  // ComplyOS Governance (930). View = read the decision register; approve =
  // may be named as an approver in the authority matrix (and decide decision
  // requests); resolve = explain / accept / dismiss deviations; rules = edit
  // the authority matrix (activation is still its own approval). A grant
  // scoped to an entity (ondi_org_role_members.scope_entity_id) limits it to
  // that entity and its children.
  GOVERNANCE_VIEW: 'governance.view',
  GOVERNANCE_APPROVE: 'governance.approve',
  GOVERNANCE_RESOLVE: 'governance.resolve',
  GOVERNANCE_RULES_MANAGE: 'governance.rules.manage',
} as const;
export type OrgPermission = (typeof ORG_PERMISSIONS)[keyof typeof ORG_PERMISSIONS];

export async function hasOrgPermission(tenantId: string, userId: string, permission: OrgPermission, transaction?:Kysely<Database>): Promise<boolean> {
  const check=async (trx:Kysely<Database>) => {
    const rows = await trx.selectFrom('ondi_org_role_members as m')
      .innerJoin('ondi_org_roles as r', 'r.id', 'm.role_id')
      .select('r.permissions')
      .where('m.user_id', '=', userId).where('m.tenant_id', '=', tenantId).where('r.tenant_id', '=', tenantId)
      // A time-bound grant (migration 364) stops counting once past its
      // expiry — no cleanup job needed, this check is the enforcement.
      .where(eb => eb.or([eb('m.expires_at', 'is', null), eb('m.expires_at', '>', new Date())]))
      .execute();
    return rows.some((row) => {
      const perms = Array.isArray(row.permissions) ? row.permissions : (() => { try { return JSON.parse(row.permissions ?? '[]'); } catch { return []; } })();
      return perms.includes(permission);
    });
  };
  return transaction ? check(transaction) : withTenant(tenantId,check);
}

export async function getUserOrgPermissions(tenantId: string, userId: string): Promise<string[]> {
  return withTenant(tenantId, async (trx) => {
    const rows = await trx.selectFrom('ondi_org_role_members as m')
      .innerJoin('ondi_org_roles as r', 'r.id', 'm.role_id')
      .select('r.permissions')
      .where('m.user_id', '=', userId).where('m.tenant_id', '=', tenantId).where('r.tenant_id', '=', tenantId)
      .where(eb => eb.or([eb('m.expires_at', 'is', null), eb('m.expires_at', '>', new Date())]))
      .execute();
    const allPerms = new Set<string>();
    for (const row of rows) {
      const perms = Array.isArray(row.permissions) ? row.permissions : (() => { try { return JSON.parse(row.permissions ?? '[]'); } catch { return []; } })();
      for (const p of perms) {
        allPerms.add(p);
      }
    }
    return Array.from(allPerms);
  });
}

/** Same shape as middleware/rbac.ts's requireRole(), but also lets in
 *  anyone holding a custom role granted `permission` — additive, never a
 *  replacement for the coarse role check it's combined with. */
export function requireRoleOrOrgPermission(permission: OrgPermission, ...allowedRoles: UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user;
    if (!user) return reply.status(401).send({ error: 'Unauthorized: Authentication required' });
    if (allowedRoles.includes(user.role)) return;
    if (await hasOrgPermission(user.tenant_id, user.sub, permission)) return;
    return reply.status(403).send({ error: `Forbidden: requires one of [${allowedRoles.join(', ')}] or the "${permission}" permission.` });
  };
}

// ── Scope-aware permission check (Phase E) ──────────────────────────────────

export interface ScopeContext {
  entityId?: string;
  siteId?: string;
}

export async function hasScopedPermission(
  tenantId: string, userId: string, permission: OrgPermission,
  scope: ScopeContext, transaction?: Kysely<Database>,
): Promise<boolean> {
  const check = async (trx: Kysely<Database>) => {
    const rows = await trx.selectFrom('ondi_org_role_members as m')
      .innerJoin('ondi_org_roles as r', 'r.id', 'm.role_id')
      .select(['r.permissions', 'm.scope_entity_id', 'm.scope_site_id'])
      .where('m.user_id', '=', userId)
      .where('m.tenant_id', '=', tenantId)
      .where('r.tenant_id', '=', tenantId)
      .where(eb => eb.or([eb('m.expires_at', 'is', null), eb('m.expires_at', '>', new Date())]))
      .execute();
    return rows.some(row => {
      const perms = Array.isArray(row.permissions)
        ? row.permissions
        : (() => { try { return JSON.parse(row.permissions ?? '[]'); } catch { return []; } })();
      if (!perms.includes(permission)) return false;
      if (!row.scope_entity_id && !row.scope_site_id) return true;
      if (row.scope_site_id && scope.siteId) return row.scope_site_id === scope.siteId;
      if (row.scope_entity_id && scope.entityId) return row.scope_entity_id === scope.entityId;
      return false;
    });
  };
  return transaction ? check(transaction) : withTenant(tenantId, check);
}

export async function getUserEntityIds(tenantId: string, userId: string): Promise<string[]> {
  return withTenant(tenantId, async trx => {
    const rows = await trx.selectFrom('user_org_assignments')
      .select('entity_id')
      .where('tenant_id', '=', tenantId)
      .where('user_id', '=', userId)
      .where('entity_id', 'is not', null)
      .execute();
    return rows.map(r => r.entity_id!).filter(Boolean);
  });
}

export async function getUserSiteIds(tenantId: string, userId: string): Promise<string[]> {
  return withTenant(tenantId, async trx => {
    const rows = await trx.selectFrom('user_org_assignments')
      .select('site_id')
      .where('tenant_id', '=', tenantId)
      .where('user_id', '=', userId)
      .where('site_id', 'is not', null)
      .execute();
    return rows.map(r => r.site_id!).filter(Boolean);
  });
}

/**
 * The real outlet-scoping decision a route should enforce before returning
 * site-attributable business records (sales, shipments, etc): `null` means
 * "no restriction" (the account's tenant-wide default — either a central
 * role that is meant to see every outlet, or any account with no recorded
 * `user_org_assignments` row, which today is every account, since nothing
 * yet writes to that table). A non-null array is the exact set of site ids
 * this user may see — a route must both filter to it and reject any
 * explicitly requested site_id outside it, not just silently narrow.
 *
 * SUPER_ADMIN/ADMIN/TENANT_ADMIN are the S03 acceptance text's "central
 * owner" and always see every outlet; every other role is scoped to its
 * actual `user_org_assignments` rows once any exist for it. This is
 * additive and backward-compatible: it changes nothing for the accounts
 * that exist today (none of which have an assignment row), and only takes
 * effect once a tenant actually assigns a non-admin user to specific
 * sites — which is the real point of the feature.
 */
export async function getEffectiveSiteScope(tenantId: string, userId: string, role: UserRole): Promise<string[] | null> {
  if (['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'].includes(role)) return null;
  const siteIds = await getUserSiteIds(tenantId, userId);
  return siteIds.length > 0 ? siteIds : null;
}

// ── Platform operator impersonation audit ───────────────────────────────────

export async function logPlatformAction(
  operatorId: string, affectedTenantId: string, action: string,
  opts: { resourceType?: string; resourceId?: string; reason: string; metadata?: Record<string, unknown>; ipAddress?: string },
): Promise<void> {
  await dbPlatform.insertInto('platform_operator_audit').values({
    operator_id: operatorId,
    affected_tenant_id: affectedTenantId,
    action,
    resource_type: opts.resourceType ?? null,
    resource_id: opts.resourceId ?? null,
    reason: opts.reason,
    metadata: opts.metadata ?? {},
    ip_address: opts.ipAddress ?? null,
  }).execute();
}
