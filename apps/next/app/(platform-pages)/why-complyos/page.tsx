import { loadPlatformPage, platformPageMetadata } from '../load';
import { PlatformPage } from '../platform-page';

// Rendered per request: the content comes from the CMS API (not reachable at
// build time) and the metadata depends on the requesting host.
export const dynamic = 'force-dynamic';

export const generateMetadata = () => platformPageMetadata('why-complyos');

export default async function Page() {
  return <PlatformPage {...await loadPlatformPage('why-complyos')} />;
}
