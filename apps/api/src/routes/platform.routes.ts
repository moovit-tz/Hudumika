import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dbPlatform } from '../db/client.js';
import { platformAdminRule, auditPlatformAdminMutations } from '../services/platform-admin-access.js';
import { sql } from 'kysely';
import { readGlobalSettingKey, getPublicPlatformBranding, invalidatePlatformSettingsCache } from '../lib/platform-settings.js';

const GLOBAL_TENANT_ID = '00000000-0000-0000-0000-000000000000';

// Each of these settings blobs is a genuinely dynamic, deeply-nested shape
// (branding per app, arbitrary design tokens, SEO tags, a workspace list) —
// SUPER_ADMIN-only already gates every write below, so these schemas exist
// to guarantee the body is really an object/array before it's spread or
// iterated, not to police individual field shapes.
const brandingPatchSchema = z.record(z.string(), z.any());
const tabsTokensSchema = z.object({
  variant: z.enum(['underline', 'pill', 'segmented', 'boxed', 'outline', 'lifted']),
  radius: z.number().min(0).max(999),
  height: z.number().min(24).max(96),
  size: z.number().min(9).max(32),
}).partial();
const designTokensPatchSchema = z.object({
  tabs: tabsTokensSchema.optional(),
}).passthrough();
const seoPatchSchema = z.record(z.string(), z.any());
const workspacesPatchSchema = z.array(z.record(z.string(), z.any()));
const stirlingPdfPatchSchema = z.object({
  baseUrl: z.string().optional(),
});
const designSystemVersionPatchSchema = z.object({
  version: z.enum(['v1', 'v2', 'v3']).optional(),
  v2Color: z.string().optional(),
});

/**
 * Platform-wide branding — one look per app, set by a SuperAdmin, visible to
 * every tenant. Stored under a 'branding' key on the GLOBAL_TENANT_ID row of
 * tenant_settings (the same sentinel-row pattern used by /v1/superadmin/settings).
 */
