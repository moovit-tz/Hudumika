import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { canSignOffAviationQuality, isManager } from '../middleware/auth.js';

const uuid = z.string().uuid();

/**
 * Unified Multi-Industry Catalogue, Serialized Units, Cross-Channel Commitments & Aviation Gate.
 *
 * Enforces three distinct concepts:
 * 1. Workspace industries (what industries the business operates in)
 * 2. Compatible industries/machines (what machines a part fits — retaining ONE stock balance)
 * 3. Transaction mode (sale_only | rental_only | sale_or_rental)
 *
 * Database partial unique index `idx_gereji_unit_single_active_commitment` prevents a sale,
 * rental reservation, workshop issue, maintenance hold, or quarantine from committing the
 * same serialized unit concurrently.
 */
export async function catalogUnifiedRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List transactable units across industries with active commitment status
  server.get('/units', async (request) => {
    const q = z.object({
      industry_key: z.string().optional(),
      transaction_mode: z.enum(['sale_only', 'rental_only', 'sale_or_rental']).optional(),
      availability_state: z.enum([
        'available', 'reserved', 'rented', 'sold', 'returned', 'quarantined', 'maintenance_hold', 'retired',
      ]).optional(),
      q: z.string().max(120).optional(),
    }).parse(request.query);
    const tenantId = request.gerejiUser.tenant_id;
    const like = q.q ? `%${q.q.toLowerCase()}%` : null;

    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT u.*,
          (
            SELECT json_build_object(
              'id', c.id, 'commitment_type', c.commitment_type,
              'reference_number', c.reference_number, 'starts_at', c.starts_at, 'ends_at', c.ends_at
            )
            FROM gereji_unit_commitments c
            WHERE c.tenant_id = u.tenant_id AND c.unit_id = u.id AND c.status = 'active'
            LIMIT 1
          ) AS active_commitment
        FROM gereji_transactable_units u
        WHERE u.tenant_id = ${tenantId}::uuid
          AND (${q.industry_key ?? null}::text IS NULL
               OR u.industry_key = ${q.industry_key ?? null}
               OR u.compatible_industries ? ${q.industry_key ?? ''})
          AND (${q.transaction_mode ?? null}::text IS NULL OR u.transaction_mode = ${q.transaction_mode ?? null})
          AND (${q.availability_state ?? null}::text IS NULL OR u.availability_state = ${q.availability_state ?? null})
          AND (${like}::text IS NULL OR lower(u.sku || ' ' || u.name || ' ' || coalesce(u.serial_number, '')) LIKE ${like})
        ORDER BY u.updated_at DESC
        LIMIT 300
      `.execute(trx);
      return { units: res.rows };
    });
  });

  // Register a unified part or serialized unit (sale_only | rental_only | sale_or_rental)
  server.post('/units', async (request, reply) => {
    const body = z.object({
      sku: z.string().trim().min(1).max(80),
      name: z.string().trim().min(2).max(200),
      part_id: uuid.optional().nullable(),
      product_id: uuid.optional().nullable(),
      asset_id: uuid.optional().nullable(),
      anga_stock_unit_id: uuid.optional().nullable(),
      serial_number: z.string().trim().max(100).optional().nullable(),
      lot_number: z.string().trim().max(100).optional().nullable(),
      industry_key: z.string().trim().min(2).max(48).default('cars'),
      compatible_industries: z.array(z.string().trim().min(2)).default([]),
      transaction_mode: z.enum(['sale_only', 'rental_only', 'sale_or_rental']).default('sale_only'),
      availability_state: z.enum(['available', 'quarantined', 'maintenance_hold']).default('available'),
      location_id: uuid.optional().nullable(),
      condition_code: z.string().trim().max(30).default('NEW'),
      quality_approved: z.boolean().default(true),
      certificate_ref: z.string().trim().max(120).optional().nullable(),
      prohibited_flag: z.boolean().default(false),
      currency: z.string().length(3).default('TZS'),
      sale_price: z.number().nonnegative().default(0),
      rental_daily_rate: z.number().nonnegative().default(0),
      deposit_amount: z.number().nonnegative().default(0),
      stock_quantity: z.number().nonnegative().default(1),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const compat = Array.from(new Set([body.industry_key, ...body.compatible_industries]));

    const created = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        INSERT INTO gereji_transactable_units (
          tenant_id, sku, name, part_id, product_id, asset_id, anga_stock_unit_id,
          serial_number, lot_number, industry_key, compatible_industries, transaction_mode,
          availability_state, location_id, condition_code, quality_approved, certificate_ref,
          prohibited_flag, currency, sale_price, rental_daily_rate, deposit_amount, stock_quantity, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.sku}, ${body.name}, ${body.part_id ?? null}::uuid,
          ${body.product_id ?? null}::uuid, ${body.asset_id ?? null}::uuid,
          ${body.anga_stock_unit_id ?? null}::uuid, ${body.serial_number ?? null}, ${body.lot_number ?? null},
          ${body.industry_key}, ${JSON.stringify(compat)}::jsonb, ${body.transaction_mode},
          ${body.availability_state}, ${body.location_id ?? null}::uuid, ${body.condition_code},
          ${body.quality_approved}, ${body.certificate_ref ?? null}, ${body.prohibited_flag},
          ${body.currency}, ${body.sale_price}, ${body.rental_daily_rate}, ${body.deposit_amount},
          ${body.stock_quantity}, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      const unit = res.rows[0];

      // If created in quarantine or maintenance_hold, also insert an active commitment lock
      if (body.availability_state === 'quarantined' || body.availability_state === 'maintenance_hold') {
        await sql`
          INSERT INTO gereji_unit_commitments (
            tenant_id, unit_id, commitment_type, status, notes, committed_by
          ) VALUES (
            ${tenantId}::uuid, ${unit.id}::uuid,
            ${body.availability_state === 'quarantined' ? 'quarantine' : 'maintenance_hold'},
            'active', 'Initial hold on unit registration', ${actorId}::uuid
          )
        `.execute(trx);
      }

      return unit;
    });

    return reply.status(201).send({ unit: created });
  });

  // Commit a unit for sale, rental reservation, workshop issue, maintenance hold, or quarantine
  server.post('/units/:id/commit', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      commitment_type: z.enum(['sale', 'rental_reservation', 'rental_out', 'workshop_issue', 'maintenance_hold', 'quarantine']),
      reference_id: uuid.optional().nullable(),
      reference_number: z.string().trim().max(80).optional().nullable(),
      starts_at: z.string().datetime({ offset: true }).optional(),
      ends_at: z.string().datetime({ offset: true }).optional().nullable(),
      request_key: uuid.optional().nullable(),
      notes: z.string().trim().max(500).optional().nullable(),
      quantity: z.number().positive().default(1),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    try {
      const result = await withTenant(tenantId, async (trx) => {
        // Idempotent replay check
        if (body.request_key) {
          const prior = await sql<any>`
            SELECT * FROM gereji_unit_commitments
            WHERE tenant_id = ${tenantId}::uuid AND request_key = ${body.request_key}::uuid
          `.execute(trx);
          if (prior.rows[0]) {
            return { commitment: prior.rows[0], replayed: true };
          }
        }

        const uRes = await sql<any>`
          SELECT * FROM gereji_transactable_units
          WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
          FOR UPDATE
        `.execute(trx);
        const unit = uRes.rows[0];
        if (!unit) throw Object.assign(new Error('Unit not found'), { statusCode: 404 });

        // Aviation safety & prohibited-part hard gate
        if (body.commitment_type !== 'quarantine' && body.commitment_type !== 'maintenance_hold') {
          if (unit.prohibited_flag) {
            throw Object.assign(new Error('Blocked: prohibited part cannot be sold, rented, or issued'), { statusCode: 409 });
          }
          if (unit.availability_state === 'quarantined') {
            throw Object.assign(new Error('Blocked: quarantined unit requires authorized quality release first'), { statusCode: 409 });
          }
          if (unit.availability_state === 'maintenance_hold') {
            throw Object.assign(new Error('Blocked: unit is under maintenance hold'), { statusCode: 409 });
          }
          if (unit.industry_key === 'aviation' && (!unit.quality_approved || !unit.certificate_ref)) {
            throw Object.assign(new Error('Blocked: aviation unit lacks required quality sign-off or trace certificate'), { statusCode: 409 });
          }
        }

        // Enforce transaction mode (sale_only vs rental_only vs sale_or_rental)
        if (body.commitment_type === 'sale' && unit.transaction_mode === 'rental_only') {
          throw Object.assign(new Error('This unit is configured as rental-only and cannot be sold'), { statusCode: 409 });
        }
        if ((body.commitment_type === 'rental_reservation' || body.commitment_type === 'rental_out') && unit.transaction_mode === 'sale_only') {
          throw Object.assign(new Error('This unit is configured as sale-only and cannot be rented'), { statusCode: 409 });
        }

        // For non-serialized consumable stock (serial_number IS NULL) on sale, deduct shared stock balance cleanly
        if (!unit.serial_number && body.commitment_type === 'sale') {
          const avail = Number(unit.stock_quantity);
          if (avail < body.quantity) {
            throw Object.assign(new Error(`Insufficient stock: ${avail} available, ${body.quantity} requested`), { statusCode: 409 });
          }
          await sql`
            UPDATE gereji_transactable_units
            SET stock_quantity = stock_quantity - ${body.quantity},
                availability_state = CASE WHEN stock_quantity - ${body.quantity} <= 0 THEN 'sold' ELSE 'available' END,
                updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
          `.execute(trx);
          const cRes = await sql<any>`
            INSERT INTO gereji_unit_commitments (
              tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
              starts_at, ends_at, request_key, notes, committed_by
            ) VALUES (
              ${tenantId}::uuid, ${id}::uuid, 'sale', ${body.reference_id ?? null}::uuid,
              ${body.reference_number ?? null}, 'completed',
              ${body.starts_at ?? new Date().toISOString()}::timestamptz,
              ${body.ends_at ?? null}::timestamptz, ${body.request_key ?? null}::uuid,
              ${body.notes ?? null}, ${actorId}::uuid
            )
            RETURNING *
          `.execute(trx);
          return { commitment: cRes.rows[0], replayed: false, remaining_stock: avail - body.quantity };
        }

        // Serialized unit: insert active commitment (DB partial unique index rejects concurrent commitments)
        const cRes = await sql<any>`
          INSERT INTO gereji_unit_commitments (
            tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
            starts_at, ends_at, request_key, notes, committed_by
          ) VALUES (
            ${tenantId}::uuid, ${id}::uuid, ${body.commitment_type},
            ${body.reference_id ?? null}::uuid, ${body.reference_number ?? null}, 'active',
            ${body.starts_at ?? new Date().toISOString()}::timestamptz,
            ${body.ends_at ?? null}::timestamptz, ${body.request_key ?? null}::uuid,
            ${body.notes ?? null}, ${actorId}::uuid
          )
          RETURNING *
        `.execute(trx);

        const nextState =
          body.commitment_type === 'sale' ? 'sold'
            : body.commitment_type === 'rental_reservation' ? 'reserved'
              : body.commitment_type === 'rental_out' ? 'rented'
                : body.commitment_type === 'maintenance_hold' ? 'maintenance_hold'
                  : body.commitment_type === 'quarantine' ? 'quarantined'
                    : 'reserved';

        await sql`
          UPDATE gereji_transactable_units
          SET availability_state = ${nextState}, updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        `.execute(trx);

        return { commitment: cRes.rows[0], replayed: false };
      });
      return reply.status(result.replayed ? 200 : 201).send(result);
    } catch (err: any) {
      if (err?.code === '23505') {
        return reply.status(409).send({
          error: 'Conflict: this serialized unit already has an active commitment (sale, rental, workshop issue, or hold).',
        });
      }
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      return reply.status(status).send({ error: err?.message ?? 'Unable to commit unit' });
    }
  });

  // Release / complete an active commitment (e.g. rental return, quality release from quarantine, end maintenance hold)
  server.post('/units/:id/release', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      next_state: z.enum(['available', 'returned', 'maintenance_hold', 'retired']).default('available'),
      notes: z.string().trim().max(500).optional().nullable(),
      certificate_ref: z.string().trim().max(120).optional().nullable(),
    }).parse(request.body ?? {});

    const tenantId = request.gerejiUser.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const uRes = await sql<any>`
        SELECT * FROM gereji_transactable_units
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        FOR UPDATE
      `.execute(trx);
      const unit = uRes.rows[0];
      if (!unit) return reply.status(404).send({ error: 'Unit not found' });

      // Aviation quarantine release requires aviation quality authority
      if (unit.availability_state === 'quarantined' && !canSignOffAviationQuality(request.gerejiUser)) {
        return reply.status(403).send({ error: 'Releasing a quarantined aviation unit requires aviation quality authorization (manage:anga-quality)' });
      }

      await sql`
        UPDATE gereji_unit_commitments
        SET status = 'released', released_at = now(),
            notes = COALESCE(notes || ' | ', '') || ${body.notes ?? 'Released'}
        WHERE tenant_id = ${tenantId}::uuid AND unit_id = ${id}::uuid AND status = 'active'
      `.execute(trx);

      const updated = await sql<any>`
        UPDATE gereji_transactable_units
        SET availability_state = ${body.next_state},
            quality_approved = CASE WHEN ${unit.availability_state} = 'quarantined' AND ${body.next_state} = 'available' THEN true ELSE quality_approved END,
            certificate_ref = COALESCE(${body.certificate_ref ?? null}, certificate_ref),
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);

      return { unit: updated.rows[0] };
    });
  });

  // Aviation migration reconciliation summary (pre/post identifiers, quantities, restrictions, commitments & money)
  server.get('/reconciliation', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const counts = await sql<any>`
        SELECT
          (SELECT count(*)::int FROM gereji_anga_parts WHERE tenant_id = ${tenantId}::uuid) AS anga_parts_count,
          (SELECT count(*)::int FROM gereji_anga_stock_units WHERE tenant_id = ${tenantId}::uuid) AS anga_stock_units_count,
          (SELECT coalesce(sum(quantity), 0)::numeric::float8 FROM gereji_anga_stock_units WHERE tenant_id = ${tenantId}::uuid) AS anga_stock_qty_total,
          (SELECT coalesce(sum(stock_quantity), 0)::numeric::float8 FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL) AS migrated_stock_qty_total,
          (SELECT count(*)::int FROM gereji_anga_stock_units su JOIN gereji_anga_parts p ON p.id = su.part_id WHERE su.tenant_id = ${tenantId}::uuid AND p.prohibited = true) AS anga_prohibited_units_count,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL AND prohibited_flag = true) AS migrated_prohibited_units_count,
          (SELECT count(*)::int FROM gereji_anga_hire_reservations WHERE tenant_id = ${tenantId}::uuid AND status IN ('held','confirmed','out')) AS anga_open_commitments_count,
          (SELECT count(*)::int FROM gereji_unit_commitments c JOIN gereji_transactable_units u ON u.id = c.unit_id WHERE c.tenant_id = ${tenantId}::uuid AND c.status = 'active' AND u.anga_stock_unit_id IS NOT NULL) AS migrated_open_commitments_count,
          (SELECT count(*)::int FROM gereji_anga_rfqs WHERE tenant_id = ${tenantId}::uuid) AS anga_rfqs_count,
          (SELECT count(*)::int FROM gereji_anga_quotes WHERE tenant_id = ${tenantId}::uuid) AS anga_quotes_count,
          (SELECT coalesce(sum(total_minor), 0)::bigint::text FROM gereji_anga_quotes WHERE tenant_id = ${tenantId}::uuid) AS anga_quotes_total_minor,
          (SELECT count(*)::int FROM gereji_anga_aog_cases WHERE tenant_id = ${tenantId}::uuid) AS anga_aog_cases_count,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid) AS unified_units_count,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL) AS migrated_anga_units_count,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND industry_key = 'aviation') AS unified_aviation_units_count,
          (SELECT count(*)::int FROM gereji_workspace_industries WHERE tenant_id = ${tenantId}::uuid AND industry_key = 'aviation' AND is_enabled = true) AS aviation_industry_enabled
      `.execute(trx);
      const r = counts.rows[0];
      return {
        reconciliation: {
          ...r,
          all_reconciled:
            Number(r.anga_stock_units_count) === Number(r.migrated_anga_units_count) &&
            Number(r.anga_stock_qty_total) === Number(r.migrated_stock_qty_total) &&
            Number(r.anga_prohibited_units_count) === Number(r.migrated_prohibited_units_count),
        },
      };
    });
  });

  // Idempotent migration of gereji_anga_stock_units & active holds into gereji_transactable_units (never alters source rows)
  server.post('/reconcile-anga', async (request, reply) => {
    if (!isManager(request.gerejiUser) && !canSignOffAviationQuality(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager or aviation quality authority required to run ANGA reconciliation' });
    }
    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    return withTenant(tenantId, async (trx) => {
      const units = (await sql<any>`
        SELECT u.*, p.pn, p.description, p.prohibited
        FROM gereji_anga_stock_units u
        JOIN gereji_anga_parts p ON p.id = u.part_id AND p.tenant_id = u.tenant_id
        WHERE u.tenant_id = ${tenantId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM gereji_transactable_units tu
            WHERE tu.tenant_id = u.tenant_id AND tu.anga_stock_unit_id = u.id
          )
      `.execute(trx)).rows;

      let migrated = 0;
      let commitmentsMigrated = 0;
      for (const u of units) {
        const mappedState = u.availability === 'AVAILABLE' ? 'available'
          : u.availability === 'RESERVED' || u.availability === 'ALLOCATED' ? 'reserved'
          : u.availability === 'ON_LOAN' ? 'rented'
          : u.availability === 'SOLD' ? 'sold'
          : u.availability === 'SCRAPPED' ? 'retired'
          : u.availability === 'IN_REPAIR' ? 'maintenance_hold'
          : 'quarantined';
        const cert = (await sql<any>`
          SELECT coalesce(form_number, document_url, id::text) AS ref
          FROM gereji_anga_certificates
          WHERE tenant_id = ${tenantId}::uuid AND stock_unit_id = ${u.id}::uuid
          ORDER BY created_at DESC LIMIT 1
        `.execute(trx)).rows[0];
        const inserted = (await sql<any>`
          INSERT INTO gereji_transactable_units (
            tenant_id, sku, name, anga_stock_unit_id, serial_number, lot_number,
            industry_key, compatible_industries, transaction_mode, availability_state,
            condition_code, quality_approved, prohibited_flag, certificate_ref,
            stock_quantity, created_by
          ) VALUES (
            ${tenantId}::uuid, ${u.pn}, ${u.description || u.pn}, ${u.id}::uuid,
            ${u.serial ?? null}, ${u.lot_number ?? null},
            'aviation', '["aviation"]'::jsonb,
            ${u.ownership === 'LOANED_IN' ? 'rental_only' : 'sale_or_rental'},
            ${mappedState}, ${u.condition ?? 'NE'},
            ${u.availability === 'AVAILABLE' && !u.prohibited},
            ${Boolean(u.prohibited)}, ${cert?.ref ?? null},
            ${Number(u.quantity ?? 1)}, ${actorId}::uuid
          )
          RETURNING *
        `.execute(trx)).rows[0];

        const activeRes = (await sql<any>`
          SELECT * FROM gereji_anga_hire_reservations
          WHERE tenant_id = ${tenantId}::uuid AND stock_unit_id = ${u.id}::uuid
            AND status IN ('held', 'confirmed', 'out')
          ORDER BY created_at DESC LIMIT 1
        `.execute(trx)).rows[0];

        if (activeRes) {
          await sql`
            INSERT INTO gereji_unit_commitments (
              tenant_id, unit_id, commitment_type, reference_id, reference_number, status,
              starts_at, ends_at, notes, committed_by
            ) VALUES (
              ${tenantId}::uuid, ${inserted.id}::uuid,
              ${activeRes.status === 'out' ? 'rental_out' : 'rental_reservation'},
              ${activeRes.id}::uuid, ${'ANGA-RES-' + activeRes.id.slice(0, 8)},
              'active', ${activeRes.start_date}::timestamptz, ${activeRes.end_date}::timestamptz,
              ${activeRes.notes ?? 'Migrated ANGA hire reservation'}, ${actorId}::uuid
            )
            ON CONFLICT DO NOTHING
          `.execute(trx);
          commitmentsMigrated++;
        } else if (['quarantined', 'maintenance_hold', 'reserved', 'rented'].includes(mappedState)) {
          const cType = mappedState === 'quarantined' ? 'quarantine'
            : mappedState === 'maintenance_hold' ? 'maintenance_hold'
              : mappedState === 'rented' ? 'rental_out'
                : 'rental_reservation';
          await sql`
            INSERT INTO gereji_unit_commitments (
              tenant_id, unit_id, commitment_type, reference_id, status, notes, committed_by
            ) VALUES (
              ${tenantId}::uuid, ${inserted.id}::uuid, ${cType},
              ${u.id}::uuid, 'active', ${'Migrated ANGA state: ' + u.availability}, ${actorId}::uuid
            )
            ON CONFLICT DO NOTHING
          `.execute(trx);
          commitmentsMigrated++;
        }

        migrated++;
      }

      const totals = (await sql<any>`
        SELECT
          (SELECT count(*)::int FROM gereji_anga_stock_units WHERE tenant_id = ${tenantId}::uuid) AS source_units,
          (SELECT coalesce(sum(quantity), 0)::numeric::float8 FROM gereji_anga_stock_units WHERE tenant_id = ${tenantId}::uuid) AS source_quantity,
          (SELECT count(*)::int FROM gereji_anga_stock_units su JOIN gereji_anga_parts p ON p.id = su.part_id WHERE su.tenant_id = ${tenantId}::uuid AND p.prohibited = true) AS source_prohibited,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL) AS target_migrated_units,
          (SELECT coalesce(sum(stock_quantity), 0)::numeric::float8 FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL) AS target_quantity,
          (SELECT count(*)::int FROM gereji_transactable_units WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL AND prohibited_flag = true) AS target_prohibited
      `.execute(trx)).rows[0];

      return {
        migrated_now: migrated,
        commitments_migrated: commitmentsMigrated,
        source_units: totals.source_units,
        target_migrated_units: totals.target_migrated_units,
        source_quantity: totals.source_quantity,
        target_quantity: totals.target_quantity,
        source_prohibited: totals.source_prohibited,
        target_prohibited: totals.target_prohibited,
        counts_match: totals.source_units === totals.target_migrated_units && totals.source_quantity === totals.target_quantity && totals.source_prohibited === totals.target_prohibited,
      };
    });
  });

  // Safe migration rollback rehearsal: removes ONLY migrated target rows while keeping legacy ANGA source tables intact
  server.post('/rollback-anga', async (request, reply) => {
    if (!isManager(request.gerejiUser) && !canSignOffAviationQuality(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager or aviation quality authority required to rollback ANGA migration' });
    }
    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const deletedCommitments = await sql<any>`
        DELETE FROM gereji_unit_commitments
        WHERE tenant_id = ${tenantId}::uuid
          AND unit_id IN (
            SELECT id FROM gereji_transactable_units
            WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL
          )
        RETURNING id
      `.execute(trx);
      const deletedUnits = await sql<any>`
        DELETE FROM gereji_transactable_units
        WHERE tenant_id = ${tenantId}::uuid AND anga_stock_unit_id IS NOT NULL
        RETURNING id
      `.execute(trx);
      const sourceCount = (await sql<{ c: number }>`
        SELECT count(*)::int AS c FROM gereji_anga_stock_units WHERE tenant_id = ${tenantId}::uuid
      `.execute(trx)).rows[0].c;
      return {
        rolled_back_units: deletedUnits.rows.length,
        rolled_back_commitments: deletedCommitments.rows.length,
        source_units_preserved: sourceCount,
      };
    });
  });
}
