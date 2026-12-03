/* Pure stored-branding helpers (no React): shared by useBranding in the
 * browser and by the Next server, which builds a BrandingSeed with them for
 * the pages it renders (apps/next/app/(products)). */

/** localStorage that answers null where there is none (the Next server) or
 *  where it throws (a private window, blocked site data). */
export function storageGet(key: string): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
}

export interface AppBrandingConfig {
  name?: string;
  slogan?: string;
  color?: string;
  logo?: string;
  /** Content hash of the stored logo, so icon URLs only change when the logo does. */
  logoVersion?: string;
}

/**
 * The stored-branding keys a GET /v1/platform/branding response sets (string)
 * or clears (null); keys it leaves alone are absent. Pure, so the Next server
 * can build the same values into a BrandingSeed. `get` reads what is already
 * stored (the accent override and logo version depend on it).
 */
export function platformBrandingEntries(data: any, get: (key: string) => string | null = storageGet): Record<string, string | null> {
  const e: Record<string, string | null> = {};
  if (data.platformName) e.hudumika_platform_name = data.platformName;
  if (data.platformTagline) e.hudumika_platform_tagline = data.platformTagline;
  if (data.logoLight) e.hudumika_brand_logo_light = data.logoLight;
  e.hudumika_brand_logo_vertical_light = data.logoVerticalLight || null;
  e.hudumika_brand_logo_vertical_dark = data.logoVerticalDark || null;
  if (data.logoDark) e.hudumika_brand_logo_dark = data.logoDark;
  if (data.favicon) e.hudumika_brand_favicon = data.favicon;
  if (data.loginHeadline) e.hudumika_login_headline = data.loginHeadline;
  if (data.loginSubtext) e.hudumika_login_subtext = data.loginSubtext;
  if (data.loginBgStyle) e.hudumika_login_bg = data.loginBgStyle;
  if (data.supportEmail) e.hudumika_support_email = data.supportEmail;
  // Only update hudumika_email_accent from the API if it hasn't been
  // explicitly set to something different via the Identity section — the
  // Identity "Accent Color" field is an intentional per-tenant override of
  // brand.primary, and the two are kept in sync by BrandingView's saveIdentity.
  if (data.accentColor) {
    const existing = get('hudumika_email_accent');
    if (!existing || existing.toLowerCase() === '#0b1e3a') e.hudumika_email_accent = data.accentColor;
  }
  for (const [appId, cfg] of Object.entries((data.apps ?? {}) as Record<string, AppBrandingConfig>)) {
    if (cfg.name) e[`hudumika_app_name_${appId}`] = cfg.name;
    if (cfg.slogan) e[`hudumika_app_slogan_${appId}`] = cfg.slogan;
    if (cfg.color) e[`hudumika_app_color_${appId}`] = cfg.color;
    // A version token, so getAppLogo() returns the API URL rather than raw
    // base64 in localStorage (which blows the ~5 MB quota). The server's
    // content hash keeps the icon URL stable (cacheable) until the logo
    // changes; older servers send none, so the stored token is kept.
    if (cfg.logo) e[`hudumika_app_logo_ts_${appId}`] = cfg.logoVersion ?? get(`hudumika_app_logo_ts_${appId}`) ?? String(Date.now());
    else if (cfg.logo === null || cfg.logo === '') e[`hudumika_app_logo_ts_${appId}`] = null;
    // Clean up any stale base64 blob written by an older build.
    e[`hudumika_app_logo_${appId}`] = null;
  }
  return e;
}

/** The stored-branding keys a GET /v1/settings/branding (the workspace's
 *  own branding) response sets or clears. Pure, like platformBrandingEntries. */
export function tenantBrandingEntries(t: any): Record<string, string | null> {
  const v = (value: unknown) => (value ? String(value) : null);
  const e: Record<string, string | null> = {
    hudumika_tenant_name: v(t.workspaceName),
    hudumika_tenant_logo_light: v(t.logoLight),
    hudumika_tenant_logo_dark: v(t.logoDark),
    hudumika_tenant_logo_vertical_light: v(t.logoVerticalLight),
    hudumika_tenant_logo_vertical_dark: v(t.logoVerticalDark),
    hudumika_tenant_favicon: v(t.favicon),
    hudumika_tenant_accent: v(t.accentColor),
  };
  for (const [appId, cfg] of Object.entries((t.apps ?? {}) as Record<string, { color?: string }>)) {
    e[`hudumika_tenant_app_color_${appId}`] = v(cfg?.color);
  }
  return e;
}
