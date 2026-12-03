import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { PublicBookingPage } from '../../../../web/src/pages/BookingPublicPage';
import { fullTitle } from '../../../../web/src/lib/seo';
import { platformBranding } from '../../../lib/platform-branding';
import { apiGet } from '../../../lib/site-data';
import { BookingPage } from './booking-page';

/**
 * Public scheduling pages (/book/<slug>, phase 2d). The host, title and
 * meeting details are loaded here and rendered into the HTML; the date and
 * slot picker runs in the browser, since it depends on the visitor's clock.
 */
type Props = { params: Promise<{ slug: string }> };

export const dynamic = 'force-dynamic';

const load = (slug: string) =>
  apiGet<{ data: PublicBookingPage }>(`/v1/booking-public/${encodeURIComponent(slug)}`).then(r => r?.data ?? null);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [page, branding, h] = await Promise.all([load(slug), platformBranding(), headers()]);
  if (!page) return { title: fullTitle('Booking page not found', branding.platformName), robots: { index: false } };
  const title = `${page.title} with ${page.hostName}`;
  const description = page.description || `Book a ${page.durationMinutes}-minute meeting with ${page.hostName}.`;
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  const url = host ? `${h.get('x-forwarded-proto') ?? 'http'}://${host}/book/${slug}` : undefined;
  return {
    title: fullTitle(title, branding.platformName),
    description,
    openGraph: { type: 'website', siteName: branding.platformName, title, description, ...(url ? { url } : {}) },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const page = await load(slug);
  if (!page) notFound();
  return <BookingPage page={page} />;
}
