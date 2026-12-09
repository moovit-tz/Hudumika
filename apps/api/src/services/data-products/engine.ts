/**
 * Dataset engine: observations → governed, suppressed aggregate cells.
 *
 * Order matters, and each step is what a reviewer can check:
 *   1. Governance: every field the dataset reads is classified, and for
 *      commercial use, cleared for it (data_field_catalog).
 *   2. Cohort: commercial datasets use only tenants that opted in themselves
 *      (data_participation) and whose recorded terms do not exclude the
 *      source; restricted sources also need an explicit right. Operational
 *      datasets use everyone but stay aggregated and suppressed.
 *   3. Currency: money values are converted to USD at the rate on or before
 *      the observation (fx_rates, USD base). No rate → the value is left out
 *      and counted, never guessed.
 *   4. Rare values: a dimension value seen at fewer than
 *      rare_value_min_tenants tenants becomes "other" (rare vehicles, parts,
 *      small countries). "unknown" stays visible as its own value.
 *   5. Cells are computed over the whole cohort. Primary suppression blanks a
 *      cell with too few tenants or records, or one tenant dominating it.
 *      Complementary suppression then makes sure no margin (drop any one
 *      dimension, period included) has exactly one blank cell, so the blank
 *      cannot be recovered by subtraction from a total published elsewhere.
 *   6. Filters only select cells from the already-suppressed cube, so asking
 *      the same question with different filters cannot reveal anything the
 *      unfiltered cube hides.
 */
import { sql } from 'kysely';
import { dbPlatform } from '../../db/client.js';
import { MONEY_FIELDS, SOURCES, lineageOf, type Measure, type Observation, type Source } from './sources.js';

export interface DataPolicy {
  min_tenants: number; min_records: number; dominance_pct: number; restricted_min_tenants: number; rare_value_min_tenants: number;
  max_preview_rows: number; max_export_rows: number; max_period_months: number; export_expiry_days: number; investigation_hours: number;
  identifiable_export_needs_approval: boolean; derived_retention_days: number;
}

export interface DatasetSpec {
  source: string;
  measures: string[];
  dimensions: string[];
  grain: 'month' | 'quarter' | 'year';
  period_from: string;
  period_to: string;
  filters?: Record<string, string[]>;
  purpose: 'commercial' | 'operational';
}

export interface Cell {
  period: string;
  dims: Record<string, string>;
  values: Record<string, number | null>;
  suppressed: false | 'cohort' | 'records' | 'dominance' | 'complementary';
  contributors: string;  // banded
  records: string;       // banded
}

export interface DatasetResult {
  spec: DatasetSpec;
  columns: { key: string; label: string; unit: string; definition: string }[];
  rows: Cell[];
  total_cells: number;
  truncated: boolean;
  quality: Record<string, unknown>;
  lineage: string[];
  governance: { ok: boolean; problems: string[]; warnings: string[] };
  cohort: { included_tenants: number; active_tenants: number; excluded_no_consent: number; excluded_by_terms: number; excluded_no_rights: number };
  methodology: { source: string; description: string; notes: string[]; thresholds: Record<string, number> };
}

export class DatasetError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function loadPolicy(): Promise<DataPolicy> {
  const p = (await sql<any>`select * from data_policy where id = 1`.execute(dbPlatform)).rows[0];
  if (!p) throw new DatasetError(500, 'The data policy is missing (migration 996).');
  return { ...p, dominance_pct: Number(p.dominance_pct) };
}

export function validateSpec(spec: DatasetSpec, policy: DataPolicy): Source {
  const source = SOURCES[spec.source];
  if (!source) throw new DatasetError(400, `Unknown source "${spec.source}"`);
  const mKeys = new Set(source.measures.map(m => m.key)), dKeys = new Set(source.dimensions.map(d => d.key));
  const badM = spec.measures.filter(m => !mKeys.has(m)), badD = spec.dimensions.filter(d => !dKeys.has(d));
  if (!spec.measures.length) throw new DatasetError(400, 'Choose at least one measure');
  if (badM.length || badD.length) throw new DatasetError(400, `Not approved for ${source.label}: ${[...badM, ...badD].join(', ')}`);
  for (const k of Object.keys(spec.filters ?? {})) if (!spec.dimensions.includes(k)) throw new DatasetError(400, `A filter on "${k}" needs "${k}" as a dimension`);
  const from = new Date(spec.period_from), to = new Date(spec.period_to);
  if (!(from <= to)) throw new DatasetError(400, 'The period ends before it starts');
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() + 1;
  if (months > policy.max_period_months) throw new DatasetError(400, `The period is ${months} months; the policy allows at most ${policy.max_period_months}`);
  return source;
}

