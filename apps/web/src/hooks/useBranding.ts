import { createContext, useContext, useState, useEffect } from 'react';
import { apiFetch, BASE_URL } from '../lib/api.js';
import { setTitleSuffix } from '../lib/seo.js';
import { readDesignSystemVersion } from './useDesignSystem.js';
import { useOptionalAuth } from './useAuth.js';
import { storageGet, platformBrandingEntries, tenantBrandingEntries, type AppBrandingConfig } from '../lib/brandingEntries.js';

export { platformBrandingEntries, tenantBrandingEntries, type AppBrandingConfig };


/** Hudumika's own brand marks and accent, served statically from
 *  apps/web/public/brand. These are the defaults every branding getter falls
 *  back to — never a placeholder, always the real thing. */
export const BRAND_LOGO_LIGHT = '/brand/hudumika-logo-light.png';
export const BRAND_LOGO_DARK  = '/brand/hudumika-logo-dark.png';
export const BRAND_ICON       = '/brand/hudumika-icon.png';
export const BRAND_ACCENT     = '#1257c6';

// #0b1e3a was the old built-in fallback, not a colour taken from Hudumika's
// actual mark. Normalising only that exact legacy value updates existing
// workspaces while preserving every genuinely customised tenant/app colour.
function currentBrandAccent(value: string | null | undefined, fallback: string): string {
  return !value || value.toLowerCase() === '#0b1e3a' ? fallback : value;
}

/**
 * Platform branding the Next server already has (GET /v1/platform/branding),
 * for a page it renders itself (phase 2d). Under <BrandingSeedContext> the
 * first render uses these values instead of this browser's stored copy, so it
 * matches the server's HTML; the usual refresh then runs after mount.
 */
export interface BrandingSeed {
  platformName?: string; platformTagline?: string; logoLight?: string; logoDark?: string;
  logoVerticalLight?: string; logoVerticalDark?: string; favicon?: string; accentColor?: string;
  supportEmail?: string; loginHeadline?: string; loginSubtext?: string; loginBgStyle?: string;
  /** Stored-branding keys exactly as this browser would hold them after its
   *  branding sync (platformBrandingEntries + tenantBrandingEntries below):
   *  per-app colours, names and logos, and the workspace's own branding. A
   *  key present here wins over the named fields; null means "not set". */
  values?: Record<string, string | null>;
}
export const BrandingSeedContext = createContext<BrandingSeed | null>(null);

const SEED_KEYS: Record<string, Exclude<keyof BrandingSeed, 'values'>> = {
  hudumika_platform_name: 'platformName', hudumika_platform_tagline: 'platformTagline',
  hudumika_brand_logo_light: 'logoLight', hudumika_brand_logo_dark: 'logoDark',
  hudumika_brand_logo_vertical_light: 'logoVerticalLight', hudumika_brand_logo_vertical_dark: 'logoVerticalDark',
  hudumika_brand_favicon: 'favicon', hudumika_email_accent: 'accentColor', hudumika_support_email: 'supportEmail',
  hudumika_login_headline: 'loginHeadline', hudumika_login_subtext: 'loginSubtext', hudumika_login_bg: 'loginBgStyle',
};
const seedGetter = (seed: BrandingSeed) => (key: string) => {
  if (seed.values && key in seed.values) return seed.values[key] ?? null;
  const field = SEED_KEYS[key];
  return (field && seed[field]) || null;
};

export interface BrandingState {
  platformName:  string;
  platformTagline: string;
  logoLight:     string;
  logoDark:      string;
  logoVerticalLight: string;
  logoVerticalDark: string;
  favicon:       string;
  loginHeadline: string;
  loginSubtext:  string;
  loginBgStyle:  'navy' | 'teal' | 'gradient' | 'white';
  accentColor:   string;
  supportEmail?: string;
  getAppColor:   (id: string, fallback?: string) => string;
  getAppLogo:    (id: string) => string;
  getAppName:    (id: string, fallback?: string) => string;
  getAppSlogan:  (id: string, fallback?: string) => string;
}

export function applyWorkspaceBranding(state: BrandingState): void {
  // Branding owns the suffix, not the whole title. It used to assign
  // document.title outright, which ran on every branding apply and overwrote
  // whatever the page had set — so even the handful of pages calling
  // usePageSEO ended up showing just the platform name in the tab.
  setTitleSuffix(state.platformName || 'Hudumika');

  // Update Favicon
  let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  if (state.favicon) {
    link.href = state.favicon;
  } else {
    // Default fallback favicon or let it be
    link.href = '/favicon.ico';
  }
}

