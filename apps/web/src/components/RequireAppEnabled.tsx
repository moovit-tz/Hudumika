import React from 'react';
import { useLocation } from '../lib/router.js';
import { useEntitlements } from '../hooks/useEntitlements.js';
import { Icon, type IconName } from './Icon.js';
import { PageLoading } from './ui/spinner.js';

interface RequireAppEnabledProps {
  children: React.ReactNode;
  appId: string;
  /** Route paths that render regardless of entitlement — for a self-service
   *  page whose whole job is fixing the very block this component would
   *  otherwise show (e.g. Onsite's /onsite/activate for a tenant that just
   *  lost its plan). Exact match, not a prefix. */
  bypassPaths?: string[];
  freeAccessPaths?: string[];
}

function FullScreenNotice({ icon, title, message }: { icon: IconName; title: string; message: string }) {
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      height: '100vh', width: '100%', textAlign: 'center', padding: 24, gap: 10,
    }}>
      <div style={{
        width: 64, height: 64, borderRadius: '50%', background: 'var(--bg)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Icon name={icon} size={28} color="var(--ink3)" />
      </div>
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>{title}</div>
      <div style={{ fontSize: 14, color: 'var(--ink3)', maxWidth: 420 }}>{message}</div>
      <a href="/" style={{ marginTop: 8, fontSize: 13, color: 'var(--teal)', fontWeight: 600 }}>Back to home</a>
    </div>
  );
}

/** Blocks an app's shell when it's under maintenance or not included in the tenant's plan. */
export function RequireAppEnabled({ children, appId, bypassPaths, freeAccessPaths }: RequireAppEnabledProps) {
  const entitlements = useEntitlements();
  const location = useLocation();

  if (bypassPaths?.includes(location.pathname)) return <>{children}</>;

  // Still loading: render neither the block nor the app. Mounting the app
  // early let its pages call the API first, and a gated app's 403 ("plan
  // does not include this feature") then popped an error dialog over this
  // notice (found on /tuma by the 2026-12-02 Next parity baseline). The
  // entitlements are cached for the session, so this waits only once.
  if (entitlements === null) return <PageLoading />;

  if (entitlements.appStatus[appId] === 'maintenance') {
    return (
      <FullScreenNotice
        icon="tool"
        title="Under maintenance"
        message="This app is temporarily unavailable while we roll out an update. Please check back shortly."
      />
    );
  }

  if (entitlements.features[appId] === false && !freeAccessPaths?.includes(location.pathname.replace(/\/+$/, ''))) {
    return (
      <FullScreenNotice
        icon="lock"
        title="Not included in your plan"
        message="This app isn't included in your organization's current plan. Contact your administrator to upgrade."
      />
    );
  }

  return <>{children}</>;
}
