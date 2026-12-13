import crypto from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { withTenant } from '../db/client.js';
import { StaffAccessError, type StaffContext } from './staff-access.service.js';

async function recordBookingAuditInTrx(
  trx: Transaction<any>,
  params: {
    tenantId: string;
    bookingId: string;
    action: string;
    actorUserId: string;
    actorRole: string;
    actorName: string;
    actorScope: 'workspace_admin' | 'platform_superadmin';
    channel?: string | null;
    reason?: string | null;
    detail?: Record<string, unknown>;
  },
) {
  await sql`
    INSERT INTO gereji_booking_audit_log (
      tenant_id, booking_id, action, actor_user_id, actor_role, actor_name,
      actor_scope, channel, reason, detail
    ) VALUES (
      ${params.tenantId}::uuid, ${params.bookingId}::uuid, ${params.action},
      ${params.actorUserId}::uuid, ${params.actorRole}, ${params.actorName},
      ${params.actorScope}, ${params.channel ?? null}, ${params.reason ?? null},
      ${JSON.stringify(params.detail ?? {})}::jsonb
    )
  `.execute(trx);
}

async function reserveUnitsInTrx(
  trx: Transaction<any>,
  params: {
    tenantId: string;
    bookingId: string;
    bookingNumber: string;
    actorId: string;
    industryKey: string;
    startsAt?: string | null;
    endsAt?: string | null;
    parts: Array<{ unit_id: string; quantity?: number }>;
    rentals: Array<{ unit_id: string }>;
  },
) {
  const reservedParts: any[] = [];
  const reservedRentals: any[] = [];

  for (const item of params.parts) {
    const qty = Math.max(1, Number(item.quantity ?? 1));
    const uRes = await sql<any>`
      SELECT * FROM gereji_transactable_units
      WHERE tenant_id = ${params.tenantId}::uuid AND id = ${item.unit_id}::uuid
      FOR UPDATE
    `.execute(trx);
    const unit = uRes.rows[0];
    if (!unit) throw new StaffAccessError(404, 'Part unit not found in this tenant');

    const compat = new Set([unit.industry_key, ...(Array.isArray(unit.compatible_industries) ? unit.compatible_industries : [])]);
    if (!compat.has(params.industryKey) && unit.industry_key !== 'custom') {
      throw new StaffAccessError(409, `${unit.name} is not compatible with ${params.industryKey}`);
    }
    if (unit.prohibited_flag) throw new StaffAccessError(409, `${unit.name} is prohibited`);
    if (unit.availability_state === 'quarantined') throw new StaffAccessError(409, `${unit.name} is quarantined`);
    if (unit.industry_key === 'aviation' && (!unit.quality_approved || !unit.certificate_ref)) {
      throw new StaffAccessError(409, `${unit.name} lacks required aviation quality release`);
    }

    if (unit.serial_number) {
      if (qty !== 1) throw new StaffAccessError(409, 'Serialized unit reservation quantity must be 1');
      if (!['available', 'returned'].includes(unit.availability_state)) {
        throw new StaffAccessError(409, `Part ${unit.name} is currently ${unit.availability_state}`);
      }
      const cRes = await sql<{ id: string }>`
        INSERT INTO gereji_unit_commitments (
          tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
          quantity, starts_at, ends_at, notes, committed_by
        ) VALUES (
          ${params.tenantId}::uuid, ${unit.id}::uuid, 'workshop_issue', ${params.bookingId}::uuid,
          ${params.bookingNumber}, 'active', 1,
          ${params.startsAt ?? new Date().toISOString()}::timestamptz,
          ${params.endsAt ?? null}::timestamptz,
          ${`Reserved for SuperAdmin booking ${params.bookingNumber}`}, ${params.actorId}::uuid
        )
        RETURNING id
      `.execute(trx);
      await sql`
        UPDATE gereji_transactable_units SET availability_state = 'reserved', updated_at = now()
        WHERE tenant_id = ${params.tenantId}::uuid AND id = ${unit.id}::uuid
      `.execute(trx);
      reservedParts.push({
        unit_id: unit.id, sku: unit.sku, name: unit.name, serial_number: unit.serial_number,
        quantity: 1, unit_price: Number(unit.sale_price ?? 0), commitment_id: cRes.rows[0].id,
      });
    } else {
      const avail = Number(unit.stock_quantity ?? 0);
      if (avail < qty) throw new StaffAccessError(409, `Insufficient stock for ${unit.name}: ${avail} left`);
      const cRes = await sql<{ id: string }>`
        INSERT INTO gereji_unit_commitments (
          tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
          quantity, starts_at, ends_at, notes, committed_by
        ) VALUES (
          ${params.tenantId}::uuid, ${unit.id}::uuid, 'workshop_issue', ${params.bookingId}::uuid,
          ${params.bookingNumber}, 'active', ${qty},
          ${params.startsAt ?? new Date().toISOString()}::timestamptz,
          ${params.endsAt ?? null}::timestamptz,
          ${`Reserved ${qty} for SuperAdmin booking ${params.bookingNumber}`}, ${params.actorId}::uuid
        )
        RETURNING id
      `.execute(trx);
      await sql`
        UPDATE gereji_transactable_units
        SET stock_quantity = stock_quantity - ${qty},
            availability_state = CASE WHEN stock_quantity - ${qty} <= 0 THEN 'reserved' ELSE 'available' END,
            updated_at = now()
        WHERE tenant_id = ${params.tenantId}::uuid AND id = ${unit.id}::uuid
      `.execute(trx);
      reservedParts.push({
        unit_id: unit.id, sku: unit.sku, name: unit.name, serial_number: null,
        quantity: qty, unit_price: Number(unit.sale_price ?? 0), commitment_id: cRes.rows[0].id,
      });
    }
  }

  for (const r of params.rentals) {
    const uRes = await sql<any>`
      SELECT * FROM gereji_transactable_units
      WHERE tenant_id = ${params.tenantId}::uuid AND id = ${r.unit_id}::uuid
      FOR UPDATE
    `.execute(trx);
    const unit = uRes.rows[0];
    if (!unit) throw new StaffAccessError(404, 'Rental unit not found in this tenant');
    if (!['rental_only', 'sale_or_rental'].includes(unit.transaction_mode)) {
      throw new StaffAccessError(409, `${unit.name} is not eligible for rental`);
    }
    if (!['available', 'returned'].includes(unit.availability_state)) {
      throw new StaffAccessError(409, `Rental unit ${unit.name} is currently ${unit.availability_state}`);
    }
    const cRes = await sql<{ id: string }>`
      INSERT INTO gereji_unit_commitments (
        tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
        quantity, starts_at, ends_at, notes, committed_by
      ) VALUES (
        ${params.tenantId}::uuid, ${unit.id}::uuid, 'rental_reservation', ${params.bookingId}::uuid,
        ${params.bookingNumber}, 'active', 1,
        ${params.startsAt ?? new Date().toISOString()}::timestamptz,
        ${params.endsAt ?? null}::timestamptz,
        ${`Rental reserved for SuperAdmin booking ${params.bookingNumber}`}, ${params.actorId}::uuid
      )
      RETURNING id
    `.execute(trx);
    await sql`
      UPDATE gereji_transactable_units SET availability_state = 'reserved', updated_at = now()
      WHERE tenant_id = ${params.tenantId}::uuid AND id = ${unit.id}::uuid
    `.execute(trx);
    reservedRentals.push({
      unit_id: unit.id, sku: unit.sku, name: unit.name, serial_number: unit.serial_number ?? null,
      daily_rate: Number(unit.rental_daily_rate ?? 0), deposit_amount: Number(unit.deposit_amount ?? 0),
      commitment_id: cRes.rows[0].id,
    });
  }

  return { reservedParts, reservedRentals };
}

