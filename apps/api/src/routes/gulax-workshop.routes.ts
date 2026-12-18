import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { industryParam, jobInIndustry, workInIndustry, customerInIndustry, productInIndustry, productMarkedForIndustry } from '../lib/gulax-units.js';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { addonBilledForToday, addonChargeToday, addonCurrenciesOf, addonPriceFor, billingCycleOf, periodBounds } from '../services/subscription-billing.service.js';
import { hasActiveAddonGrant, requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { defaultTaxCode } from '../services/tax-code.service.js';
import { checkLocationLimit } from '../lib/plan-limits.js';
import { invoiceGrandTotal, invoiceNetAndTax } from '../services/invoice-totals.js';
import { lineMetaSchema, applyLineMeta } from '../lib/gulax-job-line-meta.js';
import { renderGulaxInvoicePdf } from '../services/gulax-invoice-pdf.service.js';
import { getInvoiceHuduPayState, startInvoiceHuduPay, HuduPayInvoiceError } from '../services/hudupay-invoice.service.js';
import {
  commitUnitInTrx,
  transitionUnitByReferenceInTrx,
  UnitCommitmentError,
} from '../services/gulax-unit-commitment.service.js';

/**
 * The reads and edits the standalone Gulax app's workshop screens need
 * (gulax/gulax-app; it has no database of its own since migration 940).
 * Vehicles and job cards live in finance_vehicle_records / finance_job_cards;
 * a job card's labour and parts are finance_industry_work_lines on its work
 * order, the lines POST /job-cards/:id/bill (gulax-crud.routes.ts) invoices.
 *
 * GET /vehicles and GET /job-cards moved here from gulax.routes.ts with
 * their response keys unchanged ({ vehicles }, { jobCards }); the rows gained
 * fields, so the apps/web Gulax pages keep working.
 */

class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

const uuid = z.string().uuid();
const idParams = z.object({ id: uuid });

/** Job-card line types as the Gulax UI names them → work-line kind and unit. */
const LINE_TYPES = {
  labour: { kind: 'time', unit: 'hr' },
  part: { kind: 'material', unit: 'pc' },
  sublet: { kind: 'service', unit: 'job' },
  other: { kind: 'expense', unit: 'misc' },
} as const;
type LineType = keyof typeof LINE_TYPES;
const KIND_TO_TYPE: Record<string, LineType> = { time: 'labour', material: 'part', service: 'sublet', expense: 'other', milestone: 'other' };

const lineSchema = z.object({
  type: z.enum(['labour', 'part', 'sublet', 'other']).default('labour'),
  description: z.string().trim().min(1).max(500),
  quantity: z.number().finite().positive().max(1e6).default(1),
  unit_price: z.number().finite().min(0).max(1e12),
  cost_price: z.number().finite().min(0).max(1e12).default(0),
  unit_id: uuid.optional().nullable(),
});

const jobCardDetailsSchema = z.object({
  reported_fault: z.string().trim().min(1).optional(),
  diagnosis: z.string().nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  bay_number: z.string().nullable().optional(),
  technician_id: uuid.nullable().optional(),
  estimated_hours: z.number().nonnegative().nullable().optional(),
  actual_hours: z.number().nonnegative().nullable().optional(),
  mileage_in: z.number().int().nonnegative().nullable().optional(),
  mileage_out: z.number().int().nonnegative().nullable().optional(),
  fuel_level: z.number().int().min(0).max(100).nullable().optional(),
  checkin_items: z.unknown().optional(),
  scratch_map: z.unknown().optional(),
  inspection: z.unknown().optional(),
  insurance_company: z.string().nullable().optional(),
  insurance_policy_no: z.string().nullable().optional(),
  insurance_cover: z.string().nullable().optional(),
  insurance_expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  next_service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  next_service_km: z.number().int().nonnegative().nullable().optional(),
});
const JSON_FIELDS = ['checkin_items', 'scratch_map', 'inspection'] as const;

function toLine(row: { id: string; kind: string; description: string; quantity: unknown; rate: unknown; cost_rate: unknown; approved: boolean; billable?: boolean; invoice_id: string | null; created_at: Date }) {
  const quantity = Number(row.quantity); const unitPrice = Number(row.rate);
  return {
    id: row.id, type: KIND_TO_TYPE[row.kind] ?? 'other', description: row.description,
    quantity, unit_price: unitPrice, cost_price: Number(row.cost_rate), total: quantity * unitPrice,
    approved: row.approved, billable: row.billable !== false, invoice_id: row.invoice_id, created_at: row.created_at,
  };
}

// ── Workspace settings (migration 945) ─────────────────────────────────────
const SETTINGS_DEFAULTS = {
  modules: { marketplace: true, insurance: true, finance: true, anga: true },
  prefs: {
    invoicePrefix: 'INV', quotePrefix: 'QT', jobCardPrefix: 'JC', invoiceDueDays: 30,
    invoiceFooter: 'Thank you for your business. Payment due within the agreed terms.',
    quoteFooter: 'This quote is valid for 30 days from the date of issue.',
    mileageUnit: 'km' as 'km' | 'mi' | 'miles', defaultFuelType: 'Petrol', timezone: 'Africa/Dar_es_Salaam', dateFormat: 'DD/MM/YYYY',
    locale: 'en' as 'en' | 'sw' | 'fr',
    notifyNewJob: true, notifyJobComplete: true, notifyInvoicePaid: true, notifyLowStock: true,
    showTaxOnInvoice: true, requireMileageOnCheckin: true, allowWalkinBooking: true, autoGenerateJobNumber: true,
    storeShipping: 'free' as 'free' | 'flat' | 'pickup', storeShippingRate: 0, storeReturnPolicy: '', storeTerms: '',
    // GMS ▸ Live CCTV wall: cameras per page ('auto' fits the screen) and whether the event-log strip shows.
    cctvPerPage: 'auto' as 'auto' | '1' | '2' | '4' | '6' | '9', cctvShowLogs: true,
  },
  branding: { theme: 'classic', headingFont: 'geist', accent: '#ff9900', cardRadius: 18, density: 'comfortable' as 'comfortable' | 'compact' },
};
const settingsPatchSchema = z.object({
  modules: z.object({ marketplace: z.boolean(), insurance: z.boolean(), finance: z.boolean(), anga: z.boolean() }).partial().optional(),
  prefs: z.object({
    invoicePrefix: z.string().trim().regex(/^[A-Z0-9-]{1,8}$/i), quotePrefix: z.string().trim().regex(/^[A-Z0-9-]{1,8}$/i),
    jobCardPrefix: z.string().trim().regex(/^[A-Z0-9-]{1,8}$/i), invoiceDueDays: z.number().int().min(0).max(365),
    invoiceFooter: z.string().max(1000), quoteFooter: z.string().max(1000),
    mileageUnit: z.enum(['km', 'mi', 'miles']), defaultFuelType: z.string().max(40), timezone: z.string().regex(/^[A-Za-z]+(?:\/[A-Za-z_+-]+){0,2}$/),
    dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'D MMM YYYY']), locale: z.enum(['en', 'sw', 'fr']),
    notifyNewJob: z.boolean(), notifyJobComplete: z.boolean(), notifyInvoicePaid: z.boolean(), notifyLowStock: z.boolean(),
    showTaxOnInvoice: z.boolean(), requireMileageOnCheckin: z.boolean(), allowWalkinBooking: z.boolean(), autoGenerateJobNumber: z.boolean(),
    storeShipping: z.enum(['free', 'flat', 'pickup']), storeShippingRate: z.number().min(0).max(1e9),
    storeReturnPolicy: z.string().max(4000), storeTerms: z.string().max(8000),
    cctvPerPage: z.enum(['auto', '1', '2', '4', '6', '9']), cctvShowLogs: z.boolean(),
  }).partial().optional(),
  branding: z.object({
    theme: z.enum(['classic', 'atmosphere']),
    headingFont: z.enum(['geist', 'mattone', 'glf-cikutra', 'peace-sans']),
    accent: z.string().regex(/^#[0-9a-f]{6}$/i),
    cardRadius: z.number().int().min(8).max(24),
    density: z.enum(['comfortable', 'compact']),
  }).partial().optional(),
});

/** WCAG relative luminance contrast between two #rrggbb colours. */
function contrastRatio(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : typeof v === 'string' ? JSON.parse(v) : {});

/** The equipment passport behind a workshop record, when it has one: its meter, location and industry facts. */
async function passportOf(trx: any, tenantId: string, vehicleId: string) {
  return (await sql<any>`select id, name, permanent_code, meter_type, current_meter::float8 as current_meter, station_name, specialist_meta
    from gulax_assets where tenant_id = ${tenantId} and vehicle_record_id = ${vehicleId} limit 1`.execute(trx)).rows[0] ?? null;
}

