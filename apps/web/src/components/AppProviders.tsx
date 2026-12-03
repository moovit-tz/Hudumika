import React from 'react';
import type { SafeUser } from '@hudumika/types';
import { AuthProvider } from '../hooks/useAuth.js';
import { OrgAuthProvider } from '../hooks/useOrgAuth.js';
import { IdleLockProvider } from '../hooks/useIdleLock.js';
import { ClockInProvider } from '../contexts/ClockInContext.js';
import { WorkspaceProvider } from '../contexts/WorkspaceContext.js';
import { SeoAnalyticsProvider } from './SeoAnalyticsProvider.js';
import { TourProvider } from './WalkthroughTour.js';
import { AlertHost } from './AlertHost.js';
import { ConfirmHost } from './ConfirmHost.js';
import { PromptHost } from './PromptHost.js';
import { InAppBrowserHost } from './InAppBrowserHost.js';

/**
 * The providers every signed-in page sits inside, in one place so the Vite
 * app (App.tsx) and pages on their own Next routes (phase 2d) get the same
 * stack. Needs a router above it. `initialUser`: see AuthProvider.
 */
export function AppProviders({ children, initialUser }: { children: React.ReactNode; initialUser?: SafeUser | null }) {
  return (
    <SeoAnalyticsProvider>
      <AuthProvider initialUser={initialUser}>
        <OrgAuthProvider>
          <ClockInProvider>
            <WorkspaceProvider>
              <TourProvider>
                <IdleLockProvider>{children}</IdleLockProvider>
              </TourProvider>
            </WorkspaceProvider>
          </ClockInProvider>
        </OrgAuthProvider>
      </AuthProvider>
    </SeoAnalyticsProvider>
  );
}

/** The app-wide alert, confirm, prompt and in-app-browser layers, rendered
 *  once beside the app (outside the router). */
export function AppHosts() {
  return (
    <>
      <AlertHost />
      <ConfirmHost />
      <PromptHost />
      <InAppBrowserHost />
    </>
  );
}
