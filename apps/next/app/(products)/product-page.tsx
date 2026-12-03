'use client';

import React, { useMemo } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Route, Routes } from 'react-router';
import type { SafeUser, StaffMe } from '@hudumika/types';
import i18n, { serverI18n, type SupportedLocale } from '../../../web/src/i18n/index';
import '../../../web/src/index.css';
import '../../../web/src/styles/design.css';
import { AppHosts, AppProviders } from '../../../web/src/components/AppProviders';
import { AutoSEO } from '../../../web/src/components/AutoSEO';
import { DesignSystemProvider } from '../../../web/src/components/DesignSystemProvider';
import { LockScreenGate, PageStateRestorer, SignedInFrame } from '../../../web/src/components/SignedInFrame';
import { BrandingSeedContext, type BrandingSeed } from '../../../web/src/hooks/useBranding';
import { EntitlementsSeedContext, type Entitlements } from '../../../web/src/hooks/useEntitlements';
import { StaffSeedContext } from '../../../web/src/pages/console/console-shared';
import { NextBackedRouter } from '../../lib/next-backed-router';
import { PRODUCTS, type ProductId } from './products';

// One lazy chunk per shell, as in App.tsx.
const SHELLS: Record<ProductId, React.LazyExoticComponent<React.ComponentType>> = {
  'signin': React.lazy(() => import('../../../web/src/pages/OndiLogin').then(m => ({ default: m.OndiLogin }))),
  'hub': React.lazy(() => import('../../../web/src/pages/HubPage').then(m => ({ default: m.HubPage }))),
  'console': React.lazy(() => import('../../../web/src/shells/ConsoleShell').then(m => ({ default: m.ConsoleShell }))),
  'customer': React.lazy(() => import('../../../web/src/shells/CustomerPortalShell').then(m => ({ default: m.CustomerPortalShell }))),
  'finops': React.lazy(() => import('../../../web/src/shells/FinOpsShell').then(m => ({ default: m.FinOpsShell }))),
  'clearos': React.lazy(() => import('../../../web/src/shells/ClearOSShell').then(m => ({ default: m.ClearOSShell }))),
  'nexushr': React.lazy(() => import('../../../web/src/shells/NexusHRShell').then(m => ({ default: m.NexusHRShell }))),
  'bliss': React.lazy(() => import('../../../web/src/shells/BlissShell').then(m => ({ default: m.BlissShell }))),
  'cloud': React.lazy(() => import('../../../web/src/shells/CloudShell').then(m => ({ default: m.CloudShell }))),
  'complyos': React.lazy(() => import('../../../web/src/shells/ComplyOSShell').then(m => ({ default: m.ComplyOSShell }))),
  'seal': React.lazy(() => import('../../../web/src/shells/SealShell').then(m => ({ default: m.SealShell }))),
  'email': React.lazy(() => import('../../../web/src/shells/EmailShell').then(m => ({ default: m.EmailShell }))),
  'crm': React.lazy(() => import('../../../web/src/shells/CRMShell').then(m => ({ default: m.CRMShell }))),
  'contacts': React.lazy(() => import('../../../web/src/shells/ContactsShell').then(m => ({ default: m.ContactsShell }))),
  'store': React.lazy(() => import('../../../web/src/shells/StoreShell').then(m => ({ default: m.StoreShell }))),
  'ondi': React.lazy(() => import('../../../web/src/shells/OndiShell').then(m => ({ default: m.OndiShell }))),
  'tracking': React.lazy(() => import('../../../web/src/shells/TrackingShell').then(m => ({ default: m.TrackingShell }))),
  'cargotracker': React.lazy(() => import('../../../web/src/shells/CargoTrackerShell').then(m => ({ default: m.CargoTrackerShell }))),
  'cms': React.lazy(() => import('../../../web/src/shells/CMSShell').then(m => ({ default: m.CMSShell }))),
  'studio': React.lazy(() => import('../../../web/src/shells/StudioShell').then(m => ({ default: m.StudioShell }))),
  'onsite': React.lazy(() => import('../../../web/src/shells/OnsiteShell').then(m => ({ default: m.OnsiteShell }))),
  'hudubi': React.lazy(() => import('../../../web/src/shells/HuduBIShell').then(m => ({ default: m.HuduBIShell }))),
  'petti': React.lazy(() => import('../../../web/src/shells/PettiShell').then(m => ({ default: m.PettiShell }))),
  'sms': React.lazy(() => import('../../../web/src/shells/SmsShell').then(m => ({ default: m.SmsShell }))),
  'developer': React.lazy(() => import('../../../web/src/shells/DeveloperShell').then(m => ({ default: m.DeveloperShell }))),
  'travel': React.lazy(() => import('../../../web/src/shells/TravelShell').then(m => ({ default: m.TravelShell }))),
  'tuma': React.lazy(() => import('../../../web/src/shells/TumaShell').then(m => ({ default: m.TumaShell }))),
  'lexcore': React.lazy(() => import('../../../web/src/shells/LexCoreShell').then(m => ({ default: m.LexCoreShell }))),
  'ngao': React.lazy(() => import('../../../web/src/shells/NgaoShell').then(m => ({ default: m.NgaoShell }))),
  'gereji': React.lazy(() => import('../../../web/src/shells/GerejiShell').then(m => ({ default: m.GerejiShell }))),
  'zentra': React.lazy(() => import('../../../web/src/shells/ZentraShell').then(m => ({ default: m.ZentraShell }))),
  'pulse': React.lazy(() => import('../../../web/src/shells/PulseShell').then(m => ({ default: m.PulseShell }))),
  'calendar': React.lazy(() => import('../../../web/src/shells/CalendarShell').then(m => ({ default: m.CalendarShell }))),
  'tasks': React.lazy(() => import('../../../web/src/shells/TasksShell').then(m => ({ default: m.TasksShell }))),
  'projects': React.lazy(() => import('../../../web/src/shells/ProjectsShell').then(m => ({ default: m.ProjectsShell }))),
  'notes': React.lazy(() => import('../../../web/src/shells/NotesShell').then(m => ({ default: m.NotesShell }))),
  'sign': React.lazy(() => import('../../../web/src/shells/SignShell').then(m => ({ default: m.SignShell }))),
  'lens': React.lazy(() => import('../../../web/src/shells/LensShell').then(m => ({ default: m.LensShell }))),
  'design-system': React.lazy(() => import('../../../web/src/shells/DesignSystemShell').then(m => ({ default: m.DesignSystemShell }))),
};

