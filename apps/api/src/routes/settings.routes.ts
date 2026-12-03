import { GovernanceService } from '../services/governance/governance.service.js';
import { DOCUMENT_KINDS, DOCUMENT_TEMPLATES, POS_RECEIPT_TEMPLATES, POS_RECEIPT_FIELDS } from '@hudumika/types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant, dbPlatform } from '../db/client.js';
import nodeCrypto from 'node:crypto';
import { sql } from 'kysely';
import { requireRoleOrOrgPermission, ORG_PERMISSIONS } from '../lib/org-rbac.js';
import { emitDomainEvent } from '../services/domain-events.service.js';
import { getDocSequence, setDocSequence, type DocType } from '../lib/doc-numbering.js';
import { buildSmtpTransporter } from '../integrations/email.js';
import { MailService } from '../services/mail.service.js';
import { encryptSecret, MASKED_VALUE } from '../services/onsite-secrets.service.js';
import { tenantHasEntitlement } from '../middleware/entitlement.js';
import { registerWorkspaceMailProviders } from './workspace-mail-provider.routes.js';
import { storeCompanyLogos } from '../lib/tenant-logos.js';

const DOC_TYPES: DocType[] = ['invoice', 'quotation', 'purchase_order'];

// The settings blob is a genuinely dynamic, dozens-of-sections JSONB
// document (email, notifications, freight, payment gateways, ...) — shape-
// guarded as a record here, not enumerated field-by-field; mergeSettings()
// and the MANAGER_WRITABLE allowlist below do the real per-key policing.
const settingsPatchSchema = z.record(z.string(), z.any());
const cronRunSchema = z.object({
  jobId: z.string().optional(),
  jobName: z.string().optional(),
}).refine(b => b.jobId || b.jobName, { message: 'jobId or jobName required' });
const emailTestSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().optional(),
  user: z.string().trim().min(1),
  pass: z.string().min(1),
  enc: z.string().max(10).optional(),
  fromName: z.string().max(200).optional(),
  fromEmail: z.string().max(320).optional(),
});

/** Secrets under each of these top-level settings keys that get masked on
 *  read / encrypted on write — settings.email's SMTP password + each OAuth
 *  provider's client secret, and settings.ticketImap's mailbox password. */
const SECRET_FIELDS_BY_KEY: Record<string, readonly string[]> = {
  email: ['pass', 'outlookClientSecret', 'gmailClientSecret'],
  ticketImap: ['pass'],
  'int-google': ['rcSecret', 'oauthSecret'],
  // Contacts' own Outlook sync app registration (contacts-sync.routes.ts) —
  // same shape as int-google directly above, its own top-level key rather
  // than reusing calendarSync's (a different Azure app/scope: Contacts.Read,
  // not Calendars.Read, and calendar-sync.routes.ts's own connections are
  // keyed to that separate registration already).
  'int-microsoft': ['oauthSecret'],
  // Google/Outlook Calendar sync app registration (calendar-sync.routes.ts)
  // — same split as settings.email above: the OAuth app's client_id/secret
  // are tenant-level config here; the per-user access/refresh tokens that
  // come out of actually authorizing it live in calendar_sync_connections
  // instead (personal data, not tenant config), never touching this blob.
  calendarSync: ['googleClientSecret', 'outlookClientSecret'],
  // Generic SIEM/webhook export of Ondi's audit chain (siem-export.ts) —
  // the signing secret behind the HMAC header, same masked-round-trip
  // treatment as every other credential in this table.
  siemExport: ['secret'],
  // Payment gateways (Settings.tsx's GATEWAYS array, PaymentGatewaysSection) —
  // each gateway saves under its own top-level `gw-<id>` key. These were
  // never in this table at all: GET /v1/settings has no role/permission
  // gate beyond plain authentication (unlike PATCH), so every one of these
  // was being sent back to the browser in plaintext to any authenticated
  // tenant member, and never encrypted at rest either (encryption below
  // only ever ran over this same map). Field lists match exactly the
  // `type: 'password'` fields declared per gateway in Settings.tsx.
  'gw-stripe': ['sec', 'webhook'],
  'gw-paypal': ['secret'],
  'gw-braintree': ['privateKey'],
  'gw-square': ['accessToken'],
  'gw-authorize': ['transKey'],
  'gw-razorpay': ['keySecret'],
  'gw-flutterwave': ['secretKey', 'encKey'],
  'gw-paystack': ['secretKey'],
  'gw-mpesa': ['consumerSecret', 'passkey', 'secCredential'],
  'gw-tigopesa': ['password'],
  'gw-airtel': ['clientSecret'],
  'gw-selcom': ['apiSecret'],
  'gw-halotel': ['apiKey'],
  // AI provider key (OpenAISection / 'int-ai'), Pusher app secret
  // ('int-pusher'), GPSWOX fleet-tracking account password
  // ('int-gpswox'), and ShipsGo/Ship24 tracking API keys ('int-shipsgo')
  // — same gap as the gateways above, none of these were ever masked.
  'int-ai': ['apiKey'],
  'int-pusher': ['secret'],
  'int-gpswox': ['password'],
  'int-shipsgo': ['shipsgo_api_key', 'ship24_api_key'],
  // WebRTC TURN relay credential (calls.routes.ts's resolveIceServers) — a
  // shared secret for the tenant's own TURN server, if they've configured
  // one to let 1:1 calls and meetings connect across strict/symmetric NATs.
  // GET /v1/settings has no role gate beyond authentication, so without
  // this every tenant member (not just admins) would see it in plaintext.
  turnConfig: ['credential'],
};
/** OAuth tokens under settings.email — never sent to the browser at all
 *  (not even masked); only mail-oauth.routes.ts's callback ever writes
 *  these, directly, bypassing PATCH /v1/settings entirely. */
