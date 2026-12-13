import crypto from 'node:crypto';
import { sql, type Transaction } from 'kysely';

export interface NotificationDispatchEntry {
  recipient_kind: 'customer' | 'fleet_approver' | 'provider' | 'service_contact';
  recipient_label: string;
  channel: 'in_app' | 'sms' | 'email';
  delivery_state: 'delivered' | 'accepted' | 'captured_local' | 'suppressed' | 'failed';
  detail: string;
  at: string;
}

export interface VerbalApprovalInput {
  scope: string;
  amount: number;
  channel: 'phone' | 'walk_in' | 'in_person' | 'platform_support';
  note?: string | null;
}

export class BookingConflictError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public extras: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function recordBookingAudit(
  trx: Transaction<any>,
  params: {
    tenantId: string;
    bookingId: string;
    action: string;
    actorUserId: string;
    actorRole: string;
    actorName?: string | null;
    actorScope: 'customer' | 'provider' | 'workspace_admin' | 'platform_superadmin';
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
      ${params.tenantId}::uuid,
      ${params.bookingId}::uuid,
      ${params.action},
      ${params.actorUserId}::uuid,
      ${params.actorRole},
      ${params.actorName ?? null},
      ${params.actorScope},
      ${params.channel ?? null},
      ${params.reason ?? null},
      ${JSON.stringify(params.detail ?? {})}::jsonb
    )
  `.execute(trx);
}

/**
 * Reserves compatible parts (workshop_issue) and eligible rental units
 * (rental_reservation) inside the booking transaction.
 */
export async function reserveBookingUnits(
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
    if (!unit) throw new BookingConflictError(404, `Part unit ${item.unit_id} not found in this tenant`);

    const compat = new Set([unit.industry_key, ...(Array.isArray(unit.compatible_industries) ? unit.compatible_industries : [])]);
    if (!compat.has(params.industryKey) && unit.industry_key !== 'custom') {
      throw new BookingConflictError(409, `${unit.name} is not compatible with ${params.industryKey}`);
    }
    if (unit.prohibited_flag) throw new BookingConflictError(409, `${unit.name} is prohibited`);
    if (unit.availability_state === 'quarantined') {
      throw new BookingConflictError(409, `${unit.name} is quarantined and requires quality release`);
    }
    if (unit.industry_key === 'aviation' && (!unit.quality_approved || !unit.certificate_ref)) {
      throw new BookingConflictError(409, `${unit.name} lacks required aviation release certificate`);
    }

    if (unit.serial_number) {
      if (qty !== 1) throw new BookingConflictError(409, 'Serialized unit reservation quantity must be 1');
      if (!['available', 'returned'].includes(unit.availability_state)) {
        throw new BookingConflictError(409, `Part ${unit.name} (${unit.serial_number}) is currently ${unit.availability_state}`);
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
          ${`Reserved for booking ${params.bookingNumber}`}, ${params.actorId}::uuid
        )
        RETURNING id
      `.execute(trx);
      await sql`
        UPDATE gereji_transactable_units SET availability_state = 'reserved', updated_at = now()
        WHERE tenant_id = ${params.tenantId}::uuid AND id = ${unit.id}::uuid
      `.execute(trx);
      reservedParts.push({
        unit_id: unit.id,
        sku: unit.sku,
        name: unit.name,
        serial_number: unit.serial_number,
        quantity: 1,
        unit_price: Number(unit.sale_price ?? 0),
        commitment_id: cRes.rows[0].id,
      });
    } else {
      const avail = Number(unit.stock_quantity ?? 0);
      if (avail < qty) {
        throw new BookingConflictError(409, `Insufficient stock for ${unit.name}: ${avail} left`);
      }
      const cRes = await sql<{ id: string }>`
        INSERT INTO gereji_unit_commitments (
          tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
          quantity, starts_at, ends_at, notes, committed_by
        ) VALUES (
          ${params.tenantId}::uuid, ${unit.id}::uuid, 'workshop_issue', ${params.bookingId}::uuid,
          ${params.bookingNumber}, 'active', ${qty},
          ${params.startsAt ?? new Date().toISOString()}::timestamptz,
          ${params.endsAt ?? null}::timestamptz,
          ${`Reserved ${qty} for booking ${params.bookingNumber}`}, ${params.actorId}::uuid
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
        unit_id: unit.id,
        sku: unit.sku,
        name: unit.name,
        serial_number: null,
        quantity: qty,
        unit_price: Number(unit.sale_price ?? 0),
        commitment_id: cRes.rows[0].id,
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
    if (!unit) throw new BookingConflictError(404, `Rental unit ${r.unit_id} not found in this tenant`);
    if (!['rental_only', 'sale_or_rental'].includes(unit.transaction_mode)) {
      throw new BookingConflictError(409, `${unit.name} is not eligible for rental`);
    }
    if (!['available', 'returned'].includes(unit.availability_state)) {
      throw new BookingConflictError(409, `Rental unit ${unit.name} is currently ${unit.availability_state}`);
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
        ${`Rental reserved for booking ${params.bookingNumber}`}, ${params.actorId}::uuid
      )
      RETURNING id
    `.execute(trx);
    await sql`
      UPDATE gereji_transactable_units SET availability_state = 'reserved', updated_at = now()
      WHERE tenant_id = ${params.tenantId}::uuid AND id = ${unit.id}::uuid
    `.execute(trx);
    reservedRentals.push({
      unit_id: unit.id,
      sku: unit.sku,
      name: unit.name,
      serial_number: unit.serial_number ?? null,
      daily_rate: Number(unit.rental_daily_rate ?? 0),
      deposit_amount: Number(unit.deposit_amount ?? 0),
      commitment_id: cRes.rows[0].id,
    });
  }

  return { reservedParts, reservedRentals };
}

