import { canReadStaffPay } from '../lib/hr-pay-access.js';
import { isLicensedForApp } from '../lib/app-license.js';
import { hasOrgPermission, requireRoleOrOrgPermission, ORG_PERMISSIONS } from '../lib/org-rbac.js';
import { requireEntitlement, tenantHasEntitlement } from '../middleware/entitlement.js';
import { requireUuidParams } from '../middleware/uuid-params.js';
import type { FastifyInstance } from 'fastify';
import { csvCell, type HrTimeReconciliation } from '@hudumika/types';
import { z } from 'zod';
import crypto from 'crypto';
import { withTenant } from '../db/client.js';
import { sql } from 'kysely';
import { requireRole } from '../middleware/rbac.js';
import { MailService } from '../services/mail.service.js';
import { emitDomainEvent, emitDomainEventStandalone } from '../services/domain-events.service.js';
import { HolidaysService } from '../services/holidays.service.js';
import { workingDaysBetween } from '../services/holiday-calendar.service.js';
import { checkRequest as checkLeaveRequest, checkRequestInTx, splitPayDays, computeBalances as computeLeaveBalances } from '../services/leave-entitlement.service.js';
import { env } from '../config/env.js';
import { settleEntry, MIN_SHIFT_MINUTES, MAX_SHIFT_MINUTES } from '../services/time-entry.service.js';
import { callAI } from './ai.routes.js';
import { recordAuthEvent } from '../lib/audit-chain.js';
import { logPiiAccess, fromRequest } from '../lib/pii-access-logger.js';
import { computeAttendance } from '../services/attendance.service.js';
import { syncAttendanceFromSessions } from '../services/attendance-recording.service.js';
import { workforceMetrics } from '../services/workforce-metrics.service.js';
import { dateOnly, timesheetRange, plannedTime, lockEmployeeTime, canReviewTime } from '../services/timesheet-integrity.service.js';
import { recordTimeCorrection, assertMayCorrect, requireReason } from '../services/time-correction.service.js';
export { syncAttendanceFromSessions } from '../services/attendance-recording.service.js';
import { createEvent, updateEvent, deleteEvent, type Guest } from '../services/calendar-events.service.js';
import { renderOfferLetterPdf } from '../services/offer-letter-pdf.service.js';
import { MinioIntegration } from '../integrations/minio.js';
import { resolveDirectManager } from '../services/org-chart.service.js';
import { NotificationService } from '../services/notification.service.js';
import { PeopleAdapter } from '../services/governance/adapters/people.js';
import { captureAfter } from '../services/governance/adapters/finance.js';
import { resolveAdditionalWorkItem } from '../services/work-item-resolver.service.js';
import { addCalendarDays, localDateKey, localMidnight, splitIntervalByLocalDay, tenantTimezone } from '../services/tenant-timezone.service.js';

/**
 * YYYY-MM-DD from a `date` column, whatever the driver hands back.
 *
 * pg parses `date` into a JS Date, so `String(v).slice(0, 10)` yields
 * "Tue Sep 01" — a value that looks like a date, is not one, and would arrive
 * in every consuming app's workflow payload. The same trap cost the SuperAdmin
 * trade-wizard trend a 500.
 */
