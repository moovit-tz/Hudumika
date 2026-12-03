import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { OnsiteAgencyProfile } from '@hudumika/types';
import { routeMetadata } from '../../lib/route-metadata';
import { apiGet } from '../../lib/site-data';
import { DirectoryPage } from './directory-page';

/**
 * The public agency directory (phase 2d). The unfiltered listing is loaded
 * here and rendered into the HTML, so crawlers and link previews see the
 * agencies; filtering and the contact form run in the browser as before.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  return routeMetadata(h.get('x-forwarded-host') ?? h.get('host') ?? '', h.get('x-forwarded-proto') ?? 'http', ['agency-directory']);
}

export default async function Page() {
  // null (API down) leaves the page to load the list in the browser, as before.
  const profiles = await apiGet<OnsiteAgencyProfile[]>('/v1/agency-directory');
  return <DirectoryPage profiles={Array.isArray(profiles) ? profiles : undefined} />;
}
