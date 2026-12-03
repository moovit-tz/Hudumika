'use client';

import type { InvoicePaymentSummary, SafeUser } from '@hudumika/types';
import { PageFooter } from '../../../../../web/src/components/PageLayout';
import { AuthProvider } from '../../../../../web/src/hooks/useAuth';
import { InvoicePaymentPage } from '../../../../../web/src/pages/InvoicePaymentPage';
import { createNextRouterAdapter } from '../../../../lib/next-router-adapter';
import { RouteShell } from '../../../../lib/route-shell';

const adapter = createNextRouterAdapter(['/pay/invoice/:id']);

/** The same markup as the Vite route (<PageLayout> around the page). */
export function InvoicePage({ user, invoice }: { user: SafeUser | null; invoice: InvoicePaymentSummary | null }) {
  return (
    <RouteShell adapter={adapter}>
      <AuthProvider initialUser={user}>
        <div className="page-layout">
          <div className="page-layout-content">
            <InvoicePaymentPage initialInvoice={invoice} />
          </div>
          <PageFooter />
        </div>
      </AuthProvider>
    </RouteShell>
  );
}
