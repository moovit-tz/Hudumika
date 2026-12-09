import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import crypto from 'node:crypto';
import { withTenant } from '../db/client.js';
import { isCustomerOrFleet, isManager } from '../middleware/auth.js';

const uuid = z.string().uuid();

/** Strip private workshop internals before returning any record to a customer or fleet rep */
function sanitizeBookingForCustomer(row: any) {
  if (!row) return row;
  const { internal_notes: _in, internal_cost_breakdown: _ic, ...safe } = row;
  return safe;
}

type BookingAction = 'assign' | 'accept' | 'inspect' | 'send_estimate' | 'approve_estimate' | 'decline_estimate'
  | 'start_work' | 'complete' | 'partial_complete' | 'reschedule' | 'cancel';
type Actor = 'customer' | 'provider' | 'staff';

/** The states each action may start from (docs/gereji booking lifecycle). */
export const TRANSITION_FROM: Record<BookingAction, string[]> = {
  assign: ['requested', 'assigned', 'accepted', 'rescheduled'],
  accept: ['requested', 'assigned', 'rescheduled'],
  inspect: ['accepted'],
  send_estimate: ['accepted', 'in_inspection'],
  approve_estimate: ['estimated'],
  decline_estimate: ['estimated'],
  start_work: ['accepted', 'in_inspection', 'approved'],
  complete: ['in_progress'],
  partial_complete: ['in_progress'],
  reschedule: ['requested', 'assigned', 'accepted', 'rescheduled', 'estimated', 'approved'],
  cancel: ['requested', 'assigned', 'accepted', 'in_inspection', 'estimated', 'approved', 'rescheduled'],
};
const ACTION_STATUS: Record<BookingAction, string> = {
  assign: 'assigned', accept: 'accepted', inspect: 'in_inspection', send_estimate: 'estimated',
  approve_estimate: 'approved', decline_estimate: 'declined', start_work: 'in_progress', complete: 'completed',
  partial_complete: 'partially_completed', reschedule: 'rescheduled', cancel: 'cancelled',
};
const ALL_ACTIONS = Object.keys(TRANSITION_FROM) as BookingAction[];
export const ACTOR_ACTIONS: Record<Actor, Set<BookingAction>> = {
  customer: new Set<BookingAction>(['approve_estimate', 'decline_estimate', 'reschedule', 'cancel']),
  provider: new Set<BookingAction>(ALL_ACTIONS.filter(a => !['assign', 'approve_estimate', 'decline_estimate'].includes(a))),
  staff: new Set<BookingAction>(ALL_ACTIONS),
};
export const EDITABLE_STATUSES = ['requested', 'assigned', 'accepted', 'rescheduled'];

export function bookingActor(user: { role: string }): Actor {
  const r = String(user.role).toUpperCase();
  if (r === 'CUSTOMER' || r === 'FLEET_REP') return 'customer';
  if (r === 'CONTRACTOR' || r === 'INDEPENDENT_FUNDI') return 'provider';
  return 'staff';
}

async function isWorkspaceUser(trx: any, tenantId: string, userId: string): Promise<boolean> {
  const r = await sql<any>`SELECT 1 FROM users WHERE tenant_id = ${tenantId}::uuid AND id = ${userId}::uuid`.execute(trx);
  return r.rows.length > 0;
}

