import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { emitDomainEvent } from '../services/domain-events.service.js';
import { sql } from 'kysely';
import { PayrollSalaryError, salaryForPeriod } from '../services/payroll-salary.service.js';
import { z } from 'zod';
/**
 * Payroll: statutory settings, runs, payslips.
 *
 * Two rules shape most of what follows.
 *
 * Payroll is the most sensitive data in the platform — it is everyone's salary.
 * Reading a run or anyone else's payslip is restricted to the roles that
 * genuinely need it; a person can always read their own. "Their own" is taken
 * from the token, never from a query parameter, so it cannot be asked for on
 * someone else's behalf.
 *
 * And a calculated run is a record of what was paid. Once approved it is frozen:
 * recalculating it would silently rewrite history at whatever rates happen to be
 * current, which is precisely what the effective-dated bands exist to prevent.
 */
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client.js';
import { TZ_JURISDICTION, TZ_EFFECTIVE_FROM, loadTanzaniaPayrollRates } from '../services/payroll-statutory-tz.service.js';
import { requireRole } from '../middleware/rbac.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireUuidParams } from '../middleware/uuid-params.js';
import { logPiiAccess, fromRequest } from '../lib/pii-access-logger.js';
import { overtimeAmount } from '../services/attendance.service.js';
import { MailService } from '../services/mail.service.js';
import { GLService } from '../services/gl.service.js';
import { renderPayeReturnPdf } from '../services/paye-return-pdf.service.js';
import { hrTimePolicySchema, readHrTimePolicy } from '../services/hr-time-policy.service.js';
import {
  computePayslip, summariseRun,
  type TaxBand, type ContributionScheme, type PayslipResult, type Residency,
} from '../services/payroll.service.js';

/** Roles that may see the whole payroll rather than only their own payslip. */
// TENANT_ADMIN is @deprecated on UserRole but "treated as ADMIN" per its own
// doc comment (packages/types/src/user.ts) — requireRole() does a plain
// string match with no alias resolution, so it has to be listed explicitly
// wherever 'ADMIN' is, or a tenant admin whose role is still literally
// 'TENANT_ADMIN' gets a real 403 on every payroll endpoint.
const PAYROLL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE'] as const;
const canSeeAll = (role: string) => (PAYROLL_ROLES as readonly string[]).includes(role);

const num = (v: unknown): number => Number(v ?? 0);

