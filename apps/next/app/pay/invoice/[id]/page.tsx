import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { InvoicePaymentSummary } from '@hudumika/types';
import { routeMetadata } from '../../../../lib/route-metadata';
import { apiAsVisitor, sessionUser } from '../../../../lib/session';
import { InvoicePage } from './invoice-page';
import { renderProduct } from '../../../(products)/load';

/**
 * A customer's invoice (/pay/invoice/<id>): the first signed-in page on a
 * Next route. The server reads the visitor's account and the invoice with
 * the visitor's own session (lib/session.ts), so a signed-in customer gets
 * the invoice in the first HTML; the API decides, as always, whether this
 * account may see it. Anything the server cannot read — no session, an
 * expired token, no access — is left to the page in the browser, as before.
 */
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const h = await headers();
  const meta = await routeMetadata(h.get('x-forwarded-host') ?? h.get('host') ?? '', h.get('x-forwarded-proto') ?? 'http', ['pay', 'invoice', id]);
  // Per-customer content: never indexed, and no link-preview details.
  return { ...meta, robots: { index: false, follow: false }, openGraph: undefined };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const user = await sessionUser();
  // A customer sees it inside the customer portal, as in App.tsx.
  if (user?.role === 'CUSTOMER') return renderProduct('customer', ['pay', 'invoice', id]);
  const invoice = user ? await apiAsVisitor<InvoicePaymentSummary>(`/v1/invoice-payment/${encodeURIComponent(id)}`) : null;
  return <InvoicePage user={user} invoice={invoice} />;
}
