import { createContext, useContext, useState, useEffect } from 'react';
import { apiFetch } from '../lib/api.js';
import type { TenantEntitlements } from '@hudumika/types';
import { normalizeEntitlements } from '../lib/entitlements.js';

export { normalizeEntitlements };

/** Re-exported under its long-established local name — every call site
 *  already imports `Entitlements` from here. Now just an alias for the
 *  canonical shared shape instead of an independently hand-typed copy that
 *  had drifted from it (this one never knew about `usage.history` until
 *  TenantEntitlements gained it). */
export type Entitlements = TenantEntitlements;

let cache: Entitlements | null = null;
let inflight: Promise<Entitlements> | null = null;
let cacheGeneration = 0;
const listeners = new Set<(value: Entitlements | null) => void>();

function publish(value: Entitlements | null): void {
  for (const listener of listeners) listener(value);
}

async function fetchEntitlements(force = false): Promise<Entitlements> {
  if (cache && !force) return cache;
  if (!inflight) {
    const generation = cacheGeneration;
    let request!: Promise<Entitlements>;
    request = apiFetch('/v1/entitlements')
      .then((r: any) => {
        const next = normalizeEntitlements(r);
        if (generation === cacheGeneration) {
          cache = next;
          publish(next);
        }
        return next;
      })
      .catch(() => cache ?? normalizeEntitlements(null))
      .finally(() => { if (inflight === request) inflight = null; });
    inflight = request;
  }
  return inflight;
}


/**
 * The tenant's entitlements as the Next server read them with the visitor's
 * session (phase 2d), for a page it renders itself. The first render, on the
 * server and in the browser, uses them instead of a loading state; the
 * browser then keeps them as its cache and refreshes on its usual schedule.
 * Never filled from module state on the server, which every visitor shares.
 */
export const EntitlementsSeedContext = createContext<Entitlements | null>(null);

/** Returns null while loading, then { features, appStatus } for the current tenant (cached across the SPA session). */
export function useEntitlements(): Entitlements | null {
  const seed = useContext(EntitlementsSeedContext);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(cache ?? seed);
  useEffect(() => {
    let alive = true;
    if (seed && !cache) cache = seed;
    listeners.add(setEntitlements);
    fetchEntitlements().then(e => { if (alive) setEntitlements(e); });
    const refresh = () => { if (document.visibilityState === 'visible') void fetchEntitlements(true); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      listeners.delete(setEntitlements);
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return entitlements;
}

/** Re-read central entitlement state after package, add-on, trial, or app
 *  configuration mutations and update every mounted consumer together. */
export async function refreshEntitlementsCache(): Promise<Entitlements> {
  return fetchEntitlements(true);
}

/** Call on login/logout/impersonate so the next tenant's session doesn't see a stale cache. */
export function resetEntitlementsCache(): void {
  cacheGeneration += 1;
  cache = null;
  inflight = null;
  publish(null);
  // Mounted consumers (RequireAppEnabled waits on a non-null value) would
  // otherwise sit on null until the next 60 s refresh.
  if (listeners.size) void fetchEntitlements();
}
