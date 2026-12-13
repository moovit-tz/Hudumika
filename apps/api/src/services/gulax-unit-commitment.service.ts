import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

export type UnitCommitmentType =
  | 'sale'
  | 'rental_reservation'
  | 'rental_out'
  | 'workshop_issue'
  | 'maintenance_hold'
  | 'quarantine';

export class UnitCommitmentError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function findUnitIdForAsset(
  trx: Transaction<Database>,
  tenantId: string,
  assetId: string,
): Promise<string | null> {
  const res = await sql<{ id: string }>`
    SELECT id FROM gereji_transactable_units
    WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
    ORDER BY created_at DESC
    LIMIT 1
  `.execute(trx);
  return res.rows[0]?.id ?? null;
}

export async function commitUnitInTrx(
  trx: Transaction<Database>,
  tenantId: string,
  unitId: string,
  opts: {
    commitmentType: UnitCommitmentType;
    referenceId?: string | null;
    referenceNumber?: string | null;
    actorId: string;
    requestKey?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    quantity?: number;
    notes?: string | null;
    initialState?: 'reserved' | 'sold' | 'rented';
  },
): Promise<{ commitment: any; replayed: boolean }> {
  const validReqKey = opts.requestKey && UUID_RE.test(opts.requestKey) ? opts.requestKey : null;
  if (validReqKey) {
    const prior = await sql<any>`
      SELECT * FROM gereji_unit_commitments
      WHERE tenant_id = ${tenantId}::uuid AND request_key = ${validReqKey}::uuid
      LIMIT 1
    `.execute(trx);
    if (prior.rows[0]) {
      return { commitment: prior.rows[0], replayed: true };
    }
  }

  const uRes = await sql<any>`
    SELECT * FROM gereji_transactable_units
    WHERE tenant_id = ${tenantId}::uuid AND id = ${unitId}::uuid
    FOR UPDATE
  `.execute(trx);
  const unit = uRes.rows[0];
  if (!unit) {
    throw new UnitCommitmentError(404, 'Transactable unit not found');
  }

  const qty = opts.quantity ?? 1;

  if (opts.commitmentType !== 'quarantine' && opts.commitmentType !== 'maintenance_hold') {
    if (unit.prohibited_flag) {
      throw new UnitCommitmentError(409, 'Blocked: prohibited part cannot be sold, hired, or issued');
    }
    if (unit.availability_state === 'quarantined') {
      throw new UnitCommitmentError(409, 'Blocked: quarantined unit requires authorized quality release first');
    }
    if (unit.availability_state === 'maintenance_hold') {
      throw new UnitCommitmentError(409, 'Blocked: unit is under maintenance hold');
    }
    if (unit.industry_key === 'aviation' && (!unit.quality_approved || !unit.certificate_ref)) {
      throw new UnitCommitmentError(409, 'Blocked: aviation unit lacks required quality sign-off or trace certificate');
    }
  }

  if (opts.commitmentType === 'sale' && unit.transaction_mode === 'rental_only') {
    throw new UnitCommitmentError(409, 'This unit is configured as rental-only and cannot be sold');
  }
  if (
    (opts.commitmentType === 'rental_reservation' || opts.commitmentType === 'rental_out') &&
    unit.transaction_mode === 'sale_only'
  ) {
    throw new UnitCommitmentError(409, 'This unit is configured as sale-only and cannot be hired out');
  }

  // Non-serialized stock handling on sale / workshop issue
  if (!unit.serial_number && (opts.commitmentType === 'sale' || opts.commitmentType === 'workshop_issue')) {
    const avail = Number(unit.stock_quantity ?? 0);
    if (avail < qty) {
      throw new UnitCommitmentError(409, `Insufficient unit stock: ${avail} available, ${qty} requested`);
    }
    await sql`
      UPDATE gereji_transactable_units
      SET stock_quantity = stock_quantity - ${qty},
          availability_state = CASE WHEN stock_quantity - ${qty} <= 0 THEN 'sold' ELSE 'available' END,
          updated_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ${unitId}::uuid
    `.execute(trx);
    const cRes = await sql<any>`
      INSERT INTO gereji_unit_commitments (
        tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
        starts_at, ends_at, request_key, notes, committed_by
      ) VALUES (
        ${tenantId}::uuid, ${unitId}::uuid, ${opts.commitmentType},
        ${opts.referenceId ?? null}::uuid, ${opts.referenceNumber ?? null}, 'completed',
        ${opts.startsAt ?? new Date().toISOString()}::timestamptz,
        ${opts.endsAt ?? null}::timestamptz, ${validReqKey}::uuid,
        ${opts.notes ?? null}, ${opts.actorId}::uuid
      )
      RETURNING *
    `.execute(trx);
    return { commitment: cRes.rows[0], replayed: false };
  }

  if (unit.serial_number && qty !== 1) {
    throw new UnitCommitmentError(409, 'Serialized units must be committed with quantity 1');
  }
  if (!['available', 'returned'].includes(String(unit.availability_state))) {
    throw new UnitCommitmentError(
      409,
      `Conflict: unit ${unit.sku} (${unit.serial_number ?? unit.id}) is currently ${unit.availability_state}`,
    );
  }

  let commitmentRow: any;
  try {
    const cRes = await sql<any>`
      INSERT INTO gereji_unit_commitments (
        tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
        starts_at, ends_at, request_key, notes, committed_by
      ) VALUES (
        ${tenantId}::uuid, ${unitId}::uuid, ${opts.commitmentType},
        ${opts.referenceId ?? null}::uuid, ${opts.referenceNumber ?? null}, 'active',
        ${opts.startsAt ?? new Date().toISOString()}::timestamptz,
        ${opts.endsAt ?? null}::timestamptz, ${validReqKey}::uuid,
        ${opts.notes ?? null}, ${opts.actorId}::uuid
      )
      RETURNING *
    `.execute(trx);
    commitmentRow = cRes.rows[0];
  } catch (err: any) {
    if (err?.code === '23505') {
      throw new UnitCommitmentError(
        409,
        'Conflict: serialized unit already has an active commitment across store, hire, or workshop',
      );
    }
    throw err;
  }

  const nextUnitState =
    opts.initialState ??
    (opts.commitmentType === 'rental_out'
      ? 'rented'
      : opts.commitmentType === 'maintenance_hold'
        ? 'maintenance_hold'
        : opts.commitmentType === 'quarantine'
          ? 'quarantined'
          : 'reserved');

  await sql`
    UPDATE gereji_transactable_units
    SET availability_state = ${nextUnitState}, updated_at = now()
    WHERE tenant_id = ${tenantId}::uuid AND id = ${unitId}::uuid
  `.execute(trx);

  return { commitment: commitmentRow, replayed: false };
}

