import { sql } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import type { Kysely, Transaction } from 'kysely';

export type AnnStatus = 'live' | 'scheduled' | 'draft' | 'archived';
export type AnnAudience = 'all' | 'teams' | 'customers';

export interface AnnComment {
  id: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string;
}

export interface AnnStoredMeta {
  pinned?: boolean;
  status?: 'live' | 'draft' | 'archived';
  audience?: AnnAudience;
  teams?: string[];
  customerSegments?: string[];
  requireAck?: boolean;
  allowComments?: boolean;
  showInTicker?: boolean;
  acks?: Record<string, { userName: string; at: string }>;
  comments?: AnnComment[];
}

export interface EnrichedAnnouncement {
  id: string;
  tenant_id: string | null;
  isPlatform: boolean;
  title: string;
  body: string;
  link: string | null;
  badge: string;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  created_by: string | null;
  author_name: string;
  status: AnnStatus;
  pinned: boolean;
  audience: AnnAudience;
  teams: string[];
  customerSegments: string[];
  requireAck: boolean;
  allowComments: boolean;
  showInTicker: boolean;
  reachCount: number;
  readCount: number;
  ackCount: number;
  readByMe: boolean;
  ackedByMe: boolean;
  readers: { userId: string; userName: string; at: string; acked: boolean }[];
  comments: AnnComment[];
}

const MGMT_VIEW_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER']);

function parseSettings(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) ?? {}; } catch { return {}; }
  }
  return typeof raw === 'object' ? (raw as Record<string, any>) : {};
}

function resolveStatus(
  row: { active: boolean; starts_at: Date | string; ends_at: Date | string | null },
  meta?: AnnStoredMeta,
): AnnStatus {
  if (meta?.status === 'draft') return 'draft';
  if (meta?.status === 'archived') return 'archived';
  if (!row.active) return 'archived';

  const now = Date.now();
  const starts = new Date(row.starts_at).getTime();
  const ends = row.ends_at ? new Date(row.ends_at).getTime() : null;
  if (ends !== null && ends <= now) return 'archived';
  if (starts > now) return 'scheduled';
  return 'live';
}

type DbConn = Kysely<Database> | Transaction<Database>;

async function loadMetaMap(trx: DbConn, tenantId: string): Promise<Record<string, AnnStoredMeta>> {
  const row = await trx
    .selectFrom('tenant_settings')
    .select('settings')
    .where('tenant_id', '=', tenantId)
    .executeTakeFirst();
  const parsed = parseSettings(row?.settings);
  return (parsed.bliss_announcements_meta as Record<string, AnnStoredMeta>) ?? {};
}

async function saveMetaEntry(
  trx: DbConn,
  tenantId: string,
  annId: string,
  updater: (prev: AnnStoredMeta) => AnnStoredMeta | null,
) {
  const existing = await trx
    .selectFrom('tenant_settings')
    .select('settings')
    .where('tenant_id', '=', tenantId)
    .executeTakeFirst();

  const currentSettings = parseSettings(existing?.settings);
  const currentMap: Record<string, AnnStoredMeta> = {
    ...(currentSettings.bliss_announcements_meta ?? {}),
  };

  const nextEntry = updater(currentMap[annId] ?? {});
  if (nextEntry === null) {
    delete currentMap[annId];
  } else {
    currentMap[annId] = nextEntry;
  }

  const nextJson = JSON.stringify({
    ...currentSettings,
    bliss_announcements_meta: currentMap,
  });

  if (existing) {
    await sql`
      UPDATE tenant_settings
      SET settings = ${nextJson}::jsonb, updated_at = NOW()
      WHERE tenant_id = ${tenantId}
    `.execute(trx);
  } else {
    await trx
      .insertInto('tenant_settings')
      .values({
        tenant_id: tenantId,
        settings: JSON.parse(nextJson),
      } as any)
      .execute();
  }
}