export async function gulaxWorkshopRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  // ── Workspace settings ─────────────────────────────────────────────────
  server.get('/settings', async (request) => {
    const tenantId = request.user.tenant_id;
    const [yard, wash] = await Promise.all([hasActiveAddonGrant(tenantId, 'gulax.yard'), hasActiveAddonGrant(tenantId, 'gulax.wash')]);
    const [row, taxCode] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('gulax_workspace_settings').select(['modules', 'prefs', 'branding', 'updated_at']).where('tenant_id', '=', tenantId).executeTakeFirst(),
      defaultTaxCode(trx, tenantId, 'SALES'),
    ]));
    return {
      // The rate estimates and invoices apply (the workspace's default sales tax code), so quick quotes match them.
      sales_tax: taxCode ? { code: taxCode.code, rate: Number(taxCode.rate) } : null,
      // yard and wash aren't stored switches: each is on while its paid add-on is (see /addons/:key).
      modules: { ...SETTINGS_DEFAULTS.modules, ...asObj(row?.modules), yard, wash },
      prefs: { ...SETTINGS_DEFAULTS.prefs, ...asObj(row?.prefs) },
      branding: { ...SETTINGS_DEFAULTS.branding, ...asObj(row?.branding) },
      updated_at: row?.updated_at ?? null,
    };
  });

  server.patch('/settings', { preHandler: requireRole('ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (request) => {
    const body = settingsPatchSchema.parse(request.body);
    // The accent carries dark ink (buttons, active pills); keep it readable.
    if (body.branding?.accent && contrastRatio(body.branding.accent, '#1a1204') < 4.5) {
      throw new HttpError(400, 'That accent is too dark for button text. Pick a lighter accent (contrast with dark ink must be at least 4.5:1).');
    }
    const tenantId = request.user.tenant_id;
    const [yard, wash] = await Promise.all([hasActiveAddonGrant(tenantId, 'gulax.yard'), hasActiveAddonGrant(tenantId, 'gulax.wash')]);
    return withTenant(tenantId, async trx => {
      const cur = await trx.selectFrom('gulax_workspace_settings').select(['modules', 'prefs', 'branding'])
        .where('tenant_id', '=', tenantId).forUpdate().executeTakeFirst();
      const next = {
        modules: JSON.stringify({ ...asObj(cur?.modules), ...(body.modules ?? {}) }),
        prefs: JSON.stringify({ ...asObj(cur?.prefs), ...(body.prefs ?? {}) }),
        branding: JSON.stringify({ ...asObj(cur?.branding), ...(body.branding ?? {}) }),
      };
      await trx.insertInto('gulax_workspace_settings')
        .values({ tenant_id: tenantId, ...next, updated_by: request.user.sub })
        .onConflict(oc => oc.column('tenant_id').doUpdateSet({ ...next, updated_by: request.user.sub, updated_at: sql`now()` }))
        .execute();
      return {
        modules: { ...SETTINGS_DEFAULTS.modules, ...JSON.parse(next.modules), yard, wash },
        prefs: { ...SETTINGS_DEFAULTS.prefs, ...JSON.parse(next.prefs) },
        branding: { ...SETTINGS_DEFAULTS.branding, ...JSON.parse(next.branding) },
      };
    });
  });

  /**
   * The Yard & Parking (yard) or Wash Bays (wash) add-on for this workspace: on or off, what it costs, what
   * switching it on would charge today, and what is still open in it. Switching goes through /v1/addons/gulax-<key>.
   */
  server.get('/addons/:key', async (request) => {
    const { key } = z.object({ key: z.enum(['yard', 'wash']) }).parse(request.params);
    const tenantId = request.user.tenant_id;
    const code = `gulax-${key}`;
    const addon = await dbPlatform.selectFrom('package_addons').selectAll().where('code', '=', code).executeTakeFirst();
    if (!addon) throw new HttpError(404, 'This add-on is not available');
    return withTenant(tenantId, async trx => {
      const [mine, currencies, tenant, billed, open] = await Promise.all([
        trx.selectFrom('tenant_addons').select(['status', 'complimentary']).where('tenant_id', '=', tenantId).where('addon_code', '=', code).executeTakeFirst(),
        addonCurrenciesOf(trx, tenantId),
        billingCycleOf(trx, tenantId),
        addonBilledForToday(trx, tenantId, addon.name),
        key === 'yard'
          ? sql<{ n: number }>`select count(*)::int as n from gulax_visits where tenant_id = ${tenantId} and status in ('on_site', 'ready_collection')`.execute(trx)
          : sql<{ n: number }>`select count(*)::int as n from gulax_wash_bookings where tenant_id = ${tenantId} and status in ('booked', 'in_progress') and upper(slot) > now()`.execute(trx),
      ]);
      const price = addonPriceFor(addon, currencies);
      const now = new Date();
      return {
        key, on: mine?.status === 'active' && addon.is_active, available: addon.is_active, free: mine?.status === 'active' && mine.complimentary,
        monthly_price: price.monthly, annual_price: price.annual, currency: price.currency, billing_cycle: tenant?.cycle ?? 'monthly',
        period_end: periodBounds(now, tenant?.cycle, tenant?.anniversary).end.toISOString().slice(0, 10),
        charge_today: billed ? 0 : addonChargeToday(price, now, tenant?.cycle, tenant?.anniversary), already_billed: billed,
        /** Vehicles still in the yard, or washes still to do. */
        open: open.rows[0].n,
        can_manage: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'].includes(String(request.user.role)),
      };
    });
  });

  // ── Notifications (Hudumika's in-app notifications for this user) ─────
  // Workspace-wide notices (user_id null) and the user's own. Only the
  // user's own read notifications can be cleared; shared ones are never deleted here.
  const myNotifications = (trx: any, tenantId: string, userId: string) => trx.selectFrom('notifications')
    .where('tenant_id', '=', tenantId)
    .where((eb: any) => eb.or([eb('user_id', '=', userId), eb('user_id', 'is', null)]))
    .where((eb: any) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', new Date())]))
    .where((eb: any) => eb.or([eb('channel', 'is', null), eb('channel', '=', 'IN_APP')]));
  server.get('/notifications', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => ({
      notifications: await myNotifications(trx, tenantId, request.user.sub)
        .select(['id', 'type', 'title', 'message', 'link', 'read', 'read_at', 'app', 'created_at'])
        .orderBy('created_at', 'desc').limit(30).execute(),
    }));
  });
  server.patch('/notifications/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const r = await myNotifications(trx, tenantId, request.user.sub).select('id').where('id', '=', id).executeTakeFirst();
      if (!r) throw new HttpError(404, 'Notification not found');
      await trx.updateTable('notifications').set({ read: true, read_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { ok: true };
    });
  });
  server.patch('/notifications', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const ids = (await myNotifications(trx, tenantId, request.user.sub).select('id').where('read', '=', false).limit(500).execute()).map((r: any) => r.id);
      if (ids.length) await trx.updateTable('notifications').set({ read: true, read_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', 'in', ids).execute();
      return { ok: true, marked: ids.length };
    });
  });
  server.delete('/notifications', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const r = await trx.deleteFrom('notifications').where('tenant_id', '=', tenantId).where('user_id', '=', request.user.sub).where('read', '=', true).executeTakeFirst();
      return { ok: true, cleared: Number(r.numDeletedRows ?? 0) };
    });
  });

  // ── Team (the workspace's Hudumika people; roles are set in Hudumika) ──
  server.get('/team', async (request) => {
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(10000).default(10000),
      offset: z.coerce.number().int().min(0).default(0),
      q: z.string().trim().max(120).optional(),
    }).parse(request.query ?? {});
    const tenantId = request.user.tenant_id;
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
    return withTenant(tenantId, async trx => {
      const members = (await sql<any>`
        select u.id, u.name, u.email, u.role, u.avatar_url, u.active, u.created_at,
               coalesce(oj.open_jobs, 0)::int as open_jobs
        from users u
        left join (
          select technician_id, count(*)::int as open_jobs
          from finance_job_cards
          where tenant_id = ${tenantId}
            and technician_id is not null
            and status in ('received', 'diagnosing', 'awaiting_parts', 'in_progress', 'quality_check')
          group by technician_id
        ) oj on oj.technician_id = u.id
        where u.tenant_id = ${tenantId}
          and (${like}::text is null or u.name ilike ${like} or u.email ilike ${like} or u.role::text ilike ${like})
        order by u.active desc, u.name asc nulls last, u.created_at asc
        limit ${q.limit} offset ${q.offset}
      `.execute(trx)).rows;
      return { members };
    });
  });

  // ── Analytics (last N months; revenue = money received on workshop invoices) ──
  server.get('/analytics', async (request) => {
    const q = z.object({
      months: z.coerce.number().int().min(1).max(24).default(6),
      tz: z.string().regex(/^[A-Za-z]+(?:\/[A-Za-z_+-]+){0,2}$/).default('Africa/Dar_es_Salaam'),
      industry: industryParam.optional(),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const monthly = await sql<{ month: string; revenue: number; jobs: number; invoiced: number }>`
        with m as (
          select to_char(gs, 'YYYY-MM') as month from generate_series(
            date_trunc('month', now() at time zone ${q.tz}) - make_interval(months => ${q.months}::int - 1),
            date_trunc('month', now() at time zone ${q.tz}), interval '1 month') gs
        ),
        inv as (select w.invoice_id from finance_industry_work w where w.tenant_id = ${tenantId} and w.industry = 'automotive' and w.invoice_id is not null and ${workInIndustry(tenantId, q.industry)}),
        rev as (select to_char(p.payment_date, 'YYYY-MM') as month, sum(p.amount)::float8 as revenue
                from invoice_payments p join inv on inv.invoice_id = p.invoice_id where p.tenant_id = ${tenantId} group by 1),
        jobs as (select to_char(j.received_at at time zone ${q.tz}, 'YYYY-MM') as month, count(*)::int as jobs
                 from finance_job_cards j where j.tenant_id = ${tenantId} and ${jobInIndustry(tenantId, q.industry)} group by 1),
        invd as (select to_char(si.created_at at time zone ${q.tz}, 'YYYY-MM') as month, count(*)::int as invoiced
                 from sales_invoices si join inv on inv.invoice_id = si.id where si.tenant_id = ${tenantId} group by 1)
        select m.month, coalesce(rev.revenue, 0)::float8 as revenue, coalesce(jobs.jobs, 0)::int as jobs, coalesce(invd.invoiced, 0)::int as invoiced
        from m left join rev using (month) left join jobs using (month) left join invd using (month) order by m.month`.execute(trx);

      const jobStatus = await trx.selectFrom('finance_job_cards as j').select(['j.status', sql<number>`count(*)::int`.as('count')])
        .where('j.tenant_id', '=', tenantId).where(jobInIndustry(tenantId, q.industry)).groupBy('status').execute();
      const invoiceStatus = await trx.selectFrom('sales_invoices as si')
        .innerJoin('finance_industry_work as w', join => join.onRef('w.invoice_id', '=', 'si.id').on('w.tenant_id', '=', tenantId))
        .select(['si.status', sql<number>`count(*)::int`.as('count')])
        .where('si.tenant_id', '=', tenantId).where('w.industry', '=', 'automotive' as any).where(workInIndustry(tenantId, q.industry)).groupBy('si.status').execute();
      const technicians = await trx.selectFrom('finance_job_cards as j')
        .innerJoin('users as u', join => join.onRef('u.id', '=', 'j.technician_id').on('u.tenant_id', '=', tenantId))
        .select(['u.id', 'u.name', sql<number>`count(*)::int`.as('total'),
          sql<number>`count(*) filter (where j.status in ('ready','delivered'))::int`.as('completed')])
        .where('j.tenant_id', '=', tenantId).where(jobInIndustry(tenantId, q.industry)).groupBy(['u.id', 'u.name']).orderBy(sql`count(*) filter (where j.status in ('ready','delivered'))`, 'desc').limit(50).execute();
      const customers = await trx.selectFrom('customers').select([
        sql<number>`count(*)::int`.as('total'),
        sql<number>`count(*) filter (where created_at >= date_trunc('month', now() at time zone ${q.tz}) at time zone ${q.tz})::int`.as('new_this_month'),
      ]).where('tenant_id', '=', tenantId).where(customerInIndustry(tenantId, q.industry)).executeTakeFirstOrThrow();
      // Average invoice value from the invoices' own lines (gross, workshop invoices only).
      const avg = await sql<{ avg: number | null; n: number }>`
        select avg(t.total)::float8 as avg, count(*)::int as n from (
          select sum(l.qty * l.rate * (1 + coalesce(l.tax_pct, 0) / 100)) as total
          from sales_invoice_lines l join sales_invoices si on si.id = l.invoice_id
          join finance_industry_work w on w.invoice_id = si.id and w.tenant_id = ${tenantId} and w.industry = 'automotive'
          where si.tenant_id = ${tenantId} and si.status not in ('Void', 'Draft', 'Cancelled') and ${workInIndustry(tenantId, q.industry)} group by si.id) t`.execute(trx);
      return {
        monthly: monthly.rows, job_status: jobStatus, invoice_status: invoiceStatus, technicians,
        customers, avg_invoice_value: avg.rows[0]?.avg ?? 0, invoice_count: avg.rows[0]?.n ?? 0, time_zone: q.tz,
      };
    });
  });

  /**
   * In-depth analytics for the same period as /analytics: what the work earned and cost by line
   * type, the best-earning services, parts, customers and makes, how long jobs take, which weekdays
   * are busiest, what each technician billed, money still owed (aged by due date) and store sales.
   * Real records only; workshop (automotive) work and its FinOps invoices.
   */
  server.get('/analytics/deep', async (request) => {
    const q = z.object({
      months: z.coerce.number().int().min(1).max(24).default(6),
      tz: z.string().regex(/^[A-Za-z]+(?:\/[A-Za-z_+-]+){0,2}$/).default('Africa/Dar_es_Salaam'),
      industry: industryParam.optional(),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const since = sql`(date_trunc('month', now() at time zone ${q.tz}) - make_interval(months => ${q.months}::int - 1)) at time zone ${q.tz}`;
      const lines = sql`
        select l.kind, l.description, (l.quantity * l.rate)::float8 as billed, (l.quantity * l.cost_rate)::float8 as cost, l.quantity::float8 as qty,
               w.customer_id, j.technician_id, v.make
        from finance_industry_work_lines l
        join finance_industry_work w on w.id = l.work_id and w.tenant_id = l.tenant_id and w.industry = 'automotive'
        left join finance_job_cards j on j.work_id = w.id and j.tenant_id = w.tenant_id
        left join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = w.tenant_id
        where l.tenant_id = ${tenantId} and l.billable and l.created_at >= ${since} and ${workInIndustry(tenantId, q.industry)}`;

      const [mix, services, parts, customers, makes, turnaround, weekdays, techs, receivables, store] = await Promise.all([
        sql<{ kind: string; billed: number; cost: number; lines: number }>`
          select x.kind, sum(x.billed)::float8 as billed, sum(x.cost)::float8 as cost, count(*)::int as lines from (${lines}) x group by x.kind order by 2 desc`.execute(trx),
        sql<{ name: string; billed: number; cost: number; times: number }>`
          select x.description as name, sum(x.billed)::float8 as billed, sum(x.cost)::float8 as cost, count(*)::int as times
          from (${lines}) x where x.kind in ('time', 'service') group by x.description order by 2 desc limit 10`.execute(trx),
        sql<{ name: string; billed: number; cost: number; qty: number }>`
          select x.description as name, sum(x.billed)::float8 as billed, sum(x.cost)::float8 as cost, sum(x.qty)::float8 as qty
          from (${lines}) x where x.kind = 'material' group by x.description order by 2 desc limit 10`.execute(trx),
        sql<{ id: string; name: string; billed: number; jobs: number }>`
          select c.id, c.name, sum(x.billed)::float8 as billed,
                 (select count(*) from finance_job_cards j2 join finance_industry_work w2 on w2.id = j2.work_id
                  where j2.tenant_id = ${tenantId} and w2.customer_id = c.id and j2.received_at >= ${since} and ${jobInIndustry(tenantId, q.industry, 'j2')})::int as jobs
          from (${lines}) x join customers c on c.id = x.customer_id and c.tenant_id = ${tenantId}
          group by c.id, c.name order by 3 desc limit 10`.execute(trx),
        sql<{ make: string; jobs: number }>`
          select coalesce(nullif(trim(v.make), ''), 'Unknown') as make, count(*)::int as jobs
          from finance_job_cards j join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = j.tenant_id
          where j.tenant_id = ${tenantId} and j.received_at >= ${since} and ${jobInIndustry(tenantId, q.industry)} group by 1 order by 2 desc limit 8`.execute(trx),
        sql<{ done: number; avg_h: number | null; median_h: number | null; p90_h: number | null; open: number; open_avg_age_h: number | null }>`
          select count(*) filter (where j.completed_at is not null)::int as done,
                 avg(extract(epoch from (j.completed_at - j.received_at)) / 3600) filter (where j.completed_at is not null)::float8 as avg_h,
                 percentile_cont(0.5) within group (order by extract(epoch from (j.completed_at - j.received_at)) / 3600) filter (where j.completed_at is not null)::float8 as median_h,
                 percentile_cont(0.9) within group (order by extract(epoch from (j.completed_at - j.received_at)) / 3600) filter (where j.completed_at is not null)::float8 as p90_h,
                 count(*) filter (where j.status not in ('ready', 'delivered', 'cancelled'))::int as open,
                 avg(extract(epoch from (now() - j.received_at)) / 3600) filter (where j.status not in ('ready', 'delivered', 'cancelled'))::float8 as open_avg_age_h
          from finance_job_cards j where j.tenant_id = ${tenantId} and (j.received_at >= ${since} or j.status not in ('ready', 'delivered', 'cancelled')) and ${jobInIndustry(tenantId, q.industry)}`.execute(trx),
        sql<{ dow: number; jobs: number }>`
          select extract(isodow from j.received_at at time zone ${q.tz})::int as dow, count(*)::int as jobs
          from finance_job_cards j where j.tenant_id = ${tenantId} and j.received_at >= ${since} and ${jobInIndustry(tenantId, q.industry)} group by 1 order by 1`.execute(trx),
        sql<{ id: string; name: string | null; billed: number; jobs: number; done: number; avg_h: number | null }>`
          select u.id, u.name,
                 coalesce((select sum(x.billed) from (${lines}) x where x.technician_id = u.id), 0)::float8 as billed,
                 count(j.*)::int as jobs,
                 count(j.*) filter (where j.status in ('ready', 'delivered'))::int as done,
                 avg(extract(epoch from (j.completed_at - j.received_at)) / 3600) filter (where j.completed_at is not null)::float8 as avg_h
          from finance_job_cards j join users u on u.id = j.technician_id and u.tenant_id = j.tenant_id
          where j.tenant_id = ${tenantId} and j.received_at >= ${since} and ${jobInIndustry(tenantId, q.industry)}
          group by u.id, u.name order by 3 desc limit 20`.execute(trx),
        sql<{ bucket: string; owed: number; invoices: number }>`
          with inv as (
            select si.id, si.due_date, si.received::float8 as received,
                   (select sum(l.qty * l.rate * (1 + coalesce(l.tax_pct, 0) / 100)) from sales_invoice_lines l where l.invoice_id = si.id)::float8 as total
            from sales_invoices si
            join finance_industry_work w on w.invoice_id = si.id and w.tenant_id = si.tenant_id and w.industry = 'automotive'
            where si.tenant_id = ${tenantId} and si.status in ('Unpaid', 'Partial', 'Overdue') and ${workInIndustry(tenantId, q.industry)}
          )
          select case
                   when due_date is null or due_date >= current_date then 'current'
                   when current_date - due_date <= 30 then '1-30'
                   when current_date - due_date <= 60 then '31-60'
                   when current_date - due_date <= 90 then '61-90'
                   else '90+' end as bucket,
                 sum(greatest(coalesce(total, 0) - coalesce(received, 0), 0))::float8 as owed, count(*)::int as invoices
          from inv group by 1`.execute(trx),
        sql<{ month: string; revenue: number; orders: number }>`
          select to_char(o.created_at at time zone ${q.tz}, 'YYYY-MM') as month,
                 sum(oi.quantity * oi.unit_price)::float8 as revenue, count(distinct o.id)::int as orders
          from gulax_store_orders o join gulax_store_order_items oi on oi.order_id = o.id and oi.tenant_id = o.tenant_id
          left join products p on p.id = oi.product_id and p.tenant_id = o.tenant_id
          where o.tenant_id = ${tenantId} and o.status <> 'cancelled' and o.created_at >= ${since} and ${productMarkedForIndustry(tenantId, q.industry)} group by 1 order by 1`.execute(trx),
      ]);
      return {
        months: q.months, time_zone: q.tz,
        mix: mix.rows, services: services.rows, parts: parts.rows, customers: customers.rows, makes: makes.rows,
        turnaround: turnaround.rows[0] ?? null, weekdays: weekdays.rows, technicians: techs.rows,
        receivables: receivables.rows, store: store.rows,
      };
    });
  });

  // ── Branches ───────────────────────────────────────────────────────────
  // A Gulax branch is the tenant's base business location (`locations`,
  // plan-limited by checkLocationLimit), so yards, stock and visits share one
  // branch list with the rest of Hudumika.
  server.get('/branches', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => ({
      branches: await trx.selectFrom('locations').select(['id', 'name', 'code', 'type', 'city', 'country', 'created_at'])
        .where('tenant_id', '=', tenantId).orderBy('created_at', 'asc').limit(500).execute(),
    }));
  });

  server.post('/branches', { preHandler: requireRole('MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (request, reply) => {
    const body = z.object({
      name: z.string().trim().min(1).max(255),
      code: z.string().trim().min(1).max(50).optional(),
      city: z.string().trim().min(1).max(100),
      country: z.string().trim().length(2).default('TZ'),
      type: z.enum(['branch', 'workshop', 'warehouse', 'counter', 'yard']).default('branch'),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    const check = await checkLocationLimit(tenantId);
    if (!check.allowed) throw new HttpError(403, check.message ?? 'Your plan does not allow another branch');
    const code = body.code ?? body.name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
    const branch = await withTenant(tenantId, async trx => {
      const dup = await trx.selectFrom('locations').select('id').where('tenant_id', '=', tenantId).where('code', '=', code).executeTakeFirst();
      if (dup) throw new HttpError(409, `A branch with code ${code} already exists`);
      return trx.insertInto('locations').values({ tenant_id: tenantId, name: body.name, code, type: body.type, city: body.city, country: body.country })
        .returning(['id', 'name', 'code', 'type', 'city', 'country', 'created_at']).executeTakeFirstOrThrow();
    });
    reply.status(201);
    return { branch };
  });

  /** What each branch works on. A branch with no rows works on everything the workspace does. */
  server.get('/branches/industries', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const rows = (await sql<{ location_id: string; industry_key: string }>`select location_id, industry_key from gulax_location_industries where tenant_id = ${tenantId}::uuid order by industry_key`.execute(trx)).rows;
      const industries: Record<string, string[]> = {};
      for (const r of rows) (industries[r.location_id] ??= []).push(r.industry_key);
      return { industries };
    });
  });

  server.put('/branches/:id/industries', { preHandler: requireRole('MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (request) => {
    const { id } = idParams.parse(request.params);
    const keys = [...new Set(z.object({ industries: z.array(z.string().trim().min(1).max(80)).max(60) }).parse(request.body).industries)];
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const branch = await trx.selectFrom('locations').select('id').where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!branch) throw new HttpError(404, 'Branch not found');
      const known = (await sql<{ industry_key: string }>`select industry_key from gulax_workspace_industries where tenant_id = ${tenantId}::uuid and is_enabled`.execute(trx)).rows.map(r => r.industry_key);
      if (keys.some(k => !known.includes(k))) throw new HttpError(400, 'Turn that industry on for the business first');
      await sql`delete from gulax_location_industries where tenant_id = ${tenantId}::uuid and location_id = ${id}::uuid`.execute(trx);
      for (const k of keys) await sql`insert into gulax_location_industries (tenant_id, location_id, industry_key) values (${tenantId}::uuid, ${id}::uuid, ${k})`.execute(trx);
      return { location_id: id, industries: keys };
    });
  });

  server.patch('/branches/:id', { preHandler: requireRole('MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      name: z.string().trim().min(1).max(255).optional(),
      city: z.string().trim().min(1).max(100).optional(),
      type: z.enum(['branch', 'workshop', 'warehouse', 'counter', 'yard']).optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const branch = await trx.updateTable('locations').set(body).where('tenant_id', '=', tenantId).where('id', '=', id)
        .returning(['id', 'name', 'code', 'type', 'city', 'country', 'created_at']).executeTakeFirst();
      if (!branch) throw new HttpError(404, 'Branch not found');
      return { branch };
    });
  });

  // ── Workshop overview (Gulax ▸ GMS dashboard) ───────────────────────────
  // Counters and a 14-day series from the job cards, the workshop invoices'
  // payments and stock levels. Day buckets are in the workshop's time zone.
  server.get('/overview', async (request) => {
    const q = z.object({
      days: z.coerce.number().int().min(7).max(90).default(14),
      tz: z.string().regex(/^[A-Za-z]+(?:\/[A-Za-z_+-]+){0,2}$/).default('Africa/Dar_es_Salaam'),
      industry: industryParam.optional(),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const active = ['received', 'diagnosing', 'awaiting_parts', 'in_progress', 'quality_check'];
      const counts = await trx.selectFrom('finance_job_cards as j')
        .select([
          sql<number>`count(*) filter (where j.status = any(${active}))::int`.as('active_jobs'),
          sql<number>`count(*) filter (where j.status = 'received')::int`.as('pending_jobs'),
          sql<number>`count(*) filter (where j.status in ('received','awaiting_parts') and j.received_at <= now() - interval '48 hours')::int`.as('overdue_jobs'),
          sql<number>`count(distinct j.vehicle_id) filter (where j.status = any(${active}))::int`.as('vehicles_in_bay'),
          sql<number>`count(*) filter (where j.completed_at >= date_trunc('day', now() at time zone ${q.tz}) at time zone ${q.tz})::int`.as('completed_today'),
        ])
        .where('j.tenant_id', '=', tenantId).where(jobInIndustry(tenantId, q.industry))
        .executeTakeFirstOrThrow();
      const [customers, vehicles, equipment, lowStock] = await Promise.all([
        trx.selectFrom('customers').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId).where(customerInIndustry(tenantId, q.industry)).executeTakeFirstOrThrow(),
        trx.selectFrom('finance_vehicle_records').select(sql<number>`count(*)::int`.as('n')).where('tenant_id', '=', tenantId)
          .$if(!!q.industry, qb => qb.where('industry_key', '=', q.industry!)).executeTakeFirstOrThrow(),
        // Registered equipment that has not been through the workshop yet.
        sql<{ n: number }>`select count(*)::int as n from gulax_assets a where a.tenant_id = ${tenantId} and a.vehicle_record_id is null and a.status <> 'disposed'
          and (${q.industry ?? null}::text is null or a.industry_key = ${q.industry ?? null})`.execute(trx).then(r => r.rows[0]),
        // Items at or below their reorder point (items without one are not "low").
        trx.selectFrom('inventory_items as i')
          .leftJoin('products as p', join => join.onRef('p.id', '=', 'i.product_id').on('p.tenant_id', '=', tenantId))
          .select(sql<number>`count(*)::int`.as('n'))
          .where('i.tenant_id', '=', tenantId).where(productInIndustry(tenantId, q.industry))
          .where('i.reorder_point', 'is not', null)
          .where(sql<boolean>`coalesce((select sum(s.qty_on_hand) from inventory_stock_levels s where s.tenant_id = ${tenantId} and s.item_id = i.id), 0) <= i.reorder_point`)
          .executeTakeFirstOrThrow(),
      ]);

      const series = await sql<{ day: string; revenue: number; jobs: number; intake: number }>`
        with d as (
          select generate_series((now() at time zone ${q.tz})::date - (${q.days}::int - 1), (now() at time zone ${q.tz})::date, interval '1 day')::date as day
        ),
        work_inv as (
          select w.invoice_id from finance_industry_work w
          where w.tenant_id = ${tenantId} and w.industry = 'automotive' and w.invoice_id is not null and ${workInIndustry(tenantId, q.industry)}
          union
          select o.invoice_id from gulax_store_orders o where o.tenant_id = ${tenantId} and o.invoice_id is not null and ${shopSale(tenantId, 'o.invoice_id')} and ${!q.industry}
        ),
        rev as (
          select coalesce(p.payment_date, (p.created_at at time zone ${q.tz})::date) as day, sum(p.amount)::float8 as revenue
          from invoice_payments p join work_inv wi on wi.invoice_id = p.invoice_id
          where p.tenant_id = ${tenantId} and coalesce(p.payment_date, (p.created_at at time zone ${q.tz})::date) >= (now() at time zone ${q.tz})::date - ${q.days}::int
          group by 1
        ),
        done as (
          select (j.completed_at at time zone ${q.tz})::date as day, count(*)::int as jobs
          from finance_job_cards j where j.tenant_id = ${tenantId} and j.completed_at >= now() - make_interval(days => ${q.days}::int + 1) and ${jobInIndustry(tenantId, q.industry)}
          group by 1
        ),
        intake as (
          select (j.received_at at time zone ${q.tz})::date as day, count(*)::int as intake
          from finance_job_cards j where j.tenant_id = ${tenantId} and j.received_at >= now() - make_interval(days => ${q.days}::int + 1) and ${jobInIndustry(tenantId, q.industry)}
          group by 1
        )
        select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(rev.revenue, 0)::float8 as revenue,
               coalesce(done.jobs, 0)::int as jobs, coalesce(intake.intake, 0)::int as intake
        from d left join rev on rev.day = d.day left join done on done.day = d.day left join intake on intake.day = d.day
        order by d.day`.execute(trx);

      const byStatus = await trx.selectFrom('finance_job_cards as j')
        .select(['status', sql<number>`count(*)::int`.as('count')])
        .where('j.tenant_id', '=', tenantId).where(jobInIndustry(tenantId, q.industry)).where('status', '!=', 'cancelled')
        .groupBy('status').orderBy(sql`count(*)`, 'desc').execute();

      return {
        ...counts,
        total_customers: customers.n,
        total_vehicles: vehicles.n,
        total_units: vehicles.n + equipment.n,
        low_stock_items: lowStock.n,
        series: series.rows,
        by_status: byStatus,
        time_zone: q.tz,
      };
    });
  });

  // ── Vehicles ───────────────────────────────────────────────────────────

  server.get('/vehicles', async (request) => {
    const q = z.object({
      q: z.string().trim().optional(), customer_id: uuid.optional(), industry: industryParam.optional(),
      // Adds registered equipment that has no workshop record yet (asset_id set, id null).
      include_equipment: z.enum(['true', 'false']).default('false'),
      limit: z.coerce.number().int().min(1).max(500).default(200),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = trx.selectFrom('finance_vehicle_records as v')
        .leftJoin('gulax_assets as ga', join => join.onRef('ga.vehicle_record_id', '=', 'v.id').on('ga.tenant_id', '=', tenantId))
        .leftJoin('customers as c', join => join.onRef('c.id', '=', 'v.customer_id').on('c.tenant_id', '=', tenantId))
        .selectAll('v')
        .select(['c.name as customer_name', 'c.phone as customer_phone', 'ga.id as asset_id', 'ga.name as asset_name', 'ga.permanent_code', 'ga.meter_type', 'ga.station_name', 'ga.specialist_meta',
          sql<number | null>`ga.current_meter::float8`.as('current_meter')])
        .select(eb => [
          eb.selectFrom('finance_job_cards as j').whereRef('j.vehicle_id', '=', 'v.id').where('j.tenant_id', '=', tenantId)
            .select(sql<number>`count(*)::int`.as('n')).as('job_count'),
          eb.selectFrom('finance_job_cards as j').whereRef('j.vehicle_id', '=', 'v.id').where('j.tenant_id', '=', tenantId)
            .select(sql<Date>`max(j.received_at)`.as('m')).as('last_visit_at'),
        ])
        .where('v.tenant_id', '=', tenantId);
      if (q.customer_id) query = query.where('v.customer_id', '=', q.customer_id);
      if (q.industry) query = query.where('v.industry_key', '=', q.industry);
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%`;
        query = query.where(eb => eb.or([
          eb('v.registration', 'ilike', like), eb('v.make', 'ilike', like), eb('v.model', 'ilike', like),
          eb('v.vin', 'ilike', like), eb('c.name', 'ilike', like),
        ]));
      }
      const vehicles = await query.orderBy('v.created_at', 'desc').limit(q.limit).execute();
      if (q.include_equipment !== 'true') return { vehicles };
      const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
      const equipment = await sql<any>`
        select null::uuid as id, a.id as asset_id, a.name as asset_name, a.permanent_code, a.owner_customer_id as customer_id,
               coalesce(a.registration_or_hull, a.serial_or_vin, a.permanent_code) as registration, a.make, a.model, a.model_year as year, a.serial_or_vin as vin,
               null::int as mileage, null::text as color, null::text as notes, null::text as fuel_type, null::text as engine_size,
               null::text as model_code, null::text as body_type, null::text as transmission, null::text as steering, null::text as drive_type,
               null::smallint as manufacture_month, null::text as origin_country, a.industry_key,
               a.meter_type, a.current_meter::float8 as current_meter, a.station_name, a.specialist_meta, a.created_at, a.updated_at,
               c.name as customer_name, c.phone as customer_phone, 0 as job_count, null::timestamptz as last_visit_at
          from gulax_assets a left join customers c on c.id = a.owner_customer_id and c.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId} and a.vehicle_record_id is null and a.status <> 'disposed'
           and (${q.industry ?? null}::text is null or a.industry_key = ${q.industry ?? null})
           and (${q.customer_id ?? null}::uuid is null or a.owner_customer_id = ${q.customer_id ?? null})
           and (${like}::text is null or concat_ws(' ', a.name, a.permanent_code, a.registration_or_hull, a.serial_or_vin, a.make, a.model, c.name) ilike ${like})
         order by a.created_at desc limit ${q.limit}`.execute(trx);
      return { vehicles: [...vehicles, ...equipment.rows] };
    });
  });

  server.get('/vehicles/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    const userId = request.user.sub;
    return withTenant(tenantId, async trx => {
      const vehicle = await trx.selectFrom('finance_vehicle_records').selectAll()
        .where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!vehicle) throw new HttpError(404, 'Vehicle not found');
      const customer = vehicle.customer_id
        ? await trx.selectFrom('customers').select(['id', 'name', 'email', 'phone']).where('tenant_id', '=', tenantId).where('id', '=', vehicle.customer_id).executeTakeFirst()
        : null;
      const jobCards = await trx.selectFrom('finance_job_cards as j')
        .innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
        .select(['j.id', 'w.reference as number', 'j.status', 'j.priority', 'j.reported_fault', 'j.mileage_in', 'j.received_at', 'j.completed_at', 'j.delivered_at', 'w.invoice_id'])
        .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('j.vehicle_id', '=', id)
        .orderBy('j.received_at', 'desc').execute();

      const visitsRes = await sql<any>`select v.id, v.visit_number, v.branch_id, l.name as branch_name, v.current_space_id,
          s.code as space_code, s.zone as space_zone, s.space_type, v.status, v.size_class, v.next_action,
          v.arrived_at, v.collected_at, v.expected_at, v.job_card_id, w.reference as job_reference,
          v.driver_name, v.driver_phone, v.invoice_id, v.parking_waived,
          coalesce((select sum(wb.price) filter (where wb.status <> 'cancelled') from gulax_wash_bookings wb
            where wb.tenant_id = v.tenant_id and wb.visit_id = v.id), 0)::numeric as washes_total
        from gulax_visits v
        left join locations l on l.id = v.branch_id
        left join gulax_yard_spaces s on s.id = v.current_space_id
        left join finance_job_cards jc on jc.id = v.job_card_id and jc.tenant_id = v.tenant_id
        left join finance_industry_work w on w.id = jc.work_id and w.tenant_id = v.tenant_id
        where v.tenant_id = ${tenantId}
          and (v.vehicle_id = ${id} or upper(regexp_replace(v.registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${vehicle.registration ?? ''}, '[[:space:]]', '', 'g')))
        order by coalesce(v.arrived_at, v.expected_at, v.created_at) desc limit 15`.execute(trx);

      const visitIds = visitsRes.rows.map((r: any) => r.id);
      const movementsByVisit = new Map<string, any[]>();
      if (visitIds.length) {
        const mvRes = await sql<any>`select m.id, m.visit_id, m.moved_at, m.notes,
            f.code as from_code, t.code as to_code, t.zone as to_zone, u.name as moved_by_name
          from gulax_visit_movements m
          left join gulax_yard_spaces f on f.id = m.from_space_id
          left join gulax_yard_spaces t on t.id = m.to_space_id
          left join users u on u.id = m.moved_by and u.tenant_id = m.tenant_id
          where m.tenant_id = ${tenantId} and m.visit_id = any(${visitIds}::uuid[])
          order by m.moved_at desc, m.id desc`.execute(trx);
        for (const m of mvRes.rows) {
          const arr = movementsByVisit.get(m.visit_id) ?? [];
          arr.push(m);
          movementsByVisit.set(m.visit_id, arr);
        }
      }

      const yardVisits = visitsRes.rows.map((v: any) => ({
        ...v,
        washes_total: Number(v.washes_total ?? 0),
        movements: movementsByVisit.get(v.id) ?? [],
      }));

      const syncedNotes = vehicle.customer_id
        ? (await sql<any>`select n.id, n.title, n.content, n.visibility, n.subject_type, n.subject_id, n.created_at, n.updated_at,
            u.name as author_name
          from notes n
          left join users u on u.id = n.created_by and u.tenant_id = n.tenant_id
          where n.tenant_id = ${tenantId}
            and n.is_trashed = false
            and n.subject_type = 'customer'
            and n.subject_id = ${vehicle.customer_id}
            and (n.visibility = 'team' or n.created_by = ${userId}
              or exists (select 1 from note_shares ns where ns.note_id = n.id and ns.tenant_id = n.tenant_id and ns.user_id = ${userId}))
          order by n.updated_at desc limit 25`.execute(trx)).rows
        : [];

      const asset = await passportOf(trx, tenantId, id);
      return { vehicle, customer: customer ?? null, jobCards, yardVisits, syncedNotes, asset };
    });
  });

  server.delete('/vehicles/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const used = await trx.selectFrom('finance_job_cards').select('id').where('tenant_id', '=', tenantId).where('vehicle_id', '=', id).executeTakeFirst();
      if (used) throw new HttpError(409, 'This vehicle has job cards, so it is kept for the service history.');
      const deleted = await trx.deleteFrom('finance_vehicle_records').where('tenant_id', '=', tenantId).where('id', '=', id).returning('id').executeTakeFirst();
      if (!deleted) throw new HttpError(404, 'Vehicle not found');
      reply.status(204);
      return null;
    });
  });

  // ── Job cards ──────────────────────────────────────────────────────────

  /**
   * "My work" for the signed-in technician or fundi: job cards where they are
   * the technician, and tasks assigned to them or that they follow (tagged).
   * Always scoped to request.user.sub, whatever the role.
   */
  /**
   * The CRM side of the customer list. Gulax customers are the same rows as the
   * CRM's (customers table), so this only adds what the CRM keeps about each:
   * category, status, contact person, account officer, open deals, last CRM
   * activity and CRM tags. Keyed by customer id.
   */
  server.get('/customers/crm-summary', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const rows = await sql<{
        id: string; category: string | null; account_status: string | null; contact_name: string | null; preferred_channel: string | null
        ref_code: string | null; officer_name: string | null; open_deals: number; open_value: number; deal_currency: string | null
        last_activity_at: Date | null; last_activity_type: string | null; tags: { name: string; color: string }[] | null
      }>`
        select c.id, c.category::text as category, c.account_status, c.contact_name, c.preferred_channel::text as preferred_channel, c.ref_code,
               u.name as officer_name,
               coalesce(d.open_deals, 0)::int as open_deals, coalesce(d.open_value, 0)::float8 as open_value, d.currency as deal_currency,
               a.created_at as last_activity_at, a.type as last_activity_type,
               t.tags
        from customers c
        left join users u on u.id = c.assigned_officer_id and u.tenant_id = c.tenant_id
        left join lateral (
          select count(*) as open_deals, sum(dl.value) as open_value, min(dl.currency) as currency
          from deals dl where dl.tenant_id = c.tenant_id and dl.customer_id = c.id and dl.closed_at is null
        ) d on true
        left join lateral (
          select ca.created_at, ca.type from crm_activities ca
          where ca.tenant_id = c.tenant_id and ca.subject_type = 'customer' and ca.subject_id = c.id
          order by ca.created_at desc limit 1
        ) a on true
        left join lateral (
          select json_agg(json_build_object('name', l.name, 'color', l.color) order by l.name) as tags
          from crm_label_mappings m join crm_labels l on l.id = m.label_id and l.tenant_id = c.tenant_id
          where m.subject_type = 'customer' and m.subject_id = c.id
        ) t on true
        where c.tenant_id = ${tenantId}::uuid and c.is_customer = true and c.deleted_at is null
      `.execute(trx);
      return { customers: rows.rows };
    });
  });

  server.get('/my-work', async (request) => {
    const tenantId = request.user.tenant_id;
    const me = request.user.sub;
    return withTenant(tenantId, async trx => {
      const [jobCards, tasks] = await Promise.all([
        trx.selectFrom('finance_job_cards as j')
          .innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
          .innerJoin('finance_vehicle_records as v', 'v.id', 'j.vehicle_id')
          .leftJoin('customers as c', join => join.onRef('c.id', '=', 'w.customer_id').on('c.tenant_id', '=', tenantId))
          .select([
            'j.id', 'j.status', 'j.priority', 'j.reported_fault', 'j.bay_number', 'j.received_at', 'j.completed_at', 'j.delivered_at',
            'j.next_service_date', 'w.reference as number', 'v.registration', 'v.make', 'v.model', 'v.industry_key', 'c.name as customer_name',
          ])
          .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('v.tenant_id', '=', tenantId)
          .where('j.technician_id', '=', me)
          .where(eb => eb.or([
            eb('j.status', 'not in', ['delivered', 'cancelled']),
            eb('j.updated_at', '>', sql<Date>`now() - interval '60 days'`),
          ]))
          .orderBy('j.received_at', 'desc').limit(300).execute(),
        trx.selectFrom('tasks as t')
          .leftJoin('task_collaborators as tc', join => join.onRef('tc.task_id', '=', 't.id').on('tc.tenant_id', '=', tenantId).on('tc.user_id', '=', me))
          .leftJoin('users as owner', 'owner.id', 't.user_id')
          .select([
            't.id', 't.title', 't.due', 't.status', 't.priority', 't.completed', 't.completed_at', 't.subject_type', 't.subject_id',
            't.recurrence_rule', 'owner.name as from_name',
            sql<'assignee' | 'follower'>`case when t.assignee_id = ${me}::uuid or tc.kind = 'assignee' then 'assignee' else 'follower' end`.as('relation'),
          ])
          .where('t.tenant_id', '=', tenantId).where('t.deleted_at', 'is', null)
          .where(eb => eb.or([eb('t.assignee_id', '=', me), eb('tc.user_id', '=', me)]))
          .where(eb => eb.or([eb('t.completed', '=', false), eb('t.completed_at', '>', sql<Date>`now() - interval '30 days'`)]))
          .orderBy('t.completed', 'asc').orderBy('t.due', 'asc').limit(300).execute(),
      ]);
      return {
        jobCards,
        tasks: tasks.map(({ recurrence_rule, ...t }) => ({ ...t, recurring: recurrence_rule != null })),
      };
    });
  });

  /** Tick off a task from "My work". Only its assignee may; a recurring task is finished in Tasks. */
  server.post('/my-work/tasks/:id/done', async (request) => {
    const { id } = idParams.parse(request.params);
    const { done } = z.object({ done: z.boolean().default(true) }).parse(request.body ?? {});
    const tenantId = request.user.tenant_id;
    const me = request.user.sub;
    return withTenant(tenantId, async trx => {
      const task = await trx.selectFrom('tasks as t')
        .leftJoin('task_collaborators as tc', join => join.onRef('tc.task_id', '=', 't.id').on('tc.tenant_id', '=', tenantId).on('tc.user_id', '=', me).on('tc.kind', '=', 'assignee'))
        .select(['t.id', 't.recurrence_rule', 't.assignee_id', 'tc.user_id as co_assignee'])
        .where('t.tenant_id', '=', tenantId).where('t.id', '=', id).where('t.deleted_at', 'is', null)
        .executeTakeFirst();
      if (!task || (task.assignee_id !== me && !task.co_assignee)) throw new HttpError(404, 'Task not found');
      if (task.recurrence_rule) throw new HttpError(409, 'This task repeats. Finish it in Tasks so the next one is scheduled.');
      await trx.updateTable('tasks')
        .set({ completed: done, completed_at: done ? new Date().toISOString() : null, status: done ? 'completed' : 'none', updated_at: new Date() } as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { ok: true };
    });
  });

  server.get('/job-cards', async (request) => {
    const q = z.object({
      status: z.string().optional(), q: z.string().trim().optional(),
      vehicle_id: uuid.optional(), customer_id: uuid.optional(), industry: industryParam.optional(),
      limit: z.coerce.number().int().min(1).max(500).default(200),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = trx.selectFrom('finance_job_cards as j')
        .innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
        .innerJoin('finance_vehicle_records as v', 'v.id', 'j.vehicle_id')
        .leftJoin('customers as c', join => join.onRef('c.id', '=', 'w.customer_id').on('c.tenant_id', '=', tenantId))
        .leftJoin('users as u', join => join.onRef('u.id', '=', 'j.technician_id').on('u.tenant_id', '=', tenantId))
        .selectAll('j')
        .select([
          'w.reference as number', 'w.customer_id', 'w.currency', 'w.invoice_id',
          'v.registration', 'v.make', 'v.model', 'v.year', 'v.industry_key',
          sql<string | null>`(select ga.meter_type from gulax_assets ga where ga.tenant_id = ${tenantId} and ga.vehicle_record_id = v.id limit 1)`.as('meter_type'),
          'c.name as customer_name', 'c.phone as customer_phone', 'u.name as technician_name', 'u.avatar_url as technician_avatar_url',
        ])
        .select(eb => eb.selectFrom('finance_industry_work_lines as l').whereRef('l.work_id', '=', 'j.work_id').where('l.tenant_id', '=', tenantId)
          .select(sql<number>`coalesce(sum(l.quantity * l.rate), 0)::float8`.as('t')).as('total'))
        .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('v.tenant_id', '=', tenantId);
      if (q.status) query = query.where('j.status', 'in', q.status.split(',') as any);
      if (q.vehicle_id) query = query.where('j.vehicle_id', '=', q.vehicle_id);
      if (q.customer_id) query = query.where('w.customer_id', '=', q.customer_id);
      if (q.industry) query = query.where('v.industry_key', '=', q.industry);
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%`;
        query = query.where(eb => eb.or([
          eb('w.reference', 'ilike', like), eb('v.registration', 'ilike', like), eb('c.name', 'ilike', like), eb('j.reported_fault', 'ilike', like),
        ]));
      }
      return { jobCards: await query.orderBy('j.received_at', 'desc').limit(q.limit).execute() };
    });
  });

  server.get('/job-cards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const jobCard = await trx.selectFrom('finance_job_cards as j')
        .innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
        .leftJoin('users as u', join => join.onRef('u.id', '=', 'j.technician_id').on('u.tenant_id', '=', tenantId))
        .selectAll('j')
        .select(['w.reference as number', 'w.customer_id', 'w.currency', 'w.invoice_id', 'w.status as work_status', 'u.name as technician_name', 'u.avatar_url as technician_avatar_url'])
        .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('j.id', '=', id)
        .executeTakeFirst();
      if (!jobCard) throw new HttpError(404, 'Job card not found');
      const [vehicle, customer, lines, invoice] = await Promise.all([
        trx.selectFrom('finance_vehicle_records').selectAll().where('tenant_id', '=', tenantId).where('id', '=', jobCard.vehicle_id).executeTakeFirst(),
        trx.selectFrom('customers').select(['id', 'name', 'email', 'phone']).where('tenant_id', '=', tenantId).where('id', '=', jobCard.customer_id).executeTakeFirst(),
        trx.selectFrom('finance_industry_work_lines').selectAll().where('tenant_id', '=', tenantId).where('work_id', '=', jobCard.work_id).orderBy('created_at').execute(),
        jobCard.invoice_id
          ? trx.selectFrom('sales_invoices').select(['id', 'invoice_number', 'status', 'currency']).where('tenant_id', '=', tenantId).where('id', '=', jobCard.invoice_id).executeTakeFirst()
          : Promise.resolve(undefined),
      ]);
      const items = lines.map(toLine);
      const asset = await passportOf(trx, tenantId, jobCard.vehicle_id);
      return {
        jobCard, vehicle: vehicle ?? null, asset, customer: customer ?? null, items,
        totals: { labour: items.filter(i => i.type === 'labour').reduce((s, i) => s + i.total, 0), parts: items.filter(i => i.type !== 'labour').reduce((s, i) => s + i.total, 0), total: items.reduce((s, i) => s + i.total, 0) },
        invoice: invoice ?? null,
      };
    });
  });

  server.patch('/job-cards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = jobCardDetailsSchema.parse(request.body);
    const tenantId = request.user.tenant_id;
    const set: Record<string, unknown> = { ...body, updated_at: new Date() };
    for (const f of JSON_FIELDS) if (f in body) set[f] = body[f] === undefined || body[f] === null ? null : JSON.stringify(body[f]);
    return withTenant(tenantId, async trx => {
      if (body.technician_id) {
        const tech = await trx.selectFrom('users').select('id').where('tenant_id', '=', tenantId).where('id', '=', body.technician_id).executeTakeFirst();
        if (!tech) throw new HttpError(400, 'Technician not found in this workspace');
      }
      const updated = await trx.updateTable('finance_job_cards').set(set as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).where('status', 'not in', ['delivered', 'cancelled'])
        .returningAll().executeTakeFirst();
      if (!updated) throw new HttpError(409, 'Job card not found, or already delivered or cancelled');
      return updated;
    });
  });

  // ── Job card lines (labour and parts) ─────────────────────────────────

  async function openWork(trx: any, tenantId: string, jobCardId: string): Promise<{ work_id: string }> {
    const row = await trx.selectFrom('finance_job_cards as j').innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
      .select(['j.work_id', 'j.status', 'w.status as work_status'])
      .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('j.id', '=', jobCardId).executeTakeFirst();
    if (!row) throw new HttpError(404, 'Job card not found');
    if (['delivered', 'cancelled'].includes(row.status) || !['draft', 'active'].includes(row.work_status)) {
      throw new HttpError(409, 'This job card is closed; its lines can no longer change.');
    }
    return row;
  }

  server.post('/job-cards/:id/lines', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const body = lineSchema.parse(request.body);
    // Who pays (customer / warranty / goodwill / internal) and which component it was on (migration 966).
    const meta = lineMetaSchema.parse(request.body ?? {});
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const { work_id } = await openWork(trx, tenantId, id);
      const { kind, unit } = LINE_TYPES[body.type];
      const row = await trx.insertInto('finance_industry_work_lines').values({
        tenant_id: tenantId, work_id, kind: kind as any, description: body.description, quantity: body.quantity, unit,
        rate: body.unit_price, cost_rate: body.cost_price, billable: true, work_date: new Date().toISOString().slice(0, 10),
        invoice_id: null, created_by: request.user.sub, approved_by: null, approved_at: null,
      }).returningAll().executeTakeFirstOrThrow();
      const applied = await applyLineMeta(trx, tenantId, id, row.id, meta);
      if (body.unit_id) {
        try {
          await commitUnitInTrx(trx, tenantId, body.unit_id, {
            commitmentType: 'workshop_issue',
            referenceId: row.id,
            referenceNumber: id,
            actorId: request.user.sub,
            quantity: body.quantity,
            notes: body.description,
            initialState: 'reserved',
          });
        } catch (err) {
          if (err instanceof UnitCommitmentError) throw new HttpError(err.statusCode, err.message);
          throw err;
        }
      }
      reply.status(201);
      return { ...toLine(row as any), ...(applied ?? { charge_to: 'customer' }), unit_id: body.unit_id ?? null };
    });
  });

  server.patch('/job-cards/:id/lines/:lineId', async (request) => {
    const { id, lineId } = idParams.extend({ lineId: uuid }).parse(request.params);
    const body = lineSchema.partial().parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const { work_id } = await openWork(trx, tenantId, id);
      const set: Record<string, unknown> = {};
      if (body.type) { set.kind = LINE_TYPES[body.type].kind; set.unit = LINE_TYPES[body.type].unit; }
      if (body.description !== undefined) set.description = body.description;
      if (body.quantity !== undefined) set.quantity = body.quantity;
      if (body.unit_price !== undefined) set.rate = body.unit_price;
      if (body.cost_price !== undefined) set.cost_rate = body.cost_price;
      const row = await trx.updateTable('finance_industry_work_lines').set(set as any)
        .where('tenant_id', '=', tenantId).where('work_id', '=', work_id).where('id', '=', lineId)
        .where('approved', '=', false).where('invoice_id', 'is', null).where('cost_journal_id', 'is', null)
        .returningAll().executeTakeFirst();
      if (!row) throw new HttpError(409, 'Only lines that are not yet approved or billed can be edited.');
      return toLine(row as any);
    });
  });

  server.delete('/job-cards/:id/lines/:lineId', async (request, reply) => {
    const { id, lineId } = idParams.extend({ lineId: uuid }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const { work_id } = await openWork(trx, tenantId, id);
      const row = await trx.deleteFrom('finance_industry_work_lines')
        .where('tenant_id', '=', tenantId).where('work_id', '=', work_id).where('id', '=', lineId)
        .where('approved', '=', false).where('invoice_id', 'is', null).where('cost_journal_id', 'is', null)
        .returning('id').executeTakeFirst();
      if (!row) throw new HttpError(409, 'Only lines that are not yet approved or billed can be removed.');
      await transitionUnitByReferenceInTrx(trx, tenantId, lineId, 'available', { notes: 'Workshop job card line deleted' });
      reply.status(204);
      return null;
    });
  });

  // ── Motor insurance (migration 943) ───────────────────────────────────

  const POLICY_STATUSES = ['draft', 'active', 'lapsed', 'cancelled', 'expired', 'claimed'] as const;

  function policiesQuery(trx: any, tenantId: string) {
    return trx.selectFrom('finance_insurance_policies as p')
      .leftJoin('finance_vehicle_records as v', (join: any) => join.onRef('v.id', '=', 'p.vehicle_id').on('v.tenant_id', '=', tenantId))
      .leftJoin('customers as c', (join: any) => join.onRef('c.id', '=', 'p.customer_id').on('c.tenant_id', '=', tenantId))
      .selectAll('p')
      .select(['v.registration', 'v.make', 'v.model', 'v.year', 'v.fuel_type', 'c.name as customer_name', 'c.phone as customer_phone', 'c.email as customer_email'])
      .select((eb: any) => [
        eb.selectFrom('finance_insurance_claims as k').whereRef('k.policy_id', '=', 'p.id').where('k.tenant_id', '=', tenantId)
          .select(sql<number>`count(*)::int`.as('n')).as('claim_count'),
        eb.selectFrom('finance_insurance_claims as k').whereRef('k.policy_id', '=', 'p.id').where('k.tenant_id', '=', tenantId)
          .where('k.status', 'in', ['reported', 'investigating', 'approved'])
          .select(sql<number>`count(*)::int`.as('n')).as('open_claim_count'),
      ])
      .where('p.tenant_id', '=', tenantId).where('p.policy_type', '=', 'motor');
  }

  function claimsQuery(trx: any, tenantId: string) {
    return trx.selectFrom('finance_insurance_claims as k')
      .innerJoin('finance_insurance_policies as p', (join: any) => join.onRef('p.id', '=', 'k.policy_id').on('p.tenant_id', '=', tenantId))
      // A claim's own vehicle, else its policy's.
      .leftJoin('finance_vehicle_records as v', (join: any) => join.on(sql<boolean>`v.id = coalesce(k.vehicle_id, p.vehicle_id)`).on('v.tenant_id', '=', tenantId))
      .leftJoin('customers as c', (join: any) => join.onRef('c.id', '=', 'p.customer_id').on('c.tenant_id', '=', tenantId))
      .leftJoin('finance_job_cards as j', (join: any) => join.onRef('j.id', '=', 'k.job_card_id').on('j.tenant_id', '=', tenantId))
      .leftJoin('finance_industry_work as jw', (join: any) => join.onRef('jw.id', '=', 'j.work_id').on('jw.tenant_id', '=', tenantId))
      .selectAll('k')
      .select([
        'p.policy_number', 'p.insurer_name', 'p.cover_type', 'p.currency', 'p.customer_id',
        'v.id as resolved_vehicle_id', 'v.registration', 'v.make', 'v.model',
        'c.name as customer_name', 'jw.reference as job_card_number', 'j.status as job_card_status',
      ])
      .where('k.tenant_id', '=', tenantId).where('p.policy_type', '=', 'motor');
  }

  server.get('/insurance/policies', async (request) => {
    const q = z.object({ vehicle_id: uuid.optional(), customer_id: uuid.optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = policiesQuery(trx, tenantId);
      if (q.vehicle_id) query = query.where('p.vehicle_id', '=', q.vehicle_id);
      if (q.customer_id) query = query.where('p.customer_id', '=', q.customer_id);
      if (q.status) query = query.where('p.status', 'in', q.status.split(','));
      return { policies: await query.orderBy('p.created_at', 'desc').limit(q.limit).execute() };
    });
  });

  server.get('/insurance/policies/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const policy = await policiesQuery(trx, tenantId).where('p.id', '=', id).executeTakeFirst();
      if (!policy) throw new HttpError(404, 'Policy not found');
      const claims = await claimsQuery(trx, tenantId).where('k.policy_id', '=', id).orderBy('k.created_at', 'desc').execute();
      return { policy, claims };
    });
  });

  server.patch('/insurance/policies/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const body = z.object({
      status: z.enum(POLICY_STATUSES).optional(),
      insurer_name: z.string().trim().max(200).nullable().optional(),
      cover_type: z.enum(['comprehensive', 'tpft', 'tpo', 'act_only']).optional(),
      addons: z.array(z.string().max(60)).max(30).optional(),
      sum_insured: z.number().nonnegative().optional(),
      premium_amount: z.number().nonnegative().optional(),
      coverage_start: day.optional(),
      coverage_end: day.optional(),
      underwriter_notes: z.string().max(5000).nullable().optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    const set: Record<string, unknown> = { ...body, updated_at: new Date() };
    if (body.addons) set.addons = JSON.stringify(body.addons);
    return withTenant(tenantId, async trx => {
      const updated = await trx.updateTable('finance_insurance_policies').set(set as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).where('policy_type', '=', 'motor')
        .returningAll().executeTakeFirst();
      if (!updated) throw new HttpError(404, 'Policy not found');
      if (updated.coverage_end < updated.coverage_start) throw new HttpError(400, 'Cover cannot end before it starts');
      return updated;
    });
  });

  server.get('/insurance/claims', async (request) => {
    const q = z.object({ policy_id: uuid.optional(), vehicle_id: uuid.optional(), job_card_id: uuid.optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = claimsQuery(trx, tenantId);
      if (q.policy_id) query = query.where('k.policy_id', '=', q.policy_id);
      if (q.vehicle_id) query = query.where(sql`coalesce(k.vehicle_id, p.vehicle_id)`, '=', q.vehicle_id);
      if (q.job_card_id) query = query.where('k.job_card_id', '=', q.job_card_id);
      if (q.status) query = query.where('k.status', 'in', q.status.split(','));
      return { claims: await query.orderBy('k.created_at', 'desc').limit(q.limit).execute() };
    });
  });

  server.get('/insurance/claims/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const claim = await claimsQuery(trx, tenantId).where('k.id', '=', id).executeTakeFirst();
      if (!claim) throw new HttpError(404, 'Claim not found');
      return { claim };
    });
  });

  /** Details only; the claim's status moves through PATCH /insurance/claims/:id/review. */
  server.patch('/insurance/claims/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      claim_amount: z.number().nonnegative().optional(),
      adjuster_name: z.string().trim().max(200).nullable().optional(),
      notes: z.string().max(5000).nullable().optional(),
      job_card_id: uuid.nullable().optional(),
      incident_type: z.string().trim().max(60).optional(),
      description: z.string().trim().min(1).optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      if (body.job_card_id) {
        const j = await trx.selectFrom('finance_job_cards').select('id').where('tenant_id', '=', tenantId).where('id', '=', body.job_card_id).executeTakeFirst();
        if (!j) throw new HttpError(404, 'Job card not found');
      }
      const updated = await trx.updateTable('finance_insurance_claims').set({ ...body, updated_at: new Date() } as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).where('status', 'not in', ['settled', 'closed', 'denied'])
        .returningAll().executeTakeFirst();
      if (!updated) throw new HttpError(409, 'Claim not found, or already settled, closed or denied');
      return updated;
    });
  });

  // ── Workshop invoices (FinOps sales invoices on automotive work) ──────

  /**
   * Invoices raised from Gulax work: every sales invoice whose work order
   * is automotive (job cards via POST /job-cards/:id/bill). Totals are
   * computed from the lines exactly as FinOps computes them.
   */
  async function invoiceTotals(trx: any, tenantId: string, invoices: { id: string; currency: string; exchange_rate: unknown }[]) {
    if (invoices.length === 0) return new Map<string, { net: number; tax: number; total: number }>();
    const lines = await trx.selectFrom('sales_invoice_lines as l')
      .innerJoin('sales_invoices as i', 'i.id', 'l.invoice_id')
      .select(['l.invoice_id', 'l.qty', 'l.rate', 'l.tax_pct', 'l.currency'])
      .where('i.tenant_id', '=', tenantId).where('l.invoice_id', 'in', invoices.map(i => i.id)).execute();
    const byInvoice = new Map<string, any[]>();
    for (const l of lines) byInvoice.set(l.invoice_id, [...(byInvoice.get(l.invoice_id) ?? []), l]);
    return new Map(invoices.map(i => {
      const ls = byInvoice.get(i.id) ?? [];
      const fx = Number(i.exchange_rate) || 1;
      const { net, tax } = invoiceNetAndTax(ls, i.currency, fx);
      return [i.id, { net, tax, total: invoiceGrandTotal(ls, i.currency, fx) }];
    }));
  }

  /** A parts seller or dealer has no work orders: its counter and marketplace orders are its invoices. A garage's shop sales stay in the shop. */
  const shopSale = (tenantId: string, invoiceId: string) => sql<boolean>`(exists (select 1 from gulax_business_profiles b where b.tenant_id = ${tenantId} and b.business_type in ('parts', 'dealer'))
    and exists (select 1 from gulax_store_orders so where so.tenant_id = ${tenantId} and so.invoice_id = ${sql.ref(invoiceId)}))`;

  function workshopInvoices(trx: any, tenantId: string) {
    return trx.selectFrom('sales_invoices as i')
      .leftJoin('finance_industry_work as w', (join: any) => join.onRef('w.id', '=', 'i.industry_work_id').on('w.tenant_id', '=', tenantId))
      // Equipment hire settles into a sales invoice too, with no work order behind it.
      .leftJoin('gulax_hire_contracts as hc', (join: any) => join.onRef('hc.invoice_id', '=', 'i.id').on('hc.tenant_id', '=', tenantId))
      .leftJoin('finance_job_cards as j', (join: any) => join.onRef('j.work_id', '=', 'w.id').on('j.tenant_id', '=', tenantId))
      .leftJoin('finance_vehicle_records as v', (join: any) => join.onRef('v.id', '=', 'j.vehicle_id').on('v.tenant_id', '=', tenantId))
      .leftJoin('customers as c', (join: any) => join.onRef('c.id', '=', 'i.customer_id').on('c.tenant_id', '=', tenantId))
      .select([
        'i.id', 'i.invoice_number', 'i.status', 'i.currency', 'i.exchange_rate', 'i.received', 'i.bill_date', 'i.due_date',
        'i.notes', 'i.created_at', 'i.customer_id', 'i.tra_status', 'i.tra_rctvnum', 'i.tra_qr_url',
        sql<string | null>`coalesce(w.reference, hc.contract_number, (select so.order_number from gulax_store_orders so where so.tenant_id = ${tenantId} and so.invoice_id = i.id limit 1))`.as('work_reference'), 'hc.id as hire_contract_id', 'j.id as job_card_id', 'v.id as vehicle_id', 'v.registration', 'v.make', 'v.model',
        sql<string | null>`coalesce(v.industry_key, (select ha.industry_key from gulax_assets ha where ha.tenant_id = ${tenantId} and ha.id = hc.asset_id))`.as('industry_key'),
        sql<string | null>`coalesce(c.name, i.client_name)`.as('customer_name'), 'c.email as customer_email', 'c.phone as customer_phone',
      ])
      .where('i.tenant_id', '=', tenantId)
      .where((eb: any) => eb.or([eb('w.industry', '=', 'automotive'), eb('hc.id', 'is not', null), shopSale(tenantId, 'i.id')]));
  }

  server.get('/invoices', async (request) => {
    const q = z.object({ status: z.string().optional(), customer_id: uuid.optional(), industry: industryParam.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = workshopInvoices(trx, tenantId);
      if (q.status) query = query.where('i.status', 'in', q.status.split(','));
      if (q.customer_id) query = query.where('i.customer_id', '=', q.customer_id);
      if (q.industry) query = query.where(sql<boolean>`(v.industry_key = ${q.industry} or exists (select 1 from gulax_assets ha where ha.tenant_id = ${tenantId} and ha.id = hc.asset_id and ha.industry_key = ${q.industry}))`);
      const rows = await query.orderBy('i.created_at', 'desc').limit(q.limit).execute();
      const totals = await invoiceTotals(trx, tenantId, rows);
      return { invoices: rows.map((r: any) => ({ ...r, ...totals.get(r.id) })) };
    });
  });

  server.get('/invoices/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const invoice = await workshopInvoices(trx, tenantId).where('i.id', '=', id).executeTakeFirst();
      if (!invoice) throw new HttpError(404, 'Invoice not found');
      const lines = await trx.selectFrom('sales_invoice_lines as l')
        .leftJoin('tax_codes as t', (join: any) => join.onRef('t.id', '=', 'l.tax_code_id').on('t.tenant_id', '=', tenantId))
        .select(['l.id', 'l.name', 'l.description', 'l.unit', 'l.qty', 'l.rate', 'l.tax_pct', 'l.currency', 't.code as tax_code', 't.name as tax_name'])
        .where('l.invoice_id', '=', id).orderBy('l.sort_order').execute();
      const totals = (await invoiceTotals(trx, tenantId, [invoice])).get(id);
      return { invoice: { ...invoice, ...totals }, lines };
    });
  });

  /** The Gulax invoice as a PDF (matches the redesigned on-screen invoice sheet). */
  server.get('/invoices/:id/pdf', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    const inv: any = await withTenant(tenantId, (trx: any) => workshopInvoices(trx, tenantId).where('i.id', '=', id).executeTakeFirst());
    if (!inv) throw new HttpError(404, 'Invoice not found');
    const pdf = await renderGulaxInvoicePdf(tenantId, id);
    const name = String(inv.invoice_number).replace(/[^\w.-]+/g, '-');
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${name}.pdf"`).header('Cache-Control', 'no-store').send(pdf);
  });

  // ── HuduPay: send the balance to the customer's phone ────────────────

  const HUDUPAY_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES'] as const;

  server.get('/invoices/:id/hudupay', async (request) => {
    const { id } = idParams.parse(request.params);
    const tenantId = request.user.tenant_id;
    const inv = await withTenant(tenantId, trx => workshopInvoices(trx, tenantId).where('i.id', '=', id).executeTakeFirst());
    if (!inv) throw new HttpError(404, 'Invoice not found');
    const state = await getInvoiceHuduPayState(tenantId, id);
    return { ...state, customer_phone: (inv as any).customer_phone ?? state.customer_phone };
  });

  server.post('/invoices/:id/hudupay', { preHandler: requireRole(...HUDUPAY_ROLES) }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const b = z.object({ phone: z.string().trim().min(9).max(20), amount: z.coerce.number().positive().optional() }).parse(request.body ?? {});
    const tenantId = request.user.tenant_id;
    const inv = await withTenant(tenantId, trx => workshopInvoices(trx, tenantId).where('i.id', '=', id).executeTakeFirst());
    if (!inv) throw new HttpError(404, 'Invoice not found');
    try {
      const out = await startInvoiceHuduPay(tenantId, { invoiceId: id, phone: b.phone, amount: b.amount, actorId: request.user.sub });
      return reply.status(201).send(out);
    } catch (e) {
      if (e instanceof HuduPayInvoiceError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // ── People ─────────────────────────────────────────────────────────────

  /** Who a job card can be assigned to: the workspace's active staff. */
  server.get('/technicians', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => ({
      technicians: await trx.selectFrom('users').select(['id', 'name', 'role', 'avatar_url'])
        .where('tenant_id', '=', tenantId).where('active', '=', true)
        .where('role', 'not in', ['CUSTOMER', 'ORG', 'GUEST'] as any)
        .orderBy('name').execute(),
    }));
  });
}
