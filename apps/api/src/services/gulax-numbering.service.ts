import { sql, type Transaction } from 'kysely';
import { dbPlatform, type Database } from '../db/client.js';

/**
 * The next reference (FA-00012, IB-00003 …) for one workspace.
 *
 * A policy, loan agreement or claim is numbered in the insurer's or lender's series but created by the
 * buyer, whose row-level security hides every other buyer's rows. Counting inside the buyer's
 * transaction therefore restarted at 1 and the second buyer of any provider was refused. Only the
 * highest number is read with platform access, for the one workspace named; nothing else is returned.
 * The lock is held until the caller commits, so the next caller always sees this number.
 */
export async function nextNumber(trx: Transaction<Database>, table: string, column: string, scopeCol: 'origin_tenant_id' | 'provider_tenant_id', scope: string, prefix: string) {
  await sql`select pg_advisory_xact_lock(hashtext(${`${table}:${scope}`}))`.execute(trx);
  const r = await sql<{ n: number }>`select coalesce(max(substring(${sql.ref(column)} from ${prefix.length + 2}::int)::int), 0) + 1 as n
    from ${sql.table(table)} where ${sql.ref(scopeCol)} = ${scope} and ${sql.ref(column)} ~ ${`^${prefix}-[0-9]+$`}`.execute(scopeCol === 'provider_tenant_id' ? dbPlatform : trx);
  return `${prefix}-${String(r.rows[0].n).padStart(5, '0')}`;
}