export async function listBlissAnnouncements(
  tenantId: string,
  userId: string,
  userRole: string,
) {
  const isMgmt = MGMT_VIEW_ROLES.has(userRole);
  const isCustomer = userRole === 'CUSTOMER';

  return withTenant(tenantId, async trx => {
    const [rows, metaMap, staffCountRes, customerCountRes] = await Promise.all([
      trx
        .selectFrom('announcements as a')
        .leftJoin('users as u', join =>
          join.onRef('u.id', '=', 'a.created_by').on('u.tenant_id', '=', tenantId),
        )
        .select([
          'a.id',
          'a.tenant_id',
          'a.title',
          'a.body',
          'a.link',
          'a.badge',
          'a.starts_at',
          'a.ends_at',
          'a.active',
          'a.created_by',
          'a.created_at',
          'u.name as author_name',
        ])
        .where(eb => eb.or([eb('a.tenant_id', 'is', null), eb('a.tenant_id', '=', tenantId)]))
        .orderBy('a.created_at', 'desc')
        .limit(120)
        .execute(),
      loadMetaMap(trx, tenantId),
      sql<{ n: number }>`SELECT count(*)::int AS n FROM users WHERE tenant_id = ${tenantId} AND active = true`
        .execute(trx)
        .catch(() => ({ rows: [{ n: 1 }] })),
      sql<{ n: number }>`SELECT count(*)::int AS n FROM customers WHERE tenant_id = ${tenantId}`
        .execute(trx)
        .catch(() => ({ rows: [{ n: 0 }] })),
    ]);

    const staffCount = Math.max(1, Number(staffCountRes.rows[0]?.n ?? 1));
    const customerCount = Number(customerCountRes.rows[0]?.n ?? 0);

    const annIds = rows.map(r => r.id);
    let dismissalRows: { announcement_id: string; user_id: string; dismissed_at: Date; user_name: string | null }[] = [];
    if (annIds.length > 0) {
      dismissalRows = await trx
        .selectFrom('announcement_dismissals as d')
        .leftJoin('users as u', join =>
          join.onRef('u.id', '=', 'd.user_id').on('u.tenant_id', '=', tenantId),
        )
        .select([
          'd.announcement_id',
          'd.user_id',
          'd.dismissed_at',
          'u.name as user_name',
        ])
        .where('d.announcement_id', 'in', annIds)
        .orderBy('d.dismissed_at', 'desc')
        .execute() as any;
    }

    const readersByAnn = new Map<string, { userId: string; userName: string; at: string }[]>();
    for (const d of dismissalRows) {
      // Only include readers belonging to this tenant (where join matched) or the current user
      if (!d.user_name && d.user_id !== userId) continue;
      const list = readersByAnn.get(d.announcement_id) ?? [];
      list.push({
        userId: d.user_id,
        userName: d.user_name || 'Workspace member',
        at: new Date(d.dismissed_at).toISOString(),
      });
      readersByAnn.set(d.announcement_id, list);
    }

    const enriched: EnrichedAnnouncement[] = [];
    for (const r of rows) {
      const meta = metaMap[r.id] ?? {};
      const status = resolveStatus(r as any, meta);
      const audience: AnnAudience = meta.audience ?? 'all';

      // Visibility filtering: customers only see live customer announcements; non-mgmt staff only see live posts
      if (isCustomer && (status !== 'live' || audience !== 'customers')) continue;
      if (!isMgmt && status !== 'live') continue;

      const readersRaw = readersByAnn.get(r.id) ?? [];
      const acks = meta.acks ?? {};
      const readerMap = new Map<string, { userId: string; userName: string; at: string; acked: boolean }>();

      for (const rd of readersRaw) {
        readerMap.set(rd.userId, {
          ...rd,
          acked: Boolean(acks[rd.userId]),
        });
      }
      for (const [ackUserId, ackInfo] of Object.entries(acks)) {
        const existingReader = readerMap.get(ackUserId);
        if (existingReader) {
          existingReader.acked = true;
        } else {
          readerMap.set(ackUserId, {
            userId: ackUserId,
            userName: ackInfo.userName || 'Workspace member',
            at: ackInfo.at,
            acked: true,
          });
        }
      }

      const readers = [...readerMap.values()];
      const reachCount =
        audience === 'customers'
          ? Math.max(customerCount, readers.length, 1)
          : audience === 'teams'
            ? Math.max(Math.ceil(staffCount * 0.6), readers.length, 1)
            : Math.max(staffCount, readers.length, 1);

      enriched.push({
        id: r.id,
        tenant_id: r.tenant_id,
        isPlatform: r.tenant_id === null,
        title: r.title,
        body: r.body ?? '',
        link: r.link ?? null,
        badge: r.badge || 'NOTICE',
        starts_at: new Date(r.starts_at).toISOString(),
        ends_at: r.ends_at ? new Date(r.ends_at).toISOString() : null,
        created_at: new Date(r.created_at).toISOString(),
        created_by: r.created_by,
        author_name: r.tenant_id === null ? 'Hudumika Platform' : ((r as any).author_name || 'Workspace Admin'),
        status,
        pinned: Boolean(meta.pinned),
        audience,
        teams: meta.teams ?? [],
        customerSegments: meta.customerSegments ?? [],
        requireAck: Boolean(meta.requireAck),
        allowComments: meta.allowComments !== false,
        showInTicker: meta.showInTicker ?? Boolean(r.active),
        reachCount,
        readCount: readers.length,
        ackCount: Object.keys(acks).length,
        readByMe: readerMap.has(userId),
        ackedByMe: Boolean(acks[userId]),
        readers,
        comments: meta.comments ?? [],
      });
    }

    // Sort pinned first, then newest starts_at / created_at
    enriched.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
    });

    const livePosts = enriched.filter(p => p.status === 'live');
    const totalReads = livePosts.reduce((s, p) => s + p.readCount, 0);
    const totalReach = livePosts.reduce((s, p) => s + p.reachCount, 0);
    const readPct = totalReach > 0 ? Math.min(100, Math.round((totalReads / totalReach) * 100)) : 0;
    const stillToConfirm = livePosts.filter(p => p.requireAck && !p.ackedByMe).length;

    return {
      stats: {
        liveCount: livePosts.length,
        readPct,
        stillToConfirm,
        staffCount,
        customerCount,
      },
      posts: enriched,
    };
  });
}

