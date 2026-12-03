import pg from 'pg';
import { env } from '../config/env.js';

/**
 * Run a scheduled job at most once at a time across every API instance.
 *
 * BullMQ already de-duplicates repeatable jobs across instances, but two
 * paths could still double-run a job:
 *   - the setInterval fallback (jobs/index.ts) runs every job in every
 *     instance whenever Redis is unavailable;
 *   - a worker with concurrency > 1 can start the next repetition of a slow
 *     job while the previous one is still going.
 * A Postgres session advisory lock keyed by the job name covers both. It is
 * released when the job ends, and Postgres releases it on its own if the
 * process dies, so a crash never leaves a job locked out.
 *
 * Locks are held on a small dedicated pool, never the app pools the jobs
 * themselves use, so holding a lock can't starve a job of its own connections.
 * Waiting for a lock connection retries (3 × 10 s) so a burst of jobs at
 * startup queues up instead of skipping a daily job until tomorrow; only
 * then is the run skipped, and that is logged.
 */

let lockPool: pg.Pool | null = null;
function pool(): pg.Pool {
  if (!lockPool) {
    lockPool = new pg.Pool({ connectionString: env.DATABASE_URL_PLATFORM, max: 12, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, application_name: 'hudumika-job-locks' });
    lockPool.on('error', err => console.error('[job-lock] idle lock connection failed; it will be replaced:', err.message));
  }
  return lockPool;
}

export type ExclusiveResult = 'ran' | 'busy' | 'no_connection';

/** Runs fn unless another instance (or an earlier tick) is already running `name`. */
export async function runExclusive(name: string, fn: () => Promise<unknown>): Promise<ExclusiveResult> {
  let client: pg.PoolClient | null = null;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3 && !client; attempt++) {
    try { client = await pool().connect(); } catch (err) { lastErr = err; }
  }
  if (!client) {
    console.warn(`[job-lock] ${name}: skipped this run, no lock connection (${(lastErr as Error)?.message})`);
    return 'no_connection';
  }
  let locked = false;
  let unlockFailed: Error | undefined;
  try {
    const r = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`job:${name}`]);
    locked = !!r.rows[0]?.ok;
    if (!locked) return 'busy';
    await fn();
    return 'ran';
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`job:${name}`]).catch(err => { unlockFailed = err; });
    // A connection whose unlock failed is destroyed, which releases its locks.
    client.release(unlockFailed);
  }
}

/** `runExclusive` as a fire-and-forget call for the interval fallback. */
export function exclusive(name: string, fn: () => Promise<unknown>): void {
  runExclusive(name, fn).catch(err => console.error(`[job] ${name} failed:`, err));
}

export async function closeJobLocks(): Promise<void> {
  if (lockPool) { const p = lockPool; lockPool = null; await p.end().catch(() => {}); }
}