async function releaseUnitsInTrx(trx: Transaction<any>, tenantId: string, bookingId: string, bookingNumber: string, reason: string) {
  const commitments = await sql<any>`
    SELECT c.*, u.serial_number
    FROM gereji_unit_commitments c
    JOIN gereji_transactable_units u ON u.id = c.unit_id AND u.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId}::uuid AND c.reference_id = ${bookingId}::uuid AND c.status = 'active'
    FOR UPDATE OF c
  `.execute(trx);

  for (const c of commitments.rows) {
    await sql`
      UPDATE gereji_unit_commitments
      SET status = 'released', released_at = now(),
          notes = COALESCE(notes || ' | ', '') || ${`Cancelled ${bookingNumber}: ${reason}`}
      WHERE tenant_id = ${tenantId}::uuid AND id = ${c.id}::uuid
    `.execute(trx);
    if (c.serial_number || c.commitment_type === 'rental_reservation') {
      await sql`
        UPDATE gereji_transactable_units SET availability_state = 'available', updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${c.unit_id}::uuid
      `.execute(trx);
    } else {
      const qty = Number(c.quantity ?? 1);
      await sql`
        UPDATE gereji_transactable_units
        SET stock_quantity = stock_quantity + ${qty}, availability_state = 'available', updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${c.unit_id}::uuid
      `.execute(trx);
    }
  }
}