const EMAIL_TOKEN_FIELDS = ['outlookAccessToken', 'outlookRefreshToken', 'gmailAccessToken', 'gmailRefreshToken'] as const;

/**
 * How a settings PATCH combines with what is already stored.
 *
 * This used to be one line — `settings || patch::jsonb` — which is a *shallow*
 * merge: a patch of `{email:{host}}` replaced the whole `email` object and every
 * sibling field with it. Reproduced against the live database: saving host, port
 * and username, then saving host alone, left `{"host":"..."}` and nothing else.
 * Every caller happened to send whole sections, so the loss had not fired yet —
 * but nothing said it had to, and it is silent on both sides when it does.
 *
 * Merging is now the default, so a caller sending one field changes one field.
 * RFC 7386's rule applies for removal: an explicit `null` deletes a key, which is
 * what makes partial updates expressive enough to be the default.
 *
 * Replacement stays available per top-level key, because some sections genuinely
 * mean "this is the whole set now" — the payment-gateway screen omits disabled
 * gateways rather than sending them as false, so merging its payload would leave
 * a switched-off gateway switched on. That is a real requirement; it is just no
 * longer the silent default for everyone else.
 */
export function mergeSettings(
  current: Record<string, any>,
  patch: Record<string, any>,
  replaceKeys: string[] = [],
): Record<string, any> {
  const isPlainObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const out: Record<string, any> = { ...current };

  for (const [key, value] of Object.entries(patch)) {
    if (value === null) { delete out[key]; continue; }
    if (replaceKeys.includes(key)) { out[key] = value; continue; }
    // Arrays replace wholesale: a list of tax rates or currencies means the
    // list, and merging two arrays by index is never what anyone wants.
    out[key] = isPlainObject(value) && isPlainObject(out[key])
      ? mergeSettings(out[key], value, [])
      : value;
  }
  return out;
}