/**
 * platformOnly: skips every `hudumika_tenant_*` lookup for identity fields
 * (name/logo/favicon) — used by every pre-auth page (see PLATFORM-ONLY
 * BRANDING RULE below). Without this flag, a currently-valid tenant session
 * (or a tenant-branding key that outlived one — see login_pages hudumika_
 * tenant_* logout-cleanup fix) makes the *shared* sign-in/sign-up/forgot-
 * password/etc. surface show one specific company's logo instead of the
 * platform's own — wrong even when the cleanup is working correctly,
 * because a still-logged-in tenant admin visiting /auth/forgot-password
 * has a perfectly valid session, and would see their own logo there by
 * design if this flag didn't exist.
 */
function readBranding(platformOnly = false, get: (key: string) => string | null = storageGet): BrandingState {
  return {
    // A tenant's workspace name wins inside their workspace; the platform
    // name remains the fallback there. Pre-auth pages never see the tenant
    // value at all — see the platformOnly comment above.
    platformName:    (platformOnly ? null : get('hudumika_tenant_name'))
                     ?? get('hudumika_platform_name')    ?? 'Hudumika',
    platformTagline: get('hudumika_platform_tagline') ?? 'Smart Business, Simplified.',
    // The real brand marks ship as static assets so a cold load — an
    // incognito window, a cleared cache, an unreachable API — paints
    // Hudumika's own logo immediately, instead of nothing (or, as it used
    // to, a stand-in built from Google's four brand colours). The stored
    // branding still wins the moment it arrives, so a tenant/SuperAdmin
    // logo is unaffected — for a page not marked platformOnly, that is.
    logoLight:       (platformOnly ? null : get('hudumika_tenant_logo_light'))
                     ?? get('hudumika_brand_logo_light') ?? BRAND_LOGO_LIGHT,
    logoDark:        (platformOnly ? null : get('hudumika_tenant_logo_dark'))
                     ?? get('hudumika_brand_logo_dark')  ?? BRAND_LOGO_DARK,
    logoVerticalLight: (platformOnly ? null : get('hudumika_tenant_logo_vertical_light')) ?? get('hudumika_brand_logo_vertical_light') ?? '',
    logoVerticalDark: (platformOnly ? null : get('hudumika_tenant_logo_vertical_dark')) ?? get('hudumika_brand_logo_vertical_dark') ?? '',
    favicon:         (platformOnly ? null : get('hudumika_tenant_favicon'))
                     ?? get('hudumika_brand_favicon')    ?? BRAND_ICON,
    loginHeadline:   get('hudumika_login_headline')   ?? 'Welcome back',
    loginSubtext:    get('hudumika_login_subtext')    ?? 'Sign in to your Hudumika workspace',
    loginBgStyle:    (get('hudumika_login_bg') as 'navy'|'teal'|'gradient'|'white') ?? 'white',
    // Hudumika navy — the platform's real accent, and what the stored
    // branding record holds. Was a teal (#0d7a6b) that matched nothing.
    accentColor:     currentBrandAccent(get('hudumika_email_accent'), BRAND_ACCENT),
    supportEmail:    get('hudumika_support_email')    ?? '',
    /**
     * Resolution order: design system v2's ("Mellon" in the SuperAdmin UI —
     * see useDesignSystem.ts) fixed color (if active — see below), else the
     * tenant's own colour for this app, then the platform's, then the
     * tenant's overall accent, then the caller's default.
     *
     * The tenant accent sits *below* any per-app colour on purpose. Apps are
     * deliberately different colours — that is why one page header renders
     * orange in ClearOS and green in Admin — so a workspace accent fills in
     * where no app colour has been chosen rather than flattening them all.
     *
     * Mellon (v2) short-circuits all of that. Every one of the ~8 call sites that read
     * getAppColor() directly as a JS value (AppSidebar's nav icon, AppHeader's
     * launcher icon and clock accent, AppLauncher's grid, WorkspaceHome's app
     * tiles) goes through this single function — patching it here, rather
     * than each call site or only the CSS-variable pipeline in
     * WorkspaceApp.tsx, is what makes "one fixed color, no per-app
     * exceptions" actually hold everywhere at once.
     */
    getAppColor: (id, fallback = '#64748b') => {
      const dsv = readDesignSystemVersion();
      if (dsv.version === 'v2') return dsv.v2Color;
      const stored = get(`hudumika_tenant_app_color_${id}`)
        ?? get(`hudumika_app_color_${id}`)
        ?? get('hudumika_tenant_accent');
      return currentBrandAccent(stored, fallback);
    },
    // Returns the API URL for logos served from the backend so that large
    // images never have to live in localStorage (whose ~5 MB quota they bust).
    // A timestamp token stored on successful save busts the browser cache when
    // a new image is uploaded; absence of the token means no logo is set.
    getAppLogo: (id) => {
      const ts = get(`hudumika_app_logo_ts_${id}`);
      if (ts) return `${BASE_URL}/v1/platform/branding/app-icon/${id}?t=${ts}`;
      return '';
    },
    getAppName:      (id, fallback = '') => get(`hudumika_app_name_${id}`) ?? fallback,
    getAppSlogan:    (id, fallback = '') => get(`hudumika_app_slogan_${id}`) ?? fallback,
  };
}


