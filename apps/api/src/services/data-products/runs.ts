/**
 * Background processing for governed datasets:
 *   - queued extract/refresh/check runs are computed and stored (one worker
 *     at a time per run: FOR UPDATE SKIP LOCKED);
 *   - scheduled definitions roll forward to a new version and queue a refresh;
 *   - derived results, exports and superseded product versions past their
 *     retention lose their payload (metadata and audit trail stay).
 */
import { sql } from 'kysely';
import { dbPlatform } from '../../db/client.js';
import { computeDataset, loadPolicy, DatasetError, type DatasetSpec } from './engine.js';
import { lineageOf, SOURCES } from './sources.js';

export function specOf(def: any): DatasetSpec {
  return { source: def.source, measures: def.measures, dimensions: def.dimensions, grain: def.grain,
    period_from: String(def.period_from instanceof Date ? def.period_from.toISOString() : def.period_from).slice(0, 10),
    period_to: String(def.period_to instanceof Date ? def.period_to.toISOString() : def.period_to).slice(0, 10),
    filters: def.filters ?? {}, purpose: def.purpose };
}

export async function queueRun(definitionId: string, kind: 'extract' | 'refresh' | 'check', actorId: string | null, purpose: string) {
  return (await sql<any>`insert into data_extract_runs (definition_id, kind, requested_by, purpose) values (${definitionId}, ${kind}, ${actorId}, ${purpose}) returning *`.execute(dbPlatform)).rows[0];
}

/** Compute one queued run. Safe to call concurrently: only one caller claims it. */
export async function processRun(runId: string) {
  const claimed = await dbPlatform.transaction().execute(async trx => {
    const r = (await sql<any>`select id from data_extract_runs where id = ${runId} and status = 'queued' for update skip locked`.execute(trx)).rows[0];
    if (!r) return false;
    await sql`update data_extract_runs set status = 'running', started_at = now() where id = ${runId}`.execute(trx);
    return true;
  });
  if (!claimed) return (await sql<any>`select * from data_extract_runs where id = ${runId}`.execute(dbPlatform)).rows[0];
  try {
    const run = (await sql<any>`select r.*, d.source, d.measures, d.dimensions, d.grain, d.period_from, d.period_to, d.filters, d.purpose as def_purpose
      from data_extract_runs r join data_dataset_definitions d on d.id = r.definition_id where r.id = ${runId}`.execute(dbPlatform)).rows[0];
    const policy = await loadPolicy();
    const res = await computeDataset(specOf({ ...run, purpose: run.def_purpose }), policy, { limit: policy.max_export_rows });
    const suppressed = Number(res.quality.suppressed_primary) + Number(res.quality.suppressed_complementary);
    return (await sql<any>`update data_extract_runs set status = 'succeeded', finished_at = now(), row_count = ${res.rows.length}, suppressed_cells = ${suppressed},
        quality = ${JSON.stringify({ ...res.quality, cohort: res.cohort, governance: res.governance, truncated: res.truncated, total_cells: res.total_cells })}::jsonb,
        lineage = ${JSON.stringify(res.lineage)}::jsonb, policy_snapshot = ${JSON.stringify(policy)}::jsonb,
        result = ${JSON.stringify({ columns: res.columns, dimensions: res.spec.dimensions, rows: res.rows, methodology: res.methodology })}::jsonb,
        expires_at = now() + make_interval(days => ${policy.derived_retention_days})
      where id = ${runId} returning *`.execute(dbPlatform)).rows[0];
  } catch (e: any) {
    const msg = e instanceof DatasetError ? e.message : `Run failed: ${String(e?.message ?? e).slice(0, 500)}`;
    return (await sql<any>`update data_extract_runs set status = 'failed', finished_at = now(), error = ${msg} where id = ${runId} returning *`.execute(dbPlatform)).rows[0];
  }
}

export async function processQueuedRuns(limit = 5) {
  const ids = (await sql<any>`select id from data_extract_runs where status = 'queued' order by queued_at limit ${limit}`.execute(dbPlatform)).rows.map(r => r.id);
  for (const id of ids) await processRun(id);
  return ids.length;
}