async function dispatchNotificationsInTrx(
  trx: Transaction<any>,
  params: {
    tenantId: string;
    bookingId: string;
    bookingNumber: string;
    assetLabel: string;
    customerName: string;
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerUserId?: string | null;
    financialApproverUserId?: string | null;
    financialApproverName?: string | null;
    providerUserId?: string | null;
    providerName?: string | null;
    approvalState: string;
    eventLabel: string;
    preferredDate?: string | null;
  },
) {
  const nowIso = new Date().toISOString();
  const entries: any[] = [];
  const whenTxt = params.preferredDate ? new Date(params.preferredDate).toLocaleString('en-GB') : 'unscheduled slot';

  const captureLocal = async (channel: string, recipient: string, subject: string, body: string) => {
    await sql`
      INSERT INTO gereji_local_comms_capture (id, tenant_id, channel, recipient, subject, body, action_links)
      VALUES (
        ${crypto.randomUUID()}::uuid, ${params.tenantId}::uuid, ${channel}, ${recipient}, ${subject}, ${body},
        ${JSON.stringify({ booking_id: params.bookingId, booking_number: params.bookingNumber, event: params.eventLabel })}::jsonb
      )
    `.execute(trx);
  };

  const insertInAppNotice = async (userId: string, title: string, msg: string, type: 'info' | 'warning', link: string) => {
    await sql`
      INSERT INTO notifications (
        tenant_id, user_id, title, message, type, channel, read, link,
        app, entity_type, entity_id, entity_label, created_at
      ) VALUES (
        ${params.tenantId}::uuid, ${userId}::uuid, ${title}, ${msg}, ${type}, 'in_app', false, ${link},
        'gereji', 'booking', ${params.bookingId}, ${params.bookingNumber}, now()
      )
    `.execute(trx);
  };

  const customerRecipient = params.customerPhone || params.customerEmail || params.customerName;
  const custMsg = `Gulax booking ${params.bookingNumber} (${params.assetLabel}) ${params.eventLabel} for ${whenTxt}.`;
  await captureLocal(params.customerPhone ? 'sms' : 'email', customerRecipient, `Booking ${params.bookingNumber} · ${params.eventLabel}`, custMsg);
  if (params.customerUserId) {
    await insertInAppNotice(params.customerUserId, `Booking ${params.bookingNumber} ${params.eventLabel}`, custMsg, 'info', '/dashboard/customer-portal');
  }
  entries.push({
    recipient_kind: 'customer',
    recipient_label: customerRecipient,
    channel: params.customerUserId ? 'in_app' : (params.customerPhone ? 'sms' : 'email'),
    delivery_state: params.customerUserId ? 'delivered' : 'captured_local',
    detail: custMsg,
    at: nowIso,
  });

  if (params.financialApproverUserId && params.approvalState === 'pending_fleet_approver') {
    const appMsg = `Approval needed: ${params.bookingNumber} (${params.assetLabel}) booked for ${whenTxt}.`;
    await captureLocal('in_app', params.financialApproverName ?? params.financialApproverUserId, `Approval Required · ${params.bookingNumber}`, appMsg);
    await insertInAppNotice(params.financialApproverUserId, `Approval Required: ${params.bookingNumber}`, appMsg, 'warning', '/dashboard/customer-portal');
    entries.push({
      recipient_kind: 'fleet_approver',
      recipient_label: params.financialApproverName ?? params.financialApproverUserId,
      channel: 'in_app',
      delivery_state: 'delivered',
      detail: appMsg,
      at: nowIso,
    });
  }

  if (params.providerUserId) {
    const provMsg = `Work queue assignment: ${params.bookingNumber} (${params.assetLabel}) for ${params.customerName} · ${whenTxt}.`;
    await captureLocal('in_app', params.providerName ?? params.providerUserId, `Assigned · ${params.bookingNumber}`, provMsg);
    await insertInAppNotice(params.providerUserId, `Assigned ${params.bookingNumber}`, provMsg, 'info', '/dashboard/fundi');
    entries.push({
      recipient_kind: 'provider',
      recipient_label: params.providerName ?? params.providerUserId,
      channel: 'in_app',
      delivery_state: 'delivered',
      detail: provMsg,
      at: nowIso,
    });
  }

  return entries;
}

