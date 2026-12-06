import { createHash } from 'node:crypto';

/**
 * Gereji catalogue ingestion — the pure part (no database):
 * CSV parsing, column mapping, per-row validation/normalisation and a stable
 * content hash, so a rerun of the same feed is recognised row by row.
 * gereji-catalog.routes.ts stages, applies and rolls back batches with it.
 */

export const ASSET_CLASSES = ['car', 'motorcycle', 'commercial', 'trailer', 'tractor', 'implement', 'plant', 'boat', 'yacht', 'aircraft', 'generator', 'engine', 'component'] as const;
export const PROVENANCE_TIERS = ['verified_genuine', 'supplier_declared', 'approved_alternative', 'remanufactured', 'unverified', 'suspect'] as const;
export type ImportKind = 'models' | 'parts' | 'fitment';
export const MAX_ROWS = 20000;

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF/LF, a BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(f => f.trim() !== '')) rows.push(row);
  return rows;
}

/** CSV text → objects keyed by target field, using { csvHeader: targetField } (identity when unmapped). */
export function csvToRecords(text: string, mapping: Record<string, string> = {}): Record<string, string>[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const norm = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const keys = header.map(h => mapping[h] ?? mapping[h.trim()] ?? norm(h));
  return body.map(cells => Object.fromEntries(keys.map((k, i) => [k, (cells[i] ?? '').trim()]).filter(([k]) => k && k !== '-')));
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());
const opt = (v: unknown) => { const t = str(v); return t === '' ? null : t; };
const int = (v: unknown) => { const t = str(v); if (t === '') return null; const n = Number(t); return Number.isInteger(n) ? n : NaN; };
const num = (v: unknown) => { const t = str(v).replace(/,/g, ''); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : NaN; };
const bool = (v: unknown) => /^(1|true|yes|y)$/i.test(str(v));
const list = (v: unknown) => str(v).split(/[;|]/).map(x => x.trim()).filter(Boolean);

export type ModelRow = {
  asset_class: string; make: string; model: string; generation: string | null; market: string; prod_year_from: number | null; prod_year_to: number | null;
  trim: string | null; engine_code: string | null; transmission: string | null; drivetrain: string | null; body_type: string | null; vin_rule: string | null;
  source_record_id: string;
};
export type PartRow = {
  sku: string; oem_pn: string; name: string; brand: string | null; asset_class: string; category: string; unit: string; pack_size: number;
  list_price: number; currency: string; supersedes_pn: string | null; aftermarket_refs: string[]; kit_components: string[];
  serial_controlled: boolean; lot_controlled: boolean; provenance_tier: string; provenance_issuer: string | null; source_record_id: string;
  image_url: string | null; image_rights: string | null; image_attribution: string | null; image_exact: boolean;
};
export type FitmentRow = {
  part_ref: string; make: string; model: string; generation: string | null; market: string | null; engine_code: string | null;
  year_from: number | null; year_to: number | null; serial_from: string | null; serial_to: string | null; fits: boolean; evidence: string;
};
export type Normalised = ModelRow | PartRow | FitmentRow;
export type RowResult = { row: number; ok: true; value: Normalised; hash: string } | { row: number; ok: false; errors: string[] };

const thisYear = new Date().getFullYear();

