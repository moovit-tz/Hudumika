import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';

const { Pool } = pg;

export type AnyDb = Record<string, any>;

const connectionString =
  process.env.DATABASE_URL ??
  'postgresql://hudumika_app:hudumika_app_dev@127.0.0.1:5433/clearos';

export const pool = new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX ?? 15),
  idleTimeoutMillis: 30_000,
});

export const db = new Kysely<AnyDb>({
  dialect: new PostgresDialect({ pool }),
});

/**
 * Executes a database callback inside a transaction with Postgres RLS
 * `app.tenant_id` pinned to `tenantId`. Every tenant-scoped route in
 * gereji-api MUST use withTenant() in addition to explicit WHERE tenant_id.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (trx: Transaction<AnyDb>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    return fn(trx);
  });
}

export async function checkDbHealth(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    await pool.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err: any) {
    return { ok: false, latencyMs: Date.now() - start, error: String(err?.message ?? err) };
  }
}
