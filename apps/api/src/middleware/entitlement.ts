import type { FastifyRequest, FastifyReply } from 'fastify';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { checkAppUsageLimit, isFreeCustomsCalculatorRoute } from '../lib/usage.js';
import { isLicensedForApp } from '../lib/app-license.js';
import { businessRouteRefusal } from '../services/gulax-business.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The app/feature key checkEntitlement() resolved this request against
     *  — stashed here so index.ts's onResponse hook can increment that
     *  app's usage counter on success, without a separate route→app map. */
    meteredAppId?: string | null;
    freeCalculatorAccess?: boolean;
  }
}

/**
 * Route preHandler hook that unifies requireAppEnabled() (appGate.ts) and
 * requirePlanTier() (planGate.ts) into a single check, in this order:
 *   1. app_status       — global maintenance kill switch (503), SUPER_ADMIN bypasses.
 *   2. tenant_settings['enabled-apps'][featureKey] — per-tenant manual override,
 *      if a SuperAdmin has explicitly set one (true or false either way).
 *   3. agency-managed inheritance — see agencyManagedOnsiteGrant() below.
 *   4. package_features — otherwise, does the tenant's plan grant this feature.
 * An API-key-authenticated request (see middleware/auth.ts) carries a fixed
 * scope list on request.apiKeyScopes — that's a hard ceiling checked first,
 * regardless of the key's acting role, since scoping would be meaningless
 * if a SUPER_ADMIN-created key could bypass it.
 * Must run after fastify.authenticate (needs request.user).
 */

/**
 * AgencyHost M1: a client tenant an agency manages (an active
 * agency_managed_tenants row) is entitled to 'onsite' specifically, sourced
 * from the relationship rather than its own plan — the 'agency-managed'
 * package (see migration 243) deliberately grants nothing via
 * package_features, so this is the only thing standing between an attached
 * client and a 403. Scoped to 'onsite' only, not a generic pass-through of
 * whatever the agency's own plan grants: the relationship exists to cover
 * hosting, not to accidentally widen a client's access to every app the
 * agency happens to have.
 */