/** Releases every active part and rental commitment held by a booking upon cancellation. */
export async function releaseBookingUnits(
  trx: Transaction<any>,
  params: { tenantId: string; bookingId: string; bookingNumber: string; reason: string },
) {
  const commitments = await sql<any>`
    SELECT c.*, u.serial_number
    FROM gereji_unit_commitments c
    JOIN gereji_transactable_units u ON u.id = c.unit_id AND u.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${params.tenantId}::uuid
      AND c.reference_id = ${params.bookingId}::uuid
      AND c.status = 'active'
    FOR UPDATE OF c
  `.execute(trx);

  for (const c of commitments.rows) {
    await sql`
      UPDATE gereji_unit_commitments
      SET status = 'released', released_at = now(),
          notes = COALESCE(notes || ' | ', '') || ${`Cancelled ${params.bookingNumber}: ${params.reason}`}
      WHERE tenant_id = ${params.tenantId}::uuid AND id = ${c.id}::uuid
    `.execute(trx);

    if (c.serial_number || c.commitment_type === 'rental_reservation') {
      await sql`
        UPDATE gereji_transactable_units
        SET availability_state = 'available', updated_at = now()
        WHERE tenant_id = ${params.tenantId}::uuid AND id = ${c.unit_id}::uuid
      `.execute(trx);
    } else {
      const qty = Number(c.quantity ?? 1);
      await sql`
        UPDATE gereji_transactable_units
        SET stock_quantity = stock_quantity + ${qty}, availability_state = 'available', updated_at = now()
        WHERE tenant_id = ${params.tenantId}::uuid AND id = ${c.unit_id}::uuid
      `.execute(trx);
    }
  }
  return commitments.rows.length;
}

/** Captures local comms + optional live Hudumika notification delivery and returns status entries. */
export async function dispatchBookingNotifications(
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
): Promise<NotificationDispatchEntry[]> {
  const nowIso = new Date().toISOString();
  const entries: NotificationDispatchEntry[] = [];
  const whenTxt = params.preferredDate ? new Date(params.preferredDate).toLocaleString('en-GB') : 'unscheduled slot';

  const captureLocal = async (
    channel: 'in_app' | 'sms' | 'email',
    recipient: string,
    subject: string,
    body: string,
  ) => {
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO gereji_local_comms_capture (id, tenant_id, channel, recipient, subject, body, action_links)
      VALUES (
        ${id}::uuid, ${params.tenantId}::uuid, ${channel}, ${recipient}, ${subject}, ${body},
        ${JSON.stringify({ booking_id: params.bookingId, booking_number: params.bookingNumber, event: params.eventLabel })}::jsonb
      )
    `.execute(trx);
    return id;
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

  // Notify customer (via in_app notification if linked to user, plus SMS/email capture)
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

  // Notify authorized financial approver separately when company approves (e.g. fleet approver)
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

  // Notify assigned provider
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