export async function getSuperAdminTenantContext(
  tenantId: string,
  opts: { q?: string; customer_id?: string; asset_id?: string; industry_key?: string },
) {
  const like = opts.q ? `%${opts.q.toLowerCase()}%` : null;
  return withTenant(tenantId, async (trx) => {
    const tenant = await trx.selectFrom('tenants').select(['id', 'name', 'slug', 'plan', 'active', 'country']).where('id', '=', tenantId).executeTakeFirst();
    if (!tenant) throw new StaffAccessError(404, 'Tenant not found.');

    const [customers, branches, providers, industries] = await Promise.all([
      sql<any>`
        SELECT id, name, phone, email
        FROM customers
        WHERE tenant_id = ${tenantId}::uuid
          AND (${like}::text IS NULL OR lower(name || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) LIKE ${like})
        ORDER BY name ASC LIMIT 100
      `.execute(trx),
      sql<any>`
        SELECT id, code, name, country FROM locations WHERE tenant_id = ${tenantId}::uuid ORDER BY name ASC LIMIT 50
      `.execute(trx),
      sql<any>`
        SELECT DISTINCT u.id, u.name, u.email, u.role, gp.profile_type, gp.trade_specialties, gp.verified_at
        FROM users u
        LEFT JOIN gereji_profiles gp ON gp.tenant_id = u.tenant_id AND gp.user_id = u.id AND gp.status = 'active'
        WHERE u.tenant_id = ${tenantId}::uuid
          AND (upper(u.role) IN ('OWNER','ADMIN','TENANT_ADMIN','MANAGER','MECHANIC','TECHNICIAN','INDEPENDENT_FUNDI') OR gp.profile_type IN ('independent_fundi','company_technician','owner','staff','aviation_quality'))
        ORDER BY u.name ASC LIMIT 100
      `.execute(trx),
      sql<any>`
        SELECT industry_key, display_name, is_enabled, is_default
        FROM gereji_workspace_industries
        WHERE tenant_id = ${tenantId}::uuid AND is_enabled = true
        ORDER BY is_default DESC, display_name ASC
      `.execute(trx),
    ]);

    const assets = (
      await sql<any>`
        SELECT * FROM gereji_assets
        WHERE tenant_id = ${tenantId}::uuid
          AND (${opts.customer_id ?? null}::uuid IS NULL OR owner_customer_id = ${opts.customer_id ?? null}::uuid)
        ORDER BY created_at DESC LIMIT 100
      `.execute(trx)
    ).rows;

    const activeAsset = opts.asset_id ? assets.find((a) => a.id === opts.asset_id) ?? null : null;
    let components: any[] = [];
    let dueItems: any[] = [];
    let openBookings: any[] = [];
    let fleetApprovers: any[] = [];

    if (activeAsset) {
      const [compR, dueR, openR, fleetR] = await Promise.all([
        sql<any>`SELECT id, component_name, position_code, serial_number, status FROM gereji_asset_components WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid ORDER BY component_name`.execute(trx),
        sql<any>`SELECT * FROM gereji_asset_service_items WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'due' THEN 2 WHEN 'due_soon' THEN 3 ELSE 4 END, next_due_at ASC NULLS LAST`.execute(trx),
        sql<any>`SELECT id, booking_number, status, preferred_date, slot_end_at, primary_service_item_id, requested_tasks, booking_channel, acting_staff_name FROM gereji_service_bookings WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${activeAsset.id}::uuid AND status NOT IN ('cancelled','declined','completed','partially_completed') ORDER BY created_at DESC`.execute(trx),
        sql<any>`SELECT fa.*, u.name AS approver_name, u.email AS approver_email, u.role AS approver_role FROM gereji_fleet_authorizations fa JOIN users u ON u.id = fa.fleet_rep_user_id WHERE fa.tenant_id = ${tenantId}::uuid AND fa.asset_id = ${activeAsset.id}::uuid AND fa.status = 'active' AND fa.can_approve_estimates = true AND (fa.expires_at IS NULL OR fa.expires_at > now())`.execute(trx),
      ]);
      components = compR.rows;
      dueItems = dueR.rows;
      openBookings = openR.rows;
      fleetApprovers = fleetR.rows;
    }

    const targetIndustry = opts.industry_key ?? activeAsset?.industry_key ?? industries.rows[0]?.industry_key ?? null;
    const [services, parts, rentals] = await Promise.all([
      sql<any>`
        SELECT id, industry_key, service_code, category, name, description, line_type, unit_label, currency, default_price, estimated_hours
        FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid AND is_active = true
          AND (${targetIndustry ?? null}::text IS NULL OR industry_key = ${targetIndustry ?? null})
        ORDER BY sort_order ASC, name ASC LIMIT 200
      `.execute(trx),
      sql<any>`
        SELECT id, sku, name, serial_number, industry_key, compatible_industries, transaction_mode, availability_state, stock_quantity, sale_price, currency
        FROM gereji_transactable_units
        WHERE tenant_id = ${tenantId}::uuid
          AND availability_state IN ('available', 'returned')
          AND transaction_mode IN ('sale_only', 'sale_or_rental')
          AND prohibited_flag = false
          AND (${targetIndustry ?? null}::text IS NULL OR industry_key = ${targetIndustry ?? null} OR compatible_industries ? ${targetIndustry ?? ''})
        ORDER BY name ASC LIMIT 100
      `.execute(trx),
      sql<any>`
        SELECT id, sku, name, serial_number, industry_key, compatible_industries, transaction_mode, availability_state, rental_daily_rate, deposit_amount, currency
        FROM gereji_transactable_units
        WHERE tenant_id = ${tenantId}::uuid
          AND availability_state IN ('available', 'returned')
          AND transaction_mode IN ('rental_only', 'sale_or_rental')
          AND prohibited_flag = false
        ORDER BY name ASC LIMIT 100
      `.execute(trx),
    ]);

    return {
      tenant,
      customers: customers.rows,
      assets,
      selected_asset: activeAsset,
      components,
      due_items: dueItems,
      open_bookings: openBookings,
      fleet_approvers: fleetApprovers,
      industries: industries.rows,
      branches: branches.rows,
      providers: providers.rows,
      services: services.rows,
      compatible_parts: parts.rows,
      eligible_rentals: rentals.rows,
    };
  });
}

