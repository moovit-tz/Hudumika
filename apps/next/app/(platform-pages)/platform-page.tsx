'use client';

import { useEffect } from 'react';
import type { CmsPage } from '@hudumika/types';
import { RouteShell } from '../../lib/route-shell';
import { setTitleSuffix } from '../../../web/src/lib/seo';
import { BrandingSeedContext, type BrandingSeed } from '../../../web/src/hooks/useBranding';
import { TermsOfService } from '../../../web/src/pages/TermsOfService';
import { PrivacyPolicy } from '../../../web/src/pages/PrivacyPolicy';
import { ComplyOSSales } from '../../../web/src/pages/ComplyOSSales';
import { createNextRouterAdapter } from '../../lib/next-router-adapter';

export type PlatformPageId = 'terms' | 'privacy' | 'why-complyos';

const PAGES = { terms: TermsOfService, privacy: PrivacyPolicy, 'why-complyos': ComplyOSSales } as const;
const adapter = createNextRouterAdapter(['/terms', '/privacy', '/why-complyos']);

/**
 * Terms, Privacy and Why Custodia on Next routes (phase 2d). The same page
 * components the Vite app renders, given the CMS page and the platform
 * branding the server loaded, so their content and header are in the HTML.
 */
export function PlatformPage({ id, page, branding }: { id: PlatformPageId; page: CmsPage | null; branding: BrandingSeed }) {
  // Re-applies the page's own title with the platform suffix the server
  // title has (the SPA learns it from useBranding's effect, as here too).
  useEffect(() => { if (branding.platformName) setTitleSuffix(branding.platformName); }, [branding.platformName]);
  const Page = PAGES[id];
  return (
    <BrandingSeedContext.Provider value={branding}>
      <RouteShell adapter={adapter}>
        <Page initialPage={page} />
      </RouteShell>
    </BrandingSeedContext.Provider>
  );
}