export async function settingsRoutes(fastify: FastifyInstance) {
  registerWorkspaceMailProviders(fastify);
  fastify.addHook('preHandler', fastify.authenticate);

  // GET /v1/settings
  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/', async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('tenant_settings').selectAll().where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const settings = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
      // Every secret listed in SECRET_FIELDS_BY_KEY is encrypted at rest —
      // never send the ciphertext to the browser either. A masked sentinel
      // round-trips through PATCH /v1/settings as "leave this unchanged"
      // (see applySettingsPatch below); an empty/unconfigured field stays
      // empty rather than showing a mask for nothing. OAuth access/refresh
      // tokens are never shown at all (not even masked) — the UI only ever
      // needs outlookStatus/gmailStatus to know whether a connection is live.
      for (const [key, fields] of Object.entries(SECRET_FIELDS_BY_KEY)) {
        if (!settings[key]) continue;
        const section = { ...settings[key] };
        for (const field of fields) if (section[field]) section[field] = MASKED_VALUE;
        settings[key] = section;
      }
      if (settings.email) {
        const email = { ...settings.email };
        for (const key of EMAIL_TOKEN_FIELDS) delete email[key];
        settings.email = email;
      }
      const tenant = await trx.selectFrom('tenants')
        // organizations has no tenant_id (platform-level, migration 230) and
        // no RLS — a plain left join, just for the display name of whichever
        // org this tenant has self-declared as its own identity, if any.
        .leftJoin('organizations', 'organizations.id', 'tenants.organization_id')
        .select([
          'tenants.id', 'tenants.slug', 'tenants.name', 'tenants.plan', 'tenants.active',
          'tenants.logo_url', 'tenants.primary_color', 'tenants.created_at',
          'tenants.organization_id', 'organizations.name as organization_name',
        ])
        .where('tenants.id', '=', user.tenant_id)
        .executeTakeFirst();
      const seatRow = await trx.selectFrom('users')
        .select(({ fn }) => fn.countAll<number>().as('count'))
        .where('tenant_id', '=', user.tenant_id)
        .where('active', '=', true)
        .executeTakeFirst();
      return { settings, tenant, seatCount: Number(seatRow?.count ?? 0) };
    });
  });

  /**
   * What a MANAGER is allowed to change.
   *
   * This endpoint admitted MANAGER for everything, so a manager could rewrite
   * the workspace's SMTP credentials, its payment gateway keys, and which apps
   * the whole organisation can see. That is a wider blast radius than the role
   * is meant to carry.
   *
   * These two are genuinely operational — the demurrage and SLA thresholds and
   * the free-time window that shipment.service.ts reads when it scores risk.
   * A manager runs those day to day and should not need an administrator to
   * change one. Everything else is credentials, money or workspace-wide
   * configuration, and belongs to TENANT_ADMIN and above.
   */
  const MANAGER_WRITABLE = new Set(['notifications', 'freight']);

  // PATCH /v1/settings
  fastify.patch('/', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (request, reply) => {
    const user = request.user;
    const { $replace, ...updates } = settingsPatchSchema.parse(request.body);
    if (updates.posReceipt !== undefined) {
      const profile = z.object({template:z.enum(POS_RECEIPT_TEMPLATES.map(t=>t.id) as [string,...string[]]),heading:z.string().max(80).optional(),footerTitle:z.string().max(100).optional(),code:z.enum(['none','qr']).optional(),typography:z.enum(['brand','mono']).optional(),header:z.string().max(500),footer:z.string().max(500),visibility:z.object(Object.fromEntries(POS_RECEIPT_FIELDS.map(field=>[field,z.boolean()]))).strict()}).strict().safeParse(updates.posReceipt);
      if (!profile.success) return reply.status(400).send({error:'Choose a supported receipt template and valid visibility settings (text up to 500 characters).'});
      updates.posReceipt = profile.data;
    }
    if (updates.documentTemplates !== undefined) {
      const choices = updates.documentTemplates;
      if (!choices || typeof choices !== 'object' || Array.isArray(choices) ||
          Object.entries(choices).some(([kind, layout]) => !DOCUMENT_KINDS.some(doc => doc.id === kind) || !DOCUMENT_TEMPLATES.some(template => template.id === layout))) {
        return reply.status(400).send({ error: 'Choose a supported document type and template: modern, compact, classic or signature.' });
      }
    }


    // Same restricted set MANAGER always had — a delegated settings.manage
    // holder is never more trusted than a real MANAGER, only ever as
    // trusted. Real ADMIN/TENANT_ADMIN/SUPER_ADMIN are the only roles that
    // skip this.
    if (!['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'].includes(user.role)) {
      const forbidden = Object.keys(updates).filter(k => !MANAGER_WRITABLE.has(k));
      if (forbidden.length > 0) {
        return reply.status(403).send({
          error: forbidden.length === 1
            ? `Changing "${forbidden[0]}" needs a workspace administrator. Managers can change notification thresholds and freight settings.`
            : `These need a workspace administrator: ${forbidden.join(', ')}. Managers can change notification thresholds and freight settings.`,
          code: 'ROLE_INSUFFICIENT',
          forbidden,
        });
      }
    }

    /**
     * Which top-level keys mean "this is the whole set now".
     *
     * Everything else merges. A caller opts in by listing keys in `$replace`;
     * the payment-gateway screen is the one that needs it, because it omits
     * disabled gateways instead of sending them as false.
     */
    const replaceKeys: string[] = Array.isArray($replace) ? $replace.filter(k => typeof k === 'string') : [];

    /**
     * A tenant may switch a module off, but never on beyond what its plan
     * grants — otherwise this generic endpoint would let any tenant admin
     * self-grant paid features, since requireEntitlement() treats an explicit
     * `true` override as SuperAdmin-authorised.
     *
     * The rule is unchanged. What changed is the answer: this used to scrub the
     * ungranted `true` to `false` and return 200, so the switch stayed on
     * screen, the database said off, and nothing told the person which. Now it
     * refuses and names both the feature and the plan, so the console can say
     * what happened.
     */
    if (updates['enabled-apps'] && user.role !== 'SUPER_ADMIN') {
      return withTenant(user.tenant_id, async (trx) => {
        const tenant = await trx.selectFrom('tenants').select('plan').where('id', '=', user.tenant_id).executeTakeFirst();
        const grants = tenant
          ? await trx.selectFrom('package_features').select('feature_key').where('package_code', '=', tenant.plan).execute()
          : [];
        const grantSet = new Set(grants.map(g => g.feature_key));
        const raw = updates['enabled-apps'] as Record<string, boolean>;

        const ungranted = Object.entries(raw)
          .filter(([key, val]) => val === true && !grantSet.has(key))
          .map(([key]) => key);

        if (ungranted.length > 0) {
          reply.status(403);
          return {
            error: ungranted.length === 1
              ? `"${ungranted[0]}" is not included in your ${tenant?.plan ?? 'current'} plan, so it cannot be switched on here.`
              : `These are not included in your ${tenant?.plan ?? 'current'} plan, so they cannot be switched on here: ${ungranted.join(', ')}.`,
            code: 'PLAN_UPGRADE_REQUIRED',
            plan: tenant?.plan ?? null,
            ungranted,
          };
        }

        return applySettingsPatch(trx, user.tenant_id, updates, replaceKeys, user.sub);
      });
    }

    // Same "never let this generic endpoint self-grant a paid feature" rule
    // as the enabled-apps guard above, for the one other settings section
    // that's plan-gated: SIEM/webhook export (migration 385) requires the
    // Enterprise Identity & Governance add-on. Uses tenantHasEntitlement
    // (not a raw package_features lookup) because this one is meant to be
    // purchasable as an add-on on non-Enterprise tiers, not just bundled.
    if (updates.siemExport?.enabled === true && user.role !== 'SUPER_ADMIN') {
      if (!(await tenantHasEntitlement(user.tenant_id, 'ondi.governance'))) {
        return reply.status(403).send({
          error: 'SIEM/webhook export requires the Enterprise Identity & Governance add-on.',
          code: 'PLAN_UPGRADE_REQUIRED',
        });
      }
    }

    // Plan changes go through SuperAdmin ▸ Companies (PATCH /v1/superadmin/tenants/:id,
    // SUPER_ADMIN-only) — that route resolves billing/invoicing consequences,
    // this one does not. Nothing scrubbed `updates.plan` here before, so a
    // plain tenant ADMIN/TENANT_ADMIN/MANAGER could PATCH `/v1/settings` with
    // `{ plan: 'enterprise' }` and self-upgrade for free, with no payment and
    // no validation the value was even a real package code.
    if (updates.plan !== undefined) {
      if (user.role !== 'SUPER_ADMIN') {
        return reply.status(403).send({ error: 'Plan changes are made from SuperAdmin ▸ Companies, not here.', code: 'ROLE_INSUFFICIENT' });
      }
      const validPlan = await dbPlatform.selectFrom('packages').select('code').where('code', '=', updates.plan).executeTakeFirst();
      if (!validPlan) {
        return reply.status(400).send({ error: `"${updates.plan}" is not a real plan.` });
      }
    }

    return withTenant(user.tenant_id, (trx) => applySettingsPatch(trx, user.tenant_id, updates, replaceKeys, user.sub));
  });

  /**
   * Settings that act as controls: who must approve bills and expenses, which
   * apps the workspace can use, payment gateways, security and retention.
   * Changes to these are logged with before/after values in ComplyOS
   * Governance; cosmetic settings (branding, templates) are not.
   */
  const GOVERNED_SETTINGS = new Set(['ap_approval_required', 'finance_expenses_require_approval', 'enabled-apps', 'payment-gateways', 'siemExport', 'security', 'passwordPolicy', 'password-policy', 'sessionPolicy', 'session-policy', 'mfa', 'retention', 'dataRetention']);
  const isGoverned = (key: string) => GOVERNED_SETTINGS.has(key) || key.startsWith('gw-');
  /** Never let the log become a second copy of a credential. */
  function maskForLog(key: string, value: any): any {
    const secretFields = new Set<string>((SECRET_FIELDS_BY_KEY as Record<string, readonly string[]>)[key] ?? []);
    const walk = (v: any, depth: number): any => {
      if (!v || typeof v !== 'object' || depth > 4) return v;
      if (Array.isArray(v)) return v.map(x => walk(x, depth + 1));
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (secretFields.has(k) || /secret|password|token|api_?key|private_?key|passkey|credential/i.test(k)) ? (x ? '•••' : x) : walk(x, depth + 1)]));
    };
    return walk(value, 0);
  }

  async function applySettingsPatch(
    trx: any,
    tenantId: string,
    updates: Record<string, any>,
    replaceKeys: string[] = [],
    /** Who is making the change, for the activity trail. */
    actorId?: string,
  ) {
    // Every secret in SECRET_FIELDS_BY_KEY round-trips through the browser
    // as a masked sentinel (see GET / above) — one still holding that value
    // came back unchanged, so it's dropped from the patch and mergeSettings
    // preserves the real encrypted value already stored, instead of
    // encrypting the literal mask string. A genuinely new value gets
    // encrypted here, once, before it ever reaches the database. OAuth
    // tokens are never part of this patch at all — only mail-oauth.
    // routes.ts's callback ever writes them, straight to the DB, bypassing
    // this generic endpoint entirely.
    for (const [key, fields] of Object.entries(SECRET_FIELDS_BY_KEY)) {
      if (!updates[key] || typeof updates[key] !== 'object') continue;
      const section = { ...updates[key] };
      for (const field of fields) {
        if (section[field] === MASKED_VALUE) delete section[field];
        else if (section[field]) section[field] = encryptSecret(section[field]);
      }
      updates = { ...updates, [key]: section };
    }

    // Inline (data URI) company logos go to tenant_logo_assets; the settings and
    // tenants.logo_url keep their URLs (migration 938, lib/tenant-logos.ts).
    if (updates.company && typeof updates.company === 'object') {
      updates = { ...updates, company: await storeCompanyLogos(trx, tenantId, updates.company) };
    }

    // FOR UPDATE: a read-modify-write needs the row held for the transaction, or
    // two admins saving different sections at the same moment can each merge onto
    // a snapshot taken before the other's write and silently drop it.
    const existing = await sql<{ id: string; settings: any }>`
      SELECT id, settings FROM tenant_settings WHERE tenant_id = ${tenantId} FOR UPDATE
    `.execute(trx).then((r: any) => r.rows[0]);

    if (existing) {
      const current = typeof existing.settings === 'string'
        ? JSON.parse(existing.settings)
        : (existing.settings ?? {});
      const merged = mergeSettings(current, updates, replaceKeys);
      await sql`UPDATE tenant_settings SET settings = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE tenant_id = ${tenantId}`.execute(trx);

      // Governance: before/after for control settings, plus a policy-change decision the authority matrix can judge.
      if (actorId && !actorId.startsWith('apikey:')) {
        for (const key of Object.keys(updates).filter(isGoverned)) {
          const before = maskForLog(key, current[key] ?? null), after = maskForLog(key, merged[key] ?? null);
          if (JSON.stringify(before) === JSON.stringify(after)) continue;
          const decision = await GovernanceService.recordDecision(trx, tenantId, {
            decisionType: 'policy_change', sourceApp: 'workspace', sourceType: 'setting_change', sourceId: `${key}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
            sourceRef: key, title: `Setting changed: ${key}`, requesterId: actorId, status: 'executed', executedAt: new Date(), decidedAt: new Date(),
          });
          await GovernanceService.recordPolicyChange(trx, tenantId, { area: 'settings', key, before, after, changedBy: actorId, approvalDecisionId: decision.id });
        }
      }

      /**
       * Record who changed what.
       *
       * Settings changes were the one thing in this platform that left no trace
       * at all — including SMTP credentials, payment gateway keys and which apps
       * the whole workspace can see. domain_events already carries an actor and
       * already backs the activity trail, so this needed no new table; it needed
       * the write that was missing.
       *
       * Only the key names travel, never the values. A record of a credential
       * change must not become a second copy of the credential.
       */
      if (actorId && !actorId.startsWith('apikey:')) {
        await emitDomainEvent(trx as any, tenantId, {
          type: 'settings.changed',
          sourceApp: 'workspace',
          entityType: 'tenant_settings',
          entityId: tenantId,
          actorId,
          payload: { keys: Object.keys(updates).sort(), replaced: replaceKeys },
        });
      }
    } else {
      await trx.insertInto('tenant_settings').values({
        tenant_id: tenantId,
        settings: JSON.stringify(updates),
      }).execute();
    }
    // Also update tenants table for known fields
    if (updates.company) {
      const co = updates.company;
      const tenantUpdates: any = { updated_at: new Date() };
      if (co.name) tenantUpdates.name = co.name;
      if (co.logoUrl !== undefined) tenantUpdates.logo_url = co.logoUrl;
      // Self-declared only — a tenant admin saying "our own company is this
      // Organization" is describing themselves, not claiming to be someone
      // else's customer (that's customers.organization_id, staff-linked only
      // for exactly that reason — see organizations.routes.ts).
      if (co.organizationId !== undefined) tenantUpdates.organization_id = co.organizationId || null;
      await trx.updateTable('tenants').set(tenantUpdates).where('id', '=', tenantId).execute();
    }
    if (updates.plan) {
      await trx.updateTable('tenants').set({ plan: updates.plan, updated_at: new Date() }).where('id', '=', tenantId).execute();
    }
    const row = await trx.selectFrom('tenant_settings').selectAll().where('tenant_id', '=', tenantId).executeTakeFirst();
    const settings = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : updates;
    return { settings };
  }

  /**
   * The workspace's own identity.
   *
   * Branding and the design system were mounted only under the platform console
   * at /admin, so a tenant administrator could not put their own logo or colours
   * on the workspace they pay for — even though the theming engine is explicitly
   * built to be overridden per tenant. That is why one page header renders
   * orange in ClearOS and green in Admin.
   *
   * What a tenant may set is deliberately bounded. The login screen is not here:
   * it is pre-authentication and shared by every tenant, so one workspace
   * rebranding it would rebrand it for everybody. Neither is the platform's own
   * name. What is here is everything a person sees *inside* their workspace.
   */
  const TENANT_BRANDING_FIELDS = ['workspaceName', 'logoLight', 'logoDark', 'logoVerticalLight', 'logoVerticalDark', 'favicon', 'accentColor'] as const;

  fastify.get('/branding', async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('tenant_settings').select('settings')
        .where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const settings = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
      return settings.branding ?? {};
    });
  });

  fastify.put('/branding', {
    preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'),
  }, async (request, reply) => {
    const user = request.user;
    const body = (request.body ?? {}) as Record<string, any>;

    /**
     * A whitelist, not a merge of whatever arrived.
     *
     * This writes into the same settings blob every other section uses, so an
     * unfiltered body could set any key at all under `branding` — including
     * ones the platform reads for its own purposes.
     */
    const branding: Record<string, any> = {};
    for (const key of TENANT_BRANDING_FIELDS) {
      if (body[key] !== undefined) {
        const value = body[key] === null ? null : String(body[key]);
        const limit = key.startsWith('logo') ? 3 * 1024 * 1024 : 512_000;
        if (value && value.length > limit) return reply.status(400).send({ error: `${key} exceeds the supported size.` });
        branding[key] = value;
      }
    }

    // Per-app colour is the documented per-tenant override point: it is what
    // keeps ClearOS orange and SEAL green while still letting a workspace
    // recolour one app.
    if (body.apps && typeof body.apps === 'object') {
      const apps: Record<string, { color?: string }> = {};
      for (const [appId, cfg] of Object.entries(body.apps as Record<string, any>)) {
        if (cfg?.color) apps[appId] = { color: String(cfg.color).slice(0, 32) };
      }
      if (Object.keys(apps).length) branding.apps = apps;
    }

    if (Object.keys(branding).length === 0) {
      return reply.status(400).send({ error: 'Nothing to save. Send a logo, colour or workspace name.' });
    }

    return withTenant(user.tenant_id, async (trx) => {
      const result = await applySettingsPatch(trx, user.tenant_id, { branding }, [], user.sub);
      return (result as any).settings?.branding ?? branding;
    });
  });

  // POST /v1/settings/cron/run  — trigger a named cron job immediately
  fastify.post('/cron/run', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (request, reply) => {
    const { jobId, jobName } = cronRunSchema.parse(request.body);

    // Dispatch to built-in job handlers
    const handlers: Record<string, () => Promise<void>> = {
      'Send Overdue Invoice Reminders': async () => { /* invoker hook would fire here */ },
      'Sync Exchange Rates':            async () => { /* call FX rate API */ },
      'Clean Temporary Files':          async () => { /* fs.rm temp dir */ },
      'Database Backup':                async () => { /* trigger pg_dump */ },
      'Auto-Close Inactive Tickets':    async () => { /* SQL update */ },
      'Send Weekly Reports':            async () => { /* email dispatch */ },
      'SLA Breach Alerts':              async () => { /* SLA scan */ },
    };

    const handler = handlers[jobName ?? ''];
    if (handler) {
      try { await handler(); }
      catch (e: any) { return reply.status(500).send({ error: e.message }); }
    }

    return { ok: true, ran: jobName ?? jobId, at: new Date().toISOString() };
  });

  // POST /v1/settings/email/test  — verify SMTP and send a test message
  fastify.post('/email/test', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (request, reply) => {
    const { host, port, user, pass, enc, fromName, fromEmail } = emailTestSchema.parse(request.body);
    if (pass === MASKED_VALUE) return reply.status(400).send({ ok: false, error: 'Re-enter the password to test — the saved value is masked here for display, not sent back to the browser.' });

    const smtpPort = Number(port) || (enc === 'ssl' ? 465 : 587);
    const transport = buildSmtpTransporter({ host, port, user, pass, enc });

    try {
      await transport.verify();
      await transport.sendMail({
        from:    `"${fromName || 'Hudumika'}" <${fromEmail || user}>`,
        to:      user,
        subject: 'Hudumika — SMTP Connection Verified',
        html: `<div style="font-family:system-ui,sans-serif;padding:32px;max-width:480px;border:1px solid #e5e7eb;border-radius:12px">
          <h2 style="color:#0b7264;margin:0 0 12px;font-size:20px">SMTP Connection Verified ✓</h2>
          <p style="color:#374151;line-height:1.6">Your Hudumika email settings are working correctly.<br>Outgoing mail server: <strong>${host}:${smtpPort}</strong></p>
          <p style="color:#6b7280;font-size:12px;margin-top:24px;border-top:1px solid #e5e7eb;padding-top:12px">Sent from Hudumika at ${new Date().toLocaleString()}</p>
        </div>`,
      });
      return { ok: true };
    } catch (e: any) {
      const msg: string = e.message || '';
      let friendly = msg;
      if (msg.includes('ECONNREFUSED'))  friendly = `Connection refused on ${host}:${smtpPort}. Check host and port.`;
      else if (msg.includes('ETIMEDOUT') || msg.includes('ESOCKET')) friendly = `Connection timed out to ${host}. Check hostname and firewall.`;
      else if (msg.includes('ENOTFOUND')) friendly = `Host not found: "${host}". Check the SMTP hostname.`;
      else if (msg.includes('535') || msg.includes('EAUTH') || msg.includes('Invalid login') || msg.includes('Username and Password'))
        friendly = `Authentication failed. For Gmail/Yahoo use an App Password — not your account password.`;
      else if (msg.includes('530') || msg.includes('Must issue a STARTTLS'))
        friendly = `Server requires TLS. Set Encryption to "TLS / STARTTLS" and Port to 587.`;
      fastify.log.error('SMTP test failed: %s', msg);
      return reply.status(400).send({ ok: false, error: friendly });
    }
  });

  // POST /v1/settings/email/send-test — send a test email using the *saved*
  // tenant email config (works for Mail/SMTP/Outlook/Gmail alike)
  fastify.post<{ Body: { to?: string } }>(
    '/email/send-test',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request, reply) => {
      const user = request.user;
      const to = z.string().email().optional().parse(request.body?.to);
      try {
        await MailService.sendNow(user.tenant_id, {
          to: to || user.email,
          subject: 'Hudumika — Email Connection Verified',
          bodyHtml: `<div style="font-family:system-ui,sans-serif;padding:32px;max-width:480px;border:1px solid #e5e7eb;border-radius:12px">
            <h2 style="color:#0b7264;margin:0 0 12px;font-size:20px">Email Connection Verified ✓</h2>
            <p style="color:#374151;line-height:1.6">Your Hudumika outgoing email settings are working correctly. This message was delivered using the configured mail protocol.</p>
            <p style="color:#6b7280;font-size:12px;margin-top:24px;border-top:1px solid #e5e7eb;padding-top:12px">Sent from Hudumika at ${new Date().toLocaleString()}</p>
          </div>`,
          sourceApp: 'settings',
        });
        return { ok: true };
      } catch (e: any) {
        fastify.log.error('Email send-test failed: %s', e.message);
        return reply.status(400).send({ ok: false, error: e.message || 'Failed to send test email.' });
      }
    },
  );

  // GET/PATCH /v1/settings/numbering/:docType — real atomic counters backing
  // Settings ▸ Invoices/Quotations/Purchase Orders "Numbering" cards, consumed
  // by invoices.routes.ts / purchase-orders.routes.ts via lib/doc-numbering.ts
  // (replacing the old `INV-${Date.now()}` fallback that ignored these fields entirely).
  fastify.get<{ Params: { docType: string } }>('/numbering/:docType', async (request, reply) => {
    const user = request.user;
    if (!DOC_TYPES.includes(request.params.docType as DocType)) return reply.status(400).send({ error: 'Unknown document type' });
    return withTenant(user.tenant_id, (trx) => getDocSequence(trx, user.tenant_id, request.params.docType as DocType));
  });

  fastify.patch<{ Params: { docType: string }; Body: { prefix?: string; pad_length?: number; next_number?: number } }>(
    '/numbering/:docType',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request, reply) => {
      const user = request.user;
      if (!DOC_TYPES.includes(request.params.docType as DocType)) return reply.status(400).send({ error: 'Unknown document type' });
      return withTenant(user.tenant_id, (trx) => setDocSequence(trx, user.tenant_id, request.params.docType as DocType, request.body));
    }
  );

  // POST /v1/settings/payment-gateways/:id/test — a REAL authenticated ping
  // against the gateway's own API for the providers with a simple key-based
  // REST endpoint we can safely call read-only (never charges anything).
  // Providers without one (mobile money APIs needing OAuth/cert exchange,
  // manual bank transfer) honestly report that live testing isn't available
  // here rather than fabricating a "Connected" result.
  fastify.post<{ Params: { id: string }; Body: Record<string, string> }>(
    '/payment-gateways/:id/test',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request, reply) => {
      const { id } = request.params;
      const v = request.body || {};
      try {
        switch (id) {
          case 'stripe': {
            if (!v.sec) return reply.status(400).send({ ok: false, message: 'Secret key is required.' });
            const res = await fetch('https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${v.sec}` } });
            if (res.ok) return { ok: true, message: 'Stripe secret key verified.' };
            return reply.status(400).send({ ok: false, message: 'Stripe rejected this secret key.' });
          }
          case 'paystack': {
            if (!v.secretKey) return reply.status(400).send({ ok: false, message: 'Secret key is required.' });
            const res = await fetch('https://api.paystack.co/transaction/totals', { headers: { Authorization: `Bearer ${v.secretKey}` } });
            if (res.ok) return { ok: true, message: 'Paystack secret key verified.' };
            return reply.status(400).send({ ok: false, message: 'Paystack rejected this secret key.' });
          }
          case 'flutterwave': {
            if (!v.secretKey) return reply.status(400).send({ ok: false, message: 'Secret key is required.' });
            const res = await fetch('https://api.flutterwave.com/v3/balances', { headers: { Authorization: `Bearer ${v.secretKey}` } });
            if (res.ok) return { ok: true, message: 'Flutterwave secret key verified.' };
            return reply.status(400).send({ ok: false, message: 'Flutterwave rejected this secret key.' });
          }
          case 'razorpay': {
            if (!v.keyId || !v.keySecret) return reply.status(400).send({ ok: false, message: 'Key ID and Key Secret are required.' });
            const auth = Buffer.from(`${v.keyId}:${v.keySecret}`).toString('base64');
            const res = await fetch('https://api.razorpay.com/v1/payments?count=1', { headers: { Authorization: `Basic ${auth}` } });
            if (res.ok) return { ok: true, message: 'Razorpay credentials verified.' };
            return reply.status(400).send({ ok: false, message: 'Razorpay rejected these credentials.' });
          }
          /**
           * Airtel Money — OAuth2 client credentials, the same shape as PayPal.
           *
           * The five gateways above were all non-African. In a Dar es Salaam
           * clearing agency the rails that matter are mobile money, and they
           * were the ones with nothing behind them.
           */
          case 'airtel': {
            if (!v.clientId || !v.clientSecret) {
              return reply.status(400).send({ ok: false, message: 'Client ID and Client Secret are required.' });
            }
            const res = await fetch('https://openapi.airtel.africa/auth/oauth2/token', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: '*/*' },
              body: JSON.stringify({
                client_id: v.clientId,
                client_secret: v.clientSecret,
                grant_type: 'client_credentials',
              }),
            });
            const body: any = await res.json().catch(() => ({}));
            if (res.ok && body?.access_token) return { ok: true, message: 'Airtel Money credentials verified.' };
            return reply.status(400).send({
              ok: false,
              message: `Airtel Money rejected these credentials${body?.error_description ? `: ${body.error_description}` : '.'}`,
            });
          }

          /**
           * Vodacom M-Pesa (Tanzania, OpenAPI) — a real session request.
           *
           * The portal issues an API key and an RSA public key; the key is
           * RSA-encrypted with it to form the bearer token, and getSession
           * exchanges that for a session id. Doing the encryption here is what
           * makes this a genuine check rather than a format test: a wrong
           * public key or a wrong API key fails at Vodacom, not locally.
           *
           * Read-only — getSession moves no money.
           *
           * This case used to be keyed 'mpesa', but GATEWAYS' `id: 'mpesa'`
           * entry (Settings.tsx) is Safaricom's Daraja API and collects
           * consumerKey/consumerSecret/shortcode/passkey — different provider,
           * different fields entirely. This logic only ever matched the
           * apiKey/publicKey/serviceId fields GATEWAYS defines under
           * `id: 'vodacom'`, so a tenant configuring 'mpesa' was silently
           * testing against the wrong endpoint with fields that don't exist
           * on that form, and 'vodacom' fell through to the "not available"
           * default despite this case existing for exactly its shape.
           * Daraja now has its own real case below (see LENS-46).
           */
          case 'vodacom': {
            if (!v.apiKey || !v.publicKey) {
              return reply.status(400).send({ ok: false, message: 'API key and public key are required — both come from the M-Pesa developer portal.' });
            }
            let bearer: string;
            try {
              const pem = `-----BEGIN PUBLIC KEY-----\n${String(v.publicKey).replace(/\s+/g, '').replace(/(.{64})/g, '$1\n')}\n-----END PUBLIC KEY-----\n`;
              bearer = nodeCrypto.publicEncrypt(
                { key: pem, padding: nodeCrypto.constants.RSA_PKCS1_PADDING },
                Buffer.from(String(v.apiKey)),
              ).toString('base64');
            } catch {
              // A key that will not parse is the finding, and saying so beats
              // sending a malformed token and blaming Vodacom for the answer.
              return reply.status(400).send({ ok: false, message: 'That public key could not be read. Paste the base64 key exactly as the portal shows it.' });
            }

            const host = v.sandbox === 'false'
              ? 'https://openapi.m-pesa.com/openapi/ipg/v2/vodacomTZN/getSession/'
              : 'https://openapi.m-pesa.com/sandbox/ipg/v2/vodacomTZN/getSession/';
            const res = await fetch(host, {
              headers: { Authorization: `Bearer ${bearer}`, Origin: '*', 'Content-Type': 'application/json' },
            });
            const body: any = await res.json().catch(() => ({}));
            if (res.ok && body?.output_SessionID) {
              return { ok: true, message: `M-Pesa session established${v.sandbox === 'false' ? '' : ' (sandbox)'}.` };
            }
            return reply.status(400).send({
              ok: false,
              message: `M-Pesa refused the session${body?.output_ResponseDesc ? `: ${body.output_ResponseDesc}` : '.'}`,
            });
          }

          /**
           * Safaricom Daraja (Kenya/TZ M-Pesa STK Push & B2C) — real OAuth2
           * client-credentials token request against Daraja's own /oauth
           * endpoint. consumerKey/consumerSecret are the only two fields
           * this check actually needs; shortcode/passkey/initiatorName/
           * secCredential govern specific payment flows (STK push, B2C)
           * this read-only check never calls. See LENS-46 — this was the
           * genuinely missing half after 'vodacom' got its own correct
           * case; Daraja and Vodacom M-Pesa are different providers with
           * no field overlap and must not share a case.
           */
          case 'mpesa': {
            if (!v.consumerKey || !v.consumerSecret) {
              return reply.status(400).send({ ok: false, message: 'Consumer Key and Consumer Secret are required.' });
            }
            const auth = Buffer.from(`${v.consumerKey}:${v.consumerSecret}`).toString('base64');
            const host = v.sandbox === 'false'
              ? 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'
              : 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials';
            const res = await fetch(host, { headers: { Authorization: `Basic ${auth}` } });
            const body: any = await res.json().catch(() => ({}));
            if (res.ok && body?.access_token) {
              return { ok: true, message: `Safaricom Daraja credentials verified${v.sandbox === 'false' ? '' : ' (sandbox)'}.` };
            }
            return reply.status(400).send({
              ok: false,
              message: `Safaricom rejected these credentials${body?.errorMessage ? `: ${body.errorMessage}` : '.'}`,
            });
          }

          case 'paypal': {
            if (!v.clientId || !v.secret) return reply.status(400).send({ ok: false, message: 'Client ID and Client Secret are required.' });
            const auth = Buffer.from(`${v.clientId}:${v.secret}`).toString('base64');
            const res = await fetch('https://api-m.sandbox.paypal.com/v1/oauth2/token', {
              method: 'POST',
              headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
              body: 'grant_type=client_credentials',
            });
            if (res.ok) return { ok: true, message: 'PayPal credentials verified (sandbox).' };
            return reply.status(400).send({ ok: false, message: 'PayPal rejected these credentials.' });
          }
          default:
            return { ok: false, message: 'Live connection testing isn\'t available for this gateway yet — verify credentials directly with the provider.' };
        }
      } catch (e: any) {
        return reply.status(502).send({ ok: false, message: `Could not reach the provider: ${e.message}` });
      }
    }
  );

  // ── Per-seat license assignment (migration 383) ────────────────────
  // Settings ▸ Modules already toggles an app on/off for the whole tenant;
  // this narrows a tenant-enabled app to specific people. See
  // lib/app-license.ts for the enforcement side (checkEntitlement,
  // GET /v1/entitlements) this configures.

  fastify.get('/app-licenses', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const settingsRow = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const settings = settingsRow ? (typeof settingsRow.settings === 'string' ? JSON.parse(settingsRow.settings) : settingsRow.settings) : {};
      const restricted = (settings['restricted-apps'] as Record<string, boolean> | undefined) ?? {};

      const grants = await trx.selectFrom('user_app_access as a')
        .innerJoin('users as u', 'u.id', 'a.user_id')
        .select(['a.app_id', 'a.user_id', 'u.name as user_name', 'u.email as user_email'])
        .where('a.tenant_id', '=', user.tenant_id)
        .execute();

      return { restricted, grants };
    });
  });

  fastify.patch<{ Params: { appId: string }; Body: { restricted: boolean } }>(
    '/app-licenses/:appId',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request) => {
      const user = request.user;
      const { appId } = request.params;
      const { restricted } = z.object({ restricted: z.boolean() }).parse(request.body);
      return withTenant(user.tenant_id, async (trx) => {
        const settingsRow = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        const settings = settingsRow ? (typeof settingsRow.settings === 'string' ? JSON.parse(settingsRow.settings) : settingsRow.settings) : {};
        const restrictedApps = { ...((settings['restricted-apps'] as Record<string, boolean> | undefined) ?? {}) };
        if (restricted) restrictedApps[appId] = true; else delete restrictedApps[appId];
        settings['restricted-apps'] = restrictedApps;
        await trx.insertInto('tenant_settings').values({ tenant_id: user.tenant_id, settings: JSON.stringify(settings) })
          .onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings: JSON.stringify(settings) }))
          .execute();
        return { success: true };
      });
    }
  );

  fastify.post<{ Params: { appId: string }; Body: { user_id: string } }>(
    '/app-licenses/:appId/grant',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request, reply) => {
      const user = request.user;
      const { appId } = request.params;
      const { user_id } = z.object({ user_id: z.string().uuid() }).parse(request.body);
      return withTenant(user.tenant_id, async (trx) => {
        const target = await trx.selectFrom('users').select('id').where('id', '=', user_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!target) return reply.status(404).send({ error: 'User not found in this workspace.' });
        await trx.insertInto('user_app_access').values({ tenant_id: user.tenant_id, user_id, app_id: appId, granted_by: user.sub })
          .onConflict(oc => oc.columns(['tenant_id', 'user_id', 'app_id']).doNothing())
          .execute();
        return { success: true };
      });
    }
  );

  fastify.delete<{ Params: { appId: string; userId: string } }>(
    '/app-licenses/:appId/grant/:userId',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.SETTINGS_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (request) => {
      const user = request.user;
      const { appId, userId } = request.params;
      return withTenant(user.tenant_id, async (trx) => {
        await trx.deleteFrom('user_app_access')
          .where('tenant_id', '=', user.tenant_id).where('app_id', '=', appId).where('user_id', '=', userId)
          .execute();
        return { success: true };
      });
    }
  );
}
