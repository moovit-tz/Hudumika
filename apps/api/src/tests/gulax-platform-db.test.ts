import assert from 'node:assert/strict';
import { it } from 'vitest';
import { sql } from 'kysely';
import { db, withTenant } from '../db/client.js';

// Real-DB integration test for Migrations 943/949/951 (949 made source_name/licence/territory explicit) (disposable tenants, cleaned up at end).
// Was a bare script (no Vitest suite), so `vitest run` reported it as a failed file (review 2026-12-12).
it('Gulax platform DB guards: catalogue RLS, serial lock, wash-lane overlap, offline replay', async () => {
  const slug = `gereji-life-${Date.now()}`;
  const t1 = (await sql<{ id: string }>`INSERT INTO tenants (name, slug) VALUES ('Gulax Lifecycle QA 1', ${slug}) RETURNING id`.execute(db)).rows[0].id;
  const t2 = (await sql<{ id: string }>`INSERT INTO tenants (name, slug) VALUES ('Gulax Lifecycle QA 2', ${slug + '-b'}) RETURNING id`.execute(db)).rows[0].id;

  try {
    // 1. Model Catalog + RLS isolation across tenants
    const model = await withTenant(t1, async (trx) => {
      const r = await sql<{ id: string }>`
        INSERT INTO gereji_model_catalog (tenant_id, asset_class, make, model, market, engine_code, source_name, source_license, source_territory)
        VALUES (${t1}::uuid, 'car', 'Toyota', 'Prado 150', 'East Africa', '1GD-FTV', 'QA fixture', 'Internal / Permitted', 'EAC / Central Africa') RETURNING id
      `.execute(trx);
      return r.rows[0].id;
    });
    const t2Sees = await withTenant(t2, async (trx) => {
      const r = await sql<any>`SELECT id FROM gereji_model_catalog WHERE id = ${model}::uuid`.execute(trx);
      return r.rows.length;
    });
    assert.equal(t2Sees, 0, 'RLS must block cross-tenant read of gereji_model_catalog');

    // 2. Permanent Asset + Simultaneous Serial Installation Guard (23505)
    const { a2 } = await withTenant(t1, async (trx) => {
      const a1 = (await sql<{ id: string }>`INSERT INTO gereji_assets (tenant_id, permanent_code, asset_class, name) VALUES (${t1}::uuid, 'PERM-001', 'car', 'Asset 1') RETURNING id`.execute(trx)).rows[0].id;
      const a2Id = (await sql<{ id: string }>`INSERT INTO gereji_assets (tenant_id, permanent_code, asset_class, name) VALUES (${t1}::uuid, 'PERM-002', 'car', 'Asset 2') RETURNING id`.execute(trx)).rows[0].id;
      await sql`INSERT INTO gereji_asset_components (tenant_id, asset_id, serial_number, component_name, position_code) VALUES (${t1}::uuid, ${a1}::uuid, 'ENG-SN-999', '1HZ Diesel', 'MAIN_ENGINE')`.execute(trx);
      return { a2: a2Id };
    });
    let serialBlocked = false;
    try {
      await withTenant(t1, async (trx) => {
        await sql`INSERT INTO gereji_asset_components (tenant_id, asset_id, serial_number, component_name, position_code) VALUES (${t1}::uuid, ${a2}::uuid, 'ENG-SN-999', '1HZ Diesel', 'MAIN_ENGINE')`.execute(trx);
      });
    } catch (err: any) {
      if (err?.code === '23505') serialBlocked = true;
    }
    assert.equal(serialBlocked, true, 'Simultaneous active serial on two assets must be blocked by unique index');

    // 3. Wash-lane overlap guard (exclusion constraint, migration 951): an
    // overlapping slot on the same lane is refused, not just an identical one.
    const sp = await withTenant(t1, async (trx) => {
      const br = (await sql<{ id: string }>`INSERT INTO locations (tenant_id, name, code, type, city, country) VALUES (${t1}::uuid, 'Test branch', ${'TB-' + Date.now()}, 'branch', 'Dar es Salaam', 'TZ') RETURNING id`.execute(trx)).rows[0].id;
      const spId = (await sql<{ id: string }>`INSERT INTO gereji_yard_spaces (tenant_id, branch_id, zone, code, space_type) VALUES (${t1}::uuid, ${br}::uuid, 'Wash', 'W-01', 'wash_lane') RETURNING id`.execute(trx)).rows[0].id;
      const svc = (await sql<{ id: string }>`INSERT INTO gereji_wash_services (tenant_id, name, size_class, duration_minutes, price, currency) VALUES (${t1}::uuid, 'Full detail', 'large', 45, 30000, 'TZS') RETURNING id`.execute(trx)).rows[0].id;
      await sql`INSERT INTO gereji_wash_bookings (tenant_id, branch_id, lane_space_id, service_id, registration, slot, price, currency) VALUES (${t1}::uuid, ${br}::uuid, ${spId}::uuid, ${svc}::uuid, 'T 111 AAA', tstzrange('2026-12-06T10:00:00Z', '2026-12-06T10:45:00Z', '[)'), 30000, 'TZS')`.execute(trx);
      return { br, spId, svc };
    });
    let washBlocked = false;
    try {
      await withTenant(t1, async (trx) => {
        await sql`INSERT INTO gereji_wash_bookings (tenant_id, branch_id, lane_space_id, service_id, registration, slot, price, currency) VALUES (${t1}::uuid, ${sp.br}::uuid, ${sp.spId}::uuid, ${sp.svc}::uuid, 'T 222 BBB', tstzrange('2026-12-06T10:30:00Z', '2026-12-06T11:15:00Z', '[)'), 30000, 'TZS')`.execute(trx);
      });
    } catch (err: any) {
      if (err?.code === '23P01') washBlocked = true;
    }
    assert.equal(washBlocked, true, 'An overlapping booking on the same wash lane must be refused');

    // 4. Offline Sync Idempotency Replay Guard (23505)
    await withTenant(t1, async (trx) => {
      await sql`INSERT INTO gereji_offline_sync_queue (tenant_id, idempotency_key, device_id, entity_type, payload) VALUES (${t1}::uuid, 'deere-replay-001', 'ipad-01', 'field_pack', '{}'::jsonb)`.execute(trx);
    });
    let replayBlocked = false;
    try {
      await withTenant(t1, async (trx) => {
        await sql`INSERT INTO gereji_offline_sync_queue (tenant_id, idempotency_key, device_id, entity_type, payload) VALUES (${t1}::uuid, 'deere-replay-001', 'ipad-01', 'field_pack', '{}'::jsonb)`.execute(trx);
      });
    } catch (err: any) {
      if (err?.code === '23505') replayBlocked = true;
    }
    assert.equal(replayBlocked, true, 'Duplicate offline replay idempotency_key must be blocked at DB level');

    console.log('ALL REAL-DB POSTGRES INTEGRATION ASSERTIONS PASSED (RLS + Serial Lock + Wash Concurrency + Offline Idempotency)');
  } finally {
    // No db.destroy(): vitest runs files with isolate:false, so the pool is shared with later files.
    await sql`DELETE FROM tenants WHERE id IN (${t1}::uuid, ${t2}::uuid)`.execute(db);
  }
}, 120_000);
