import type { FinanceIndustryKey } from '@hudumika/types';
import { sql, type Transaction } from 'kysely';
import type { FastifyRequest } from 'fastify';
import { withTenant, type Database } from '../db/client.js';

/**
 * One workspace, one kind of business. Garages, parts sellers and dealers are customers of the
 * finance and insurance marketplaces; only lenders and insurers stand on the other side of them.
 * requireEntitlement('gulax') calls assertBusinessRoute on every Gulax request, so a page hidden
 * in the menu is also refused by the server.
 */
type Trx = Transaction<Database>;
export const BUSINESS_TYPES = ['garage', 'parts', 'dealer', 'finance', 'insurance'] as const;
export type BusinessType = typeof BUSINESS_TYPES[number];

const TRADERS: BusinessType[] = ['garage', 'parts', 'dealer'];
const LABEL: Record<BusinessType, string> = { garage: 'garage', parts: 'parts seller', dealer: 'vehicle and equipment dealer', finance: 'lender', insurance: 'insurer' };
const PLURAL: Record<BusinessType, string> = { garage: 'garages', parts: 'parts sellers', dealer: 'vehicle and equipment dealers', finance: 'lenders', insurance: 'insurers' };

// First path segment after /v1/gulax/ → who may use it. Anything not listed is shared by all
// (me, settings, team, branches, notifications, invoices, reports, integrations, bundles).
const AREAS: Record<string, BusinessType[]> = {
  'job-cards': ['garage'], vehicles: ['garage'], 'my-work': ['garage'], technicians: ['garage'], warranty: ['garage'], yard: ['garage'],
  cameras: ['garage'], services: ['garage'], 'service-plans': ['garage'], diagrams: ['garage'], 'field-sync': ['garage'],
  store: TRADERS, hire: TRADERS, marketplace: TRADERS, estimates: TRADERS, assets: TRADERS, catalog: TRADERS, imports: TRADERS, recalls: TRADERS,
  provenance: TRADERS, stock: TRADERS, 'stock-transfers': TRADERS, 'supplier-portal': TRADERS, anga: ['garage', 'parts'],
  financing: ['finance', 'dealer'],
};

// Answering a provider's question (shares/:id/respond) is the applicant's side of the desk.
const PROVIDER_WRITE = /^(products(\/|$)|shares\/[^/]+\/(?!respond$))/;
const DESK = /^(provider|dealers|distributors|lender)(\/|$)/;

/** Who may make this call. `path` is everything after /v1/gulax/, without the query string. */
export function allowedTypes(method: string, path: string, body?: any): readonly BusinessType[] {
  const [head, ...rest] = path.split('/');
  const tail = rest.join('/');
  const write = method !== 'GET' && method !== 'HEAD';
  if (head === 'finance-market') {
    if (DESK.test(tail) || (write && PROVIDER_WRITE.test(tail))) return ['finance', 'dealer'];
    // A dealer sends its customers' purchases to lenders; everyone else borrows for their own business.
    if (write && tail === 'applications') return body?.applicant_type === 'tenant_business' ? TRADERS : ['dealer'];
    return BUSINESS_TYPES;
  }
  if (head === 'insurance-market') {
    if (DESK.test(tail) || (write && PROVIDER_WRITE.test(tail))) return ['insurance'];
    // Brokers and dealers arrange cover for customers; everyone else insures their own business.
    if (write && tail === 'requests') return body?.application_mode === 'direct_business' ? TRADERS : ['dealer', 'insurance'];
    return BUSINESS_TYPES;
  }
  if (head === 'insurance') {
    if (rest[0] === 'policies') return write ? ['insurance'] : ['garage', 'insurance'];
    return ['garage', 'insurance'];
  }
  return AREAS[head] ?? BUSINESS_TYPES;
}

// A customer (or their fleet's representative) signs in to follow their own job cards, which gulax-api's customer portal serves. The
// business's books are not theirs: from here they get who they are, the currency and their notices.
const OUTSIDERS = ['CUSTOMER', 'FLEET_REP', 'ORG', 'GUEST'];
const OUTSIDER_READS = /^(me|settings|notifications(\/.*)?)$/;

const cache = new Map<string, { type: BusinessType; until: number }>();

/** Runs in the workspace's own transaction. `declared` is false until a manager has chosen. */
export async function businessProfile(trx: Trx, tenantId: string): Promise<{ type: BusinessType; declared: boolean }> {
  const row = await trx.selectFrom('gulax_business_profiles' as any).select('business_type' as any).where('tenant_id' as any, '=', tenantId).executeTakeFirst() as any;
  return row ? { type: row.business_type, declared: true } : { type: 'garage', declared: false };
}

