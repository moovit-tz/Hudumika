/**
 * Field inventory and identifiable investigations.
 *
 * Inventory: every column of the in-scope tables gets a catalogue row with an
 * owner. Names that look personal or sensitive are classified that way on
 * sight (the restrictive direction is always safe); everything else starts
 * as 'unreviewed' — internal review — and is never commercial or exportable
 * until a data steward says so. Sync never loosens an existing decision.
 *
 * Investigations: a fixed set of record views per subject, read for one
 * tenant at a time inside a purpose-bound investigation. Any field the
 * catalogue does not classify as public/internal/confidential is masked
 * unless the caller holds data.unmask and asks for it; every read is logged.
 */
import { sql } from 'kysely';
import { dbPlatform } from '../../db/client.js';
import { SOURCES } from './sources.js';

const EXTRA_TABLES = ['tenants', 'users', 'customers', 'finance_job_cards', 'finance_vehicle_records', 'finance_loans', 'finance_loan_repayments', 'finance_insurance_policies',
  'inventory_items', 'inventory_stock_levels', 'inventory_movements', 'subscription_invoices'];

const SENSITIVE = /(password|token|secret|national_id|id_number|tax_id|social_security|health_insurance|bank_|account_no|mobile_money_number|salary|income|evidence|photo|signature|document|totp|smtp_config|wa_token)/i;
const PERSONAL = /(^name$|_name$|^holder|phone|email|address|contact|vin|registration|serial|identifier|plate|hull|guarantor|applicant|latitude|longitude|^lat$|^lng$|ip_address|birth|custodian|avatar)/i;
const MONEYISH = /(amount|price|premium|cost|rate|charge|total|balance|deposit|fee|commission|payable|settled|collected|remitted|refunded|instalment|interest|principal)/i;

const ownerOf = (table: string) => table.startsWith('gereji_') ? 'gereji' : table.startsWith('finance_') || table === 'subscription_invoices' ? 'finops'
  : table.startsWith('inventory_') ? 'inventory' : 'platform';

export function suggestClassification(column: string): { classification: 'personal' | 'sensitive' | 'unreviewed'; note: string } {
  if (SENSITIVE.test(column)) return { classification: 'sensitive', note: 'Classified sensitive on inventory (name pattern).' };
  if (PERSONAL.test(column)) return { classification: 'personal', note: 'Classified personal on inventory (name pattern).' };
  if (MONEYISH.test(column)) return { classification: 'unreviewed', note: 'Suggested: confidential (financial amount).' };
  if (/^id$|_id$|_at$|status|stage|kind|type|class|currency|created|updated/.test(column)) return { classification: 'unreviewed', note: 'Suggested: internal (key, status or timestamp).' };
  return { classification: 'unreviewed', note: 'Needs review.' };
}

export function inventoryTables(): string[] {
  const fromSources = new Set<string>();
  for (const s of Object.values(SOURCES)) {
    for (const m of s.measures) m.fields.forEach(f => fromSources.add(f.split('.')[0]));
    for (const d of s.dimensions) d.fields.forEach(f => fromSources.add(f.split('.')[0]));
  }
  for (const s of Object.values(SUBJECTS)) fromSources.add(s.table);
  return [...new Set([...fromSources, ...EXTRA_TABLES])].sort();
}

/** Add catalogue rows for every column not yet inventoried. Never changes an existing row. */
export async function syncFieldInventory(): Promise<{ tables: number; added: number }> {
  const tables = inventoryTables();
  const cols = (await sql<any>`select table_name, column_name, data_type from information_schema.columns
    where table_schema = 'public' and table_name = any(${tables}) order by table_name, ordinal_position`.execute(dbPlatform)).rows;
  let added = 0;
  for (const c of cols) {
    const s = suggestClassification(c.column_name);
    const r = await sql`insert into data_field_catalog (source_table, column_name, data_type, owner_app, classification, notes, authorized_uses)
      values (${c.table_name}, ${c.column_name}, ${c.data_type}, ${ownerOf(c.table_name)}, ${s.classification}, ${s.note},
        ${s.classification === 'unreviewed' ? ['operations'] : ['operations', 'investigation']})
      on conflict (source_table, column_name) do nothing`.execute(dbPlatform);
    added += Number(r.numAffectedRows ?? 0);
  }
  return { tables: tables.length, added };
}

