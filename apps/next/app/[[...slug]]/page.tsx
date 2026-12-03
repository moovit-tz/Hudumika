import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { routeMetadata } from '../../lib/route-metadata';
import { ClientApp } from './client-app';
import { renderProduct, renderSignIn } from '../(products)/load';
import { sessionUser } from '../../lib/session';

type Props = { params: Promise<{ slug?: string[] }> };

// The title and link-preview tags come from the server (phase 2a); the page
// itself is still today's app (apps/web/src/App.tsx, React Router inside),
// rendered in the browser only. Products move to their own routes in 2d.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug = [] } = await params;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  const proto = h.get('x-forwarded-proto') ?? 'http';
  return routeMetadata(host, proto, slug);
}

// "/" is the hub for a signed-in staff member (app/(products)); renderProduct
// hands everyone else (the sign-in page, customers, the org portal) to the
// browser-only app, as for every other path here.
// A customer's session gets the customer portal on every path, as in App.tsx.
export default async function Page({ params }: Props) {
  const { slug = [] } = await params;
  const user = await sessionUser();
  if (user?.role === 'CUSTOMER') return renderProduct('customer', slug);
  if (slug.length === 0) return user ? renderProduct('hub', []) : renderSignIn();
  return <ClientApp />;
}