/** Field-level governance: classification and commercial clearance of everything the dataset reads. */
export async function governanceCheck(source: Source, spec: DatasetSpec) {
  const lineage = lineageOf(source, spec.measures, spec.dimensions);
  const pairs = lineage.map(f => f.split('.'));
  const rows = pairs.length ? (await sql<any>`select source_table, column_name, classification, commercial_eligible from data_field_catalog
    where (source_table, column_name) in (${sql.join(pairs.map(([t, c]) => sql`(${t}, ${c})`))})`.execute(dbPlatform)).rows : [];
  const byField = new Map(rows.map(r => [`${r.source_table}.${r.column_name}`, r]));
  const problems: string[] = [], warnings: string[] = [];
  for (const f of lineage) {
    const r = byField.get(f);
    if (!r) { (spec.purpose === 'commercial' ? problems : warnings).push(`${f} is not in the field catalogue`); continue; }
    if (spec.purpose === 'commercial') {
      if (!r.commercial_eligible) problems.push(`${f} is not cleared for commercial use (${r.classification})`);
    } else if (r.classification === 'unreviewed') warnings.push(`${f} has not been reviewed`);
  }
  return { lineage, ok: problems.length === 0, problems, warnings };
}

type Participation = { commercial: string | null; excluded_sources: string[] | null; restricted_rights: string[] | null };

async function participation(tenantIds: string[]): Promise<Map<string, Participation>> {
  if (!tenantIds.length) return new Map();
  const rows = (await sql<any>`select t.id, p.commercial, pt.excluded_sources, pt.restricted_rights from tenants t
    left join data_participation p on p.tenant_id = t.id left join data_participation_terms pt on pt.tenant_id = t.id
    where t.id = any(${tenantIds}::uuid[])`.execute(dbPlatform)).rows;
  return new Map(rows.map(r => [r.id, r]));
}

/** USD-per-unit lookups: rate = units of `currency` per 1 USD on or before the date. */
async function fxTable(currencies: string[]) {
  const cs = currencies.filter(c => c && c !== 'USD');
  const rows = cs.length ? (await sql<any>`select quote_currency, rate_date, rate from fx_rates where base_currency = 'USD' and quote_currency = any(${cs}) order by rate_date`.execute(dbPlatform)).rows : [];
  const by = new Map<string, { d: number; r: number }[]>();
  for (const r of rows) { const a = by.get(r.quote_currency) ?? []; a.push({ d: new Date(r.rate_date).getTime(), r: Number(r.rate) }); by.set(r.quote_currency, a); }
  const MAX_STALE = 45 * 86_400_000;
  return (currency: string | null, at: string): number | null => {
    if (!currency || currency === 'USD') return 1;
    const a = by.get(currency); if (!a?.length) return null;
    const t = new Date(at).getTime();
    let best: { d: number; r: number } | null = null;
    for (const x of a) { if (x.d <= t) best = x; else break; }
    // A rate up to 45 days before the observation; otherwise the earliest within 45 days after.
    if (best && t - best.d <= MAX_STALE) return best.r;
    const after = a.find(x => x.d > t);
    return after && after.d - t <= MAX_STALE ? after.r : null;
  };
}

const bucket = (at: string, grain: DatasetSpec['grain']) => {
  const d = new Date(at), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  return grain === 'year' ? `${y}` : grain === 'quarter' ? `${y}-Q${Math.ceil(m / 3)}` : `${y}-${String(m).padStart(2, '0')}`;
};
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n === 0 ? null : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
export const band = (n: number) => n < 3 ? '1–2' : n < 5 ? '3–4' : n < 10 ? '5–9' : n < 25 ? '10–24' : n < 50 ? '25–49' : n < 100 ? '50–99' : '100+';
const round = (m: Measure, v: number | null) => v == null || !Number.isFinite(v) ? null : m.unit === 'count' || m.unit === 'units' || m.unit === 'days' ? Math.round(v) : Math.round(v * (m.unit === 'USD' ? 100 : 10)) / (m.unit === 'USD' ? 100 : 10);

interface Work { period: string; dims: Record<string, string>; obs: Observation[]; tenants: Set<string>; suppressed: Cell['suppressed'] }

/**
 * Compute a dataset. `observations` may be passed by tests; otherwise the
 * source is read for the period. `limit` caps the returned rows (preview or
 * export size); the cube itself is always computed whole.
 */