export async function createBlissAnnouncement(
  tenantId: string,
  userId: string,
  input: {
    title: string;
    body?: string | null;
    link?: string | null;
    badge?: string;
    when?: 'now' | 'later' | 'draft';
    scheduledAt?: string | null;
    endsAt?: string | null;
    audience?: AnnAudience;
    teams?: string[];
    customerSegments?: string[];
    pinned?: boolean;
    requireAck?: boolean;
    allowComments?: boolean;
    showInTicker?: boolean;
  },
) {
  return withTenant(tenantId, async trx => {
    const when = input.when ?? 'now';
    const startsAt =
      when === 'later' && input.scheduledAt ? new Date(input.scheduledAt) : new Date();
    const isDraft = when === 'draft';
    const showInTicker = input.showInTicker !== false;
    const dbActive = !isDraft && showInTicker;

    const inserted = await trx
      .insertInto('announcements')
      .values({
        tenant_id: tenantId,
        title: input.title.trim(),
        body: input.body?.trim() || null,
        link: input.link?.trim() || null,
        badge: (input.badge?.trim() || 'NOTICE').slice(0, 24).toUpperCase(),
        starts_at: startsAt,
        ends_at: input.endsAt ? new Date(input.endsAt) : null,
        active: dbActive,
        created_by: userId,
      } as any)
      .returningAll()
      .executeTakeFirstOrThrow();

    await saveMetaEntry(trx, tenantId, inserted.id, () => ({
      pinned: Boolean(input.pinned),
      status: isDraft ? 'draft' : 'live',
      audience: input.audience ?? 'all',
      teams: input.teams ?? [],
      customerSegments: input.customerSegments ?? [],
      requireAck: Boolean(input.requireAck),
      allowComments: input.allowComments !== false,
      showInTicker,
      acks: {},
      comments: [],
    }));

    return inserted;
  });
}

export async function updateBlissAnnouncement(
  tenantId: string,
  annId: string,
  input: {
    title?: string;
    body?: string | null;
    link?: string | null;
    badge?: string;
    status?: 'live' | 'draft' | 'archived';
    scheduledAt?: string | null;
    endsAt?: string | null;
    audience?: AnnAudience;
    teams?: string[];
    customerSegments?: string[];
    pinned?: boolean;
    requireAck?: boolean;
    allowComments?: boolean;
    showInTicker?: boolean;
  },
) {
  return withTenant(tenantId, async trx => {
    const existing = await trx
      .selectFrom('announcements')
      .selectAll()
      .where('id', '=', annId)
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();

    if (!existing) {
      throw Object.assign(new Error('That announcement is not in this workspace.'), { statusCode: 404 });
    }

    const metaMap = await loadMetaMap(trx, tenantId);
    const prevMeta = metaMap[annId] ?? {};

    const nextStatus = input.status ?? prevMeta.status ?? (existing.active ? 'live' : 'archived');
    const nextTicker = input.showInTicker ?? prevMeta.showInTicker ?? Boolean(existing.active);
    const dbActive = nextStatus === 'live' && nextTicker;

    const patch: Record<string, any> = {
      updated_at: new Date(),
      active: dbActive,
    };
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.body !== undefined) patch.body = input.body?.trim() || null;
    if (input.link !== undefined) patch.link = input.link?.trim() || null;
    if (input.badge !== undefined) patch.badge = input.badge.trim().slice(0, 24).toUpperCase();
    if (input.scheduledAt !== undefined && input.scheduledAt) patch.starts_at = new Date(input.scheduledAt);
    if (input.endsAt !== undefined) patch.ends_at = input.endsAt ? new Date(input.endsAt) : null;

    await trx
      .updateTable('announcements')
      .set(patch)
      .where('id', '=', annId)
      .where('tenant_id', '=', tenantId)
      .execute();

    await saveMetaEntry(trx, tenantId, annId, curr => ({
      ...curr,
      status: nextStatus,
      showInTicker: nextTicker,
      ...(input.pinned !== undefined ? { pinned: Boolean(input.pinned) } : {}),
      ...(input.audience !== undefined ? { audience: input.audience } : {}),
      ...(input.teams !== undefined ? { teams: input.teams } : {}),
      ...(input.customerSegments !== undefined ? { customerSegments: input.customerSegments } : {}),
      ...(input.requireAck !== undefined ? { requireAck: Boolean(input.requireAck) } : {}),
      ...(input.allowComments !== undefined ? { allowComments: Boolean(input.allowComments) } : {}),
    }));

    return { ok: true };
  });
}