export async function listSuperAdminBookings(tenantId: string) {
  return withTenant(tenantId, async (trx) => {
    const res = await sql<any>`
      SELECT b.*, a.name AS asset_name, a.permanent_code, a.registration_or_hull,
             c.name AS customer_name, c.phone AS customer_phone,
             loc.name AS branch_name, puser.name AS assigned_provider_name
      FROM gereji_service_bookings b
      JOIN gereji_assets a ON a.id = b.asset_id AND a.tenant_id = b.tenant_id
      JOIN customers c ON c.id = b.customer_id AND c.tenant_id = b.tenant_id
      LEFT JOIN locations loc ON loc.id = b.branch_id AND loc.tenant_id = b.tenant_id
      LEFT JOIN users puser ON puser.id = b.assigned_provider_id
      WHERE b.tenant_id = ${tenantId}::uuid
      ORDER BY b.created_at DESC
      LIMIT 100
    `.execute(trx);
    return { bookings: res.rows };
  });
}

export async function getSuperAdminBookingAudit(tenantId: string, bookingId: string) {
  return withTenant(tenantId, async (trx) => {
    const exists = await sql`SELECT 1 FROM gereji_service_bookings WHERE tenant_id = ${tenantId}::uuid AND id = ${bookingId}::uuid`.execute(trx);
    if (!exists.rows[0]) throw new StaffAccessError(404, 'Booking not found in this tenant');
    const res = await sql<any>`
      SELECT id, action, actor_user_id, actor_role, actor_name, actor_scope, channel, reason, detail, created_at
      FROM gereji_booking_audit_log
      WHERE tenant_id = ${tenantId}::uuid AND booking_id = ${bookingId}::uuid
      ORDER BY created_at DESC
    `.execute(trx);
    return { audit: res.rows };
  });
}

