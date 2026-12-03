import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import type { SafeUser, StaffMe } from '@hudumika/types';
import { normalizeEntitlements } from '../../../web/src/lib/entitlements';
import type { BrandingSeed } from '../../../web/src/hooks/useBranding';
import { platformBrandingEntries, tenantBrandingEntries } from '../../../web/src/lib/brandingEntries';
import { LANGUAGE_COOKIE, resolveLocale } from '../../../web/src/i18n/locale';
import { platformBranding } from '../../lib/platform-branding';
import { routeMetadata } from '../../lib/route-metadata';
import { apiAsVisitor, sessionUser } from '../../lib/session';
import { ClientApp } from '../[[...slug]]/client-app';
import { ProductPage } from './product-page';
import { PRODUCTS, canOpen, isExcluded, type ProductId } from './products';

/**
 * Runs while the HTML is parsed, before the app paints: the stored layout
 * width (AppHeader writes data-layout from the same key), and the idle lock.
 * A tab that was locked keeps the app hidden until the lock screen mounts
 * (useIdleLock removes the class), so reloading it never shows the page.
 */
const PRE_PAINT = `(function(){try{var d=document.documentElement;if(localStorage.getItem('layout')!=='boxed')d.setAttribute('data-layout','full');if(localStorage.getItem('hudumika_locked')==='1')d.classList.add('idle-locked');}catch(e){}})();`;

/**
 * A signed-in product on its own Next route (phase 2d). The server reads,
 * with the visitor's session (lib/session.ts), what the product's first
 * render needs — the account, the tenant's entitlements, the platform and
 * workspace branding, the language — and renders the shell (sidebar,
 * header, page frame) into the HTML.
 *
 * Every case the server can't or shouldn't decide is handed to the
 * browser-only app, exactly as before: no session or an expired token (the
 * browser refreshes it or shows sign-in), a role the product doesn't allow
 * (the app redirects), an organisation-portal session (it takes precedence
 * in the app), or an API that didn't answer.
 */
export async function renderProduct(id: ProductId, path: string[]) {
  const product = PRODUCTS[id];
  if (isExcluded(product, '/' + path.join('/'))) return <ClientApp />;
  const jar = await cookies();
  if (jar.get('hudumika_org_access')) return <ClientApp />;
  const user = await sessionUser();
  if (!user || !canOpen(product, user.role)) return <ClientApp />;

  const h = await headers();
  const [rawEntitlements, platform, tenant, staffMe] = await Promise.all([
    apiAsVisitor<unknown>('/v1/entitlements'),
    platformBranding(),
    apiAsVisitor<Record<string, unknown>>('/v1/settings/branding'),
    // Not staff, or no access: null, and the console checks in the browser.
    id === 'console' ? apiAsVisitor<StaffMe>('/v1/staff/me') : Promise.resolve(null),
  ]);
  if (!rawEntitlements) return <ClientApp />;

  const branding: BrandingSeed = {
    platformName: platform.platformName,
    logoLight: platform.logoLight,
    accentColor: platform.accentColor,
    values: {
      ...(platform.raw ? platformBrandingEntries(platform.raw, () => null) : {}),
      ...(tenant ? tenantBrandingEntries(tenant) : {}),
    },
  };
  const lng = resolveLocale({ cookie: jar.get(LANGUAGE_COOKIE)?.value, acceptLanguage: h.get('accept-language') });

  return (
    <>
    <script dangerouslySetInnerHTML={{ __html: PRE_PAINT }} />
    <ProductPage
      id={id}
      user={user as SafeUser}
      entitlements={normalizeEntitlements(rawEntitlements)}
      branding={branding}
      lng={lng}
      staffMe={staffMe}
    />
    </>
  );
}

/**
 * The welcome / sign-in page at "/" for a visitor with no session at all.
 * A visitor whose access token has expired but who still holds a refresh
 * cookie (or an organisation-portal session) is really signed in: the
 * browser-only app renews the session and shows their page, as before.
 */
export async function renderSignIn() {
  const jar = await cookies();
  if (['hudumika_access', 'hudumika_refresh', 'hudumika_org_access', 'hudumika_org_refresh'].some(n => jar.get(n))) return <ClientApp />;
  const [h, platform] = await Promise.all([headers(), platformBranding()]);
  const branding: BrandingSeed = {
    platformName: platform.platformName,
    logoLight: platform.logoLight,
    accentColor: platform.accentColor,
    values: platform.raw ? platformBrandingEntries(platform.raw, () => null) : {},
  };
  const lng = resolveLocale({ cookie: jar.get(LANGUAGE_COOKIE)?.value, acceptLanguage: h.get('accept-language') });
  return <ProductPage id="signin" user={null} entitlements={null} branding={branding} lng={lng} />;
}

/** Title from the route, as for every page; never indexed (per-account). */
export async function productMetadata(path: string[]): Promise<Metadata> {
  const h = await headers();
  const meta = await routeMetadata(h.get('x-forwarded-host') ?? h.get('host') ?? '', h.get('x-forwarded-proto') ?? 'http', path);
  return { ...meta, robots: { index: false, follow: false } };
}