/** The booking if this user may act on it (same visibility rules as the list), else null. */
async function loadAccessibleBooking(trx: any, user: { sub: string; tenant_id: string; role: string }, id: string, lock = false) {
  const r = String(user.role).toUpperCase();
  const t = user.tenant_id;
  const u = user.sub;
  const res = await sql<any>`
    SELECT b.* FROM gereji_service_bookings b
    WHERE b.tenant_id = ${t}::uuid AND b.id = ${id}::uuid
      AND (
        ${r} NOT IN ('CUSTOMER','FLEET_REP','CONTRACTOR','INDEPENDENT_FUNDI')
        OR (${r} = 'CUSTOMER' AND EXISTS (
          SELECT 1 FROM gereji_profiles p WHERE p.tenant_id = b.tenant_id AND p.customer_id = b.customer_id
            AND p.user_id = ${u}::uuid AND p.profile_type = 'customer' AND p.status = 'active'))
        OR (${r} = 'FLEET_REP' AND EXISTS (
          SELECT 1 FROM gereji_fleet_authorizations fa WHERE fa.tenant_id = b.tenant_id AND fa.asset_id = b.asset_id
            AND fa.fleet_rep_user_id = ${u}::uuid AND fa.status = 'active' AND (fa.expires_at IS NULL OR fa.expires_at > now())))
        OR (${r} IN ('CONTRACTOR','INDEPENDENT_FUNDI') AND (
          b.assigned_provider_id = ${u}::uuid OR EXISTS (
            SELECT 1 FROM gereji_contractor_assignments ca WHERE ca.tenant_id = b.tenant_id AND ca.contractor_user_id = ${u}::uuid
              AND ca.booking_id = b.id AND ca.status IN ('pending','accepted') AND ca.ends_at > now())))
      )
    ${lock ? sql`FOR UPDATE OF b` : sql``}
  `.execute(trx);
  return res.rows[0] ?? null;
}