// ── Investigation subjects ──────────────────────────────────────────────────
export interface Subject { key: string; label: string; table: string; columns: string[]; order: string }
export const SUBJECTS: Record<string, Subject> = {
  assets: { key: 'assets', label: 'Assets and vehicles', table: 'gereji_assets', columns: ['id', 'permanent_code', 'asset_class', 'make', 'model', 'model_year', 'registration_or_hull', 'serial_or_vin', 'custodian_name', 'status', 'current_meter', 'meter_type', 'created_at'], order: 'created_at' },
  customers: { key: 'customers', label: 'Customers', table: 'customers', columns: ['id', 'name', 'contact_name', 'email', 'phone', 'category', 'city', 'country', 'account_status', 'created_at'], order: 'created_at' },
  job_cards: { key: 'job_cards', label: 'Job cards', table: 'finance_job_cards', columns: ['id', 'status', 'priority', 'received_at', 'completed_at', 'delivered_at', 'reported_fault', 'actual_hours', 'insurance_company', 'insurance_policy_no', 'created_at'], order: 'created_at' },
  orders: { key: 'orders', label: 'Store orders', table: 'gereji_store_orders', columns: ['id', 'order_number', 'status', 'customer_name', 'customer_email', 'customer_phone', 'payment_method', 'payment_verification_status', 'created_at'], order: 'created_at' },
  hire: { key: 'hire', label: 'Hire contracts', table: 'gereji_hire_contracts', columns: ['id', 'contract_number', 'status', 'basis', 'rate', 'currency', 'agreed_start', 'agreed_end', 'out_at', 'returned_at', 'charge_total', 'created_at'], order: 'created_at' },
  policies: { key: 'policies', label: 'Insurance requests (as distributor)', table: 'gereji_ins_requests', columns: ['id', 'request_number', 'status', 'holder_name', 'holder_phone', 'holder_email', 'asset_class', 'asset_identifier', 'sum_insured', 'currency', 'cover_type', 'created_at'], order: 'created_at' },
  loans: { key: 'loans', label: 'Finance applications (as dealer)', table: 'gereji_finance_applications', columns: ['id', 'application_number', 'status', 'applicant_name', 'applicant_phone', 'vehicle_identifier', 'asset_class', 'requested_amount', 'currency', 'created_at'], order: 'created_at' },
  loan_repayments: { key: 'loan_repayments', label: 'Loan repayments', table: 'finance_loan_repayments', columns: ['id', 'loan_id', 'amount', 'payment_date', 'payment_method', 'reference', 'reversed_at', 'created_at'], order: 'created_at' },
};
/** Column holding the owning tenant, per table. */
const TENANT_COL: Record<string, string> = { gereji_ins_requests: 'origin_tenant_id', gereji_finance_applications: 'origin_tenant_id' };

export function mask(v: unknown): unknown {
  if (v == null) return v;
  const s = String(v);
  if (s.includes('@')) { const [u, d] = s.split('@'); return `${u.slice(0, 1)}•••@${d}`; }
  if (s.length <= 2) return '••';
  if (s.length <= 6) return `${s[0]}${'•'.repeat(s.length - 1)}`;
  return `${s.slice(0, 2)}${'•'.repeat(Math.max(3, s.length - 4))}${s.slice(-2)}`;
}

/** Read one subject for one tenant, masking unless asked and permitted. */
export async function readSubject(subjectKey: string, tenantId: string, o: { unmask: boolean; limit: number; q?: string }) {
  const s = SUBJECTS[subjectKey];
  if (!s) throw new Error(`Unknown subject ${subjectKey}`);
  const cat = (await sql<any>`select column_name, classification from data_field_catalog where source_table = ${s.table}`.execute(dbPlatform)).rows;
  const cls = new Map(cat.map(c => [c.column_name, c.classification]));
  // Anything not affirmatively classified non-personal is masked.
  const masked = s.columns.filter(c => !['public', 'internal', 'confidential'].includes(cls.get(c) ?? 'unreviewed') && c !== 'id');
  const tcol = TENANT_COL[s.table] ?? 'tenant_id';
  const q = o.q?.trim();
  const searchable = s.columns.filter(c => /number|code|name/.test(c));
  const search = !q ? sql`` : searchable.length
    ? sql`and (id::text = ${q} or ${sql.join(searchable.map(c => sql`${sql.ref(c)}::text ilike ${'%' + q + '%'}`), sql` or `)})`
    : sql`and id::text = ${q}`;
  const rows = (await sql<any>`select ${sql.join(s.columns.map(c => sql.ref(c)))} from ${sql.table(s.table)}
    where ${sql.ref(tcol)} = ${tenantId} ${search}
    order by ${sql.ref(s.order)} desc limit ${o.limit}`.execute(dbPlatform)).rows;
  const out = rows.map(r => Object.fromEntries(s.columns.map(c => [c, !o.unmask && masked.includes(c) ? mask(r[c]) : r[c]])));
  return { subject: s.key, label: s.label, columns: s.columns, masked_fields: o.unmask ? [] : masked, maskable_fields: masked, rows: out };
}
