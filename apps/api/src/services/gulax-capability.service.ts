import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * What a Gulax workspace may do (gulax_workspace_capabilities). A workspace that has never saved
 * its choices gets the defaults below. Lending and underwriting are never self-declared: they need
 * a provider profile the platform has verified, whatever the saved switch says.
 */
type Trx = Transaction<Database>;
export const CAPABILITY_DEFAULTS = {
  can_workshop: true, can_buy_marketplace: true, can_sell_marketplace: false, can_rent_equipment: false,
  can_apply_finance: true, can_underwrite_finance: false, can_buy_insurance: true, can_underwrite_insurance: false,
  can_originate_dealer_sales: false, allow_anonymous_catalog: false,
};
export type Capability = keyof typeof CAPABILITY_DEFAULTS;
export const CAPABILITY_KEYS = Object.keys(CAPABILITY_DEFAULTS) as Capability[];

const REFUSED: Record<Capability, string> = {
  can_workshop: 'Workshop work is turned off for this workspace',
  can_buy_marketplace: 'Buying on the marketplace is turned off for this workspace',
  can_sell_marketplace: 'Selling on the marketplace is turned off for this workspace. A manager can turn it on in Settings',
  can_rent_equipment: 'Equipment rental is turned off for this workspace',
  can_apply_finance: 'Finance applications are turned off for this workspace',
  can_underwrite_finance: 'This workspace is not a verified lender',
  can_buy_insurance: 'Buying insurance is turned off for this workspace',
  can_underwrite_insurance: 'This workspace is not a verified insurer',
  can_originate_dealer_sales: 'Dealer sales are turned off for this workspace',
  allow_anonymous_catalog: 'The public catalogue is turned off for this workspace',
};

export class CapabilityError extends Error {
  statusCode = 403;
  constructor(public capability: Capability) { super(REFUSED[capability]); }
}

/** Must run in the workspace's own transaction (withTenant or asTenant). */
export async function workspaceCapabilities(trx: Trx, tenantId: string) {
  const r = (await sql<any>`
    select c.*, exists(select 1 from gulax_finance_providers f where f.provider_tenant_id = ${tenantId}::uuid and f.verification_status = 'verified') as lender_verified,
      exists(select 1 from gulax_ins_providers i where i.provider_tenant_id = ${tenantId}::uuid and i.verification_status = 'verified') as insurer_verified
    from (select 1) one left join gulax_workspace_capabilities c on c.tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0];
  const saved = r.tenant_id != null;
  const caps = Object.fromEntries(CAPABILITY_KEYS.map(k => [k, saved ? Boolean(r[k]) : CAPABILITY_DEFAULTS[k]])) as Record<Capability, boolean>;
  // An unsaved workspace that the platform has verified can already lend or underwrite.
  caps.can_underwrite_finance = r.lender_verified && (!saved || caps.can_underwrite_finance);
  caps.can_underwrite_insurance = r.insurer_verified && (!saved || caps.can_underwrite_insurance);
  return { ...caps, lender_verified: Boolean(r.lender_verified), insurer_verified: Boolean(r.insurer_verified), saved };
}

export async function assertCapability(trx: Trx, tenantId: string, capability: Capability) {
  const caps = await workspaceCapabilities(trx, tenantId);
  if (!caps[capability]) throw new CapabilityError(capability);
}

/** Saves the switches a manager may change. Asking for lending or underwriting without verification is refused. */
export async function saveCapabilities(trx: Trx, tenantId: string, patch: Partial<Record<Capability, boolean>>) {
  const cur = await workspaceCapabilities(trx, tenantId);
  if (patch.can_underwrite_finance && !cur.lender_verified) throw Object.assign(new Error('Lending needs the platform to verify your licence first: complete your lender profile'), { statusCode: 403 });
  if (patch.can_underwrite_insurance && !cur.insurer_verified) throw Object.assign(new Error('Underwriting needs the platform to verify your licence first: complete your insurer profile'), { statusCode: 403 });
  const next = Object.fromEntries(CAPABILITY_KEYS.map(k => [k, patch[k] ?? cur[k]]));
  await trx.insertInto('gulax_workspace_capabilities' as any).values({ tenant_id: tenantId, ...next, updated_at: new Date() })
    .onConflict(oc => oc.column('tenant_id' as any).doUpdateSet({ ...next, updated_at: new Date() } as any)).execute();
  return workspaceCapabilities(trx, tenantId);
}