export async function computeDataset(spec: DatasetSpec, policy: DataPolicy, opts: { limit?: number; observations?: Observation[] } = {}): Promise<DatasetResult> {
  const source = validateSpec(spec, policy);
  const gov = await governanceCheck(source, spec);
  if (spec.purpose === 'commercial' && !gov.ok) throw new DatasetError(409, `Not cleared for commercial use: ${gov.problems.join('; ')}`);

  const all = opts.observations ?? await source.fetch(spec.period_from, spec.period_to);
  const active = [...new Set(all.map(o => o.tenant_id))];
  const part = await participation(active);
  const counts = { excluded_no_consent: 0, excluded_by_terms: 0, excluded_no_rights: 0 };
  const included = new Set<string>();
  for (const t of active) {
    if (spec.purpose === 'operational') { included.add(t); continue; }
    const p = part.get(t);
    if (p?.commercial !== 'opted_in') { counts.excluded_no_consent++; continue; }
    if ((p.excluded_sources ?? []).includes(source.key)) { counts.excluded_by_terms++; continue; }
    if (source.restricted && !(p.restricted_rights ?? []).includes(source.key)) { counts.excluded_no_rights++; continue; }
    included.add(t);
  }
  const obs = all.filter(o => included.has(o.tenant_id));

  // Currency → USD.
  const money = MONEY_FIELDS[source.key] ?? [];
  const fx = await fxTable([...new Set(obs.map(o => o.currency ?? '').filter(Boolean))]);
  let missingFx = 0;
  const norm = obs.map(o => {
    if (!money.some(f => o.vals[f] != null)) return o;
    const rate = fx(o.currency, o.at);
    const vals = { ...o.vals };
    for (const f of money) if (vals[f] != null) vals[f] = rate == null ? null : (vals[f] as number) / rate;
    if (rate == null) missingFx++;
    return { ...o, vals };
  });

  // Rare dimension values → "other"; null → "unknown".
  const unknown: Record<string, number> = {};
  const rare: Record<string, string[]> = {};
  for (const d of spec.dimensions) {
    const tenantsBy = new Map<string, Set<string>>();
    for (const o of norm) { const v = o.dims[d] ?? 'unknown'; if (v === 'unknown') unknown[d] = (unknown[d] ?? 0) + 1; const s = tenantsBy.get(v) ?? new Set(); s.add(o.tenant_id); tenantsBy.set(v, s); }
    rare[d] = [...tenantsBy].filter(([v, s]) => v !== 'unknown' && s.size < policy.rare_value_min_tenants).map(([v]) => v);
  }
  const dimValue = (o: Observation, d: string) => { const v = o.dims[d] ?? 'unknown'; return rare[d].includes(v) ? 'other' : v; };

  // Group.
  const cells = new Map<string, Work>();
  for (const o of norm) {
    const period = bucket(o.at, spec.grain);
    const dims = Object.fromEntries(spec.dimensions.map(d => [d, dimValue(o, d)]));
    const key = JSON.stringify([period, ...spec.dimensions.map(d => dims[d])]);
    const c = cells.get(key) ?? { period, dims, obs: [], tenants: new Set<string>(), suppressed: false as Cell['suppressed'] };
    c.obs.push(o); c.tenants.add(o.tenant_id); cells.set(key, c);
  }

  const measures = source.measures.filter(m => spec.measures.includes(m.key));
  const k = source.restricted ? Math.max(policy.restricted_min_tenants, policy.min_tenants) : policy.min_tenants;
  const dominated = (c: Work, m: Measure) => {
    const by = new Map<string, number>();
    let total = 0;
    for (const o of c.obs) {
      const v = m.agg.kind === 'sum' ? o.vals[m.agg.field] : m.agg.kind === 'ratio' ? o.vals[m.agg.num] : (o.vals[m.agg.field] == null ? null : 1);
      if (v == null || v <= 0) continue;
      by.set(o.tenant_id, (by.get(o.tenant_id) ?? 0) + v); total += v;
    }
    if (total <= 0) return false;
    return Math.max(...by.values()) / total * 100 > policy.dominance_pct;
  };

  // Primary suppression.
  const work = [...cells.values()];
  for (const c of work) {
    if (c.tenants.size < k) c.suppressed = 'cohort';
    else if (c.obs.length < policy.min_records) c.suppressed = 'records';
    else if (measures.some(m => dominated(c, m))) c.suppressed = 'dominance';
  }
  const primary = work.filter(c => c.suppressed).length;

  // Complementary suppression across every one-dimension margin.
  const axes = ['__period', ...spec.dimensions];
  for (let changed = true, guard = 0; changed && guard < 50; guard++) {
    changed = false;
    for (const axis of axes) {
      const groups = new Map<string, Work[]>();
      for (const c of work) {
        const key = JSON.stringify(axes.filter(a => a !== axis).map(a => a === '__period' ? c.period : c.dims[a]));
        const g = groups.get(key) ?? []; g.push(c); groups.set(key, g);
      }
      for (const g of groups.values()) {
        if (g.length < 2) continue;
        if (g.filter(c => c.suppressed).length !== 1) continue;
        const next = g.filter(c => !c.suppressed).sort((a, b) => a.obs.length - b.obs.length)[0];
        next.suppressed = 'complementary'; changed = true;
      }
    }
  }

  const aggregate = (c: Work, m: Measure): number | null => {
    const a = m.agg;
    if (a.kind === 'sum') { const xs = c.obs.map(o => o.vals[a.field]).filter((v): v is number => v != null); return xs.length ? xs.reduce((s, x) => s + x, 0) : null; }
    if (a.kind === 'median') return median(c.obs.map(o => o.vals[a.field]).filter((v): v is number => v != null));
    const n = c.obs.reduce((s, o) => s + (o.vals[a.num] ?? 0), 0), d = c.obs.reduce((s, o) => s + (o.vals[a.den] ?? 0), 0);
    return d > 0 ? n / d * (a.scale ?? 1) : null;
  };

  let out: Cell[] = work
    .sort((a, b) => a.period.localeCompare(b.period) || JSON.stringify(a.dims).localeCompare(JSON.stringify(b.dims)))
    .map(c => ({
      period: c.period, dims: c.dims, suppressed: c.suppressed,
      values: Object.fromEntries(measures.map(m => [m.key, c.suppressed ? null : round(m, aggregate(c, m))])),
      contributors: c.suppressed ? 'suppressed' : band(c.tenants.size),
      records: c.suppressed ? 'suppressed' : band(c.obs.length),
    }));

  // Filters select cells; they never change what was suppressed.
  for (const [d, values] of Object.entries(spec.filters ?? {})) if (values?.length) out = out.filter(c => values.includes(c.dims[d]));
  const totalCells = out.length;
  const limit = opts.limit ?? policy.max_export_rows;
  const truncated = out.length > limit;
  if (truncated) out = out.slice(0, limit);

  const ats = norm.map(o => o.at).sort();
  return {
    spec,
    columns: measures.map(m => ({ key: m.key, label: m.label, unit: m.unit, definition: m.definition })),
    rows: out,
    total_cells: totalCells,
    truncated,
    lineage: gov.lineage,
    governance: { ok: gov.ok, problems: gov.problems, warnings: gov.warnings },
    cohort: { included_tenants: included.size, active_tenants: active.length, ...counts },
    quality: {
      observations: norm.length,
      cells: work.length,
      suppressed_primary: primary,
      suppressed_complementary: work.filter(c => c.suppressed === 'complementary').length,
      suppressed_share_pct: work.length ? Math.round(work.filter(c => c.suppressed).length / work.length * 1000) / 10 : 0,
      unknown_values: unknown,
      coarsened_to_other: Object.fromEntries(Object.entries(rare).filter(([, v]) => v.length).map(([d, v]) => [d, v.length])),
      missing_fx_observations: missingFx,
      coverage_pct: active.length ? Math.round(included.size / active.length * 1000) / 10 : 0,
      earliest_observation: ats[0] ?? null,
      latest_observation: ats[ats.length - 1] ?? null,
      computed_at: new Date().toISOString(),
    },
    methodology: {
      source: source.label, description: source.description, notes: source.notes,
      thresholds: { min_tenants_per_cell: k, min_records_per_cell: policy.min_records, max_single_tenant_share_pct: policy.dominance_pct, rare_value_min_tenants: policy.rare_value_min_tenants },
    },
  };
}

/** What a source offers, for the analyst's picker and the catalogue. */
export function describeSources() {
  return Object.values(SOURCES).map(s => ({
    key: s.key, label: s.label, restricted: s.restricted, description: s.description, notes: s.notes, owner_app: s.owner_app,
    dimensions: s.dimensions, measures: s.measures.map(m => ({ key: m.key, label: m.label, unit: m.unit, definition: m.definition, fields: m.fields })),
  }));
}
