import { registerSuperadminGuard } from '../services/platform-admin-access.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant, dbPlatform } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';
import { requireRoleOrOrgPermission, ORG_PERMISSIONS } from '../lib/org-rbac.js';
import {
  listBlissAnnouncements,
  createBlissAnnouncement,
  updateBlissAnnouncement,
  deleteBlissAnnouncement,
  markBlissAnnouncementRead,
  acknowledgeBlissAnnouncement,
  addBlissAnnouncementComment,
  deleteBlissAnnouncementComment,
} from '../services/bliss-announcements.service.js';

/**
 * Announcements for the header pill.
 *
 * These are the one read path in this codebase that must NOT be written as a
 * plain `.where('tenant_id', '=', user.tenant_id)`. A platform-wide
 * announcement has tenant_id NULL, and NULL never equals anything, so the
 * usual filter would hide exactly the rows that are meant for everybody. The
 * correct predicate is "mine or everyone's", spelled out below — and because
 * that is a genuine exception to the rule the rest of the app follows, it gets
 * said out loud rather than left for the next person to rediscover.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const validLink = (v: unknown) => !v || (typeof v === 'string' && /^\/(?!\/)/.test(v) && !/[\u0000-\u001f]/.test(v));

export async function announcementRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  /**
   * GET /v1/announcements/active — what this user should see right now.
   * Live means: switched on, started, not yet ended, and not dismissed by
   * this particular person.
   */
  fastify.get('/active', async (request) => {
    const user = request.user;
    const now = new Date();
    const rows = await withTenant(user.tenant_id, trx => trx.selectFrom('announcements')
      .select(['id', 'title', 'body', 'link', 'badge', 'starts_at', 'ends_at'])
      // "for my workspace, or for the whole platform" — see the note above.
      .where(eb => eb.or([
        eb('tenant_id', 'is', null),
        eb('tenant_id', '=', user.tenant_id),
      ]))
      .where('active', '=', true)
      .where('starts_at', '<=', now)
      .where(eb => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', now)]))
      // Dismissal is per person, so it cannot be a column on the announcement.
      .where(eb => eb.not(eb.exists(
        eb.selectFrom('announcement_dismissals')
          .select('announcement_id')
          .whereRef('announcement_dismissals.announcement_id', '=', 'announcements.id')
          .where('announcement_dismissals.user_id', '=', user.sub),
      )))
      .orderBy('starts_at', 'desc')
      .limit(5)
      .execute());
    return { data: rows };
  });

  /** Dismissed by this user only — everyone else still sees it. */
  fastify.post('/:id/dismiss', async (request: any, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    await withTenant(user.tenant_id, trx => trx.insertInto('announcement_dismissals')
      .values({ announcement_id: request.params.id, user_id: user.sub })
      // Dismissing twice is not an error; the primary key already says so.
      .onConflict(oc => oc.columns(['announcement_id', 'user_id']).doNothing())
      .execute());
    return reply.status(204).send();
  });

  // ── Bliss Announcements Hub (read feed, acknowledgments, comments & authoring) ──
  const manageGuard = requireRoleOrOrgPermission(
    ORG_PERMISSIONS.TEAM_MANAGE,
    'SUPER_ADMIN',
    'ADMIN',
    'TENANT_ADMIN',
    'MANAGER',
  );

  fastify.get('/feed', async (request) => {
    const user = request.user;
    return listBlissAnnouncements(user.tenant_id, user.sub, user.role);
  });

  fastify.post<{ Params: { id: string } }>('/:id/read', async (request, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    return markBlissAnnouncementRead(user.tenant_id, request.params.id, user.sub);
  });

  fastify.post<{ Params: { id: string } }>('/:id/acknowledge', async (request, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    try {
      return await acknowledgeBlissAnnouncement(
        user.tenant_id,
        request.params.id,
        user.sub,
        user.name || user.email || 'Workspace member',
      );
    } catch (err: any) {
      return reply.status(err.statusCode || 400).send({ error: err.message });
    }
  });

  fastify.post<{ Params: { id: string } }>('/:id/comments', async (request, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(request.body);
    try {
      const comment = await addBlissAnnouncementComment(
        user.tenant_id,
        request.params.id,
        user.sub,
        user.name || user.email || 'Workspace member',
        body.body,
      );
      return reply.status(201).send(comment);
    } catch (err: any) {
      return reply.status(err.statusCode || 400).send({ error: err.message });
    }
  });

  fastify.delete<{ Params: { id: string; commentId: string } }>(
    '/:id/comments/:commentId',
    async (request, reply) => {
      const user = request.user;
      if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
      try {
        return await deleteBlissAnnouncementComment(
          user.tenant_id,
          request.params.id,
          request.params.commentId,
          user.sub,
          user.role,
        );
      } catch (err: any) {
        return reply.status(err.statusCode || 400).send({ error: err.message });
      }
    },
  );

  fastify.post('/posts', { preHandler: manageGuard }, async (request, reply) => {
    const user = request.user;
    const body = z.object({
      title: z.string().trim().min(1).max(120),
      body: z.string().max(10000).nullable().optional(),
      link: z.string().max(300).nullable().optional(),
      badge: z.string().max(24).optional(),
      when: z.enum(['now', 'later', 'draft']).optional(),
      scheduledAt: z.string().nullable().optional(),
      endsAt: z.string().nullable().optional(),
      audience: z.enum(['all', 'teams', 'customers']).optional(),
      teams: z.array(z.string().max(60)).max(20).optional(),
      customerSegments: z.array(z.string().max(60)).max(20).optional(),
      pinned: z.boolean().optional(),
      requireAck: z.boolean().optional(),
      allowComments: z.boolean().optional(),
      showInTicker: z.boolean().optional(),
    }).parse(request.body);

    if (!validLink(body.link)) {
      return reply.status(400).send({ error: 'Announcement links must be relative application paths (e.g. /bliss/inbox).' });
    }

    const created = await createBlissAnnouncement(user.tenant_id, user.sub, body);
    return reply.status(201).send(created);
  });

  fastify.patch<{ Params: { id: string } }>('/posts/:id', { preHandler: manageGuard }, async (request, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    const body = z.object({
      title: z.string().trim().min(1).max(120).optional(),
      body: z.string().max(10000).nullable().optional(),
      link: z.string().max(300).nullable().optional(),
      badge: z.string().max(24).optional(),
      status: z.enum(['live', 'draft', 'archived']).optional(),
      scheduledAt: z.string().nullable().optional(),
      endsAt: z.string().nullable().optional(),
      audience: z.enum(['all', 'teams', 'customers']).optional(),
      teams: z.array(z.string().max(60)).max(20).optional(),
      customerSegments: z.array(z.string().max(60)).max(20).optional(),
      pinned: z.boolean().optional(),
      requireAck: z.boolean().optional(),
      allowComments: z.boolean().optional(),
      showInTicker: z.boolean().optional(),
    }).parse(request.body);

    if (body.link !== undefined && !validLink(body.link)) {
      return reply.status(400).send({ error: 'Announcement links must be relative application paths (e.g. /bliss/inbox).' });
    }

    try {
      return await updateBlissAnnouncement(user.tenant_id, request.params.id, body);
    } catch (err: any) {
      return reply.status(err.statusCode || 400).send({ error: err.message });
    }
  });

  fastify.delete<{ Params: { id: string } }>('/posts/:id', { preHandler: manageGuard }, async (request, reply) => {
    const user = request.user;
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    try {
      await deleteBlissAnnouncement(user.tenant_id, request.params.id);
      return reply.status(204).send();
    } catch (err: any) {
      return reply.status(err.statusCode || 400).send({ error: err.message });
    }
  });
}