/**
 * Saves branding to the backend. Throws on failure — callers must handle this
 * (e.g. show an error) rather than swallow it, since a silently-failed save
 * looks identical to a successful one until someone notices stale data later.
 */
export async function pushBranding(state: Partial<BrandingState> & { apps?: Record<string, AppBrandingConfig> }): Promise<void> {
  await apiFetch('/v1/platform/branding', {
    method: 'PUT',
    body: JSON.stringify(state),
  });
  invalidateBrandingCache();
}

/**
 * Save this workspace's own branding. Throws on failure, like pushBranding —
 * a silently-failed save looks identical to a successful one.
 */
export async function pushTenantBranding(
  state: Record<string, unknown> & { apps?: Record<string, { color?: string }> },
): Promise<void> {
  await apiFetch('/v1/settings/branding', { method: 'PUT', body: JSON.stringify(state) });
  invalidateBrandingCache();
  // The same event the SuperAdmin view fires, so every mounted useBranding
  // re-reads without a reload.
  window.dispatchEvent(new Event('hudumika-brand-updated'));
}

/**
 * ══════════════════════════════════════════════════════════════════════
 * PLATFORM-ONLY BRANDING RULE — every pre-auth page (Login.tsx's Login and
 * AuthCard, OndiLogin.tsx, OnboardingWizard.tsx, and any new sign-in/sign-
 * up/forgot-password/reset/accept-invite/verify page added later) must call
 * `useBranding(true)`, never bare `useBranding()`. These pages are the
 * platform's own shared front door — reachable before anyone has identified
 * a workspace, and by someone who *is* mid-session in one — so they show
 * Hudumika's own logo/name (SuperAdmin's platform branding, or the real
 * static BRAND_LOGO_* / BRAND_ICON assets if even that's unset), never a
 * tenant's own uploaded logo. A page inside the authenticated workspace
 * shell (where a tenant's own white-label branding is the *correct*, wanted
 * behavior) is the only place bare `useBranding()` belongs.
 * ══════════════════════════════════════════════════════════════════════
 *
 * SUPER_ADMIN is a platform operator, not a member of any one company (see
 * UserRole's own "Platform operator — all tenants" comment) — its user row
 * still carries a real tenant_id for referential-integrity reasons, but that
 * tenant's white-labeling is not this session's identity. So a SUPER_ADMIN
 * session is treated as platformOnly everywhere, regardless of what each
 * call site passes, the same way every pre-auth page already is — this is
 * what stops a SuperAdmin's own hub header/favicon from showing whatever
 * logo the one tenant their account happens to sit under has uploaded.
 */

/**
 * One branding request shared by every mounted useBranding().
 *
 * Forty components call useBranding(), and each used to fetch both branding
 * endpoints on mount — six platform and six tenant requests on one cold page
 * load (perf audit 2026-11-16). These share one in-flight request per kind and
 * reuse it for BRANDING_TTL_MS; a save in this tab clears it (pushBranding,
 * pushTenantBranding), and other sessions pick changes up on their next fetch.
 * The tenant entry is keyed by tenant and user, and a response that lands after
 * the session moved to another workspace is dropped instead of written.
 */