export function normaliseRow(kind: ImportKind, r: Record<string, unknown>, rowNo: number, defaults: { market?: string } = {}): RowResult {
  const errors: string[] = [];
  let value: Normalised;
  if (kind === 'models') {
    const asset_class = str(r.asset_class || 'car').toLowerCase();
    const yf = int(r.prod_year_from ?? r.year_from), yt = int(r.prod_year_to ?? r.year_to);
    const v: ModelRow = {
      asset_class, make: str(r.make), model: str(r.model), generation: opt(r.generation), market: str(r.market) || defaults.market || '',
      prod_year_from: yf, prod_year_to: yt, trim: opt(r.trim), engine_code: opt(r.engine_code ?? r.engine), transmission: opt(r.transmission),
      drivetrain: opt(r.drivetrain), body_type: opt(r.body_type ?? r.body), vin_rule: opt(r.vin_rule), source_record_id: '',
    };
    if (!(ASSET_CLASSES as readonly string[]).includes(asset_class)) errors.push(`asset_class "${asset_class}" is not one of ${ASSET_CLASSES.join(', ')}`);
    if (!v.make) errors.push('make is required');
    if (!v.model) errors.push('model is required');
    if (!v.market) errors.push('market is required (e.g. "Tanzania", "Kenya", "Japan import", "US")');
    for (const [k, y] of [['prod_year_from', yf], ['prod_year_to', yt]] as const) {
      if (Number.isNaN(y)) errors.push(`${k} must be a year`);
      else if (y !== null && (y < 1885 || y > thisYear + 2)) errors.push(`${k} ${y} is out of range`);
    }
    if (yf && yt && !Number.isNaN(yf) && !Number.isNaN(yt) && yt < yf) errors.push('prod_year_to is before prod_year_from');
    v.source_record_id = str(r.source_record_id ?? r.source_id) || `nk:${[v.asset_class, v.make, v.model, v.generation, v.market, v.trim, v.engine_code, v.prod_year_from].map(x => str(x).toLowerCase()).join('|')}`;
    value = v;
  } else if (kind === 'parts') {
    const price = num(r.list_price ?? r.price), pack = int(r.pack_size);
    const tier = str(r.provenance_tier || 'unverified').toLowerCase();
    const v: PartRow = {
      sku: str(r.sku || r.oem_pn || r.part_number), oem_pn: str(r.oem_pn ?? r.part_number ?? r.sku), name: str(r.name ?? r.description), brand: opt(r.brand),
      asset_class: str(r.asset_class || 'car').toLowerCase(), category: str(r.category) || 'General', unit: str(r.unit) || 'EA', pack_size: pack ?? 1,
      list_price: price ?? 0, currency: str(r.currency || 'TZS').toUpperCase(), supersedes_pn: opt(r.supersedes_pn ?? r.supersedes),
      aftermarket_refs: list(r.aftermarket_refs ?? r.cross_refs), kit_components: list(r.kit_components),
      serial_controlled: bool(r.serial_controlled), lot_controlled: bool(r.lot_controlled), provenance_tier: tier,
      provenance_issuer: opt(r.provenance_issuer), source_record_id: '',
      image_url: opt(r.image_url), image_rights: opt(r.image_rights ?? r.image_license), image_attribution: opt(r.image_attribution), image_exact: bool(r.image_exact),
    };
    if (!v.oem_pn) errors.push('oem_pn (part number) is required');
    if (!v.name) errors.push('name is required');
    if (!(ASSET_CLASSES as readonly string[]).includes(v.asset_class)) errors.push(`asset_class "${v.asset_class}" is not valid`);
    if (Number.isNaN(price) || (price !== null && price < 0)) errors.push('list_price must be a positive number');
    if (Number.isNaN(pack as number) || v.pack_size < 1) errors.push('pack_size must be a whole number ≥ 1');
    if (!/^[A-Z]{3}$/.test(v.currency)) errors.push('currency must be a 3-letter code');
    if (!(PROVENANCE_TIERS as readonly string[]).includes(tier)) errors.push(`provenance_tier "${tier}" is not valid`);
    if (tier === 'verified_genuine') errors.push('verified_genuine can only be set by a recorded verification, not by an import');
    if (v.image_url && !/^https:\/\//.test(v.image_url)) errors.push('image_url must be an https link');
    if (v.image_url && !v.image_rights) errors.push('an image needs its rights/licence (image_rights)');
    if (v.supersedes_pn && v.supersedes_pn.toLowerCase() === v.oem_pn.toLowerCase()) errors.push('a part cannot supersede itself');
    v.source_record_id = str(r.source_record_id ?? r.source_id) || `nk:${v.sku.toLowerCase()}`;
    value = v;
  } else {
    const yf = int(r.year_from), yt = int(r.year_to);
    const v: FitmentRow = {
      part_ref: str(r.part_ref ?? r.oem_pn ?? r.sku), make: str(r.make), model: str(r.model), generation: opt(r.generation), market: opt(r.market),
      engine_code: opt(r.engine_code), year_from: yf, year_to: yt, serial_from: opt(r.serial_from), serial_to: opt(r.serial_to),
      fits: str(r.fits) === '' ? true : bool(r.fits), evidence: str(r.evidence ?? r.evidence_note),
    };
    if (!v.part_ref) errors.push('part_ref (part number or SKU) is required');
    if (!v.make || !v.model) errors.push('make and model are required');
    if (!v.evidence) errors.push('evidence is required: say where this fitment comes from (catalogue page, bulletin, supplier sheet)');
    if (Number.isNaN(yf) || Number.isNaN(yt)) errors.push('year_from / year_to must be years');
    if (yf && yt && yt < yf) errors.push('year_to is before year_from');
    value = v;
  }
  if (errors.length) return { row: rowNo, ok: false, errors };
  return { row: rowNo, ok: true, value, hash: contentHash(value) };
}

/** Stable hash of a normalised row (key order independent). */
export function contentHash(v: unknown): string {
  const stable = (x: unknown): unknown => Array.isArray(x) ? x.map(stable)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x as object).sort().map(k => [k, stable((x as Record<string, unknown>)[k])])) : x;
  return createHash('sha256').update(JSON.stringify(stable(v))).digest('hex').slice(0, 32);
}

/** Within one batch the same record twice is a mistake in the feed, not two records. */
export function findDuplicateKeys(kind: ImportKind, rows: RowResult[]): Map<string, number[]> {
  const seen = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.ok) continue;
    const v = r.value as any;
    const key = kind === 'fitment'
      ? [v.part_ref, v.make, v.model, v.generation, v.engine_code, v.year_from, v.year_to, v.serial_from, v.serial_to].map(x => str(x).toLowerCase()).join('|')
      : v.source_record_id;
    seen.set(key, [...(seen.get(key) ?? []), r.row]);
  }
  return new Map([...seen].filter(([, rows]) => rows.length > 1));
}
