import { createHash } from 'node:crypto';
import { dbPlatform } from '../db/client.js';

/**
 * Workspace logos as bytes in tenant_logo_assets (migration 938), not as
 * base64 inside tenant_settings and tenants.logo_url, which are read on
 * almost every request. The settings and tenants.logo_url keep a short URL:
 * /v1/public/tenant-logo/<tenant>/<slot>?v=<version>.
 */
export const LOGO_SLOTS = ['logoUrl', 'logoUrlDark', 'logoVerticalLight', 'logoVerticalDark', 'favicon'] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];

/** Image types a workspace logo may be. Anything else stays where it was. */
const DATA_URI = /^data:(image\/(?:png|jpeg|jpg|gif|webp|svg\+xml))(?:;[^,;]*)*;base64,([A-Za-z0-9+/=\s]+)$/;
const MAX_BYTES = 3 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH = /^(?:https?:\/\/[^/]+)?\/v1\/public\/tenant-logo\/([0-9a-f-]{36})\/(logoUrl|logoUrlDark|logoVerticalLight|logoVerticalDark|favicon)(?:\?.*)?$/i;

export const tenantLogoUrl = (tenantId: string, slot: LogoSlot, version: string) =>
  `/v1/public/tenant-logo/${tenantId}/${slot}?v=${version}`;

/** The tenant and slot of one of our own logo URLs, or null. */
export function parseTenantLogoUrl(url: string | null | undefined): { tenantId: string; slot: LogoSlot } | null {
  const m = (url ?? '').match(PATH);
  return m && UUID.test(m[1]) ? { tenantId: m[1].toLowerCase(), slot: m[2] as LogoSlot } : null;
}

/**
 * Moves every inline (data URI) logo in a company settings section into
 * tenant_logo_assets and returns the section with their URLs instead.
 * `trx` is the caller's withTenant() transaction (RLS: own tenant only).
 * A slot that is cleared, or set to a plain URL, drops its stored bytes so
 * they can't shadow the new value.
 */
export async function storeCompanyLogos(trx: any, tenantId: string, company: Record<string, any>): Promise<Record<string, any>> {
  const out = { ...company };
  for (const slot of LOGO_SLOTS) {
    if (!(slot in company)) continue;
    const value = company[slot];
    const m = typeof value === 'string' ? value.match(DATA_URI) : null;
    if (m) {
      const data = Buffer.from(m[2], 'base64');
      if (data.length === 0 || data.length > MAX_BYTES) continue;
      const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
      const version = createHash('md5').update(value).digest('hex').slice(0, 12);
      await trx.insertInto('tenant_logo_assets')
        .values({ tenant_id: tenantId, slot, mime, data, version })
        .onConflict((oc: any) => oc.columns(['tenant_id', 'slot']).doUpdateSet({ mime, data, version, updated_at: new Date() }))
        .execute();
      out[slot] = tenantLogoUrl(tenantId, slot, version);
    } else {
      const own = parseTenantLogoUrl(typeof value === 'string' ? value : null);
      if (own && own.tenantId === tenantId.toLowerCase() && own.slot === slot) continue; // unchanged
      await trx.deleteFrom('tenant_logo_assets').where('tenant_id', '=', tenantId).where('slot', '=', slot).execute();
    }
  }
  return out;
}

/**
 * One stored logo, for the public logo endpoint and for document rendering.
 * Logos are public by nature (sites, emails, the agency directory), so this
 * is one of the narrow cross-tenant reads through dbPlatform: by primary key,
 * image bytes only.
 */
export async function readTenantLogo(tenantId: string, slot: LogoSlot): Promise<{ mime: string; data: Buffer; version: string } | null> {
  if (!UUID.test(tenantId) || !(LOGO_SLOTS as readonly string[]).includes(slot)) return null;
  const row = await dbPlatform.selectFrom('tenant_logo_assets')
    .select(['mime', 'data', 'version'])
    .where('tenant_id', '=', tenantId)
    .where('slot', '=', slot)
    .executeTakeFirst();
  if (row) return row;
  // Legacy inline data-URI favicon in tenant_settings.branding.favicon (served as bytes without mutating tenant_settings).
  if (slot === 'favicon') {
    const ts = await dbPlatform.selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    const raw = ts?.settings ? (typeof ts.settings === 'string' ? JSON.parse(ts.settings) : ts.settings) : null;
    const val = raw?.branding?.favicon ?? raw?.company?.faviconUrl ?? raw?.company?.favicon;
    const m = typeof val === 'string' ? val.match(DATA_URI) : null;
    if (m) {
      const data = Buffer.from(m[2], 'base64');
      if (data.length > 0 && data.length <= MAX_BYTES) {
        const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
        const version = createHash('md5').update(val).digest('hex').slice(0, 12);
        return { mime, data, version };
      }
    }
  }
  return null;
}
