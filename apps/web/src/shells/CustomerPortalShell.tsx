import React, { Suspense } from 'react';
import { Routes, Route, Navigate, Link, useLocation } from '../lib/router.js';
import { useAuth } from '../hooks/useAuth.js';
import { useBranding } from '../hooks/useBranding.js';
import { Icon, type IconName } from '../components/Icon.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { PageLayout } from '../components/PageLayout.js';
import { SkeletonPage } from '../components/ui/skeleton.js';
import { ImpersonationBanner } from '../components/SignedInFrame.js';
import { InvoicePaymentPage } from '../pages/InvoicePaymentPage.js';

/*
 * The customer portal: what an account with the CUSTOMER role sees on every
 * path. Shared by the Vite app (App.tsx) and the Next server, which renders it
 * for a customer's session (apps/next/app/(products)).
 */

const CustomerDashboard = React.lazy(() => import('../pages/CustomerDashboard.js').then(m => ({ default: m.CustomerDashboard })));
const CustomerInvoices = React.lazy(() => import('../pages/CustomerInvoices.js').then(m => ({ default: m.CustomerInvoices })));
const CustomerQuotations = React.lazy(() => import('../pages/CustomerQuotations.js').then(m => ({ default: m.CustomerQuotations })));
const CustomerDocuments = React.lazy(() => import('../pages/CustomerDocuments.js').then(m => ({ default: m.CustomerDocuments })));
const CustomerConnectedApps = React.lazy(() => import('../pages/mcp/CustomerConnectedApps.js').then(m => ({ default: m.CustomerConnectedApps })));
const CustomerSupport = React.lazy(() => import('../pages/CustomerSupport.js').then(m => ({ default: m.CustomerSupport })));
const Chat = React.lazy(() => import('../pages/Chat.js').then(m => ({ default: m.Chat })));
const McpAuthorize = React.lazy(() => import('../pages/mcp/McpAuthorize.js').then(m => ({ default: m.McpAuthorize })));
const OndiAuthorize = React.lazy(() => import('../pages/OndiAuthorize.js').then(m => ({ default: m.default })));
const UserProfile = React.lazy(() => import('../pages/UserProfile.js').then(m => ({ default: m.UserProfile })));
const ShipmentDetail = React.lazy(() => import('../pages/ShipmentDetail.js').then(m => ({ default: m.ShipmentDetail })));
const CompliancePage = React.lazy(() => import('../pages/CompliancePage.js').then(m => ({ default: m.CompliancePage })));
const PenaltyPage = React.lazy(() => import('../pages/PenaltyPage.js').then(m => ({ default: m.PenaltyPage })));
const CarbonCreditsPage = React.lazy(() => import('../pages/CarbonCreditsPage.js').then(m => ({ default: m.CarbonCreditsPage })));

/* ── Customer bottom nav ── */
const CustomerBottomNav: React.FC = () => {
  const location = useLocation();
  const tabs: { path: string; icon: IconName; label: string }[] = [
    { path: '/',                  icon: 'home',       label: 'Home'     },
    { path: '/billing',           icon: 'invoice',    label: 'Invoices' },
    { path: '/quotations',        icon: 'clipboard',  label: 'Quotes'   },
    { path: '/support/tickets',   icon: 'headphones', label: 'Support'  },
    { path: '/profile',           icon: 'user',       label: 'Profile'  },
  ];
  return (
    <nav style={{
      position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 200,
      background: 'var(--white)', borderTop: '1px solid var(--border)',
      display: 'flex', padding: '6px 0 env(safe-area-inset-bottom, 6px)',
    }}>
      {tabs.map(t => {
        const active = t.path === '/'
          ? location.pathname === '/'
          : location.pathname.startsWith(t.path);
        return (
          <Link key={t.path} to={t.path} title={t.label}
            style={{
              flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
              gap: 2, background: 'none', border: 'none', cursor: 'pointer',
              padding: '6px 0', fontFamily: 'var(--font)', textDecoration: 'none',
            }}>
            <Icon name={t.icon} size={18} color={active ? 'var(--teal)' : 'var(--ink3)'} />
            <span style={{ fontSize: 10, fontWeight: active ? 700 : 400, color: active ? 'var(--teal)' : 'var(--ink3)' }}>
              {t.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
};

/* ── Customer portal shell ── */
export const CustomerPortalShell: React.FC = () => {
  const { user, logout } = useAuth();
  const branding = useBranding();
  
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: 'var(--bg)', fontFamily: 'var(--font)' }}>
      <ImpersonationBanner />
      {/* Branded top bar */}
      <div style={{
        position: 'sticky', top: 0, zIndex: 100,
        background: branding.accentColor || 'var(--teal)', color: '#fff',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 18px', flexShrink: 0,
        boxShadow: `0 2px 12px color-mix(in srgb, ${branding.accentColor || 'var(--teal)'} 31%, transparent)`,
      }}>
        {branding.logoDark ? (
          <img src={branding.logoDark} alt={branding.platformName} style={{ height: 30, objectFit: 'contain' }} />
        ) : (
          <div style={{ fontSize: 18, fontWeight: 800 }}>{branding.platformName}</div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Link to="/connected-apps" title="Connected apps" aria-label="Connected apps"
            style={{ color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36 }}>
            <Icon name="link" size={18} color="#fff" />
          </Link>
          <Link to="/profile" title="Profile" aria-label="Profile" style={{ display: 'flex', textDecoration: 'none' }}>
            <PersonAvatar userId={user?.id} name={user?.name ?? ''} size={36} />
          </Link>
          <button type="button" title="Sign out" onClick={logout}
            style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.8)', cursor: 'pointer', fontSize: 14, fontFamily: 'var(--font)', padding: 'var(--ds-btn-py-xs) 0', minHeight: 'var(--ctl-h-xs)', boxSizing: 'border-box', lineHeight: 1.25}}>
            Sign out
          </button>
        </div>
      </div>
      {/* Page content */}
      <main style={{ flex: 1, overflowY: 'auto', paddingBottom: 80 }}>
        <Suspense fallback={<SkeletonPage />}>
          <Routes>
            <Route path="/"                element={<CustomerDashboard />} />
            <Route path="/billing"         element={<CustomerInvoices />} />
            <Route path="/quotations"      element={<CustomerQuotations />} />
            <Route path="/documents"       element={<CustomerDocuments />} />
            <Route path="/support/tickets" element={<CustomerSupport />} />
            <Route path="/support"         element={<CustomerSupport />} />
            <Route path="/chat"            element={<Chat />} />
            <Route path="/mcp/authorize"   element={<McpAuthorize />} />
            <Route path="/ondi/authorize"  element={<OndiAuthorize />} />
            <Route element={<PageLayout />}>
              <Route path="/profile" element={<UserProfile />} />
              <Route path="/connected-apps" element={<CustomerConnectedApps />} />
              <Route path="/pay/invoice/:id" element={<InvoicePaymentPage />} />
            </Route>
            <Route path="/clearance/:id"   element={<ShipmentDetail />} />
            <Route path="comply"      element={<CompliancePage />} />
            <Route path="penalty"     element={<PenaltyPage />} />
            <Route path="carbon-credits" element={<CarbonCreditsPage />} />
            <Route path="*"           element={<Navigate to="overview" replace />} />
          </Routes>
        </Suspense>
      </main>
      <CustomerBottomNav />
    </div>
  );
};
