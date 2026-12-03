import { FINANCE_CAPABILITIES, type TenantEntitlements, type TenantUsage } from '@hudumika/types';

/* No React here: the Next server imports this (apps/next/app/(products)). */

const EMPTY_USAGE: TenantUsage = { used: 0, limit: null, period: '', history: [] };
const EMPTY_AI_CREDITS = { used: 0, limit: 0, remaining: 0 };
const EMPTY_FINANCE = {
  edition: 'basic' as const,
  capabilities: FINANCE_CAPABILITIES.map(definition => ({ ...definition, entitled: false, enabled: false, state: 'not_entitled' as const })),
  usage: EMPTY_USAGE,
};

/** A GET /v1/entitlements response in the shape every consumer reads.
 *  Shared with the Next server, which builds EntitlementsSeedContext with it. */
export function normalizeEntitlements(r: any): TenantEntitlements {
  return { features: r?.features || {}, appStatus: r?.appStatus || {}, betaApps: r?.betaApps || [], usage: r?.usage || EMPTY_USAGE, aiCredits: r?.aiCredits || EMPTY_AI_CREDITS, byokAllowed: !!r?.byokAllowed, finance: r?.finance || EMPTY_FINANCE };
}
