import React, { Suspense } from 'react';
import { Navigate } from '../lib/router.js';
import { getSingleAppEntry } from '../lib/appEntry.js';
import { useCanUseDom } from '../lib/hydration.js';
import { useLandingStyle } from '../hooks/useLandingStyle.js';
import { AppHeader } from '../components/AppHeader.js';
import { SkeletonPage } from '../components/ui/skeleton.js';

const WorkspaceHome = React.lazy(() => import('./WorkspaceHome.js').then(m => ({ default: m.WorkspaceHome })));
const AgenticHome = React.lazy(() => import('./AgenticHome.js').then(m => ({ default: m.AgenticHome })));

/* ── Hub page — shares search state between header and workspace.
   Branches between the Advanced hub (WorkspaceHome, under the shared
   AppHeader, unchanged) and the Basic/Agentic landing (AgenticHome, which
   owns its own bespoke header/shell entirely — a deliberately different
   chrome, not just different page content) on the resolved landing style.
   See lib/landingStyle.ts for the per-user-override-beats-tenant-default
   rule. ── */
export const HubPage: React.FC = () => {
  const [hubSearch, setHubSearch] = React.useState('');
  const { isAgentic } = useLandingStyle();
  // Single-app entry (lib/appEntry.ts) — a dedicated subdomain (or the
  // ?app_entry= dev override) lands directly in that product instead of
  // the generic multi-app launcher. See the standalone-apps plan, M1.
  // Product hosts are redirected before this renders (apps/next/proxy.ts);
  // the dev-only stored override is read once hydrated (lib/hydration.ts).
  const canUseDom = useCanUseDom();
  const singleApp = canUseDom ? getSingleAppEntry() : null;
  if (singleApp) {
    return <Navigate to={`/${singleApp}`} replace />;
  }
  if (isAgentic) {
    return (
      <Suspense fallback={<SkeletonPage />}>
        <AgenticHome />
      </Suspense>
    );
  }
  return (
    <div className="app-shell">
      <div className="app-main">
        <AppHeader hubSearch={hubSearch} onHubSearchChange={setHubSearch} />
        <div className="app-shell-content">
          <Suspense fallback={<SkeletonPage />}>
            <WorkspaceHome externalSearch={hubSearch} />
          </Suspense>
        </div>
      </div>
    </div>
  );
};