/**
 * A workspace posting a notice to its own staff.
 *
 * Announcements rendered for tenant users from the start, but authoring was
 * mounted only under /v1/superadmin — so a tenant administrator could not tell
 * their own organisation anything. The table has always carried a tenant_id
 * (null meaning platform-wide), so the capability was there; the surface was
 * not.
 *
 * Everything here is pinned to the caller's own tenant. tenant_id is never read
 * from the body: a workspace can address its own people and nobody else's, and
 * the platform-wide null is reachable only from the SuperAdmin surface below.
 */
export async function tenantAnnouncementRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  // MANAGER included alongside the platform-admin roles — Team.tsx's own
  // frontend gate (AdminShell.tsx) already let MANAGER into the Notices
  // tab; this route hadn't, so posting/editing a notice 403'd silently for
  // a MANAGER until now. team.manage additionally lets a delegated
  // non-manager in without making them a full MANAGER.
  fastify.addHook('preHandler', requireRoleOrOrgPermission(ORG_PERMISSIONS.TEAM_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'));

  fastify.get('/', async (request) => {
    const user = request.user;
    const result = await withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('announcements')
        .select(['id', 'title', 'body', 'link', 'badge', 'starts_at', 'ends_at', 'active', 'created_at'])
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('created_at', 'desc')
        .limit(100)
        .execute();

      const counts = await trx.selectFrom('announcement_dismissals as d')
        .innerJoin('announcements as a', 'a.id', 'd.announcement_id')
        .select(['d.announcement_id'])
        .select(eb => eb.fn.countAll<string>().as('n'))
        .where('a.tenant_id', '=', user.tenant_id)
        .groupBy('d.announcement_id')
        .execute();
      const byId = new Map(counts.map(c => [c.announcement_id, Number(c.n)]));
      return rows.map(r => ({ ...r, dismissed_count: byId.get(r.id) ?? 0 }));
    });
    return { data: result };
  });

  fastify.post('/', async (request, reply) => {
    const user = request.user;
    const b = (request.body ?? {}) as Record<string, any>;
    const title = String(b.title ?? '').trim();
    if (!title) return reply.status(400).send({ error: 'An announcement needs a title.' });
    if (!validLink(b.link)) return reply.status(400).send({ error: 'Announcement links must be relative application paths.' });

    const row = await withTenant(user.tenant_id, trx => trx.insertInto('announcements').values({
      // The caller's own tenant, always. Never b.tenant_id — that is how a
      // workspace would post to somebody else's staff.
      tenant_id: user.tenant_id,
      title,
      body: String(b.body ?? '').trim() || null,
      link: String(b.link ?? '').trim() || null,
      badge: (String(b.badge ?? '').trim() || 'NOTICE').slice(0, 24).toUpperCase(),
      starts_at: b.starts_at ? new Date(b.starts_at) : new Date(),
      ends_at: b.ends_at ? new Date(b.ends_at) : null,
      active: b.active !== false,
      created_by: user.sub,
    } as any).returningAll().executeTakeFirstOrThrow());

    return reply.status(201).send(row);
  });

  fastify.patch<{ Params: { id: string } }>('/:id', async (request, reply) => {
    const user = request.user;
    const b = (request.body ?? {}) as Record<string, any>;
    const patch: Record<string, any> = {};
    if (!validLink(b.link)) return reply.status(400).send({ error: 'Announcement links must be relative application paths.' });
    if (b.title !== undefined) patch.title = String(b.title).trim();
    if (b.body !== undefined) patch.body = String(b.body).trim() || null;
    if (b.link !== undefined) patch.link = String(b.link).trim() || null;
    if (b.active !== undefined) patch.active = !!b.active;
    if (b.ends_at !== undefined) patch.ends_at = b.ends_at ? new Date(b.ends_at) : null;
    if (Object.keys(patch).length === 0) return reply.status(400).send({ error: 'Nothing to change.' });

    const updated = await withTenant(user.tenant_id, trx => trx.updateTable('announcements')
      .set(patch)
      .where('id', '=', request.params.id)
      .where('tenant_id', '=', user.tenant_id)
      .returningAll()
      .executeTakeFirst());
    if (!updated) return reply.status(404).send({ error: 'That announcement is not in this workspace.' });
    return updated;
  });

  fastify.delete<{ Params: { id: string } }>('/:id', async (request, reply) => {
    const user = request.user;
    const gone = await withTenant(user.tenant_id, trx => trx.deleteFrom('announcements')
      .where('id', '=', request.params.id)
      .where('tenant_id', '=', user.tenant_id)
      .returning('id')
      .executeTakeFirst());
    if (!gone) return reply.status(404).send({ error: 'That announcement is not in this workspace.' });
    return reply.status(204).send();
  });
}

