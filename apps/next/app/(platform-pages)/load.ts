import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { CmsPage } from '@hudumika/types';
import { platformBranding } from '../../lib/platform-branding';
import { platformPage } from '../../lib/public-content';
import { routeMetadata } from '../../lib/route-metadata';
import type { PlatformPageId } from './platform-page';

/** Server data for a platform CMS page: the page itself (null when the API
 *  is unavailable — the page then loads it in the browser, as before) and
 *  the branding its header shows. */
export async function loadPlatformPage(id: PlatformPageId) {
  const [page, branding] = await Promise.all([platformPage(id), platformBranding()]);
  return {
    id,
    page: (page as CmsPage | null) ?? null,
    branding: { platformName: branding.platformName, logoLight: branding.logoLight, accentColor: branding.accentColor },
  };
}

export async function platformPageMetadata(id: PlatformPageId): Promise<Metadata> {
  const h = await headers();
  return routeMetadata(h.get('x-forwarded-host') ?? h.get('host') ?? '', h.get('x-forwarded-proto') ?? 'http', [id]);
}
