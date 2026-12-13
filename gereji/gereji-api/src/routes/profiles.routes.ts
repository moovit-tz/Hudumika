import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { isManager, isStaff } from '../middleware/auth.js';

const uuid = z.string().uuid();
const PROFILE_TYPES = [
  'owner', 'staff', 'seller', 'rental_operator', 'independent_fundi',
  'company_technician', 'customer', 'fleet_rep', 'aviation_quality',
] as const;

export async function profilesRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List workspace profiles
  server.get('/profiles', async (request) => {
    const q = z.object({
      profile_type: z.enum(PROFILE_TYPES).optional(),
      status: z.enum(['invited', 'active', 'suspended', 'revoked']).optional(),
    }).parse(request.query);
    const tenantId = request.gerejiUser.tenant_id;
    const callerId = request.gerejiUser.sub;
    const callerIsStaff = isStaff(request.gerejiUser);
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT p.*, u.email AS user_email
        FROM gereji_profiles p
        LEFT JOIN users u ON u.id = p.user_id
        WHERE p.tenant_id = ${tenantId}::uuid
          AND (${callerIsStaff} OR p.user_id = ${callerId}::uuid)
          AND (${q.profile_type ?? null}::text IS NULL OR p.profile_type = ${q.profile_type ?? null})
          AND (${q.status ?? null}::text IS NULL OR p.status = ${q.status ?? null})
        ORDER BY p.created_at DESC
      `.execute(trx);
      return { profiles: res.rows };
    });
  });

  // Create / invite a profile
  server.post('/profiles', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to invite or create profiles' });
    }
    const body = z.object({
      user_id: uuid.optional().nullable(),
      profile_type: z.enum(PROFILE_TYPES),
      display_name: z.string().trim().min(2).max(160),
      phone: z.string().trim().max(40).optional().nullable(),
      email: z.string().trim().email().optional().nullable(),
      trade_specialties: z.array(z.string()).default([]),
      qualifications: z.array(z.string()).default([]),
      license_number: z.string().trim().max(120).optional().nullable(),
      license_expires_at: z.string().datetime({ offset: true }).optional().nullable(),
      verified: z.boolean().default(false),
      customer_id: uuid.optional().nullable(),
      status: z.enum(['invited', 'active']).default('active'),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      if (body.customer_id) {
        const c = await sql<any>`SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid`.execute(trx);
        if (!c.rows[0]) throw Object.assign(new Error('Customer not found in this workspace'), { statusCode: 400 });
      }
      const res = await sql<any>`
        INSERT INTO gereji_profiles (
          tenant_id, user_id, profile_type, display_name, phone, email,
          trade_specialties, qualifications, license_number, license_expires_at,
          verified_by, verified_at, customer_id, status, invited_by, accepted_at
        ) VALUES (
          ${tenantId}::uuid, ${body.user_id ?? null}::uuid, ${body.profile_type}, ${body.display_name},
          ${body.phone ?? null}, ${body.email ?? null},
          ${JSON.stringify(body.trade_specialties)}::jsonb,
          ${JSON.stringify(body.qualifications)}::jsonb,
          ${body.license_number ?? null}, ${body.license_expires_at ?? null}::timestamptz,
          ${body.verified ? actorId : null}::uuid, ${body.verified ? new Date().toISOString() : null}::timestamptz,
          ${body.customer_id ?? null}::uuid, ${body.status}, ${actorId}::uuid,
          ${body.status === 'active' ? new Date().toISOString() : null}::timestamptz
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ profile: created });
  });

  // Self-onboarding for an independent fundi into the active workspace
  server.post('/profiles/fundi-onboard', async (request, reply) => {
    const body = z.object({
      display_name: z.string().trim().min(2).max(160),
      phone: z.string().trim().max(40).optional().nullable(),
      email: z.string().trim().email().optional().nullable(),
      trade_specialties: z.array(z.string()).default([]),
      qualifications: z.array(z.string()).default([]),
      license_number: z.string().trim().max(120).optional().nullable(),
      license_expires_at: z.string().datetime({ offset: true }).optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const manager = isManager(request.gerejiUser);

    const profile = await withTenant(tenantId, async (trx) => {
      const existing = await sql<any>`
        SELECT * FROM gereji_profiles
        WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
          AND profile_type = 'independent_fundi'
        ORDER BY created_at DESC LIMIT 1
      `.execute(trx);

      if (existing.rows[0]) {
        const cur = existing.rows[0];
        if (cur.status === 'revoked' || cur.status === 'suspended') {
          throw Object.assign(new Error(`Your fundi profile in this workspace is ${cur.status}`), { statusCode: 403 });
        }
        const upd = await sql<any>`
          UPDATE gereji_profiles SET
            display_name = ${body.display_name},
            phone = COALESCE(${body.phone ?? null}, phone),
            email = COALESCE(${body.email ?? null}, email),
            trade_specialties = ${JSON.stringify(body.trade_specialties)}::jsonb,
            qualifications = ${JSON.stringify(body.qualifications)}::jsonb,
            license_number = COALESCE(${body.license_number ?? null}, license_number),
            license_expires_at = COALESCE(${body.license_expires_at ?? null}::timestamptz, license_expires_at),
            updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${cur.id}::uuid
          RETURNING *
        `.execute(trx);
        return upd.rows[0];
      }

      const initialStatus = manager ? 'active' : 'invited';
      const ins = await sql<any>`
        INSERT INTO gereji_profiles (
          tenant_id, user_id, profile_type, display_name, phone, email,
          trade_specialties, qualifications, license_number, license_expires_at,
          status, invited_by, accepted_at
        ) VALUES (
          ${tenantId}::uuid, ${userId}::uuid, 'independent_fundi', ${body.display_name},
          ${body.phone ?? null}, ${body.email ?? request.gerejiUser.email ?? null},
          ${JSON.stringify(body.trade_specialties)}::jsonb,
          ${JSON.stringify(body.qualifications)}::jsonb,
          ${body.license_number ?? null}, ${body.license_expires_at ?? null}::timestamptz,
          ${initialStatus}, ${userId}::uuid,
          ${initialStatus === 'active' ? new Date().toISOString() : null}::timestamptz
        )
        RETURNING *
      `.execute(trx);
      return ins.rows[0];
    });
    return reply.status(201).send({ profile });
  });

  // List the current user's profiles & contractor affiliations across the active workspace
  server.get('/profiles/me/affiliations', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    return withTenant(tenantId, async (trx) => {
      const profiles = await sql<any>`
        SELECT p.*, t.name AS workspace_name
        FROM gereji_profiles p
        JOIN tenants t ON t.id = p.tenant_id
        WHERE p.tenant_id = ${tenantId}::uuid AND p.user_id = ${userId}::uuid
        ORDER BY p.created_at DESC
      `.execute(trx);
      const assignments = await sql<any>`
        SELECT a.*, ast.name AS asset_name, ast.permanent_code
        FROM gereji_contractor_assignments a
        LEFT JOIN gereji_assets ast ON ast.id = a.asset_id AND ast.tenant_id = a.tenant_id
        WHERE a.tenant_id = ${tenantId}::uuid AND a.contractor_user_id = ${userId}::uuid
        ORDER BY a.created_at DESC
      `.execute(trx);
      return { profiles: profiles.rows, assignments: assignments.rows };
    });
  });

  // Independent fundi/technician accepts an invited affiliation in the active workspace
  server.post('/profiles/me/accept', async (request, reply) => {
    const body = z.object({ profile_id: uuid }).parse(request.body);
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const updated = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        UPDATE gereji_profiles
        SET status = 'active', accepted_at = COALESCE(accepted_at, now()), updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${body.profile_id}::uuid
          AND user_id = ${userId}::uuid AND status = 'invited'
        RETURNING *
      `.execute(trx);
      return res.rows[0] ?? null;
    });
    if (!updated) return reply.status(404).send({ error: 'Invited affiliation not found for your account' });
    return { profile: updated };
  });

  // Update profile status (accept, suspend, revoke, role change)
  server.patch('/profiles/:id', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to update profiles' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      profile_type: z.enum(PROFILE_TYPES).optional(),
      status: z.enum(['invited', 'active', 'suspended', 'revoked']).optional(),
      trade_specialties: z.array(z.string()).optional(),
      qualifications: z.array(z.string()).optional(),
      license_number: z.string().trim().max(120).optional().nullable(),
      license_expires_at: z.string().datetime({ offset: true }).optional().nullable(),
      verified: z.boolean().optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const updated = await withTenant(tenantId, async (trx) => {
      const existing = await sql<any>`
        SELECT * FROM gereji_profiles WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
      `.execute(trx);
      if (!existing.rows[0]) return null;
      const cur = existing.rows[0];
      const nextStatus = body.status ?? cur.status;
      const verifiedBy = body.verified === true ? actorId : body.verified === false ? null : cur.verified_by;
      const verifiedAt = body.verified === true ? new Date().toISOString() : body.verified === false ? null : cur.verified_at;
      const res = await sql<any>`
        UPDATE gereji_profiles SET
          profile_type = ${body.profile_type ?? cur.profile_type},
          status = ${nextStatus},
          trade_specialties = ${JSON.stringify(body.trade_specialties ?? cur.trade_specialties)}::jsonb,
          qualifications = ${JSON.stringify(body.qualifications ?? cur.qualifications)}::jsonb,
          license_number = ${body.license_number !== undefined ? body.license_number : cur.license_number},
          license_expires_at = ${body.license_expires_at !== undefined ? body.license_expires_at : cur.license_expires_at}::timestamptz,
          verified_by = ${verifiedBy}::uuid,
          verified_at = ${verifiedAt}::timestamptz,
          accepted_at = CASE WHEN ${nextStatus} = 'active' AND accepted_at IS NULL THEN now() ELSE accepted_at END,
          suspended_at = CASE WHEN ${nextStatus} = 'suspended' THEN now() ELSE suspended_at END,
          revoked_at = CASE WHEN ${nextStatus} = 'revoked' THEN now() ELSE revoked_at END,
          updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    if (!updated) return reply.status(404).send({ error: 'Profile not found' });
    return { profile: updated };
  });

  // ── Explicit Third-Party Contractor / Fundi Assignments ─────────────────────
  server.get('/assignments', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const manager = isManager(request.gerejiUser);
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT a.*, u.name AS contractor_name, u.email AS contractor_email,
               ast.name AS asset_name, ast.permanent_code
        FROM gereji_contractor_assignments a
        LEFT JOIN users u ON u.id = a.contractor_user_id
        LEFT JOIN gereji_assets ast ON ast.id = a.asset_id AND ast.tenant_id = a.tenant_id
        WHERE a.tenant_id = ${tenantId}::uuid
          AND (${manager}::boolean = true OR a.contractor_user_id = ${userId}::uuid)
        ORDER BY a.created_at DESC
      `.execute(trx);
      return { assignments: res.rows };
    });
  });

  server.post('/assignments', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to assign contractors' });
    }
    const body = z.object({
      contractor_user_id: uuid,
      contractor_profile_id: uuid.optional().nullable(),
      job_card_id: uuid.optional().nullable(),
      booking_id: uuid.optional().nullable(),
      asset_id: uuid.optional().nullable(),
      scope: z.enum(['read', 'service', 'inspect', 'sign_off']).default('service'),
      starts_at: z.string().datetime({ offset: true }).optional(),
      ends_at: z.string().datetime({ offset: true }),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      if (body.asset_id) {
        const a = await sql<any>`SELECT id FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
        if (!a.rows[0]) throw Object.assign(new Error('Asset not found in this workspace'), { statusCode: 400 });
      }
      const res = await sql<any>`
        INSERT INTO gereji_contractor_assignments (
          tenant_id, contractor_user_id, contractor_profile_id, job_card_id, booking_id,
          asset_id, scope, starts_at, ends_at, status, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.contractor_user_id}::uuid, ${body.contractor_profile_id ?? null}::uuid,
          ${body.job_card_id ?? null}::uuid, ${body.booking_id ?? null}::uuid,
          ${body.asset_id ?? null}::uuid, ${body.scope},
          ${body.starts_at ?? new Date().toISOString()}::timestamptz,
          ${body.ends_at}::timestamptz, 'pending', ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ assignment: created });
  });

  server.post('/assignments/:id/accept', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const updated = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        UPDATE gereji_contractor_assignments
        SET status = 'accepted', accepted_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
          AND contractor_user_id = ${userId}::uuid
          AND status = 'pending' AND ends_at > now()
        RETURNING *
      `.execute(trx);
      return res.rows[0] ?? null;
    });
    if (!updated) return reply.status(404).send({ error: 'Pending assignment not found or expired' });
    return { assignment: updated };
  });

  server.post('/assignments/:id/revoke', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to revoke contractor assignments' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({ reason: z.string().trim().max(300).optional() }).parse(request.body ?? {});
    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const updated = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        UPDATE gereji_contractor_assignments
        SET status = 'revoked', revoked_at = now(), revoked_by = ${actorId}::uuid,
            revocation_reason = ${body.reason ?? 'Revoked by workspace manager'}
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status IN ('pending','accepted')
        RETURNING *
      `.execute(trx);
      return res.rows[0] ?? null;
    });
    if (!updated) return reply.status(404).send({ error: 'Active assignment not found' });
    return { assignment: updated };
  });

  // ── Explicit Fleet Representative Asset Authorizations ────────────────────
  server.get('/fleet-authorizations', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    const userId = request.gerejiUser.sub;
    const manager = isManager(request.gerejiUser);
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT f.*, ast.name AS asset_name, ast.permanent_code, u.name AS fleet_rep_name
        FROM gereji_fleet_authorizations f
        JOIN gereji_assets ast ON ast.id = f.asset_id AND ast.tenant_id = f.tenant_id
        LEFT JOIN users u ON u.id = f.fleet_rep_user_id
        WHERE f.tenant_id = ${tenantId}::uuid
          AND (${manager}::boolean = true OR f.fleet_rep_user_id = ${userId}::uuid)
        ORDER BY f.created_at DESC
      `.execute(trx);
      return { authorizations: res.rows };
    });
  });

  server.post('/fleet-authorizations', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to authorize fleet representatives' });
    }
    const body = z.object({
      fleet_rep_user_id: uuid,
      customer_id: uuid.optional().nullable(),
      asset_id: uuid,
      can_view_history: z.boolean().default(true),
      can_approve_estimates: z.boolean().default(true),
      can_book_service: z.boolean().default(true),
      expires_at: z.string().datetime({ offset: true }).optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      const a = await sql<any>`SELECT id FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!a.rows[0]) throw Object.assign(new Error('Asset not found in this workspace'), { statusCode: 400 });
      const res = await sql<any>`
        INSERT INTO gereji_fleet_authorizations (
          tenant_id, fleet_rep_user_id, customer_id, asset_id,
          can_view_history, can_approve_estimates, can_book_service, expires_at, status, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.fleet_rep_user_id}::uuid, ${body.customer_id ?? null}::uuid,
          ${body.asset_id}::uuid, ${body.can_view_history}, ${body.can_approve_estimates},
          ${body.can_book_service}, ${body.expires_at ?? null}::timestamptz, 'active', ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ authorization: created });
  });

  server.post('/fleet-authorizations/:id/revoke', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Manager role required to revoke fleet authorizations' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const updated = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        UPDATE gereji_fleet_authorizations
        SET status = 'revoked', revoked_at = now(), revoked_by = ${actorId}::uuid
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'active'
        RETURNING *
      `.execute(trx);
      return res.rows[0] ?? null;
    });
    if (!updated) return reply.status(404).send({ error: 'Active fleet authorization not found' });
    return { authorization: updated };
  });
}