/** Last day of the previous complete month (UTC). */
const lastCompleteMonthEnd = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));

/**
 * Scheduled definitions: when due, a new version is saved with the same
 * window length ending at the last complete month, and a refresh is queued.
 * Each refresh is computed fresh, so tenants that withdrew consent drop out.
 */
export async function scheduleRefreshes(now = new Date()) {
  const due = (await sql<any>`select distinct on (def_key) * from data_dataset_definitions where status = 'active' order by def_key, version desc`.execute(dbPlatform)).rows
    .filter(d => d.schedule !== 'none' && (!d.next_run_at || new Date(d.next_run_at) <= now));
  let queued = 0;
  for (const d of due) {
    const spec = specOf(d);
    const months = (new Date(spec.period_to).getUTCFullYear() - new Date(spec.period_from).getUTCFullYear()) * 12 + new Date(spec.period_to).getUTCMonth() - new Date(spec.period_from).getUTCMonth() + 1;
    const end = lastCompleteMonthEnd(now);
    const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + 1, 1));
    const next = new Date(now.getTime() + (d.schedule === 'weekly' ? 7 : 30) * 86_400_000);
    const created = await dbPlatform.transaction().execute(async trx => {
      // Claim this definition's schedule so two workers do not both roll it.
      const claimed = (await sql<any>`update data_dataset_definitions set next_run_at = ${next} where id = ${d.id} and (next_run_at is null or next_run_at <= ${now}) returning id`.execute(trx)).rows[0];
      if (!claimed) return null;
      const sameWindow = String(spec.period_to) === end.toISOString().slice(0, 10);
      if (sameWindow) return d; // Window unchanged: refresh the same version.
      await sql`update data_dataset_definitions set status = 'retired' where id = ${d.id}`.execute(trx);
      return (await sql<any>`insert into data_dataset_definitions (def_key, version, name, source, purpose, measures, dimensions, grain, period_from, period_to, filters, schedule, lineage, created_by, next_run_at)
        values (${d.def_key}, ${d.version + 1}, ${d.name}, ${d.source}, ${d.purpose}, ${d.measures}, ${d.dimensions}, ${d.grain}, ${start.toISOString().slice(0, 10)}, ${end.toISOString().slice(0, 10)},
          ${JSON.stringify(d.filters ?? {})}::jsonb, ${d.schedule}, ${JSON.stringify(lineageOf(SOURCES[d.source], d.measures, d.dimensions))}::jsonb, ${d.created_by}, ${next}) returning *`.execute(trx)).rows[0];
    });
    if (!created) continue;
    await queueRun(created.id, 'refresh', null, `Scheduled ${d.schedule} refresh`);
    queued++;
  }
  return queued;
}

/** Retention: drop payloads, keep the record that they existed. */
export async function purgeExpired() {
  const runs = await sql`update data_extract_runs set result = null, purged_at = now() where expires_at < now() and purged_at is null and result is not null
    and id not in (select run_id from data_product_versions where status in ('published', 'superseded', 'withdrawn') and purged_at is null)`.execute(dbPlatform);
  const exportsPurged = await sql`update data_exports set payload = null, purged_at = now() where (expires_at < now() or status in ('revoked', 'denied')) and purged_at is null and payload is not null`.execute(dbPlatform);
  const versions = await sql`update data_product_versions set result = null, purged_at = now() where retain_until < now() and purged_at is null`.execute(dbPlatform);
  return { runs: Number(runs.numAffectedRows ?? 0), exports: Number(exportsPurged.numAffectedRows ?? 0), versions: Number(versions.numAffectedRows ?? 0) };
}

/** The data-products background job: one pass. */
export async function runDataProductsJob() {
  const refreshed = await scheduleRefreshes();
  const processed = await processQueuedRuns(10);
  const purged = await purgeExpired();
  return { refreshed, processed, purged };
}