export async function transitionUnitByReferenceInTrx(
  trx: Transaction<Database>,
  tenantId: string,
  referenceId: string,
  nextUnitState: 'available' | 'rented' | 'sold',
  opts?: { notes?: string | null },
): Promise<number> {
  const cRes = await sql<any>`
    SELECT * FROM gereji_unit_commitments
    WHERE tenant_id = ${tenantId}::uuid AND reference_id = ${referenceId}::uuid
      AND status IN ('active', 'completed')
    FOR UPDATE
  `.execute(trx);
  if (cRes.rows.length === 0) return 0;

  let touched = 0;
  for (const c of cRes.rows) {
    if (nextUnitState === 'rented') {
      await sql`
        UPDATE gereji_unit_commitments
        SET commitment_type = 'rental_out',
            notes = COALESCE(notes || ' | ', '') || ${opts?.notes ?? 'Checked out on hire'}
        WHERE tenant_id = ${tenantId}::uuid AND id = ${c.id}::uuid AND status = 'active'
      `.execute(trx);
    } else if (nextUnitState === 'sold') {
      await sql`
        UPDATE gereji_unit_commitments
        SET status = 'completed',
            notes = COALESCE(notes || ' | ', '') || ${opts?.notes ?? 'Delivered / sold'}
        WHERE tenant_id = ${tenantId}::uuid AND id = ${c.id}::uuid AND status IN ('active', 'completed')
      `.execute(trx);
    } else {
      await sql`
        UPDATE gereji_unit_commitments
        SET status = 'released',
            released_at = COALESCE(released_at, now()),
            notes = COALESCE(notes || ' | ', '') || ${opts?.notes ?? 'Released'}
        WHERE tenant_id = ${tenantId}::uuid AND id = ${c.id}::uuid
      `.execute(trx);
    }

    await sql`
      UPDATE gereji_transactable_units
      SET availability_state = ${nextUnitState}, updated_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ${c.unit_id}::uuid
    `.execute(trx);
    touched++;
  }
  return touched;
}
