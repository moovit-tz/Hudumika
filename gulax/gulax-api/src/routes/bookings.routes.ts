import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import crypto from 'node:crypto';
import { withTenant } from '../db/client.js';
import { isCustomerOrFleet, isManager, isStaff } from '../middleware/auth.js';

import {
  BookingConflictError,
  dispatchBookingNotifications,
  recordBookingAudit,
  releaseBookingUnits,
  reserveBookingUnits,
} from '../lib/assisted-booking.js';

const uuid = z.string().uuid();

/** Strip private workshop internals before returning any record to a customer or fleet rep */
function sanitizeBookingForCustomer(row: any) {
  if (!row) return row;
  const {
    internal_notes: _in,
    internal_cost_breakdown: _ic,
    staff_only_notes: _sn,
    ...safe
  } = row;
  return safe;
}

type BookingAction = 'assign' | 'accept' | 'inspect' | 'record_evidence' | 'send_estimate' | 'approve_estimate' | 'decline_estimate'
  | 'start_work' | 'complete' | 'partial_complete' | 'reschedule' | 'cancel';
type Actor = 'customer' | 'provider' | 'staff';

/** The states each action may start from (docs/gulax booking lifecycle). */
export const TRANSITION_FROM: Record<BookingAction, string[]> = {
  assign: ['requested', 'assigned', 'accepted', 'rescheduled'],
  accept: ['requested', 'assigned', 'rescheduled'],
  inspect: ['accepted'],
  record_evidence: ['accepted', 'in_inspection', 'estimated', 'approved', 'in_progress'],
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
  assign: 'assigned', accept: 'accepted', inspect: 'in_inspection', record_evidence: 'in_progress', send_estimate: 'estimated',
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

/** Asset classes that are regulated aviation work even when no industry key is set. */
const AVIATION_CLASSES = ['aircraft', 'helicopter', 'aviation', 'drone', 'airframe'];

type SignOffProfile = {
  profile_type: string;
  qualifications: unknown;
  trade_specialties: unknown;
  license_number: string | null;
  license_expires_at: string | Date | null;
  verified_at: string | Date | null;
  status: string;
};

const lowerList = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);

/**
 * Whether one profile may sign off regulated work on an asset of `industryKey`.
 * Pure, so the rule is unit-tested directly (tests/qualified-signoff.test.ts).
 *
 * Every condition must hold; no role is exempt:
 *  - active, and verified by the workspace (verified_at — not trade_verified, which is store pricing);
 *  - a licence number with a known expiry that is still in the future ("current");
 *  - applicable to the work: the profile lists the industry key (or each of the asset's
 *    required qualifications) in its qualifications or trade specialties. An
 *    aviation_quality profile counts as listing 'aviation'.
 */
export function profileQualifiesFor(
  p: SignOffProfile,
  industryKey: string,
  requiredQualifications: string[] = [],
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  if (p.status !== 'active') return { ok: false, reason: 'profile is not active' };
  if (!p.verified_at) return { ok: false, reason: 'credentials have not been verified by the workspace' };
  if (!p.license_number) return { ok: false, reason: 'no licence number is recorded' };
  if (!p.license_expires_at) return { ok: false, reason: 'licence expiry date is not recorded' };
  if (new Date(p.license_expires_at) <= now) return { ok: false, reason: 'licence has expired' };

  const held = new Set([...lowerList(p.qualifications), ...lowerList(p.trade_specialties)]);
  if (p.profile_type === 'aviation_quality') held.add('aviation');
  const needed = requiredQualifications.length ? requiredQualifications.map((q) => q.trim().toLowerCase()) : [industryKey];
  const missing = needed.filter((q) => q && !held.has(q));
  if (missing.length) return { ok: false, reason: `qualification for ${missing.join(', ')} is not on the profile` };
  return { ok: true };
}

async function checkQualifiedSignOff(
  trx: any,
  tenantId: string,
  user: { sub: string; role: string },
  assetId: string,
  bookingId?: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const assetRes = await sql<any>`
    SELECT a.asset_class, a.industry_key, a.specialist_meta
    FROM gulax_assets a
    WHERE a.tenant_id = ${tenantId}::uuid AND a.id = ${assetId}::uuid
  `.execute(trx);
  const ast = assetRes.rows[0];
  if (!ast) return { ok: true };

  const cls = String(ast.asset_class ?? '').toLowerCase();
  const isAviation = String(ast.industry_key ?? '').toLowerCase() === 'aviation' || AVIATION_CLASSES.includes(cls);
  const industryKey = isAviation ? 'aviation' : String(ast.industry_key ?? '').toLowerCase();
  const requiresQualified = isAviation || ast.specialist_meta?.requires_qualified_signoff === true;
  if (!requiresQualified) return { ok: true };

  const reqRaw = ast.specialist_meta?.required_qualifications;
  const requiredQualifications = Array.isArray(reqRaw) ? reqRaw.map(String) : typeof reqRaw === 'string' && reqRaw.trim() ? [reqRaw] : [];

  // No role bypass: owners, admins and managers sign off regulated work only with their own credentials.
  const profRes = await sql<any>`
    SELECT profile_type, qualifications, trade_specialties, license_number, license_expires_at, verified_at, status
    FROM gulax_profiles
    WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user.sub}::uuid AND status = 'active'
    ORDER BY created_at DESC
  `.execute(trx);
  const results = profRes.rows.map((p: SignOffProfile) => profileQualifiesFor(p, industryKey, requiredQualifications));
  if (!results.some((r: { ok: boolean }) => r.ok)) {
    const why = results.find((r: any) => !r.ok) as { reason: string } | undefined;
    return {
      ok: false,
      reason: `Regulated sign-off needs a current, verified qualification for this ${industryKey || 'asset'} work`
        + (why ? `: ${why.reason}.` : ': no active profile.'),
    };
  }

  // Contractors also need an ACCEPTED, unexpired assignment with sign_off scope (a pending offer is not enough).
  const roleUpper = String(user.role).toUpperCase();
  if (roleUpper === 'INDEPENDENT_FUNDI' || roleUpper === 'CONTRACTOR') {
    const caRes = await sql<any>`
      SELECT 1 FROM gulax_contractor_assignments
      WHERE tenant_id = ${tenantId}::uuid AND contractor_user_id = ${user.sub}::uuid
        AND (asset_id = ${assetId}::uuid OR booking_id = ${bookingId ?? null}::uuid)
        AND scope = 'sign_off' AND status = 'accepted' AND ends_at > now()
    `.execute(trx);
    if (caRes.rows.length === 0) {
      return { ok: false, reason: 'An accepted, unexpired contractor assignment with sign_off scope is required for qualified completion' };
    }
  }
  return { ok: true };
}

/** The booking if this user may act on it (same visibility rules as the list), else null. */
async function loadAccessibleBooking(trx: any, user: { sub: string; tenant_id: string; role: string }, id: string, lock = false) {
  const r = String(user.role).toUpperCase();
  const t = user.tenant_id;
  const u = user.sub;
  const res = await sql<any>`
    SELECT b.* FROM gulax_service_bookings b
    WHERE b.tenant_id = ${t}::uuid AND b.id = ${id}::uuid
      AND (
        ${r} NOT IN ('CUSTOMER','FLEET_REP','CONTRACTOR','INDEPENDENT_FUNDI')
        OR (${r} = 'CUSTOMER' AND EXISTS (
          SELECT 1 FROM gulax_profiles p WHERE p.tenant_id = b.tenant_id AND p.customer_id = b.customer_id
            AND p.user_id = ${u}::uuid AND p.profile_type = 'customer' AND p.status = 'active'))
        OR (${r} = 'FLEET_REP' AND (
          b.financial_approver_user_id = ${u}::uuid
          OR EXISTS (
            SELECT 1 FROM gulax_fleet_authorizations fa WHERE fa.tenant_id = b.tenant_id AND fa.asset_id = b.asset_id
              AND fa.fleet_rep_user_id = ${u}::uuid AND fa.status = 'active' AND (fa.expires_at IS NULL OR fa.expires_at > now()))
        ))
        OR (${r} IN ('CONTRACTOR','INDEPENDENT_FUNDI') AND (
          b.assigned_provider_id = ${u}::uuid OR EXISTS (
            SELECT 1 FROM gulax_contractor_assignments ca WHERE ca.tenant_id = b.tenant_id AND ca.contractor_user_id = ${u}::uuid
              AND ca.booking_id = b.id AND ca.status IN ('pending','accepted') AND ca.ends_at > now())))
      )
    ${lock ? sql`FOR UPDATE OF b` : sql``}
  `.execute(trx);
  return res.rows[0] ?? null;
}

