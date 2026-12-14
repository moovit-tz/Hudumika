import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { isManager } from '../middleware/auth.js';

const uuid = z.string().uuid();

const DEFAULT_CAMERAS = [
  { camera_code: 'CAM-01', name: 'Entrance', zone_label: 'Main Gate · Entry Lane' },
  { camera_code: 'CAM-02', name: 'Garage', zone_label: 'Workshop Floor · Bays' },
  { camera_code: 'CAM-03', name: 'Office', zone_label: 'Front Office · Reception' },
];

/**
 * Operational CCTV Camera & Log API (Postgres-backed, tenant-isolated).
 * Replaces local `.gulax-cameras.json` file storage and removes fabricated live activity.
 * Genuine operational logs are stored with explicit `source`; any migrated ambiguous entries
 * are preserved with `is_ambiguous = true` and `source = 'migrated_ambiguous'`.
 */
/** A camera can sit at one of the workspace's locations (Hudumika `locations`); null = not placed. */
async function assertLocation(trx: any, tenantId: string, locationId: string | null | undefined) {
  if (!locationId) return
  const row = (await sql<any>`
    SELECT 1 FROM locations WHERE tenant_id = ${tenantId}::uuid AND id = ${locationId}::uuid
  `.execute(trx)).rows[0]
  if (!row) throw Object.assign(new Error('That location is not in this workspace'), { statusCode: 400 })
}

const MAX_CAMERAS = 200

