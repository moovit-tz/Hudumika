import React, { useEffect } from 'react';
import { useLocation } from '../lib/router.js';
import { useAuth } from '../hooks/useAuth.js';
import { useIdleLock } from '../hooks/useIdleLock.js';
import { hasSnapshot, restorePageState } from '../lib/pageState.js';
import { LockScreen } from './LockScreen.js';
import { CheckInWidget } from './CheckInWidget.js';

/*
 * The frame around every signed-in staff page, shared by the Vite app
 * (App.tsx) and pages on their own Next routes (phase 2d): the impersonation
 * banner, the main content area, the restore-after-sign-in helper and the
 * idle lock screen.
 */

/* ── Impersonation banner ── */
export const ImpersonationBanner: React.FC = () => {
  const { user, isImpersonating, stopImpersonating } = useAuth();
  if (!isImpersonating) return null;
  return (
    <div style={{ background:'#7c3aed', color:'#fff', padding:'8px 20px', display:'flex', alignItems:'center', justifyContent:'space-between', fontSize:13, fontWeight:600, zIndex:1000, flexShrink:0 }}>
      <span>👁 Impersonating: <strong>{user?.name}</strong> ({user?.email}) — {user?.role}</span>
      <button type="button" title="Stop impersonating" onClick={stopImpersonating}
        style={{ background:'rgba(255,255,255,0.2)', border:'1px solid rgba(255,255,255,0.4)', color:'#fff', borderRadius:'var(--r)', padding:'var(--ds-btn-py-xs) 14px', cursor:'pointer', fontWeight:700, fontSize:12, fontFamily:'var(--font)', minHeight: 'var(--ctl-h-xs)', boxSizing: 'border-box', lineHeight: 1.25}}>
        Exit Impersonation
      </button>
    </div>
  );
};

/** Restores scroll + form inputs saved by capturePageState() before a 401 redirect. */
export const PageStateRestorer: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!hasSnapshot(pathname)) return;
    const t = setTimeout(restorePageState, 300);
    return () => clearTimeout(t);
  }, [pathname]);
  return null;
};

/**
 * Renders the lock overlay *alongside* whichever branch AppContentBody
 * picked (main shell, customer portal, org shell) rather than swapping it
 * out — anything already polling underneath keeps running while locked,
 * which is what keeps the session genuinely alive rather than merely
 * hidden. Gated on a real staff/customer session existing at all; the
 * Organization portal (useOrgAuth) is a separate session this doesn't cover.
 */
export const LockScreenGate: React.FC = () => {
  const { user } = useAuth();
  const { locked } = useIdleLock();
  if (!user || !locked) return null;
  return <LockScreen />;
};

/** The signed-in layout: banner, the page in <main>, the clock-in widget. */
export function SignedInFrame({ isHub = false, children }: { isHub?: boolean; children: React.ReactNode }) {
  return (
    <div className="app-container">
      <ImpersonationBanner />
      <main className={`main-content${isHub ? ' main-content-hub' : ''}`}>{children}</main>
      <CheckInWidget />
    </div>
  );
}