/** Has this workspace traded yet? One that has cannot turn into a lender or insurer. */
export async function hasTraded(trx: Trx, tenantId: string): Promise<boolean> {
  const r = await sql<{ t: boolean }>`select (exists(select 1 from finance_job_cards where tenant_id = ${tenantId}::uuid)
    or exists(select 1 from products where tenant_id = ${tenantId}::uuid) or exists(select 1 from sales_invoices where tenant_id = ${tenantId}::uuid)) as t`.execute(trx);
  return r.rows[0].t;
}

const FINANCE_INDUSTRIES_OF: Record<BusinessType, FinanceIndustryKey[]> = { garage: ['automotive'], parts: ['retail', 'automotive'], dealer: ['automotive'], finance: ['lending'], insurance: ['insurance'] };

export class BusinessTypeError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

/** The platform may change a type later; a workspace chooses once. */
export async function declareBusiness(trx: Trx, tenantId: string, type: BusinessType, userId: string | null, byPlatform = false) {
  const cur = await businessProfile(trx, tenantId);
  if (cur.declared && cur.type === type) return cur;
  if (!byPlatform) {
    if (cur.declared) throw new BusinessTypeError(409, `This workspace is registered as ${cur.type === 'insurance' ? 'an' : 'a'} ${LABEL[cur.type]}. Register a separate workspace for another kind of business`);
    if (!TRADERS.includes(type) && await hasTraded(trx, tenantId)) throw new BusinessTypeError(409, `This workspace already sells or services. Register a separate workspace for your ${LABEL[type]} business`);
  }
  await trx.insertInto('gulax_business_profiles' as any).values({ tenant_id: tenantId, business_type: type, declared_by: userId } as any)
    .onConflict(oc => oc.column('tenant_id' as any).doUpdateSet({ business_type: type, declared_by: userId, updated_at: new Date() } as any)).execute();
  const trades = TRADERS.includes(type);
  const caps = { can_workshop: type === 'garage', can_buy_marketplace: trades, can_sell_marketplace: trades, can_rent_equipment: trades, can_apply_finance: trades,
    can_underwrite_finance: type === 'finance' || type === 'dealer', can_buy_insurance: trades, can_underwrite_insurance: type === 'insurance', can_originate_dealer_sales: type === 'dealer', updated_at: new Date() };
  // Lending and underwriting still need the platform's verification; workspaceCapabilities checks it.
  await trx.insertInto('gulax_workspace_capabilities' as any).values({ tenant_id: tenantId, ...caps } as any)
    .onConflict(oc => oc.column('tenant_id' as any).doUpdateSet(caps as any)).execute();
  // So expenses and products in FinOps offer this trade's own categories. A workspace that chose its own keeps them.
  await trx.insertInto('tenant_finance_profiles').values({ tenant_id: tenantId, industries: JSON.stringify(FINANCE_INDUSTRIES_OF[type]), updated_by: userId, updated_at: new Date() })
    .onConflict(oc => oc.column('tenant_id').doNothing()).execute();
  cache.delete(tenantId);
  return { type, declared: true };
}

/** Null when the workspace's kind of business may make this call, else the reason to refuse it. */
export async function businessRouteRefusal(request: FastifyRequest): Promise<string | null> {
  const m = /\/v1\/gulax\/([^?]*)/.exec(request.url);
  if (!m || request.user!.role === 'SUPER_ADMIN') return null;
  const path = m[1].replace(/\/+$/, '');
  if (OUTSIDERS.includes(String(request.user!.role)) && !(OUTSIDER_READS.test(path) && (request.method === 'GET' || path.startsWith('notifications')))) return 'Not available for this account type';
  const allowed = allowedTypes(request.method, path, request.body);
  if (allowed.length === BUSINESS_TYPES.length) return null;
  const tenantId = request.user!.tenant_id;
  const hit = cache.get(tenantId);
  let type = hit && hit.until > Date.now() ? hit.type : null;
  if (!type) {
    const p = await withTenant(tenantId, async trx => {
      const cur = await businessProfile(trx, tenantId);
      // Setting up a lender or insurer profile in a workspace that has done nothing else is the registration.
      const registering = request.method === 'PUT' && path === 'finance-market/provider' ? ((request.body as any)?.kind === 'dealer_finance' ? 'dealer' : 'finance')
        : request.method === 'PUT' && path === 'insurance-market/provider' ? 'insurance' : null;
      if (cur.declared || !registering || await hasTraded(trx, tenantId)) return cur;
      return declareBusiness(trx, tenantId, registering, request.user!.sub);
    });
    type = p.type;
    if (p.declared) cache.set(tenantId, { type, until: Date.now() + 30_000 });
  }
  return allowed.includes(type) ? null : `Only ${allowed.map(a => PLURAL[a]).join(' and ')} can use this. Your workspace is registered as ${type === 'insurance' ? 'an' : 'a'} ${LABEL[type]}`;
}
