import { sql, type RawBuilder } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';

/**
 * Dead letters across every background queue (migration 935).
 *
 * Each queue already has its own "gave up" state; this reads them all in one
 * shape for /console/products/dead-letters, and lets staff
 *   - replay: put the row back in its queue with a fresh attempt budget;
 *   - discard: hide it from this list (the row itself is not touched).
 * Both are recorded in dead_letter_actions. A row that is replayed and dies
 * again shows again, because only the latest action counts.
 *
 * Accounting sync (Xero/QuickBooks) is listed but never replayed from here:
 * a FAILED/RECONCILE task may already exist at the provider, and the tenant's
 * own reconcile screen is the only safe way back. SMS is not listed at all —
 * a failed send may have been delivered and charged (see sms-outbox.job.ts),
 * and SMS Reports already offers a deliberate resend.
 *
 * Cross-tenant reads use dbPlatform: this is a staff-only, audited call site.
 * Replays run inside withTenant with an explicit tenant_id filter.
 */

export const DEAD_LETTER_QUEUES = ['email', 'studio', 'zentra', 'lens', 'durable_job', 'accounting'] as const;
export type DeadLetterQueue = typeof DEAD_LETTER_QUEUES[number];

export interface DeadLetter {
  queue: DeadLetterQueue;
  id: string;
  tenant_id: string | null;
  tenant_name: string | null;
  /** What the job was, without its payload (no message bodies or recipients). */
  label: string;
  attempts: number;
  error: string | null;
  created_at: Date;
  replayable: boolean;
}

const QUEUE_LABELS: Record<DeadLetterQueue, string> = {
  email: 'Email', studio: 'Studio workflow', zentra: 'Zentra event', lens: 'Source sync', durable_job: 'Background job', accounting: 'Accounting sync',
};
export const queueLabel = (q: DeadLetterQueue) => QUEUE_LABELS[q];

const notDiscarded = (queue: DeadLetterQueue, idCol: RawBuilder<unknown>) =>
  sql`(SELECT d.action FROM dead_letter_actions d WHERE d.queue = ${queue} AND d.item_id = ${idCol} ORDER BY d.created_at DESC LIMIT 1) IS DISTINCT FROM 'discard'`;