export async function platformRoutes(fastify: FastifyInstance) {
  auditPlatformAdminMutations(fastify);
  // Reads of these settings come from a cached snapshot (lib/platform-settings.ts).
  // Any write through this plugin clears it before the response is sent, so the
  // saving admin's next read — and App Configurator's — sees the change at once.
  fastify.addHook('onSend', async (request, _reply, payload) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') invalidatePlatformSettingsCache();
    return payload;
  });

  // GET is public — even the pre-login screen needs the platform logo/name.
  // Public, and fetched by every page. Each app's logo is stored as a base64
  // data URI (up to ~1.4 MB each, ~9 MB in all), but the client only needs to
  // know a logo exists: it loads the image from /branding/app-icon/:appId. So
  // the bytes are replaced in SQL — they never leave Postgres — by that URL and
  // a short content hash the client uses to cache-bust only when the logo
  // actually changes (perf audit 2026-11-16).
  fastify.get('/branding', async () => getPublicPlatformBranding());

  fastify.put('/branding', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = brandingPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const existing = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const existingBranding = existing.branding || {};

    // `apps` is a per-appId map of per-app config — merge two levels deep so
    // saving one app's fields doesn't wipe other apps, or other fields on the same app.
    const mergedApps: Record<string, any> = { ...(existingBranding.apps || {}) };
    for (const [appId, cfg] of Object.entries(body.apps || {})) {
      mergedApps[appId] = { ...(mergedApps[appId] || {}), ...(cfg as object) };
    }
    // Logo bytes go to platform_branding_assets (migration 937); the settings
    // row keeps only the icon URL and a content hash for cache-busting.
    for (const [appId, cfg] of Object.entries(body.apps || {})) {
      if (!/^[a-z0-9_-]{1,32}$/.test(appId) || !cfg || typeof cfg !== 'object' || !('logo' in cfg)) continue;
      const logo = (cfg as any).logo;
      // The client echoing back the icon URL it was given means "unchanged".
      if (typeof logo === 'string' && /\/v1\/platform\/branding\/app-icon\/[a-z0-9_-]+(\?.*)?$/.test(logo) && logo.split('?')[0].endsWith(`/app-icon/${appId}`)) {
        mergedApps[appId] = { ...mergedApps[appId], logo: `/v1/platform/branding/app-icon/${appId}`, logoVersion: (existingBranding.apps?.[appId]?.logoVersion) ?? mergedApps[appId].logoVersion };
        continue;
      }
      const m = typeof logo === 'string' ? logo.match(/^data:([^;,]+)?[^,]*;base64,(.*)$/s) : null;
      if (m) {
        const data = Buffer.from(m[2], 'base64');
        const version = createHash('md5').update(logo).digest('hex').slice(0, 12);
        await dbPlatform.insertInto('platform_branding_assets').values({ app_id: appId, mime: m[1] || 'image/png', data, version })
          .onConflict(oc => oc.column('app_id').doUpdateSet({ mime: m[1] || 'image/png', data, version, updated_at: new Date() })).execute();
        mergedApps[appId] = { ...mergedApps[appId], logo: `/v1/platform/branding/app-icon/${appId}`, logoVersion: version };
      } else {
        // Cleared, or replaced by a plain URL: the stored bytes must not shadow it.
        await dbPlatform.deleteFrom('platform_branding_assets').where('app_id', '=', appId).execute();
        const { logoVersion: _drop, ...rest } = mergedApps[appId];
        mergedApps[appId] = rest;
      }
    }
    const mergedBranding = { ...existingBranding, ...body, apps: mergedApps };
    const patch = JSON.stringify({ branding: mergedBranding });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return mergedBranding;
  });

  // Public endpoint — serves the stored per-app icon bytes so the frontend can
  // reference a real URL instead of embedding large base64 data URIs in
  // localStorage (which has a ~5 MB quota and breaks multi-app logo propagation
  // when any single logo nears that ceiling). Cache-Control is intentionally
  // short (1 h) so a newly uploaded logo is visible quickly without a forced reload.
  fastify.get('/branding/app-icon/:appId', async (request, reply) => {
    const { appId } = (request.params as { appId: string });
    if (!/^[a-z0-9_-]{1,32}$/.test(appId)) return reply.code(404).send();

    const asset = await dbPlatform.selectFrom('platform_branding_assets').select(['mime', 'data', 'version'])
      .where('app_id', '=', appId).executeTakeFirst();
    if (asset) {
      reply.header('content-type', asset.mime);
      reply.header('cache-control', 'public, max-age=3600');
      reply.header('etag', `"${asset.version}"`);
      return reply.send(asset.data);
    }

    // Not moved yet (a plain URL, or a logo saved before migration 937).
    const row = await dbPlatform.selectFrom('tenant_settings')
      .select(sql<string | null>`settings->'branding'->'apps'->${appId}::text->>'logo'`.as('logo'))
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const logo: string | undefined = row?.logo ?? undefined;
    if (!logo) return reply.code(404).send();

    if (logo.startsWith('data:')) {
      const commaIdx = logo.indexOf(',');
      const header   = logo.slice(0, commaIdx);
      const data     = logo.slice(commaIdx + 1);
      const mime     = header.match(/^data:([^;]+)/)?.[1] ?? 'image/png';
      reply.header('content-type', mime);
      reply.header('cache-control', 'public, max-age=3600');
      return reply.send(Buffer.from(data, 'base64'));
    }
    // Plain URL stored (e.g. an http(s) link) — redirect the browser to it.
    return reply.redirect(logo, 302);
  });

  // ── Design tokens — platform-wide, SuperAdmin-controlled design system.
  // Same sentinel-row pattern as branding above, stored under a sibling
  // 'design-tokens' key so the two never clobber each other (the settings
  // || jsonb merge below is per top-level key).
  fastify.get('/design-tokens', async (request, reply) => {
    return (await readGlobalSettingKey('design-tokens')) || {};
  });

  fastify.put('/design-tokens', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = designTokensPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const existing = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const existingTokens = existing['design-tokens'] || {};

    const mergedTokens = { ...existingTokens, ...body };
    const patch = JSON.stringify({ 'design-tokens': mergedTokens });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return mergedTokens;
  });

  // ── Design system version — v1 (today's flexible per-app/per-tenant
  // theming, unchanged) vs v2 (one fixed brand color platform-wide, no
  // per-app or per-tenant variation) vs v3 (reserved for a future version,
  // not yet built). Deliberately its own key rather than folded into
  // design-tokens: switching versions must never touch — and switching back
  // to v1 must exactly restore — whatever theme/branding data was already
  // saved there. Same sentinel-row pattern as branding/design-tokens above.
  // GET is public: every page (including pre-login) needs to know which
  // version is active to render the right brand color.
  fastify.get('/design-system-version', async (request, reply) => {
    return (await readGlobalSettingKey('design-system-version')) || { version: 'v1', v2Color: '#141e33' };
  });

  fastify.put('/design-system-version', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = designSystemVersionPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const existing = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const existingVersion = existing['design-system-version'] || { version: 'v1', v2Color: '#141e33' };

    const merged = { ...existingVersion, ...body };
    const patch = JSON.stringify({ 'design-system-version': merged });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return merged;
  });

  // ── Stirling-PDF (self-hosted PDF toolkit, github.com/Stirling-Tools/
  // Stirling-PDF) base URL — one platform-wide endpoint, not per-tenant.
  // GET only requires a login, not SUPER_ADMIN: StirlingPdfTools.tsx calls
  // this for any authenticated user who opens "PDF Tools" in the eSign
  // editor, to learn whether the feature is configured at all and, if so,
  // to show the connected endpoint — the same "needed client-side just to
  // render the panel" reasoning nutrient-license's own GET used to document
  // before Nutrient was removed in favor of this. Only PUT (actually
  // changing the endpoint) is SuperAdmin-only. Same sentinel-row pattern as
  // design-system-version above.
  fastify.get('/stirling-pdf', { preHandler: fastify.authenticate }, async (request, reply) => {
    return (await readGlobalSettingKey('stirling-pdf')) || { baseUrl: null };
  });

  fastify.put('/stirling-pdf', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = stirlingPdfPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const existing = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const existingConfig = existing['stirling-pdf'] || { baseUrl: null };

    const merged = { ...existingConfig, ...body };
    const patch = JSON.stringify({ 'stirling-pdf': merged });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return merged;
  });

  // Same sentinel-row pattern as branding/design-tokens above, stored under a
  // sibling 'seo' key. GET is public — tracking tags and verification meta
  // tags must render on pre-login pages (/signup, /track/shared/:token) too.
  fastify.get('/seo', async (request, reply) => {
    return (await readGlobalSettingKey('seo')) || {};
  });

  // Writes execute arbitrary script platform-wide via customHeadScripts/
  // customBodyScripts by design (that's the point of a tag-manager feature) —
  // SUPER_ADMIN-only must never be loosened to a tenant/company-admin role.
  fastify.put('/seo', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = seoPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    const existing = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const existingSeo = existing.seo || {};

    const mergedSeo = { ...existingSeo, ...body };
    const patch = JSON.stringify({ seo: mergedSeo });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return mergedSeo;
  });

  // ── Workspaces — platform-wide application list
  fastify.get('/workspaces', async (request, reply) => {
    return (await readGlobalSettingKey('workspaces')) || [];
  });

  fastify.put('/workspaces', {
    preHandler: [fastify.authenticate, platformAdminRule('superadmin')],
  }, async (request, reply) => {
    const body = workspacesPatchSchema.parse(request.body);

    const row = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', GLOBAL_TENANT_ID)
      .executeTakeFirst();
    
    // We just overwrite the existing array with the new one
    const patch = JSON.stringify({ 'workspaces': body });

    const exists = await dbPlatform.selectFrom('tenant_settings').select('id').where('tenant_id', '=', GLOBAL_TENANT_ID).executeTakeFirst();
    if (exists) {
      await sql`UPDATE tenant_settings SET settings = settings || ${patch}::jsonb, updated_at = NOW() WHERE tenant_id = ${GLOBAL_TENANT_ID}`.execute(dbPlatform);
    } else {
      await dbPlatform.insertInto('tenant_settings').values({ tenant_id: GLOBAL_TENANT_ID, settings: patch }).execute();
    }

    return body;
  });
}
