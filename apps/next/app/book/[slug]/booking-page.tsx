'use client';

import { RouteShell } from '../../../lib/route-shell';
import { BookingPublicPage, type PublicBookingPage } from '../../../../web/src/pages/BookingPublicPage';
import { createNextRouterAdapter } from '../../../lib/next-router-adapter';

const adapter = createNextRouterAdapter(['/book/:slug']);

export function BookingPage({ page }: { page: PublicBookingPage }) {
  return (
    <RouteShell adapter={adapter}>
      <BookingPublicPage initialPage={page} />
    </RouteShell>
  );
}