/**
 * The same tree App.tsx renders for a signed-in staff member on this
 * product's paths — providers, frame, shell — started from what the server
 * read (load.tsx) instead of loading states, so the first HTML is the app.
 */
export function ProductPage({ id, user, entitlements, branding, lng, staffMe = null }: {
  id: ProductId; user: SafeUser | null; entitlements: Entitlements | null; branding: BrandingSeed; lng: SupportedLocale;
  /** The console's staff access (GET /v1/staff/me), when the server read it. */
  staffMe?: StaffMe | null;
}) {
  // One i18n instance per server render (the module's is shared by every
  // request there); the browser's own everywhere else.
  const i18nInstance = useMemo(() => (typeof window === 'undefined' ? serverI18n(lng) : i18n), [lng]);

  const Shell = SHELLS[id];
  const { prefixes } = PRODUCTS[id];
  return (
    <>
      <I18nextProvider i18n={i18nInstance}>
        <BrandingSeedContext.Provider value={branding}>
          <EntitlementsSeedContext.Provider value={entitlements}>
            <StaffSeedContext.Provider value={staffMe}>
            <NextBackedRouter prefixes={prefixes}>
              <DesignSystemProvider>
                <AppProviders initialUser={user}>
                  <AutoSEO />
                  <PageStateRestorer />
                  {id === 'signin' ? (
                    // Signed out: the welcome / sign-in page, as App.tsx renders at "/".
                    <Routes><Route path="/" element={<Shell />} /></Routes>
                  ) : id === 'customer' ? (
                    // The portal has its own frame and routes (as in App.tsx).
                    <Shell />
                  ) : (
                    <SignedInFrame isHub={id === 'hub'}>
                      <Routes>
                        {id === 'hub'
                          ? <Route path="/" element={<Shell />} />
                          : prefixes.map(p => <Route key={p} path={`${p}/*`} element={<Shell />} />)}
                      </Routes>
                    </SignedInFrame>
                  )}
                  <LockScreenGate />
                </AppProviders>
              </DesignSystemProvider>
            </NextBackedRouter>
            </StaffSeedContext.Provider>
          </EntitlementsSeedContext.Provider>
        </BrandingSeedContext.Provider>
      </I18nextProvider>
      <AppHosts />
    </>
  );
}