/**
 * Authoring, mounted separately under /v1/superadmin so the whole surface is
 * gated on SUPER_ADMIN in one place rather than per-handler.
 */
export async function superAdminAnnouncementRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  registerSuperadminGuard(fastify);

  fastify.get('/', async () => {
    const rows = await dbPlatform.selectFrom('announcements')
      .leftJoin('tenants', 'tenants.id', 'announcements.tenant_id')
      .select([
        'announcements.id', 'announcements.title', 'announcements.body', 'announcements.link',
        'announcements.badge', 'announcements.starts_at', 'announcements.ends_at',
        'announcements.active', 'announcements.tenant_id', 'announcements.created_at',
        'tenants.name as tenant_name',
      ])
      .orderBy('announcements.created_at', 'desc')
      .limit(100)
      .execute();
    // How many people have already dismissed each one — the only real signal
    // of whether an announcement has been seen.
    const counts = await dbPlatform.selectFrom('announcement_dismissals')
      .select(['announcement_id'])
      .select(eb => eb.fn.countAll<string>().as('n'))
      .groupBy('announcement_id')
      .execute();
    const byId = new Map(counts.map(c => [c.announcement_id, Number(c.n)]));
    return { data: rows.map(r => ({ ...r, dismissed_count: byId.get(r.id) ?? 0 })) };
  });

  fastify.post('/', async (request: any, reply) => {
    const b = request.body ?? {};
    const title = String(b.title ?? '').trim();
    if (!title) return reply.status(400).send({ error: 'title is required' });
    if (b.tenant_id && !isUuid(b.tenant_id)) return reply.status(400).send({ error: 'tenant_id must be a uuid' });
    if (!validLink(b.link)) return reply.status(400).send({ error: 'Announcement links must be relative application paths.' });
    const row = await dbPlatform.insertInto('announcements').values({
      // Absent or explicitly null means platform-wide, which is the common case.
      tenant_id: b.tenant_id || null,
      title,
      body: b.body?.trim() || null,
      link: b.link?.trim() || null,
      badge: (b.badge?.trim() || 'NEW').slice(0, 24).toUpperCase(),
      starts_at: b.starts_at ? new Date(b.starts_at) : new Date(),
      ends_at: b.ends_at ? new Date(b.ends_at) : null,
      active: b.active !== false,
      created_by: request.user.sub,
    }).returningAll().executeTakeFirstOrThrow();
    return reply.status(201).send(row);
  });

  fastify.patch('/:id', async (request: any, reply) => {
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    const b = request.body ?? {};
    if (!validLink(b.link)) return reply.status(400).send({ error: 'Announcement links must be relative application paths.' });
    const patch: Record<string, any> = { updated_at: new Date() };
    if (b.title !== undefined) patch.title = String(b.title).trim();
    if (b.body !== undefined) patch.body = b.body?.trim() || null;
    if (b.link !== undefined) patch.link = b.link?.trim() || null;
    if (b.badge !== undefined) patch.badge = String(b.badge).slice(0, 24).toUpperCase();
    if (b.starts_at !== undefined) patch.starts_at = new Date(b.starts_at);
    if (b.ends_at !== undefined) patch.ends_at = b.ends_at ? new Date(b.ends_at) : null;
    if (b.active !== undefined) patch.active = !!b.active;
    const row = await dbPlatform.updateTable('announcements').set(patch)
      .where('id', '=', request.params.id).returningAll().executeTakeFirst();
    if (!row) return reply.status(404).send({ error: 'Not found' });
    return row;
  });

  fastify.delete('/:id', async (request: any, reply) => {
    if (!isUuid(request.params.id)) return reply.status(404).send({ error: 'Not found' });
    const res = await dbPlatform.deleteFrom('announcements').where('id', '=', request.params.id).executeTakeFirst();
    if (!Number(res.numDeletedRows)) return reply.status(404).send({ error: 'Not found' });
    return reply.status(204).send();
  });
}