export async function bookingsRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List bookings (customers see only their own; fleet reps see only explicitly authorized assets;
  // contractors see only active non-revoked assignments; staff see workspace bookings)
  server.get('/bookings', async (request) => {
    const q = z.object({
      status: z.string().optional(),
      industry_key: z.string().optional(),
    }).parse(request.query);
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const role = String(request.gerejiUser.role).toUpperCase();

    return withTenant(tenantId, async (trx) => {
      if (role === 'CUSTOMER') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull
          FROM gereji_service_bookings b
          JOIN gereji_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          JOIN gereji_profiles p ON p.customer_id = b.customer_id AND p.tenant_id = b.tenant_id
          WHERE b.tenant_id = ${tenantId}::uuid
            AND p.user_id = ${userId}::uuid AND p.profile_type = 'customer' AND p.status = 'active'
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows.map(sanitizeBookingForCustomer) };
      }

      if (role === 'FLEET_REP') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull
          FROM gereji_service_bookings b
          JOIN gereji_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          JOIN gereji_fleet_authorizations fa
            ON fa.asset_id = b.asset_id AND fa.tenant_id = b.tenant_id
           AND fa.fleet_rep_user_id = ${userId}::uuid
           AND fa.status = 'active'
           AND (fa.expires_at IS NULL OR fa.expires_at > now())
          WHERE b.tenant_id = ${tenantId}::uuid
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows.map(sanitizeBookingForCustomer) };
      }

      if (role === 'CONTRACTOR' || role === 'INDEPENDENT_FUNDI') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, c.name AS customer_name
          FROM gereji_service_bookings b
          JOIN gereji_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          JOIN customers c ON c.id = b.customer_id AND c.tenant_id = b.tenant_id
          WHERE b.tenant_id = ${tenantId}::uuid
            AND (
              b.assigned_provider_id = ${userId}::uuid
              OR EXISTS (
                SELECT 1 FROM gereji_contractor_assignments ca
                WHERE ca.tenant_id = b.tenant_id AND ca.contractor_user_id = ${userId}::uuid
                  AND ca.booking_id = b.id AND ca.status IN ('pending','accepted') AND ca.ends_at > now()
              )
            )
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows };
      }

      const res = await sql<any>`
        SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, c.name AS customer_name
        FROM gereji_service_bookings b
        JOIN gereji_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
        JOIN customers c ON c.id = b.customer_id AND c.tenant_id = b.tenant_id
        WHERE b.tenant_id = ${tenantId}::uuid
          AND (${q.status ?? null}::text IS NULL OR b.status = ${q.status ?? null})
          AND (${q.industry_key ?? null}::text IS NULL OR b.industry_key = ${q.industry_key ?? null})
        ORDER BY b.created_at DESC
        LIMIT 250
      `.execute(trx);
      return { bookings: res.rows };
    });
  });

  // Create a booking (from customer portal, from reminder action, or by staff/fundi)
  server.post('/bookings', async (request, reply) => {
    const body = z.object({
      customer_id: uuid,
      asset_id: uuid,
      industry_key: z.string().trim().default('cars'),
      source_reminder_id: uuid.optional().nullable(),
      requested_tasks: z.array(z.object({
        service_item_id: uuid.optional().nullable(),
        task_code: z.string().optional(),
        title: z.string().min(2),
      })).default([]),
      preferred_date: z.string().datetime({ offset: true }).optional().nullable(),
      assigned_provider_id: uuid.optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const bookingNum = `BK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const created = await withTenant(tenantId, async (trx) => {
      const a = await sql<any>`SELECT id, owner_customer_id FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!a.rows[0]) throw Object.assign(new Error('Asset not found in this workspace'), { statusCode: 400 });

      const c = await sql<any>`SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid`.execute(trx);
      if (!c.rows[0]) throw Object.assign(new Error('Customer not found in this workspace'), { statusCode: 400 });
      if (String(request.gerejiUser.role).toUpperCase() === 'CUSTOMER') {
        const own = await sql<any>`SELECT 1 FROM gereji_profiles WHERE tenant_id = ${tenantId}::uuid AND user_id = ${actorId}::uuid
          AND customer_id = ${body.customer_id}::uuid AND profile_type = 'customer' AND status = 'active'`.execute(trx);
        if (!own.rows[0]) throw Object.assign(new Error('You can only book for your own account'), { statusCode: 403 });
      }

      const ins = await sql<any>`
        INSERT INTO gereji_service_bookings (
          tenant_id, booking_number, customer_id, asset_id, industry_key,
          source_reminder_id, requested_tasks, preferred_date, status,
          assigned_provider_id, created_by
        ) VALUES (
          ${tenantId}::uuid, ${bookingNum}, ${body.customer_id}::uuid, ${body.asset_id}::uuid,
          ${body.industry_key}, ${body.source_reminder_id ?? null}::uuid,
          ${JSON.stringify(body.requested_tasks)}::jsonb,
          ${body.preferred_date ?? null}::timestamptz,
          ${body.assigned_provider_id ? 'assigned' : 'requested'},
          ${body.assigned_provider_id ?? null}::uuid, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      const bk = ins.rows[0];

      // If booked from a reminder, link & mark reminder acted on so no duplicate follow-ups fire
      if (body.source_reminder_id) {
        await sql`
          UPDATE gereji_service_reminders
          SET action_booking_id = ${bk.id}::uuid, delivery_state = 'cancelled',
              cancelled_reason = 'Customer booked service from reminder', updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.source_reminder_id}::uuid
        `.execute(trx);
      }

      return bk;
    });

    return reply.status(201).send({
      booking: isCustomerOrFleet(request.gerejiUser) ? sanitizeBookingForCustomer(created) : created,
    });
  });

  // Transition booking lifecycle. Each action is only legal from the listed states, and each
  // actor may only use the actions that are theirs (customers decide estimates; providers do the work).
  server.post('/bookings/:id/transition', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      action: z.enum([
        'assign', 'accept', 'inspect', 'send_estimate', 'approve_estimate', 'decline_estimate',
        'start_work', 'complete', 'partial_complete', 'reschedule', 'cancel',
      ]),
      assigned_provider_id: uuid.optional().nullable(),
      preferred_date: z.string().datetime({ offset: true }).optional().nullable(),
      inspection_findings: z.array(z.any()).optional(),
      internal_notes: z.string().max(2000).optional().nullable(),
      internal_cost_breakdown: z.record(z.string(), z.any()).optional(),
      customer_estimate_total: z.number().nonnegative().optional(),
      completion_evidence: z.array(z.any()).optional(),
      reason: z.string().trim().max(500).optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const actor = bookingActor(request.gerejiUser);
    if (!ACTOR_ACTIONS[actor].has(body.action)) {
      return reply.status(403).send({ error: `You can't ${body.action.replace(/_/g, ' ')} a booking.` });
    }
    if (body.action === 'send_estimate' && !(body.customer_estimate_total && body.customer_estimate_total > 0)) {
      return reply.status(400).send({ error: 'Enter the estimate amount.' });
    }
    if (body.action === 'reschedule' && !body.preferred_date) return reply.status(400).send({ error: 'Choose the new date.' });
    if (body.action === 'assign' && !body.assigned_provider_id) return reply.status(400).send({ error: 'Choose who to assign.' });
    if (body.action === 'cancel' && !body.reason) return reply.status(400).send({ error: 'Give a reason for cancelling.' });

    const result = await withTenant(tenantId, async (trx) => {
      const cur = await loadAccessibleBooking(trx, request.gerejiUser, id, true);
      if (!cur) return { status: 404 as const, error: 'Booking not found' };
      if (!TRANSITION_FROM[body.action].includes(cur.status)) {
        return { status: 409 as const, error: `A ${cur.status.replace(/_/g, ' ')} booking can't ${body.action.replace(/_/g, ' ')}.` };
      }
      if (body.assigned_provider_id && !(await isWorkspaceUser(trx, tenantId, body.assigned_provider_id))) {
        return { status: 400 as const, error: 'That person is not in this workspace.' };
      }

      let nextEstStatus = cur.estimate_status;
      let signedBy = cur.signed_off_by;
      let signedAt = cur.signed_off_at;
      const nextStatus = ACTION_STATUS[body.action];
      if (body.action === 'send_estimate') nextEstStatus = 'sent';
      if (body.action === 'approve_estimate') nextEstStatus = 'approved';
      if (body.action === 'decline_estimate') nextEstStatus = 'declined';
      if (body.action === 'complete' || body.action === 'partial_complete') { signedBy = actorId; signedAt = new Date().toISOString(); }
      const note = body.reason
        ? [cur.internal_notes, `${body.action === 'cancel' ? 'Cancelled' : 'Note'} ${new Date().toISOString().slice(0, 10)}: ${body.reason}`].filter(Boolean).join('\n')
        : body.internal_notes ?? null;

      const upd = await sql<any>`
        UPDATE gereji_service_bookings SET
          status = ${nextStatus},
          assigned_provider_id = COALESCE(${body.assigned_provider_id ?? null}::uuid, assigned_provider_id),
          preferred_date = COALESCE(${body.preferred_date ?? null}::timestamptz, preferred_date),
          inspection_findings = COALESCE(${body.inspection_findings ? JSON.stringify(body.inspection_findings) : null}::jsonb, inspection_findings),
          internal_notes = COALESCE(${note}, internal_notes),
          internal_cost_breakdown = COALESCE(${body.internal_cost_breakdown ? JSON.stringify(body.internal_cost_breakdown) : null}::jsonb, internal_cost_breakdown),
          customer_estimate_total = COALESCE(${body.customer_estimate_total ?? null}, customer_estimate_total),
          estimate_status = ${nextEstStatus},
          estimate_decided_at = CASE WHEN ${body.action} IN ('approve_estimate','decline_estimate') THEN now() ELSE estimate_decided_at END,
          completion_evidence = COALESCE(${body.completion_evidence ? JSON.stringify(body.completion_evidence) : null}::jsonb, completion_evidence),
          signed_off_by = ${signedBy}::uuid,
          signed_off_at = ${signedAt}::timestamptz,
          updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);
      return { status: 200 as const, booking: upd.rows[0] };
    });

    if (result.status !== 200) return reply.status(result.status).send({ error: result.error });
    return {
      booking: isCustomerOrFleet(request.gerejiUser) ? sanitizeBookingForCustomer(result.booking) : result.booking,
    };
  });

  server.get('/bookings/:id', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const row = await withTenant(request.gerejiUser.tenant_id, (trx) => loadAccessibleBooking(trx, request.gerejiUser, id));
    if (!row) return reply.status(404).send({ error: 'Booking not found' });
    return { booking: isCustomerOrFleet(request.gerejiUser) ? sanitizeBookingForCustomer(row) : row };
  });

  // Edit a booking that hasn't started: tasks, date, notes, and (staff) who it's assigned to.
  server.patch('/bookings/:id', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      requested_tasks: z.array(z.object({
        service_item_id: uuid.optional().nullable(),
        task_code: z.string().optional(),
        title: z.string().trim().min(2),
      })).optional(),
      preferred_date: z.string().datetime({ offset: true }).optional().nullable(),
      internal_notes: z.string().max(2000).optional().nullable(),
      assigned_provider_id: uuid.optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actor = bookingActor(request.gerejiUser);
    if (actor === 'customer' && (body.internal_notes !== undefined || body.assigned_provider_id !== undefined)) {
      return reply.status(403).send({ error: 'Only the workshop can change notes or the assigned provider.' });
    }
    if (actor === 'provider' && body.assigned_provider_id !== undefined) {
      return reply.status(403).send({ error: 'Only the workshop can reassign a booking.' });
    }

    const result = await withTenant(tenantId, async (trx) => {
      const cur = await loadAccessibleBooking(trx, request.gerejiUser, id, true);
      if (!cur) return { status: 404 as const, error: 'Booking not found' };
      if (!EDITABLE_STATUSES.includes(cur.status)) {
        return { status: 409 as const, error: `A ${cur.status.replace(/_/g, ' ')} booking can no longer be edited.` };
      }
      if (body.assigned_provider_id && !(await isWorkspaceUser(trx, tenantId, body.assigned_provider_id))) {
        return { status: 400 as const, error: 'That person is not in this workspace.' };
      }
      const nextStatus = body.assigned_provider_id && cur.status === 'requested' ? 'assigned'
        : body.assigned_provider_id === null && cur.status === 'assigned' ? 'requested' : cur.status;
      const upd = await sql<any>`
        UPDATE gereji_service_bookings SET
          requested_tasks = COALESCE(${body.requested_tasks ? JSON.stringify(body.requested_tasks) : null}::jsonb, requested_tasks),
          preferred_date = CASE WHEN ${body.preferred_date !== undefined} THEN ${body.preferred_date ?? null}::timestamptz ELSE preferred_date END,
          internal_notes = CASE WHEN ${body.internal_notes !== undefined} THEN ${body.internal_notes ?? null} ELSE internal_notes END,
          assigned_provider_id = CASE WHEN ${body.assigned_provider_id !== undefined} THEN ${body.assigned_provider_id ?? null}::uuid ELSE assigned_provider_id END,
          status = ${nextStatus},
          updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);
      return { status: 200 as const, booking: upd.rows[0] };
    });
    if (result.status !== 200) return reply.status(result.status).send({ error: result.error });
    return { booking: isCustomerOrFleet(request.gerejiUser) ? sanitizeBookingForCustomer(result.booking) : result.booking };
  });

  // Issue a Digital Service Card (customer-safe record with sign-off, findings, deferred work, next due)
  server.post('/service-cards', async (request, reply) => {
    if (isCustomerOrFleet(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only authorized service providers can issue service cards' });
    }
    const body = z.object({
      asset_id: uuid,
      customer_id: uuid.optional().nullable(),
      booking_id: uuid.optional().nullable(),
      job_card_id: uuid.optional().nullable(),
      provider_name: z.string().trim().min(2).max(160).optional(),
      service_date: z.string().datetime({ offset: true }).optional(),
      meter_reading: z.number().nonnegative().optional().nullable(),
      meter_unit: z.string().default('km'),
      template_snapshot: z.record(z.string(), z.any()).default({}),
      components_serviced: z.array(z.any()).default([]),
      parts_fitted: z.array(z.any()).default([]),
      findings: z.string().max(4000).optional().nullable(),
      deferred_work: z.array(z.any()).default([]),
      next_due_summary: z.array(z.any()).default([]),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const actorName = request.gerejiUser.name || 'Authorized Technician';
    const cardNumber = `DSC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const created = await withTenant(tenantId, async (trx) => {
      const a = await sql<any>`SELECT id, owner_customer_id, current_meter, meter_type FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!a.rows[0]) throw Object.assign(new Error('Asset not found in this workspace'), { statusCode: 400 });

      const ins = await sql<any>`
        INSERT INTO gereji_digital_service_cards (
          tenant_id, card_number, asset_id, customer_id, booking_id, job_card_id,
          provider_name, provider_user_id, service_date, meter_reading, meter_unit,
          template_snapshot, components_serviced, parts_fitted, findings,
          deferred_work, next_due_summary, signed_off_by, signed_off_name, signed_off_at
        ) VALUES (
          ${tenantId}::uuid, ${cardNumber}, ${body.asset_id}::uuid,
          ${body.customer_id ?? a.rows[0].owner_customer_id ?? null}::uuid,
          ${body.booking_id ?? null}::uuid, ${body.job_card_id ?? null}::uuid,
          ${body.provider_name ?? (request.gerejiUser.name || request.gerejiUser.email || "Service provider")}, ${actorId}::uuid,
          ${body.service_date ?? new Date().toISOString()}::timestamptz,
          ${body.meter_reading ?? Number(a.rows[0].current_meter ?? 0)},
          ${body.meter_unit || a.rows[0].meter_type || 'km'},
          ${JSON.stringify(body.template_snapshot)}::jsonb,
          ${JSON.stringify(body.components_serviced)}::jsonb,
          ${JSON.stringify(body.parts_fitted)}::jsonb,
          ${body.findings ?? null},
          ${JSON.stringify(body.deferred_work)}::jsonb,
          ${JSON.stringify(body.next_due_summary)}::jsonb,
          ${actorId}::uuid, ${actorName}, now()
        )
        RETURNING *
      `.execute(trx);
      return ins.rows[0];
    });

    return reply.status(201).send({ card: created });
  });

  // Append-only auditable amendment on a signed Digital Service Card
  server.post('/service-cards/:id/amend', async (request, reply) => {
    if (isCustomerOrFleet(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only authorized providers can amend signed service cards' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      reason: z.string().trim().min(5).max(500),
      patch_summary: z.record(z.string(), z.any()),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const actorName = request.gerejiUser.name || 'Authorized Staff';

    const amendment = await withTenant(tenantId, async (trx) => {
      const c = await sql<any>`SELECT id FROM gereji_digital_service_cards WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`.execute(trx);
      if (!c.rows[0]) return null;
      const ins = await sql<any>`
        INSERT INTO gereji_service_card_amendments (
          tenant_id, card_id, reason, patch_summary, amended_by, amended_by_name
        ) VALUES (
          ${tenantId}::uuid, ${id}::uuid, ${body.reason},
          ${JSON.stringify(body.patch_summary)}::jsonb, ${actorId}::uuid, ${actorName}
        )
        RETURNING *
      `.execute(trx);
      return ins.rows[0];
    });
    if (!amendment) return reply.status(404).send({ error: 'Service card not found' });
    return reply.status(201).send({ amendment });
  });

  // Customer & Fleet Rep Portal Overview (strictly scoped by authorized relationship; no internal notes/costs)
  server.get('/customer-portal', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const role = String(request.gerejiUser.role).toUpperCase();
    const q = z.object({ customer_id: uuid.optional() }).parse(request.query);

    return withTenant(tenantId, async (trx) => {
      let assetIds: string[] = [];

      if (role === 'FLEET_REP') {
        const fa = await sql<{ asset_id: string }>`
          SELECT asset_id FROM gereji_fleet_authorizations
          WHERE tenant_id = ${tenantId}::uuid AND fleet_rep_user_id = ${userId}::uuid
            AND status = 'active' AND (expires_at IS NULL OR expires_at > now())
        `.execute(trx);
        assetIds = fa.rows.map((r) => r.asset_id);
      } else if (role === 'CUSTOMER') {
        const prof = await sql<{ customer_id: string }>`
          SELECT customer_id FROM gereji_profiles
          WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
            AND profile_type = 'customer' AND status = 'active' AND customer_id IS NOT NULL
        `.execute(trx);
        const cIds = prof.rows.map((r) => r.customer_id);
        if (cIds.length) {
          const as = await sql<{ id: string }>`
            SELECT id FROM gereji_assets
            WHERE tenant_id = ${tenantId}::uuid AND owner_customer_id = ANY(${cIds}::uuid[])
          `.execute(trx);
          assetIds = as.rows.map((r) => r.id);
        }
      } else if (isManager(request.gerejiUser) && q.customer_id) {
        const as = await sql<{ id: string }>`
          SELECT id FROM gereji_assets
          WHERE tenant_id = ${tenantId}::uuid AND owner_customer_id = ${q.customer_id}::uuid
        `.execute(trx);
        assetIds = as.rows.map((r) => r.id);
      } else {
        // Staff preview of all customer-linked assets in tenant
        const as = await sql<{ id: string }>`
          SELECT id FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid ORDER BY created_at DESC LIMIT 50
        `.execute(trx);
        assetIds = as.rows.map((r) => r.id);
      }

      if (!assetIds.length) {
        return { assets: [], service_cards: [], due_items: [], reminders: [], bookings: [] };
      }

      const assets = await sql<any>`
        SELECT id, permanent_code, name, asset_class, industry_key, registration_or_hull,
               serial_or_vin, make, model, model_year, meter_type, current_meter, last_meter_at, status
        FROM gereji_assets
        WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${assetIds}::uuid[])
        ORDER BY name ASC
      `.execute(trx);

      const cards = await sql<any>`
        SELECT c.*,
          COALESCE((
            SELECT json_agg(am ORDER BY am.created_at)
            FROM gereji_service_card_amendments am
            WHERE am.card_id = c.id AND am.tenant_id = c.tenant_id
          ), '[]'::json) AS amendments
        FROM gereji_digital_service_cards c
        WHERE c.tenant_id = ${tenantId}::uuid AND c.asset_id = ANY(${assetIds}::uuid[])
        ORDER BY c.service_date DESC
      `.execute(trx);

      const dueItems = await sql<any>`
        SELECT * FROM gereji_asset_service_items
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ANY(${assetIds}::uuid[])
        ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'due' THEN 2 WHEN 'due_soon' THEN 3 ELSE 4 END, next_due_at ASC NULLS LAST
      `.execute(trx);

      const reminders = await sql<any>`
        SELECT * FROM gereji_service_reminders
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ANY(${assetIds}::uuid[])
          AND delivery_state <> 'cancelled'
        ORDER BY created_at DESC
        LIMIT 50
      `.execute(trx);

      const bookings = await sql<any>`
        SELECT * FROM gereji_service_bookings
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ANY(${assetIds}::uuid[])
        ORDER BY created_at DESC
        LIMIT 50
      `.execute(trx);

      return {
        assets: assets.rows,
        service_cards: cards.rows,
        due_items: dueItems.rows,
        reminders: reminders.rows,
        bookings: bookings.rows.map(sanitizeBookingForCustomer),
      };
    });
  });
}