export async function createSuperAdminAssistedBooking(ctx: StaffContext, body: {
  tenant_id: string;
  customer_id: string;
  asset_id: string;
  component_id?: string | null;
  industry_key: string;
  source_reminder_id?: string | null;
  primary_service_item_id?: string | null;
  requested_tasks: Array<{ service_item_id?: string | null; task_code?: string; title: string }>;
  selected_service_ids: string[];
  booking_channel: 'platform_support' | 'phone' | 'walk_in' | 'workshop_admin';
  service_location_type: 'branch' | 'mobile_site';
  branch_id?: string | null;
  mobile_site_address?: string | null;
  preferred_date?: string | null;
  slot_end_at?: string | null;
  assigned_provider_id?: string | null;
  service_contact_name?: string | null;
  service_contact_phone?: string | null;
  financial_approver_user_id?: string | null;
  requires_customer_confirmation: boolean;
  deposit_required: number;
  customer_estimate_total?: number;
  customer_instructions?: string | null;
  staff_only_notes?: string | null;
  internal_notes?: string | null;
  verbal_approval?: { scope: string; amount: number; channel: 'phone' | 'walk_in' | 'in_person' | 'platform_support'; note?: string | null } | null;
  reserved_parts: Array<{ unit_id: string; quantity?: number }>;
  reserved_rentals: Array<{ unit_id: string }>;
}) {
  const tenantId = body.tenant_id;
  const bookingNum = `BK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const slotStart = body.preferred_date ?? null;
  const slotEnd = body.slot_end_at ?? (slotStart ? new Date(new Date(slotStart).getTime() + 60 * 60_000).toISOString() : null);
  const linkedTaskId = body.primary_service_item_id ?? body.requested_tasks.find((t) => Boolean(t.service_item_id))?.service_item_id ?? null;

  try {
    return await withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`
        SELECT id, owner_customer_id, name, permanent_code, registration_or_hull, industry_key
        FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid FOR UPDATE
      `.execute(trx);
      const asset = aRes.rows[0];
      if (!asset) throw new StaffAccessError(404, 'Asset not found in the selected tenant');

      const cRes = await sql<any>`
        SELECT id, name, phone, email FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid
      `.execute(trx);
      const customer = cRes.rows[0];
      if (!customer) throw new StaffAccessError(404, 'Customer not found in the selected tenant');

      if (asset.owner_customer_id && asset.owner_customer_id !== body.customer_id) {
        throw new StaffAccessError(400, 'Selected asset belongs to a different customer in this tenant');
      }

      if (body.component_id) {
        const cmp = await sql<any>`
          SELECT 1 FROM gereji_asset_components WHERE tenant_id = ${tenantId}::uuid AND id = ${body.component_id}::uuid AND asset_id = ${body.asset_id}::uuid
        `.execute(trx);
        if (!cmp.rows[0]) throw new StaffAccessError(400, 'Component not found on this asset');
      }

      if (linkedTaskId) {
        const it = await sql<any>`
          SELECT id FROM gereji_asset_service_items WHERE tenant_id = ${tenantId}::uuid AND id = ${linkedTaskId}::uuid AND asset_id = ${body.asset_id}::uuid
        `.execute(trx);
        if (!it.rows[0]) throw new StaffAccessError(400, 'Linked maintenance task not found on this asset');

        const dup = await sql<any>`
          SELECT id, booking_number, status, preferred_date FROM gereji_service_bookings
          WHERE tenant_id = ${tenantId}::uuid AND primary_service_item_id = ${linkedTaskId}::uuid
            AND status NOT IN ('completed','partially_completed','cancelled','declined')
          LIMIT 1
        `.execute(trx);
        if (dup.rows[0]) {
          throw new StaffAccessError(409, `An active booking (${dup.rows[0].booking_number}) already exists for this due task.`);
        }
      }

      if (body.service_location_type === 'branch' && body.branch_id) {
        const br = await sql<any>`SELECT 1 FROM locations WHERE tenant_id = ${tenantId}::uuid AND id = ${body.branch_id}::uuid`.execute(trx);
        if (!br.rows[0]) throw new StaffAccessError(400, 'Selected branch not found in the selected tenant');
      }

      let providerRow: { id: string; name: string } | null = null;
      if (body.assigned_provider_id) {
        const pr = await sql<{ id: string; name: string }>`
          SELECT id, name FROM users WHERE tenant_id = ${tenantId}::uuid AND id = ${body.assigned_provider_id}::uuid
        `.execute(trx);
        if (!pr.rows[0]) throw new StaffAccessError(400, 'Assigned provider does not belong to the selected tenant');
        providerRow = pr.rows[0];

        if (slotStart && slotEnd) {
          await sql`SELECT pg_advisory_xact_lock(hashtext(${`booking-slot:${tenantId}:${body.assigned_provider_id}`}))`.execute(trx);
          const overlap = await sql<any>`
            SELECT booking_number FROM gereji_service_bookings
            WHERE tenant_id = ${tenantId}::uuid AND assigned_provider_id = ${body.assigned_provider_id}::uuid
              AND status NOT IN ('cancelled','declined','completed','partially_completed')
              AND preferred_date IS NOT NULL AND preferred_date < ${slotEnd}::timestamptz
              AND COALESCE(slot_end_at, preferred_date + interval '60 minutes') > ${slotStart}::timestamptz
            LIMIT 1
          `.execute(trx);
          if (overlap.rows[0]) {
            throw new StaffAccessError(409, `Provider slot unavailable: ${overlap.rows[0].booking_number} already occupies this window.`);
          }
        }
      }

      let approverRow: { id: string; name: string; role: string } | null = null;
      if (body.financial_approver_user_id) {
        const ap = await sql<{ id: string; name: string; role: string }>`
          SELECT id, name, role FROM users WHERE tenant_id = ${tenantId}::uuid AND id = ${body.financial_approver_user_id}::uuid
        `.execute(trx);
        if (!ap.rows[0]) throw new StaffAccessError(400, 'Financial approver not found in the selected tenant');
        approverRow = ap.rows[0];
      }

      const selectedServices: any[] = [];
      let catalogSum = 0;
      if (body.selected_service_ids.length > 0) {
        const svcs = await sql<any>`
          SELECT id, service_code, category, name, line_type, unit_label, currency, default_price
          FROM gereji_service_catalog
          WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${body.selected_service_ids}::uuid[]) AND is_active = true
        `.execute(trx);
        for (const sv of svcs.rows) {
          selectedServices.push({
            service_id: sv.id, service_code: sv.service_code, category: sv.category, name: sv.name,
            line_type: sv.line_type, unit_label: sv.unit_label, default_price: Number(sv.default_price ?? 0), quantity: 1,
          });
          catalogSum += Number(sv.default_price ?? 0);
        }
      }

      const mergedTasks = body.requested_tasks.length > 0
        ? body.requested_tasks
        : selectedServices.map((s) => ({ title: s.name, service_item_id: linkedTaskId }));

      const verbalPayload = body.verbal_approval
        ? { ...body.verbal_approval, staff_user_id: ctx.userId, staff_name: ctx.name, staff_role: ctx.isSuperAdmin ? 'SUPER_ADMIN' : 'STAFF', recorded_at: new Date().toISOString() }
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

      const estTotal = verbalPayload ? verbalPayload.amount : (body.customer_estimate_total ?? catalogSum);
      const bookingId = crypto.randomUUID();
      const actingRole = ctx.isSuperAdmin ? 'SUPER_ADMIN' : (ctx.roles[0]?.key?.toUpperCase() ?? 'PLATFORM_STAFF');

      await sql`
        INSERT INTO gereji_service_bookings (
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
          ${body.booking_channel}, ${ctx.userId}::uuid, ${actingRole}, ${ctx.name}, 'platform_superadmin',
          ${body.service_location_type},
          ${body.service_location_type === 'branch' ? (body.branch_id ?? null) : null}::uuid,
          ${body.service_location_type === 'mobile_site' ? (body.mobile_site_address ?? null) : null},
          ${body.service_contact_name ?? null}, ${body.service_contact_phone ?? null},
          ${approverRow?.id ?? null}::uuid, ${approverRow?.name ?? null}, ${approverRow?.role ?? null},
          ${approvalState}, ${body.requires_customer_confirmation}, ${body.deposit_required}, ${estTotal},
          ${verbalPayload ? JSON.stringify(verbalPayload) : null}::jsonb,
          ${body.customer_instructions ?? null}, ${body.staff_only_notes ?? null}, ${body.internal_notes ?? null},
          ${ctx.userId}::uuid
        )
      `.execute(trx);

      const reserved = await reserveUnitsInTrx(trx, {
        tenantId, bookingId, bookingNumber: bookingNum, actorId: ctx.userId,
        industryKey: body.industry_key, startsAt: slotStart, endsAt: slotEnd,
        parts: body.reserved_parts, rentals: body.reserved_rentals,
      });

      const custProf = await sql<{ user_id: string }>`
        SELECT user_id FROM gereji_profiles
        WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customer.id}::uuid AND profile_type = 'customer' AND status = 'active' AND user_id IS NOT NULL LIMIT 1
      `.execute(trx);

      const notifEntries = await dispatchNotificationsInTrx(trx, {
        tenantId, bookingId, bookingNumber: bookingNum,
        assetLabel: [asset.name, asset.registration_or_hull ?? asset.permanent_code].filter(Boolean).join(' · '),
        customerName: customer.name, customerPhone: customer.phone, customerEmail: customer.email,
        customerUserId: custProf.rows[0]?.user_id ?? null,
        financialApproverUserId: approverRow?.id ?? null, financialApproverName: approverRow?.name ?? null,
        providerUserId: providerRow?.id ?? null, providerName: providerRow?.name ?? null,
        approvalState, eventLabel: 'confirmed', preferredDate: slotStart,
      });

      const bkUpd = await sql<any>`
        UPDATE gereji_service_bookings
        SET reserved_parts = ${JSON.stringify(reserved.reservedParts)}::jsonb,
            reserved_rentals = ${JSON.stringify(reserved.reservedRentals)}::jsonb,
            notification_log = ${JSON.stringify(notifEntries)}::jsonb,
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${bookingId}::uuid
        RETURNING *
      `.execute(trx);

      if (body.source_reminder_id) {
        await sql`
          UPDATE gereji_service_reminders
          SET action_booking_id = ${bookingId}::uuid, delivery_state = 'cancelled',
              cancelled_reason = 'Platform booking created from reminder', updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.source_reminder_id}::uuid
        `.execute(trx);
      }

      await recordBookingAuditInTrx(trx, {
        tenantId, bookingId, action: 'created',
        actorUserId: ctx.userId, actorRole: actingRole, actorName: ctx.name,
        actorScope: 'platform_superadmin', channel: body.booking_channel,
        detail: {
          target_tenant_id: tenantId, customer_id: customer.id, asset_id: asset.id,
          primary_service_item_id: linkedTaskId, approval_state: approvalState,
          reserved_parts_count: reserved.reservedParts.length, reserved_rentals_count: reserved.reservedRentals.length,
        },
      });
      if (verbalPayload) {
        await recordBookingAuditInTrx(trx, {
          tenantId, bookingId, action: 'verbal_approval_recorded',
          actorUserId: ctx.userId, actorRole: actingRole, actorName: ctx.name,
          actorScope: 'platform_superadmin', channel: verbalPayload.channel, detail: verbalPayload,
        });
      }

      return { booking: bkUpd.rows[0], notifications: notifEntries };
    });
  } catch (err: any) {
    if (err instanceof StaffAccessError) throw err;
    if (err?.code === '23505') {
      throw new StaffAccessError(409, 'An active booking already exists for this due maintenance task.');
    }
    throw err;
  }
}

export async function transitionSuperAdminAssistedBooking(
  ctx: StaffContext,
  params: { tenant_id: string; booking_id: string; action: 'reschedule' | 'cancel'; preferred_date?: string | null; slot_end_at?: string | null; reason?: string },
) {
  return withTenant(params.tenant_id, async (trx) => {
    const curRes = await sql<any>`
      SELECT * FROM gereji_service_bookings WHERE tenant_id = ${params.tenant_id}::uuid AND id = ${params.booking_id}::uuid FOR UPDATE
    `.execute(trx);
    const cur = curRes.rows[0];
    if (!cur) throw new StaffAccessError(404, 'Booking not found in the selected tenant');

    const actingRole = ctx.isSuperAdmin ? 'SUPER_ADMIN' : 'PLATFORM_STAFF';
    if (params.action === 'cancel') {
      if (['completed', 'partially_completed', 'cancelled', 'declined'].includes(cur.status)) {
        throw new StaffAccessError(409, `Cannot cancel a ${cur.status} booking.`);
      }
      if (!params.reason?.trim()) throw new StaffAccessError(400, 'Give a reason for cancelling.');
      await releaseUnitsInTrx(trx, params.tenant_id, params.booking_id, cur.booking_number, params.reason);
      const upd = await sql<any>`
        UPDATE gereji_service_bookings
        SET status = 'cancelled', cancelled_by = ${ctx.userId}::uuid, cancelled_reason = ${params.reason},
            sync_version = COALESCE(sync_version, 1) + 1, updated_at = now()
        WHERE tenant_id = ${params.tenant_id}::uuid AND id = ${params.booking_id}::uuid
        RETURNING *
      `.execute(trx);
      await recordBookingAuditInTrx(trx, {
        tenantId: params.tenant_id, bookingId: params.booking_id, action: 'cancelled',
        actorUserId: ctx.userId, actorRole: actingRole, actorName: ctx.name,
        actorScope: 'platform_superadmin', channel: cur.booking_channel, reason: params.reason,
        detail: { from_status: cur.status, to_status: 'cancelled' },
      });
      return { booking: upd.rows[0] };
    }

    if (!params.preferred_date) throw new StaffAccessError(400, 'Choose the new date.');
    const slotEnd = params.slot_end_at ?? new Date(new Date(params.preferred_date).getTime() + 60 * 60_000).toISOString();
    if (cur.assigned_provider_id) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`booking-slot:${params.tenant_id}:${cur.assigned_provider_id}`}))`.execute(trx);
      const overlap = await sql<any>`
        SELECT booking_number FROM gereji_service_bookings
        WHERE tenant_id = ${params.tenant_id}::uuid AND id != ${params.booking_id}::uuid
          AND assigned_provider_id = ${cur.assigned_provider_id}::uuid
          AND status NOT IN ('cancelled','declined','completed','partially_completed')
          AND preferred_date IS NOT NULL AND preferred_date < ${slotEnd}::timestamptz
          AND COALESCE(slot_end_at, preferred_date + interval '60 minutes') > ${params.preferred_date}::timestamptz
        LIMIT 1
      `.execute(trx);
      if (overlap.rows[0]) throw new StaffAccessError(409, `Provider slot unavailable: ${overlap.rows[0].booking_number} already occupies this window.`);
    }
    await sql`
      UPDATE gereji_unit_commitments SET starts_at = ${params.preferred_date}::timestamptz, ends_at = ${slotEnd}::timestamptz
      WHERE tenant_id = ${params.tenant_id}::uuid AND reference_id = ${params.booking_id}::uuid AND status = 'active'
    `.execute(trx);
    const upd = await sql<any>`
      UPDATE gereji_service_bookings
      SET status = 'rescheduled', preferred_date = ${params.preferred_date}::timestamptz, slot_end_at = ${slotEnd}::timestamptz,
          rescheduled_count = COALESCE(rescheduled_count, 0) + 1, sync_version = COALESCE(sync_version, 1) + 1, updated_at = now()
      WHERE tenant_id = ${params.tenant_id}::uuid AND id = ${params.booking_id}::uuid
      RETURNING *
    `.execute(trx);
    await recordBookingAuditInTrx(trx, {
      tenantId: params.tenant_id, bookingId: params.booking_id, action: 'reschedule',
      actorUserId: ctx.userId, actorRole: actingRole, actorName: ctx.name,
      actorScope: 'platform_superadmin', channel: cur.booking_channel, reason: params.reason ?? null,
      detail: { from_date: cur.preferred_date, to_date: params.preferred_date },
    });
    return { booking: upd.rows[0] };
  });
}