/** Writes stored-branding entries: a string is stored, null is removed. */
function writeEntries(entries: Record<string, string | null>): void {
  for (const [key, value] of Object.entries(entries)) {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* quota or blocked storage */ }
  }
}



const BRANDING_TTL_MS = 5 * 60_000;
let platformSync: { at: number; done: Promise<void> } | null = null;
let tenantSync: { key: string; at: number; done: Promise<void> } | null = null;

export function invalidateBrandingCache(): void {
  platformSync = null;
  tenantSync = null;
}

function syncPlatformBranding(): Promise<void> {
  if (platformSync && Date.now() - platformSync.at < BRANDING_TTL_MS) return platformSync.done;
  const done = apiFetch('/v1/platform/branding').then((data: any) => {
    if (!data) return;
    writeEntries(platformBrandingEntries(data));
  }).catch(() => { platformSync = null; });
  platformSync = { at: Date.now(), done };
  return done;
}

function syncTenantBranding(key: string): Promise<void> {
  if (tenantSync && tenantSync.key === key && Date.now() - tenantSync.at < BRANDING_TTL_MS) return tenantSync.done;
  const done = apiFetch('/v1/settings/branding').then((t: any) => {
    if (tenantSync?.key !== key) return; // the session changed workspace mid-flight
    if (!t || typeof t !== 'object') return;
    writeEntries(tenantBrandingEntries(t));
  }).catch(() => {
    // A workspace with no branding of its own is the ordinary case, and an
    // unreachable API must not blank the platform's.
    if (tenantSync?.key === key) tenantSync = null;
  });
  tenantSync = { key, at: Date.now(), done };
  return done;
}

export function useBranding(platformOnly = false): BrandingState {
  const user = useOptionalAuth()?.user ?? null;
  const seed = useContext(BrandingSeedContext);
  const effectivePlatformOnly = platformOnly || user?.role === 'SUPER_ADMIN';
  const tenantKey = user ? `${(user as any).tenant_id ?? ''}:${user.id}` : '';
  const [state, setState] = useState<BrandingState>(() => readBranding(effectivePlatformOnly, seed ? seedGetter(seed) : storageGet));

  useEffect(() => {
    applyWorkspaceBranding(state);

    const handler = () => {
      const newState = readBranding(effectivePlatformOnly);
      setState(newState);
      applyWorkspaceBranding(newState);
    };
    // Same-tab updates (this tab just saved something in BrandingView).
    window.addEventListener('hudumika-brand-updated', handler);
    // Cross-tab updates: the native 'storage' event fires in *other* open tabs
    // whenever any of them writes to localStorage — e.g. a tab already open on
    // the hub page picks up a logo/name change saved from a SuperAdmin tab,
    // without needing a manual reload.
    const storageHandler = (e: StorageEvent) => {
      if (e.key && e.key.startsWith('hudumika_')) handler();
    };
    window.addEventListener('storage', storageHandler);

    // Populate localStorage from the API (the shared source of truth), which
    // useBranding's getters read synchronously. One request per kind is shared
    // by every mounted instance — see syncPlatformBranding above.
    let live = true;
    syncPlatformBranding().then(() => { if (live) handler(); });

    /**
     * The workspace's own branding, layered on top — skipped entirely for a
     * platformOnly caller (every pre-auth page). Not just "fetched but
     * ignored": a page that has declared it will never show tenant
     * branding has no reason to hold an authenticated session's identity
     * fields in memory at all, and skipping the call outright means a
     * still-logged-in tenant admin's browser never even writes
     * hudumika_tenant_* here from this page — nothing for a later
     * *non*-platformOnly page in the same tab to accidentally inherit
     * stale-but-technically-fresh.
     *
     * Written to its own key namespace rather than over the platform's, so the
     * two stay distinguishable: clearing a tenant logo falls back to the
     * platform's rather than to nothing. Fetched separately because the platform
     * call above is public and this one needs a session.
     */
    if (!effectivePlatformOnly && tenantKey) {
      syncTenantBranding(tenantKey).then(() => { if (live) handler(); });
    }

    return () => {
      live = false;
      window.removeEventListener('hudumika-brand-updated', handler);
      window.removeEventListener('storage', storageHandler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePlatformOnly, tenantKey]);

  return state;
}