function isoDate(v: unknown): string {
  if (v instanceof Date) {
    // Local parts, NOT toISOString(). A `date` column has no time or zone, and
    // pg materialises it at LOCAL midnight — so in any timezone ahead of UTC
    // toISOString() rolls it back a day. Storing 2026-09-01 and emitting
    // 2026-08-31 to every subscribing app is a whole day of leave in the wrong
    // place; verified here, on this machine, before it shipped.
    const p = (n: number) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  const s = String(v ?? '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : isoDate(d);
}

async function logActivity(trx: any, tenantId: string, userId: string | null, action: string, module = 'HR') {
  await trx.insertInto('hr_activity_log').values({ tenant_id: tenantId, user_id: userId, action, module }).execute();
}

/** A uuid foreign key is only guaranteed to exist, not to belong to this
 *  tenant — FK checks bypass RLS, so a user/department id from another tenant
 *  would otherwise be accepted. No-op when the id is empty. */
async function assertOwnedRef(trx: any, table: 'users' | 'hr_departments', id: string | null | undefined, tenantId: string, label: string) {
  if (!id) return;
  const row = await trx.selectFrom(table).select('id').where('id', '=', id).where('tenant_id', '=', tenantId).executeTakeFirst();
  if (!row) throw Object.assign(new Error(`${label} not found in this workspace.`), { statusCode: 400 });
}

/** Refuses a case-insensitive duplicate of `column` within the tenant (and,
 *  optionally, within the same `scope` column value — null-aware), ignoring
 *  the row being renamed. */
async function assertNoDuplicate(
  trx: any, table: 'hr_departments' | 'hr_designations' | 'hr_teams', column: 'name' | 'title',
  value: string, tenantId: string, excludeId: string | null, message: string,
  scope?: { column: 'department_id'; value: string | null },
) {
  let q = trx.selectFrom(table).select('id')
    .where('tenant_id', '=', tenantId)
    .where(sql<boolean>`lower(${sql.ref(column)}) = ${value.trim().toLowerCase()}`);
  if (excludeId) q = q.where('id', '!=', excludeId);
  if (scope) q = q.where(sql<boolean>`${sql.ref(scope.column)} is not distinct from ${scope.value}`);
  if (await q.executeTakeFirst()) throw Object.assign(new Error(message), { statusCode: 409 });
}

const ADMIN_LIKE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'OWNER'];

/** Refuses a role change or deactivation that would leave the workspace with
 *  no active administrator — nobody could then manage staff, roles or billing
 *  short of a platform operator stepping in. */
async function assertNotLastAdmin(trx: any, tenantId: string, targetId: string, action: string) {
  const target = await trx.selectFrom('users').select(['role', 'active'])
    .where('id', '=', targetId).where('tenant_id', '=', tenantId).executeTakeFirst();
  if (!target || !target.active || !ADMIN_LIKE_ROLES.includes(target.role)) return;
  const others = await trx.selectFrom('users').select((eb: any) => eb.fn.countAll().as('n'))
    .where('tenant_id', '=', tenantId).where('active', '=', true)
    .where('role', 'in', ADMIN_LIKE_ROLES).where('id', '!=', targetId).executeTakeFirst();
  if (Number(others?.n) === 0) {
    throw Object.assign(new Error(`${action} would leave this workspace with no active administrator.`), { statusCode: 409 });
  }
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// Roles allowed to act on another user's time / review timesheets. A regular
// employee may always act on their own; anything targeting someone else needs
// one of these.
const TS_MANAGER_ROLES = ['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR'];
/** What a time correction keeps from the record before and after (migration 912). */
const SESSION_CORRECTION_FIELDS = ['clock_in_at', 'clock_out_at', 'total_break_minutes', 'worked_minutes', 'project_name', 'status', 'source', 'device_id'];
const ATTENDANCE_CORRECTION_FIELDS = ['status', 'clock_in', 'clock_out', 'notes'];
/** clock_in/out are TIME columns ("08:00:00"); forms send "08:00". */
const attendanceChanged = (a: Record<string, unknown>, b: Record<string, unknown>) => ATTENDANCE_CORRECTION_FIELDS.some(k => {
  const n = (v: unknown) => { const t = v == null ? '' : String(v); return (k === 'clock_in' || k === 'clock_out') ? t.slice(0, 5) : t; };
  return n(a[k]) !== n(b[k]);
});


/**
 * Attendance ⇄ header check-in link (M1).
 *
 * Two time systems used to run side by side and never speak: the header
 * check-in widget logs task/shipment time into `hr_time_entries`, while the
 * /nexushr/clock-in timesheet reads attendance work sessions from
 * `hr_clock_sessions` / `hr_attendance`. You could log a whole day against a
 * shipment and still read as "never clocked in" on the timesheet.
 *
 * ensureAttendanceSessionOpen makes the first check-in of the day also open an
 * attendance session and mark you PRESENT; closeAttendanceSessionIfIdle closes
 * that session once no open time entry remains. The link lives entirely on the
 * server, so the timesheet reflects the header with no frontend coupling.
 */
async function ensureAttendanceSessionOpen(trx: any, tenantId: string, userId: string, now: Date) {
  const open = await trx.selectFrom('hr_clock_sessions')
    .select('id')
    .where('tenant_id', '=', tenantId)
    .where('user_id', '=', userId)
    .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
    .executeTakeFirst();
  if (open) return; // already clocked in — a task switch must not reopen a session

  const timezone = await tenantTimezone(trx, tenantId);
  const dateStr = localDateKey(now, timezone);

  await trx.insertInto('hr_clock_sessions').values({
    tenant_id: tenantId,
    user_id: userId,
    date: dateStr,
    clock_in_at: now,
    project_name: null,
    status: 'ACTIVE',
    total_break_minutes: 0,
  }).execute();

  await syncAttendanceFromSessions(trx, tenantId, userId, dateStr, userId);
}

async function closeAttendanceSessionIfIdle(trx: any, tenantId: string, userId: string, now: Date) {
  // Still an open time entry today? The person hasn't left — keep the session.
  const stillOpen = await trx.selectFrom('hr_time_entries')
    .select('id')
    .where('tenant_id', '=', tenantId)
    .where('user_id', '=', userId)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  if (stillOpen) return;

  const session = await trx.selectFrom('hr_clock_sessions').selectAll()
    .where('tenant_id', '=', tenantId)
    .where('user_id', '=', userId)
    .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  if (!session) return;

  let totalBreak = session.total_break_minutes || 0;
  if (session.status === 'ON_BREAK') {
    const openBreak = await trx.selectFrom('hr_clock_breaks').selectAll()
      .where('tenant_id', '=', tenantId)
      .where('session_id', '=', session.id)
      .where('end_at', 'is', null)
      .executeTakeFirst();
    if (openBreak) {
      const dur = Math.max(1, Math.round((now.getTime() - new Date(openBreak.start_at).getTime()) / 60000));
      totalBreak += dur;
      await trx.updateTable('hr_clock_breaks').set({ end_at: now, duration_minutes: dur })
        .where('id', '=', openBreak.id).execute();
    }
  }

  const grossMs = now.getTime() - new Date(session.clock_in_at).getTime();
  const workedMins = grossMs > MAX_SHIFT_MINUTES * 60000 ? null : Math.max(0, Math.round(grossMs / 60000) - totalBreak);

  await trx.updateTable('hr_clock_sessions').set({
    status: 'COMPLETED', clock_out_at: now, total_break_minutes: totalBreak,
    worked_minutes: workedMins, updated_at: now,
  }).where('id', '=', session.id).execute();

  await syncAttendanceFromSessions(trx, tenantId, userId, session.date, userId);
}

/**
 * The reverse of ensureAttendanceSessionOpen: clocking in on the /nexushr/clock-in
 * timesheet also opens a header time entry, so the top-bar check-in widget shows
 * you as checked in (it reads /hr/time/today). Without this, the two systems only
 * synced one way — the header could mark the timesheet, but not the reverse.
 */
async function ensureTimeEntryOpen(trx: any, tenantId: string, userId: string, now: Date) {
  const timezone = await tenantTimezone(trx, tenantId);
  const today = localDateKey(now, timezone);
  const open = await trx.selectFrom('hr_time_entries').select('id')
    .where('tenant_id', '=', tenantId).where('user_id', '=', userId)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  if (open) return;
  await trx.insertInto('hr_time_entries').values({
    tenant_id: tenantId, user_id: userId, task_id: null, task_name: 'Clocked in',
    is_billable: false, entry_type: 'CHECK_IN', date: today, work_timezone: timezone, is_full_day: false,
    started_at: now, last_ack_at: now, project_id: null, project_ref: null,
  }).execute();
}

async function closeOpenTimeEntries(trx: any, tenantId: string, userId: string, now: Date) {
  const open = await trx.selectFrom('hr_time_entries').select(['id', 'started_at'])
    .where('tenant_id', '=', tenantId).where('user_id', '=', userId)
    .where('ended_at', 'is', null)
    .execute();
  for (const e of open) {
    const settled = settleEntry(e.started_at, now, null);
    await trx.updateTable('hr_time_entries').set({ ...settled, updated_at: now }).where('id', '=', e.id).where('tenant_id', '=', tenantId).execute();
  }
}

/** Keep optional clock-out enrichment from poisoning the PostgreSQL
 * transaction that already completed the employee's session. PostgreSQL
 * marks a transaction aborted after any failed statement; catching the JS
 * error alone is not enough, so each best-effort operation gets a savepoint. */
type BestEffortResult<T> = { ok: true; value: T } | { ok: false; error: unknown };
async function bestEffortInTransaction<T>(trx: any, savepoint: string, work: () => Promise<T>): Promise<BestEffortResult<T>> {
  await sql.raw(`SAVEPOINT ${savepoint}`).execute(trx);
  try {
    const result = await work();
    await sql.raw(`RELEASE SAVEPOINT ${savepoint}`).execute(trx);
    return { ok: true, value: result };
  } catch (error) {
    await sql.raw(`ROLLBACK TO SAVEPOINT ${savepoint}`).execute(trx);
    await sql.raw(`RELEASE SAVEPOINT ${savepoint}`).execute(trx);
    return { ok: false, error };
  }
}


export async function hrRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('nexushr'));
  requireUuidParams(fastify);
  // Production-readiness audit HUD-0024/0031: HR data (departments, shifts,
  // attendance, leave, staff records) had no role check beyond entitlement
  // — reachable by a CUSTOMER-role portal account, which has no legitimate
  // reason to see any internal HR data at all.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  // ── Departments ───────────────────────────────────────────────

  fastify.get('/departments', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const [rows, counts] = await Promise.all([
        trx
          .selectFrom('hr_departments as d')
          .leftJoin('users as u', 'u.id', 'd.head_user_id')
          .select([
            'd.id', 'd.name', 'd.status', 'd.created_at', 'd.head_user_id',
            'u.name as head_name',
          ])
          .where('d.tenant_id', '=', user.tenant_id)
          .orderBy('d.name')
          .execute(),
        // Real headcount now that users.department_id exists (migration 398)
        // — this used to be hardcoded to 0 for every department, since there
        // was nothing to count.
        trx.selectFrom('users')
          .select(['department_id', (eb) => eb.fn.countAll<number>().as('n')])
          .where('tenant_id', '=', user.tenant_id)
          .where('department_id', 'is not', null)
          .where('active', '=', true)
          .groupBy('department_id')
          .execute(),
      ]);
      const byDept = new Map(counts.map(c => [c.department_id, Number(c.n)]));
      return rows.map(r => ({ ...r, employee_count: byDept.get(r.id) ?? 0 }));
    });
  });

  fastify.post('/departments', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      name: z.string().trim().min(1).max(200),
      head_user_id: z.string().uuid().nullish(),
      status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      await assertOwnedRef(trx, 'users', body.head_user_id, user.tenant_id, 'Department head');
      await assertNoDuplicate(trx, 'hr_departments', 'name', body.name, user.tenant_id, null, 'A department with that name already exists.');
      return trx.insertInto('hr_departments').values({
        tenant_id: user.tenant_id,
        name: body.name,
        head_user_id: body.head_user_id || null,
        status: body.status || 'ACTIVE',
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/departments/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({
      name: z.string().trim().min(1).max(200).optional(),
      head_user_id: z.string().uuid().nullable().optional(),
      status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const allowed: Record<string, any> = {};
      if (body.name !== undefined)         allowed.name = body.name;
      if (body.head_user_id !== undefined) allowed.head_user_id = body.head_user_id;
      if (body.status !== undefined)       allowed.status = body.status;
      allowed.updated_at = new Date();
      await assertOwnedRef(trx, 'users', body.head_user_id, user.tenant_id, 'Department head');
      if (body.name !== undefined) await assertNoDuplicate(trx, 'hr_departments', 'name', body.name, user.tenant_id, id, 'A department with that name already exists.');
      const updated = await trx.updateTable('hr_departments').set(allowed)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Department not found'), { statusCode: 404 });
      return updated;
    });
  });

  fastify.delete('/departments/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      // The FKs would let this through and quietly do damage: every member's
      // department is nulled (ON DELETE SET NULL) and the department's
      // headcount plans are deleted outright (ON DELETE CASCADE, migration 400).
      const staff = await trx.selectFrom('users').select(eb => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id).where('department_id', '=', id).where('active', '=', true).executeTakeFirst();
      if (Number(staff?.n) > 0) {
        throw Object.assign(new Error(`${staff!.n} active staff member(s) still belong to this department — move them to another department first.`), { statusCode: 409 });
      }
      const plans = await trx.selectFrom('hr_headcount_plans').select(eb => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id).where('department_id', '=', id).executeTakeFirst();
      if (Number(plans?.n) > 0) {
        throw Object.assign(new Error('This department has workforce plans, which would be deleted with it. Remove those in Workforce Planning first.'), { statusCode: 409 });
      }
      await trx.deleteFrom('hr_departments')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .execute();
      return { ok: true };
    });
  });

  // ── Designations ──────────────────────────────────────────────

  fastify.get('/designations', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const [rows, counts] = await Promise.all([
        trx.selectFrom('hr_designations as d')
          .leftJoin('hr_departments as dept', 'dept.id', 'd.department_id')
          .select(['d.id', 'd.title', 'd.department_id', 'd.created_at', 'dept.name as department_name'])
          .where('d.tenant_id', '=', user.tenant_id)
          .orderBy('d.title')
          .execute(),
        // Real headcount now that users.designation_id exists (migration
        // 398) — the frontend read this field expecting a count, but nothing
        // here ever returned one, so it always fell back to 0.
        trx.selectFrom('users')
          .select(['designation_id', (eb) => eb.fn.countAll<number>().as('n')])
          .where('tenant_id', '=', user.tenant_id)
          .where('designation_id', 'is not', null)
          .where('active', '=', true)
          .groupBy('designation_id')
          .execute(),
      ]);
      const byDesig = new Map(counts.map(c => [c.designation_id, Number(c.n)]));
      return rows.map(r => ({ ...r, employee_count: byDesig.get(r.id) ?? 0 }));
    });
  });

  fastify.post('/designations', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      title: z.string().trim().min(1).max(200),
      department_id: z.string().uuid().nullish(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      await assertOwnedRef(trx, 'hr_departments', body.department_id, user.tenant_id, 'Department');
      await assertNoDuplicate(trx, 'hr_designations', 'title', body.title, user.tenant_id, null,
        'That designation already exists in this department.', { column: 'department_id', value: body.department_id || null });
      return trx.insertInto('hr_designations').values({
        tenant_id: user.tenant_id,
        title: body.title,
        department_id: body.department_id || null,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/designations/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({
      title: z.string().trim().min(1).max(200).optional(),
      department_id: z.string().uuid().nullable().optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const allowed: Record<string, any> = {};
      if (body.title         !== undefined) allowed.title         = body.title;
      if (body.department_id !== undefined) allowed.department_id = body.department_id || null;
      // An empty SET clause is invalid SQL — a bare 500 without this guard.
      if (Object.keys(allowed).length === 0) throw Object.assign(new Error('Nothing to update'), { statusCode: 400 });
      await assertOwnedRef(trx, 'hr_departments', body.department_id, user.tenant_id, 'Department');
      if (body.title !== undefined || body.department_id !== undefined) {
        const cur = await trx.selectFrom('hr_designations').select(['title', 'department_id'])
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (cur) {
          await assertNoDuplicate(trx, 'hr_designations', 'title', body.title ?? cur.title, user.tenant_id, id,
            'That designation already exists in this department.',
            { column: 'department_id', value: body.department_id !== undefined ? (body.department_id || null) : cur.department_id });
        }
      }
      const updated = await trx.updateTable('hr_designations').set(allowed)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Designation not found'), { statusCode: 404 });
      return updated;
    });
  });

  fastify.delete('/designations/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      // ON DELETE SET NULL would blank the designation on every staff record.
      const staff = await trx.selectFrom('users').select(eb => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id).where('designation_id', '=', id).where('active', '=', true).executeTakeFirst();
      if (Number(staff?.n) > 0) {
        throw Object.assign(new Error(`${staff!.n} active staff member(s) still hold this designation — change theirs first.`), { statusCode: 409 });
      }
      await trx.deleteFrom('hr_designations')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .execute();
      return { ok: true };
    });
  });

  // ── Shifts ────────────────────────────────────────────────────

  fastify.get('/shifts', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_shifts')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('start_time')
        .execute();
    });
  });

  fastify.post('/shifts', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      name: z.string().trim().min(1).max(100),
      start_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'start_time must be HH:MM'),
      end_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'end_time must be HH:MM'),
      break_minutes: z.number().int().min(0).optional(),
      color: z.string().max(20).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_shifts').values({
        tenant_id: user.tenant_id,
        name: body.name,
        start_time: body.start_time,
        end_time: body.end_time,
        break_minutes: body.break_minutes ?? 0,
        color: body.color || '#0891b2',
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.delete('/shifts/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      await trx.deleteFrom('hr_shifts')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .execute();
      return { ok: true };
    });
  });

  // ── Shift Assignments ─────────────────────────────────────────

  fastify.get('/shift-assignments', async (req) => {
    const user = req.user;
    const q = req.query as any;
    // The frontend's roster view is already MGMT-only (RequireRoles on
    // /nexushr/devices and the shifts screens) — a non-privileged caller
    // hitting the API directly is locked to their own assignments to match
    // that same intent, rather than being able to browse everyone's roster.
    if (!HR_VIEWER_ROLES.includes(user.role)) q.user_id = user.sub;
    return withTenant(user.tenant_id, async (trx) => {
      let query = trx.selectFrom('hr_shift_assignments as sa')
        .innerJoin('users as u', 'u.id', 'sa.user_id')
        .innerJoin('hr_shifts as s', 's.id', 'sa.shift_id')
        .select([
          'sa.id', 'sa.user_id', 'sa.shift_id', 'sa.date',
          'u.name as user_name',
          's.name as shift_name', 's.start_time', 's.end_time', 's.color',
        ])
        .where('sa.tenant_id', '=', user.tenant_id);
      if (q.user_id) query = query.where('sa.user_id', '=', q.user_id);
      if (q.from) query = query.where('sa.date', '>=', q.from);
      if (q.to)   query = query.where('sa.date', '<=', q.to);
      return query.orderBy('sa.date').execute();
    });
  });

  fastify.post('/shift-assignments', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') }, async (req, reply) => {
    const user = req.user;
    const body = z.object({
      user_id: z.string().uuid(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
      // null clears the day's assignment — that is what the roster UI sends.
      shift_id: z.string().uuid().nullish(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      if (body.shift_id) {
        const [target, shift] = await Promise.all([
          trx.selectFrom('users').select('id').where('id', '=', body.user_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst(),
          trx.selectFrom('hr_shifts').select('id').where('id', '=', body.shift_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst(),
        ]);
        if (!target) return reply.status(404).send({ error: 'Employee not found' });
        if (!shift) return reply.status(404).send({ error: 'Shift not found' });
      }
      await trx.deleteFrom('hr_shift_assignments')
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', body.user_id)
        .where('date', '=', body.date)
        .execute();
      if (body.shift_id) {
        return trx.insertInto('hr_shift_assignments').values({
          tenant_id: user.tenant_id,
          user_id: body.user_id,
          shift_id: body.shift_id,
          date: body.date,
        }).returningAll().executeTakeFirstOrThrow();
      }
      return { ok: true };
    });
  });

  // ── Attendance ────────────────────────────────────────────────

  fastify.get('/attendance', async (req) => {
    const user = req.user;
    const q = req.query as any;
    // Same fix as /leaves and /shift-assignments — omitting user_id used to
    // return every employee's daily clock-in/out times to any authenticated
    // tenant member, bypassing the frontend's MGMT-only gate on this screen.
    if (!HR_VIEWER_ROLES.includes(user.role)) q.user_id = user.sub;
    return withTenant(user.tenant_id, async (trx) => {
      let query = trx.selectFrom('hr_attendance as a')
        .innerJoin('users as u', 'u.id', 'a.user_id')
        .select([
          'a.id', 'a.user_id', 'a.date', 'a.status',
          'a.clock_in', 'a.clock_out', 'a.notes', 'a.updated_at',
          'u.name as user_name',
        ])
        .where('a.tenant_id', '=', user.tenant_id);
      if (q.user_id) query = query.where('a.user_id', '=', q.user_id);
      if (q.from)    query = query.where('a.date', '>=', q.from);
      if (q.to)      query = query.where('a.date', '<=', q.to);
      return query.orderBy('a.date', 'desc').execute();
    });
  });

  fastify.post('/attendance', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') }, async (req) => {
    const user = req.user;
    const body = z.object({
      user_id: z.string().uuid(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
      status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE']).optional(),
      clock_in: z.string().optional().nullable(),
      clock_out: z.string().optional().nullable(),
      notes: z.string().max(2000).optional().nullable(),
      correction_reason: z.string().trim().max(2000).optional(),
    }).parse(req.body);
    const dateStr = dateOnly(body.date);
    return withTenant(user.tenant_id, async (trx) => {
      await assertOwnedRef(trx, 'users', body.user_id, user.tenant_id, 'Employee');
      if (body.user_id !== user.sub && !await canReviewTime(trx, user, body.user_id)) throw Object.assign(new Error('You may only manage attendance for your reporting line.'), { statusCode: 403 });
      await lockEmployeeTime(trx, user.tenant_id, body.user_id);
      const existing = await trx.selectFrom('hr_attendance')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', body.user_id)
        .where('date', '=', dateStr)
        .executeTakeFirst();
      if (existing) {
        const next = {
          status: body.status || existing.status,
          clock_in: body.clock_in ?? existing.clock_in,
          clock_out: body.clock_out ?? existing.clock_out,
          notes: body.notes ?? existing.notes,
        };
        // Changing a day already on record is a correction: it needs a reason,
        // and the original is kept (migration 912). Re-saving the same values
        // is not.
        const changed = attendanceChanged(existing, next);
        if (!changed) return existing;
        const reason = requireReason(body.correction_reason);
        const updated = await trx.updateTable('hr_attendance').set({ ...next, recorded_by: user.sub, updated_at: new Date() })
          .where('id', '=', existing.id).where('tenant_id', '=', user.tenant_id)
          .returningAll().executeTakeFirstOrThrow();
        await recordTimeCorrection(trx, user, { userId: body.user_id, date: dateStr, recordType: 'ATTENDANCE', recordId: existing.id, before: existing, after: updated, fields: ATTENDANCE_CORRECTION_FIELDS, reason });
        return updated;
      }
      const finalisedRun = await assertMayCorrect(trx, user, dateStr);
      if (finalisedRun) {
        const reason = requireReason(body.correction_reason);
        const created = await trx.insertInto('hr_attendance').values({
          tenant_id: user.tenant_id, user_id: body.user_id, date: dateStr, status: body.status || 'PRESENT',
          clock_in: body.clock_in || null, clock_out: body.clock_out || null, notes: body.notes || null, recorded_by: user.sub,
        }).returningAll().executeTakeFirstOrThrow();
        await recordTimeCorrection(trx, user, { userId: body.user_id, date: dateStr, recordType: 'ATTENDANCE', recordId: created.id, before: {}, after: created, fields: ATTENDANCE_CORRECTION_FIELDS, reason });
        return created;
      }
      return trx.insertInto('hr_attendance').values({
        tenant_id: user.tenant_id,
        user_id: body.user_id,
        date: dateStr,
        status: body.status || 'PRESENT',
        clock_in: body.clock_in || null,
        clock_out: body.clock_out || null,
        notes: body.notes || null,
        recorded_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/attendance/bulk', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') }, async (req) => {
    const user = req.user;
    const body = z.object({
      user_ids: z.array(z.string().uuid()).min(1).max(200),
      from_date: z.string(),
      to_date: z.string(),
      status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE']).optional(),
      clock_in: z.string().optional().nullable(),
      clock_out: z.string().optional().nullable(),
      correction_reason: z.string().trim().max(2000).optional(),
    }).parse(req.body);
    const status = body.status ?? 'PRESENT';
    return withTenant(user.tenant_id, async (trx) => {
      const userIds = [...new Set(body.user_ids)].sort();
      const range = timesheetRange(body.from_date, body.to_date);
      if (range.days * userIds.length > 2000) throw Object.assign(new Error('Bulk attendance is limited to 2000 employee-days per request.'), { statusCode: 400 });
      for (const uid of userIds) {
        await assertOwnedRef(trx, 'users', uid, user.tenant_id, 'Employee');
        if (uid !== user.sub && !await canReviewTime(trx, user, uid)) throw Object.assign(new Error('You may only manage attendance for your reporting line.'), { statusCode: 403 });
      }
      const from = new Date(body.from_date + 'T00:00:00Z');
      const to = new Date(body.to_date + 'T00:00:00Z');
      let count = 0;
      for (const uid of userIds) {
        await lockEmployeeTime(trx, user.tenant_id, uid);
        const d = new Date(from);
        while (d <= to) {
          const dateStr = d.toISOString().split('T')[0];
          const existing = await trx.selectFrom('hr_attendance').selectAll()
            .where('tenant_id', '=', user.tenant_id)
            .where('user_id', '=', uid).where('date', '=', dateStr)
            .executeTakeFirst();
          const next = { status, clock_in: body.clock_in || null, clock_out: body.clock_out || null };
          if (existing) {
            // Overwriting a day already on record is a correction (migration
            // 912): one reason covers the batch, and each original is kept.
            const merged = { ...next, notes: existing.notes };
            const changed = attendanceChanged(existing, merged);
            if (changed) {
              const reason = (() => { try { return requireReason(body.correction_reason); } catch { throw Object.assign(new Error(`Some of these days already have attendance (first: ${dateStr}). Give a reason of at least 10 characters for changing them.`), { statusCode: 400 }); } })();
              const updated = await trx.updateTable('hr_attendance').set({ ...next, recorded_by: user.sub, updated_at: new Date() })
                .where('id', '=', existing.id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
              await recordTimeCorrection(trx, user, { userId: uid, date: dateStr, recordType: 'ATTENDANCE', recordId: existing.id, before: existing, after: updated, fields: ATTENDANCE_CORRECTION_FIELDS, reason });
            }
          } else {
            const finalisedRun = await assertMayCorrect(trx, user, dateStr);
            const created = await trx.insertInto('hr_attendance').values({
              tenant_id: user.tenant_id, user_id: uid, date: dateStr, ...next, recorded_by: user.sub,
            }).returningAll().executeTakeFirstOrThrow();
            if (finalisedRun) {
              await recordTimeCorrection(trx, user, { userId: uid, date: dateStr, recordType: 'ATTENDANCE', recordId: created.id, before: {}, after: created, fields: ATTENDANCE_CORRECTION_FIELDS, reason: requireReason(body.correction_reason) });
            }
          }
          count++;
          d.setUTCDate(d.getUTCDate() + 1);
        }
      }
      return { ok: true, count };
    });
  });

  // Attendance dashboard aggregates over a date range (defaults to last 30 days).
  fastify.get('/attendance/summary', async (req) => {
    const user = req.user;
    const q = req.query as any;
    const to = q.to ? isoDate(q.to) : isoDate(new Date());
    const from = q.from ? isoDate(q.from) : isoDate(new Date(Date.now() - 29 * 86400000));

    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('hr_attendance')
        .select(['status', 'worked_minutes'])
        .where('tenant_id', '=', user.tenant_id)
        .where('date', '>=', from)
        .where('date', '<=', to)
        .execute();

      const byStatus: Record<string, number> = {};
      let workedSum = 0, workedCount = 0;
      for (const r of rows) {
        const s = String(r.status || 'UNKNOWN').toUpperCase();
        byStatus[s] = (byStatus[s] || 0) + 1;
        if (r.worked_minutes != null) { workedSum += r.worked_minutes; workedCount++; }
      }
      const total = rows.length;
      const present = (byStatus['PRESENT'] || 0) + (byStatus['LATE'] || 0)
        + (byStatus['HALF_DAY'] || 0) + (byStatus['HALFDAY'] || 0);

      const staff = await trx.selectFrom('users')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id)
        .where('active', '=', true)
        .where('role', '<>', 'CUSTOMER')
        .executeTakeFirst();

      return {
        from, to,
        total_records: total,
        staff_count: Number(staff?.n || 0),
        by_status: byStatus,
        present_count: byStatus['PRESENT'] || 0,
        absent_count: byStatus['ABSENT'] || 0,
        late_count: byStatus['LATE'] || 0,
        on_leave_count: (byStatus['ON_LEAVE'] || 0) + (byStatus['LEAVE'] || 0),
        // Null, never a number, when there are no records — a rate over zero
        // observations is not 100%, it is no measurement (matches KPIResponse).
        present_rate_pct: total > 0 ? Math.round((present / total) * 100) : null,
        avg_worked_minutes: workedCount > 0 ? Math.round(workedSum / workedCount) : null,
      };
    });
  });

  // ── Clock-in & Weekly Timesheets ───────────────────────────────

  fastify.get('/clock-in/active', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const session = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
        .orderBy('created_at', 'desc')
        .executeTakeFirst();

      if (!session) {
        return { active: false, session: null, activeBreak: null };
      }

      let activeBreak = null;
      if (session.status === 'ON_BREAK') {
        activeBreak = await trx.selectFrom('hr_clock_breaks')
          .selectAll()
          .where('tenant_id', '=', user.tenant_id)
          .where('session_id', '=', session.id)
          .where('end_at', 'is', null)
          .orderBy('created_at', 'desc')
          .executeTakeFirst();
      }

      return {
        active: true,
        session,
        activeBreak,
      };
    });
  });

  fastify.post('/clock-in/start', async (req, reply) => {
    const user = req.user;
    const body = req.body as any || {};
    return withTenant(user.tenant_id, async (trx) => {
      // Advisory lock serializes concurrent clock-in attempts from the same
      // person (e.g. a double-tap, two open tabs) so the check below and the
      // insert that follows can't both see "no active session" — migration
      // 394's unique partial index is the actual backstop if this is ever
      // bypassed, but that would surface as a raw constraint-violation
      // error rather than this clean message.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${user.tenant_id}), hashtext(${'clock-in:' + user.sub}))`.execute(trx);

      const existing = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
        .executeTakeFirst();

      if (existing) {
        return reply.status(400).send({ error: 'You are already clocked in' });
      }

      const now = new Date();
      const dateStr = isoDate(now);
      const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      const session = await trx.insertInto('hr_clock_sessions').values({
        tenant_id: user.tenant_id,
        user_id: user.sub,
        date: dateStr,
        clock_in_at: now,
        project_name: body.project_name || null,
        status: 'ACTIVE',
        total_break_minutes: 0,
      }).returningAll().executeTakeFirstOrThrow();

      await syncAttendanceFromSessions(trx, user.tenant_id, user.sub, dateStr, user.sub);

      // Also open a header time entry so the top-bar check-in widget reflects it.
      await ensureTimeEntryOpen(trx, user.tenant_id, user.sub, now);

      return { ok: true, session };
    });
  });

  fastify.post('/clock-in/break', async (req, reply) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      await lockEmployeeTime(trx, user.tenant_id, user.sub);
      const session = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
        .orderBy('created_at', 'desc')
        .executeTakeFirst();

      if (!session) {
        return reply.status(400).send({ error: 'No active clock-in session found' });
      }

      const now = new Date();

      if (session.status === 'ACTIVE') {
        await trx.insertInto('hr_clock_breaks').values({
          session_id: session.id,
          tenant_id: user.tenant_id,
          start_at: now,
        }).execute();

        const updated = await trx.updateTable('hr_clock_sessions').set({
          status: 'ON_BREAK',
          updated_at: now,
        }).where('id', '=', session.id).returningAll().executeTakeFirstOrThrow();

        return { ok: true, session: updated, breakStatus: 'ON_BREAK' };
      } else {
        const openBreak = await trx.selectFrom('hr_clock_breaks')
          .selectAll()
          .where('tenant_id', '=', user.tenant_id)
          .where('session_id', '=', session.id)
          .where('end_at', 'is', null)
          .executeTakeFirst();

        let addedMinutes = 0;
        if (openBreak) {
          const breakStart = new Date(openBreak.start_at).getTime();
          addedMinutes = Math.max(1, Math.round((now.getTime() - breakStart) / 60000));
          await trx.updateTable('hr_clock_breaks').set({
            end_at: now,
            duration_minutes: addedMinutes,
          }).where('id', '=', openBreak.id).execute();
        }

        const totalBreak = (session.total_break_minutes || 0) + addedMinutes;

        const updated = await trx.updateTable('hr_clock_sessions').set({
          status: 'ACTIVE',
          total_break_minutes: totalBreak,
          updated_at: now,
        }).where('id', '=', session.id).returningAll().executeTakeFirstOrThrow();

        return { ok: true, session: updated, breakStatus: 'ACTIVE' };
      }
    });
  });

  // Read-only preview of what /clock-in/stop would record right now — the
  // pre-clock-out confirmation dialog's data source (AttendanceStatusBanner
  // and, wherever else a header check-in wraps a clock session, the same
  // confirm step). Mirrors that handler's own worked-minutes and
  // tasks-completed computation exactly, just against `now` instead of a
  // real clock_out_at, and writes nothing.
  fastify.get('/clock-in/preview', async (req, reply) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const session = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
        .orderBy('created_at', 'desc')
        .executeTakeFirst();
      if (!session) return reply.status(400).send({ error: 'No active clock-in session found' });

      const now = new Date();
      let totalBreak = session.total_break_minutes || 0;
      if (session.status === 'ON_BREAK') {
        const openBreak = await trx.selectFrom('hr_clock_breaks').select('start_at')
          .where('tenant_id', '=', user.tenant_id).where('session_id', '=', session.id).where('end_at', 'is', null)
          .executeTakeFirst();
        if (openBreak) totalBreak += Math.max(1, Math.round((now.getTime() - new Date(openBreak.start_at).getTime()) / 60000));
      }
      const workedMins = Math.max(0, Math.round((now.getTime() - new Date(session.clock_in_at).getTime()) / 60000) - totalBreak);

      const finishedTasks = await trx.selectFrom('tasks')
        .select(['id', 'title', 'completed_at'])
        .where('tenant_id', '=', user.tenant_id).where('deleted_at', 'is', null).where('completed', '=', true)
        .where('completed_at', '>=', session.clock_in_at).where('completed_at', '<=', now)
        .where((eb: any) => eb.or([eb('user_id', '=', user.sub), eb('assignee_id', '=', user.sub)]))
        .orderBy('completed_at', 'asc')
        .execute();

      return {
        worked_minutes: workedMins,
        clock_in_at: session.clock_in_at,
        tasks_completed_count: finishedTasks.length,
        tasks_completed: finishedTasks.map(t => ({ id: t.id, title: t.title, completed_at: t.completed_at })),
      };
    });
  });

  fastify.post('/clock-in/stop', async (req, reply) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      await lockEmployeeTime(trx, user.tenant_id, user.sub);
      const session = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('status', 'in', ['ACTIVE', 'ON_BREAK'])
        .orderBy('created_at', 'desc')
        .executeTakeFirst();

      if (!session) {
        return reply.status(400).send({ error: 'No active clock-in session found' });
      }

      const now = new Date();
      let totalBreak = session.total_break_minutes || 0;

      if (session.status === 'ON_BREAK') {
        const openBreak = await trx.selectFrom('hr_clock_breaks')
          .selectAll()
          .where('tenant_id', '=', user.tenant_id)
          .where('session_id', '=', session.id)
          .where('end_at', 'is', null)
          .executeTakeFirst();

        if (openBreak) {
          const breakStart = new Date(openBreak.start_at).getTime();
          const duration = Math.max(1, Math.round((now.getTime() - breakStart) / 60000));
          totalBreak += duration;
          await trx.updateTable('hr_clock_breaks').set({
            end_at: now,
            duration_minutes: duration,
          }).where('id', '=', openBreak.id).execute();
        }
      }

      const startMs = new Date(session.clock_in_at).getTime();
      const grossMs = now.getTime() - startMs;
      const workedMins = grossMs > MAX_SHIFT_MINUTES * 60000 ? null : Math.max(0, Math.round(grossMs / 60000) - totalBreak);

      const completed = await trx.updateTable('hr_clock_sessions').set({
        status: 'COMPLETED',
        clock_out_at: now,
        total_break_minutes: totalBreak,
        worked_minutes: workedMins,
        updated_at: now,
      }).where('id', '=', session.id).returningAll().executeTakeFirstOrThrow();

      const dateStr = session.date;

      // A day can hold several clock-in/out cycles (a real lunch break not
      // taken via the in-session break button, a missed clock-out fixed by
      // clocking in again, simple double-clicks) — hr_attendance used to be
      // set from just *this* session's own clock_out/duration, so completing
      // a second session silently overwrote (not added to) whatever the
      // first one had already recorded, and the admin Attendance dashboard's
      // number stopped tallying with the employee's own real total the
      // moment a day had more than one session. syncAttendanceFromSessions
      // recomputes clock_in (earliest)/clock_out (latest)/worked_minutes
      // (sum) from every session that date, `completed` above included.
      const syncWarnings: string[] = workedMins === null ? ['unknown worked hours; HR correction required'] : [];
      const attendanceSynced = await bestEffortInTransaction(trx, 'clockout_attendance', () =>
        syncAttendanceFromSessions(trx, user.tenant_id, user.sub, dateStr, user.sub));
      if (!attendanceSynced.ok) {
        syncWarnings.push('attendance');
        req.log.error({ err: attendanceSynced.error, sessionId: session.id, userId: user.sub }, 'Clock-out completed but attendance synchronization failed');
      }

      // Close the matching header time entry so the widget flips back to idle.
      const timeEntriesClosed = await bestEffortInTransaction(trx, 'clockout_time_entry', () =>
        closeOpenTimeEntries(trx, user.tenant_id, user.sub, now));
      if (!timeEntriesClosed.ok) {
        syncWarnings.push('time-entry');
        req.log.error({ err: timeEntriesClosed.error, sessionId: session.id, userId: user.sub }, 'Clock-out completed but header time-entry synchronization failed');
      }

      // Clock-out summary — real tasks this person actually finished during
      // the session just closed, not an estimate. Owner or assignee, either
      // one, since both mean "this person did the work".
      let finishedTasks: Array<{ id: string; title: string; completed_at: Date | null }> = [];
      const taskSummary = await bestEffortInTransaction(trx, 'clockout_task_summary', () =>
        trx.selectFrom('tasks')
          .select(['id', 'title', 'completed_at'])
          .where('tenant_id', '=', user.tenant_id)
          .where('deleted_at', 'is', null)
          .where('completed', '=', true)
          .where('completed_at', '>=', session.clock_in_at)
          .where('completed_at', '<=', now)
          .where((eb: any) => eb.or([
            eb('user_id', '=', user.sub),
            eb('assignee_id', '=', user.sub),
          ]))
          .orderBy('completed_at', 'asc')
          .execute());
      if (!taskSummary.ok) {
        syncWarnings.push('task-summary');
        req.log.error({ err: taskSummary.error, sessionId: session.id, userId: user.sub }, 'Clock-out completed but task summary failed');
      } else {
        finishedTasks = taskSummary.value;
      }

      return {
        ok: true,
        session: completed,
        warnings: syncWarnings,
        summary: {
          worked_minutes: workedMins,
          clock_in_at: session.clock_in_at,
          clock_out_at: now,
          tasks_completed_count: finishedTasks.length,
          tasks_completed: finishedTasks.map(t => ({ id: t.id, title: t.title, completed_at: t.completed_at })),
          // Flagged, never blocked or altered — a stray double-click is the
          // person's own record and their own call to fix (a real 90-second
          // errand exists too), so this is a note for the UI, not a rule.
          is_short_shift: workedMins !== null && workedMins < MIN_SHIFT_MINUTES,
          needs_review: workedMins === null,
        },
      };
    });
  });

  fastify.get('/clock-in/weekly', async (req, reply) => {
    const user = req.user;
    const q = req.query as any;

    const targetUserId = q.user_id || user.sub;
    // A user may always read their own timesheet; reading a colleague's
    // requires a manager/HR role. Without this any employee could pull any
    // other user's sessions, breaks and attendance simply by passing ?user_id=.
    if (targetUserId !== user.sub &&
        !['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR'].includes(user.role)) {
      return reply.status(403).send({ error: 'You can only view your own timesheet' });
    }
    const toIso = dateOnly(q.to || isoDate(new Date()));
    const fromIso = dateOnly(q.from || isoDate(new Date(new Date(toIso + 'T12:00:00').getTime() - 6 * 86400000)));
    timesheetRange(fromIso, toIso);

    return withTenant(user.tenant_id, async (trx) => {
      if (targetUserId !== user.sub && !await canReviewTime(trx, user, targetUserId)) return reply.status(403).send({ error: 'You may only access your reporting line or act as an HR administrator.' });
      const userObj = await trx.selectFrom('users')
        .select(['id', 'name', 'email', 'role', 'avatar_url'])
        .where('id', '=', targetUserId)
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();

      const sessions = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId)
        .where('date', '>=', fromIso)
        .where('date', '<=', toIso)
        .orderBy('date', 'desc')
        .execute();

      const sessionIds = sessions.map(s => s.id);
      let breaks: any[] = [];
      if (sessionIds.length > 0) {
        breaks = await trx.selectFrom('hr_clock_breaks')
          .selectAll()
          .where('tenant_id', '=', user.tenant_id)
          .where('session_id', 'in', sessionIds)
          .execute();
      }

      const attendance = await trx.selectFrom('hr_attendance')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId)
        .where('date', '>=', fromIso)
        .where('date', '<=', toIso)
        .execute();

      let workedMinutesTotal = 0;
      sessions.forEach(s => {
        if (s.status === 'COMPLETED') workedMinutesTotal += (s.worked_minutes ?? 0);
      });

      return {
        user: userObj || { id: targetUserId, name: user.name || 'Employee' },
        fromDate: fromIso,
        toDate: toIso,
        ...await plannedTime(trx, user.tenant_id, targetUserId, fromIso, toIso),
        unknownSessionCount: sessions.filter(s => s.status === 'COMPLETED' && s.worked_minutes == null).length,
        workedMinutesTotal,
        sessions,
        breaks,
        attendance,
      };
    });
  });

  fastify.post('/clock-in/manual', async (req, reply) => {
    const user = req.user;
    const body = z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
      clock_in: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'clock_in must be HH:MM'),
      clock_out: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'clock_out must be HH:MM'),
      user_id: z.string().uuid().optional(),
      break_minutes: z.number().int().min(0).max(MAX_SHIFT_MINUTES).optional(),
      project_name: z.string().max(200).optional(),
      session_id: z.string().uuid().optional(),
      correction_reason: z.string().trim().min(10).max(2000).optional(),
      status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE']).optional(),
    }).parse(req.body);

    const targetUserId = body.user_id || user.sub;
    // Same guard as /weekly: a user records their own time freely, but only a
    // manager/HR role may enter time on another user's behalf — otherwise any
    // employee could forge a colleague's attendance by passing user_id.
    if (targetUserId !== user.sub &&
        !['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR'].includes(user.role)) {
      return reply.status(403).send({ error: 'You can only record your own time' });
    }

    return withTenant(user.tenant_id, async (trx) => {
      if (targetUserId !== user.sub && !await canReviewTime(trx, user, targetUserId)) return reply.status(403).send({ error: 'You may only act for your reporting line or as an HR administrator.' });
      if (targetUserId !== user.sub) {
        const target = await trx.selectFrom('users').select('id').where('id', '=', targetUserId).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!target) return reply.status(404).send({ error: 'Employee not found' });
      }
      await lockEmployeeTime(trx, user.tenant_id, targetUserId);
      const dateStr = dateOnly(body.date);
      if (dateStr > isoDate(new Date())) return reply.status(400).send({ error: 'Completed work cannot be recorded in the future.' });
      if (body.status && !ADMIN_LIKE_ROLES.includes(user.role)) return reply.status(403).send({ error: 'Only HR administrators may override attendance status.' });

      const inParts = body.clock_in.split(':');
      const outParts = body.clock_out.split(':');

      // No trailing 'Z': a manual "09:00" is the wall-clock time the user typed,
      // so it must be read in the SAME zone the live clock path uses (start/stop
      // store `new Date()` and derive their HH:mm from now.getHours(), i.e.
      // server-local). A 'Z' here forced UTC, so a manual entry and a live one
      // for the same wall time landed at different instants — the entry drifted
      // by the server's offset on display. A bare date-time is parsed as local.
      const clockInAt = new Date(`${dateStr}T${inParts[0].padStart(2, '0')}:${inParts[1].padStart(2, '0')}:00`);
      const clockOutAt = new Date(`${dateStr}T${outParts[0].padStart(2, '0')}:${outParts[1].padStart(2, '0')}:00`);

      if (clockOutAt < clockInAt) clockOutAt.setDate(clockOutAt.getDate() + 1);
      const grossMins = Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60000);
      const breakMins = body.break_minutes ?? 0;
      if (grossMins <= 0 || grossMins > MAX_SHIFT_MINUTES || breakMins >= grossMins || clockOutAt > new Date()) {
        return reply.status(400).send({ error: 'Enter completed work of at most 12 hours with a break shorter than the session.' });
      }
      const workedMins = computeAttendance(body.clock_in, body.clock_out, { startTime: body.clock_in, endTime: body.clock_out, breakMinutes: breakMins, graceMinutes: 0 }).workedMinutes;

      const previous = body.session_id ? await trx.selectFrom('hr_clock_sessions').selectAll().where('tenant_id', '=', user.tenant_id).where('user_id', '=', targetUserId).where('id', '=', body.session_id).executeTakeFirst() : null;
      if (body.session_id && (!previous || isoDate(previous.date) !== dateStr)) return reply.status(404).send({ error: 'Session not found on this date.' });
      if (previous && (!body.correction_reason || previous.status !== 'COMPLETED' || (!ADMIN_LIKE_ROLES.includes(user.role) && previous.source !== 'MANUAL'))) return reply.status(403).send({ error: 'A completed manual session and correction reason are required; device/web corrections require HR administration.' });
      const finalisedRun = await assertMayCorrect(trx, user, dateStr);
      if (finalisedRun && !previous) requireReason(body.correction_reason);
      const sessionValues = {
        clock_in_at: clockInAt, clock_out_at: clockOutAt, project_name: body.project_name || 'Manual Entry',
        status: 'COMPLETED', total_break_minutes: breakMins, worked_minutes: workedMins, source: 'MANUAL', device_id: null, updated_at: new Date(),
      };
      const session = previous ? await trx.updateTable('hr_clock_sessions').set(sessionValues).where('tenant_id', '=', user.tenant_id).where('id', '=', previous.id).returningAll().executeTakeFirstOrThrow() : await trx.insertInto('hr_clock_sessions').values({
        tenant_id: user.tenant_id,
        user_id: targetUserId,
        date: dateStr,
        clock_in_at: clockInAt,
        clock_out_at: clockOutAt,
        project_name: body.project_name || 'Manual Entry',
        status: 'COMPLETED',
        total_break_minutes: breakMins,
        worked_minutes: workedMins,
        source: 'MANUAL',
      }).returningAll().executeTakeFirstOrThrow();

      // Same fix as /clock-in/stop: a day can already hold a real clocked
      // session (or an earlier manual entry) before this one is added, so
      // hr_attendance has to be recomputed from every session that date —
      // clock_in earliest, clock_out latest, worked_minutes summed — not
      // just overwritten with this one entry's own values, or adding a
      // second entry silently erases the first one from the admin's view.
      await syncAttendanceFromSessions(trx, user.tenant_id, targetUserId, dateStr, user.sub, body.status);
      // The original session is kept in hr_time_corrections (migration 912);
      // an entry added to a period payroll already approved or paid is
      // recorded the same way, so payroll sees it.
      if (previous) {
        await recordTimeCorrection(trx, user, { userId: targetUserId, date: dateStr, recordType: 'SESSION', recordId: session.id, before: previous, after: session, fields: SESSION_CORRECTION_FIELDS, reason: body.correction_reason! });
      } else if (finalisedRun) {
        await recordTimeCorrection(trx, user, { userId: targetUserId, date: dateStr, recordType: 'SESSION', recordId: session.id, before: {}, after: session, fields: SESSION_CORRECTION_FIELDS, reason: requireReason(body.correction_reason) });
      }

      return { ok: true, session };
    });
  });

  // ── Timesheet submission & manager approval ───────────────────

  fastify.get('/clock-in/reconciliation', async (req) => {
    const user = req.user;
    const q = z.object({ from: z.string(), to: z.string() }).parse(req.query);
    const { from, to } = timesheetRange(q.from, q.to);
    return withTenant(user.tenant_id, async trx => {
      const [attendance, header, tasks, shipments, unlinked] = await Promise.all([
        trx.selectFrom('hr_clock_sessions').select(['worked_minutes']).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).where('date', '>=', from).where('date', '<=', to).where('status', '=', 'COMPLETED').execute(),
        trx.selectFrom('hr_time_entries').select([sql<number>`coalesce(sum(duration_minutes), 0)`.as('minutes'), sql<number>`count(*) filter (where duration_minutes is null)`.as('unknown')]).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).where('date', '>=', from).where('date', '<=', to).where('ended_at', 'is not', null).executeTakeFirstOrThrow(),
        trx.selectFrom('task_time_entries').select([sql<number>`coalesce(sum(duration_minutes), 0)`.as('minutes'), sql<number>`count(*) filter (where duration_minutes is null)`.as('unknown')]).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).where('started_at', '>=', new Date(from + 'T00:00:00')).where('started_at', '<', new Date(new Date(to + 'T00:00:00').getTime() + 86400000)).where('ended_at', 'is not', null).executeTakeFirstOrThrow(),
        trx.selectFrom('shipment_time_entries').select(sql<number>`coalesce(sum(hours) * 60, 0)`.as('minutes')).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).where('log_date', '>=', from).where('log_date', '<=', to).executeTakeFirstOrThrow(),
        trx.selectFrom('shipment_time_entries').select(sql<number>`count(*)`.as('count')).where('tenant_id', '=', user.tenant_id).where('user_id', 'is', null).where('log_date', '>=', from).where('log_date', '<=', to).executeTakeFirstOrThrow(),
      ]);
      const attendanceMinutes = attendance.reduce((n, s) => n + (s.worked_minutes ?? 0), 0);
      const result: HrTimeReconciliation = {
        from, to, attendance_minutes: attendanceMinutes,
        unknown_attendance_sessions: attendance.filter(s => s.worked_minutes == null).length,
        header_minutes: Number(header.minutes), unknown_header_entries: Number(header.unknown), task_minutes: Number(tasks.minutes), unknown_task_entries: Number(tasks.unknown), shipment_minutes: Number(shipments.minutes),
        unlinked_shipment_entries: Number(unlinked.count),
        allocation_exceeds_attendance: Math.max(Number(header.minutes), Number(tasks.minutes), Number(shipments.minutes)) > attendanceMinutes,
      };
      return result;
    });
  });

  fastify.post('/clock-in/timesheet/approvals/:id/reopen',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
      const user = req.user;
      const { id } = req.params as { id: string };
      const { reason } = z.object({ reason: z.string().trim().min(10).max(2000) }).parse(req.body);
      const out = await withTenant(user.tenant_id, async trx => {
        const row = await trx.selectFrom('hr_timesheet_approvals').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', id).executeTakeFirst();
        if (!row) return reply.status(404).send({ error: 'Submission not found' });
        if (row.user_id === user.sub) return reply.status(403).send({ error: 'You cannot reopen your own approved timesheet.' });
        await lockEmployeeTime(trx, user.tenant_id, row.user_id);
        const updated = await trx.updateTable('hr_timesheet_approvals').set({ status: 'REJECTED', note: `Reopened for correction: ${reason}`, reviewed_by: user.sub, reviewed_at: new Date(), updated_at: new Date() })
          .where('tenant_id', '=', user.tenant_id).where('id', '=', id).where('status', '=', 'APPROVED').returningAll().executeTakeFirst();
        if (!updated) return reply.status(409).send({ error: 'Only approved timesheets may be reopened.' });
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: user.tenant_id, userId: row.user_id, app: 'nexushr', type: 'warning',
          title: 'Timesheet reopened for correction',
          message: `${isoDate(row.period_start)} – ${isoDate(row.period_end)}: ${reason}`,
          link: '/nexushr/clock-in', entityType: 'timesheet_approval', entityId: row.id,
        });
        await trx.insertInto('hr_activity_log').values({ tenant_id: user.tenant_id, user_id: user.sub, action: 'timesheet.reopened', module: 'HR', metadata: { reason, previous: row } }).execute();
        return { ok: true, approval: updated };
      });
      if ((out as { ok?: boolean })?.ok) await captureAfter(user.tenant_id, 'timesheet reopen', trx => PeopleAdapter.timesheet(trx, user.tenant_id, id), req.log);
      return out;
    });

  // An employee submits a week (or any date range) for review. Worked minutes
  // are snapshotted now so a later session edit can't change what was approved.
  fastify.post('/clock-in/timesheet/submit', async (req, reply) => {
    const user = req.user;
    const body = z.object({
      period_start: z.string(),
      period_end: z.string(),
      user_id: z.string().uuid().optional(),
    }).parse(req.body);
    const targetUserId = body.user_id || user.sub;
    if (targetUserId !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
      return reply.status(403).send({ error: 'You can only submit your own timesheet' });
    }
    const periodStart = dateOnly(body.period_start);
    const periodEnd = dateOnly(body.period_end);
    timesheetRange(periodStart, periodEnd);
    // The current week may go in from its Friday, so people who don't work
    // weekends can submit before they leave. It can't be approved until it
    // has ended (see the review route), and any time recorded after the
    // submission makes approval refuse until it is resubmitted.
    const todayStr = isoDate(new Date());
    if (periodEnd > todayStr && Date.parse(periodEnd) - Date.parse(todayStr) > 2 * 86400000) {
      return reply.status(400).send({ error: 'This week can be submitted from Friday.' });
    }

    return withTenant(user.tenant_id, async (trx) => {
      if (targetUserId !== user.sub && !await canReviewTime(trx, user, targetUserId)) return reply.status(403).send({ error: 'You may only act for your reporting line or as an HR administrator.' });
      await lockEmployeeTime(trx, user.tenant_id, targetUserId);
      await assertOwnedRef(trx, 'users', targetUserId, user.tenant_id, 'Employee');
      const unresolved = await trx.selectFrom('hr_clock_sessions').select('id')
        .where('tenant_id', '=', user.tenant_id).where('user_id', '=', targetUserId)
        .where('date', '>=', periodStart).where('date', '<=', periodEnd)
        .where(eb => eb.or([eb('status', 'in', ['ACTIVE', 'ON_BREAK']), eb.and([eb('status', '=', 'COMPLETED'), eb('worked_minutes', 'is', null)])])).executeTakeFirst();
      if (unresolved) return reply.status(409).send({ error: 'Resolve running or unknown sessions before submitting this period.' });
      const overlapping = await trx.selectFrom('hr_timesheet_approvals').select('id')
        .where('tenant_id', '=', user.tenant_id).where('user_id', '=', targetUserId)
        .where('period_start', '<=', periodEnd).where('period_end', '>=', periodStart)
        .where('period_start', '!=', periodStart).where('status', 'in', ['SUBMITTED', 'APPROVED']).executeTakeFirst();
      if (overlapping) return reply.status(409).send({ error: 'This overlaps an existing submitted or approved period.' });
      const sessions = await trx.selectFrom('hr_clock_sessions')
        .select(['worked_minutes'])
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId)
        .where('date', '>=', periodStart)
        .where('date', '<=', periodEnd)
        .where('status', '=', 'COMPLETED')
        .execute();
      const totalWorked = sessions.reduce((s, r) => s + (r.worked_minutes || 0), 0);
      // An empty sheet gives a reviewer nothing to check and only clutters
      // their queue ("0.0h · 0 sessions").
      if (sessions.length === 0) return reply.status(400).send({ error: 'There are no completed sessions in this period to submit.' });

      const existing = await trx.selectFrom('hr_timesheet_approvals')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId)
        .where('period_start', '=', periodStart)
        .executeTakeFirst();

      const notifySubmission = async (approvalId: string) => {
      // Notify the direct line manager so the submission appears in their
      // queue immediately, without waiting for them to check the list.
      const tsManager = await resolveDirectManager(trx, user.tenant_id, targetUserId);
      if (tsManager?.user_id) {
        const submitterName = await trx.selectFrom('users').select('name')
          .where('id', '=', targetUserId).where('tenant_id', '=', user.tenant_id).executeTakeFirst().then(u => u?.name ?? 'A team member');
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: user.tenant_id, userId: tsManager.user_id,
          app: 'nexushr', type: 'task',
          title: 'Timesheet submitted for review',
          message: `${submitterName} submitted their timesheet for ${periodStart} – ${periodEnd}`,
          link: `/nexushr/clock-in?pending=1`,
          entityType: 'timesheet_approval', entityId: approvalId,
        });
      }

      };

      if (existing && existing.status === 'APPROVED') {
        return reply.status(409).send({ error: 'This period is already approved and cannot be resubmitted.' });
      }

      if (existing) {
        const updated = await trx.updateTable('hr_timesheet_approvals').set({
          period_end: periodEnd,
          status: 'SUBMITTED',
          total_worked_minutes: totalWorked,
          session_count: sessions.length,
          submitted_at: new Date(),
          reviewed_by: null,
          reviewed_at: null,
          note: null,
          updated_at: new Date(),
        }).where('id', '=', existing.id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
        await notifySubmission(updated.id);
        return { ok: true, approval: updated };
      }

      const created = await trx.insertInto('hr_timesheet_approvals').values({
        tenant_id: user.tenant_id,
        user_id: targetUserId,
        period_start: periodStart,
        period_end: periodEnd,
        status: 'SUBMITTED',
        total_worked_minutes: totalWorked,
        session_count: sessions.length,
      }).returningAll().executeTakeFirstOrThrow();

      await notifySubmission(created.id);

      return { ok: true, approval: created };
    });
  });

  // Current status for a user's period (for the badge on the timesheet page).
  fastify.get('/clock-in/timesheet/status', async (req, reply) => {
    const user = req.user;
    const q = req.query as any;
    const targetUserId = q.user_id || user.sub;
    if (targetUserId !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
      return reply.status(403).send({ error: 'You can only view your own timesheet status' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      if (targetUserId !== user.sub && !await canReviewTime(trx, user, targetUserId)) return reply.status(403).send({ error: 'You may only access your reporting line or act as an HR administrator.' });
      let query = trx.selectFrom('hr_timesheet_approvals')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId);
      // The page shows a rolling window ("last 7 days"), so its start date
      // moves every day. Matched on an exact start, yesterday's submission
      // vanished from the badge today while /submit still refused the new
      // window as overlapping it. With period_end, report the submission that
      // actually covers the window — the same overlap rule /submit applies.
      if (q.period_start && q.period_end) {
        query = query.where('period_start', '<=', isoDate(q.period_end)).where('period_end', '>=', isoDate(q.period_start));
      } else if (q.period_start) {
        query = query.where('period_start', '=', isoDate(q.period_start));
      }
      const row = await query.orderBy('period_start', 'desc').executeTakeFirst();
      return { approval: row || null };
    });
  });

  // Manager queue: every submission for the tenant, newest first.
  // ?my_reports_only=true filters to the direct reports of the calling user
  // (from the org chart), so a line manager sees only their own team's queue.
  fastify.get('/clock-in/timesheet/approvals',
    { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') },
    async (req) => {
      const user = req.user;
      const q = req.query as any;
      return withTenant(user.tenant_id, async (trx) => {
        const { resolveDirectReports } = await import('../services/org-chart.service.js');
        let reportUserIds: string[] | null = null;
        if (!ADMIN_LIKE_ROLES.includes(user.role) || q.my_reports_only === 'true' || q.my_reports_only === '1') {
          reportUserIds = await resolveDirectReports(trx, user.tenant_id, user.sub);
          if (reportUserIds.length === 0) return [];
        }

        let query = trx.selectFrom('hr_timesheet_approvals as a')
          .innerJoin('users as u', 'u.id', 'a.user_id')
          .leftJoin('users as r', 'r.id', 'a.reviewed_by')
          .select([
            'a.id', 'a.user_id', 'a.period_start', 'a.period_end', 'a.status',
            'a.total_worked_minutes', 'a.session_count', 'a.submitted_at',
            'a.reviewed_at', 'a.note',
            'u.name as employee_name', 'u.avatar_url as employee_avatar',
            'r.name as reviewed_by_name',
          ])
          .where('a.tenant_id', '=', user.tenant_id);
        if (q.status) query = query.where('a.status', '=', q.status);
        if (reportUserIds) query = query.where('a.user_id', 'in', reportUserIds);
        return query.orderBy('a.submitted_at', 'desc').limit(200).execute();
      });
    });

  // Withdraw your own pending submission. Reviewing your own sheet is refused
  // below, so without this a submission made by mistake could only be cleared
  // by someone else — and in a workspace with a single administrator, by
  // nobody. Only SUBMITTED rows: an approved or rejected sheet is a decision
  // someone made and stays on record.
  fastify.delete('/clock-in/timesheet/approvals/:id', async (req, reply) => {
    const user = req.user;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('hr_timesheet_approvals').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!row || row.user_id !== user.sub) return reply.status(404).send({ error: 'Submission not found' });
      await lockEmployeeTime(trx, user.tenant_id, user.sub);
      const removed = await trx.deleteFrom('hr_timesheet_approvals')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub)
        .where('status', '=', 'SUBMITTED').returning('id').executeTakeFirst();
      if (!removed) return reply.status(409).send({ error: 'Only a timesheet that is still awaiting review can be withdrawn.' });
      await trx.insertInto('hr_activity_log').values({ tenant_id: user.tenant_id, user_id: user.sub, action: 'timesheet.withdrawn', module: 'HR', metadata: { withdrawn: row } }).execute();
      return { ok: true };
    });
  });

  // Approve or reject a submission.
  fastify.patch('/clock-in/timesheet/approvals/:id',
    { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') },
    async (req, reply) => {
      const user = req.user;
      const { id } = req.params as any;
      const body = z.object({
        action: z.enum(['approve', 'reject']),
        note: z.string().max(2000).optional(),
      }).parse(req.body);
      const action = body.action;
      const out = await withTenant(user.tenant_id, async (trx) => {
        const row = await trx.selectFrom('hr_timesheet_approvals').selectAll()
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
          .executeTakeFirst();
        if (!row) return reply.status(404).send({ error: 'Submission not found' });

        // A manager cannot rubber-stamp their own timesheet.
        if (row.user_id === user.sub) {
          return reply.status(403).send({ error: 'You cannot review your own timesheet.' });
        }

        if (!await canReviewTime(trx, user, row.user_id)) return reply.status(403).send({ error: 'You may only review your reporting line or act as an HR administrator.' });
        await lockEmployeeTime(trx, user.tenant_id, row.user_id);
        const current = await trx.selectFrom('hr_timesheet_approvals').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
        if (current.status !== 'SUBMITTED') return reply.status(409).send({ error: 'Only submitted timesheets can be reviewed.' });
        if (action === 'approve' && isoDate(current.period_end) > isoDate(new Date())) {
          // Submitted early (from Friday). Approving locks the whole period,
          // which would block any weekend clock-in, so wait for it to end.
          return reply.status(409).send({ error: `This week runs until ${isoDate(current.period_end)}. Approve it once it has ended, so any time still to be recorded is included.` });
        }
        if (action === 'approve') {
          const sessions = await trx.selectFrom('hr_clock_sessions').select(['status', 'worked_minutes'])
            .where('tenant_id', '=', user.tenant_id).where('user_id', '=', row.user_id)
            .where('date', '>=', isoDate(current.period_start)).where('date', '<=', isoDate(current.period_end)).where('status', '!=', 'CANCELLED').execute();
          if (sessions.some(s => s.status !== 'COMPLETED' || s.worked_minutes == null) || sessions.length !== current.session_count || sessions.reduce((n, s) => n + (s.worked_minutes ?? 0), 0) !== current.total_worked_minutes) {
            return reply.status(409).send({ error: 'Recorded time changed or needs correction. Reject this submission and ask the employee to resubmit.' });
          }
        }
        const updated = await trx.updateTable('hr_timesheet_approvals').set({
          status: action === 'approve' ? 'APPROVED' : 'REJECTED',
          reviewed_by: user.sub,
          reviewed_at: new Date(),
          note: body.note || null,
          updated_at: new Date(),
        }).where('id', '=', id).where('tenant_id', '=', user.tenant_id)
          .returningAll().executeTakeFirstOrThrow();
        // The employee was never told the outcome — only the manager heard
        // about the submission.
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: user.tenant_id, userId: row.user_id, app: 'nexushr',
          type: action === 'approve' ? 'success' : 'warning',
          title: action === 'approve' ? 'Timesheet approved' : 'Timesheet sent back',
          message: `${isoDate(updated.period_start)} – ${isoDate(updated.period_end)}${action === 'reject' && body.note ? `: ${body.note}` : ''}`,
          link: '/nexushr/clock-in', entityType: 'timesheet_approval', entityId: updated.id,
        });
        return { ok: true, approval: updated };
      });
      if ((out as { ok?: boolean })?.ok) await captureAfter(user.tenant_id, 'timesheet review', trx => PeopleAdapter.timesheet(trx, user.tenant_id, id), req.log);
      return out;
    });

  // CSV export of a user's clocked sessions over a range (own, or a manager's).
  fastify.get('/clock-in/timesheet/export', async (req, reply) => {
    const user = req.user;
    const q = req.query as any;
    const targetUserId = q.user_id || user.sub;
    if (targetUserId !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
      return reply.status(403).send({ error: 'You can only export your own timesheet' });
    }
    const toIso = dateOnly(q.to || isoDate(new Date()));
    const fromIso = dateOnly(q.from || isoDate(new Date(new Date(toIso + 'T12:00:00').getTime() - 6 * 86400000)));
    timesheetRange(fromIso, toIso);

    return withTenant(user.tenant_id, async (trx) => {
      if (targetUserId !== user.sub && !await canReviewTime(trx, user, targetUserId)) return reply.status(403).send({ error: 'You may only access your reporting line or act as an HR administrator.' });
      const sessions = await trx.selectFrom('hr_clock_sessions')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', targetUserId)
        .where('date', '>=', fromIso)
        .where('date', '<=', toIso)
        .orderBy('date', 'asc')
        .orderBy('clock_in_at', 'asc')
        .execute();

      const header = ['Date', 'Clock in', 'Clock out', 'Break (min)', 'Worked (min)', 'Worked (h)', 'Project', 'Status'];
      const lines = [header.map(csvCell).join(',')];
      for (const s of sessions) {
        lines.push([
          isoDate(s.date),
          s.clock_in_at ? hhmm(new Date(s.clock_in_at)) : '',
          s.clock_out_at ? hhmm(new Date(s.clock_out_at)) : '',
          s.total_break_minutes ?? 0,
          s.worked_minutes ?? '',
          s.worked_minutes != null ? (s.worked_minutes / 60).toFixed(2) : '',
          s.project_name ?? '',
          s.status,
        ].map(csvCell).join(','));
      }
      const totalWorked = sessions.reduce((sum, s) => sum + (s.worked_minutes ?? 0), 0);
      lines.push(['Total', '', '', '', totalWorked, (totalWorked / 60).toFixed(2), '', ''].map(csvCell).join(','));

      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="timesheet_${fromIso}_${toIso}.csv"`);
      return lines.join('\n');
    });
  });

  // ── Leaves ────────────────────────────────────────────────────

  fastify.get('/leaves', async (req) => {
    const user = req.user;
    const q = req.query as any;
    // Omitting user_id used to return every employee's leave requests —
    // including the free-text `reason`, often medical/personal — to any
    // authenticated tenant member. A non-privileged caller is now locked to
    // their own records regardless of what user_id they pass.
    if (!HR_VIEWER_ROLES.includes(user.role)) q.user_id = user.sub;
    return withTenant(user.tenant_id, async (trx) => {
      let query = trx.selectFrom('hr_leaves as l')
        .innerJoin('users as u', 'u.id', 'l.user_id')
        .leftJoin('users as a', 'a.id', 'l.approved_by')
        // Left, not inner: rows created before the entitlement ledger have no
        // leave_type_id, and an inner join would silently hide every one of them.
        .leftJoin('hr_leave_types as t', 't.id', 'l.leave_type_id')
        .select([
          'l.id', 'l.user_id', 'l.type', 'l.from_date', 'l.to_date',
          'l.days', 'l.reason', 'l.status', 'l.approved_at', 'l.created_at',
          'l.full_pay_days', 'l.reduced_pay_days',
          'u.name as employee_name',
          'a.name as approved_by_name',
          // The code the balance is keyed on. `type` is free text and cannot
          // be matched to an entitlement.
          't.code as type_code',
          't.name as type_name',
        ])
        .where('l.tenant_id', '=', user.tenant_id);
      if (q.status)  query = query.where('l.status', '=', q.status);
      if (q.user_id) query = query.where('l.user_id', '=', q.user_id);
      return query.orderBy('l.created_at', 'desc').execute();
    });
  });

  // At-a-glance leave figures for the LeavesPage header (defaults to this year).
  fastify.get('/leaves/summary', async (req) => {
    const user = req.user;
    const q = req.query as any;
    const year = Number(q.year) || new Date().getFullYear();
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const today = isoDate(new Date());

    return withTenant(user.tenant_id, async (trx) => {
      // Pending is the approver's queue — counted across all time, not the year.
      const pending = await trx.selectFrom('hr_leaves')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '=', 'PENDING')
        .executeTakeFirst();

      // Approved leaves overlapping this year → count + days taken.
      const approved = await trx.selectFrom('hr_leaves')
        .select(['days'])
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '=', 'APPROVED')
        .where('from_date', '<=', to)
        .where('to_date', '>=', from)
        .execute();
      const daysTaken = approved.reduce((s, r) => s + Number(r.days || 0), 0);

      // Distinct people whose approved leave covers today.
      const onLeave = await trx.selectFrom('hr_leaves')
        .select('user_id')
        .distinct()
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '=', 'APPROVED')
        .where('from_date', '<=', today)
        .where('to_date', '>=', today)
        .execute();

      return {
        year,
        pending_count: Number(pending?.n || 0),
        approved_count: approved.length,
        on_leave_today: onLeave.length,
        days_taken_ytd: daysTaken,
      };
    });
  });

  fastify.post('/leaves', async (req, reply) => {
    const user = req.user;
    // hr_leaves.type is NOT NULL — previously unvalidated, an omitted type
    // would have failed with a raw DB constraint error instead of a clean 400.
    const body = z.object({
      from_date: z.string(),
      to_date: z.string(),
      user_id: z.string().uuid().optional(),
      leave_type_id: z.string().uuid().optional(),
      type: z.string().trim().min(1).max(50),
      reason: z.string().max(2000).optional(),
    }).parse(req.body);
    const from = isoDate(body.from_date), to = isoDate(body.to_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return reply.status(400).send({ error: 'from_date and to_date are required, as YYYY-MM-DD' });
    }
    if (to < from) return reply.status(400).send({ error: 'The end of the leave cannot be before its start' });

    // The day count is computed here rather than taken from the request.
    // It used to be whatever the client sent, so a request spanning Easter
    // consumed five days of somebody's entitlement when two were public
    // holidays and one was a Sunday. The employee pays for that arithmetic,
    // so the server does it.
    const closed = await HolidaysService.nonWorkingDates(user.tenant_id, from, to);
    const { days, excluded } = workingDaysBetween(from, to, closed);

    if (days === 0) {
      return reply.status(400).send({
        error: 'That range contains no working days — nothing would be deducted.',
        excluded,
      });
    }

    const subjectId = body.user_id || user.sub;

    // Reject a range that overlaps a leave request this person already has
    // pending or approved. The entitlement ledger below stops someone taking
    // more days than they have, but nothing stopped the exact same days being
    // claimed twice over — two independently-valid-looking requests for
    // "Jan 5-10" and "Jan 8-15" could both be approved, leaving the person
    // simultaneously "on leave" under two different rows for the overlap.
    // Rejected/cancelled requests don't hold the dates, so they're excluded.
    const overlapping = await withTenant(user.tenant_id, trx =>
      trx.selectFrom('hr_leaves')
        .select(['id', 'from_date', 'to_date', 'status'])
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', subjectId)
        .where('status', 'in', ['PENDING', 'APPROVED'])
        .where('from_date', '<=', to)
        .where('to_date', '>=', from)
        .executeTakeFirst());
    if (overlapping) {
      return reply.status(409).send({
        error: `This overlaps an existing ${overlapping.status.toLowerCase()} leave request (${isoDate(overlapping.from_date)} to ${isoDate(overlapping.to_date)}).`,
        code: 'LEAVE_OVERLAP',
      });
    }

    // Resolve the leave type, and refuse if there is not enough left.
    //
    // This is the whole point of the entitlement ledger. Until now an approver
    // was deciding on an unknown quantity of an unknown allowance, and nothing
    // stopped a person taking forty days of a twenty-eight day entitlement.
    // Checked before the insert, because a request written and then rejected
    // would still be sitting in the table.
    let leaveTypeId: string | null = null;
    let payDays: { full: number; reduced: number } | null = null;

    const type = await withTenant(user.tenant_id, trx => body.leave_type_id
      ? trx.selectFrom('hr_leave_types').selectAll()
          .where('id', '=', String(body.leave_type_id)).where('tenant_id', '=', user.tenant_id).executeTakeFirst()
      : trx.selectFrom('hr_leave_types').selectAll()
          .where('tenant_id', '=', user.tenant_id).where('code', '=', String(body.type ?? '').toUpperCase())
          .executeTakeFirst());

    if (type) {
      leaveTypeId = type.id;
      const check = await checkLeaveRequest(user.tenant_id, subjectId, type.id, days);
      if (!check.ok) {
        return reply.status(409).send({
          error: check.reason,
          balance: check.balance,
          requested_days: days,
          excluded_days: excluded,
        });
      }
      // Sick leave is not paid at one rate. Split now, so payroll pays what is
      // owed rather than treating every approved day as a full day's wage.
      payDays = splitPayDays(days, check.balance?.taken ?? 0,
        type.full_pay_days === null || type.full_pay_days === undefined ? null : Number(type.full_pay_days));
    }

    const result = await withTenant(user.tenant_id, async (trx) => {
      // Same race as the balance check below, for the overlap check above:
      // two concurrent submissions for the same person could both read "no
      // overlap yet" and both insert. Locked on (tenant, person) alone —
      // independent of leave type, since two DIFFERENT leave types for the
      // same person on the same days still overlap on the calendar.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${user.tenant_id}), hashtext(${subjectId + ':overlap'}))`.execute(trx);
      const stillOverlapping = await trx.selectFrom('hr_leaves')
        .select(['id', 'from_date', 'to_date', 'status'])
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', subjectId)
        .where('status', 'in', ['PENDING', 'APPROVED'])
        .where('from_date', '<=', to)
        .where('to_date', '>=', from)
        .executeTakeFirst();
      if (stillOverlapping) {
        return {
          ok: false as const,
          reason: `This overlaps an existing ${stillOverlapping.status.toLowerCase()} leave request (${isoDate(stillOverlapping.from_date)} to ${isoDate(stillOverlapping.to_date)}).`,
          balance: undefined,
          code: 'LEAVE_OVERLAP' as const,
        };
      }

      if (leaveTypeId) {
        // The check above ran in its own, already-closed transaction — a
        // second request for the same person/leave-type submitted in the
        // gap between that check and this insert could read the exact same
        // "balance sufficient" answer and also proceed, together exceeding
        // the entitlement. The advisory lock (transaction-scoped, released
        // automatically at commit/rollback) serializes concurrent requests
        // for the same (tenant, person, leave type) so the second one to
        // reach here blocks until the first commits, then re-checks against
        // a balance that now reflects the first request's inserted row.
        await sql`SELECT pg_advisory_xact_lock(hashtext(${user.tenant_id}), hashtext(${subjectId + ':' + leaveTypeId}))`.execute(trx);
        const recheck = await checkRequestInTx(trx, user.tenant_id, subjectId, leaveTypeId, days);
        if (!recheck.ok) {
          // A tagged return rather than a thrown Error, so the response
          // shape (error/balance/requested_days/excluded_days) matches the
          // pre-check's 409 exactly — Fastify's default error handler does
          // not serialize custom properties on a thrown Error.
          return { ok: false as const, reason: recheck.reason, balance: recheck.balance, code: undefined };
        }
      }
      const row = await trx.insertInto('hr_leaves').values({
        tenant_id: user.tenant_id,
        user_id: subjectId,
        type: body.type,
        leave_type_id: leaveTypeId,
        from_date: from,
        to_date: to,
        days,
        full_pay_days: payDays ? String(payDays.full) : null,
        reduced_pay_days: payDays ? String(payDays.reduced) : null,
        reason: body.reason || null,
      }).returningAll().executeTakeFirstOrThrow();

      // Until now NexusHR emitted nothing, so no other app could react to
      // anything that happened in HR. Operations needs to know a clearing
      // officer will be away before it assigns them next week's consignments.
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'hr.leave_requested', sourceApp: 'nexushr', entityType: 'leave', entityId: row.id, actorId: user.sub,
        payload: { userId: row.user_id, leaveType: row.type, fromDate: isoDate(row.from_date),
                   toDate: isoDate(row.to_date), days: Number(row.days) },
      }).catch(err => console.error('[HR] leave_requested emit failed:', err?.message));

      // Notify the direct line manager (org chart parent) so the request lands
      // in their queue without them having to poll the approvals list. Falls
      // through silently if the employee has no manager on the chart.
      const manager = await resolveDirectManager(trx, user.tenant_id, subjectId);
      if (manager?.user_id) {
        const requesterName = await trx.selectFrom('users').select('name')
          .where('id', '=', subjectId).executeTakeFirst().then(u => u?.name ?? 'A team member');
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: user.tenant_id, userId: manager.user_id,
          app: 'nexushr', type: 'task',
          title: 'Leave request awaiting approval',
          message: `${requesterName} requested ${Number(row.days)} day(s) of ${row.type.toLowerCase().replace(/_/g, ' ')} leave (${isoDate(row.from_date)} – ${isoDate(row.to_date)})`,
          link: `/nexushr/leaves`,
          entityType: 'leave', entityId: row.id,
        });
      }

      // The days that were not counted, and why. A request for "20th to 24th"
      // coming back as 3 days needs to say which two were free, or it reads as
      // a mistake.
      return { ok: true as const, ...row, excluded_days: excluded };
    });

    if (!result.ok) {
      return reply.status(409).send({
        error: result.reason,
        balance: result.balance,
        requested_days: days,
        excluded_days: excluded,
        code: result.code,
      });
    }

    // Computed after the transaction commits, not inside it. computeBalances
    // reads through `db` rather than the open transaction, so calling it from
    // within withTenant returned the balance as it was *before* this request
    // was inserted — the new days were invisible and the figure looked
    // unchanged. Caught by asserting the pending total moved.
    const balanceAfter = leaveTypeId
      ? (await computeLeaveBalances(user.tenant_id, subjectId)).find(b => b.leave_type_id === leaveTypeId)
      : undefined;
    await captureAfter(user.tenant_id, 'leave request', trx => PeopleAdapter.leave(trx, user.tenant_id, result.id), req.log);
    return { ...result, balance_after: balanceAfter };
  });

  fastify.patch('/leaves/:id/status', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SENIOR') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) }).parse(req.body);
    const out = await withTenant(user.tenant_id, async (trx) => {
      // Any status could move to any other — a rejected request re-approved,
      // an approved one sent back to pending — and every move to APPROVED
      // re-emitted hr.leave_approved, so downstream automations fired again
      // each time. A decision is now final except cancelling an approved leave.
      const existing = await trx.selectFrom('hr_leaves').select(['status', 'user_id'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) throw Object.assign(new Error('Leave request not found'), { statusCode: 404 });
      if (existing.status === body.status) {
        return trx.selectFrom('hr_leaves').selectAll().where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirstOrThrow();
      }
      const NEXT: Record<string, string[]> = { PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'], APPROVED: ['CANCELLED'], REJECTED: [], CANCELLED: [] };
      if (!(NEXT[existing.status] ?? NEXT.PENDING).includes(body.status)) {
        throw Object.assign(new Error(`A ${String(existing.status).toLowerCase()} leave request can't be changed to ${body.status.toLowerCase()}.`), { statusCode: 409 });
      }
      if (body.status === 'APPROVED' && existing.user_id === user.sub && !['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'].includes(user.role)) {
        throw Object.assign(new Error("You can't approve your own leave request — ask another manager."), { statusCode: 403 });
      }
      const updated = await trx.updateTable('hr_leaves').set({
        status: body.status,
        approved_by: body.status === 'APPROVED' ? user.sub : null,
        approved_at: body.status === 'APPROVED' ? new Date() : null,
        updated_at: new Date(),
      }).where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Leave request not found'), { statusCode: 404 });
      await logActivity(trx, user.tenant_id, user.sub, `${body.status === 'APPROVED' ? 'Approved' : body.status === 'REJECTED' ? 'Rejected' : 'Updated'} leave request (${updated.type})`);

      // Only the settled outcomes are events; an intermediate status change is
      // not something another app should act on.
      //
      // Two explicit calls rather than one with a ternary type: scripts/
      // check-triggers.ts reads the literal `type:` out of each emit block to
      // prove every registered trigger has a real emitter, and a computed type
      // is invisible to it. Keeping the literal visible keeps the guard honest.
      // The payload is written out in full at each call rather than shared via
      // a variable, because the same check also reads the payload KEYS from the
      // block to prove Studio's field picker won't offer a field that is always
      // empty. A variable reference hides them.
      const fromDate = isoDate(updated.from_date);
      const toDate = isoDate(updated.to_date);
      if (body.status === 'APPROVED') {
        await emitDomainEvent(trx, user.tenant_id, {
          type: 'hr.leave_approved', sourceApp: 'nexushr', entityType: 'leave', entityId: updated.id, actorId: user.sub,
          payload: {
            userId: updated.user_id, leaveType: updated.type, fromDate, toDate,
            days: Number(updated.days), decidedBy: user.sub,
          },
        }).catch(err => console.error('[HR] leave_approved emit failed:', err?.message));
      } else if (body.status === 'REJECTED') {
        await emitDomainEvent(trx, user.tenant_id, {
          type: 'hr.leave_rejected', sourceApp: 'nexushr', entityType: 'leave', entityId: updated.id, actorId: user.sub,
          payload: {
            userId: updated.user_id, leaveType: updated.type, fromDate, toDate,
            days: Number(updated.days), decidedBy: user.sub,
          },
        }).catch(err => console.error('[HR] leave_rejected emit failed:', err?.message));
      }
      return updated;
    });
    await captureAfter(user.tenant_id, 'leave decision', trx => PeopleAdapter.leave(trx, user.tenant_id, id, { actorId: user.sub }), req.log);
    return out;
  });

  // ── Payroll ───────────────────────────────────────────────────

  // Legacy payroll table — dead in the current UI (PayrollPage reads
  // /v1/payroll/runs, the real tax-engine, not this) but still live and
  // reachable on the API surface, and until now readable by anyone
  // authenticated in the tenant: every employee's basic_pay/allowances/
  // deductions in one call, with no role check at all.
  // hr_payroll is the legacy, effectively abandoned payroll table (one
  // stale row platform-wide, confirmed live) — real payroll has run through
  // payroll_runs/payroll_payslips for a while (the real statutory engine:
  // PAYE/NSSF/NHIF/WCF/SDL against real bands, with GL posting on mark-paid
  // — see payroll.routes.ts's POST /runs/:id/mark-paid). Nothing in the
  // frontend has called these three routes since PayrollPage/MyPayslipsPage
  // were rewired onto /v1/payroll/* (see HRM.tsx's own comment on that).
  // Kept as 410s, not silently removed, so a stale client or script is told
  // where the real thing is rather than getting a bare 404 — same shape as
  // nexushr.routes.ts's own POST /payroll/run before it.
  const PAYROLL_GONE = async (_req: any, reply: any) =>
    reply.status(410).send({
      error: 'This payroll path is retired — it read/wrote a table nothing posts to the general ledger from. Use /v1/payroll/runs.',
    });
  fastify.get('/payroll', PAYROLL_GONE);
  fastify.post('/payroll', PAYROLL_GONE);
  fastify.patch('/payroll/:id', PAYROLL_GONE);

  // ── Recruitment: job openings & candidate pipeline ────────────

  // Local role sets for the whole recruitment section below (migration 399
  // restructure). MGMT mirrors the frontend's MGMT_ROLES; APPROVER_ROLES
  // drops MANAGER — approving a requisition or offer is a step above
  // submitting one, same split PATCH /staff/:id already draws between
  // MANAGER and admin-tier roles for pay.
  const MGMT = ['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN'] as const;
  const APPROVER_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] as const;
  // Same role enum POST /invitations already requires a human to choose —
  // never auto-derived from the job opening's free-text title/department,
  // which has no reliable mapping onto a real system role.
  const HIRE_ROLES = ['ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'TENANT_ADMIN', 'OFFICER'] as const;

  /**
   * Invites a hired person as a real staff account — shared by both places a
   * hire actually happens: PATCH /recruitment/applications/:id (stage set to
   * HIRED directly) and POST /recruitment/offers/:id/accept. Deduplicated on
   * email: an existing PENDING invite or an active account for the same
   * address means onboarding is already underway, so this is a no-op rather
   * than a second invite.
   */
  async function inviteHiredPerson(
    trx: any, tenantId: string, actorId: string,
    candidateId: string, candidateName: string, candidateEmail: string, role: string,
  ): Promise<void> {
    const alreadyInvited = await trx.selectFrom('hr_invitations').select('id')
      .where('tenant_id', '=', tenantId).where('email', '=', candidateEmail).where('status', '=', 'PENDING')
      .executeTakeFirst();
    const alreadyStaff = await trx.selectFrom('users').select('id')
      .where('tenant_id', '=', tenantId).where('email', '=', candidateEmail)
      .executeTakeFirst();
    if (alreadyInvited || alreadyStaff) return;

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invite = await trx.insertInto('hr_invitations').values({
      tenant_id: tenantId, email: candidateEmail, role,
      token, invited_by: actorId, expires_at: expiresAt,
    }).returningAll().executeTakeFirstOrThrow();

    const acceptUrl = `${env.OPS_BOARD_URL}/accept-invite?token=${token}`;
    await MailService.enqueueTemplated(tenantId, 'hr.staff_invitation', candidateEmail, { role, acceptUrl }, 'hr')
      .catch(() => { /* invite row exists regardless; resend is available */ });

    await logActivity(trx, tenantId, actorId, `Hired ${candidateName} — invited as ${role}`);
    await emitDomainEvent(trx, tenantId, {
      type: 'hr.staff_invited', sourceApp: 'workspace', entityType: 'user', entityId: invite.id,
      payload: { email: candidateEmail, role, fromCandidateId: candidateId },
      actorId,
    }).catch(err => console.error('[HR] staff_invited emit failed:', err?.message));
  }

  // ════════════════════════════════════════════════════════════════════
  // REQUISITIONS (migration 399) — the approval gate before a job opening
  // exists: DRAFT -> SUBMITTED -> APPROVED -> OPEN, with REJECTED/
  // CANCELLED/CLOSED off to the side. Publishing an APPROVED requisition
  // creates the linked hr_job_openings row below. POST /recruitment/openings
  // directly remains a legitimate lighter path for a tenant that doesn't
  // want this step — this doesn't remove it, it adds the option.
  // ════════════════════════════════════════════════════════════════════

  const REQ_COLUMNS = [
    'r.id', 'r.title', 'r.department_id', 'd.name as department_name',
    'r.designation_id', 'g.title as designation_title',
    'r.hiring_manager_id', 'hm.name as hiring_manager_name',
    'r.openings_count', 'r.employment_type', 'r.location', 'r.description', 'r.requirements',
    'r.salary_min', 'r.salary_max', 'r.salary_currency', 'r.priority', 'r.reason', 'r.replacement_for_id',
    'r.status', 'r.rejected_reason', 'r.created_by',
    'r.submitted_at', 'r.approved_by', 'r.approved_at', 'r.created_at', 'r.updated_at',
  ] as const;

  fastify.get('/recruitment/requisitions', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const { status } = (req.query as any) || {};
    return withTenant(user.tenant_id, async (trx) => {
      let q = trx.selectFrom('hr_requisitions as r')
        .leftJoin('hr_departments as d', 'd.id', 'r.department_id')
        .leftJoin('hr_designations as g', 'g.id', 'r.designation_id')
        .leftJoin('users as hm', 'hm.id', 'r.hiring_manager_id')
        .select(REQ_COLUMNS)
        .where('r.tenant_id', '=', user.tenant_id)
        .orderBy('r.created_at', 'desc');
      if (status) q = q.where('r.status', '=', String(status));
      return q.execute();
    });
  });

  fastify.post('/recruitment/requisitions', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const b = (req.body as any) || {};
    if (!b.title || !String(b.title).trim()) return reply.status(400).send({ error: 'title is required' });
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_requisitions').values({
        tenant_id: user.tenant_id,
        title: String(b.title).trim(),
        department_id: b.department_id || null,
        designation_id: b.designation_id || null,
        hiring_manager_id: b.hiring_manager_id || null,
        openings_count: Number(b.openings_count) > 0 ? Number(b.openings_count) : 1,
        employment_type: b.employment_type || 'FULL_TIME',
        location: b.location || null,
        description: b.description || null,
        requirements: b.requirements || null,
        salary_min: b.salary_min != null && b.salary_min !== '' ? String(b.salary_min) : null,
        salary_max: b.salary_max != null && b.salary_max !== '' ? String(b.salary_max) : null,
        salary_currency: b.salary_currency || null,
        priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(b.priority) ? b.priority : 'MEDIUM',
        reason: ['NEW_POSITION', 'REPLACEMENT', 'OTHER'].includes(b.reason) ? b.reason : 'NEW_POSITION',
        replacement_for_id: b.replacement_for_id || null,
        created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.get('/recruitment/requisitions/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('hr_requisitions as r')
        .leftJoin('hr_departments as d', 'd.id', 'r.department_id')
        .leftJoin('hr_designations as g', 'g.id', 'r.designation_id')
        .leftJoin('users as hm', 'hm.id', 'r.hiring_manager_id')
        .select(REQ_COLUMNS)
        .where('r.id', '=', id).where('r.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Requisition not found' });
      const opening = await trx.selectFrom('hr_job_openings').select(['id', 'status'])
        .where('requisition_id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      return { ...row, job_opening: opening || null };
    });
  });

  fastify.patch('/recruitment/requisitions/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (existing.status !== 'DRAFT') {
        return reply.status(409).send({ error: `Only a DRAFT requisition can be edited — this one is ${existing.status}.` });
      }
      const patch: Record<string, unknown> = { updated_at: new Date() };
      if (b.title !== undefined) { if (!String(b.title).trim()) return reply.status(400).send({ error: 'title cannot be empty' }); patch.title = String(b.title).trim(); }
      for (const k of ['department_id', 'designation_id', 'hiring_manager_id', 'location', 'description', 'requirements', 'salary_currency', 'replacement_for_id'] as const) {
        if (b[k] !== undefined) patch[k] = b[k] || null;
      }
      if (b.employment_type !== undefined) patch.employment_type = b.employment_type;
      if (b.priority !== undefined && ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(b.priority)) patch.priority = b.priority;
      if (b.reason !== undefined && ['NEW_POSITION', 'REPLACEMENT', 'OTHER'].includes(b.reason)) patch.reason = b.reason;
      if (b.openings_count !== undefined) patch.openings_count = Number(b.openings_count) > 0 ? Number(b.openings_count) : 1;
      if (b.salary_min !== undefined) patch.salary_min = b.salary_min != null && b.salary_min !== '' ? String(b.salary_min) : null;
      if (b.salary_max !== undefined) patch.salary_max = b.salary_max != null && b.salary_max !== '' ? String(b.salary_max) : null;
      return trx.updateTable('hr_requisitions').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/recruitment/requisitions/:id/submit', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (existing.status !== 'DRAFT') return reply.status(409).send({ error: `Only a DRAFT requisition can be submitted — this one is ${existing.status}.` });
      const updated = await trx.updateTable('hr_requisitions')
        .set({ status: 'SUBMITTED', submitted_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      await logActivity(trx, user.tenant_id, user.sub, `Submitted requisition "${updated.title}" for approval`);
      return updated;
    });
  });

  fastify.post('/recruitment/requisitions/:id/approve', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (existing.status !== 'SUBMITTED') return reply.status(409).send({ error: `Only a SUBMITTED requisition can be approved — this one is ${existing.status}.` });
      const updated = await trx.updateTable('hr_requisitions')
        .set({ status: 'APPROVED', approved_by: user.sub, approved_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      await logActivity(trx, user.tenant_id, user.sub, `Approved requisition "${updated.title}"`);
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'hr.requisition_approved', sourceApp: 'nexushr', entityType: 'hr_requisition', entityId: id,
        actorId: user.sub, payload: { title: updated.title },
      }).catch(err => console.error('[HR] requisition_approved emit failed:', err?.message));
      return updated;
    });
  });

  fastify.post('/recruitment/requisitions/:id/reject', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    const { reason } = (req.body as any) || {};
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (existing.status !== 'SUBMITTED') return reply.status(409).send({ error: `Only a SUBMITTED requisition can be rejected — this one is ${existing.status}.` });
      const updated = await trx.updateTable('hr_requisitions')
        .set({ status: 'REJECTED', rejected_reason: reason || null, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      await logActivity(trx, user.tenant_id, user.sub, `Rejected requisition "${updated.title}"${reason ? `: ${reason}` : ''}`);
      return updated;
    });
  });

  // Approved -> a real, live job opening. This is the one place
  // hr_job_openings gets created with requisition_id set — everything the
  // opening needs is copied across so it never has to re-join the
  // requisition just to render.
  fastify.post('/recruitment/requisitions/:id/publish', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const reqRow = await trx.selectFrom('hr_requisitions as r')
        .leftJoin('hr_departments as d', 'd.id', 'r.department_id')
        .select(['r.id', 'r.status', 'r.title', 'd.name as department_name', 'r.location', 'r.employment_type', 'r.description', 'r.openings_count'])
        .where('r.id', '=', id).where('r.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!reqRow) return reply.status(404).send({ error: 'Requisition not found' });
      if (reqRow.status !== 'APPROVED') return reply.status(409).send({ error: `Only an APPROVED requisition can be published — this one is ${reqRow.status}.` });

      const opening = await trx.insertInto('hr_job_openings').values({
        tenant_id: user.tenant_id, requisition_id: id,
        title: reqRow.title, department: reqRow.department_name || null, location: reqRow.location,
        employment_type: reqRow.employment_type, status: 'OPEN', description: reqRow.description,
        openings_count: reqRow.openings_count, created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();

      const updated = await trx.updateTable('hr_requisitions')
        .set({ status: 'OPEN', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();

      await logActivity(trx, user.tenant_id, user.sub, `Published requisition "${updated.title}" as a job opening`);
      return { requisition: updated, job_opening: opening };
    });
  });

  fastify.post('/recruitment/requisitions/:id/close', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (existing.status !== 'OPEN') return reply.status(409).send({ error: `Only an OPEN requisition can be closed — this one is ${existing.status}.` });
      await trx.updateTable('hr_job_openings').set({ status: 'CLOSED', updated_at: new Date() })
        .where('requisition_id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return trx.updateTable('hr_requisitions').set({ status: 'CLOSED', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/recruitment/requisitions/:id/cancel', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_requisitions').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Requisition not found' });
      if (['CLOSED', 'CANCELLED', 'REJECTED'].includes(existing.status)) {
        return reply.status(409).send({ error: `A ${existing.status} requisition cannot be cancelled.` });
      }
      return trx.updateTable('hr_requisitions').set({ status: 'CANCELLED', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // JOB OPENINGS
  // ════════════════════════════════════════════════════════════════════

  // GET /recruitment/interviews/upcoming — every scheduled interview across
  // every opening, for the dashboard's "Upcoming Interviews" widget. The
  // /openings/:id/applications route only ever returns one opening's slice;
  // this is the flat, tenant-wide view nothing else needed until now.
  fastify.get('/recruitment/interviews/upcoming', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const limit = Math.min(Number((req.query as any)?.limit) || 6, 20);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_interviews as i')
        .innerJoin('hr_candidates as c', 'c.id', 'i.candidate_id')
        .leftJoin('users as u', 'u.id', 'i.interviewer_id')
        .select([
          'i.id', 'i.scheduled_at', 'i.mode', 'i.status',
          'c.id as candidate_id', 'c.name as candidate_name',
          'u.name as interviewer_name',
        ])
        .where('i.tenant_id', '=', user.tenant_id)
        .where('i.status', '=', 'SCHEDULED')
        .where('i.scheduled_at', '>=', new Date())
        .orderBy('i.scheduled_at', 'asc')
        .limit(limit)
        .execute();
    });
  });

  fastify.get('/recruitment/openings/stats', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const openings = await trx.selectFrom('hr_job_openings')
        .select([
          (eb) => eb.fn.count<string>('id').as('total'),
          (eb) => eb.fn.count<string>('id').filterWhere('status', '=', 'OPEN').as('open_count'),
        ])
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      const apps = await trx.selectFrom('hr_applications')
        .select([
          (eb) => eb.fn.count<string>('id').as('total'),
          (eb) => eb.fn.count<string>('id').filterWhere('stage', '=', 'SCREENING').as('screening'),
          (eb) => eb.fn.count<string>('id').filterWhere('stage', '=', 'INTERVIEW').as('interview'),
          (eb) => eb.fn.count<string>('id').filterWhere('stage', '=', 'REJECTED').as('rejected'),
          (eb) => eb.fn.count<string>('id').filterWhere('stage', '=', 'HIRED').as('hired'),
        ])
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      return {
        openings: Number(openings?.total ?? 0),
        openPositions: Number(openings?.open_count ?? 0),
        applications: Number(apps?.total ?? 0),
        screening: Number(apps?.screening ?? 0),
        interview: Number(apps?.interview ?? 0),
        rejected: Number(apps?.rejected ?? 0),
        hired: Number(apps?.hired ?? 0),
      };
    });
  });

  fastify.get('/recruitment/openings', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const openings = await trx.selectFrom('hr_job_openings as o')
        .leftJoin('users as c', 'c.id', 'o.created_by')
        .select(['o.id', 'o.title', 'o.department', 'o.location', 'o.employment_type',
                 'o.status', 'o.description', 'o.openings_count', 'o.requisition_id', 'o.created_at',
                 'c.name as created_by_name'])
        .where('o.tenant_id', '=', user.tenant_id)
        .orderBy('o.created_at', 'desc')
        .execute();

      // Application counts per opening (migration 399 — was candidate counts;
      // a candidate can now span several openings, so counting applications
      // is what actually reflects this opening's pipeline size).
      const counts = await trx.selectFrom('hr_applications')
        .select(['job_opening_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('tenant_id', '=', user.tenant_id)
        .groupBy('job_opening_id')
        .execute();
      const byOpening = new Map(counts.map(r => [r.job_opening_id, Number(r.n)]));
      return openings.map(o => ({ ...o, candidate_count: byOpening.get(o.id) ?? 0 }));
    });
  });

  fastify.post('/recruitment/openings', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const b = (req.body as any) || {};
    if (!b.title || !String(b.title).trim()) return reply.status(400).send({ error: 'title is required' });
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_job_openings').values({
        tenant_id: user.tenant_id,
        title: String(b.title).trim(),
        department: b.department || null,
        location: b.location || null,
        employment_type: b.employment_type || 'FULL_TIME',
        status: b.status || 'OPEN',
        description: b.description || null,
        openings_count: Number(b.openings_count) > 0 ? Number(b.openings_count) : 1,
        created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/recruitment/openings/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    const patch: Record<string, unknown> = { updated_at: new Date() };
    if (b.title !== undefined) { if (!String(b.title).trim()) return reply.status(400).send({ error: 'title cannot be empty' }); patch.title = String(b.title).trim(); }
    for (const k of ['department', 'location', 'employment_type', 'status', 'description'] as const) {
      if (b[k] !== undefined) patch[k] = b[k] || null;
    }
    if (b.openings_count !== undefined) patch.openings_count = Number(b.openings_count) > 0 ? Number(b.openings_count) : 1;
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('hr_job_openings').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Job opening not found' });
      return updated;
    });
  });

  // GET /recruitment/openings/:id/applications — was .../candidates before
  // migration 399. Returns applications (the pipeline unit), each with its
  // candidate identity flattened in and its interviews attached.
  fastify.get('/recruitment/openings/:id/applications', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const applications = await trx.selectFrom('hr_applications as a')
        .innerJoin('hr_candidates as c', 'c.id', 'a.candidate_id')
        .select([
          'a.id', 'a.candidate_id', 'a.job_opening_id', 'a.applied_at', 'a.source',
          'a.stage', 'a.rating', 'a.notes', 'a.rejected_reason', 'a.created_at',
          'a.screening_score', 'a.screening_passed',
          'c.name as candidate_name', 'c.email as candidate_email', 'c.phone as candidate_phone',
        ])
        .where('a.tenant_id', '=', user.tenant_id)
        .where('a.job_opening_id', '=', id)
        .orderBy('a.created_at', 'desc')
        .execute();

      const ids = applications.map(a => a.id);
      let interviews: any[] = [];
      if (ids.length) {
        interviews = await trx.selectFrom('hr_interviews as i')
          .leftJoin('users as u', 'u.id', 'i.interviewer_id')
          .select(['i.id', 'i.application_id', 'i.scheduled_at', 'i.mode', 'i.status', 'i.notes', 'i.interviewer_id', 'u.name as interviewer_name'])
          .where('i.tenant_id', '=', user.tenant_id)
          .where('i.application_id', 'in', ids)
          .orderBy('i.scheduled_at', 'asc')
          .execute();
      }
      const byApp = new Map<string, any[]>();
      for (const iv of interviews) { if (!byApp.has(iv.application_id)) byApp.set(iv.application_id, []); byApp.get(iv.application_id)!.push(iv); }
      const now = Date.now();
      return applications.map(a => {
        const list = byApp.get(a.id) || [];
        const upcoming = list.filter(x => x.status === 'SCHEDULED' && new Date(x.scheduled_at).getTime() >= now);
        return { ...a, interviews: list, next_interview: upcoming[0] || list.find(x => x.status === 'SCHEDULED') || null };
      });
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // CANDIDATES — the person record (name/email/phone only). Pipeline state
  // (stage/rating/notes) lives on hr_applications, one row per job applied
  // to, so the same person applying to a second job is a second
  // APPLICATION, not a second identity.
  // ════════════════════════════════════════════════════════════════════

  // POST /recruitment/candidates — creates an application for a job opening,
  // reusing an existing candidate by email in this tenant when one already
  // exists. This is the real fix for duplicate candidate records: a person
  // re-applying (same email, different job, or the same job again) is
  // matched to their existing identity rather than cloned.
  fastify.post('/recruitment/candidates', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const b = (req.body as any) || {};
    if (!b.job_opening_id) return reply.status(400).send({ error: 'job_opening_id is required' });
    if (!b.name || !String(b.name).trim()) return reply.status(400).send({ error: 'name is required' });
    return withTenant(user.tenant_id, async (trx) => {
      const opening = await trx.selectFrom('hr_job_openings').select('id')
        .where('id', '=', b.job_opening_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!opening) return reply.status(404).send({ error: 'Job opening not found' });

      const email = b.email ? String(b.email).trim().toLowerCase() : null;
      let candidate = email
        ? await trx.selectFrom('hr_candidates').selectAll()
            .where('tenant_id', '=', user.tenant_id).where(sql`lower(email)`, '=', email)
            .executeTakeFirst()
        : undefined;
      if (!candidate) {
        candidate = await trx.insertInto('hr_candidates').values({
          tenant_id: user.tenant_id,
          name: String(b.name).trim(),
          email: b.email || null,
          phone: b.phone || null,
          created_by: user.sub,
        }).returningAll().executeTakeFirstOrThrow();
      }

      const existingApplication = await trx.selectFrom('hr_applications').select('id')
        .where('tenant_id', '=', user.tenant_id)
        .where('candidate_id', '=', candidate.id).where('job_opening_id', '=', b.job_opening_id)
        .executeTakeFirst();
      if (existingApplication) {
        return reply.status(409).send({ error: `${candidate.name} has already applied to this opening.`, application_id: existingApplication.id });
      }

      const application = await trx.insertInto('hr_applications').values({
        tenant_id: user.tenant_id,
        candidate_id: candidate.id,
        job_opening_id: b.job_opening_id,
        source: b.source || null,
        stage: b.stage || 'APPLIED',
        rating: b.rating != null ? Number(b.rating) : null,
        notes: b.notes || null,
        created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();

      return {
        ...application,
        candidate_name: candidate.name, candidate_email: candidate.email, candidate_phone: candidate.phone,
      };
    });
  });

  // A person's full application history across every job — the direct
  // answer to "one candidate can have multiple applications".
  fastify.get('/recruitment/candidates/:id/applications', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const candidate = await trx.selectFrom('hr_candidates')
        .select(['id', 'name', 'email', 'phone', 'resume_storage_key', 'resume_filename', 'cover_letter', 'skills', 'education'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!candidate) return reply.status(404).send({ error: 'Candidate not found' });
      const applications = await trx.selectFrom('hr_applications as a')
        .innerJoin('hr_job_openings as o', 'o.id', 'a.job_opening_id')
        .select(['a.id', 'a.job_opening_id', 'o.title as job_title', 'o.status as job_status',
                 'a.stage', 'a.rating', 'a.notes', 'a.rejected_reason', 'a.source', 'a.applied_at',
                 'a.screening_score', 'a.screening_passed'])
        .where('a.tenant_id', '=', user.tenant_id).where('a.candidate_id', '=', id)
        .orderBy('a.applied_at', 'desc').execute();
      return { candidate, applications };
    });
  });

  fastify.patch('/recruitment/candidates/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    const patch: Record<string, unknown> = { updated_at: new Date() };
    for (const k of ['name', 'email', 'phone', 'cover_letter', 'skills', 'education'] as const) {
      if (b[k] !== undefined) patch[k] = b[k] || null;
    }
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('hr_candidates').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Candidate not found' });
      return updated;
    });
  });

  // A candidate's résumé — same upload shape as NexusHR documents
  // (MinioIntegration), just namespaced under the candidate's own id rather
  // than an employee's.
  fastify.post('/recruitment/candidates/:id/resume', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const data = await req.file();
    if (!data) return reply.status(400).send({ error: 'No file uploaded.' });
    return withTenant(user.tenant_id, async (trx) => {
      const candidate = await trx.selectFrom('hr_candidates').select('id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!candidate) return reply.status(404).send({ error: 'Candidate not found' });
      const buffer = await data.toBuffer();
      const up = await MinioIntegration.uploadHrDocument(user.tenant_id, id, data.filename || 'resume', buffer);
      return trx.updateTable('hr_candidates')
        .set({ resume_storage_key: up.storageKey, resume_filename: data.filename || 'resume', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.get('/recruitment/candidates/:id/resume/download', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const candidate = await withTenant(user.tenant_id, trx =>
      trx.selectFrom('hr_candidates').select(['resume_storage_key', 'resume_filename'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst());
    if (!candidate?.resume_storage_key) return reply.status(404).send({ error: 'No résumé on file for this candidate.' });
    const fileBuffer = await MinioIntegration.readFile(candidate.resume_storage_key);
    if (!fileBuffer) return reply.status(404).send({ error: 'File missing from storage' });
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename="${(candidate.resume_filename || 'resume').replace(/"/g, '')}"`);
    return reply.send(fileBuffer);
  });

  // ════════════════════════════════════════════════════════════════════
  // APPLICATIONS — the pipeline unit
  // ════════════════════════════════════════════════════════════════════

  fastify.patch('/recruitment/applications/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    const VALID_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'];
    const patch: Record<string, unknown> = { updated_at: new Date() };
    if (b.stage !== undefined) {
      if (!VALID_STAGES.includes(b.stage)) return reply.status(400).send({ error: 'invalid stage' });
      if (b.stage === 'HIRED' && !HIRE_ROLES.includes(b.role)) {
        return reply.status(400).send({ error: `Marking an application hired needs a role to invite them with: ${HIRE_ROLES.join(', ')}.` });
      }
      patch.stage = b.stage;
    }
    if (b.rating !== undefined) {
      const r = Number(b.rating);
      if (b.rating !== null && (!Number.isFinite(r) || r < 0 || r > 5)) return reply.status(400).send({ error: 'rating must be 0–5' });
      patch.rating = b.rating === null ? null : r;
    }
    // Structured screening outcome — score + pass/fail. Disqualification
    // reuses rejected_reason below rather than a second reason field.
    if (b.screening_score !== undefined) {
      const s = Number(b.screening_score);
      if (b.screening_score !== null && (!Number.isFinite(s) || s < 0 || s > 100)) return reply.status(400).send({ error: 'screening_score must be 0–100' });
      patch.screening_score = b.screening_score === null ? null : s;
    }
    if (b.screening_passed !== undefined) patch.screening_passed = b.screening_passed === null ? null : !!b.screening_passed;
    for (const k of ['notes', 'rejected_reason'] as const) {
      if (b[k] !== undefined) patch[k] = b[k] || null;
    }
    return withTenant(user.tenant_id, async (trx) => {
      const before = await trx.selectFrom('hr_applications as a')
        .innerJoin('hr_candidates as c', 'c.id', 'a.candidate_id')
        .select(['a.stage', 'a.candidate_id', 'c.name as candidate_name', 'c.email as candidate_email'])
        .where('a.id', '=', id).where('a.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!before) return reply.status(404).send({ error: 'Application not found' });

      const updated = await trx.updateTable('hr_applications').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Application not found' });

      // Fires only on an actual transition INTO hired, so re-saving an
      // already-hired application never sends a second invite.
      if (patch.stage === 'HIRED' && before.stage !== 'HIRED' && before.candidate_email) {
        await inviteHiredPerson(trx, user.tenant_id, user.sub, before.candidate_id, before.candidate_name, before.candidate_email, b.role);
      }

      return updated;
    });
  });

  // Schedule an interview against an application (not a bare candidate) —
  // so a person interviewing for one job never shows under a different job.
  // Interview duration for calendar purposes — this system has no separate
  // end time, only scheduled_at, so a fixed default is what actually blocks
  // the interviewer's calendar. Not user-configurable yet.
  const INTERVIEW_DURATION_MS = 45 * 60 * 1000;

  fastify.post('/recruitment/applications/:id/interviews', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    if (!b.scheduled_at || Number.isNaN(new Date(b.scheduled_at).getTime())) return reply.status(400).send({ error: 'a valid scheduled_at is required' });
    return withTenant(user.tenant_id, async (trx) => {
      const application = await trx.selectFrom('hr_applications as a')
        .innerJoin('hr_candidates as c', 'c.id', 'a.candidate_id')
        .innerJoin('hr_job_openings as o', 'o.id', 'a.job_opening_id')
        .select(['a.id', 'a.candidate_id', 'c.name as candidate_name', 'c.email as candidate_email', 'o.title as job_title'])
        .where('a.id', '=', id).where('a.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!application) return reply.status(404).send({ error: 'Application not found' });
      if (b.interviewer_id) {
        const iv = await trx.selectFrom('users').select('id').where('id', '=', b.interviewer_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!iv) return reply.status(404).send({ error: 'Interviewer not found' });
      }

      const mode = ['PHONE', 'VIDEO', 'ONSITE'].includes(b.mode) ? b.mode : 'VIDEO';
      const scheduledAt = new Date(b.scheduled_at);

      // A real event on the interviewer's own calendar (calendar_events,
      // migration 079/402) — only when there's an interviewer to own it,
      // since a calendar event needs a calendar to belong to.
      let calendarEventId: string | null = null;
      if (b.interviewer_id) {
        const eventId = crypto.randomUUID();
        const guests: Guest[] = application.candidate_email
          ? [{ userId: null, email: application.candidate_email, name: application.candidate_name, status: 'pending' }]
          : [];
        try {
          await createEvent(user.tenant_id, b.interviewer_id, user.name ?? 'HR', eventId, {
            title: `Interview: ${application.candidate_name} — ${application.job_title}`,
            start: scheduledAt.toISOString(), end: new Date(scheduledAt.getTime() + INTERVIEW_DURATION_MS).toISOString(),
            description: b.notes || null, category: 'interview', guests,
          });
          calendarEventId = eventId;
        } catch (err: any) {
          console.error('[HR] calendar event create failed:', err?.message);
        }
      }

      return trx.insertInto('hr_interviews').values({
        tenant_id: user.tenant_id, application_id: id, candidate_id: application.candidate_id,
        interviewer_id: b.interviewer_id || null,
        scheduled_at: scheduledAt, mode, status: 'SCHEDULED', notes: b.notes || null, created_by: user.sub,
        calendar_event_id: calendarEventId,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  // Update an interview (reschedule, complete, cancel, note). Reschedules
  // move the SAME calendar event (updateEvent) rather than creating a new
  // one — the exact "don't duplicate on reschedule" behavior a real
  // calendar integration needs. Cancelling removes it entirely.
  fastify.patch('/recruitment/interviews/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    const patch: Record<string, unknown> = { updated_at: new Date() };
    if (b.status !== undefined) {
      if (!['SCHEDULED', 'COMPLETED', 'CANCELLED'].includes(b.status)) return reply.status(400).send({ error: 'invalid status' });
      patch.status = b.status;
    }
    if (b.scheduled_at !== undefined) {
      if (Number.isNaN(new Date(b.scheduled_at).getTime())) return reply.status(400).send({ error: 'invalid scheduled_at' });
      patch.scheduled_at = new Date(b.scheduled_at);
    }
    if (b.mode !== undefined && ['PHONE', 'VIDEO', 'ONSITE'].includes(b.mode)) patch.mode = b.mode;
    if (b.notes !== undefined) patch.notes = b.notes || null;
    return withTenant(user.tenant_id, async (trx) => {
      const before = await trx.selectFrom('hr_interviews').select(['interviewer_id', 'calendar_event_id'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!before) return reply.status(404).send({ error: 'Interview not found' });

      if (before.calendar_event_id && before.interviewer_id) {
        if (patch.status === 'CANCELLED') {
          await deleteEvent(user.tenant_id, before.interviewer_id, before.calendar_event_id, 'all')
            .catch(err => console.error('[HR] calendar event delete failed:', err?.message));
          patch.calendar_event_id = null;
        } else if (patch.scheduled_at !== undefined || patch.notes !== undefined) {
          const start = (patch.scheduled_at as Date | undefined);
          await updateEvent(user.tenant_id, before.interviewer_id, user.name ?? 'HR', before.calendar_event_id, {
            ...(start ? { start: start.toISOString(), end: new Date(start.getTime() + INTERVIEW_DURATION_MS).toISOString() } : {}),
            ...(patch.notes !== undefined ? { description: patch.notes as string | null } : {}),
          }, 'all').catch(err => console.error('[HR] calendar event update failed:', err?.message));
        }
      }

      const updated = await trx.updateTable('hr_interviews').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Interview not found' });
      return updated;
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // OFFERS (migration 399) — a real entity, not a stage label.
  // DRAFT -> PENDING_APPROVAL -> APPROVED -> SENT -> VIEWED ->
  // ACCEPTED/DECLINED, with WITHDRAWN/EXPIRED off to the side. There is no
  // candidate portal anywhere in this platform (candidates are never
  // logins), so SENT/VIEWED/ACCEPTED/DECLINED are recorded by staff on the
  // candidate's behalf (a call, an email reply) rather than detected from a
  // click — building a fake auto-tracked "viewed" would be dishonest about
  // what this system can actually observe.
  // ════════════════════════════════════════════════════════════════════

  const OFFER_COLUMNS = [
    'o.id', 'o.application_id', 'o.position_title',
    'o.compensation_amount', 'o.compensation_currency', 'o.compensation_period',
    'o.start_date', 'o.expiry_date', 'o.status', 'o.revision', 'o.supersedes_offer_id',
    'o.decline_reason', 'o.approved_by', 'o.approved_at', 'o.sent_at', 'o.viewed_at', 'o.responded_at',
    'o.created_by', 'o.created_at', 'o.updated_at',
  ] as const;

  fastify.get('/recruitment/applications/:id/offers', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, trx => trx.selectFrom('hr_offers as o')
      .select(OFFER_COLUMNS)
      .where('o.tenant_id', '=', user.tenant_id).where('o.application_id', '=', id)
      .orderBy('o.created_at', 'desc').execute());
  });

  fastify.post('/recruitment/offers', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const b = (req.body as any) || {};
    if (!b.application_id) return reply.status(400).send({ error: 'application_id is required' });
    if (!b.position_title || !String(b.position_title).trim()) return reply.status(400).send({ error: 'position_title is required' });
    return withTenant(user.tenant_id, async (trx) => {
      const application = await trx.selectFrom('hr_applications').select('id')
        .where('id', '=', b.application_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!application) return reply.status(404).send({ error: 'Application not found' });

      // A fresh offer superseding one already sent — the sent version is
      // frozen (SUPERSEDED), not silently edited, so what a candidate was
      // actually shown is never rewritten after the fact.
      if (b.supersedes_offer_id) {
        const prior = await trx.selectFrom('hr_offers').select(['id', 'status', 'revision'])
          .where('id', '=', b.supersedes_offer_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!prior) return reply.status(404).send({ error: 'The offer being superseded was not found.' });
        await trx.updateTable('hr_offers').set({ status: 'SUPERSEDED', updated_at: new Date() })
          .where('id', '=', prior.id).where('tenant_id', '=', user.tenant_id).execute();
      }

      return trx.insertInto('hr_offers').values({
        tenant_id: user.tenant_id,
        application_id: b.application_id,
        position_title: String(b.position_title).trim(),
        compensation_amount: b.compensation_amount != null && b.compensation_amount !== '' ? String(b.compensation_amount) : null,
        compensation_currency: b.compensation_currency || null,
        compensation_period: b.compensation_period === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY',
        start_date: b.start_date || null,
        expiry_date: b.expiry_date || null,
        supersedes_offer_id: b.supersedes_offer_id || null,
        created_by: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.get('/recruitment/offers/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('hr_offers as o').select(OFFER_COLUMNS)
        .where('o.id', '=', id).where('o.tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Offer not found' });
      return row;
    });
  });

  // Editable only while still internal (DRAFT/PENDING_APPROVAL) — bumps
  // revision in place. Once SENT, POST a new offer with supersedes_offer_id
  // instead, so what was actually sent is never rewritten.
  fastify.patch('/recruitment/offers/:id', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const b = (req.body as any) || {};
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_offers').select(['status', 'revision']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Offer not found' });
      if (!['DRAFT', 'PENDING_APPROVAL'].includes(existing.status)) {
        return reply.status(409).send({ error: `A ${existing.status} offer can no longer be edited — create a new offer that supersedes it instead.` });
      }
      const patch: Record<string, unknown> = { updated_at: new Date(), revision: existing.revision + 1 };
      if (b.position_title !== undefined) patch.position_title = String(b.position_title).trim();
      if (b.compensation_amount !== undefined) patch.compensation_amount = b.compensation_amount != null && b.compensation_amount !== '' ? String(b.compensation_amount) : null;
      if (b.compensation_currency !== undefined) patch.compensation_currency = b.compensation_currency || null;
      if (b.compensation_period !== undefined) patch.compensation_period = b.compensation_period === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
      if (b.start_date !== undefined) patch.start_date = b.start_date || null;
      if (b.expiry_date !== undefined) patch.expiry_date = b.expiry_date || null;
      return trx.updateTable('hr_offers').set(patch as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/recruitment/offers/:id/submit', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_offers').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Offer not found' });
      if (existing.status !== 'DRAFT') return reply.status(409).send({ error: `Only a DRAFT offer can be submitted — this one is ${existing.status}.` });
      return trx.updateTable('hr_offers').set({ status: 'PENDING_APPROVAL', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/recruitment/offers/:id/approve', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_offers').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Offer not found' });
      if (existing.status !== 'PENDING_APPROVAL') return reply.status(409).send({ error: `Only a PENDING_APPROVAL offer can be approved — this one is ${existing.status}.` });
      const updated = await trx.updateTable('hr_offers')
        .set({ status: 'APPROVED', approved_by: user.sub, approved_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      await logActivity(trx, user.tenant_id, user.sub, `Approved offer for "${updated.position_title}"`);
      return updated;
    });
  });

  // Sending an offer now generates a real, signable offer letter through
  // the platform's own eSign app (sign_envelopes/sign_recipients,
  // migration 267) — reused rather than reinvented, the same way interview
  // scheduling reuses the real Calendar app. sign_recipients was already
  // designed to support an external, non-login signer ("may be external,
  // so no users FK"), which is exactly what a candidate is, so no
  // candidate-authentication system had to be built to give them a real
  // link to view and sign the offer. Without an email on file there's
  // nothing to send a signing link to — the offer still moves to SENT
  // (sent_at records the decision was made) but with no envelope.
  fastify.post('/recruitment/offers/:id/send', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    const existing = await withTenant(user.tenant_id, trx =>
      trx.selectFrom('hr_offers').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst());
    if (!existing) return reply.status(404).send({ error: 'Offer not found' });
    if (existing.status !== 'APPROVED') return reply.status(409).send({ error: `Only an APPROVED offer can be sent — this one is ${existing.status}.` });

    let envelopeId: string | null = null;
    try {
      const { buffer, candidateName, candidateEmail } = await renderOfferLetterPdf(user.tenant_id, id);
      if (candidateEmail) {
        envelopeId = await withTenant(user.tenant_id, async (trx) => {
          const envelope = await trx.insertInto('sign_envelopes').values({
            tenant_id: user.tenant_id, created_by: user.sub,
            title: `Offer letter — ${candidateName}`,
            document_data: buffer.toString('base64'),
            file_name: 'offer-letter.pdf',
            status: 'sent', sent_at: new Date(),
          }).returningAll().executeTakeFirstOrThrow();
          await trx.insertInto('sign_recipients').values({
            envelope_id: envelope.id, tenant_id: user.tenant_id,
            name: candidateName, email: candidateEmail, role_label: 'Candidate',
          }).execute();
          return envelope.id;
        });
      }
    } catch (err: any) {
      console.error('[HR] offer-letter envelope create failed:', err?.message);
    }

    return withTenant(user.tenant_id, trx =>
      trx.updateTable('hr_offers').set({ status: 'SENT', sent_at: new Date(), sign_envelope_id: envelopeId, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow());
  });

  // The signing link a candidate would actually use — the frontend shows
  // this so staff can copy/share it (there is still no candidate portal or
  // outbound-email template to deliver it automatically).
  fastify.get('/recruitment/offers/:id/signing-link', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const offer = await trx.selectFrom('hr_offers').select('sign_envelope_id')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!offer) return reply.status(404).send({ error: 'Offer not found' });
      if (!offer.sign_envelope_id) return reply.status(404).send({ error: 'No signable offer letter exists for this offer yet.' });
      const recipient = await trx.selectFrom('sign_recipients').select(['token', 'status', 'signed_at'])
        .where('envelope_id', '=', offer.sign_envelope_id).where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      if (!recipient) return reply.status(404).send({ error: 'No signer found for this offer letter.' });
      return {
        signing_url: `${env.OPS_BOARD_URL}/sign/public/${recipient.token}`,
        status: recipient.status, signed_at: recipient.signed_at,
      };
    });
  });

  fastify.post('/recruitment/offers/:id/mark-viewed', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_offers').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Offer not found' });
      if (existing.status !== 'SENT') return reply.status(409).send({ error: `Only a SENT offer can be marked viewed — this one is ${existing.status}.` });
      return trx.updateTable('hr_offers').set({ status: 'VIEWED', viewed_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.post('/recruitment/offers/:id/accept', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    const b = (req.body as any) || {};
    if (!HIRE_ROLES.includes(b.role)) {
      return reply.status(400).send({ error: `Accepting an offer needs a role to invite the new hire with: ${HIRE_ROLES.join(', ')}.` });
    }
    return withTenant(user.tenant_id, async (trx) => {
      const offer = await trx.selectFrom('hr_offers').select(['id', 'status', 'application_id']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!offer) return reply.status(404).send({ error: 'Offer not found' });
      if (!['SENT', 'VIEWED'].includes(offer.status)) return reply.status(409).send({ error: `Only a SENT or VIEWED offer can be accepted — this one is ${offer.status}.` });

      const updated = await trx.updateTable('hr_offers')
        .set({ status: 'ACCEPTED', responded_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();

      const application = await trx.selectFrom('hr_applications as a')
        .innerJoin('hr_candidates as c', 'c.id', 'a.candidate_id')
        .select(['a.id', 'a.stage', 'a.candidate_id', 'c.name as candidate_name', 'c.email as candidate_email'])
        .where('a.id', '=', offer.application_id).executeTakeFirstOrThrow();
      await trx.updateTable('hr_applications').set({ stage: 'HIRED', updated_at: new Date() })
        .where('id', '=', application.id).where('tenant_id', '=', user.tenant_id).execute();

      if (application.stage !== 'HIRED' && application.candidate_email) {
        await inviteHiredPerson(trx, user.tenant_id, user.sub, application.candidate_id, application.candidate_name, application.candidate_email, b.role);
      }

      return updated;
    });
  });

  fastify.post('/recruitment/offers/:id/decline', { preHandler: requireRole(...MGMT) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    const { reason } = (req.body as any) || {};
    return withTenant(user.tenant_id, async (trx) => {
      const offer = await trx.selectFrom('hr_offers').select(['id', 'status', 'application_id']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!offer) return reply.status(404).send({ error: 'Offer not found' });
      if (!['SENT', 'VIEWED'].includes(offer.status)) return reply.status(409).send({ error: `Only a SENT or VIEWED offer can be declined — this one is ${offer.status}.` });
      const updated = await trx.updateTable('hr_offers')
        .set({ status: 'DECLINED', decline_reason: reason || null, responded_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
      await trx.updateTable('hr_applications').set({ stage: 'REJECTED', rejected_reason: reason ? `Offer declined: ${reason}` : 'Offer declined', updated_at: new Date() })
        .where('id', '=', offer.application_id).where('tenant_id', '=', user.tenant_id).execute();
      return updated;
    });
  });

  fastify.post('/recruitment/offers/:id/withdraw', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user; const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('hr_offers').select('status').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Offer not found' });
      if (['ACCEPTED', 'DECLINED', 'WITHDRAWN', 'SUPERSEDED'].includes(existing.status)) {
        return reply.status(409).send({ error: `A ${existing.status} offer cannot be withdrawn.` });
      }
      return trx.updateTable('hr_offers').set({ status: 'WITHDRAWN', updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).returningAll().executeTakeFirstOrThrow();
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // WORKFORCE PLANNING (migration 400) — three numbers that must never be
  // conflated: an approved headcount is a plan decision (stored), current
  // headcount is who's actually assigned to the department right now
  // (users.department_id, migration 398), and open vacancies/planned hiring
  // are both derived, never stored, so they can't drift out of sync with
  // the real roster or the real requisition pipeline.
  // ════════════════════════════════════════════════════════════════════

  fastify.get('/workforce-planning/stats', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const year = Number((req.query as any)?.year) || new Date().getFullYear();
    return withTenant(user.tenant_id, async (trx) => {
      // Same sources and rules as GET /workforce-planning, summed over departments, so the
      // headline figures always equal the table's totals (hr_workforce_plans never existed).
      const row = await sql<{ approved: string; current: string; vacancies: string; planned: string }>`
        WITH d AS (SELECT id FROM hr_departments WHERE tenant_id = ${user.tenant_id}),
        plan AS (SELECT department_id, approved_headcount FROM hr_headcount_plans WHERE tenant_id = ${user.tenant_id} AND fiscal_year = ${year}),
        cur AS (SELECT department_id, count(*) AS n FROM users WHERE tenant_id = ${user.tenant_id} AND department_id IS NOT NULL AND active GROUP BY 1),
        pipe AS (SELECT department_id, sum(openings_count) AS n FROM hr_requisitions
                 WHERE tenant_id = ${user.tenant_id} AND department_id IS NOT NULL AND status IN ('SUBMITTED','APPROVED','OPEN') GROUP BY 1)
        SELECT coalesce(sum(coalesce(plan.approved_headcount, 0)), 0)::text AS approved,
               coalesce(sum(coalesce(cur.n, 0)), 0)::text AS current,
               coalesce(sum(greatest(coalesce(plan.approved_headcount, 0) - coalesce(cur.n, 0), 0)), 0)::text AS vacancies,
               coalesce(sum(coalesce(pipe.n, 0)), 0)::text AS planned
        FROM d LEFT JOIN plan ON plan.department_id = d.id LEFT JOIN cur ON cur.department_id = d.id LEFT JOIN pipe ON pipe.department_id = d.id
      `.execute(trx);
      const r = row.rows[0];
      return {
        approved: Number(r?.approved ?? 0),
        current: Number(r?.current ?? 0),
        vacancies: Number(r?.vacancies ?? 0),
        planned: Number(r?.planned ?? 0),
      };
    });
  });

  fastify.get('/workforce-planning', { preHandler: requireRole(...MGMT) }, async (req) => {
    const user = req.user;
    const year = Number((req.query as any)?.year) || new Date().getFullYear();
    return withTenant(user.tenant_id, async (trx) => {
      const [departments, plans, currentCounts, pipelineCounts] = await Promise.all([
        trx.selectFrom('hr_departments').select(['id', 'name']).where('tenant_id', '=', user.tenant_id).orderBy('name').execute(),
        trx.selectFrom('hr_headcount_plans').select(['department_id', 'approved_headcount', 'budget_amount', 'budget_currency', 'notes'])
          .where('tenant_id', '=', user.tenant_id).where('fiscal_year', '=', year).execute(),
        trx.selectFrom('users').select(['department_id', (eb) => eb.fn.countAll<number>().as('n')])
          .where('tenant_id', '=', user.tenant_id).where('department_id', 'is not', null).where('active', '=', true)
          .groupBy('department_id').execute(),
        // "Planned hiring" — openings already in motion for this department,
        // via the real department_id FK on requisitions (not hr_job_openings'
        // free-text department string, which can't be joined reliably back).
        trx.selectFrom('hr_requisitions')
          .select(['department_id', (eb) => eb.fn.sum<number>('openings_count').as('n')])
          .where('tenant_id', '=', user.tenant_id).where('department_id', 'is not', null)
          .where('status', 'in', ['SUBMITTED', 'APPROVED', 'OPEN'])
          .groupBy('department_id').execute(),
      ]);
      const planByDept = new Map(plans.map(p => [p.department_id, p]));
      const currentByDept = new Map(currentCounts.map(c => [c.department_id, Number(c.n)]));
      const pipelineByDept = new Map(pipelineCounts.map(c => [c.department_id, Number(c.n)]));

      return departments.map(d => {
        const plan = planByDept.get(d.id);
        const approved = plan?.approved_headcount ?? 0;
        const current = currentByDept.get(d.id) ?? 0;
        return {
          department_id: d.id, department_name: d.name, fiscal_year: year,
          approved_headcount: approved,
          current_headcount: current,
          open_vacancies: Math.max(approved - current, 0),
          planned_hiring: pipelineByDept.get(d.id) ?? 0,
          budget_amount: plan?.budget_amount ?? null,
          budget_currency: plan?.budget_currency ?? null,
          notes: plan?.notes ?? null,
        };
      });
    });
  });

  // Setting an approved headcount is a budget decision — admin-tier only,
  // same split as pay fields and requisition/offer approval elsewhere in
  // this file.
  fastify.post('/workforce-planning', { preHandler: requireRole(...APPROVER_ROLES) }, async (req, reply) => {
    const user = req.user;
    const b = (req.body as any) || {};
    if (!b.department_id) return reply.status(400).send({ error: 'department_id is required' });
    const year = Number(b.fiscal_year) || new Date().getFullYear();
    const headcount = Number(b.approved_headcount);
    if (!Number.isFinite(headcount) || headcount < 0) return reply.status(400).send({ error: 'approved_headcount must be a non-negative number' });
    return withTenant(user.tenant_id, async (trx) => {
      const dept = await trx.selectFrom('hr_departments').select('id')
        .where('id', '=', b.department_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!dept) return reply.status(404).send({ error: 'Department not found in this workspace.' });
      return trx.insertInto('hr_headcount_plans').values({
        tenant_id: user.tenant_id, department_id: b.department_id, fiscal_year: year,
        approved_headcount: headcount,
        budget_amount: b.budget_amount != null && b.budget_amount !== '' ? String(b.budget_amount) : null,
        budget_currency: b.budget_currency || null,
        notes: b.notes || null,
        created_by: user.sub,
      })
        .onConflict(oc => oc.columns(['tenant_id', 'department_id', 'fiscal_year']).doUpdateSet({
          approved_headcount: headcount,
          budget_amount: b.budget_amount != null && b.budget_amount !== '' ? String(b.budget_amount) : null,
          budget_currency: b.budget_currency || null,
          notes: b.notes || null,
          updated_at: new Date(),
        }))
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  // ── AI insights (HR) ──────────────────────────────────────────
  // A narrative digest over REAL, computed HR figures. The model is told to use
  // only the numbers given and never invent — same contract as /v1/ai/insights.
  fastify.get('/ai-insights', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;

    const settings = await withTenant(user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      return (row?.settings as any) ?? {};
    });
    const aiCfg = settings['int-ai'] ?? {};
    if (!aiCfg.on || !aiCfg.apiKey) {
      return reply.status(400).send({ error: 'AI is not configured. Enable it in Settings › Integrations › AI Integration.' });
    }

    const todayStr = isoDate(new Date());
    const from30 = isoDate(new Date(Date.now() - 29 * 86400000));
    const year = new Date().getFullYear();

    const signals = await withTenant(user.tenant_id, async (trx) => {
      const staff = await trx.selectFrom('users').select(['role', 'active'])
        .where('tenant_id', '=', user.tenant_id).where('role', '<>', 'CUSTOMER').execute();
      const byRole: Record<string, number> = {};
      staff.forEach(s => { byRole[s.role] = (byRole[s.role] || 0) + 1; });

      const att = await trx.selectFrom('hr_attendance').select(['status', 'worked_minutes'])
        .where('tenant_id', '=', user.tenant_id).where('date', '>=', from30).where('date', '<=', todayStr).execute();
      const attByStatus: Record<string, number> = {};
      let workedSum = 0, workedN = 0;
      att.forEach(a => { const s = String(a.status).toUpperCase(); attByStatus[s] = (attByStatus[s] || 0) + 1; if (a.worked_minutes != null) { workedSum += a.worked_minutes; workedN++; } });
      const present = (attByStatus['PRESENT'] || 0) + (attByStatus['LATE'] || 0);

      const pendingLeave = await trx.selectFrom('hr_leaves').select((eb) => eb.fn.countAll<number>().as('n'))
        .where('tenant_id', '=', user.tenant_id).where('status', '=', 'PENDING').executeTakeFirst();
      const onLeaveToday = await trx.selectFrom('hr_leaves').select('user_id').distinct()
        .where('tenant_id', '=', user.tenant_id).where('status', '=', 'APPROVED')
        .where('from_date', '<=', todayStr).where('to_date', '>=', todayStr).execute();
      const approvedYtd = await trx.selectFrom('hr_leaves').select(['days'])
        .where('tenant_id', '=', user.tenant_id).where('status', '=', 'APPROVED')
        .where('from_date', '<=', `${year}-12-31`).where('to_date', '>=', `${year}-01-01`).execute();
      const daysTakenYtd = approvedYtd.reduce((s, r) => s + Number(r.days || 0), 0);

      const run = await trx.selectFrom('payroll_runs')
        .select(['name', 'status', 'total_net', 'total_remitted', 'total_employer_cost'])
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('period_year', 'desc').orderBy('period_month', 'desc').executeTakeFirst();

      return {
        headcount: { active: staff.filter(s => s.active).length, total: staff.length, by_role: byRole },
        attendance_last_30_days: { records: att.length, by_status: attByStatus, present_rate_pct: att.length > 0 ? Math.round((present / att.length) * 100) : null, avg_worked_minutes: workedN > 0 ? Math.round(workedSum / workedN) : null },
        leave: { pending_requests: Number(pendingLeave?.n || 0), on_leave_today: onLeaveToday.length, days_taken_ytd: daysTakenYtd },
        latest_payroll_run: run ? { name: run.name, status: run.status, net_to_employees: Number(run.total_net || 0), remitted_to_authorities: Number(run.total_remitted || 0), employer_cost: Number(run.total_employer_cost || 0) } : null,
      };
    });

    try {
      const digest = await callAI(
        aiCfg.apiKey,
        aiCfg.model || 'claude-sonnet-4-6',
        aiCfg.provider || 'anthropic',
        [{
          role: 'user',
          content: `You are an HR analyst for a logistics company. Given this real, computed HR data (JSON below), write a short digest (3-5 bullet points, plain text with "- " prefixes, no markdown headers) covering workforce, attendance, leave and payroll — what an HR manager should notice this month. Use only the numbers provided; never invent figures, names, or trends the data does not contain. If a section is empty or null, skip it rather than noting its absence.\n\n${JSON.stringify(signals, null, 2)}`,
        }],
        512, 0.3,
      );
      return { digest, signals };
    } catch (e: any) {
      return reply.status(500).send({ error: e?.message || 'AI request failed' });
    }
  });

  // ── Announcements ─────────────────────────────────────────────

  fastify.get('/announcements', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_announcements as a')
        .leftJoin('users as u', 'u.id', 'a.author_id')
        .select([
          'a.id', 'a.title', 'a.body', 'a.category', 'a.audience',
          'a.created_at', 'a.updated_at',
          'u.name as author_name',
        ])
        .where('a.tenant_id', '=', user.tenant_id)
        .orderBy('a.created_at', 'desc')
        .execute();
    });
  });

  fastify.post('/announcements', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      title: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(10_000),
      category: z.string().max(50).optional(),
      audience: z.string().max(50).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_announcements').values({
        tenant_id: user.tenant_id,
        title: body.title,
        body: body.body,
        category: body.category || 'General',
        audience: body.audience || 'All Staff',
        author_id: user.sub,
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/announcements/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({
      title: z.string().trim().min(1).max(300).optional(),
      body: z.string().trim().min(1).max(10_000).optional(),
      category: z.string().max(50).optional(),
      audience: z.string().max(50).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const upd: Record<string, any> = { updated_at: new Date() };
      if (body.title    !== undefined) upd.title    = body.title;
      if (body.body     !== undefined) upd.body     = body.body;
      if (body.category !== undefined) upd.category = body.category;
      if (body.audience !== undefined) upd.audience = body.audience;
      const updated = await trx.updateTable('hr_announcements').set(upd)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Announcement not found'), { statusCode: 404 });
      return updated;
    });
  });

  fastify.delete('/announcements/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      await trx.deleteFrom('hr_announcements')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { ok: true };
    });
  });

  // ── Holidays ──────────────────────────────────────────────────

  fastify.get('/holidays', async (req) => {
    const user = req.user;
    const query = z.object({
      upcoming: z.enum(['true', 'false', '1', '0']).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }).parse(req.query);
    return withTenant(user.tenant_id, async (trx) => {
      let request = trx.selectFrom('hr_holidays')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id);
      if (query.upcoming === 'true' || query.upcoming === '1') {
        request = request.where('date', '>=', isoDate(new Date()));
      }
      request = request.orderBy('date');
      if (query.limit) request = request.limit(query.limit);
      return request.execute();
    });
  });

  fastify.post('/holidays', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
      name: z.string().trim().min(1).max(200),
      type: z.enum(['Public', 'Company']).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_holidays').values({
        tenant_id: user.tenant_id,
        date: body.date,
        name: body.name,
        type: body.type || 'Public',
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.delete('/holidays/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      await trx.deleteFrom('hr_holidays')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { ok: true };
    });
  });

  fastify.post('/holidays/sync', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (req) => {
    const user = req.user;
    const q = req.query as any;
    const report = await HolidaysService.syncTenantHolidays(user.tenant_id, {
      // Observances are off by default: they are not days off, and a tenant
      // should opt into seeing twenty extra rows on its calendar.
      includeInternational: q.international === 'true' || q.international === '1',
    });

    await emitDomainEventStandalone(user.tenant_id, {
      type: 'hr.holidays_synced',
      sourceApp: 'nexushr',
      entityType: 'hr_holidays',
      entityId: null,
      payload: { countries: report.countries, years: report.years, added: report.added, updated: report.updated },
    });

    // `ok` reflects whether holidays actually landed, not whether the loop
    // finished. The previous version returned success after fetching nothing.
    return { ...report, synced_count: report.added + report.updated };
  });

  // ── Task Types ───────────────────────────────────────────────

  fastify.get('/tasks', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('hr_tasks')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('active', '=', true)
        .orderBy('name')
        .execute();
      // Seed defaults if empty
      if (rows.length === 0) {
        const defaults = [
          { name: 'Customs Filing',        category: 'Operations',     is_billable: true,  color: '#0891b2' },
          { name: 'Documentation Review',  category: 'Operations',     is_billable: true,  color: '#7c3aed' },
          { name: 'Port Operations',       category: 'Operations',     is_billable: true,  color: '#16a34a' },
          { name: 'Client Meeting',        category: 'Client',         is_billable: true,  color: '#d97706' },
          { name: 'Internal Meeting',      category: 'Admin',          is_billable: false, color: '#6b7280' },
          { name: 'Administrative Work',   category: 'Admin',          is_billable: false, color: '#6b7280' },
          { name: 'Training',              category: 'Learning',       is_billable: false, color: '#8b5cf6' },
          { name: 'Break',                 category: 'Other',          is_billable: false, color: '#9ca3af' },
        ];
        const seeded = await trx.insertInto('hr_tasks')
          .values(defaults.map(d => ({ ...d, tenant_id: user.tenant_id })))
          .returningAll().execute();
        return seeded;
      }
      return rows;
    });
  });

  fastify.post('/tasks', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      name: z.string().trim().min(1).max(200),
      category: z.string().max(50).optional(),
      is_billable: z.boolean().optional(),
      color: z.string().max(20).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.insertInto('hr_tasks').values({
        tenant_id: user.tenant_id,
        name: body.name,
        category: body.category || 'General',
        is_billable: body.is_billable ?? false,
        color: body.color || '#0891b2',
      }).returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/tasks/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({
      name: z.string().trim().min(1).max(200).optional(),
      category: z.string().max(50).optional(),
      is_billable: z.boolean().optional(),
      color: z.string().max(20).optional(),
      active: z.boolean().optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const allowed: Record<string, any> = {};
      if (body.name        !== undefined) allowed.name        = body.name;
      if (body.category    !== undefined) allowed.category    = body.category;
      if (body.is_billable !== undefined) allowed.is_billable = body.is_billable;
      if (body.color       !== undefined) allowed.color       = body.color;
      if (body.active      !== undefined) allowed.active      = body.active;
      allowed.updated_at = new Date();
      const updated = await trx.updateTable('hr_tasks').set(allowed)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
      return updated;
    });
  });

  // ── Time Entries / Check-in ───────────────────────────────────

  fastify.get('/time/today', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const now = new Date();
      const timezone = await tenantTimezone(trx, user.tenant_id);
      const today = localDateKey(now, timezone);
      return trx.selectFrom('hr_time_entries')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        // A work interval can cross midnight. Keep the open entry visible so
        // the header can stop or switch it after the calendar date changes.
        .where((eb) => eb.or([eb('date', '=', today), eb('ended_at', 'is', null)]))
        .orderBy('started_at')
        .execute();
    });
  });

  fastify.get('/time/summary', async (req) => {
    const user = req.user;
    const q = req.query as any;
    return withTenant(user.tenant_id, async (trx) => {
      const timezone = await tenantTimezone(trx, user.tenant_id);
      const date = dateOnly(q.date || localDateKey(new Date(), timezone));
      const dayStart = localMidnight(date, timezone);
      const dayEnd = localMidnight(addCalendarDays(date, 1), timezone);
      const entries = await trx.selectFrom('hr_time_entries')
        .selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('started_at', '<', dayEnd)
        .where((eb) => eb.or([eb('ended_at', 'is', null), eb('ended_at', '>', dayStart)]))
        .execute();

      const rows = entries.map(entry => {
        const allocated = entry.work_timezone && entry.ended_at && entry.duration_minutes !== null
          ? splitIntervalByLocalDay(new Date(entry.started_at), new Date(entry.ended_at), entry.work_timezone)
            .find(part => part.date === date)?.minutes ?? 0
          : !entry.work_timezone && entry.date === date ? entry.duration_minutes ?? 0 : 0;
        return { ...entry, allocated_minutes: allocated };
      });
      const totalMin = rows.reduce((sum, entry) => sum + entry.allocated_minutes, 0);
      const billableMin = rows.reduce((sum, entry) => sum + (entry.is_billable ? entry.allocated_minutes : 0), 0);

      return {
        date,
        timezone,
        total_entries: rows.length,
        total_minutes: totalMin,
        billable_minutes: billableMin,
        unbillable_minutes: totalMin - billableMin,
        entries: rows,
      };
    });
  });

  fastify.post('/time/start', async (req) => {
    const user = req.user;
    const body = z.object({
      task_id: z.string().uuid().optional(),
      task_name: z.string().max(200).optional(),
      is_billable: z.boolean().optional(),
      entry_type: z.string().max(30).optional(),
      is_full_day: z.boolean().optional(),
      project_id: z.string().uuid().optional(),
      project_ref: z.string().max(100).optional(),
      notes: z.string().max(1000).optional(),
      work_item: z.object({
        app_id: z.string().trim().min(1).max(100),
        type: z.string().trim().min(1).max(100),
        id: z.string().trim().min(1).max(200),
      }).optional(),
    }).refine((value) => !(value.task_id && value.project_id), {
      message: 'A time interval can be linked to only one work item.',
    }).parse(req.body);
    const productEntitlement: Record<string, string> = { clearos: 'clearos', tuma: 'tuma', seal: 'seal', hudufreight: 'hudufreight', complyos: 'complyos', finops: 'finops' };
    const requestedProduct = body.work_item && productEntitlement[body.work_item.app_id];
    if (requestedProduct && !await tenantHasEntitlement(user.tenant_id, requestedProduct)) {
      throw Object.assign(new Error(`This workspace does not have ${body.work_item!.app_id} enabled.`), { statusCode: 403 });
    }
    if (requestedProduct && !await isLicensedForApp(user.tenant_id, user.sub, requestedProduct)) {
      throw Object.assign(new Error('You are not assigned access to this work item app.'), { statusCode: 403 });
    }
    return withTenant(user.tenant_id, async (trx) => {
      await lockEmployeeTime(trx, user.tenant_id, user.sub);

      let taskId = body.task_id;
      let projectId = body.project_id;
      let additionalWorkItem: Awaited<ReturnType<typeof resolveAdditionalWorkItem>> = null;
      if (body.work_item) {
        const { app_id, type, id } = body.work_item;
        if (['tuma.parcel', 'seal.task', 'hudufreight.booking', 'tasks.task', 'clearos.task', 'crm.task', 'support.ticket', 'finops.invoice', 'complyos.obligation'].includes(`${app_id}.${type}`)) {
          if (!z.string().uuid().safeParse(id).success) throw Object.assign(new Error('Invalid work-item ID.'), { statusCode: 400 });
          additionalWorkItem = await resolveAdditionalWorkItem(trx, user.tenant_id, user.sub, user.role, app_id, type, id, TS_MANAGER_ROLES);
          if (!additionalWorkItem) throw Object.assign(new Error(`Work-item type ${app_id}.${type} is not connected to Axis.`), { statusCode: 422 });
        } else if (app_id === 'nexushr' && type === 'task') {
          if (!z.string().uuid().safeParse(id).success) throw Object.assign(new Error('Invalid Axis task ID.'), { statusCode: 400 });
          if (taskId && taskId !== id) throw Object.assign(new Error('Conflicting task references.'), { statusCode: 400 });
          taskId = id;
        } else if ((app_id === 'clearos' && type === 'shipment') || (app_id === 'projects' && type === 'project')) {
          if (!z.string().uuid().safeParse(id).success) throw Object.assign(new Error('Invalid work-item ID.'), { statusCode: 400 });
          if (projectId && projectId !== id) throw Object.assign(new Error('Conflicting work-item references.'), { statusCode: 400 });
          projectId = id;
        } else {
          throw Object.assign(new Error(`Work-item type ${app_id}.${type} is not connected to Axis yet.`), { statusCode: 422 });
        }
      }

      if (taskId && projectId) throw Object.assign(new Error('A time interval can be linked to only one work item.'), { statusCode: 400 });
      if (additionalWorkItem && (body.task_id || body.project_id)) throw Object.assign(new Error('A time interval can be linked to only one work item.'), { statusCode: 400 });

      let task: { id: string; name: string; is_billable: boolean } | undefined;
      let workItem: { appId: string; type: string; id: string; ref: string | null; label: string } | null = additionalWorkItem;
      if (taskId) {
        task = await trx.selectFrom('hr_tasks').select(['id', 'name', 'is_billable'])
          .where('tenant_id', '=', user.tenant_id).where('id', '=', taskId).where('active', '=', true).executeTakeFirst();
        if (!task) throw Object.assign(new Error('Task not found in this workspace.'), { statusCode: 400 });
        if (body.is_billable === true && !task.is_billable) {
          throw Object.assign(new Error('This task is not configured as billable.'), { statusCode: 400 });
        }
        workItem = { appId: 'nexushr', type: 'task', id: task.id, ref: null, label: task.name };
      }

      if (projectId) {
        // Resolve and authorize the actual entity. A tenant match alone is not
        // enough to let a worker attribute time to another team's work.
        const requestedKind = body.work_item?.app_id === 'clearos' && body.work_item.type === 'shipment'
          ? 'shipment'
          : body.work_item?.app_id === 'projects' && body.work_item.type === 'project'
            ? 'project'
            : null;
        const shipment = requestedKind === 'project' ? undefined : await trx.selectFrom('shipment_cases')
          .select(['id', 'ref_number', 'goods_desc', 'assigned_to'])
          .where('tenant_id', '=', user.tenant_id).where('id', '=', projectId)
          .where('deleted_at', 'is', null).executeTakeFirst();
        if (shipment) {
          if (shipment.assigned_to !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
            throw Object.assign(new Error('You are not assigned to this shipment.'), { statusCode: 403 });
          }
          workItem = { appId: 'clearos', type: 'shipment', id: shipment.id, ref: shipment.ref_number, label: shipment.goods_desc || shipment.ref_number };
        } else {
          const project = await trx.selectFrom('projects').select(['id', 'name', 'owner_id'])
            .where('tenant_id', '=', user.tenant_id).where('id', '=', projectId).executeTakeFirst();
          if (!project || requestedKind === 'shipment') throw Object.assign(new Error('Project or shipment not found in this workspace.'), { statusCode: 400 });
          const membership = await trx.selectFrom('project_members').select('role')
            .where('tenant_id', '=', user.tenant_id).where('project_id', '=', project.id)
            .where('user_id', '=', user.sub).executeTakeFirst();
          const canAccess = project.owner_id === user.sub || !!membership || ADMIN_LIKE_ROLES.includes(user.role);
          if (!canAccess) throw Object.assign(new Error('You do not have access to this project.'), { statusCode: 403 });
          workItem = { appId: 'projects', type: 'project', id: project.id, ref: project.name, label: project.name };
        }
      }

      if (!taskId && body.is_billable === true) {
        throw Object.assign(new Error('Billable time must be linked to a task configured as billable.'), { statusCode: 400 });
      }
      const effectiveBillable = !!task?.is_billable && body.is_billable !== false;
      const now = new Date();
      const timezone = await tenantTimezone(trx, user.tenant_id);
      const today = localDateKey(now, timezone);
      // Settle previous entries under the employee lock before switching tasks.
      const openEntries = await trx.selectFrom('hr_time_entries').selectAll().where('tenant_id', '=', user.tenant_id).where('user_id', '=', user.sub).where('ended_at', 'is', null).execute();
      for (const entry of openEntries) {
        await trx.updateTable('hr_time_entries').set({ ...settleEntry(entry.started_at, now, entry.notes), updated_at: now })
          .where('tenant_id', '=', user.tenant_id).where('id', '=', entry.id).execute();
      }
      // Close any open entries first
      await trx.updateTable('hr_time_entries')
        .set({
          ended_at: new Date(),
          updated_at: new Date(),
        })
        .where('tenant_id', '=', user.tenant_id)
        .where('user_id', '=', user.sub)
        .where('ended_at', 'is', null)
        .execute();

      const created = await trx.insertInto('hr_time_entries').values({
        tenant_id: user.tenant_id,
        user_id: user.sub,
        task_id: task?.id || null,
        task_name: task?.name || (workItem?.appId === 'clearos' ? `Shipment: ${workItem.ref}` : workItem?.label || body.task_name || null),
        is_billable: effectiveBillable,
        entry_type: body.entry_type || 'TASK',
        date: today,
        is_full_day: body.is_full_day ?? false,
        started_at: now,
        last_ack_at: now,
        notes: body.notes || null,
        work_timezone: timezone,
        project_id: projectId || null,
        project_ref: workItem?.ref || (projectId ? body.project_ref || null : null),
        work_item_app_id: workItem?.appId || null,
        work_item_type: workItem?.type || null,
        work_item_id: workItem?.id || null,
        work_item_ref: workItem?.ref || null,
        work_item_label: workItem?.label || null,
      }).returningAll().executeTakeFirstOrThrow();

      // Logging task/shipment time from the header also marks you present on the
      // /nexushr/clock-in timesheet (no-op if a session is already open).
      await ensureAttendanceSessionOpen(trx, user.tenant_id, user.sub, now);

      return created;
    });
  });

  fastify.patch('/time/:id/stop', async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const stopBody = z.object({
      notes: z.string().max(1000).optional(),
    }).optional().parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const entry = await trx.selectFrom('hr_time_entries')
        .selectAll()
        .where('id', '=', id)
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      if (!entry) throw Object.assign(new Error('Entry not found'), { statusCode: 404 });
      // Stopping someone else's active clock session is a manager action, same
      // "own data or manager role" boundary as /clock-in/timesheet/submit above —
      // a plain staff account previously had no ownership check here at all.
      if (entry.user_id !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
        throw Object.assign(new Error('You can only stop your own time entry'), { statusCode: 403 });
      }

      if (entry.user_id !== user.sub && !await canReviewTime(trx, user, entry.user_id)) throw Object.assign(new Error('You may only stop timers for your reporting line.'), { statusCode: 403 });
      await lockEmployeeTime(trx, user.tenant_id, entry.user_id);
      const latest = await trx.selectFrom('hr_time_entries').selectAll().where('tenant_id', '=', user.tenant_id).where('id', '=', id).executeTakeFirstOrThrow();
      if (latest.ended_at) return latest;

      // A shift that ran past the statutory maximum working day was not ended
      // by anyone — recording `now - started_at` would have written 650 hours
      // of work onto a timesheet from one click. settleEntry stores the real
      // elapsed time for a normal shift and leaves it blank, with a note, for
      // one that was never clocked out.
      const endedAt = new Date();
      const initialNotes = entry.notes ?? null;
      const settled = settleEntry(entry.started_at as any, endedAt, initialNotes);
      const combinedNotes = stopBody?.notes
        ? (settled.notes ? `${settled.notes} — ${stopBody.notes}` : stopBody.notes)
        : settled.notes;

      const stopped = await trx.updateTable('hr_time_entries')
        .set({ ended_at: settled.ended_at, duration_minutes: settled.duration_minutes,
               notes: combinedNotes, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();

      // Checking out of your last task closes the attendance session too, so the
      // timesheet's clock-out matches when you actually stopped working.
      await closeAttendanceSessionIfIdle(trx, user.tenant_id, user.sub, new Date());

      return stopped;
    });
  });

  fastify.patch('/time/:id/ack', async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const entry = await trx.selectFrom('hr_time_entries').select(['user_id'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!entry) throw Object.assign(new Error('Entry not found'), { statusCode: 404 });
      if (entry.user_id !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
        throw Object.assign(new Error('You can only acknowledge your own time entry'), { statusCode: 403 });
      }
      return trx.updateTable('hr_time_entries')
        .set({ last_ack_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.patch('/time/:id/extend', async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const entry = await trx.selectFrom('hr_time_entries').select(['user_id'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!entry) throw Object.assign(new Error('Entry not found'), { statusCode: 404 });
      if (entry.user_id !== user.sub && !TS_MANAGER_ROLES.includes(user.role)) {
        throw Object.assign(new Error('You can only extend your own time entry'), { statusCode: 403 });
      }
      return trx.updateTable('hr_time_entries')
        .set({ is_full_day: true, is_extended: true, last_ack_at: new Date(), updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  // ── Profile Avatar ───────────────────────────────────────────

  fastify.patch('/profile/avatar', async (req) => {
    const user = req.user;
    const body = req.body as { avatar_url: string };
    if (!body.avatar_url) throw { statusCode: 400, message: 'avatar_url required' };
    return withTenant(user.tenant_id, async (trx) => {
      const updated = await trx.updateTable('users')
        .set({ avatar_url: body.avatar_url, updated_at: new Date() })
        .where('id', '=', user.sub)
        .where('tenant_id', '=', user.tenant_id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const { password_hash: _, ...safe } = updated as any;
      return safe;
    });
  });

  // Patch another staff member's avatar (admin only)
  fastify.patch('/staff/:id/avatar', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = req.body as { avatar_url: string };
    return withTenant(user.tenant_id, async (trx) => {
      await trx.updateTable('users')
        .set({ avatar_url: body.avatar_url, updated_at: new Date() })
        .where('id', '=', id)
        .where('tenant_id', '=', user.tenant_id)
        .execute();
      return { ok: true };
    });
  });

  // ── Staff Management ─────────────────────────────────────────

  fastify.get('/staff/stats', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (req) => {
    const user = req.user;
    const today = isoDate(new Date());
    const thisMonth = today.slice(0, 7);
    return withTenant(user.tenant_id, async (trx) => {
      const row = await sql<{ total: string; active: string; inactive: string }>`
        SELECT count(*)::text AS total,
               count(*) FILTER (WHERE active)::text AS active,
               count(*) FILTER (WHERE NOT active)::text AS inactive
        FROM users WHERE tenant_id = ${user.tenant_id} AND role NOT IN ('CUSTOMER','ORG')
      `.execute(trx);
      const onLeave = await sql<{ cnt: string }>`
        SELECT count(DISTINCT user_id)::text AS cnt FROM hr_leaves
        WHERE tenant_id = ${user.tenant_id} AND status = 'APPROVED'
          AND from_date <= ${today} AND to_date >= ${today}
      `.execute(trx);
      const hiredThisMonth = await sql<{ cnt: string }>`
        SELECT count(*)::text AS cnt FROM users
        WHERE tenant_id = ${user.tenant_id} AND role NOT IN ('CUSTOMER','ORG')
          AND created_at >= ${thisMonth + '-01'}
      `.execute(trx);
      const depts = await sql<{ cnt: string }>`
        SELECT count(DISTINCT department_id)::text AS cnt FROM users
        WHERE tenant_id = ${user.tenant_id} AND role NOT IN ('CUSTOMER','ORG') AND department_id IS NOT NULL
      `.execute(trx);
      const roles = await sql<{ cnt: string }>`
        SELECT count(DISTINCT role)::text AS cnt FROM users
        WHERE tenant_id = ${user.tenant_id} AND role NOT IN ('CUSTOMER','ORG')
      `.execute(trx);
      const r = row.rows[0];
      return {
        total: Number(r?.total ?? 0),
        active: Number(r?.active ?? 0),
        inactive: Number(r?.inactive ?? 0),
        onLeave: Number(onLeave.rows[0]?.cnt ?? 0),
        hiredThisMonth: Number(hiredThisMonth.rows[0]?.cnt ?? 0),
        departments: Number(depts.rows[0]?.cnt ?? 0),
        roles: Number(roles.rows[0]?.cnt ?? 0),
      };
    });
  });

  fastify.get('/staff', async (req) => {
    const user = req.user;
    // Optional ?search= — used by EntityPicker-driven people-pickers (e.g.
    // Sign's "tag a person" recipient picker) so a large staff list doesn't
    // have to ship in full just to search it; existing callers that omit
    // the param keep getting the full tenant list unchanged.
    const { search } = req.query as { search?: string };
    return withTenant(user.tenant_id, async (trx) => {
      const today = isoDate(new Date());
      const [users, onLeaveRows] = await Promise.all([
        trx.selectFrom('users')
          // avatar_url was not selected, which is why every staff row fell back
          // to initials while the header — reading the same column through
          // /auth/me — showed the picture.
          .leftJoin('hr_departments as dept', 'dept.id', 'users.department_id')
          .leftJoin('hr_designations as desig', 'desig.id', 'users.designation_id')
          .select(['users.id', 'users.name', 'users.email', 'users.phone', 'users.role',
                   'users.active', 'users.created_at', 'users.last_login_at', 'users.avatar_url',
                   'users.department_id', 'users.designation_id',
                   'dept.name as department_name', 'desig.title as designation_title'])
          .where('users.tenant_id', '=', user.tenant_id)
          // This is the platform's shared "internal people" picker — 28+
          // pages across CRM, Tasks, Chat, Calls, Sign and every app in
          // between call it for assignee/recipient/participant lists, not
          // just HR screens. With no role filter it also returned CUSTOMER
          // (and would return ORG/GUEST) rows: a customer's own portal login
          // showed up in "Manage Staff", could be assigned a department or
          // designation, picked as a deal owner, added to a team, or handed
          // a disciplinary case — anywhere in the app that lists "staff".
          .where('users.role', '!=', 'CUSTOMER')
          .where('users.role', '!=', 'ORG')
          .$if(!!search?.trim(), qb => qb.where(eb => eb.or([
            eb('users.name', 'ilike', `%${search!.trim()}%`),
            eb('users.email', 'ilike', `%${search!.trim()}%`),
          ])))
          .orderBy('users.name')
          .execute(),
        trx.selectFrom('hr_leaves')
          .select('user_id')
          .where('tenant_id', '=', user.tenant_id)
          .where('status', '=', 'APPROVED')
          .where('from_date', '<=', today)
          .where('to_date', '>=', today)
          .execute(),
      ]);
      const onLeaveIds = new Set(onLeaveRows.map(r => r.user_id));
      return users.map(u => ({
        ...u,
        status: !u.active ? 'INACTIVE' : onLeaveIds.has(u.id) ? 'ON_LEAVE' : 'ACTIVE',
        hireDate: u.created_at instanceof Date
          ? u.created_at.toISOString().split('T')[0]
          : String(u.created_at).split('T')[0],
        // Real names now that users.department_id/designation_id exist
        // (migration 398) — this used to be hardcoded '' for every row,
        // because there was nothing to join.
        dept: u.department_name ?? '',
        designation: u.designation_title ?? '',
      }));
    });
  });

  fastify.get('/staff/:id', async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    // This is the one place statutory identity/pay fields (basic_salary,
    // bank_account_no, national_id, etc.) leave the DB — every sub-resource
    // route below already gates on mayViewStaffRecord, but this original, most
    // sensitive endpoint never got the same check, leaving any authenticated
    // tenant member able to read a colleague's exact salary and banking
    // details by id. That was closed with a bare role check (any MANAGER),
    // which itself over-shared: the MANAGER role is an operations role, so
    // every manager still received every employee's pay and ID numbers.
    // Access is now tiered — see staffAccessLevel — and what a tier may not
    // see is removed from the response below, not merely hidden by the UI.
    const access = await staffAccessLevel(req, id);
    if (access === 'none') {
      reply.status(403);
      return { error: 'Not authorized to view this staff record.' };
    }
    return withTenant(user.tenant_id, async (trx) => {
      const staff = await trx.selectFrom('users')
        // Same omission as the staff list had: without avatar_url the profile
        // header falls back to initials for someone who has a picture.
        .leftJoin('hr_departments as dept', 'dept.id', 'users.department_id')
        .leftJoin('hr_designations as desig', 'desig.id', 'users.designation_id')
        .select(['users.id', 'users.name', 'users.email', 'users.phone', 'users.role',
                 'users.active', 'users.created_at', 'users.last_login_at', 'users.profile',
                 'users.avatar_url', 'users.department_id', 'users.designation_id',
                 'dept.name as department_name', 'desig.title as designation_title',
                 // Statutory identity and pay. Selected here rather than behind a
                 // second endpoint because the profile screen is the only place
                 // they are ever entered, and a field nobody can see is a field
                 // nobody fills in.
                 'users.hire_date', 'users.tax_residency', 'users.national_id', 'users.tax_id',
                 'users.social_security_no', 'users.health_insurance_no', 'users.pension_fund',
                 'users.basic_salary', 'users.pay_currency', 'users.pay_method',
                 'users.bank_name', 'users.bank_branch', 'users.bank_account_no', 'users.bank_account_name',
                 'users.mobile_money_provider', 'users.mobile_money_number'])
        .where('users.id', '=', id)
        .where('users.tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      if (!staff) throw Object.assign(new Error('Staff not found'), { statusCode: 404 });

      // The real reporting line, resolved from Org Chart — distinct from
      // profile.reports_to (a free-typed field on the profile screen, never
      // connected to the actual chart). Walks org_chart_nodes.parent_id up
      // from this person's own node past any unlinked placeholder roles
      // (a seeded "COO" with no user_id, say) until it finds the nearest
      // ancestor that IS a real person, capped at 20 hops so a corrupt
      // parent_id cycle can't loop forever.
      const orgChartManager = await (async () => {
        const ownNode = await trx.selectFrom('org_chart_nodes').select(['parent_id'])
          .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id).executeTakeFirst();
        let parentId = ownNode?.parent_id ?? null;
        for (let hop = 0; parentId && hop < 20; hop++) {
          const node: { user_id: string | null; parent_id: string | null; label: string } | undefined =
            await trx.selectFrom('org_chart_nodes').select(['user_id', 'parent_id', 'label'])
              .where('tenant_id', '=', user.tenant_id).where('id', '=', parentId).executeTakeFirst();
          if (!node) return null;
          if (node.user_id) {
            const manager = await trx.selectFrom('users').select(['id', 'name', 'email'])
              .where('id', '=', node.user_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
            return manager ? { id: manager.id, name: manager.name || manager.email } : { id: node.user_id, name: node.label };
          }
          parentId = node.parent_id;
        }
        return null;
      })();

      const today = isoDate(new Date());
      const [leaveSummary, attendanceSummary, recentLeaves, onLeaveNow] = await Promise.all([
        trx.selectFrom('hr_leaves').select((eb) => eb.fn.count<number>('id').as('c'))
          .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id)
          .where('status', '=', 'APPROVED').executeTakeFirst(),
        trx.selectFrom('hr_attendance').select((eb) => eb.fn.count<number>('id').as('c'))
          .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id)
          .where('status', '=', 'PRESENT').executeTakeFirst(),
        trx.selectFrom('hr_leaves')
          .select(['id', 'type', 'from_date', 'to_date', 'status', 'reason'])
          .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id)
          .orderBy('from_date', 'desc').limit(10).execute(),
        trx.selectFrom('hr_leaves').select((eb) => eb.fn.count<number>('id').as('c'))
          .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id)
          .where('status', '=', 'APPROVED')
          .where('from_date', '<=', today).where('to_date', '>=', today)
          .executeTakeFirst(),
      ]);

      // Withhold by tier, server-side. hire_date stays visible at every tier —
      // it drives hireDate below, which approvers need to reset a leave
      // allowance on the right day.

      // Audit PII access when high-sensitivity fields are being returned.
      if (access === 'full' || access === 'team') {
        const sensitiveFields = access === 'full'
          ? ['national_id', 'tax_id', 'social_security_no', 'health_insurance_no', 'basic_salary', 'bank_account_no', 'bank_account_name', 'mobile_money_number']
          : ['national_id', 'tax_id', 'social_security_no', 'health_insurance_no'];
        logPiiAccess({
          tenantId: user.tenant_id,
          accessorId: user.sub ?? (user as any).id ?? null,
          subjectId: id,
          subjectTable: 'users',
          subjectRecordId: id,
          fieldsAccessed: sensitiveFields,
          domain: access === 'full' ? 'PAYROLL' : 'IDENTITY',
          sensitivity: access === 'full' ? 'CRITICAL' : 'HIGH',
          purpose: 'HR_REVIEW',
          route: req.url,
          ...fromRequest(req),
        });
      }

      return {
        ...redactStaffRecord(staff, access),
        record_access: access,
        org_chart_manager: orgChartManager,
        status: !staff.active ? 'INACTIVE' : Number(onLeaveNow?.c ?? 0) > 0 ? 'ON_LEAVE' : 'ACTIVE',
        // The real hire date if one has been entered, and only then the row's
        // creation date. These are not interchangeable: the leave cycle is
        // counted from the employment anniversary, so showing "joined" as the
        // day somebody's account was made tells an approver the wrong date to
        // reset an allowance on. `hire_date_is_estimated` says which one this
        // is rather than letting the screen present a guess as a fact.
        hireDate: staff.hire_date
          ? String(staff.hire_date).split('T')[0]
          : staff.created_at instanceof Date
            ? staff.created_at.toISOString().split('T')[0]
            : String(staff.created_at).split('T')[0],
        hire_date_is_estimated: !staff.hire_date,
        stats: {
          approved_leaves: Number(leaveSummary?.c ?? 0),
          present_days: Number(attendanceSummary?.c ?? 0),
        },
        recent_leaves: recentLeaves,
      };
    });
  });

  /**
   * Statutory identity and payment details, which the payroll engine reads and
   * until now could only be set by SQL.
   *
   * Two rules the shape of this handler exists to enforce:
   *
   * 1. Everything is validated *before* anything is written. `withTenant` runs
   *    its callback in a transaction, and returning a 4xx from inside that
   *    callback returns normally — so the transaction commits and the rejected
   *    write is kept. A refusal that leaves half a change behind is worse than
   *    no validation at all, so the checks run outside it.
   *
   * 2. Pay is not the same permission as a phone number. A MANAGER may keep a
   *    team's contact and identity details current; setting what somebody earns
   *    or which account it lands in is an admin action. Splitting these means
   *    the field is editable by the people who should edit it rather than by
   *    everyone who can reach the screen.
   */
  // Pay and statutory identity numbers — one list each, shared by the read
  // redaction in GET /staff/:id and the write rules below, so what a role may
  // see and what it may change can't drift apart. Declared here, above
  // PAY_FIELDS, because that Set is built at registration time (a `const`
  // declared later in this file would still be in its temporal dead zone).
  const STAFF_PAY_FIELDS = [
    'basic_salary', 'pay_currency', 'pay_method', 'bank_name', 'bank_branch',
    'bank_account_no', 'bank_account_name', 'mobile_money_provider', 'mobile_money_number',
  ] as const;
  const STAFF_IDENTITY_NUMBER_FIELDS = [
    'tax_residency', 'national_id', 'tax_id', 'social_security_no', 'health_insurance_no', 'pension_fund',
  ] as const;
  const PAY_FIELDS = new Set<string>(STAFF_PAY_FIELDS);
  const IDENTITY_FIELDS = new Set([
    'tax_residency', 'national_id', 'tax_id', 'social_security_no',
    'health_insurance_no', 'pension_fund', 'hire_date',
  ]);
  const ENUMS: Record<string, readonly string[]> = {
    tax_residency: ['RESIDENT', 'NON_RESIDENT'],
    pension_fund: ['NSSF', 'PSSSF'],
    pay_method: ['BANK', 'MOBILE_MONEY', 'CASH'],
  };
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  fastify.patch('/staff/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = req.body as any;

    // Read and write follow one rule: a MANAGER who can't see somebody's
    // statutory identity numbers (see staffAccessLevel) shouldn't be able to
    // overwrite them blind either. Contact details and org placement below
    // keep their existing, broader manager access; admins and the person
    // themselves are unaffected.
    if (user.role === 'MANAGER' && user.sub !== id && [...IDENTITY_FIELDS].some(f => body[f] !== undefined)
        && !(await isInManagementChain(user.tenant_id, user.sub, id))) {
      return reply.status(403).send({ error: 'A manager can only edit identity details for people in their own reporting line.' });
    }
    // The echo of the updated row is subject to the same tiering as the GET.
    const patchAccess = await staffAccessLevel(req, id);

    const allowed: Record<string, any> = {};
    if (body.name  !== undefined) allowed.name  = body.name;
    if (body.phone !== undefined) allowed.phone = body.phone;
    // Org placement is contact/identity-level, not pay-level — a manager can
    // move someone between departments the same way they can update a phone
    // number, without the admin-only check PAY_FIELDS enforces below.
    if (body.department_id !== undefined) allowed.department_id = body.department_id || null;
    if (body.designation_id !== undefined) allowed.designation_id = body.designation_id || null;

    const canSetPay = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'].includes(user.role);
    for (const field of [...IDENTITY_FIELDS, ...PAY_FIELDS]) {
      if (body[field] === undefined) continue;
      if (PAY_FIELDS.has(field) && !canSetPay) {
        return reply.status(403).send({
          error: `Changing ${field} requires an administrator — a manager can edit identity and contact details, but not pay.`,
        });
      }
      const raw = body[field];
      // '' from an untouched form field means "cleared", not "set to empty".
      const value = raw === '' || raw === null ? null : raw;

      if (value !== null && ENUMS[field] && !ENUMS[field].includes(String(value))) {
        return reply.status(400).send({
          error: `${field} must be one of ${ENUMS[field].join(', ')} — got "${value}".`,
        });
      }
      if (field === 'hire_date' && value !== null && !ISO_DATE.test(String(value))) {
        return reply.status(400).send({ error: 'hire_date must be YYYY-MM-DD.' });
      }
      if (field === 'basic_salary' && value !== null) {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) {
          return reply.status(400).send({ error: 'basic_salary must be a number and cannot be negative.' });
        }
        allowed[field] = String(n);
        continue;
      }
      if (field === 'pay_currency' && value !== null) {
        const code = String(value).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(code)) {
          return reply.status(400).send({ error: 'pay_currency must be a three-letter code, such as TZS.' });
        }
        allowed[field] = code;
        continue;
      }
      allowed[field] = typeof value === 'string' ? value.trim() || null : value;
    }

    return withTenant(user.tenant_id, async (trx) => {
      if (body.profile !== undefined) {
        // Deep merge the profile json if it already exists, or just set it.
        // Tenant-scoped: without it this reads another tenant's profile and
        // merges the caller's keys into a copy of it.
        const current = await trx.selectFrom('users').select('profile')
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        allowed.profile = JSON.stringify({ ...(current?.profile as any || {}), ...body.profile });
      }
      // Confirm the department/designation is this tenant's own before
      // linking it — otherwise an id borrowed from another tenant would
      // pass the FK (it references hr_departments(id) globally) and only
      // RLS on hr_departments would stand between this and a cross-tenant
      // pointer sitting on a real employee row.
      if (allowed.department_id) {
        const dept = await trx.selectFrom('hr_departments').select('id')
          .where('id', '=', allowed.department_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!dept) return reply.status(404).send({ error: 'Department not found in this workspace.' });
      }
      if (allowed.designation_id) {
        const desig = await trx.selectFrom('hr_designations').select('id')
          .where('id', '=', allowed.designation_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!desig) return reply.status(404).send({ error: 'Designation not found in this workspace.' });
      }
      allowed.updated_at = new Date();
      const patched = await trx.updateTable('users').set(allowed)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      if (patched.numUpdatedRows === 0n) return reply.status(404).send({ error: 'Staff member not found' });
      const updated = await trx.selectFrom('users')
        .leftJoin('hr_departments as dept', 'dept.id', 'users.department_id')
        .leftJoin('hr_designations as desig', 'desig.id', 'users.designation_id')
        .select(['users.id', 'users.name', 'users.email', 'users.phone', 'users.role', 'users.active',
                    'users.profile', 'users.department_id', 'users.designation_id',
                    'dept.name as department_name', 'desig.title as designation_title',
                    'users.hire_date', 'users.tax_residency', 'users.national_id', 'users.tax_id',
                    'users.social_security_no', 'users.health_insurance_no', 'users.pension_fund',
                    'users.basic_salary', 'users.pay_currency', 'users.pay_method',
                    'users.bank_name', 'users.bank_branch', 'users.bank_account_no', 'users.bank_account_name',
                    'users.mobile_money_provider', 'users.mobile_money_number'])
        .where('users.id', '=', id).where('users.tenant_id', '=', user.tenant_id)
        .executeTakeFirstOrThrow();
      return { ...redactStaffRecord(updated, patchAccess), record_access: patchAccess, hire_date_is_estimated: !updated.hire_date };
    });
  });

  fastify.patch('/staff/:id/role', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    // CUSTOMER/ORG excluded — those have their own creation paths and a
    // fundamentally different auth shape (CUSTOMER ties to a customers.id,
    // ORG carries no tenant_id claim at all), not something to hand-set here.
    const { role } = z.object({
      role: z.enum(['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'TENANT_ADMIN', 'OFFICER']),
    }).parse(req.body);
    // An unvalidated role here previously let an ADMIN/TENANT_ADMIN (both
    // allowed to call this route) set SUPER_ADMIN on anyone in their own
    // tenant — platform-wide access self-granted from a single-tenant role.
    if (role === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
      return reply.status(403).send({ error: 'Only a SUPER_ADMIN can grant SUPER_ADMIN' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      const target = await trx.selectFrom('users').select('role')
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (target?.role === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
        return reply.status(403).send({ error: "Only a SUPER_ADMIN can change a SUPER_ADMIN's role" });
      }
      if ((target?.role as string) === 'OWNER' && user.role !== 'SUPER_ADMIN') {
        return reply.status(403).send({ error: "The workspace owner's role can't be changed here." });
      }
      if (!ADMIN_LIKE_ROLES.includes(role)) await assertNotLastAdmin(trx, user.tenant_id, id, 'Changing this role');
      const updated = await trx.updateTable('users').set({ role, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returning(['id', 'name', 'email', 'role'])
        .executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'Staff member not found' });
      await logActivity(trx, user.tenant_id, user.sub, `Changed role for ${updated.name} to ${role}`);
      // Role drives what a person can reach in every app on the platform, so
      // this is the one HR change other apps most need to hear about.
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'hr.staff_role_changed', sourceApp: 'nexushr', entityType: 'user', entityId: updated.id,
        payload: { userId: updated.id, name: updated.name, email: updated.email, role: updated.role, changedBy: user.sub, previous_role: target?.role ?? null, new_role: updated.role },
        actorId: user.sub,
      }).catch(err => console.error('[HR] staff_role_changed emit failed:', err?.message));
      return updated;
    });
  });

  fastify.patch('/staff/:id/status', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      if (!active) {
        if (id === user.sub) throw Object.assign(new Error("You can't deactivate your own account."), { statusCode: 409 });
        const target = await trx.selectFrom('users').select('role')
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (target?.role === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
          throw Object.assign(new Error("Only a SUPER_ADMIN can deactivate a SUPER_ADMIN."), { statusCode: 403 });
        }
        if ((target?.role as string) === 'OWNER' && user.role !== 'SUPER_ADMIN') {
          throw Object.assign(new Error("The workspace owner's account can't be deactivated here."), { statusCode: 403 });
        }
        await assertNotLastAdmin(trx, user.tenant_id, id, 'Deactivating this account');
      }
      const updated = await trx.updateTable('users').set({ active, updated_at: new Date() })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returning(['id', 'name', 'active'])
        .executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Staff member not found'), { statusCode: 404 });
      await logActivity(trx, user.tenant_id, user.sub, `${active ? 'Reactivated' : 'Deactivated'} staff member ${updated.name}`);
      // Deactivation has consequences elsewhere — open shipments and tasks
      // still assigned to this person need reassigning, which is exactly the
      // kind of hand-off a Studio automation should own. Split for the same
      // reason as the leave decision above: the literal type has to be visible
      // to check-triggers.ts.
      if (active) {
        await emitDomainEvent(trx, user.tenant_id, {
          type: 'hr.staff_reactivated', sourceApp: 'nexushr', entityType: 'user', entityId: updated.id,
          payload: { userId: updated.id, name: updated.name, active: updated.active, changedBy: user.sub },
        actorId: user.sub,
        }).catch(err => console.error('[HR] staff_reactivated emit failed:', err?.message));
      } else {
        await emitDomainEvent(trx, user.tenant_id, {
          type: 'hr.staff_deactivated', sourceApp: 'nexushr', entityType: 'user', entityId: updated.id,
          payload: { userId: updated.id, name: updated.name, active: updated.active, changedBy: user.sub },
        actorId: user.sub,
        }).catch(err => console.error('[HR] staff_deactivated emit failed:', err?.message));
      }
      return updated;
    });
  });

  // ── One person's record, tab by tab ──────────────────────────────────────
  //
  // The staff profile had twelve tabs and made two API calls. Everything past
  // Profile, Attendance, Leaves and Payroll rendered a placeholder, which reads
  // to a user as "there is nothing here" rather than "this was never built" —
  // and several of them do have real data behind them.
  //
  // Two of the twelve are deliberately not wired, and say so on screen rather
  // than showing an empty table:
  //
  //   Tasks     — `tasks` is a private to-do list, scoped to `user.sub`
  //               everywhere else in the app. Putting somebody's personal
  //               notes-to-self on an HR screen for their manager to read is a
  //               different product decision from showing their work, and not
  //               one to make silently while wiring up tabs.
  //   Projects  — derived here from time entries, which is the only real record
  //               of who worked on what. There is no projects table.

  /**
   * Your own record, or somebody whose record you are entitled to read.
   * Everything below is HR data about one person, so "the caller's tenant" is
   * necessary but not sufficient — a colleague is in your tenant too.
   */
  const HR_VIEWER_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'];
  const HR_ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'];

  /**
   * True when `callerId` sits anywhere above `targetId` in this tenant's Org
   * Chart — a direct manager or any skip-level ancestor — so "manager" means a
   * real reporting line, not merely holding the MANAGER role (which on this
   * platform is an operations role, not "line manager of everyone").
   * Recursive over org_chart_nodes.parent_id; UNION (not UNION ALL) so a
   * corrupt parent_id cycle terminates instead of looping. A person who isn't
   * placed on the chart at all has no manager here, so this fails closed.
   */
  async function isInManagementChain(tenantId: string, callerId: string, targetId: string): Promise<boolean> {
    return withTenant(tenantId, async (trx) => {
      const res = await sql<{ found: number }>`
        WITH RECURSIVE chain AS (
          SELECT id, parent_id, user_id FROM org_chart_nodes
           WHERE tenant_id = ${tenantId} AND user_id = ${targetId}
          UNION
          SELECT n.id, n.parent_id, n.user_id FROM org_chart_nodes n
            JOIN chain c ON n.id = c.parent_id
           WHERE n.tenant_id = ${tenantId}
        )
        SELECT 1 AS found FROM chain WHERE user_id = ${callerId} LIMIT 1`.execute(trx);
      return res.rows.length > 0;
    });
  }

  /**
   * How much of one person's HR record the caller may read:
   *   full      — themselves, or an admin: everything.
   *   team      — a MANAGER above them in the Org Chart: profile and identity
   *               details, NOT pay (the same split the PATCH route below already
   *               enforces — "pay is not the same permission as a phone number").
   *   directory — any other MANAGER: the profile header only, no pay and no
   *               statutory identity numbers.
   *   none      — everyone else.
   */
  type StaffAccess = 'full' | 'team' | 'directory' | 'none';
  async function staffAccessLevel(req: any, targetId: string): Promise<StaffAccess> {
    if (req.user.sub === targetId) return 'full';
    if (HR_ADMIN_ROLES.includes(req.user.role)) return 'full';
    if (req.user.role === 'MANAGER') {
      return (await isInManagementChain(req.user.tenant_id, req.user.sub, targetId)) ? 'team' : 'directory';
    }
    return 'none';
  }
  /** Removes what a tier may not see from a staff record. Used by every route
   *  that returns one (the GET and the PATCH's echo of the updated row) — a
   *  write response is a read too, and an earlier version of this let any
   *  MANAGER read anyone's pay by re-saving a phone number. */
  const redactStaffRecord = (record: Record<string, unknown>, access: StaffAccess): Record<string, unknown> => {
    const hidden: readonly string[] = access === 'full' ? []
      : access === 'team' ? STAFF_PAY_FIELDS
      : [...STAFF_PAY_FIELDS, ...STAFF_IDENTITY_NUMBER_FIELDS];
    const out = { ...record };
    for (const k of hidden) delete out[k];
    return out;
  };

  /** Sub-resources (leave, attendance, documents, …) need a real relationship —
   *  the directory-only tier doesn't open them. */
  const mayViewStaffRecord = async (req: any, targetId: string) => {
    const access = await staffAccessLevel(req, targetId);
    return access === 'full' || access === 'team';
  };

  /** Wraps a per-person read with the access rule and the tenant filter. */
  function staffRecordRoute(
    path: string,
    handler: (trx: any, req: any, targetId: string) => Promise<unknown>,
  ) {
    fastify.get(`/staff/:id${path}`, async (req: any, reply) => {
      const { id } = req.params as { id: string };
      if (path === '/compensation' && !canReadStaffPay(req.user,id)) return reply.status(403).send({error:'Compensation requires payroll access.'});
      const confidential = ['/documents','/contracts','/signature'].includes(path);
      const documentDelegate = ['/documents','/contracts'].includes(path) && await hasOrgPermission(req.user.tenant_id, req.user.sub, ORG_PERMISSIONS.HR_DOCUMENTS_MANAGE);
      if (confidential && req.user.sub !== id && !HR_ADMIN_ROLES.includes(req.user.role) && !documentDelegate) return reply.status(403).send({ error: 'Confidential personnel records require explicit HR access.' });
      if (!documentDelegate && path !== '/compensation' && !(await mayViewStaffRecord(req, id))) {
        return reply.status(403).send({ error: 'You can only open your own record, or your reports’ if you are their manager.' });
      }
      return withTenant(req.user.tenant_id, async (trx) => {
        // Confirm the person is in this tenant before reading anything keyed on
        // their id — otherwise every query below trusts an id from the URL.
        const exists = await trx.selectFrom('users').select('id')
          .where('id', '=', id).where('tenant_id', '=', req.user.tenant_id)
          .executeTakeFirst();
        if (!exists) return reply.status(404).send({ error: 'Staff not found' });
        if (path === '/compensation') logPiiAccess({...fromRequest(req),tenantId:req.user.tenant_id,accessorId:req.user.sub,subjectId:id,subjectTable:'users',subjectRecordId:id,fieldsAccessed:['basic_salary'],domain:'PAYROLL',sensitivity:'HIGH',route:req.routeOptions.url});
        return handler(trx, req, id);
      });
    });
  }

  staffRecordRoute('/timesheet', async (trx, req, id) => {
    const q = req.query as { from?: string; to?: string };
    let query = trx.selectFrom('hr_time_entries')
      .select(['id', 'date', 'task_name', 'project_ref', 'is_billable', 'duration_minutes',
               'started_at', 'ended_at', 'entry_type', 'notes'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id);
    if (q.from) query = query.where('date', '>=', q.from);
    if (q.to) query = query.where('date', '<=', q.to);
    return query.orderBy('date', 'desc').orderBy('started_at', 'desc').limit(200).execute();
  });

  staffRecordRoute('/projects', async (trx, req, id) => {
    // No projects table — this is what the time entries actually say. Entries
    // with no project are grouped as such rather than dropped, so the totals
    // here reconcile with the timesheet tab instead of quietly disagreeing.
    const rows = await trx.selectFrom('hr_time_entries')
      .select(['project_ref', 'is_billable', 'duration_minutes', 'date'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .execute();
    const byProject = new Map<string, { project: string; minutes: number; billable_minutes: number; entries: number; last_worked: string | null }>();
    for (const r of rows as any[]) {
      const key = r.project_ref || '(no project)';
      const acc = byProject.get(key) ?? { project: key, minutes: 0, billable_minutes: 0, entries: 0, last_worked: null };
      const mins = Number(r.duration_minutes ?? 0);
      acc.minutes += mins;
      if (r.is_billable) acc.billable_minutes += mins;
      acc.entries += 1;
      const d = r.date ? String(r.date).slice(0, 10) : null;
      if (d && (!acc.last_worked || d > acc.last_worked)) acc.last_worked = d;
      byProject.set(key, acc);
    }
    return [...byProject.values()].sort((a, b) => b.minutes - a.minutes);
  });

  staffRecordRoute('/documents', async (trx, req, id) =>
    trx.selectFrom('hr_documents')
      .select(['id', 'name', 'type', 'status', 'storage_key', 'created_at', 'updated_at'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .orderBy('created_at', 'desc')
      .execute());

  // Read-only view of a person's saved signature(s)/stamp(s) (sign_stamps,
  // migration 277) — self always allowed via the shared mayViewStaffRecord
  // check above, a manager/admin sees a colleague's the same way they see
  // any other staff-record tab. Writing is always self-only, by construction
  // (POST/DELETE /v1/sign/stamps/mine key off the caller's own JWT, not a
  // URL param), so there's no write route here.
  staffRecordRoute('/signature', async (trx, req, id) =>
    trx.selectFrom('sign_stamps').selectAll()
      .where('tenant_id', '=', req.user.tenant_id)
      .where('owner_type', '=', 'user').where('owner_user_id', '=', id)
      .orderBy('created_at', 'desc')
      .execute());

  staffRecordRoute('/tickets', async (trx, req, id) =>
    // Tickets assigned to this person — their workload, not tickets they raised.
    trx.selectFrom('support_tickets')
      .select(['id', 'ref_number', 'subject', 'status', 'priority', 'category',
               'created_at', 'resolved_at', 'sla_deadline'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('assigned_to', '=', id)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute());

  staffRecordRoute('/shift-roster', async (trx, req, id) => {
    const q = req.query as { from?: string; to?: string };
    let query = trx.selectFrom('hr_shift_assignments as a')
      .innerJoin('hr_shifts as s', 's.id', 'a.shift_id')
      .select(['a.id', 'a.date', 's.name as shift_name', 's.start_time', 's.end_time',
               's.break_minutes', 's.color', 's.grace_minutes'])
      .where('a.tenant_id', '=', req.user.tenant_id)
      .where('a.user_id', '=', id);
    if (q.from) query = query.where('a.date', '>=', q.from);
    if (q.to) query = query.where('a.date', '<=', q.to);
    return query.orderBy('a.date', 'desc').limit(120).execute();
  });

  staffRecordRoute('/activity', async (trx, req, id) =>
    trx.selectFrom('hr_activity_log')
      .select(['id', 'action', 'module', 'created_at'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute());

  /**
   * What this person's role actually lets them do.
   *
   * Derived from the role lists the route handlers really check, not from a
   * separate permissions model — there isn't one, and inventing a prettier
   * display of capabilities the code does not enforce would be worse than
   * showing nothing. If a `requireRole` list changes, this must change with it.
   */
  staffRecordRoute('/permissions', async (trx, req, id) => {
    const person = await trx.selectFrom('users').select(['role', 'active'])
      .where('id', '=', id).where('tenant_id', '=', req.user.tenant_id)
      .executeTakeFirstOrThrow();
    const role = person.role as string;
    const capabilities = [
      { label: 'Edit staff identity and contact details', roles: ['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN'] },
      { label: 'Set pay and payment details',             roles: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] },
      { label: 'Change a colleague’s role',           roles: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] },
      { label: 'Activate or deactivate staff',            roles: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] },
      { label: 'Approve or reject leave',                 roles: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'] },
      { label: 'Open a report’s HR record (managers: without pay)', roles: HR_VIEWER_ROLES },
      { label: 'See anyone’s pay and payment details',              roles: HR_ADMIN_ROLES },
    ].map(c => ({ label: c.label, granted: c.roles.includes(role) }));
    return { role, active: person.active, capabilities };
  });

  // ── Contracts and emergency contacts ─────────────────────────────────────

  const CONTRACT_TYPES = ['PERMANENT', 'FIXED_TERM', 'PROBATION', 'CASUAL', 'INTERNSHIP'];
  const ISO = /^\d{4}-\d{2}-\d{2}$/;

  staffRecordRoute('/contracts', async (trx, req, id) =>
    trx.selectFrom('hr_contracts')
      .select(['id', 'contract_type', 'start_date', 'end_date', 'reference', 'document_id', 'notes', 'created_at'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .orderBy('start_date', 'desc')
      .execute());

  staffRecordRoute('/emergency-contacts', async (trx, req, id) =>
    trx.selectFrom('hr_emergency_contacts')
      .select(['id', 'name', 'relationship', 'phone', 'alt_phone', 'address', 'is_primary'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .orderBy('is_primary', 'desc')
      .orderBy('name')
      .execute());

  staffRecordRoute('/coaching', async (trx, req, id) =>
    trx.selectFrom('hr_goals')
      .select(['id', 'title', 'description', 'goal_type', 'target_value', 'current_value',
               'unit', 'weight', 'due_date', 'status', 'parent_goal_id', 'created_at', 'updated_at'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('owner_id', '=', id)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute());

  staffRecordRoute('/performance', async (trx, req, id) =>
    trx.selectFrom('hr_review_instances as i')
      .innerJoin('hr_review_cycles as c', 'c.id', 'i.cycle_id')
      .select(['i.id', 'i.cycle_id', 'i.self_rating', 'i.manager_rating', 'i.final_rating',
               'i.calibration_notes', 'i.created_at', 'i.updated_at',
               'c.name as cycle_name', 'c.type as cycle_type',
               'c.start_date', 'c.end_date', 'c.status as cycle_status'])
      .where('i.tenant_id', '=', req.user.tenant_id)
      .where('i.user_id', '=', id)
      .orderBy('c.start_date', 'desc')
      .limit(50)
      .execute());

  staffRecordRoute('/compensation', async (trx, req, id) =>
    trx.selectFrom('hr_compensations')
      .select(['id', 'effective_date', 'end_date', 'base_salary', 'currency', 'pay_frequency', 'created_at'])
      .where('tenant_id', '=', req.user.tenant_id)
      .where('user_id', '=', id)
      .orderBy('effective_date', 'desc')
      .execute());

  fastify.post<{ Params: { id: string } }>('/staff/:id/contracts',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.HR_DOCUMENTS_MANAGE,'SUPER_ADMIN','ADMIN','TENANT_ADMIN') },
    async (req, reply) => {
      const user = req.user;
      const { id } = req.params;
      const b = (req.body ?? {}) as any;

      // Everything checked before the transaction opens — a 4xx returned from
      // inside withTenant returns normally, so the transaction commits.
      const type = String(b.contract_type ?? '').toUpperCase();
      if (!CONTRACT_TYPES.includes(type)) {
        return reply.status(400).send({ error: `contract_type must be one of ${CONTRACT_TYPES.join(', ')}.` });
      }
      if (!ISO.test(String(b.start_date ?? ''))) {
        return reply.status(400).send({ error: 'start_date must be YYYY-MM-DD.' });
      }
      const end = b.end_date ? String(b.end_date) : null;
      if (end && !ISO.test(end)) return reply.status(400).send({ error: 'end_date must be YYYY-MM-DD.' });
      // The rule the whole table turns on, refused here with a reason rather
      // than surfacing as a CHECK violation the caller cannot act on.
      if (type !== 'PERMANENT' && !end) {
        return reply.status(400).send({
          error: `A ${type.toLowerCase().replace('_', '-')} contract must say when it ends — that is what makes it not permanent.`,
        });
      }
      if (type === 'PERMANENT' && end) {
        return reply.status(400).send({ error: 'A permanent contract has no end date. Use fixed-term if it ends.' });
      }
      if (end && end < String(b.start_date)) {
        return reply.status(400).send({ error: 'end_date cannot be before start_date.' });
      }

      return withTenant(user.tenant_id, async (trx) => {
        const person = await trx.selectFrom('users').select('id')
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!person) return reply.status(404).send({ error: 'Staff not found' });

        return trx.insertInto('hr_contracts').values({
          tenant_id: user.tenant_id, user_id: id,
          contract_type: type as any,
          start_date: String(b.start_date),
          end_date: end,
          reference: b.reference ? String(b.reference).trim() : null,
          notes: b.notes ? String(b.notes).trim() : null,
        }).returningAll().executeTakeFirstOrThrow();
      });
    });

  fastify.post<{ Params: { id: string } }>('/staff/:id/emergency-contacts',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.HR_DOCUMENTS_MANAGE,'SUPER_ADMIN','ADMIN','TENANT_ADMIN') },
    async (req, reply) => {
      const user = req.user;
      const { id } = req.params;
      const b = (req.body ?? {}) as any;
      const name = String(b.name ?? '').trim();
      const phone = String(b.phone ?? '').trim();
      if (!name) return reply.status(400).send({ error: 'A name is required.' });
      // A contact with no number is not a contact.
      if (!phone) return reply.status(400).send({ error: 'A phone number is required — that is the point of the record.' });

      return withTenant(user.tenant_id, async (trx) => {
        const person = await trx.selectFrom('users').select('id')
          .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!person) return reply.status(404).send({ error: 'Staff not found' });

        // One primary per person, cleared here rather than by a partial unique
        // index that would make a routine save fail mid-edit.
        if (b.is_primary) {
          await trx.updateTable('hr_emergency_contacts').set({ is_primary: false })
            .where('tenant_id', '=', user.tenant_id).where('user_id', '=', id).execute();
        }
        return trx.insertInto('hr_emergency_contacts').values({
          tenant_id: user.tenant_id, user_id: id, name, phone,
          relationship: b.relationship ? String(b.relationship).trim() : null,
          alt_phone: b.alt_phone ? String(b.alt_phone).trim() : null,
          address: b.address ? String(b.address).trim() : null,
          is_primary: !!b.is_primary,
        }).returningAll().executeTakeFirstOrThrow();
      });
    });

  fastify.delete<{ Params: { id: string; contractId: string } }>('/staff/:id/contracts/:contractId',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') },
    async (req, reply) => {
      const user = req.user;
      return withTenant(user.tenant_id, async (trx) => {
        const res = await trx.deleteFrom('hr_contracts')
          .where('id', '=', req.params.contractId)
          .where('user_id', '=', req.params.id)
          .where('tenant_id', '=', user.tenant_id)
          .executeTakeFirst();
        if (!Number(res.numDeletedRows)) return reply.status(404).send({ error: 'Contract not found' });
        return reply.status(204).send();
      });
    });

  fastify.delete<{ Params: { id: string; contactId: string } }>('/staff/:id/emergency-contacts/:contactId',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') },
    async (req, reply) => {
      const user = req.user;
      return withTenant(user.tenant_id, async (trx) => {
        const res = await trx.deleteFrom('hr_emergency_contacts')
          .where('id', '=', req.params.contactId)
          .where('user_id', '=', req.params.id)
          .where('tenant_id', '=', user.tenant_id)
          .executeTakeFirst();
        if (!Number(res.numDeletedRows)) return reply.status(404).send({ error: 'Contact not found' });
        return reply.status(204).send();
      });
    });

  /**
   * GET /v1/hr/contracts/expiring?days=30
   *
   * The query the table exists for. A fixed-term contract that quietly runs out
   * is a person working without one, which is an employment-law problem rather
   * than a data one — so already-expired contracts are included, not filtered
   * out for being in the past. Those are the urgent ones.
   */
  fastify.get('/contracts/expiring', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const days = Math.min(Math.max(Number((req.query as any)?.days) || 30, 1), 365);
    const horizon = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);

    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('hr_contracts as c')
        .innerJoin('users as u', 'u.id', 'c.user_id')
        .select(['c.id', 'c.contract_type', 'c.start_date', 'c.end_date', 'c.reference',
                 'u.id as user_id', 'u.name as user_name', 'u.email as user_email'])
        .where('c.tenant_id', '=', user.tenant_id)
        .where('c.end_date', 'is not', null)
        .where('c.end_date', '<=', horizon)
        // Only people still employed here — a former employee's expired
        // contract is not something anyone needs to act on.
        .where('u.active', '=', true)
        .orderBy('c.end_date', 'asc')
        .execute();

      return rows.map(r => {
        const end = String(r.end_date);
        const daysLeft = Math.round((new Date(end).getTime() - new Date(today).getTime()) / 86400000);
        return { ...r, days_left: daysLeft, already_expired: daysLeft < 0 };
      });
    });
  });

  // ── My Active Shipments (for check-in widget) ────────────────

  // Product work items are returned only when both the tenant and the
  // employee are entitled to that app. Assignment is repeated here and in
  // /time/start; this list is a picker aid, never authorization by itself.
  // ── Unified Work Items across apps (for check-in widget & timesheets) ────
  fastify.get('/time/work-items', async (req) => {
    const user = req.user;
    const products = [
      ['clearos', 'clearos'],
      ['tasks', 'tasks'],
      ['tuma', 'tuma'],
      ['seal', 'seal'],
      ['hudufreight', 'hudufreight'],
      ['crm', 'crm'],
      ['support', 'bliss'],
      ['finops', 'finops'],
      ['complyos', 'complyos'],
    ] as const;

    const enabledApps = (await Promise.all(products.map(async ([appId, entitlement]) => {
      // Base workspace apps like tasks are available to all tenants
      if (appId === 'tasks') return appId;
      const entitled = await tenantHasEntitlement(user.tenant_id, entitlement);
      if (!entitled) return null;
      const licensed = await isLicensedForApp(user.tenant_id, user.sub, entitlement);
      return licensed ? appId : null;
    }))).filter((appId): appId is Exclude<typeof appId, null> => appId !== null);

    const manager = TS_MANAGER_ROLES.includes(user.role as any) || ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'].includes(user.role);

    const items = await withTenant(user.tenant_id, async (trx) => {
      const result: Array<{
        app_id: string;
        app_name: string;
        type: string;
        id: string;
        ref: string | null;
        label: string;
        subtitle?: string | null;
        status?: string | null;
        is_billable: boolean;
      }> = [];

      // 1. ClearOS Clearance Tasks
      if (enabledApps.includes('clearos')) {
        let q = trx.selectFrom('shipment_tasks')
          .leftJoin('shipment_cases', 'shipment_cases.id', 'shipment_tasks.shipment_id')
          .select([
            'shipment_tasks.id', 'shipment_tasks.title', 'shipment_tasks.status',
            'shipment_tasks.priority', 'shipment_tasks.assigned_to', 'shipment_tasks.service_name',
            'shipment_cases.ref_number as shipment_ref',
          ])
          .where('shipment_tasks.tenant_id', '=', user.tenant_id)
          .where('shipment_tasks.status', 'not in', ['complete', 'completed', 'cancelled', 'closed'])
          .orderBy('shipment_tasks.created_at', 'desc')
          .limit(40);
        if (!manager) q = q.where('shipment_tasks.assigned_to', '=', user.sub);
        const rows = await q.execute();
        for (const row of rows) {
          result.push({
            app_id: 'clearos',
            app_name: 'ClearOS',
            type: 'task',
            id: row.id,
            ref: row.shipment_ref || null,
            label: row.title,
            subtitle: row.shipment_ref ? `Shipment: ${row.shipment_ref}` : (row.service_name || 'Clearance task'),
            status: row.status ? row.status.replace(/_/g, ' ') : 'Pending',
            is_billable: false,
          });
        }
      }

      // 2. Tasks OS (Workspace Tasks & Projects)
      if (enabledApps.includes('tasks')) {
        let q = trx.selectFrom('tasks')
          .select(['id', 'title', 'notes', 'status', 'priority', 'completed', 'assignee_id', 'user_id', 'is_billable'])
          .where('tenant_id', '=', user.tenant_id)
          .where('completed', '=', false)
          .where('deleted_at', 'is', null)
          .orderBy('created_at', 'desc')
          .limit(40);
        if (!manager) {
          q = q.where((eb: any) => eb.or([eb('assignee_id', '=', user.sub), eb('user_id', '=', user.sub)]));
        }
        const rows = await q.execute();
        for (const row of rows) {
          result.push({
            app_id: 'tasks',
            app_name: 'Tasks',
            type: 'task',
            id: row.id,
            ref: null,
            label: row.title,
            subtitle: row.notes ? row.notes.slice(0, 60) : 'Workspace task',
            status: row.status || 'Open',
            is_billable: !!row.is_billable,
          });
        }
      }

      // 3. CRM Tasks
      if (enabledApps.includes('crm')) {
        let q = trx.selectFrom('crm_tasks')
          .select(['id', 'title', 'subject_type', 'subject_id', 'done', 'assigned_to', 'created_by'])
          .where('tenant_id', '=', user.tenant_id)
          .where('subject_type', 'in', ['deal', 'lead'])
          .where('done', '=', false)
          .orderBy('created_at', 'desc')
          .limit(30);
        if (!manager) {
          q = q.where((eb: any) => eb.or([eb('assigned_to', '=', user.sub), eb('created_by', '=', user.sub)]));
        }
        const rows = await q.execute();
        for (const row of rows) {
          result.push({
            app_id: 'crm',
            app_name: 'CRM',
            type: 'task',
            id: row.id,
            ref: null,
            label: row.title,
            subtitle: row.subject_type ? `CRM ${row.subject_type.toUpperCase()}` : 'CRM sales task',
            status: 'Pending',
            is_billable: false,
          });
        }
      }

      // 4. Support Tickets
      if (enabledApps.includes('support')) {
        let q = trx.selectFrom('support_tickets')
          .select(['id', 'ref_number', 'subject', 'status', 'priority', 'assigned_to', 'category'])
          .where('tenant_id', '=', user.tenant_id)
          .where('status', 'not in', ['RESOLVED', 'CLOSED'])
          .orderBy('created_at', 'desc')
          .limit(30);
        if (!manager) q = q.where('assigned_to', '=', user.sub);
        const rows = await q.execute();
        for (const row of rows) {
          result.push({
            app_id: 'support',
            app_name: 'Support',
            type: 'ticket',
            id: row.id,
            ref: row.ref_number,
            label: row.subject,
            subtitle: row.category ? `Category: ${row.category}` : 'Customer ticket',
            status: row.status ? row.status.replace(/_/g, ' ') : 'Open',
            is_billable: false,
          });
        }
      }

      // 5. Tuma Courier Parcels
      if (enabledApps.includes('tuma')) {
        let query = trx.selectFrom('tuma_parcels')
          .select(['id', 'parcel_number', 'name', 'description', 'status', 'created_by', 'dispatcher_id', 'offloader_id', 'deliverer_id'])
          .where('tenant_id', '=', user.tenant_id)
          .where('status', 'not in', ['DELIVERED', 'PICKED_UP', 'CANCELED'])
          .orderBy('created_at', 'desc')
          .limit(40);
        if (!manager) query = query.where((eb: any) => eb.or([
          eb('created_by', '=', user.sub), eb('dispatcher_id', '=', user.sub), eb('offloader_id', '=', user.sub), eb('deliverer_id', '=', user.sub),
        ]));
        for (const row of await query.execute()) {
          result.push({
            app_id: 'tuma',
            app_name: 'Tuma',
            type: 'parcel',
            id: row.id,
            ref: row.parcel_number,
            label: row.name || row.description || `Parcel ${row.parcel_number}`,
            subtitle: row.description || 'Courier parcel delivery',
            status: row.status ? row.status.replace(/_/g, ' ') : 'Pending',
            is_billable: false,
          });
        }
      }

      // 6. Seal Security Tasks
      if (enabledApps.includes('seal')) {
        let query = trx.selectFrom('seal_tasks')
          .select(['id', 'title', 'status', 'assigned_to', 'created_by'])
          .where('tenant_id', '=', user.tenant_id)
          .where('status', 'not in', ['complete', 'blocked', 'cancelled'])
          .orderBy('created_at', 'desc')
          .limit(40);
        if (!manager) query = query.where((eb: any) => eb.or([eb('assigned_to', '=', user.sub), eb('created_by', '=', user.sub)]));
        for (const row of await query.execute()) {
          result.push({
            app_id: 'seal',
            app_name: 'Seal',
            type: 'task',
            id: row.id,
            ref: null,
            label: row.title,
            subtitle: 'Security inspection task',
            status: row.status || 'Active',
            is_billable: false,
          });
        }
      }

      // 7. HuduFreight Bookings
      if (enabledApps.includes('hudufreight')) {
        let query = trx.selectFrom('freight_bookings')
          .select(['id', 'booking_number', 'cargo_desc', 'status', 'created_by'])
          .where('tenant_id', '=', user.tenant_id)
          .where('status', 'not in', ['CANCELLED', 'CANCELED'])
          .orderBy('created_at', 'desc')
          .limit(40);
        if (!manager) query = query.where('created_by', '=', user.sub);
        for (const row of await query.execute()) {
          result.push({
            app_id: 'hudufreight',
            app_name: 'Freight',
            type: 'booking',
            id: row.id,
            ref: row.booking_number,
            label: row.cargo_desc || row.booking_number,
            subtitle: 'Cargo freight booking',
            status: row.status || 'Booked',
            is_billable: false,
          });
        }
      }

      // 8. Sales invoices / billing follow-ups
      if (enabledApps.includes('finops')) {
        const rows = await trx.selectFrom('sales_invoices')
          .leftJoin('customers', 'customers.id', 'sales_invoices.customer_id')
          .select(['sales_invoices.id', 'sales_invoices.invoice_number', 'sales_invoices.status', 'customers.name as customer_name'])
          .where('sales_invoices.tenant_id', '=', user.tenant_id)
          .where(sql<boolean>`lower(sales_invoices.status) in ('draft', 'pending', 'sent')`)
          .orderBy('sales_invoices.created_at', 'desc')
          .limit(25)
          .execute();
        for (const row of rows) {
          result.push({
            app_id: 'finops',
            app_name: 'FinOps',
            type: 'invoice',
            id: row.id,
            ref: row.invoice_number,
            label: `Invoice: ${row.invoice_number}`,
            subtitle: row.customer_name ? `${row.customer_name} • Billing reconciliation` : 'Billing follow-up',
            status: row.status ? row.status.toUpperCase() : 'Pending',
            is_billable: false,
          });
        }
      }

      // 9. ComplyOS Obligations
      if (enabledApps.includes('complyos')) {
        const rows = await trx.selectFrom('comply_obligations')
          .select(['id', 'name', 'obligation_code', 'status', 'due_date'])
          .where('tenant_id', '=', user.tenant_id)
          .where('status', 'not in', ['completed', 'cancelled', 'compliant'])
          .orderBy('due_date', 'asc')
          .limit(20)
          .execute();
        for (const row of rows) {
          result.push({
            app_id: 'complyos',
            app_name: 'Custodia',
            type: 'obligation',
            id: row.id,
            ref: row.obligation_code || null,
            label: row.name,
            subtitle: 'Compliance filing obligation',
            status: row.status || 'Due',
            is_billable: false,
          });
        }
      }

      return result;
    });

    return { apps: enabledApps, items };
  });

  fastify.get('/my-shipments', async (req) => {
    const user = req.user as any;
    const manager = TS_MANAGER_ROLES.includes(user.role as any) || ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'].includes(user.role);
    return withTenant(user.tenant_id, async (trx) => {
      let query = trx.selectFrom('shipment_cases')
        .leftJoin('customers', 'customers.id', 'shipment_cases.customer_id')
        .select([
          'shipment_cases.id', 'shipment_cases.ref_number', 'shipment_cases.goods_desc',
          'shipment_cases.stage', 'shipment_cases.type',
          'customers.name as customer_name',
        ])
        .where('shipment_cases.tenant_id', '=', user.tenant_id)
        .where(sql<boolean>`upper(shipment_cases.stage) not in ('COMPLETED', 'CANCELLED', 'CLOSED')`)
        .where('shipment_cases.deleted_at', 'is', null);

      if (!manager) {
        query = query.where('shipment_cases.assigned_to', '=', user.sub);
      }

      const rows = await query.orderBy('shipment_cases.created_at', 'desc').limit(50).execute();
      return rows;
    });
  });

  // ── Ops Summary (CommandCenter dashboard) ─────────────────────

  fastify.get('/ops-summary', async (req) => {
    const user = req.user as any;
    return withTenant(user.tenant_id, async (trx) => {
      const today = isoDate(new Date());
      const [checkedIn, activeShipments, pendingTasks] = await Promise.all([
        trx.selectFrom('hr_time_entries')
          .select(sql<number>`count(distinct user_id)`.as('count'))
          .where('tenant_id', '=', user.tenant_id)
          .where('date', '=', today)
          .where('ended_at', 'is', null)
          .executeTakeFirst(),
        trx.selectFrom('shipment_cases')
          .select((eb) => eb.fn.countAll<number>().as('count'))
          .where('tenant_id', '=', user.tenant_id)
          .where(sql<boolean>`upper(stage) not in ('COMPLETED', 'CANCELLED', 'CLOSED', 'DELIVERY')`).where('deleted_at', 'is', null)
          .executeTakeFirst(),
        trx.selectFrom('shipment_tasks')
          .select((eb) => eb.fn.countAll<number>().as('count'))
          .where('tenant_id', '=', user.tenant_id)
          .where('status', '=', 'open')
          .executeTakeFirst(),
      ]);
      return {
        checked_in: Number(checkedIn?.count ?? 0),
        active_shipments: Number(activeShipments?.count ?? 0),
        pending_tasks: Number(pendingTasks?.count ?? 0),
      };
    });
  });

  // ── Tools Overview (aggregated real-time metrics) ─────────────

  fastify.get('/tools-overview', async (req) => {
    const user = req.user;
    const now = new Date();
    return withTenant(user.tenant_id, trx => workforceMetrics(trx, user.tenant_id, isoDate(now), new Date(now.getFullYear(), now.getMonth(), 1)));
  });

  // ── Teams ─────────────────────────────────────────────────────

  fastify.get('/teams', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      const teams = await trx.selectFrom('hr_teams as t')
        .leftJoin('users as u', 'u.id', 't.lead_user_id')
        .select(['t.id', 't.name', 't.lead_user_id', 'u.name as lead_name', 't.created_at'])
        .where('t.tenant_id', '=', user.tenant_id)
        .orderBy('t.name')
        .execute();
      const members = await trx.selectFrom('hr_team_members as m')
        .innerJoin('users as u', 'u.id', 'm.user_id')
        .select(['m.team_id', 'm.user_id', 'u.name as user_name'])
        .execute();
      return teams.map(t => ({ ...t, members: members.filter(m => m.team_id === t.id) }));
    });
  });

  fastify.post('/teams', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const body = z.object({
      name: z.string().trim().min(1).max(200),
      lead_user_id: z.string().uuid().nullish(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      await assertOwnedRef(trx, 'users', body.lead_user_id, user.tenant_id, 'Team lead');
      await assertNoDuplicate(trx, 'hr_teams', 'name', body.name, user.tenant_id, null, 'A team with that name already exists.');
      const team = await trx.insertInto('hr_teams').values({
        tenant_id: user.tenant_id, name: body.name, lead_user_id: body.lead_user_id || null,
      }).returningAll().executeTakeFirstOrThrow();
      await logActivity(trx, user.tenant_id, user.sub, `Created team ${team.name}`);
      return team;
    });
  });

  // A team could be created and have members added/removed, but never renamed,
  // re-led or deleted — a mistyped team was permanent.
  fastify.patch('/teams/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const body = z.object({
      name: z.string().trim().min(1).max(200).optional(),
      lead_user_id: z.string().uuid().nullable().optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const allowed: Record<string, any> = {};
      if (body.name !== undefined)         allowed.name = body.name;
      if (body.lead_user_id !== undefined) allowed.lead_user_id = body.lead_user_id;
      if (Object.keys(allowed).length === 0) throw Object.assign(new Error('Nothing to update'), { statusCode: 400 });
      await assertOwnedRef(trx, 'users', body.lead_user_id, user.tenant_id, 'Team lead');
      if (body.name !== undefined) await assertNoDuplicate(trx, 'hr_teams', 'name', body.name, user.tenant_id, id, 'A team with that name already exists.');
      const updated = await trx.updateTable('hr_teams').set(allowed)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst();
      if (!updated) throw Object.assign(new Error('Team not found'), { statusCode: 404 });
      await logActivity(trx, user.tenant_id, user.sub, `Updated team ${updated.name}`);
      return updated;
    });
  });

  fastify.delete('/teams/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const team = await trx.selectFrom('hr_teams').select(['id', 'name'])
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!team) throw Object.assign(new Error('Team not found'), { statusCode: 404 });
      await trx.deleteFrom('hr_team_members').where('team_id', '=', id).execute();
      await trx.deleteFrom('hr_teams').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      await logActivity(trx, user.tenant_id, user.sub, `Deleted team ${team.name}`);
      return { ok: true };
    });
  });

  fastify.post('/teams/:id/members', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as any;
    const { user_id } = z.object({ user_id: z.string().uuid() }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const team = await trx.selectFrom('hr_teams').select('id').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!team) throw Object.assign(new Error('Team not found'), { statusCode: 404 });
      // user_id previously wasn't checked against this tenant — hr_team_members
      // has no tenant_id of its own, only team_id, so an unvalidated user_id
      // could attach a completely unrelated tenant's user to this team.
      const member = await trx.selectFrom('users').select('id').where('id', '=', user_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!member) return reply.status(404).send({ error: 'User not found' });
      return trx.insertInto('hr_team_members').values({ team_id: id, user_id })
        .onConflict(oc => oc.columns(['team_id', 'user_id']).doNothing())
        .returningAll().executeTakeFirst();
    });
  });

  fastify.delete('/teams/:id/members/:userId', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id, userId } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const team = await trx.selectFrom('hr_teams').select('id').where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!team) throw Object.assign(new Error('Team not found'), { statusCode: 404 });
      await trx.deleteFrom('hr_team_members').where('team_id', '=', id).where('user_id', '=', userId).execute();
      return { ok: true };
    });
  });

  // ── Invitations ───────────────────────────────────────────────

  fastify.get('/invitations', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_invitations as i')
        .leftJoin('users as u', 'u.id', 'i.invited_by')
        .select(['i.id', 'i.email', 'i.role', 'i.status', 'i.expires_at', 'i.created_at', 'u.name as invited_by_name'])
        .where('i.tenant_id', '=', user.tenant_id)
        .orderBy('i.created_at', 'desc')
        .execute();
    });
  });

  fastify.post('/invitations', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req, reply) => {
    const user = req.user;
    // Same reasoning as PATCH /staff/:id/role above: this route is reachable
    // by MANAGER/ADMIN/TENANT_ADMIN, not just SUPER_ADMIN, and the invite's
    // role becomes the real role the moment it's accepted (accept-invite
    // reads it straight off this row) — an unvalidated role here was just as
    // real a SUPER_ADMIN-self-grant path as the direct role-change endpoint.
    const body = z.object({
      email: z.string().trim().email().max(320),
      role: z.enum(['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'TENANT_ADMIN', 'OFFICER']),
    }).parse(req.body);
    if (body.role === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
      return reply.status(403).send({ error: 'Only a SUPER_ADMIN can invite a SUPER_ADMIN' });
    }
    // Seat-limit enforcement (migration 635) — portal users don't count against seats
    if ((body.role as string) !== 'CUSTOMER') {
      const { checkSeatLimit } = await import('../lib/plan-limits.js');
      const check = await checkSeatLimit(user.tenant_id);
      if (!check.allowed) return reply.status(403).send({ error: check.message });
    }
    return withTenant(user.tenant_id, async (trx) => {
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const invite = await trx.insertInto('hr_invitations').values({
        tenant_id: user.tenant_id, email: body.email, role: body.role,
        token, invited_by: user.sub, expires_at: expiresAt,
      }).returningAll().executeTakeFirstOrThrow();

      const acceptUrl = `${env.OPS_BOARD_URL}/accept-invite?token=${token}`;
      await MailService.enqueueTemplated(user.tenant_id, 'hr.staff_invitation', body.email, { role: body.role, acceptUrl }, 'hr')
        .catch(() => { /* invite row exists regardless; resend is available */ });

      await logActivity(trx, user.tenant_id, user.sub, `Invited ${body.email} as ${body.role}`);
      /**
       * Also to the event stream, not only the HR log.
       *
       * Role changes and deactivations already emit; an invitation did not, so
       * the one governance action that *adds* somebody to the workspace was
       * the one missing from the workspace activity feed.
       */
      await emitDomainEvent(trx, user.tenant_id, {
        type: 'hr.staff_invited', sourceApp: 'workspace', entityType: 'user', entityId: invite.id,
        payload: { email: body.email, role: body.role },
        actorId: user.sub,
      }).catch(err => console.error('[HR] staff_invited emit failed:', err?.message));
      return invite;
    });
  });

  fastify.post('/invitations/:id/resend', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      const invite = await trx.selectFrom('hr_invitations').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!invite) throw Object.assign(new Error('Invitation not found'), { statusCode: 404 });
      const acceptUrl = `${env.OPS_BOARD_URL}/accept-invite?token=${invite.token}`;
      await MailService.enqueueTemplated(user.tenant_id, 'hr.staff_invitation_reminder', invite.email, { acceptUrl }, 'hr')
        .catch(() => {});
      return { ok: true };
    });
  });

  fastify.delete('/invitations/:id', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    return withTenant(user.tenant_id, async (trx) => {
      await trx.updateTable('hr_invitations').set({ status: 'REVOKED' })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute();
      return { ok: true };
    });
  });

  // ── Delete Requests ───────────────────────────────────────────

  fastify.get('/delete-requests', { preHandler: requireRole('SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_delete_requests as d')
        .innerJoin('users as u', 'u.id', 'd.user_id')
        .leftJoin('users as r', 'r.id', 'd.requested_by')
        .select(['d.id', 'd.reason', 'd.status', 'd.created_at', 'u.name as user_name', 'u.email as user_email', 'r.name as requested_by_name'])
        .where('d.tenant_id', '=', user.tenant_id)
        .orderBy('d.created_at', 'desc')
        .execute();
    });
  });

  // A manager can request this on someone else's behalf, or a user can
  // request their own account be deactivated (Ondi's Personal ▸ Privacy
  // page — self-service, no manager needed) — same table, same approval
  // workflow either way, just two different requesters.
  fastify.post('/delete-requests', async (req, reply) => {
    const user = req.user;
    const body = z.object({ user_id: z.string().uuid(), reason: z.string().max(2000).optional() }).parse(req.body);
    const isSelf = body.user_id === user.sub;
    if (!isSelf && !['SUPER_ADMIN', 'MANAGER', 'ADMIN', 'TENANT_ADMIN'].includes(user.role)) {
      return reply.status(403).send({ error: 'You can only request deactivation for your own account.' });
    }
    return withTenant(user.tenant_id, async (trx) => {
      // user_id previously wasn't checked against this tenant before insert.
      const target = await trx.selectFrom('users').select('id').where('id', '=', body.user_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!target) return reply.status(404).send({ error: 'Employee not found' });
      const created = await trx.insertInto('hr_delete_requests').values({
        tenant_id: user.tenant_id, user_id: body.user_id, requested_by: user.sub, reason: body.reason || null,
      }).returningAll().executeTakeFirstOrThrow();
      if (isSelf) await recordAuthEvent(user.tenant_id, user.sub, 'account_deactivation_requested', { metadata: { request_id: created.id } });
      return created;
    });
  });

  // Self-scoped — the plain GET above returns every request in the tenant
  // (deliberately, for the admin-facing NexusHR queue) which would leak
  // other people's names/emails/reasons to a regular user's own Privacy
  // page if reused here.
  fastify.get('/delete-requests/mine', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, trx => trx.selectFrom('hr_delete_requests')
      .select(['id', 'reason', 'status', 'created_at'])
      .where('tenant_id', '=', user.tenant_id)
      .where('user_id', '=', user.sub)
      .orderBy('created_at', 'desc')
      .execute());
  });

  fastify.patch('/delete-requests/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const { status } = z.object({ status: z.enum(['APPROVED', 'REJECTED']) }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      const reqRow = await trx.selectFrom('hr_delete_requests').selectAll()
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!reqRow) throw Object.assign(new Error('Delete request not found'), { statusCode: 404 });

      const updated = await trx.updateTable('hr_delete_requests').set({
        status, decided_by: user.sub, decided_at: new Date(),
      }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();

      if (status === 'APPROVED') {
        await trx.updateTable('users').set({ active: false, updated_at: new Date() })
          .where('id', '=', reqRow.user_id).where('tenant_id', '=', user.tenant_id).execute();
      }
      await logActivity(trx, user.tenant_id, user.sub, `${status === 'APPROVED' ? 'Approved' : 'Rejected'} delete request for user ${reqRow.user_id}`);
      return updated;
    });
  });

  // ── Login History & Devices ───────────────────────────────────

  fastify.get('/login-history', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_login_history as l')
        .innerJoin('users as u', 'u.id', 'l.user_id')
        .select(['l.id', 'l.ip', 'l.user_agent', 'l.status', 'l.created_at', 'u.name as user_name'])
        .where('l.tenant_id', '=', user.tenant_id)
        .orderBy('l.created_at', 'desc')
        .limit(200)
        .execute();
    });
  });

  fastify.get('/devices', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_devices as d')
        .innerJoin('users as u', 'u.id', 'd.user_id')
        .select(['d.id', 'd.device_label', 'd.device_type', 'd.trusted', 'd.last_used_at', 'u.name as user_name'])
        .where('d.tenant_id', '=', user.tenant_id)
        .orderBy('d.last_used_at', 'desc')
        .execute();
    });
  });

  fastify.patch('/devices/:id', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') }, async (req) => {
    const user = req.user;
    const { id } = req.params as any;
    const { trusted } = z.object({ trusted: z.boolean() }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) => {
      return trx.updateTable('hr_devices').set({ trusted })
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  // ── Activity Log ──────────────────────────────────────────────

  fastify.get('/activity-log', { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER') }, async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) => {
      return trx.selectFrom('hr_activity_log as a')
        .leftJoin('users as u', 'u.id', 'a.user_id')
        .select(['a.id', 'a.action', 'a.module', 'a.created_at', 'u.name as user_name'])
        .where('a.tenant_id', '=', user.tenant_id)
        .orderBy('a.created_at', 'desc')
        .limit(200)
        .execute();
    });
  });
}