function isoDate(v: unknown): string {
  if (v instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return String(v ?? '').slice(0, 10);
}

/** The bands in force for a jurisdiction and residency on a given date. */
async function loadBands(trx: any, tenantId: string, jurisdiction: string, residency: Residency, onDate: string): Promise<TaxBand[]> {
  const rows = await trx.selectFrom('payroll_tax_bands').selectAll()
    .where('tenant_id', '=', tenantId)
    .where('jurisdiction', '=', jurisdiction)
    .where('residency', '=', residency)
    .where('effective_from', '<=', onDate)
    .where((eb: any) => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>=', onDate)]))
    .orderBy('effective_from', 'desc').orderBy('seq', 'asc').execute();

  // Several vintages can match the date filter; only the newest one applies.
  const newest = rows.length ? isoDate(rows[0].effective_from) : null;
  return rows.filter((b: any) => isoDate(b.effective_from) === newest).map((b: any) => ({
    seq: b.seq,
    lowerBound: num(b.lower_bound),
    upperBound: b.upper_bound === null ? null : num(b.upper_bound),
    ratePct: num(b.rate_pct),
    fixedAmount: num(b.fixed_amount),
  }));
}

async function loadSchemes(trx: any, tenantId: string, jurisdiction: string, onDate: string): Promise<ContributionScheme[]> {
  const rows = await trx.selectFrom('payroll_contribution_schemes').selectAll()
    .where('tenant_id', '=', tenantId)
    .where('jurisdiction', '=', jurisdiction)
    .where('active', '=', true)
    .where('effective_from', '<=', onDate)
    .where((eb: any) => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>=', onDate)]))
    .orderBy('code').execute();
  return rows.map((s: any) => ({
    code: s.code, name: s.name,
    employeePct: num(s.employee_pct), employerPct: num(s.employer_pct),
    calcBase: s.calc_base, reducesTaxBase: s.reduces_tax_base,
    minEmployees: s.min_employees, onPayslip: s.on_payslip,
  }));
}

export async function payrollRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('nexushr'));
  requireUuidParams(fastify);

  fastify.get('/policy', { preHandler: requireRole(...PAYROLL_ROLES) }, async req => withTenant(req.user.tenant_id, async trx => {
    const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', req.user.tenant_id).executeTakeFirst();
    const settings = typeof row?.settings === 'string' ? JSON.parse(row.settings) : row?.settings || {};
    return { salary_basis: settings['payroll-policy']?.salary_basis || 'calendar_days', time_policy: readHrTimePolicy(settings), separate_approver_required: 'when_available', currency: 'TZS', supported_pay_frequencies: ['MONTHLY','ANNUAL'] };
  }));
  fastify.patch('/policy', { preHandler: requireRole('SUPER_ADMIN','ADMIN','TENANT_ADMIN') }, async (req, reply) => {
    const body = z.object({ salary_basis: z.enum(['calendar_days','period_end']).optional(), time_policy: z.object({
      restDays: z.array(z.number().int().min(0).max(6)).max(7).refine(days => new Set(days).size === days.length, 'Rest days cannot repeat.'),
      overtimeMultipliers: z.object({ normal: z.number().min(1).max(3), restDay: z.number().min(1).max(3), publicHoliday: z.number().min(1).max(3) }).strict(),
    }).strict().optional() }).strict().refine(value => value.salary_basis !== undefined || value.time_policy !== undefined, 'Provide a payroll setting to update.').parse(req.body);
    return withTenant(req.user.tenant_id, async trx => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-settings:${req.user.tenant_id}`}, 0))`.execute(trx);
      const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', req.user.tenant_id).forUpdate().executeTakeFirst();
      const settings = typeof row?.settings === 'string' ? JSON.parse(row.settings) : row?.settings || {};
      const previousTimePolicy = readHrTimePolicy(settings);
      const timePolicy = body.time_policy
        ? hrTimePolicySchema.parse({ version: previousTimePolicy.version + 1, ...body.time_policy })
        : previousTimePolicy;
      const payrollPolicy = { ...(settings['payroll-policy'] || {}), ...(body.salary_basis ? { salary_basis: body.salary_basis } : {}), separate_approver_required: 'when_available' };
      const updatedSettings = { ...settings, 'payroll-policy': payrollPolicy, 'hr-time-policy': timePolicy };
      await trx.insertInto('tenant_settings').values({ tenant_id: req.user.tenant_id, settings: JSON.stringify(updatedSettings) })
        .onConflict(oc => oc.column('tenant_id').doUpdateSet({settings: JSON.stringify(updatedSettings)})).execute();
      await trx.insertInto('hr_activity_log').values({tenant_id:req.user.tenant_id,user_id:req.user.sub,module:'Payroll',action:`Updated payroll policy${body.salary_basis ? ` (salary basis: ${body.salary_basis})` : ''} (time policy v${timePolicy.version})`}).execute();
      const policy = { ...payrollPolicy, time_policy: timePolicy };
      return reply.send(policy);
    });
  });

  // ── Statutory settings ──────────────────────────────────────────────────

  fastify.get('/settings', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req) => {
    const user = req.user;
    const q = req.query as any;
    const jurisdiction = String(q.jurisdiction ?? 'TZ');
    const onDate = isoDate(q.on_date ?? new Date());

    return withTenant(user.tenant_id, async (trx) => {
      const [resident, nonResident, schemes, componentTypes] = await Promise.all([
        loadBands(trx, user.tenant_id, jurisdiction, 'RESIDENT', onDate),
        loadBands(trx, user.tenant_id, jurisdiction, 'NON_RESIDENT', onDate),
        loadSchemes(trx, user.tenant_id, jurisdiction, onDate),
        trx.selectFrom('payroll_component_types').selectAll()
          .where('tenant_id', '=', user.tenant_id).where('active', '=', true)
          .orderBy('direction').orderBy('name').execute(),
      ]);
      return {
        jurisdiction, on_date: onDate,
        bands: { RESIDENT: resident, NON_RESIDENT: nonResident },
        schemes, component_types: componentTypes,
        // Says plainly when a tenant has no rates rather than returning empty
        // arrays that read as "nothing is owed".
        configured: resident.length > 0 && schemes.length > 0,
      };
    });
  });

  // Until this, rates reached a workspace only through a script run by hand, so an owner setting up
  // payroll was told to seed them and had no way to.
  fastify.post('/settings/load-rates', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    z.object({ jurisdiction: z.literal(TZ_JURISDICTION).default(TZ_JURISDICTION) }).parse(req.body ?? {});
    return withTenant(user.tenant_id, async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payroll-rates:${user.tenant_id}`}, 0))`.execute(trx);
      const added = await loadTanzaniaPayrollRates(trx, user.tenant_id);
      if (added) await trx.insertInto('hr_activity_log').values({ tenant_id: user.tenant_id, user_id: user.sub, module: 'Payroll', action: `Loaded Tanzania statutory rates in force from ${TZ_EFFECTIVE_FROM}` }).execute();
      return { added, effective_from: TZ_EFFECTIVE_FROM };
    });
  });

  fastify.patch('/settings/schemes/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const b = req.body as any;

    // Everything validated before any write. Returning a 4xx from inside
    // withTenant returns *normally*, so the transaction commits — a rejected
    // request that had already written would leave the change behind.
    const patch: Record<string, unknown> = {};
    for (const [key, col] of [['employee_pct', 'employee_pct'], ['employer_pct', 'employer_pct']] as const) {
      if (b[key] === undefined) continue;
      const v = Number(b[key]);
      if (!Number.isFinite(v) || v < 0 || v > 100) {
        return reply.status(400).send({ error: `${key} must be a percentage between 0 and 100` });
      }
      patch[col] = v;
    }
    if (b.calc_base !== undefined) {
      if (!['BASIC', 'GROSS', 'TAXABLE'].includes(b.calc_base)) {
        return reply.status(400).send({ error: 'calc_base must be BASIC, GROSS or TAXABLE' });
      }
      patch.calc_base = b.calc_base;
    }
    if (b.min_employees !== undefined) {
      const v = Number(b.min_employees);
      if (!Number.isInteger(v) || v < 0) return reply.status(400).send({ error: 'min_employees must be a whole number of employees' });
      patch.min_employees = v;
    }
    if (b.reduces_tax_base !== undefined) patch.reduces_tax_base = !!b.reduces_tax_base;
    if (b.on_payslip !== undefined) patch.on_payslip = !!b.on_payslip;
    if (b.active !== undefined) patch.active = !!b.active;
    if (Object.keys(patch).length === 0) return reply.status(400).send({ error: 'Nothing to update' });
    patch.updated_at = new Date();

    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('payroll_contribution_schemes').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Scheme not found' });
      return updated;
    });
  });

  // The full, editable list for the Statutory Rates settings screen —
  // including inactive schemes (loadSchemes above filters active=true for
  // the payroll engine's runtime use) and each row's id, which the engine
  // read model deliberately omits. Newest vintage per code.
  fastify.get('/settings/schemes', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req) => {
    const user = req.user;
    const jurisdiction = String((req.query as any).jurisdiction ?? 'TZ');
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('payroll_contribution_schemes').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('jurisdiction', '=', jurisdiction)
        .orderBy('code')
        .orderBy('effective_from', 'desc')
        .execute();
      // Collapse to the newest effective_from per code, so the editor shows
      // one row per scheme rather than every historical vintage.
      const seen = new Set<string>();
      return rows.filter((r: any) => {
        if (seen.has(r.code)) return false;
        seen.add(r.code);
        return true;
      });
    });
  });

  // ── What a specific person earns and owes ───────────────────────────────

  fastify.get('/employees/:userId/components', async (req, reply) => {
    const user = req.user;
    const { userId } = req.params as { userId: string };
    // Your own pay is yours to see; anyone else's needs the payroll roles.
    if (userId !== user.sub && !canSeeAll(user.role)) {
      return reply.status(403).send({ error: 'Forbidden: you may only view your own pay components' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('payroll_employee_components as c')
        .innerJoin('payroll_component_types as t', 't.id', 'c.component_type_id')
        .select(['c.id', 'c.amount', 'c.effective_from', 'c.effective_to',
                 't.code', 't.name', 't.direction', 't.taxable'])
        .where('c.tenant_id', '=', user.tenant_id)
        .where('c.user_id', '=', userId)
        .orderBy('t.direction').orderBy('t.name').execute();
    });
  });

  fastify.post('/employees/:userId/components', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { userId } = req.params as { userId: string };
    const b = req.body as any;

    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount < 0) return reply.status(400).send({ error: 'amount must be zero or more' });
    if (!b.component_type_id) return reply.status(400).send({ error: 'component_type_id is required' });
    const effectiveFrom = isoDate(b.effective_from ?? new Date());

    return withTenant(user.tenant_id, async (trx) => {
      // Both targets confirmed to belong to this tenant before anything is
      // written, so a bad id cannot attach a component across a tenant boundary.
      const [person, type] = await Promise.all([
        trx.selectFrom('users').select('id').where('id', '=', userId).where('tenant_id', '=', user.tenant_id).executeTakeFirst(),
        trx.selectFrom('payroll_component_types').select(['id', 'name']).where('id', '=', b.component_type_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst(),
      ]);
      if (!person) return reply.status(404).send({ error: 'Employee not found' });
      if (!type) return reply.status(404).send({ error: 'Pay component type not found' });

      return trx.insertInto('payroll_employee_components').values({
        tenant_id: user.tenant_id, user_id: userId,
        component_type_id: b.component_type_id, amount: String(amount),
        effective_from: effectiveFrom, effective_to: b.effective_to ? isoDate(b.effective_to) : null,
      } as any).returningAll().executeTakeFirstOrThrow();
    });
  });

  /** Who besides the people who prepared this run may approve it. Nobody means they may approve it themselves. */
  const otherApprovers = (trx: Transaction<Database>, tenantId: string, run: { created_by: string | null; calculated_by: string | null }) =>
    trx.selectFrom('users').select(['id', 'name']).where('tenant_id', '=', tenantId).where('active', '=', true)
      .where('role', 'in', ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'OWNER', 'FINANCE'] as any[])
      .where('id', 'not in', [run.created_by, run.calculated_by].filter((x): x is string => !!x).concat('00000000-0000-0000-0000-000000000000'))
      .orderBy('name').execute();

  // ── Runs ────────────────────────────────────────────────────────────────

  fastify.get('/runs', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('payroll_runs').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('period_year', 'desc').orderBy('period_month', 'desc').execute();
    });
  });

  fastify.post('/runs', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req, reply) => {
    const user = req.user;
    const b = req.body as any;
    const year = Number(b.period_year), month = Number(b.period_month);

    if (!Number.isInteger(year) || year < 2000 || year > 2200) return reply.status(400).send({ error: 'period_year is not a plausible year' });
    if (!Number.isInteger(month) || month < 1 || month > 12) return reply.status(400).send({ error: 'period_month must be 1–12' });

    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    const name = String(b.name ?? `${start.toLocaleString('en', { month: 'long', timeZone: 'UTC' })} ${year} Payroll`);

    return withTenant(user.tenant_id, async (trx) => {
      const clash = await trx.selectFrom('payroll_runs').select(['id', 'status'])
        .where('tenant_id', '=', user.tenant_id)
        .where('period_year', '=', year).where('period_month', '=', month).executeTakeFirst();
      if (clash) {
        return reply.status(409).send({
          error: `A payroll run for ${month}/${year} already exists (${clash.status})`,
          run_id: clash.id,
        });
      }
      return trx.insertInto('payroll_runs').values({
        tenant_id: user.tenant_id, name, period_year: year, period_month: month,
        period_start: isoDate(start), period_end: isoDate(end),
        jurisdiction: String(b.jurisdiction ?? 'TZ'), status: 'DRAFT', created_by: user.sub,
      } as any).returningAll().executeTakeFirstOrThrow();
    });
  });

  // A run could be created but never discarded (nothing set CANCELLED), so a
  // mistaken click on "Add Payroll" left a stuck run for that month that also
  // blocked creating another. Only a DRAFT — nothing calculated, nothing
  // posted — can go; anything past that is financial record and stays.
  fastify.delete('/runs/:id', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').select(['id', 'status'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (run.status !== 'DRAFT') {
        return reply.status(409).send({ error: `Only a draft run can be deleted — this one is ${String(run.status).toLowerCase()}.` });
      }
      await trx.deleteFrom('payroll_runs').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return reply.status(204).send();
    });
  });

  /**
   * Calculate (or recalculate) a run.
   *
   * Everyone active with a basic salary is included. Someone with no basic
   * salary is *skipped and named*, never paid zero — an unknown salary is not a
   * salary of nothing, and a silent zero is a missed payment nobody notices
   * until the person says so.
   */
  fastify.post('/runs/:id/calculate', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };

    return withTenant(user.tenant_id, async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payroll-calculate:${user.tenant_id}`}, 0))`.execute(trx);
      const run = await trx.selectFrom('payroll_runs').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (run.status === 'APPROVED' || run.status === 'PAID') {
        return reply.status(409).send({
          error: `This run was ${run.status.toLowerCase()} and cannot be recalculated. Payslips record what was paid; recalculating would rewrite them at today's rates.`,
        });
      }
      if (run.status === 'CANCELLED') return reply.status(409).send({ error: 'This run was cancelled' });

      const onDate = isoDate(run.period_end);
      const [bandsResident, bandsNonResident, schemes] = await Promise.all([
        loadBands(trx, user.tenant_id, run.jurisdiction, 'RESIDENT', onDate),
        loadBands(trx, user.tenant_id, run.jurisdiction, 'NON_RESIDENT', onDate),
        loadSchemes(trx, user.tenant_id, run.jurisdiction, onDate),
      ]);
      // Refuse rather than produce a run with no tax in it, which would look
      // like a successful payroll and be entirely wrong.
      if (bandsResident.length === 0) {
        return reply.status(409).send({
          error: `No income tax bands are configured for ${run.jurisdiction} as at ${onDate}. An admin can add them in Payroll ▸ Statutory rates.`,
        });
      }

      if (!schemes.length) throw new PayrollSalaryError('No contribution schemes are configured for this payroll period. Configure and verify payroll settings first.');

      const staff = await trx.selectFrom('users')
        .select(['id', 'name', 'email', 'basic_salary', 'pay_currency', 'tax_residency'])
        .where('tenant_id', '=', user.tenant_id).where('active', '=', true)
        // A customer, and the person who looks after a customer's fleet in Gulax, aren't on the payroll.
        .where('role', 'not in', ['CUSTOMER', 'FLEET_REP'] as any)
        .orderBy('name').forUpdate().execute();

      const histories = staff.length ? await trx.selectFrom('hr_compensations').selectAll()
        .where('tenant_id', '=', user.tenant_id).where('user_id', 'in', staff.map(person => person.id)).execute() : [];
      const settings = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const config = typeof settings?.settings === 'string' ? JSON.parse(settings.settings) : settings?.settings || {};
      const basis = config['payroll-policy']?.salary_basis === 'period_end' ? 'period_end' : 'calendar_days';
      const resolvedSalary = new Map<string, number>();
      // Validate all histories before releasing overtime claims or replacing payslips.
      for (const person of staff) {
        if (person.tax_residency === 'NON_RESIDENT' && !bandsNonResident.length) throw new PayrollSalaryError('Non-resident tax bands are missing for this period.');
        resolvedSalary.set(person.id, salaryForPeriod(histories.filter(record => record.user_id === person.id),
          { salary: person.basic_salary, currency: person.pay_currency }, isoDate(run.period_start), onDate, basis));
      }
      const payable = staff.filter(s => (resolvedSalary.get(s.id) ?? 0) > 0);
      const skipped = staff.filter(s => (resolvedSalary.get(s.id) ?? 0) <= 0)
        .map(s => ({ user_id: s.id, name: s.name, reason: 'No basic salary recorded' }));

      if (payable.length === 0) {
        return reply.status(409).send({
          error: 'Nobody on this tenant has a basic salary recorded, so there is nothing to calculate.',
          skipped,
        });
      }

      // Release anything a previous attempt at THIS run claimed, before asking
      // what is unpaid. Ordered this way round because the query filters on
      // paid_in_run_id IS NULL: releasing afterwards meant a recalculation
      // found nothing and silently dropped the overtime from the payslip.
      // Caught by asserting the second calculation still showed both lines.
      await trx.updateTable('hr_overtime_requests')
        .set({ paid_in_run_id: null, updated_at: new Date() } as any)
        .where('tenant_id', '=', user.tenant_id).where('paid_in_run_id', '=', id).execute();

      // Approved overtime, unpaid, falling inside the period. Pulled in as an
      // earning so the hours somebody actually worked reach their payslip —
      // until now the overtime engine computed a figure nothing ever paid.
      const overtime = await trx.selectFrom('hr_overtime_requests')
        .select(['id', 'user_id', 'hours', 'rate_multiplier', 'kind', 'policy_version'])
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '=', 'APPROVED')
        .where('paid_in_run_id', 'is', null)
        .where('date', '>=', isoDate(run.period_start) as any)
        .where('date', '<=', isoDate(run.period_end) as any)
        .execute();

      const components = await trx.selectFrom('payroll_employee_components as c')
        .innerJoin('payroll_component_types as t', 't.id', 'c.component_type_id')
        .select(['c.user_id', 'c.amount', 't.code', 't.name', 't.direction', 't.taxable'])
        .where('c.tenant_id', '=', user.tenant_id)
        .where('c.user_id', 'in', payable.map(p => p.id))
        .where('c.effective_from', '<=', onDate as any)
        .where((eb: any) => eb.or([eb('c.effective_to', 'is', null), eb('c.effective_to', '>=', onDate)]))
        .execute();

      // Recalculation replaces the previous attempt outright — leaving stale
      // payslips beside new ones would double the run's totals.
      await trx.deleteFrom('payroll_payslips').where('run_id', '=', id).where('tenant_id', '=', user.tenant_id).execute();


      // The tenant's stated working pattern, so an hourly rate is derived the
      // same way everywhere rather than assuming 26 and 8 in two places.
      const WORKING_DAYS_PER_MONTH = 26, WORKING_HOURS_PER_DAY = 8;

      const results: PayslipResult[] = [];
      const paidOvertimeIds: string[] = [];
      for (const person of payable) {
        const mine = components.filter(c => c.user_id === person.id);
        const residency = (person.tax_residency ?? 'RESIDENT') as Residency;

        // One line per rate, not per claim: a payslip listing eleven separate
        // overtime entries is unreadable, and the rate is what varies.
        const theirs = overtime.filter(o => o.user_id === person.id);
        const byKind = new Map<string, { kind: string; hours: number; multiplier: number; policyVersion: number; amount: number }>();
        for (const o of theirs) {
          const { amount } = overtimeAmount(resolvedSalary.get(person.id)!, num(o.hours),
            num(o.rate_multiplier), WORKING_DAYS_PER_MONTH, WORKING_HOURS_PER_DAY);
          const kind = String(o.kind);
          const k = `${kind}:${o.rate_multiplier}:v${o.policy_version}`;
          const acc = byKind.get(k) ?? { kind, hours: 0, multiplier: num(o.rate_multiplier), policyVersion: Number(o.policy_version), amount: 0 };
          acc.hours += num(o.hours);
          acc.amount += amount;
          byKind.set(k, acc);
          paidOvertimeIds.push(o.id);
        }
        const overtimeEarnings = [...byKind.values()].map(v => ({
          code: `OT_${v.kind}`,
          name: `${v.kind === 'NORMAL' ? 'Overtime' : v.kind === 'REST_DAY' ? 'Rest-day overtime' : 'Public-holiday overtime'} (${v.hours}h at ${v.multiplier}x; policy v${v.policyVersion})`,
          amount: Math.round((v.amount + Number.EPSILON) * 100) / 100,
          // Overtime is employment income and is taxed.
          taxable: true,
        }));

        const slip = computePayslip({
          basicPay: resolvedSalary.get(person.id)!,
          earnings: [...mine.filter(c => c.direction === 'EARNING')
            .map(c => ({ code: c.code, name: c.name, amount: num(c.amount), taxable: c.taxable })),
            ...overtimeEarnings],
          deductions: mine.filter(c => c.direction === 'DEDUCTION')
            .map(c => ({ code: c.code, name: c.name, amount: num(c.amount) })),
          residency,
          bands: residency === 'NON_RESIDENT' ? bandsNonResident : bandsResident,
          schemes,
          // Headcount is the people actually on this payroll, which is what the
          // levy thresholds are measured against.
          employeeCount: payable.length,
        });
        if (![slip.basicPay,slip.grossPay,slip.netPay,slip.incomeTax,slip.totalDeductions].every(value => Number.isFinite(value) && value >= 0)) throw new PayrollSalaryError('Payroll produced an invalid or negative payment. Correct deductions and compensation before calculation.');
        results.push(slip);

        await trx.insertInto('payroll_payslips').values({
          tenant_id: user.tenant_id, run_id: id, user_id: person.id, residency,
          basic_pay: String(slip.basicPay), gross_pay: String(slip.grossPay),
          taxable_pay: String(slip.taxablePay), income_tax: String(slip.incomeTax),
          employee_contributions: String(slip.employeeContributions),
          other_deductions: String(slip.otherDeductions),
          total_deductions: String(slip.totalDeductions),
          employer_contributions: String(slip.employerContributions),
          net_pay: String(slip.netPay), lines: JSON.stringify(slip.lines),
        } as any).execute();
      }

      // Marked paid only once the payslips exist, and inside the same
      // transaction — overtime marked paid by a run that then failed would be
      // invisible to the next one and never paid at all.
      if (paidOvertimeIds.length > 0) {
        await trx.updateTable('hr_overtime_requests')
          .set({ paid_in_run_id: id, updated_at: new Date() } as any)
          .where('tenant_id', '=', user.tenant_id)
          .where('id', 'in', paidOvertimeIds).execute();
      }

      const totals = summariseRun(results);
      const updated = await trx.updateTable('payroll_runs').set({
        status: 'CALCULATED', employee_count: totals.employeeCount,
        total_gross: String(totals.totalGross), total_net: String(totals.totalNet),
        total_employee_deductions: String(totals.totalEmployeeDeductions),
        total_employer_cost: String(totals.totalEmployerCost),
        total_remitted: String(totals.totalRemitted),
        calculated_at: new Date(), calculation_policy: JSON.stringify({salary_basis:basis,currency:'TZS',time_policy:readHrTimePolicy(config),overtime_policy_versions:[...new Set(overtime.map(item => item.policy_version))],bands:{resident:bandsResident,non_resident:bandsNonResident},schemes}), calculated_by: user.sub, approved_by: null, approved_at: null, updated_at: new Date(),
      } as any).where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();

      return {
        run: updated,
        totals,
        // Named, not just counted — "3 people were skipped" is not actionable.
        skipped,
      };
    });
  });

  fastify.get('/runs/:id', { preHandler: requireRole(...PAYROLL_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });

      const payslips = await trx.selectFrom('payroll_payslips as p')
        .innerJoin('users as u', 'u.id', 'p.user_id')
        .select(['p.id', 'p.user_id', 'p.residency', 'p.basic_pay', 'p.gross_pay', 'p.taxable_pay',
                 'p.income_tax', 'p.employee_contributions', 'p.other_deductions',
                 'p.total_deductions', 'p.employer_contributions', 'p.net_pay', 'p.lines',
                 'u.name', 'u.email'])
        .where('p.tenant_id', '=', user.tenant_id).where('p.run_id', '=', id)
        .orderBy('u.name').execute();

      return {
        run,
        payslips,
        other_approvers: (await otherApprovers(trx, user.tenant_id, run)).map(u => u.name),
        // Spelled out because a single "employer contributions" figure that
        // includes income tax overstates the cost of employing people by the
        // whole tax bill. These three are different questions.
        totals: {
          employer_cost: num(run.total_employer_cost),
          remitted_to_authorities: num(run.total_remitted),
          net_to_employees: num(run.total_net),
          total_cash_out: num(run.total_net) + num(run.total_remitted),
        },
      };
    });
  });

  fastify.post('/runs/:id/approve', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (run.status === 'APPROVED' || run.status === 'PAID') {
        return reply.status(409).send({ error: 'This run is already approved' });
      }
      // Approving something never calculated would approve nothing at all.
      if (run.status !== 'CALCULATED' && run.status !== 'PENDING_APPROVAL') {
        return reply.status(409).send({ error: `A ${run.status.toLowerCase()} run has no figures to approve — calculate it first` });
      }
      if (!run.calculated_by) return reply.status(409).send({error:'Recalculate this older run to record its calculator before approval.'});
      // Someone else approves whenever someone else can. A person running the business alone may approve their own run.
      const selfApproved = run.created_by === user.sub || run.calculated_by === user.sub;
      if (selfApproved && (await otherApprovers(trx, user.tenant_id, run)).length) {
        return reply.status(403).send({ error: 'A different authorised approver must approve this run.', code: 'PAYROLL_SEPARATE_APPROVER_REQUIRED' });
      }
      const count = await trx.selectFrom('payroll_payslips').select(trx.fn.countAll().as('n'))
        .where('run_id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (Number(count?.n ?? 0) === 0) {
        return reply.status(409).send({ error: 'This run has no payslips — recalculate before approving' });
      }

      const approvedRun = await trx.updateTable('payroll_runs').set({
        status: 'APPROVED', approved_by: user.sub, approved_at: new Date(), updated_at: new Date(),
      } as any).where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
      if (selfApproved) await trx.insertInto('hr_activity_log').values({ tenant_id: user.tenant_id, user_id: user.sub, module: 'Payroll', action: `Approved ${run.name}, which they also prepared (nobody else could approve it)` }).execute();
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'payroll.run_approved', sourceApp: 'nexushr', entityType: 'payroll_run', entityId: id, actorId: user.sub,
        payload: { amount: Number(approvedRun.total_gross ?? 0), total: Number(approvedRun.total_net ?? 0), count: Number(count?.n ?? 0), self_approved: selfApproved },
      }).catch(err => console.error('[Payroll] approved emit failed:', err?.message));
      return approvedRun;
    });
  });

  // Marks an approved run as actually paid and posts it to the GL —
  // previously PAID was a modeled status nothing ever transitioned a run
  // into, so a payroll run never appeared in the P&L, trial balance, or
  // cash flow no matter how many times it was run and approved.
  //
  // Three separate figures, not one blended "payroll expense" line, for the
  // same reason summariseRun() keeps them apart: income tax and employee
  // contributions are the employer's to forward, not to bear, and the
  // employer's own matched contributions are a real cost of employing
  // people on top of gross pay.
  fastify.post('/runs/:id/mark-paid', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (run.status === 'PAID') return reply.status(409).send({ error: 'This run is already marked paid' });
      if (run.status !== 'APPROVED') {
        return reply.status(409).send({ error: `A ${run.status.toLowerCase()} run cannot be marked paid — approve it first` });
      }

      const slips = await trx.selectFrom('payroll_payslips')
        .select(['gross_pay', 'income_tax', 'employee_contributions', 'employer_contributions', 'other_deductions', 'net_pay'])
        .where('tenant_id', '=', user.tenant_id).where('run_id', '=', id).execute();
      if (slips.length === 0) return reply.status(409).send({ error: 'This run has no payslips to post' });

      const sum = (f: (s: typeof slips[number]) => number) => slips.reduce((t, s) => t + f(s), 0);
      const grossPay = sum(s => Number(s.gross_pay));
      const employerContrib = sum(s => Number(s.employer_contributions));
      const payeTotal = sum(s => Number(s.income_tax));
      const statutoryTotal = sum(s => Number(s.employee_contributions)) + employerContrib;
      const otherDeductionsTotal = sum(s => Number(s.other_deductions));
      const netPayTotal = sum(s => Number(s.net_pay));

      const lines = [
        { accountCode: '5100', debit: grossPay, credit: 0, description: 'Gross wages' },
        { accountCode: '5110', debit: employerContrib, credit: 0, description: 'Employer contributions' },
        { accountCode: '2110', debit: 0, credit: payeTotal, description: 'PAYE withheld' },
        { accountCode: '2120', debit: 0, credit: statutoryTotal, description: 'Statutory contributions (employee + employer)' },
        { accountCode: '2100', debit: 0, credit: otherDeductionsTotal, description: 'Other payroll deductions' },
        { accountCode: '1010', debit: 0, credit: netPayTotal, description: 'Net pay disbursed' },
      ].filter(l => l.debit > 0 || l.credit > 0);

      await GLService.post(user.tenant_id, {
        entryDate: new Date().toISOString().slice(0, 10),
        description: `Payroll run ${run.name} — ${run.period_month}/${run.period_year}`,
        sourceModule: 'PAYROLL',
        sourceId: run.id,
        createdBy: user.sub,
        lines,
      }, trx);

      return trx.updateTable('payroll_runs').set({
        status: 'PAID', updated_at: new Date(),
      } as any).where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  // Email each employee their payslip for an approved run. Delivery uses the
  // tenant's own SMTP config (Workspace ▸ Settings ▸ Email); the count reflects
  // what was actually accepted for sending, and a payslip with no email is
  // reported skipped rather than silently dropped.
  fastify.post('/runs/:id/distribute', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (!['APPROVED', 'PAID'].includes(String(run.status))) {
        return reply.status(409).send({ error: 'Only an approved run’s payslips can be sent to employees.' });
      }
      const slips = await trx.selectFrom('payroll_payslips as p')
        .innerJoin('users as u', 'u.id', 'p.user_id')
        .select(['p.gross_pay', 'p.income_tax', 'p.total_deductions', 'p.net_pay', 'u.name', 'u.email', 'p.user_id'])
        .where('p.tenant_id', '=', user.tenant_id).where('p.run_id', '=', id).execute();

      // In the bell as well as by email: an employee with no email on file
      // (counted as "skipped" below) otherwise never learns it is ready.
      for (const s of slips) {
        const { NotificationService } = await import('../services/notification.service.js');
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: user.tenant_id, userId: s.user_id, app: 'nexushr', type: 'info',
          title: 'Your payslip is ready',
          message: `${run.name} — net pay TZS ${Number(s.net_pay || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
          link: '/nexushr/me', entityType: 'payroll_run', entityId: id,
        });
      }

      const money = (v: any) => 'TZS ' + Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
      let sent = 0, skipped = 0;
      const failures: string[] = [];
      for (const s of slips) {
        if (!s.email) { skipped++; failures.push(`${s.name} (no email on file)`); continue; }
        const payslipTable = `<table style="width:100%;border-collapse:collapse;font-size:13px">
            <tr><td style="padding:6px 0;color:#666">Gross pay</td><td style="padding:6px 0;text-align:right;font-weight:700">${money(s.gross_pay)}</td></tr>
            <tr><td style="padding:6px 0;color:#666">Income tax (PAYE)</td><td style="padding:6px 0;text-align:right;color:#b91c1c">-${money(s.income_tax)}</td></tr>
            <tr><td style="padding:6px 0;color:#666">Total deductions</td><td style="padding:6px 0;text-align:right;color:#b91c1c">-${money(s.total_deductions)}</td></tr>
            <tr><td style="padding:10px 0;font-weight:800;border-top:2px solid #111">Net pay</td><td style="padding:10px 0;text-align:right;font-weight:800;border-top:2px solid #111;color:#047857">${money(s.net_pay)}</td></tr>
          </table>`;
        // Sent synchronously (not via the outbox) — this route's own
        // sent/skipped counts below are a real per-recipient result the
        // finance admin reads immediately, not a "queued" count.
        const r = await MailService.sendNowTemplated(user.tenant_id, 'payroll.payslip', s.email, { runName: run.name, employeeName: s.name, payslipTable }, 'payroll');
        if (r.success) sent++; else { skipped++; failures.push(`${s.name} (${r.error || 'send failed'})`); }
      }
      return { ok: true, total: slips.length, sent, skipped, failures };
    });
  });

  // PAYE/SDL filing export (M4) — a filing-support PDF laid out from this
  // run's real payroll_payslips figures, for a human to transcribe into
  // TRA's own monthly return; not a submission itself.
  fastify.get('/runs/:id/paye-return/pdf', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    try {
      const pdf = await renderPayeReturnPdf(user.tenant_id, id);
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `inline; filename="paye-return-${id}.pdf"`);
      return reply.send(pdf);
    } catch (err: any) {
      // Only the renderer's own "not found" is a 404 — it used to be every
      // failure, including a raw DB error whose text went to the client.
      if (err instanceof Error && err.message === 'Payroll run not found') {
        return reply.status(404).send({ error: err.message });
      }
      throw err;
    }
  });

  // Bank payment file: a CSV of net pay + each employee's bank / mobile-money
  // details for an approved run, ready to hand to the bank for a bulk transfer.
  fastify.get('/runs/:id/bank-file', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const run = await trx.selectFrom('payroll_runs').select(['status', 'period_year', 'period_month'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).forUpdate().executeTakeFirst();
      if (!run) return reply.status(404).send({ error: 'Payroll run not found' });
      if (!['APPROVED', 'PAID'].includes(String(run.status))) {
        return reply.status(409).send({ error: 'Only an approved run can produce a bank file.' });
      }
      const rows = await trx.selectFrom('payroll_payslips as p')
        .innerJoin('users as u', 'u.id', 'p.user_id')
        .select(['u.name', 'u.bank_name', 'u.bank_branch', 'u.bank_account_no', 'u.bank_account_name',
                 'u.mobile_money_provider', 'u.mobile_money_number', 'p.net_pay'])
        .where('p.tenant_id', '=', user.tenant_id).where('p.run_id', '=', id).orderBy('u.name').execute();

      const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const header = ['Employee', 'Bank', 'Branch', 'Account number', 'Account name', 'Mobile money', 'Mobile number', 'Net pay (TZS)'];
      const lines = [header.map(cell).join(',')];
      let total = 0;
      for (const r of rows) {
        total += Number(r.net_pay || 0);
        lines.push([r.name, r.bank_name, r.bank_branch, r.bank_account_no, r.bank_account_name,
                    r.mobile_money_provider, r.mobile_money_number, Math.round(Number(r.net_pay || 0))].map(cell).join(','));
      }
      lines.push(['TOTAL', '', '', '', '', '', '', Math.round(total)].map(cell).join(','));

      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="bank-file_${run.period_year}-${String(run.period_month).padStart(2, '0')}.csv"`);
      return lines.join('\n');
    });
  });

  // ── Payslips ────────────────────────────────────────────────────────────

  /** Your own payslips. The identity comes from the token, not the request. */
  fastify.get('/me/payslips', async (req) => {
    const user = req.user;
    const slips = await withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('payroll_payslips as p')
        .innerJoin('payroll_runs as r', 'r.id', 'p.run_id')
        .select(['p.id', 'p.gross_pay', 'p.taxable_pay', 'p.income_tax', 'p.employee_contributions',
                 'p.other_deductions', 'p.total_deductions', 'p.net_pay', 'p.lines',
                 'r.name as run_name', 'r.period_year', 'r.period_month', 'r.status as run_status'])
        .where('p.tenant_id', '=', user.tenant_id)
        .where('p.user_id', '=', user.sub)
        // Only what has actually been approved — a draft calculation is not a
        // statement of pay and should not reach the person it is about.
        .where('r.status', 'in', ['APPROVED', 'PAID'])
        .orderBy('r.period_year', 'desc').orderBy('r.period_month', 'desc').execute();
    });
    if (slips.length > 0) {
      logPiiAccess({
        tenantId: user.tenant_id,
        accessorId: user.sub ?? null,
        subjectId: user.sub,
        subjectTable: 'payroll_payslips',
        subjectRecordId: user.sub,
        fieldsAccessed: ['gross_pay', 'net_pay', 'income_tax', 'employee_contributions'],
        domain: 'PAYROLL',
        sensitivity: 'HIGH',
        purpose: 'SELF_SERVICE',
        route: (req as any).url,
        ...fromRequest(req as any),
      });
    }
    return slips;
  });

  /**
   * One person's payslips, for their profile page.
   *
   * Same rule as everywhere else: your own, or one of the payroll roles. The
   * difference from /me/payslips is that a payroll role sees unapproved runs
   * too — they are the people who need to look at a draft before approving it.
   */
  fastify.get('/employees/:userId/payslips', async (req, reply) => {
    const user = req.user;
    const { userId } = req.params as { userId: string };
    const isOwn = userId === user.sub;
    if (!isOwn && !canSeeAll(user.role)) {
      return reply.status(403).send({ error: 'Forbidden: you may only view your own payslips' });
    }
    const slips = await withTenant(user.tenant_id, async (trx) => {
      let q = trx.selectFrom('payroll_payslips as p')
        .innerJoin('payroll_runs as r', 'r.id', 'p.run_id')
        .select(['p.id', 'p.basic_pay', 'p.gross_pay', 'p.taxable_pay', 'p.income_tax',
                 'p.employee_contributions', 'p.other_deductions', 'p.total_deductions',
                 'p.employer_contributions', 'p.net_pay', 'p.lines',
                 'r.name as run_name', 'r.period_year', 'r.period_month', 'r.status as run_status'])
        .where('p.tenant_id', '=', user.tenant_id)
        .where('p.user_id', '=', userId);
      // Someone reading their own record still only sees settled pay.
      if (!canSeeAll(user.role)) q = q.where('r.status', 'in', ['APPROVED', 'PAID']);
      return q.orderBy('r.period_year', 'desc').orderBy('r.period_month', 'desc').execute();
    });
    if (!isOwn && slips.length > 0) {
      logPiiAccess({
        tenantId: user.tenant_id,
        accessorId: user.sub ?? null,
        subjectId: userId,
        subjectTable: 'payroll_payslips',
        subjectRecordId: userId,
        fieldsAccessed: ['basic_pay', 'gross_pay', 'net_pay', 'income_tax', 'employee_contributions', 'employer_contributions'],
        domain: 'PAYROLL',
        sensitivity: 'CRITICAL',
        purpose: 'HR_REVIEW',
        route: (req as any).url,
        ...fromRequest(req as any),
      });
    }
    return slips;
  });

  fastify.get('/payslips/:id', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const slip = await trx.selectFrom('payroll_payslips as p')
        .innerJoin('users as u', 'u.id', 'p.user_id')
        .innerJoin('payroll_runs as r', 'r.id', 'p.run_id')
        .selectAll('p').select(['u.name', 'u.email', 'r.name as run_name',
                                'r.period_year', 'r.period_month', 'r.status as run_status'])
        .where('p.id', '=', id).where('p.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!slip) return reply.status(404).send({ error: 'Payslip not found' });

      const isOwn = slip.user_id === user.sub;
      if (!isOwn && !canSeeAll(user.role)) {
        return reply.status(403).send({ error: 'Forbidden: you may only view your own payslip' });
      }
      if (isOwn && !canSeeAll(user.role) && !['APPROVED', 'PAID'].includes(String(slip.run_status))) {
        return reply.status(403).send({ error: 'This payroll run has not been approved yet' });
      }
      if (!isOwn) {
        logPiiAccess({
          tenantId: user.tenant_id,
          accessorId: user.sub ?? null,
          subjectId: String(slip.user_id),
          subjectTable: 'payroll_payslips',
          subjectRecordId: id,
          fieldsAccessed: ['basic_pay', 'gross_pay', 'net_pay', 'income_tax', 'employee_contributions', 'employer_contributions', 'lines'],
          domain: 'PAYROLL',
          sensitivity: 'CRITICAL',
          purpose: 'HR_REVIEW',
          route: (req as any).url,
          ...fromRequest(req as any),
        });
      }
      return slip;
    });
  });
}