export async function bookingsRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // Context loader for Workspace Admin "Book for customer" workflow
  server.get('/bookings/assisted-context', async (request, reply) => {
    if (!isStaff(request.gulaxUser)) {
      return reply.status(403).send({ error: 'Workspace staff role required for assisted booking context' });
    }
    const q = z.object({
      q: z.string().trim().max(120).optional(),
      customer_id: uuid.optional(),
      asset_id: uuid.optional(),
      service_item_id: uuid.optional(),
      reminder_id: uuid.optional(),
      industry_key: z.string().trim().max(64).optional(),
    }).parse(request.query);

    const tenantId = request.gulaxUser.tenant_id;
    const like = q.q ? `%${q.q.toLowerCase()}%` : null;

    return withTenant(tenantId, async (trx) => {
      const [customersRes, branchesRes, providersRes, industriesRes] = await Promise.all([
        sql<any>`
          SELECT id, name, phone, email
          FROM customers
          WHERE tenant_id = ${tenantId}::uuid
            AND (${like}::text IS NULL OR lower(name || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) LIKE ${like})
          ORDER BY name ASC
          LIMIT 100
        `.execute(trx),
        sql<any>`
          SELECT id, code, name, country
          FROM locations
          WHERE tenant_id = ${tenantId}::uuid
          ORDER BY name ASC
          LIMIT 50
        `.execute(trx),
        sql<any>`
          SELECT DISTINCT u.id, u.name, u.email, u.role,
                 gp.profile_type, gp.trade_specialties, gp.qualifications, gp.verified_at
          FROM users u
          LEFT JOIN gulax_profiles gp ON gp.tenant_id = u.tenant_id AND gp.user_id = u.id AND gp.status = 'active'
          WHERE u.tenant_id = ${tenantId}::uuid
            AND (
              upper(u.role) IN ('OWNER','ADMIN','TENANT_ADMIN','MANAGER','MECHANIC','TECHNICIAN','INDEPENDENT_FUNDI')
              OR gp.profile_type IN ('independent_fundi','company_technician','owner','staff','aviation_quality')
            )
          ORDER BY u.name ASC
          LIMIT 100
        `.execute(trx),
        sql<any>`
          SELECT industry_key, display_name, is_enabled, is_default
          FROM gulax_workspace_industries
          WHERE tenant_id = ${tenantId}::uuid AND is_enabled = true
          ORDER BY is_default DESC, display_name ASC
        `.execute(trx),
      ]);

      let prefilledReminder: any = null;
      if (q.reminder_id) {
        const rm = await sql<any>`
          SELECT * FROM gulax_service_reminders WHERE tenant_id = ${tenantId}::uuid AND id = ${q.reminder_id}::uuid
        `.execute(trx);
        prefilledReminder = rm.rows[0] ?? null;
      }

      const targetCustomerId = q.customer_id ?? prefilledReminder?.customer_id ?? null;
      const targetAssetId = q.asset_id ?? prefilledReminder?.asset_id ?? null;

      let assetsRes: any[] = [];
      if (targetCustomerId) {
        const ar = await sql<any>`
          SELECT * FROM gulax_assets
          WHERE tenant_id = ${tenantId}::uuid AND owner_customer_id = ${targetCustomerId}::uuid
          ORDER BY created_at DESC LIMIT 100
        `.execute(trx);
        assetsRes = ar.rows;
      } else {
        const ar = await sql<any>`
          SELECT * FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid ORDER BY created_at DESC LIMIT 60
        `.execute(trx);
        assetsRes = ar.rows;
      }

      const activeAsset = targetAssetId
        ? assetsRes.find((a) => a.id === targetAssetId) ?? (await sql<any>`SELECT * FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${targetAssetId}::uuid`.execute(trx)).rows[0] ?? null
        : null;

      let components: any[] = [];
      let dueItems: any[] = [];
      let openBookings: any[] = [];
      let fleetApprovers: any[] = [];
      if (activeAsset) {
        const [compR, dueR, openR, fleetR] = await Promise.all([
          sql<any>`SELECT id, component_name, position_code, serial_number, status FROM gulax_asset_components WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid ORDER BY component_name`.execute(trx),
          sql<any>`SELECT * FROM gulax_asset_service_items WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'due' THEN 2 WHEN 'due_soon' THEN 3 ELSE 4 END, next_due_at ASC NULLS LAST`.execute(trx),
          sql<any>`SELECT id, booking_number, status, preferred_date, slot_end_at, primary_service_item_id, requested_tasks, booking_channel, acting_staff_name FROM gulax_service_bookings WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid AND status NOT IN ('cancelled','declined','completed','partially_completed') ORDER BY created_at DESC`.execute(trx),
          sql<any>`SELECT fa.*, u.name AS approver_name, u.email AS approver_email, u.role AS approver_role FROM gulax_fleet_authorizations fa JOIN users u ON u.id = fa.fleet_rep_user_id WHERE fa.tenant_id = ${tenantId}::uuid AND fa.asset_id = ${activeAsset.id}::uuid AND fa.status = 'active' AND fa.can_approve_estimates = true AND (fa.expires_at IS NULL OR fa.expires_at > now())`.execute(trx),
        ]);
        components = compR.rows;
        dueItems = dueR.rows;
        openBookings = openR.rows;
        fleetApprovers = fleetR.rows;
      }

      const targetIndustry = q.industry_key ?? activeAsset?.industry_key ?? industriesRes.rows[0]?.industry_key ?? null;
      const [servicesRes, partsRes, rentalsRes] = await Promise.all([
        sql<any>`
          SELECT id, industry_key, service_code, category, name, description, line_type, unit_label, currency, default_price, estimated_hours
          FROM gulax_service_catalog
          WHERE tenant_id = ${tenantId}::uuid AND is_active = true
            AND (${targetIndustry ?? null}::text IS NULL OR industry_key = ${targetIndustry ?? null})
          ORDER BY sort_order ASC, name ASC
          LIMIT 200
        `.execute(trx),
        sql<any>`
          SELECT id, sku, name, serial_number, industry_key, compatible_industries, transaction_mode, availability_state, stock_quantity, sale_price, currency, prohibited_flag, quality_approved, certificate_ref
          FROM gulax_transactable_units
          WHERE tenant_id = ${tenantId}::uuid
            AND availability_state IN ('available', 'returned')
            AND transaction_mode IN ('sale_only', 'sale_or_rental')
            AND prohibited_flag = false
            AND (${targetIndustry ?? null}::text IS NULL OR industry_key = ${targetIndustry ?? null} OR compatible_industries ? ${targetIndustry ?? ''})
          ORDER BY name ASC LIMIT 100
        `.execute(trx),
        sql<any>`
          SELECT id, sku, name, serial_number, industry_key, compatible_industries, transaction_mode, availability_state, rental_daily_rate, deposit_amount, currency
          FROM gulax_transactable_units
          WHERE tenant_id = ${tenantId}::uuid
            AND availability_state IN ('available', 'returned')
            AND transaction_mode IN ('rental_only', 'sale_or_rental')
            AND prohibited_flag = false
          ORDER BY name ASC LIMIT 100
        `.execute(trx),
      ]);

      return {
        tenant_id: tenantId,
        customers: customersRes.rows,
        assets: assetsRes,
        selected_customer_id: targetCustomerId,
        selected_asset: activeAsset,
        components,
        due_items: dueItems,
        open_bookings: openBookings,
        fleet_approvers: fleetApprovers,
        prefilled_reminder: prefilledReminder,
        prefilled_service_item_id: q.service_item_id ?? prefilledReminder?.asset_service_item_id ?? null,
        industries: industriesRes.rows,
        branches: branchesRes.rows,
        providers: providersRes.rows,
        services: servicesRes.rows,
        compatible_parts: partsRes.rows,
        eligible_rentals: rentalsRes.rows,
      };
    });
  });

  // List bookings (customers see only their own; fleet reps see only explicitly authorized assets;
  // contractors see only active non-revoked assignments; staff see workspace bookings)
  server.get('/bookings', async (request) => {
    const q = z.object({
      status: z.string().optional(),
      industry_key: z.string().optional(),
      asset_id: uuid.optional(),
      customer_id: uuid.optional(),
      mine: z.enum(['1', 'true']).optional(),
    }).parse(request.query);
    const tenantId = request.gulaxUser.tenant_id;
    const userId = request.gulaxUser.sub;
    const role = String(request.gulaxUser.role).toUpperCase();
    // Company technicians see only bookings assigned to them; anyone can ask for just theirs (?mine=1, "My work").
    const mineOnly = q.mine !== undefined || ['MECHANIC', 'TECHNICIAN', 'SENIOR', 'JUNIOR'].includes(role);

    return withTenant(tenantId, async (trx) => {
      if (role === 'CUSTOMER') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, a.current_meter AS asset_meter, a.meter_type AS asset_meter_unit,
                 loc.name AS branch_name, puser.name AS assigned_provider_name
          FROM gulax_service_bookings b
          JOIN gulax_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          JOIN gulax_profiles p ON p.customer_id = b.customer_id AND p.tenant_id = b.tenant_id
          LEFT JOIN locations loc ON loc.id = b.branch_id AND loc.tenant_id = b.tenant_id
          LEFT JOIN users puser ON puser.id = b.assigned_provider_id
          WHERE b.tenant_id = ${tenantId}::uuid
            AND p.user_id = ${userId}::uuid AND p.profile_type = 'customer' AND p.status = 'active'
            AND (${q.asset_id ?? null}::uuid IS NULL OR b.asset_id = ${q.asset_id ?? null}::uuid)
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows.map(sanitizeBookingForCustomer) };
      }

      if (role === 'FLEET_REP') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, a.current_meter AS asset_meter, a.meter_type AS asset_meter_unit,
                 loc.name AS branch_name, puser.name AS assigned_provider_name
          FROM gulax_service_bookings b
          JOIN gulax_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          LEFT JOIN locations loc ON loc.id = b.branch_id AND loc.tenant_id = b.tenant_id
          LEFT JOIN users puser ON puser.id = b.assigned_provider_id
          WHERE b.tenant_id = ${tenantId}::uuid
            AND (
              b.financial_approver_user_id = ${userId}::uuid
              OR EXISTS (
                SELECT 1 FROM gulax_fleet_authorizations fa
                WHERE fa.asset_id = b.asset_id AND fa.tenant_id = b.tenant_id
                  AND fa.fleet_rep_user_id = ${userId}::uuid
                  AND fa.status = 'active'
                  AND (fa.expires_at IS NULL OR fa.expires_at > now())
              )
            )
            AND (${q.asset_id ?? null}::uuid IS NULL OR b.asset_id = ${q.asset_id ?? null}::uuid)
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows.map(sanitizeBookingForCustomer) };
      }

      if (role === 'CONTRACTOR' || role === 'INDEPENDENT_FUNDI') {
        const res = await sql<any>`
          SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, a.current_meter AS asset_meter, a.meter_type AS asset_meter_unit,
                 c.name AS customer_name, c.phone AS customer_phone, loc.name AS branch_name,
                 puser.name AS assigned_provider_name
          FROM gulax_service_bookings b
          JOIN gulax_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
          JOIN customers c ON c.id = b.customer_id AND c.tenant_id = b.tenant_id
          LEFT JOIN locations loc ON loc.id = b.branch_id AND loc.tenant_id = b.tenant_id
          LEFT JOIN users puser ON puser.id = b.assigned_provider_id
          WHERE b.tenant_id = ${tenantId}::uuid
            AND (
              b.assigned_provider_id = ${userId}::uuid
              OR EXISTS (
                SELECT 1 FROM gulax_contractor_assignments ca
                WHERE ca.tenant_id = b.tenant_id AND ca.contractor_user_id = ${userId}::uuid
                  AND ca.booking_id = b.id AND ca.status IN ('pending','accepted') AND ca.ends_at > now()
              )
            )
          ORDER BY b.created_at DESC
        `.execute(trx);
        return { bookings: res.rows };
      }

      const res = await sql<any>`
        SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull, a.current_meter AS asset_meter, a.meter_type AS asset_meter_unit,
               c.name AS customer_name, c.phone AS customer_phone,
               loc.name AS branch_name, puser.name AS assigned_provider_name
        FROM gulax_service_bookings b
        JOIN gulax_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
        JOIN customers c ON c.id = b.customer_id AND c.tenant_id = b.tenant_id
        LEFT JOIN locations loc ON loc.id = b.branch_id AND loc.tenant_id = b.tenant_id
        LEFT JOIN users puser ON puser.id = b.assigned_provider_id
        WHERE b.tenant_id = ${tenantId}::uuid
          AND (${q.status ?? null}::text IS NULL OR b.status = ${q.status ?? null})
          AND (${q.industry_key ?? null}::text IS NULL OR b.industry_key = ${q.industry_key ?? null})
          AND (${q.asset_id ?? null}::uuid IS NULL OR b.asset_id = ${q.asset_id ?? null}::uuid)
          AND (${q.customer_id ?? null}::uuid IS NULL OR b.customer_id = ${q.customer_id ?? null}::uuid)
          AND (${mineOnly}::boolean = false OR b.assigned_provider_id = ${userId}::uuid)
        ORDER BY b.created_at DESC
        LIMIT 250
      `.execute(trx);
      return { bookings: res.rows };
    });
  });

  // Create a booking (self-service customer, reminder action, or staff assisted booking)
  server.post('/bookings', async (request, reply) => {
    const body = z.object({
      customer_id: uuid,
      asset_id: uuid,
      component_id: uuid.optional().nullable(),
      industry_key: z.string().trim().default('cars'),
      source_reminder_id: uuid.optional().nullable(),
      primary_service_item_id: uuid.optional().nullable(),
      requested_tasks: z.array(z.object({
        service_item_id: uuid.optional().nullable(),
        task_code: z.string().optional(),
        title: z.string().min(2),
      })).default([]),
      selected_service_ids: z.array(uuid).default([]),
      booking_channel: z.enum(['customer_self_service', 'phone', 'walk_in', 'platform_support', 'workshop_admin', 'reminder_link']).optional(),
      service_location_type: z.enum(['branch', 'mobile_site']).default('branch'),
      branch_id: uuid.optional().nullable(),
      mobile_site_address: z.string().trim().max(400).optional().nullable(),
      preferred_date: z.string().datetime({ offset: true }).optional().nullable(),
      slot_end_at: z.string().datetime({ offset: true }).optional().nullable(),
      assigned_provider_id: uuid.optional().nullable(),
      service_contact_name: z.string().trim().max(160).optional().nullable(),
      service_contact_phone: z.string().trim().max(50).optional().nullable(),
      financial_approver_user_id: uuid.optional().nullable(),
      requires_customer_confirmation: z.boolean().default(false),
      deposit_required: z.number().nonnegative().default(0),
      customer_estimate_total: z.number().nonnegative().optional(),
      customer_instructions: z.string().trim().max(2000).optional().nullable(),
      staff_only_notes: z.string().trim().max(2000).optional().nullable(),
      internal_notes: z.string().trim().max(2000).optional().nullable(),
      verbal_approval: z.object({
        scope: z.string().trim().min(2).max(500),
        amount: z.number().nonnegative(),
        channel: z.enum(['phone', 'walk_in', 'in_person', 'platform_support']).default('phone'),
        note: z.string().trim().max(500).optional().nullable(),
      }).optional().nullable(),
      reserved_parts: z.array(z.object({
        unit_id: uuid,
        quantity: z.number().positive().default(1),
      })).default([]),
      reserved_rentals: z.array(z.object({
        unit_id: uuid,
      })).default([]),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const callerRole = String(request.gulaxUser.role).toUpperCase();
    const callerIsStaff = isStaff(request.gulaxUser);
    const callerIsCustomer = callerRole === 'CUSTOMER' || callerRole === 'FLEET_REP';

    if (callerIsCustomer && (body.staff_only_notes || body.internal_notes || body.verbal_approval)) {
      return reply.status(403).send({ error: 'Only workspace staff can record internal notes or verbal approvals' });
    }

    const channel = callerIsCustomer
      ? (body.source_reminder_id ? 'reminder_link' : 'customer_self_service')
      : (body.booking_channel ?? 'phone');
    const actorScope = callerIsStaff ? 'workspace_admin' : (callerRole === 'CUSTOMER' || callerRole === 'FLEET_REP' ? 'customer' : 'provider');

    const bookingNum = `BK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const slotStart = body.preferred_date ?? null;
    const slotEnd = body.slot_end_at ?? (slotStart ? new Date(new Date(slotStart).getTime() + 60 * 60_000).toISOString() : null);
    const linkedTaskId = body.primary_service_item_id ?? body.requested_tasks.find((t) => Boolean(t.service_item_id))?.service_item_id ?? null;

    let createdOut: { booking: any; notifications: any[] };
    try {
      createdOut = await withTenant(tenantId, async (trx) => {
        const aRes = await sql<any>`
          SELECT id, owner_customer_id, name, permanent_code, registration_or_hull, industry_key
          FROM gulax_assets
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid
          FOR UPDATE
        `.execute(trx);
        const asset = aRes.rows[0];
        if (!asset) throw new BookingConflictError(404, 'Asset not found in this workspace');

        const cRes = await sql<any>`
          SELECT id, name, phone, email FROM customers
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid
        `.execute(trx);
        const customer = cRes.rows[0];
        if (!customer) throw new BookingConflictError(404, 'Customer not found in this workspace');

        if (asset.owner_customer_id && asset.owner_customer_id !== body.customer_id) {
          throw new BookingConflictError(400, 'Selected asset belongs to a different customer in this workspace');
        }

        if (callerRole === 'CUSTOMER') {
          const own = await sql<any>`
            SELECT 1 FROM gulax_profiles
            WHERE tenant_id = ${tenantId}::uuid AND user_id = ${actorId}::uuid
              AND customer_id = ${body.customer_id}::uuid AND profile_type = 'customer' AND status = 'active'
          `.execute(trx);
          if (!own.rows[0]) throw new BookingConflictError(403, 'You can only book for your own account');
        } else if (callerRole === 'FLEET_REP') {
          const fa = await sql<any>`
            SELECT 1 FROM gulax_fleet_authorizations
            WHERE tenant_id = ${tenantId}::uuid AND fleet_rep_user_id = ${actorId}::uuid
              AND asset_id = ${body.asset_id}::uuid AND status = 'active' AND can_book_service = true
              AND (expires_at IS NULL OR expires_at > now())
          `.execute(trx);
          if (!fa.rows[0]) throw new BookingConflictError(403, 'You are not authorized to book service for this fleet asset');
        }

        if (body.component_id) {
          const cmp = await sql<any>`
            SELECT 1 FROM gulax_asset_components WHERE tenant_id = ${tenantId}::uuid AND id = ${body.component_id}::uuid AND asset_id = ${body.asset_id}::uuid
          `.execute(trx);
          if (!cmp.rows[0]) throw new BookingConflictError(400, 'Component not found on this asset');
        }

        if (linkedTaskId) {
          const it = await sql<any>`
            SELECT id, status, title FROM gulax_asset_service_items
            WHERE tenant_id = ${tenantId}::uuid AND id = ${linkedTaskId}::uuid AND asset_id = ${body.asset_id}::uuid
          `.execute(trx);
          if (!it.rows[0]) throw new BookingConflictError(400, 'Linked maintenance task not found on this asset');

          const dupTask = await sql<any>`
            SELECT id, booking_number, status, preferred_date
            FROM gulax_service_bookings
            WHERE tenant_id = ${tenantId}::uuid
              AND primary_service_item_id = ${linkedTaskId}::uuid
              AND status NOT IN ('completed','partially_completed','cancelled','declined')
            LIMIT 1
          `.execute(trx);
          if (dupTask.rows[0]) {
            throw new BookingConflictError(409, `An active booking (${dupTask.rows[0].booking_number}) already exists for this due task.`, {
              code: 'DUPLICATE_TASK_BOOKING',
              existing_booking: dupTask.rows[0],
            });
          }
        }

        if (body.service_location_type === 'branch' && body.branch_id) {
          const br = await sql<any>`SELECT 1 FROM locations WHERE tenant_id = ${tenantId}::uuid AND id = ${body.branch_id}::uuid`.execute(trx);
          if (!br.rows[0]) throw new BookingConflictError(400, 'Selected branch not found in this workspace');
        }

        let providerRow: { id: string; name: string } | null = null;
        if (body.assigned_provider_id) {
          const pr = await sql<{ id: string; name: string }>`
            SELECT id, name FROM users WHERE tenant_id = ${tenantId}::uuid AND id = ${body.assigned_provider_id}::uuid
          `.execute(trx);
          if (!pr.rows[0]) throw new BookingConflictError(400, 'Assigned provider does not belong to this workspace');
          providerRow = pr.rows[0];

          if (slotStart && slotEnd) {
            await sql`SELECT pg_advisory_xact_lock(hashtext(${`booking-slot:${tenantId}:${body.assigned_provider_id}`}))`.execute(trx);
            const overlap = await sql<any>`
              SELECT id, booking_number, preferred_date, slot_end_at
              FROM gulax_service_bookings
              WHERE tenant_id = ${tenantId}::uuid
                AND assigned_provider_id = ${body.assigned_provider_id}::uuid
                AND status NOT IN ('cancelled','declined','completed','partially_completed')
                AND preferred_date IS NOT NULL
                AND preferred_date < ${slotEnd}::timestamptz
                AND COALESCE(slot_end_at, preferred_date + interval '60 minutes') > ${slotStart}::timestamptz
              LIMIT 1
            `.execute(trx);
            if (overlap.rows[0]) {
              throw new BookingConflictError(409, `Provider slot unavailable: ${overlap.rows[0].booking_number} already occupies this window.`, {
                code: 'SLOT_CONFLICT',
                existing_booking: overlap.rows[0],
              });
            }
          }
        }

        let approverRow: { id: string; name: string; role: string } | null = null;
        if (body.financial_approver_user_id) {
          const ap = await sql<{ id: string; name: string; role: string }>`
            SELECT u.id, u.name, u.role
            FROM users u
            WHERE u.tenant_id = ${tenantId}::uuid AND u.id = ${body.financial_approver_user_id}::uuid
          `.execute(trx);
          if (!ap.rows[0]) throw new BookingConflictError(400, 'Financial approver not found in this workspace');
          approverRow = ap.rows[0];
        }

        const selectedServices: any[] = [];
        let catalogEstimateSum = 0;
        if (body.selected_service_ids.length > 0) {
          const svcs = await sql<any>`
            SELECT id, service_code, category, name, line_type, unit_label, currency, default_price
            FROM gulax_service_catalog
            WHERE tenant_id = ${tenantId}::uuid
              AND id = ANY(${body.selected_service_ids}::uuid[])
              AND is_active = true
          `.execute(trx);
          for (const sv of svcs.rows) {
            selectedServices.push({
              service_id: sv.id,
              service_code: sv.service_code,
              category: sv.category,
              name: sv.name,
              line_type: sv.line_type,
              unit_label: sv.unit_label,
              default_price: Number(sv.default_price ?? 0),
              quantity: 1,
            });
            catalogEstimateSum += Number(sv.default_price ?? 0);
          }
        }

        const mergedTasks = body.requested_tasks.length > 0
          ? body.requested_tasks
          : selectedServices.map((s) => ({ title: s.name, service_item_id: linkedTaskId }));

        const verbalPayload = body.verbal_approval && callerIsStaff
          ? {
              ...body.verbal_approval,
              staff_user_id: actorId,
              staff_name: request.gulaxUser.name,
              staff_role: callerRole,
              recorded_at: new Date().toISOString(),
            }
          : null;

        const approvalState = verbalPayload
          ? 'verbal_recorded'
          : approverRow
            ? 'pending_fleet_approver'
            : body.deposit_required > 0
              ? 'deposit_pending'
              : body.requires_customer_confirmation
                ? 'pending_customer'
                : 'none';

        const estTotal = verbalPayload
          ? verbalPayload.amount
          : (body.customer_estimate_total ?? catalogEstimateSum);

        const bookingId = crypto.randomUUID();
        const ins = await sql<any>`
          INSERT INTO gulax_service_bookings (
            id, tenant_id, booking_number, customer_id, asset_id, component_id, industry_key,
            source_reminder_id, primary_service_item_id, requested_tasks, selected_services,
            preferred_date, slot_end_at, status, assigned_provider_id,
            booking_channel, acting_staff_user_id, acting_staff_role, acting_staff_name, acting_staff_scope,
            service_location_type, branch_id, mobile_site_address,
            service_contact_name, service_contact_phone,
            financial_approver_user_id, financial_approver_name, financial_approver_role,
            approval_state, requires_customer_confirmation, deposit_required, customer_estimate_total,
            verbal_approval, customer_instructions, staff_only_notes, internal_notes, created_by
          ) VALUES (
            ${bookingId}::uuid, ${tenantId}::uuid, ${bookingNum}, ${body.customer_id}::uuid, ${body.asset_id}::uuid,
            ${body.component_id ?? null}::uuid, ${body.industry_key},
            ${body.source_reminder_id ?? null}::uuid, ${linkedTaskId ?? null}::uuid,
            ${JSON.stringify(mergedTasks)}::jsonb, ${JSON.stringify(selectedServices)}::jsonb,
            ${slotStart ?? null}::timestamptz, ${slotEnd ?? null}::timestamptz,
            ${body.assigned_provider_id ? 'assigned' : 'requested'},
            ${body.assigned_provider_id ?? null}::uuid,
            ${channel},
            ${callerIsStaff ? actorId : null}::uuid,
            ${callerIsStaff ? callerRole : null},
            ${callerIsStaff ? request.gulaxUser.name : null},
            ${actorScope},
            ${body.service_location_type},
            ${body.service_location_type === 'branch' ? (body.branch_id ?? null) : null}::uuid,
            ${body.service_location_type === 'mobile_site' ? (body.mobile_site_address ?? null) : null},
            ${body.service_contact_name ?? null},
            ${body.service_contact_phone ?? null},
            ${approverRow?.id ?? null}::uuid,
            ${approverRow?.name ?? null},
            ${approverRow?.role ?? null},
            ${approvalState},
            ${body.requires_customer_confirmation},
            ${body.deposit_required},
            ${estTotal},
            ${verbalPayload ? JSON.stringify(verbalPayload) : null}::jsonb,
            ${body.customer_instructions ?? null},
            ${callerIsStaff ? (body.staff_only_notes ?? null) : null},
            ${callerIsStaff ? (body.internal_notes ?? null) : null},
            ${actorId}::uuid
          )
          RETURNING *
        `.execute(trx);

        const reserved = await reserveBookingUnits(trx, {
          tenantId,
          bookingId,
          bookingNumber: bookingNum,
          actorId,
          industryKey: body.industry_key,
          startsAt: slotStart,
          endsAt: slotEnd,
          parts: body.reserved_parts,
          rentals: body.reserved_rentals,
        });

        const custProf = await sql<{ user_id: string }>`
          SELECT user_id FROM gulax_profiles
          WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customer.id}::uuid
            AND profile_type = 'customer' AND status = 'active' AND user_id IS NOT NULL
          LIMIT 1
        `.execute(trx);

        const notifEntries = await dispatchBookingNotifications(trx, {
          tenantId,
          bookingId,
          bookingNumber: bookingNum,
          assetLabel: [asset.name, asset.registration_or_hull ?? asset.permanent_code].filter(Boolean).join(' · '),
          customerName: customer.name,
          customerPhone: customer.phone,
          customerEmail: customer.email,
          customerUserId: custProf.rows[0]?.user_id ?? null,
          financialApproverUserId: approverRow?.id ?? null,
          financialApproverName: approverRow?.name ?? null,
          providerUserId: providerRow?.id ?? null,
          providerName: providerRow?.name ?? null,
          approvalState,
          eventLabel: 'confirmed',
          preferredDate: slotStart,
        });

        const bkUpd = await sql<any>`
          UPDATE gulax_service_bookings
          SET reserved_parts = ${JSON.stringify(reserved.reservedParts)}::jsonb,
              reserved_rentals = ${JSON.stringify(reserved.reservedRentals)}::jsonb,
              notification_log = ${JSON.stringify(notifEntries)}::jsonb,
              updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${bookingId}::uuid
          RETURNING *
        `.execute(trx);

        if (body.source_reminder_id) {
          await sql`
            UPDATE gulax_service_reminders
            SET action_booking_id = ${bookingId}::uuid, delivery_state = 'cancelled',
                cancelled_reason = 'Booking created from reminder', updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND id = ${body.source_reminder_id}::uuid
          `.execute(trx);
        }

        await recordBookingAudit(trx, {
          tenantId,
          bookingId,
          action: 'created',
          actorUserId: actorId,
          actorRole: callerRole,
          actorName: request.gulaxUser.name,
          actorScope,
          channel,
          detail: {
            customer_id: customer.id,
            asset_id: asset.id,
            primary_service_item_id: linkedTaskId,
            approval_state: approvalState,
            reserved_parts_count: reserved.reservedParts.length,
            reserved_rentals_count: reserved.reservedRentals.length,
          },
        });
        if (verbalPayload) {
          await recordBookingAudit(trx, {
            tenantId,
            bookingId,
            action: 'verbal_approval_recorded',
            actorUserId: actorId,
            actorRole: callerRole,
            actorName: request.gulaxUser.name,
            actorScope,
            channel: verbalPayload.channel,
            detail: verbalPayload,
          });
        }

        return { booking: bkUpd.rows[0], notifications: notifEntries };
      });
    } catch (err: any) {
      if (err instanceof BookingConflictError) {
        return reply.status(err.statusCode).send({ error: err.message, ...err.extras });
      }
      if (err?.code === '23505' && linkedTaskId) {
        const existing = await withTenant(tenantId, async (trx) => {
          const r = await sql<any>`
            SELECT id, booking_number, status, preferred_date FROM gulax_service_bookings
            WHERE tenant_id = ${tenantId}::uuid AND primary_service_item_id = ${linkedTaskId}::uuid
              AND status NOT IN ('completed','partially_completed','cancelled','declined')
            LIMIT 1
          `.execute(trx);
          return r.rows[0] ?? null;
        });
        return reply.status(409).send({
          error: existing
            ? `An active booking (${existing.booking_number}) already exists for this due task.`
            : 'Duplicate active booking for this due maintenance task.',
          code: 'DUPLICATE_TASK_BOOKING',
          existing_booking: existing,
        });
      }
      throw err;
    }

    return reply.status(201).send({
      booking: isCustomerOrFleet(request.gulaxUser) ? sanitizeBookingForCustomer(createdOut.booking) : createdOut.booking,
      notifications: createdOut.notifications,
    });
  });

  // View booking audit trail
  server.get('/bookings/:id/audit', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gulaxUser.tenant_id;
    const customerOrFleet = isCustomerOrFleet(request.gulaxUser);
    return withTenant(tenantId, async (trx) => {
      const cur = await loadAccessibleBooking(trx, request.gulaxUser, id);
      if (!cur) return reply.status(404).send({ error: 'Booking not found' });
      const res = await sql<any>`
        SELECT id, action, actor_user_id, actor_role, actor_name, actor_scope, channel, reason, detail, created_at
        FROM gulax_booking_audit_log
        WHERE tenant_id = ${tenantId}::uuid AND booking_id = ${id}::uuid
        ORDER BY created_at DESC
      `.execute(trx);
      return {
        audit: customerOrFleet
          ? res.rows.map((r: any) => ({ ...r, detail: r.detail?.staff_only_notes ? { ...r.detail, staff_only_notes: undefined } : r.detail }))
          : res.rows,
      };
    });
  });

  // Transition booking lifecycle. Each action is only legal from the listed states, and each
  // actor may only use the actions that are theirs (customers decide estimates; providers do the work).
  server.post('/bookings/:id/transition', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      action: z.enum([
        'assign', 'accept', 'inspect', 'record_evidence', 'send_estimate', 'approve_estimate', 'decline_estimate',
        'start_work', 'complete', 'partial_complete', 'reschedule', 'cancel',
      ]),
      assigned_provider_id: uuid.optional().nullable(),
      preferred_date: z.string().datetime({ offset: true }).optional().nullable(),
      slot_end_at: z.string().datetime({ offset: true }).optional().nullable(),
      inspection_findings: z.array(z.any()).optional(),
      internal_notes: z.string().max(2000).optional().nullable(),
      notes: z.string().max(2000).optional().nullable(),
      internal_cost_breakdown: z.record(z.string(), z.any()).optional(),
      customer_estimate_total: z.number().nonnegative().optional(),
      completion_evidence: z.array(z.any()).optional(),
      reason: z.string().trim().max(500).optional(),
      base_version: z.number().int().positive().optional().nullable(),
      request_key: z.string().trim().min(6).max(128).optional().nullable(),
    }).parse(request.body);

    const headerKey = typeof request.headers['idempotency-key'] === 'string'
      ? request.headers['idempotency-key'].trim()
      : null;
    const requestKey = body.request_key || headerKey || null;
    const requestHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({
        id,
        action: body.action,
        assigned_provider_id: body.assigned_provider_id ?? null,
        preferred_date: body.preferred_date ?? null,
        notes: body.notes ?? body.internal_notes ?? null,
        customer_estimate_total: body.customer_estimate_total ?? null,
        reason: body.reason ?? null,
      }))
      .digest('hex');

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const actor = bookingActor(request.gulaxUser);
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
      if (requestKey) {
        const receipt = await sql<any>`
          SELECT request_hash, response_body
          FROM gulax_offline_sync_receipts
          WHERE tenant_id = ${tenantId}::uuid AND scope = 'booking_transition'
            AND entity_id = ${id}::uuid AND request_key = ${requestKey}
        `.execute(trx);
        if (receipt.rows[0]) {
          if (receipt.rows[0].request_hash !== requestHash) {
            return { status: 409 as const, error: 'Idempotency key already used for a different booking transition' };
          }
          const bodyCached = typeof receipt.rows[0].response_body === 'string'
            ? JSON.parse(receipt.rows[0].response_body)
            : receipt.rows[0].response_body;
          return { status: 200 as const, booking: bodyCached.booking, replayed: true };
        }
      }

      const cur = await loadAccessibleBooking(trx, request.gulaxUser, id, true);
      if (!cur) return { status: 404 as const, error: 'Booking not found' };
      const currentVersion = Number(cur.sync_version ?? 1);
      if (body.base_version != null && body.base_version !== currentVersion) {
        return {
          status: 409 as const,
          error: `Booking was modified on the server (expected version ${body.base_version}, current version ${currentVersion})`,
          code: 'VERSION_CONFLICT',
          current_version: currentVersion,
        };
      }
      if (!TRANSITION_FROM[body.action].includes(cur.status)) {
        return { status: 409 as const, error: `A ${cur.status.replace(/_/g, ' ')} booking can't ${body.action.replace(/_/g, ' ')}.` };
      }
      if (body.assigned_provider_id && !(await isWorkspaceUser(trx, tenantId, body.assigned_provider_id))) {
        return { status: 400 as const, error: 'That person is not in this workspace.' };
      }

      let nextEstStatus = cur.estimate_status;
      let nextApprovalState = cur.approval_state ?? 'none';
      let signedBy = cur.signed_off_by;
      let signedAt = cur.signed_off_at;
      const nextStatus = body.action === 'record_evidence' ? cur.status : ACTION_STATUS[body.action];
      if (body.action === 'send_estimate') {
        nextEstStatus = 'sent';
        nextApprovalState = cur.financial_approver_user_id ? 'pending_fleet_approver' : 'pending_customer';
      }
      if (body.action === 'approve_estimate') {
        nextEstStatus = 'approved';
        nextApprovalState = 'approved';
      }
      if (body.action === 'decline_estimate') {
        nextEstStatus = 'declined';
        nextApprovalState = 'declined';
      }
      if (body.action === 'complete' || body.action === 'partial_complete') {
        const qual = await checkQualifiedSignOff(trx, tenantId, request.gulaxUser, cur.asset_id, id);
        if (!qual.ok) {
          return { status: 403 as const, error: qual.reason };
        }
        signedBy = actorId;
        signedAt = new Date().toISOString();
      }

      const nextSlotStart = body.action === 'reschedule' ? body.preferred_date! : null;
      const nextSlotEnd = body.action === 'reschedule'
        ? (body.slot_end_at ?? new Date(new Date(body.preferred_date!).getTime() + 60 * 60_000).toISOString())
        : null;
      const targetProvider = body.assigned_provider_id ?? cur.assigned_provider_id;
      if (body.action === 'reschedule' && targetProvider && nextSlotStart && nextSlotEnd) {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`booking-slot:${tenantId}:${targetProvider}`}))`.execute(trx);
        const overlap = await sql<any>`
          SELECT booking_number FROM gulax_service_bookings
          WHERE tenant_id = ${tenantId}::uuid
            AND id != ${id}::uuid
            AND assigned_provider_id = ${targetProvider}::uuid
            AND status NOT IN ('cancelled','declined','completed','partially_completed')
            AND preferred_date IS NOT NULL
            AND preferred_date < ${nextSlotEnd}::timestamptz
            AND COALESCE(slot_end_at, preferred_date + interval '60 minutes') > ${nextSlotStart}::timestamptz
          LIMIT 1
        `.execute(trx);
        if (overlap.rows[0]) {
          return { status: 409 as const, error: `Provider slot unavailable: ${overlap.rows[0].booking_number} already occupies this window.` };
        }
        await sql`
          UPDATE gulax_unit_commitments
          SET starts_at = ${nextSlotStart}::timestamptz, ends_at = ${nextSlotEnd}::timestamptz
          WHERE tenant_id = ${tenantId}::uuid AND reference_id = ${id}::uuid AND status = 'active'
        `.execute(trx);
      }

      if (body.action === 'cancel') {
        await releaseBookingUnits(trx, {
          tenantId,
          bookingId: id,
          bookingNumber: cur.booking_number,
          reason: body.reason ?? 'Booking cancelled',
        });
      }

      const noteText = body.reason ?? body.notes ?? body.internal_notes ?? null;
      const note = body.reason
        ? [cur.internal_notes, `${body.action === 'cancel' ? 'Cancelled' : 'Note'} ${new Date().toISOString().slice(0, 10)}: ${body.reason}`].filter(Boolean).join('\n')
        : noteText;

      const findingsPayload = body.inspection_findings
        ?? (body.action === 'inspect' && body.notes ? [...(Array.isArray(cur.inspection_findings) ? cur.inspection_findings : []), { note: body.notes, at: new Date().toISOString(), by: actorId }] : null);
      const evidencePayload = body.completion_evidence
        ?? (body.action === 'record_evidence' && body.notes ? [...(Array.isArray(cur.completion_evidence) ? cur.completion_evidence : []), { note: body.notes, at: new Date().toISOString(), by: actorId }] : null);

      const upd = await sql<any>`
        UPDATE gulax_service_bookings SET
          status = ${nextStatus},
          assigned_provider_id = COALESCE(${body.assigned_provider_id ?? null}::uuid, assigned_provider_id),
          preferred_date = COALESCE(${body.preferred_date ?? null}::timestamptz, preferred_date),
          slot_end_at = COALESCE(${nextSlotEnd ?? null}::timestamptz, slot_end_at),
          rescheduled_count = CASE WHEN ${body.action === 'reschedule'} THEN COALESCE(rescheduled_count, 0) + 1 ELSE COALESCE(rescheduled_count, 0) END,
          cancelled_by = CASE WHEN ${body.action === 'cancel'} THEN ${actorId}::uuid ELSE cancelled_by END,
          cancelled_reason = CASE WHEN ${body.action === 'cancel'} THEN ${body.reason ?? null} ELSE cancelled_reason END,
          inspection_findings = COALESCE(${findingsPayload ? JSON.stringify(findingsPayload) : null}::jsonb, inspection_findings),
          internal_notes = COALESCE(${note}, internal_notes),
          internal_cost_breakdown = COALESCE(${body.internal_cost_breakdown ? JSON.stringify(body.internal_cost_breakdown) : null}::jsonb, internal_cost_breakdown),
          customer_estimate_total = COALESCE(${body.customer_estimate_total ?? null}, customer_estimate_total),
          estimate_status = ${nextEstStatus},
          approval_state = ${nextApprovalState},
          estimate_decided_at = CASE WHEN ${body.action} IN ('approve_estimate','decline_estimate') THEN now() ELSE estimate_decided_at END,
          completion_evidence = COALESCE(${evidencePayload ? JSON.stringify(evidencePayload) : null}::jsonb, completion_evidence),
          signed_off_by = ${signedBy}::uuid,
          signed_off_at = ${signedAt}::timestamptz,
          sync_version = COALESCE(sync_version, 1) + 1,
          updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);

      const row = upd.rows[0];
      if (['reschedule', 'cancel', 'send_estimate', 'approve_estimate', 'decline_estimate'].includes(body.action)) {
        const metaRes = await sql<any>`
          SELECT a.name AS asset_name, a.registration_or_hull, a.permanent_code,
                 c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
                 (SELECT user_id FROM gulax_profiles gp WHERE gp.tenant_id = ${tenantId}::uuid AND gp.customer_id = c.id AND gp.profile_type = 'customer' AND gp.status = 'active' LIMIT 1) AS customer_user_id,
                 (SELECT name FROM users pu WHERE pu.id = ${row.assigned_provider_id ?? null}::uuid) AS provider_name
          FROM gulax_assets a
          JOIN customers c ON c.id = ${row.customer_id}::uuid AND c.tenant_id = a.tenant_id
          WHERE a.tenant_id = ${tenantId}::uuid AND a.id = ${row.asset_id}::uuid
        `.execute(trx);
        const m = metaRes.rows[0];
        if (m) {
          const addedNotifs = await dispatchBookingNotifications(trx, {
            tenantId,
            bookingId: id,
            bookingNumber: row.booking_number,
            assetLabel: [m.asset_name, m.registration_or_hull ?? m.permanent_code].filter(Boolean).join(' · '),
            customerName: m.customer_name,
            customerPhone: m.customer_phone,
            customerEmail: m.customer_email,
            customerUserId: m.customer_user_id ?? null,
            financialApproverUserId: row.financial_approver_user_id ?? null,
            financialApproverName: row.financial_approver_name ?? null,
            providerUserId: row.assigned_provider_id ?? null,
            providerName: m.provider_name ?? null,
            approvalState: nextApprovalState,
            eventLabel: body.action.replace(/_/g, ' '),
            preferredDate: row.preferred_date ? new Date(row.preferred_date).toISOString() : null,
          });
          const mergedLog = [...(Array.isArray(row.notification_log) ? row.notification_log : []), ...addedNotifs];
          await sql`
            UPDATE gulax_service_bookings SET notification_log = ${JSON.stringify(mergedLog)}::jsonb
            WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
          `.execute(trx);
          row.notification_log = mergedLog;
        }
      }

      const auditScope = actor === 'staff' ? 'workspace_admin' : actor;
      await recordBookingAudit(trx, {
        tenantId,
        bookingId: id,
        action: body.action,
        actorUserId: actorId,
        actorRole: String(request.gulaxUser.role).toUpperCase(),
        actorName: request.gulaxUser.name,
        actorScope: auditScope,
        channel: row.booking_channel ?? null,
        reason: body.reason ?? null,
        detail: {
          from_status: cur.status,
          to_status: nextStatus,
          preferred_date: body.preferred_date ?? null,
        },
      });

      if (requestKey) {
        await sql`
          INSERT INTO gulax_offline_sync_receipts (
            tenant_id, scope, entity_id, request_key, request_hash, response_status, response_body, created_by
          ) VALUES (
            ${tenantId}::uuid, 'booking_transition', ${id}::uuid, ${requestKey}, ${requestHash},
            200, ${JSON.stringify({ booking: upd.rows[0] })}::jsonb, ${actorId}::uuid
          )
        `.execute(trx);
      }

      return { status: 200 as const, booking: upd.rows[0], replayed: false };
    });

    if (result.status !== 200) {
      return reply.status(result.status).send({
        error: result.error,
        ...('code' in result ? { code: result.code, current_version: result.current_version } : {}),
      });
    }
    return {
      booking: isCustomerOrFleet(request.gulaxUser) ? sanitizeBookingForCustomer(result.booking) : result.booking,
      ...(result.replayed ? { replayed: true } : {}),
    };
  });

  server.get('/bookings/:id', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const row = await withTenant(request.gulaxUser.tenant_id, (trx) => loadAccessibleBooking(trx, request.gulaxUser, id));
    if (!row) return reply.status(404).send({ error: 'Booking not found' });
    return { booking: isCustomerOrFleet(request.gulaxUser) ? sanitizeBookingForCustomer(row) : row };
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

    const tenantId = request.gulaxUser.tenant_id;
    const actor = bookingActor(request.gulaxUser);
    if (actor === 'customer' && (body.internal_notes !== undefined || body.assigned_provider_id !== undefined)) {
      return reply.status(403).send({ error: 'Only the workshop can change notes or the assigned provider.' });
    }
    if (actor === 'provider' && body.assigned_provider_id !== undefined) {
      return reply.status(403).send({ error: 'Only the workshop can reassign a booking.' });
    }

    const result = await withTenant(tenantId, async (trx) => {
      const cur = await loadAccessibleBooking(trx, request.gulaxUser, id, true);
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
        UPDATE gulax_service_bookings SET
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
    return { booking: isCustomerOrFleet(request.gulaxUser) ? sanitizeBookingForCustomer(result.booking) : result.booking };
  });

  // Issue a Digital Service Card (customer-safe record with sign-off, findings, deferred work, next due)
  server.post('/service-cards', async (request, reply) => {
    if (isCustomerOrFleet(request.gulaxUser)) {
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
      // No default: an omitted unit means "the asset's own unit" (an aircraft card must not become km).
      meter_unit: z.enum(['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles']).optional(),
      template_snapshot: z.record(z.string(), z.any()).default({}),
      components_serviced: z.array(z.any()).default([]),
      parts_fitted: z.array(z.any()).default([]),
      findings: z.string().max(4000).optional().nullable(),
      deferred_work: z.array(z.any()).default([]),
      next_due_summary: z.array(z.any()).default([]),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const actorName = request.gulaxUser.name || 'Authorized Technician';
    const cardNumber = `DSC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const created = await withTenant(tenantId, async (trx) => {
      const a = await sql<any>`SELECT id, owner_customer_id, current_meter, meter_type FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!a.rows[0]) throw Object.assign(new Error('Asset not found in this workspace'), { statusCode: 400 });

      const qual = await checkQualifiedSignOff(trx, tenantId, request.gulaxUser, body.asset_id, body.booking_id ?? null);
      if (!qual.ok) {
        throw Object.assign(new Error(qual.reason), { statusCode: 403 });
      }

      const meterReading = body.meter_reading ?? Number(a.rows[0].current_meter ?? 0);
      const meterUnit = body.meter_unit ?? a.rows[0].meter_type;

      // The card is headed by the workshop (this workspace), and names the technician who did the
      // work (the booking's assigned provider) separately from whoever signs it off.
      const ws = await sql<any>`SELECT name FROM tenants WHERE id = ${tenantId}::uuid`.execute(trx);
      const providerName = body.provider_name ?? ws.rows[0]?.name ?? request.gulaxUser.name ?? request.gulaxUser.email ?? 'Service provider';
      let technicianName: string | null = typeof body.template_snapshot.technician_name === 'string' ? body.template_snapshot.technician_name : null;
      if (!technicianName && body.booking_id) {
        const t = await sql<any>`
          SELECT u.name FROM gulax_service_bookings b JOIN users u ON u.id = b.assigned_provider_id
          WHERE b.tenant_id = ${tenantId}::uuid AND b.id = ${body.booking_id}::uuid
        `.execute(trx);
        technicianName = t.rows[0]?.name ?? null;
      }
      const snapshot = { ...body.template_snapshot, technician_name: technicianName ?? actorName };

      const ins = await sql<any>`
        INSERT INTO gulax_digital_service_cards (
          tenant_id, card_number, asset_id, customer_id, booking_id, job_card_id,
          provider_name, provider_user_id, service_date, meter_reading, meter_unit,
          template_snapshot, components_serviced, parts_fitted, findings,
          deferred_work, next_due_summary, signed_off_by, signed_off_name, signed_off_at
        ) VALUES (
          ${tenantId}::uuid, ${cardNumber}, ${body.asset_id}::uuid,
          ${body.customer_id ?? a.rows[0].owner_customer_id ?? null}::uuid,
          ${body.booking_id ?? null}::uuid, ${body.job_card_id ?? null}::uuid,
          ${providerName}, ${actorId}::uuid,
          ${body.service_date ?? new Date().toISOString()}::timestamptz,
          ${meterReading},
          ${meterUnit},
          ${JSON.stringify(snapshot)}::jsonb,
          ${JSON.stringify(body.components_serviced)}::jsonb,
          ${JSON.stringify(body.parts_fitted)}::jsonb,
          ${body.findings ?? null},
          ${JSON.stringify(body.deferred_work)}::jsonb,
          ${JSON.stringify(body.next_due_summary)}::jsonb,
          ${actorId}::uuid, ${actorName}, now()
        )
        RETURNING *
      `.execute(trx);

      // Record permanent service-card link into Asset Passport timeline
      await sql`
        INSERT INTO gulax_asset_history (
          tenant_id, asset_id, event_type, effective_at, from_value, to_value,
          actor_name, notes, evidence_ref
        ) VALUES (
          ${tenantId}::uuid, ${body.asset_id}::uuid, 'inspection',
          ${body.service_date ?? new Date().toISOString()}::timestamptz,
          ${`${meterReading} ${meterUnit}`},
          ${cardNumber},
          ${actorName},
          ${body.findings ? `Digital Service Card ${cardNumber}: ${body.findings}` : `Digital Service Card ${cardNumber} signed`},
          ${ins.rows[0].id}::text
        )
      `.execute(trx);

      return ins.rows[0];
    });

    return reply.status(201).send({ card: created });
  });

  // Append-only auditable amendment on a signed Digital Service Card
  // Staff view of one machine's signed service cards (the service record page). Customers and fleet
  // reps see theirs through /customer-portal, which applies their ownership/authorisation rules.
  server.get('/assets/:assetId/service-cards', async (request, reply) => {
    if (!isStaff(request.gulaxUser)) {
      return reply.status(403).send({ error: 'Workshop staff only; customers see their cards in the customer portal' });
    }
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const tenantId = request.gulaxUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT c.id, c.card_number, c.service_date, c.provider_name, c.meter_reading, c.meter_unit,
               c.components_serviced, c.parts_fitted, c.deferred_work, c.findings, c.signed_off_name, c.signed_off_at, c.booking_id
        FROM gulax_digital_service_cards c
        WHERE c.tenant_id = ${tenantId}::uuid AND c.asset_id = ${assetId}::uuid
        ORDER BY c.service_date DESC, c.created_at DESC
        LIMIT 100
      `.execute(trx);
      return { cards: res.rows };
    });
  });

  server.post('/service-cards/:id/amend', async (request, reply) => {
    if (isCustomerOrFleet(request.gulaxUser)) {
      return reply.status(403).send({ error: 'Only authorized providers can amend signed service cards' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      reason: z.string().trim().min(5).max(500),
      patch_summary: z.record(z.string(), z.any()),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const actorName = request.gulaxUser.name || 'Authorized Staff';

    const amendment = await withTenant(tenantId, async (trx) => {
      const c = await sql<any>`SELECT id FROM gulax_digital_service_cards WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`.execute(trx);
      if (!c.rows[0]) return null;
      const ins = await sql<any>`
        INSERT INTO gulax_service_card_amendments (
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

  // Compute lifetime service continuity & redacted ownership-era markers for one asset.
  // Operates over lightweight columns only so 500–3,000+ cards evaluate in a few milliseconds.
  async function computeAssetContinuity(trx: any, tenantId: string, targetAssetId: string, cutoffAt?: string | null) {
    const [cardRes, transferRes, planRes] = await Promise.all([
      cutoffAt
        ? sql<{
            id: string; card_number: string; service_date: string;
            meter_reading: string | number | null; meter_unit: string | null; provider_name: string;
          }>`
            SELECT id, card_number, service_date, meter_reading, meter_unit, provider_name
            FROM gulax_digital_service_cards
            WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${targetAssetId}::uuid
              AND service_date <= ${cutoffAt}::timestamptz
            ORDER BY service_date ASC, created_at ASC
          `.execute(trx)
        : sql<{
            id: string; card_number: string; service_date: string;
            meter_reading: string | number | null; meter_unit: string | null; provider_name: string;
          }>`
            SELECT id, card_number, service_date, meter_reading, meter_unit, provider_name
            FROM gulax_digital_service_cards
            WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${targetAssetId}::uuid
            ORDER BY service_date ASC, created_at ASC
          `.execute(trx),
      sql<{ id: string; completed_at: string }>`
        SELECT id, completed_at
        FROM gulax_asset_transfers
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${targetAssetId}::uuid AND status = 'accepted'
          AND completed_at IS NOT NULL
        ORDER BY completed_at ASC
      `.execute(trx),
      sql<{ interval_meter: string | number | null; meter_unit: string | null }>`
        SELECT MIN(interval_meter) AS interval_meter, MAX(meter_unit) AS meter_unit
        FROM gulax_asset_service_items
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${targetAssetId}::uuid
          AND interval_meter IS NOT NULL AND interval_meter > 0
      `.execute(trx),
    ]);

    const rows = cardRes.rows;
    const transfers = transferRes.rows;
    const configuredInterval = planRes.rows[0]?.interval_meter != null ? Number(planRes.rows[0].interval_meter) : null;
    const unit = rows.find((r) => r.meter_unit)?.meter_unit ?? planRes.rows[0]?.meter_unit ?? 'km';

    const positiveDeltas: number[] = [];
    let rollbackCount = 0;
    let prevMeter: number | null = null;
    let firstMeter: number | null = null;
    let latestMeter: number | null = null;

    const annotated = rows.map((r, idx) => {
      const m = r.meter_reading != null && r.meter_reading !== '' ? Number(r.meter_reading) : null;
      let delta: number | null = null;
      let isRollback = false;
      if (m !== null && Number.isFinite(m)) {
        if (firstMeter === null) firstMeter = m;
        latestMeter = m;
        if (prevMeter !== null) {
          delta = m - prevMeter;
          if (delta < 0) {
            rollbackCount++;
            isRollback = true;
          } else if (delta > 0) {
            positiveDeltas.push(delta);
          }
        }
        prevMeter = m;
      }
      const era = 1 + transfers.filter((t) => new Date(t.completed_at).getTime() <= new Date(r.service_date).getTime()).length;
      return { ...r, meter_num: m, delta, is_rollback: isRollback, era, seq: idx + 1 };
    });

    // Infer expected interval from service plan, or median of positive deltas
    let expectedInterval = configuredInterval;
    if (!expectedInterval && positiveDeltas.length > 0) {
      const sorted = [...positiveDeltas].sort((a, b) => a - b);
      expectedInterval = sorted[Math.floor(sorted.length / 2)];
    }

    const toleranceMax = expectedInterval ? expectedInterval * 1.15 : null;
    let onTimeCount = 0;
    let lateCount = 0;
    for (const d of positiveDeltas) {
      if (toleranceMax === null || d <= toleranceMax) onTimeCount++;
      else lateCount++;
    }
    const totalIntervals = positiveDeltas.length + rollbackCount;
    const avgInterval = positiveDeltas.length > 0
      ? Math.round(positiveDeltas.reduce((acc, n) => acc + n, 0) / positiveDeltas.length)
      : null;
    const minInterval = positiveDeltas.length > 0 ? Math.min(...positiveDeltas) : null;
    const maxInterval = positiveDeltas.length > 0 ? Math.max(...positiveDeltas) : null;
    const compliancePct = totalIntervals > 0 ? Math.round((onTimeCount / totalIntervals) * 100) : (rows.length > 0 ? 100 : null);

    const ownershipTransfers = transfers.map((t, i) => {
      const tMs = new Date(t.completed_at).getTime();
      const before = annotated.filter((r) => new Date(r.service_date).getTime() <= tMs);
      const lastBefore = before[before.length - 1];
      return {
        id: t.id,
        completed_at: t.completed_at,
        era_after: i + 2,
        cards_before: before.length,
        meter_at_transfer: lastBefore?.meter_num ?? null,
      };
    });

    // Build a compact booklet summary (up to 60 milestones: always include first, last, anomalies, transfer boundaries, and evenly-spaced points)
    const MAX_MILESTONES = 60;
    let milestones = annotated;
    if (annotated.length > MAX_MILESTONES) {
      const keep = new Set<number>([0, annotated.length - 1]);
      annotated.forEach((r, idx) => {
        if (r.is_rollback || (toleranceMax !== null && r.delta !== null && r.delta > toleranceMax)) keep.add(idx);
        if (idx > 0 && r.era !== annotated[idx - 1].era) { keep.add(idx - 1); keep.add(idx); }
      });
      const step = Math.max(1, Math.floor(annotated.length / (MAX_MILESTONES - Math.min(keep.size, 20))));
      for (let i = 0; i < annotated.length && keep.size < MAX_MILESTONES; i += step) keep.add(i);
      milestones = [...keep].sort((a, b) => a - b).slice(0, MAX_MILESTONES).map((i) => annotated[i]);
    }

    return {
      asset_id: targetAssetId,
      total_cards: rows.length,
      first_service_date: rows[0]?.service_date ?? null,
      latest_service_date: rows[rows.length - 1]?.service_date ?? null,
      first_meter: firstMeter,
      latest_meter: latestMeter,
      meter_unit: unit,
      distance_covered: firstMeter !== null && latestMeter !== null ? Math.max(0, latestMeter - firstMeter) : null,
      expected_interval: expectedInterval,
      interval_source: configuredInterval ? 'service_plan' : (expectedInterval ? 'observed_median' : null),
      avg_interval: avgInterval,
      min_interval: minInterval,
      max_interval: maxInterval,
      total_intervals: totalIntervals,
      on_time_intervals: onTimeCount,
      late_intervals: lateCount,
      rollback_count: rollbackCount,
      compliance_pct: compliancePct,
      ownership_count: 1 + transfers.length,
      ownership_transfers: ownershipTransfers,
      milestones: milestones.map((m) => ({
        id: m.id,
        seq: m.seq,
        card_number: m.card_number,
        service_date: m.service_date,
        meter_reading: m.meter_num,
        meter_unit: m.meter_unit ?? unit,
        delta: m.delta,
        on_time: m.delta === null ? true : (!m.is_rollback && (toleranceMax === null || m.delta <= toleranceMax)),
        is_rollback: m.is_rollback,
        era: m.era,
        provider_name: m.provider_name,
      })),
    };
  }

  // Customer & Fleet Rep Portal Overview (strictly scoped by authorized relationship; no internal notes/costs)
  // Supports server-side pagination, search, km range filters, lifetime continuity metrics,
  // and strict ownership-transfer privacy isolation (bookings/reminders never leak across owners).
  server.get('/customer-portal', async (request) => {
    const tenantId = request.gulaxUser.tenant_id;
    const userId = request.gulaxUser.sub;
    const role = String(request.gulaxUser.role).toUpperCase();
    const q = z.object({
      customer_id: uuid.optional(),
      asset_id: uuid.optional(),
      search: z.string().trim().max(120).optional(),
      asset_search: z.string().trim().max(120).optional(),
      min_km: z.coerce.number().min(0).optional(),
      max_km: z.coerce.number().min(0).optional(),
      page: z.coerce.number().int().min(1).default(1),
      page_size: z.coerce.number().int().min(1).max(100).default(20),
      include_prior_owned: z.enum(['true', 'false']).optional(),
    }).parse(request.query);

    return withTenant(tenantId, async (trx) => {
      let assetIds: string[] = [];
      let customerIds: string[] = [];
      let totalAssets = 0;
      const priorCutoffByAsset = new Map<string, string>();
      const priorAssetIds: string[] = [];

      const assetSearchLike = q.asset_search ? `%${q.asset_search}%` : null;

      if (role === 'FLEET_REP') {
        const fa = await sql<{ asset_id: string }>`
          SELECT asset_id FROM gulax_fleet_authorizations
          WHERE tenant_id = ${tenantId}::uuid AND fleet_rep_user_id = ${userId}::uuid
            AND status = 'active' AND (expires_at IS NULL OR expires_at > now())
        `.execute(trx);
        assetIds = fa.rows.map((r) => r.asset_id);
        totalAssets = assetIds.length;
      } else if (role === 'CUSTOMER') {
        const prof = await sql<{ customer_id: string }>`
          SELECT customer_id FROM gulax_profiles
          WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
            AND profile_type = 'customer' AND status = 'active' AND customer_id IS NOT NULL
        `.execute(trx);
        customerIds = prof.rows.map((r) => r.customer_id);
        if (customerIds.length) {
          const as = await sql<{ id: string }>`
            SELECT id FROM gulax_assets
            WHERE tenant_id = ${tenantId}::uuid AND owner_customer_id = ANY(${customerIds}::uuid[])
          `.execute(trx);
          assetIds = as.rows.map((r) => r.id);
          totalAssets = assetIds.length;

          // Identify previously owned vehicles (read-only archive of cards before transfer)
          const priorTr = await sql<{ asset_id: string; completed_at: string }>`
            SELECT asset_id, MAX(completed_at)::text AS completed_at
            FROM gulax_asset_transfers
            WHERE tenant_id = ${tenantId}::uuid
              AND from_customer_id = ANY(${customerIds}::uuid[])
              AND status = 'accepted'
              AND completed_at IS NOT NULL
            GROUP BY asset_id
          `.execute(trx);
          for (const row of priorTr.rows) {
            if (!assetIds.includes(row.asset_id)) {
              priorAssetIds.push(row.asset_id);
              priorCutoffByAsset.set(row.asset_id, row.completed_at);
            }
          }
        }
      } else if (isManager(request.gulaxUser) && q.customer_id) {
        customerIds = [q.customer_id];
        const as = await sql<{ id: string }>`
          SELECT id FROM gulax_assets
          WHERE tenant_id = ${tenantId}::uuid AND owner_customer_id = ${q.customer_id}::uuid
        `.execute(trx);
        assetIds = as.rows.map((r) => r.id);
        totalAssets = assetIds.length;
      } else {
        // Staff preview of tenant assets (raised cap + searchable so 3,000+ card fleets remain reachable)
        const cntRes = await sql<{ cnt: string }>`
          SELECT COUNT(*)::text AS cnt FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid
        `.execute(trx);
        totalAssets = Number(cntRes.rows[0]?.cnt ?? 0);
        const as = assetSearchLike
          ? await sql<{ id: string }>`
              SELECT id FROM gulax_assets
              WHERE tenant_id = ${tenantId}::uuid
                AND (name ILIKE ${assetSearchLike} OR COALESCE(registration_or_hull, '') ILIKE ${assetSearchLike} OR permanent_code ILIKE ${assetSearchLike})
              ORDER BY created_at DESC LIMIT 250
            `.execute(trx)
          : await sql<{ id: string }>`
              SELECT id FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid ORDER BY created_at DESC LIMIT 250
            `.execute(trx);
        assetIds = as.rows.map((r) => r.id);
        if (q.asset_id && !assetIds.includes(q.asset_id)) {
          const single = await sql<{ id: string }>`
            SELECT id FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${q.asset_id}::uuid LIMIT 1
          `.execute(trx);
          if (single.rows[0]) assetIds = [single.rows[0].id, ...assetIds];
        }
      }

      const includePrior = q.include_prior_owned === 'true' && priorAssetIds.length > 0;
      const allAuthorizedAssetIds = includePrior ? [...assetIds, ...priorAssetIds] : assetIds;

      if (!allAuthorizedAssetIds.length) {
        return {
          assets: [],
          prior_owned_count: priorAssetIds.length,
          total_assets: totalAssets,
          service_cards: [],
          cards_pagination: { page: q.page, page_size: q.page_size, total: 0, total_pages: 1 },
          continuity: null,
          ownership_transfers: [],
          due_items: [],
          reminders: [],
          bookings: [],
        };
      }

      // Narrow target asset filter if requested (must still be inside authorized set)
      const scopedAssetIds = q.asset_id
        ? allAuthorizedAssetIds.filter((id) => id === q.asset_id)
        : allAuthorizedAssetIds;
      const scopedCurrentAssetIds = q.asset_id
        ? assetIds.filter((id) => id === q.asset_id)
        : assetIds;

      const assetsRes = await sql<any>`
        SELECT a.id, a.permanent_code, a.owner_customer_id, a.name, a.asset_class, a.industry_key, a.registration_or_hull,
               a.serial_or_vin, a.make, a.model, a.model_year, a.meter_type, a.current_meter, a.last_meter_at, a.status,
               cust.name AS owner_name, cust.phone AS owner_phone
        FROM gulax_assets a
        LEFT JOIN customers cust ON cust.id = a.owner_customer_id AND cust.tenant_id = a.tenant_id
        WHERE a.tenant_id = ${tenantId}::uuid AND a.id = ANY(${allAuthorizedAssetIds}::uuid[])
        ORDER BY a.name ASC
      `.execute(trx);

      const assets = assetsRes.rows.map((a: any) => {
        const isPrior = priorCutoffByAsset.has(a.id);
        return {
          ...a,
          owner_name: isPrior ? 'Transferred (new owner redacted)' : (a.owner_name ?? null),
          owner_phone: isPrior ? null : (a.owner_phone ?? null),
          ownership_status: isPrior ? 'prior_owner' : 'current_owner',
          transferred_at: priorCutoffByAsset.get(a.id) ?? null,
        };
      });
      const ownerByAsset = new Map<string, string | null>(assets.map((a: any) => [a.id, a.owner_customer_id ?? null]));
      const ownerNameByAsset = new Map<string, string | null>(assets.map((a: any) => [a.id, a.owner_name ?? null]));

      // Build server-side WHERE conditions for service cards
      const searchLike = q.search ? `%${q.search}%` : null;
      const offset = (q.page - 1) * q.page_size;

      // For prior-owned assets (when customer views archive), restrict to cards from their ownership era
      const priorAllowedAssetIds = scopedAssetIds.filter((id) => priorCutoffByAsset.has(id));
      const currentAllowedAssetIds = scopedAssetIds.filter((id) => !priorCutoffByAsset.has(id));

      const cardScopeCond = priorAllowedAssetIds.length > 0 && customerIds.length > 0
        ? sql`(
            c.asset_id = ANY(${currentAllowedAssetIds}::uuid[])
            OR (
              c.asset_id = ANY(${priorAllowedAssetIds}::uuid[])
              AND (
                c.customer_id = ANY(${customerIds}::uuid[])
                OR EXISTS (
                  SELECT 1 FROM gulax_asset_transfers tr
                  WHERE tr.tenant_id = c.tenant_id AND tr.asset_id = c.asset_id
                    AND tr.from_customer_id = ANY(${customerIds}::uuid[])
                    AND tr.status = 'accepted' AND tr.completed_at IS NOT NULL
                    AND c.service_date <= tr.completed_at
                )
              )
            )
          )`
        : sql`c.asset_id = ANY(${scopedAssetIds}::uuid[])`;

      const searchCond = searchLike
        ? sql`AND (
            c.card_number ILIKE ${searchLike}
            OR c.provider_name ILIKE ${searchLike}
            OR COALESCE(c.findings, '') ILIKE ${searchLike}
            OR COALESCE(c.signed_off_name, '') ILIKE ${searchLike}
            OR a.name ILIKE ${searchLike}
            OR COALESCE(a.registration_or_hull, '') ILIKE ${searchLike}
            OR a.permanent_code ILIKE ${searchLike}
            OR COALESCE(cust.name, '') ILIKE ${searchLike}
          )`
        : sql``;
      const minKmCond = q.min_km !== undefined ? sql`AND c.meter_reading >= ${q.min_km}` : sql``;
      const maxKmCond = q.max_km !== undefined ? sql`AND c.meter_reading <= ${q.max_km}` : sql``;

      const countRes = scopedAssetIds.length
        ? await sql<{ cnt: string }>`
            SELECT COUNT(*)::text AS cnt
            FROM gulax_digital_service_cards c
            JOIN gulax_assets a ON a.id = c.asset_id AND a.tenant_id = c.tenant_id
            LEFT JOIN customers cust ON cust.id = a.owner_customer_id AND cust.tenant_id = a.tenant_id
            WHERE c.tenant_id = ${tenantId}::uuid
              AND ${cardScopeCond}
              ${searchCond}
              ${minKmCond}
              ${maxKmCond}
          `.execute(trx)
        : { rows: [{ cnt: '0' }] };

      const totalCards = Number(countRes.rows[0]?.cnt ?? 0);
      const totalPages = Math.max(1, Math.ceil(totalCards / q.page_size));

      const cardsRes = scopedAssetIds.length
        ? await sql<any>`
            SELECT c.*,
              cust_card.name AS card_customer_name,
              COALESCE((
                SELECT json_agg(am ORDER BY am.created_at)
                FROM gulax_service_card_amendments am
                WHERE am.card_id = c.id AND am.tenant_id = c.tenant_id
              ), '[]'::json) AS amendments
            FROM gulax_digital_service_cards c
            JOIN gulax_assets a ON a.id = c.asset_id AND a.tenant_id = c.tenant_id
            LEFT JOIN customers cust ON cust.id = a.owner_customer_id AND cust.tenant_id = a.tenant_id
            LEFT JOIN customers cust_card ON cust_card.id = c.customer_id AND cust_card.tenant_id = c.tenant_id
            WHERE c.tenant_id = ${tenantId}::uuid
              AND ${cardScopeCond}
              ${searchCond}
              ${minKmCond}
              ${maxKmCond}
            ORDER BY c.service_date DESC, c.created_at DESC
            LIMIT ${q.page_size} OFFSET ${offset}
          `.execute(trx)
        : { rows: [] };

      // Redact prior-owner customer_id & name on inherited cards so new owners never see prior owner PII
      const serviceCards = cardsRes.rows.map((c: any) => {
        const curOwner = ownerByAsset.get(c.asset_id) ?? null;
        const isPriorOwnerRecord = Boolean(curOwner && c.customer_id && c.customer_id !== curOwner);
        const ownerName = isPriorOwnerRecord
          ? (role === 'CUSTOMER' || role === 'FLEET_REP' ? 'Prior owner (redacted)' : (c.card_customer_name ?? 'Prior owner'))
          : (ownerNameByAsset.get(c.asset_id) ?? c.card_customer_name ?? null);
        const { card_customer_name: _ignored, ...rest } = c;
        if (isPriorOwnerRecord && (role === 'CUSTOMER' || role === 'FLEET_REP')) {
          return { ...rest, customer_id: null, owner_name: ownerName, prior_owner_record: true };
        }
        return { ...rest, owner_name: ownerName, prior_owner_record: isPriorOwnerRecord };
      });

      // Fetch redacted ownership transfer dates for scoped assets (for timeline dividers)
      const transfersRes = scopedAssetIds.length
        ? await sql<{ id: string; asset_id: string; completed_at: string }>`
            SELECT id, asset_id, completed_at
            FROM gulax_asset_transfers
            WHERE tenant_id = ${tenantId}::uuid
              AND asset_id = ANY(${scopedAssetIds}::uuid[])
              AND status = 'accepted'
              AND completed_at IS NOT NULL
            ORDER BY completed_at ASC
          `.execute(trx)
        : { rows: [] };

      // Compute lifetime continuity when a single asset is focused (or when only 1 asset exists)
      const continuityAssetId = q.asset_id && scopedAssetIds.includes(q.asset_id)
        ? q.asset_id
        : (assets.length === 1 ? assets[0].id : null);
      const continuity = continuityAssetId
        ? await computeAssetContinuity(trx, tenantId, continuityAssetId, priorCutoffByAsset.get(continuityAssetId) ?? null)
        : null;

      // Due items, reminders, and bookings ONLY for currently owned assets — NEVER leak across ownership transfer
      const dueItems = scopedCurrentAssetIds.length
        ? await sql<any>`
            SELECT * FROM gulax_asset_service_items
            WHERE tenant_id = ${tenantId}::uuid AND asset_id = ANY(${scopedCurrentAssetIds}::uuid[])
            ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'due' THEN 2 WHEN 'due_soon' THEN 3 ELSE 4 END, next_due_at ASC NULLS LAST
          `.execute(trx)
        : { rows: [] };

      const reminders = scopedCurrentAssetIds.length
        ? (role === 'CUSTOMER' && customerIds.length > 0
            ? await sql<any>`
                SELECT * FROM gulax_service_reminders
                WHERE tenant_id = ${tenantId}::uuid
                  AND asset_id = ANY(${scopedCurrentAssetIds}::uuid[])
                  AND customer_id = ANY(${customerIds}::uuid[])
                  AND delivery_state <> 'cancelled'
                ORDER BY created_at DESC
                LIMIT 50
              `.execute(trx)
            : await sql<any>`
                SELECT r.* FROM gulax_service_reminders r
                JOIN gulax_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
                WHERE r.tenant_id = ${tenantId}::uuid
                  AND r.asset_id = ANY(${scopedCurrentAssetIds}::uuid[])
                  AND (a.owner_customer_id IS NULL OR r.customer_id = a.owner_customer_id)
                  AND r.delivery_state <> 'cancelled'
                ORDER BY r.created_at DESC
                LIMIT 50
              `.execute(trx))
        : { rows: [] };

      const bookings = scopedCurrentAssetIds.length
        ? (role === 'CUSTOMER' && customerIds.length > 0
            ? await sql<any>`
                SELECT * FROM gulax_service_bookings
                WHERE tenant_id = ${tenantId}::uuid
                  AND asset_id = ANY(${scopedCurrentAssetIds}::uuid[])
                  AND customer_id = ANY(${customerIds}::uuid[])
                ORDER BY created_at DESC
                LIMIT 50
              `.execute(trx)
            : await sql<any>`
                SELECT b.* FROM gulax_service_bookings b
                JOIN gulax_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
                WHERE b.tenant_id = ${tenantId}::uuid
                  AND b.asset_id = ANY(${scopedCurrentAssetIds}::uuid[])
                  AND (a.owner_customer_id IS NULL OR b.customer_id = a.owner_customer_id)
                ORDER BY b.created_at DESC
                LIMIT 50
              `.execute(trx))
        : { rows: [] };

      return {
        assets,
        prior_owned_count: priorAssetIds.length,
        total_assets: totalAssets,
        service_cards: serviceCards,
        cards_pagination: {
          page: q.page,
          page_size: q.page_size,
          total: totalCards,
          total_pages: totalPages,
        },
        continuity,
        ownership_transfers: transfersRes.rows,
        due_items: dueItems.rows,
        reminders: reminders.rows,
        bookings: bookings.rows.map(sanitizeBookingForCustomer),
      };
    });
  });

  // On-demand lifetime continuity & service booklet summary for a single authorized asset
  server.get('/customer-portal/continuity/:assetId', async (request, reply) => {
    const tenantId = request.gulaxUser.tenant_id;
    const userId = request.gulaxUser.sub;
    const role = String(request.gulaxUser.role).toUpperCase();
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);

    return withTenant(tenantId, async (trx) => {
      let cutoff: string | null = null;
      if (role === 'FLEET_REP') {
        const ok = await sql`
          SELECT 1 FROM gulax_fleet_authorizations
          WHERE tenant_id = ${tenantId}::uuid AND fleet_rep_user_id = ${userId}::uuid
            AND asset_id = ${assetId}::uuid AND status = 'active' AND (expires_at IS NULL OR expires_at > now())
          LIMIT 1
        `.execute(trx);
        if (!ok.rows.length) return reply.status(403).send({ error: 'Not authorized for this asset' });
      } else if (role === 'CUSTOMER') {
        const prof = await sql<{ customer_id: string }>`
          SELECT customer_id FROM gulax_profiles
          WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
            AND profile_type = 'customer' AND status = 'active' AND customer_id IS NOT NULL
        `.execute(trx);
        const cIds = prof.rows.map((r) => r.customer_id);
        const owned = cIds.length
          ? await sql`SELECT 1 FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid AND owner_customer_id = ANY(${cIds}::uuid[]) LIMIT 1`.execute(trx)
          : { rows: [] };
        if (!owned.rows.length) {
          const prior = cIds.length
            ? await sql<{ completed_at: string }>`
                SELECT MAX(completed_at)::text AS completed_at FROM gulax_asset_transfers
                WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
                  AND from_customer_id = ANY(${cIds}::uuid[]) AND status = 'accepted' AND completed_at IS NOT NULL
              `.execute(trx)
            : { rows: [] };
          if (!prior.rows[0]?.completed_at) return reply.status(403).send({ error: 'Not authorized for this asset' });
          cutoff = prior.rows[0].completed_at;
        }
      }
      const continuity = await computeAssetContinuity(trx, tenantId, assetId, cutoff);
      return { continuity };
    });
  });
}