export async function camerasRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  server.get('/', async (request) => {
    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;

    return withTenant(tenantId, async (trx) => {
      let cams = (await sql<any>`
        SELECT * FROM gulax_cameras
        WHERE tenant_id = ${tenantId}::uuid AND is_active = true
        ORDER BY camera_code ASC
      `.execute(trx)).rows;

      // Ensure 3 configurable standby camera slots exist (NO fabricated logs, NO fake LIVE state)
      const everHad = cams.length > 0 || (await sql<any>`
        SELECT 1 FROM gulax_cameras WHERE tenant_id = ${tenantId}::uuid LIMIT 1
      `.execute(trx)).rows.length > 0;
      if (!everHad) {
        for (const def of DEFAULT_CAMERAS) {
          await sql`
            INSERT INTO gulax_cameras (
              tenant_id, camera_code, name, zone_label, mode, auto_log_motion, created_by
            ) VALUES (
              ${tenantId}::uuid, ${def.camera_code}, ${def.name}, ${def.zone_label},
              'standby', false, ${actorId}::uuid
            )
            ON CONFLICT (tenant_id, camera_code) DO NOTHING
          `.execute(trx);
        }
        cams = (await sql<any>`
          SELECT * FROM gulax_cameras
          WHERE tenant_id = ${tenantId}::uuid AND is_active = true
          ORDER BY camera_code ASC
        `.execute(trx)).rows;
      }

      const logs = (await sql<any>`
        SELECT * FROM gulax_camera_logs
        WHERE tenant_id = ${tenantId}::uuid
        ORDER BY captured_at DESC
        LIMIT 100
      `.execute(trx)).rows;

      return { cameras: cams, logs };
    });
  });

  server.patch('/:id', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      zone_label: z.string().trim().min(2).max(120).optional(),
      mode: z.enum(['standby', 'mjpeg', 'hls', 'rtsp_bridge', 'webcam']).optional(),
      stream_url: z.string().trim().max(500).nullable().optional(),
      auto_log_motion: z.boolean().optional(),
      location_id: uuid.nullable().optional(),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const updated = await withTenant(tenantId, async (trx) => {
      const cur = (await sql<any>`SELECT * FROM gulax_cameras WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`.execute(trx)).rows[0];
      if (!cur) return null;
      await assertLocation(trx, tenantId, body.location_id);
      const res = await sql<any>`
        UPDATE gulax_cameras SET
          name = ${body.name ?? cur.name},
          zone_label = ${body.zone_label ?? cur.zone_label},
          mode = ${body.mode ?? cur.mode},
          stream_url = ${body.stream_url !== undefined ? body.stream_url : cur.stream_url},
          auto_log_motion = ${body.auto_log_motion ?? cur.auto_log_motion},
          location_id = ${body.location_id !== undefined ? body.location_id : cur.location_id}::uuid,
          updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    if (!updated) return reply.status(404).send({ error: 'Camera not found' });
    return { camera: updated };
  });

  // Settings ▸ CCTV Cameras: add a camera. Codes continue past removed cameras, so one is never reused.
  server.post('/', async (request, reply) => {
    if (!isManager(request.gulaxUser)) {
      return reply.status(403).send({ error: 'Manager role required to add cameras' });
    }
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      zone_label: z.string().trim().min(2).max(120).default('Unassigned zone'),
      mode: z.enum(['standby', 'mjpeg', 'hls', 'rtsp_bridge', 'webcam']).default('standby'),
      stream_url: z.string().trim().max(500).nullable().optional(),
      auto_log_motion: z.boolean().default(false),
      location_id: uuid.nullable().optional(),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      const active = (await sql<any>`
        SELECT count(*)::int AS n FROM gulax_cameras WHERE tenant_id = ${tenantId}::uuid AND is_active = true
      `.execute(trx)).rows[0].n;
      if (active >= MAX_CAMERAS) throw Object.assign(new Error(`A workspace can have up to ${MAX_CAMERAS} cameras`), { statusCode: 409 });
      await assertLocation(trx, tenantId, body.location_id);
      const next = (await sql<any>`
        SELECT COALESCE(MAX(NULLIF(regexp_replace(camera_code, '[^0-9]', '', 'g'), '')::int), 0) + 1 AS n
        FROM gulax_cameras WHERE tenant_id = ${tenantId}::uuid
      `.execute(trx)).rows[0].n;
      const code = 'CAM-' + String(next).padStart(2, '0');
      const url = body.mode === 'standby' || body.mode === 'webcam' ? null : (body.stream_url ?? null);
      const res = await sql<any>`
        INSERT INTO gulax_cameras (
          tenant_id, camera_code, name, zone_label, mode, stream_url, auto_log_motion, location_id, created_by
        ) VALUES (
          ${tenantId}::uuid, ${code}, ${body.name}, ${body.zone_label}, ${body.mode}, ${url},
          ${body.auto_log_motion}, ${body.location_id ?? null}::uuid, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ camera: created });
  });

  // Settings ▸ CCTV Cameras: remove a camera. Soft removal (is_active = false) keeps its logs.
  server.delete('/:id', async (request, reply) => {
    if (!isManager(request.gulaxUser)) {
      return reply.status(403).send({ error: 'Manager role required to remove cameras' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gulaxUser.tenant_id;
    const removed = await withTenant(tenantId, async (trx) => (await sql<any>`
      UPDATE gulax_cameras SET is_active = false, updated_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND is_active = true
      RETURNING id
    `.execute(trx)).rows[0]);
    if (!removed) return reply.status(404).send({ error: 'Camera not found' });
    return { ok: true };
  });

  server.post('/logs', async (request, reply) => {
    const body = z.object({
      camera_code: z.string().trim().min(2).max(30),
      event_type: z.string().trim().min(2).max(40).default('manual'),
      plate_number: z.string().trim().max(30).optional().nullable(),
      message: z.string().trim().min(2).max(400),
      source: z.enum(['motion', 'manual', 'anpr', 'migrated_ambiguous']).default('manual'),
      is_ambiguous: z.boolean().default(false),
    }).parse(request.body);

    const tenantId = request.gulaxUser.tenant_id;
    const actorId = request.gulaxUser.sub;

    const created = await withTenant(tenantId, async (trx) => {
      const cam = (await sql<any>`
        SELECT id, mode, stream_url FROM gulax_cameras
        WHERE tenant_id = ${tenantId}::uuid AND camera_code = ${body.camera_code}
      `.execute(trx)).rows[0];

      // Refuse motion/ANPR capture on unconfigured standby cameras
      if ((body.source === 'motion' || body.source === 'anpr') && (!cam || cam.mode === 'standby')) {
        throw Object.assign(new Error('Cannot record automated stream events on a standby camera'), { statusCode: 409 });
      }

      const res = await sql<any>`
        INSERT INTO gulax_camera_logs (
          tenant_id, camera_id, camera_code, event_type, plate_number, message,
          source, is_ambiguous, created_by
        ) VALUES (
          ${tenantId}::uuid, ${cam?.id ?? null}::uuid, ${body.camera_code}, ${body.event_type},
          ${body.plate_number ?? null}, ${body.message}, ${body.source},
          ${body.is_ambiguous || body.source === 'migrated_ambiguous'}, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ log: created });
  });
}
