import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/** Runs fn with another workspace's row-level security, inside the same transaction, then switches back. */
export async function asTenant<T>(trx: Transaction<Database>, tenantId: string, fn: () => Promise<T>): Promise<T> {
  const before = (await sql<{ t: string | null }>`select current_setting('app.tenant_id', true) as t`.execute(trx)).rows[0].t ?? '';
  await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
  // On an error the transaction is rolled back, and the setting with it, so only success restores.
  const out = await fn();
  await sql`select set_config('app.tenant_id', ${before}, true)`.execute(trx);
  return out;
}