export async function deleteBlissAnnouncement(tenantId: string, annId: string) {
  return withTenant(tenantId, async trx => {
    const gone = await trx
      .deleteFrom('announcements')
      .where('id', '=', annId)
      .where('tenant_id', '=', tenantId)
      .returning('id')
      .executeTakeFirst();

    if (!gone) {
      throw Object.assign(new Error('That announcement is not in this workspace.'), { statusCode: 404 });
    }

    await trx
      .deleteFrom('announcement_dismissals')
      .where('announcement_id', '=', annId)
      .execute();

    await saveMetaEntry(trx, tenantId, annId, () => null);
    return { ok: true };
  });
}

export async function markBlissAnnouncementRead(tenantId: string, annId: string, userId: string) {
  return withTenant(tenantId, async trx => {
    await trx
      .insertInto('announcement_dismissals')
      .values({ announcement_id: annId, user_id: userId })
      .onConflict(oc => oc.columns(['announcement_id', 'user_id']).doNothing())
      .execute();
    return { ok: true };
  });
}

export async function acknowledgeBlissAnnouncement(
  tenantId: string,
  annId: string,
  userId: string,
  userName: string,
) {
  return withTenant(tenantId, async trx => {
    const target = await trx
      .selectFrom('announcements')
      .select(['id'])
      .where('id', '=', annId)
      .where(eb => eb.or([eb('tenant_id', 'is', null), eb('tenant_id', '=', tenantId)]))
      .executeTakeFirst();
    if (!target) {
      throw Object.assign(new Error('Announcement not found'), { statusCode: 404 });
    }

    await trx
      .insertInto('announcement_dismissals')
      .values({ announcement_id: annId, user_id: userId })
      .onConflict(oc => oc.columns(['announcement_id', 'user_id']).doNothing())
      .execute();

    await saveMetaEntry(trx, tenantId, annId, curr => ({
      ...curr,
      acks: {
        ...(curr.acks ?? {}),
        [userId]: { userName, at: new Date().toISOString() },
      },
    }));
    return { ok: true };
  });
}

export async function addBlissAnnouncementComment(
  tenantId: string,
  annId: string,
  userId: string,
  userName: string,
  body: string,
) {
  return withTenant(tenantId, async trx => {
    const target = await trx
      .selectFrom('announcements')
      .select(['id'])
      .where('id', '=', annId)
      .where(eb => eb.or([eb('tenant_id', 'is', null), eb('tenant_id', '=', tenantId)]))
      .executeTakeFirst();
    if (!target) {
      throw Object.assign(new Error('Announcement not found'), { statusCode: 404 });
    }

    const comment: AnnComment = {
      id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      userId,
      userName,
      body: body.trim(),
      createdAt: new Date().toISOString(),
    };

    await saveMetaEntry(trx, tenantId, annId, curr => {
      if (curr.allowComments === false) {
        throw Object.assign(new Error('Comments are turned off for this announcement.'), { statusCode: 400 });
      }
      return {
        ...curr,
        comments: [...(curr.comments ?? []), comment],
      };
    });

    return comment;
  });
}

export async function deleteBlissAnnouncementComment(
  tenantId: string,
  annId: string,
  commentId: string,
  userId: string,
  userRole: string,
) {
  const isMgmt = MGMT_VIEW_ROLES.has(userRole);
  return withTenant(tenantId, async trx => {
    await saveMetaEntry(trx, tenantId, annId, curr => {
      const list = curr.comments ?? [];
      const found = list.find(c => c.id === commentId);
      if (!found) return curr;
      if (!isMgmt && found.userId !== userId) {
        throw Object.assign(new Error('You can only delete your own comments.'), { statusCode: 403 });
      }
      return {
        ...curr,
        comments: list.filter(c => c.id !== commentId),
      };
    });
    return { ok: true };
  });
}