export async function agencyManagedOnsiteGrant(tenantId: string, featureKey: string): Promise<boolean> {
  if (featureKey !== 'onsite') return false;
  const managed = await dbPlatform.selectFrom('agency_managed_tenants')
    .select('id')
    .where('client_tenant_id', '=', tenantId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return !!managed;
}
/**
 * Does this tenant hold an active, purchased add-on that grants this
 * feature? (376_package_addons.sql) — a join, not two separate lookups,
 * so a deactivated add-on (package_addons.is_active=false) stops granting
 * access even if a tenant's own tenant_addons row is still 'active'.
 */
/**
 * Does this tenant hold an active ADDITIONAL product subscription (migration
 * 683 — beyond the base hudumika_business plan, which is already checked
 * via tenants.plan/package_features above) whose package grants this
 * feature key? Scoped to product_key != 'hudumika_business' so this never
 * duplicates the primary check.
 *
 * 'scheduled_cancellation' counts as entitled: cancelProductSubscription's
 * atPeriodEnd path (the default) sets that status immediately but access is
 * only supposed to end at cancel_at (current period end) — per the Oct-28
 * decisions ledger's D7 ("downgrade takes effect at period end") and the
 * master prompt's "never delete data/cut access on cancellation" rule.
 * The daily subscription-billing.job.ts sweep (step 4) flips
 * 'scheduled_cancellation' to 'cancelled' once cancel_at passes — but this
 * check does NOT rely on that job having run on schedule: the explicit
 * cancel_at comparison below is the actual enforcement, so a job outage
 * (server down, cron misconfigured) never leaves access open past the
 * period a tenant actually paid for.
 */
export async function additionalProductGrant(tenantId: string, featureKey: string): Promise<boolean> {
  const grant = await dbPlatform.selectFrom('tenant_product_subscriptions as tps')
    .innerJoin('commercial_products as cp', 'cp.id', 'tps.commercial_product_id')
    .innerJoin('package_features as pf', 'pf.package_code', 'tps.package_code')
    .select('tps.id')
    .where('tps.tenant_id', '=', tenantId)
    .where('tps.status', 'in', ['active', 'grace', 'scheduled_cancellation'])
    .where(eb => eb.or([eb('tps.cancel_at', 'is', null), eb('tps.cancel_at', '>', new Date())]))
    .where('cp.product_key', '!=', 'hudumika_business')
    .where('pf.feature_key', '=', featureKey)
    .executeTakeFirst();
  return !!grant;
}

/**
 * Does a live Gulax bundle grant this feature? Only a workspace in the billing sandbox can hold one
 * (migration 1047), and it grants the apps copied at activation, until the period paid for ends.
 */
export async function hasOfferGrant(tenantId: string, featureKey: string): Promise<boolean> {
  const r = await sql`select 1 from gulax_tenant_offer_subscriptions s join gulax_offer_sandbox_workspaces w on w.tenant_id = s.tenant_id
    where s.tenant_id = ${tenantId}::uuid and s.status in ('trial', 'active', 'grace') and (s.ends_at is null or s.ends_at > now())
      and s.price_snapshot -> 'apps' @> to_jsonb(${featureKey}::text) limit 1`.execute(dbPlatform);
  return r.rows.length > 0;
}

export async function hasActiveAddonGrant(tenantId: string, featureKey: string): Promise<boolean> {
  const grant = await dbPlatform.selectFrom('tenant_addons')
    .innerJoin('package_addons', 'package_addons.code', 'tenant_addons.addon_code')
    .select('tenant_addons.id')
    .where('tenant_addons.tenant_id', '=', tenantId)
    .where('tenant_addons.status', '=', 'active')
    .where('package_addons.feature_key', '=', featureKey)
    .where('package_addons.is_active', '=', true)
    .executeTakeFirst();
  return !!grant;
}

/**
 * The actual entitlement check for one feature key, factored out so both
 * requireEntitlement() (single key) and requireAnyEntitlement() (OR across
 * keys) share one implementation. Returns null when access is granted, or
 * the FastifyReply-shaped error to send when it isn't.
 */
async function checkEntitlement(
  request: FastifyRequest,
  featureKey: string,
  allowFreeCalculator = false,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const user = request.user!;
  // Stashed unconditionally, before any pass/fail branch below — harmless if
  // this request ultimately fails (onResponse only ever acts on a 2xx reply).
  request.meteredAppId = featureKey;

  if (request.apiKeyScopes && !request.apiKeyScopes.includes(featureKey)) {
    return { status: 403, body: { error: 'This API key is not scoped for this feature.', code: 'SCOPE_INSUFFICIENT' } };
  }

  const appStatus = await dbPlatform.selectFrom('app_status')
    .select('status')
    .where('app_id', '=', featureKey)
    .executeTakeFirst();
  if (appStatus?.status === 'maintenance' && user.role !== 'SUPER_ADMIN') {
    return { status: 503, body: { error: 'This feature is temporarily unavailable for maintenance.', code: 'MAINTENANCE' } };
  }

  // SuperAdmins administer every tenant/app regardless of plan or overrides.
  if (user.role === 'SUPER_ADMIN') return null;

  type TenantCheck =
    | { outcome: 'fail'; failure: { status: number; body: Record<string, unknown> } }
    | { outcome: 'pass' }
    | { outcome: 'continue'; plan: string };

  const tenantCheck = await withTenant(user.tenant_id, async (trx): Promise<TenantCheck> => {
    const settingsRow = await trx.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', user.tenant_id)
      .executeTakeFirst();
    const settings = settingsRow
      ? (typeof settingsRow.settings === 'string' ? JSON.parse(settingsRow.settings) : settingsRow.settings)
      : {};
    const enabledApps = settings['enabled-apps'] as Record<string, boolean> | undefined;

    if (enabledApps && enabledApps[featureKey] === false) {
      return { outcome: 'fail', failure: { status: 403, body: { error: 'This app is not enabled for your organization.' } } };
    }
    // An explicit true override grants access regardless of the tenant's package.
    if (enabledApps && enabledApps[featureKey] === true) return { outcome: 'pass' };

    const tenant = await trx.selectFrom('tenants')
      .select('plan')
      .where('id', '=', user.tenant_id)
      .executeTakeFirst();
    if (!tenant) {
      return { outcome: 'fail', failure: { status: 403, body: { error: 'Tenant not found.' } } };
    }
    return { outcome: 'continue', plan: tenant.plan };
  });

  if (tenantCheck.outcome === 'fail') return tenantCheck.failure;
  if (tenantCheck.outcome === 'pass') return checkSeatLicense(user.tenant_id, user.sub, featureKey);

  if (await agencyManagedOnsiteGrant(user.tenant_id, featureKey)) return checkSeatLicense(user.tenant_id, user.sub, featureKey);

  const grant = await dbPlatform.selectFrom('package_features')
    .select('feature_key')
    .where('package_code', '=', tenantCheck.plan)
    .where('feature_key', '=', featureKey)
    .executeTakeFirst();

  // A purchased add-on (376_package_addons.sql — e.g. Onsite) grants the
  // same real entitlement a base package's own feature list would,
  // independent of which package the tenant is actually on.
  const addonGrant = grant ? null : await hasActiveAddonGrant(user.tenant_id, featureKey);
  const productGrant = grant || addonGrant ? null : await additionalProductGrant(user.tenant_id, featureKey);

  const offerGrant = grant || addonGrant || productGrant ? null : await hasOfferGrant(user.tenant_id, featureKey);

  if (!grant && !addonGrant && !productGrant && !offerGrant) {
    if (allowFreeCalculator && ['ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR', 'OFFICER'].includes(user.role)) {
      request.freeCalculatorAccess = true;
      return null;
    }
    return { status: 403, body: { error: 'Your current plan does not include this feature.', code: 'PLAN_UPGRADE_REQUIRED' } };
  }

  // Per-app quota, layered on top of the blanket monthly_item_limit checked
  // earlier in authenticate() — only once the tenant is confirmed to have
  // this app at all, and only for the same POST-only convention isMeteredPath
  // already uses for the blanket limit.
  if (request.method === 'POST' && !allowFreeCalculator) {
    const appGate = await checkAppUsageLimit(user.tenant_id, tenantCheck.plan, featureKey);
    if (appGate.exceeded) {
      return {
        status: 402,
        body: { error: 'APP_USAGE_LIMIT_EXCEEDED', message: appGate.message, used: appGate.used, limit: appGate.limit, app: featureKey },
      };
    }
  }

  return checkSeatLicense(user.tenant_id, user.sub, featureKey);
}

/**
 * Per-seat license assignment (migration 383) — layered after every other
 * grant path above has already decided the tenant is entitled to this app
 * at all. An app nobody has put into 'restricted-apps' mode always passes
 * here immediately (isLicensedForApp short-circuits), so this is a no-op
 * for the overwhelming majority of apps/tenants.
 */
async function checkSeatLicense(tenantId: string, userId: string, featureKey: string): Promise<{ status: number; body: Record<string, unknown> } | null> {
  if (await isLicensedForApp(tenantId, userId, featureKey)) return null;
  return {
    status: 403,
    body: { error: "You don't have a license for this app. Ask your workspace admin to grant you access.", code: 'SEAT_LICENSE_REQUIRED' },
  };
}

/**
 * Tenant-level entitlement check for work that has no request behind it —
 * an event-driven Studio run, a scheduled job. Same precedence as
 * checkEntitlement (maintenance kill switch, per-tenant override, then plan)
 * minus the two request-only concerns: there is no API key to scope against,
 * and no acting user to be a SUPER_ADMIN. A background run must not inherit an
 * administrator's bypass — it acts for the tenant, not for a person.
 */
export async function tenantHasEntitlement(tenantId: string, featureKey: string): Promise<boolean> {
  const appStatus = await dbPlatform.selectFrom('app_status')
    .select('status').where('app_id', '=', featureKey).executeTakeFirst();
  if (appStatus?.status === 'maintenance') return false;

  type TenantCheck = { decided: boolean } | { plan: string };

  const tenantCheck = await withTenant(tenantId, async (trx): Promise<TenantCheck> => {
    const settingsRow = await trx.selectFrom('tenant_settings')
      .select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
    const settings = settingsRow
      ? (typeof settingsRow.settings === 'string' ? JSON.parse(settingsRow.settings) : settingsRow.settings)
      : {};
    const enabledApps = settings['enabled-apps'] as Record<string, boolean> | undefined;
    if (enabledApps && enabledApps[featureKey] === false) return { decided: false };
    if (enabledApps && enabledApps[featureKey] === true) return { decided: true };

    const tenant = await trx.selectFrom('tenants')
      .select('plan').where('id', '=', tenantId).executeTakeFirst();
    if (!tenant) return { decided: false };
    return { plan: tenant.plan };
  });

  if ('decided' in tenantCheck) return tenantCheck.decided;

  if (await agencyManagedOnsiteGrant(tenantId, featureKey)) return true;

  const grant = await dbPlatform.selectFrom('package_features')
    .select('feature_key')
    .where('package_code', '=', tenantCheck.plan)
    .where('feature_key', '=', featureKey)
    .executeTakeFirst();
  if (grant) return true;

  if (await hasActiveAddonGrant(tenantId, featureKey)) return true;
  if (await additionalProductGrant(tenantId, featureKey)) return true;
  return hasOfferGrant(tenantId, featureKey);
}

export function requireEntitlement(featureKey: string, options?: { freeCalculatorRoutes: true }) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Unauthorized: Authentication required' });
    }
    const freeCalculator = featureKey === 'clearos' && options?.freeCalculatorRoutes === true
      && isFreeCustomsCalculatorRoute(request.method, request.routeOptions.url ?? '');
    const failure = await checkEntitlement(request, featureKey, freeCalculator);
    if (failure) return reply.status(failure.status).send(failure.body);
    if (featureKey === 'gulax' || featureKey.startsWith('gulax.')) {
      const refusal = await businessRouteRefusal(request);
      if (refusal) return reply.status(403).send({ error: refusal, code: 'WRONG_BUSINESS_TYPE' });
    }
  };
}

/**
 * Passes if the user is entitled to ANY one of the given feature keys —
 * for routes shared across apps (e.g. the carrier directory, reachable from
 * both ClearOS's Freight Booking and the standalone CargoTracker app).
 * On failure, returns the first key's error response.
 */
export function requireAnyEntitlement(featureKeys: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Unauthorized: Authentication required' });
    }
    let firstFailure: { status: number; body: Record<string, unknown> } | null = null;
    for (const featureKey of featureKeys) {
      const failure = await checkEntitlement(request, featureKey);
      if (!failure) return; // any pass is enough
      if (!firstFailure) firstFailure = failure;
    }
    return reply.status(firstFailure!.status).send(firstFailure!.body);
  };
}

/**
 * The same checkEntitlement() decision for a caller that is not an HTTP
 * request to an entitlement-gated route — the MCP gateway uses it to decide
 * which tools to list and, again, before every call. Returns null when the
 * user may use the feature, else the error the route itself would send.
 */
export async function userEntitlementFailure(
  user: FastifyRequest['user'],
  featureKey: string,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const probe = { user, apiKeyScopes: null, method: 'GET', routeOptions: { url: '' } } as unknown as FastifyRequest;
  return checkEntitlement(probe, featureKey);
}