/** The SQL that selects each queue's dead rows, in one shape. */
const SELECTS: Record<DeadLetterQueue, (limit: number) => RawBuilder<Omit<DeadLetter, 'queue' | 'replayable'>>> = {
  email: limit => sql`
    SELECT o.id, o.tenant_id, t.name AS tenant_name,
      concat_ws(' · ', coalesce(o.template_key, o.source_app, 'email'), 'to @' || split_part(o.to_address, '@', 2)) AS label,
      o.attempts, o.last_error AS error, o.created_at
    FROM email_outbox o LEFT JOIN tenants t ON t.id = o.tenant_id
    WHERE o.status = 'failed' AND o.attempts >= o.max_attempts AND ${notDiscarded('email', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
  studio: limit => sql`
    SELECT o.id, o.tenant_id, t.name AS tenant_name, coalesce(e.event_type, 'event') AS label,
      o.attempts, o.error_message AS error, o.created_at
    FROM studio_event_outbox o LEFT JOIN tenants t ON t.id = o.tenant_id
      LEFT JOIN domain_events e ON e.id = o.event_id AND e.tenant_id = o.tenant_id
    WHERE o.status = 'dead' AND ${notDiscarded('studio', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
  // zentra-outbox.service.ts stops claiming at retry_count 5, whatever max_retries says.
  zentra: limit => sql`
    SELECT o.id, o.tenant_id, t.name AS tenant_name, o.app_id || ' · ' || o.event_name AS label,
      o.retry_count AS attempts, o.last_error AS error, o.created_at
    FROM zentra_event_outbox o LEFT JOIN tenants t ON t.id = o.tenant_id
    WHERE o.status = 'failed' AND o.retry_count >= LEAST(o.max_retries, 5) AND ${notDiscarded('zentra', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
  lens: limit => sql`
    SELECT o.id, NULL::uuid AS tenant_id, NULL::text AS tenant_name, o.event_name || ' · ' || o.aggregate_type AS label,
      o.attempts, o.error_message AS error, o.created_at
    FROM lens_outbox_events o
    WHERE o.status = 'dead' AND ${notDiscarded('lens', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
  durable_job: limit => sql`
    SELECT o.id, o.tenant_id, t.name AS tenant_name, o.job_type AS label,
      o.retry_count AS attempts, o.error_message AS error, o.created_at
    FROM durable_jobs o LEFT JOIN tenants t ON t.id = o.tenant_id
    WHERE o.status = 'failed' AND ${notDiscarded('durable_job', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
  accounting: limit => sql`
    SELECT o.id, o.tenant_id, t.name AS tenant_name, initcap(o.provider) || ' · ' || lower(replace(o.entity_type, '_', ' ')) || ' · ' || lower(o.status) AS label,
      o.attempts, o.last_error AS error, o.created_at
    FROM finance_accounting_outbox o LEFT JOIN tenants t ON t.id = o.tenant_id
    WHERE o.status IN ('FAILED', 'RECONCILE') AND ${notDiscarded('accounting', sql.ref('o.id'))}
    ORDER BY o.created_at DESC LIMIT ${limit}`,
};

export const isReplayable = (q: DeadLetterQueue) => q !== 'accounting';

export async function listDeadLetters(opts: { queue?: DeadLetterQueue; limit?: number } = {}): Promise<{ items: DeadLetter[]; counts: Record<DeadLetterQueue, number> }> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const queues = opts.queue ? [opts.queue] : [...DEAD_LETTER_QUEUES];
  const results = await Promise.all(queues.map(async q => {
    const rows = await SELECTS[q](limit).execute(dbPlatform).then(r => r.rows).catch(err => {
      console.error(`[dead-letters] ${q} could not be read:`, err?.message);
      return [];
    });
    return rows.map(r => ({ ...r, attempts: Number(r.attempts), queue: q, replayable: isReplayable(q) }) as DeadLetter);
  }));
  const counts = Object.fromEntries(DEAD_LETTER_QUEUES.map(q => [q, 0])) as Record<DeadLetterQueue, number>;
  results.forEach((rows, i) => { counts[queues[i]] = rows.length; });
  const items = results.flat().sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, limit);
  return { items, counts };
}

export class DeadLetterError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function findDead(queue: DeadLetterQueue, id: string): Promise<DeadLetter> {
  const row = (await sql<Omit<DeadLetter, 'queue' | 'replayable'>>`SELECT * FROM (${SELECTS[queue](100000)}) x WHERE x.id = ${id}`.execute(dbPlatform)).rows[0];
  if (!row) throw new DeadLetterError(404, 'That item is not in the dead-letter list any more. It may have been replayed, discarded or delivered.');
  return { ...row, queue, replayable: isReplayable(queue) };
}

/** Puts a dead row back in its queue with a fresh attempt budget. */
export async function replayDeadLetter(queue: DeadLetterQueue, id: string, actorUserId: string, reason?: string | null): Promise<DeadLetter> {
  if (!isReplayable(queue)) throw new DeadLetterError(409, 'Accounting sync is never replayed from here: the record may already exist at the provider. Reconcile it from the customer\'s accounting settings.');
  const item = await findDead(queue, id);
  const now = new Date();
  const run = async (exec: (trx: any) => Promise<{ numUpdatedRows: bigint } | undefined>) => {
    const res = item.tenant_id ? await withTenant(item.tenant_id, exec) : await dbPlatform.transaction().execute(exec);
    if (!res || Number(res.numUpdatedRows) === 0) throw new DeadLetterError(409, 'Someone else changed this item first. Refresh the list.');
  };
  // Each update re-checks the dead condition so a double click cannot double-queue.
  if (queue === 'email') {
    await run(trx => trx.updateTable('email_outbox').set({ status: 'pending', attempts: 0, last_error: null, claim_token: null, next_attempt_at: now })
      .where('tenant_id', '=', item.tenant_id).where('id', '=', id).where('status', '=', 'failed').executeTakeFirst());
  } else if (queue === 'studio') {
    await run(trx => trx.updateTable('studio_event_outbox').set({ status: 'pending', attempts: 0, error_message: null, lease_id: null, available_at: now })
      .where('tenant_id', '=', item.tenant_id).where('id', '=', id).where('status', '=', 'dead').executeTakeFirst());
  } else if (queue === 'zentra') {
    await run(trx => trx.updateTable('zentra_event_outbox').set({ status: 'pending', retry_count: 0, last_error: null, scheduled_at: now })
      .where('tenant_id', '=', item.tenant_id).where('id', '=', id).where('status', '=', 'failed').executeTakeFirst());
  } else if (queue === 'lens') {
    await run(trx => trx.updateTable('lens_outbox_events').set({ status: 'pending', attempts: 0, error_message: null, lease_id: null, available_at: now, updated_at: now })
      .where('id', '=', id).where('status', '=', 'dead').executeTakeFirst());
  } else if (queue === 'durable_job') {
    await run(trx => {
      let q = trx.updateTable('durable_jobs').set({ status: 'pending', retry_count: 0, error_message: null, scheduled_at: now, started_at: null, updated_at: now })
        .where('id', '=', id).where('status', '=', 'failed');
      q = item.tenant_id ? q.where('tenant_id', '=', item.tenant_id) : q.where('tenant_id', 'is', null);
      return q.executeTakeFirst();
    });
  }
  await record(queue, item, 'replay', actorUserId, reason);
  return item;
}

/** Hides a dead row from the list. The row itself is left as it is. */
export async function discardDeadLetter(queue: DeadLetterQueue, id: string, actorUserId: string, reason: string): Promise<DeadLetter> {
  const item = await findDead(queue, id);
  await record(queue, item, 'discard', actorUserId, reason);
  return item;
}

async function record(queue: DeadLetterQueue, item: DeadLetter, action: 'replay' | 'discard', actorUserId: string, reason?: string | null) {
  await dbPlatform.insertInto('dead_letter_actions').values({
    queue, item_id: item.id, tenant_id: item.tenant_id, action, reason: reason ?? null, last_error: item.error, actor_user_id: actorUserId,
  }).execute();
}

export async function deadLetterHistory(limit = 50) {
  return dbPlatform.selectFrom('dead_letter_actions as a').leftJoin('users as u', 'u.id', 'a.actor_user_id').leftJoin('tenants as t', 't.id', 'a.tenant_id')
    .select(['a.id', 'a.queue', 'a.item_id', 'a.action', 'a.reason', 'a.last_error', 'a.created_at', 'a.actor_user_id', 'u.name as actor_name', 'u.avatar_url as actor_avatar_url', 't.name as tenant_name'])
    .orderBy('a.created_at', 'desc').limit(limit).execute();
}
