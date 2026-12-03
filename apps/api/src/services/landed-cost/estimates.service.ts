/**
 * FinOps ▸ Landed cost — estimates and the documents built from them.
 *
 * Both entry points use this file: the routes (finops-landed-cost.routes.ts,
 * the manual page) and the agent tools (agent-registry.ts). So a draft the
 * agent creates is the same record, with the same checks, as one typed in by
 * hand.
 *
 * An estimate is never edited in place. A change is a new version under the
 * same root, and the old version is marked superseded. Every query runs in
 * withTenant with an explicit tenant_id.
 */
import { z } from 'zod';
import type { Transaction } from 'kysely';
import { withTenant, type Database } from '../../db/client.js';
import { getHsCode, getUsdToTzs } from '../customs.service.js';
import { quotationService } from '../quotation.service.js';
import { calculate, dutySensitivity, type LcEngineInput, type LcRateItem, type LcResult, type LcMode } from './engine.js';
import { runDocumentChecks, type DocumentFacts, type CheckResult } from './checks.js';
import { defaultTaxSettings } from './settings.js';
import { SEED_CARDS } from './seed.js';

type Trx = Transaction<Database>;

// ── Input ──────────────────────────────────────────────────────────────────

const num = z.coerce.number();
export const estimateInputSchema = z.object({
  title: z.string().trim().max(200).optional(),
  customer_id: z.string().uuid().nullable().optional(),
  client_name: z.string().trim().max(300).optional(),
  consignee_name: z.string().trim().max(300).optional(),
  consignee_tin: z.string().trim().max(40).optional(),
  incoterm: z.string().trim().max(8).optional(),
  origin: z.string().trim().max(200).optional(),
  destination: z.string().trim().max(200).optional(),
  transport_doc_no: z.string().trim().max(60).optional(),
  declaration_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  mode: z.enum(['FCL', 'LCL', 'AIR', 'COURIER']),
  shipment: z.object({
    containers: z.array(z.object({ size: z.enum(['20ft', '40ft']), count: z.coerce.number().int().min(0).max(500) })).optional(),
    bills: z.coerce.number().int().min(1).max(50).optional(),
    awbs: z.coerce.number().int().min(1).max(50).optional(),
    cbm: num.min(0).nullable().optional(),
    gross_kg: num.min(0).nullable().optional(),
    chargeable_kg: num.min(0).nullable().optional(),
    packages: z.array(z.object({ count: num.min(0), gross_kg: num.min(0), l_cm: num.min(0), w_cm: num.min(0), h_cm: num.min(0) })).max(500).optional(),
    invoice_currency: z.string().trim().max(3).optional(),
    invoice_to_usd: num.positive().optional(),
    freight: z.object({ basis: z.enum(['none', 'amount', 'per_kg', 'per_container']), amount: num.min(0).optional(), rate: num.min(0).optional() }).default({ basis: 'none' }),
    insurance: z.object({ basis: z.enum(['none', 'amount', 'pct_of_fob', 'pct_of_cfr']), amount: num.min(0).optional(), rate: num.min(0).optional() }).default({ basis: 'none' }),
    dg: z.boolean().optional(),
  }).default({ freight: { basis: 'none' }, insurance: { basis: 'none' } }),
  items: z.array(z.object({
    description: z.string().trim().min(1).max(500),
    hs_code: z.string().trim().min(4).max(20),
    qty: num.positive(),
    unit_price: num.min(0),
    /** Percent. Left out → the tariff table's rate, marked unconfirmed. */
    duty_rate: num.min(0).max(100).optional(),
    duty_rate_status: z.enum(['confirmed', 'unconfirmed']).optional(),
    excise_rate: num.min(0).max(100).optional(),
    origin_certificate: z.boolean().optional(),
  })).min(1).max(400),
  tax: z.object({
    rdl_rate: num.min(0).max(100).optional(),
    cpf_rate: num.min(0).max(100).optional(),
    cpf_basis: z.enum(['FOB', 'CIF']).optional(),
    vat_rate: num.min(0).max(100).optional(),
    vat_base_includes_cpf: z.boolean().optional(),
    charges_vat_rate: num.min(0).max(100).optional(),
    tbs_penalty: z.boolean().optional(),
    tbs_penalty_rate: num.min(0).max(100).optional(),
  }).optional(),
  switches: z.object({
    include: z.record(z.string(), z.boolean()).optional(),
    overrides: z.record(z.string(), z.object({ rate: num.min(0).optional(), rate_40ft: num.min(0).optional(), vat_applies: z.boolean().optional() })).optional(),
  }).optional(),
  fx_rate: num.positive().optional(),
  fx_source: z.string().trim().max(200).optional(),
  document_facts: z.object({
    invoice_consignee: z.string().max(300).nullable().optional(),
    invoice_consignee_tin: z.string().max(40).nullable().optional(),
    transport_doc_consignee: z.string().max(300).nullable().optional(),
    transport_doc_consignee_tin: z.string().max(40).nullable().optional(),
    supplier_name: z.string().max(300).nullable().optional(),
    payee_bank_account_name: z.string().max(300).nullable().optional(),
    supplier_invoice_type: z.enum(['commercial', 'proforma']).nullable().optional(),
    supplier_invoice_valid_until: z.string().max(10).nullable().optional(),
    invoice_includes_freight: z.boolean().nullable().optional(),
    weight_is_estimate: z.boolean().nullable().optional(),
  }).optional(),
  confidential: z.boolean().optional(),
  notes: z.string().max(5000).optional(),
});
export type EstimateInput = z.infer<typeof estimateInputSchema>;

export class LandedCostError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const n = (v: unknown) => (v == null ? 0 : Number(v));
const json = <T>(v: unknown, fallback: T): T => {
  if (v == null) return fallback;
  if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return fallback; } }
  return v as T;
};

// ── Rate cards ─────────────────────────────────────────────────────────────

/** Gives a tenant the starting cards the first time it uses landed cost. */
export async function ensureRateCards(trx: Trx, tenantId: string, userId: string | null): Promise<void> {
  const any = await trx.selectFrom('lc_rate_cards').select('id').where('tenant_id', '=', tenantId).limit(1).executeTakeFirst();
  if (any) return;
  for (const card of SEED_CARDS) {
    const row = await trx.insertInto('lc_rate_cards').values({
      tenant_id: tenantId, provider_kind: card.provider_kind, provider_name: card.provider_name,
      effective_from: card.effective_from, source_document: card.source_document, currency: card.currency,
      billing_fx_rate: card.billing_fx_rate, created_by: userId,
    }).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('lc_rate_card_items').values(card.items.map((it, i) => ({
      tenant_id: tenantId, rate_card_id: row.id, code: it.code, label: it.label, charge_group: it.group,
      unit: it.unit, pct_basis: it.pct_basis ?? null, rate: it.rate, rate_40ft: it.rate_40ft ?? null,
      currency: it.currency, minimum: it.minimum ?? null, vat_applies: it.vat_applies, modes: it.modes,
      dg_only: !!it.dg_only, include: it.include, confidence: it.confidence, source: it.source,
      assumption_note: it.assumption ?? null, sort_order: i,
    }))).execute();
  }
}

export interface ActiveCards { items: LcRateItem[]; cards: { id: string; provider_name: string; provider_kind: string; effective_from: string; version: number }[] }

/** The active version of each provider's card, as engine rate items. */
export async function loadActiveRateItems(trx: Trx, tenantId: string): Promise<ActiveCards> {
  const cards = await trx.selectFrom('lc_rate_cards')
    .select(['id', 'provider_kind', 'provider_name', 'version', 'effective_from', 'billing_fx_rate'])
    .where('tenant_id', '=', tenantId).where('status', '=', 'active')
    .orderBy('provider_kind').orderBy('version', 'desc').execute();
  // Newest active version per provider wins.
  const seen = new Set<string>();
  const latest = cards.filter(c => { const k = `${c.provider_kind}|${c.provider_name}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (latest.length === 0) return { items: [], cards: [] };
  const rows = await trx.selectFrom('lc_rate_card_items').selectAll()
    .where('tenant_id', '=', tenantId).where('rate_card_id', 'in', latest.map(c => c.id))
    .orderBy('rate_card_id').orderBy('sort_order').execute();
  const cardById = new Map(latest.map(c => [c.id, c]));
  const items: LcRateItem[] = rows.map(r => {
    const card = cardById.get(r.rate_card_id)!;
    return {
      code: r.code, label: r.label, group: r.charge_group, unit: r.unit, pct_basis: r.pct_basis,
      rate: n(r.rate), rate_40ft: r.rate_40ft == null ? null : n(r.rate_40ft), currency: r.currency,
      billing_fx: card.provider_kind === 'SWISSPORT' && card.billing_fx_rate ? n(card.billing_fx_rate) : null,
      minimum: r.minimum == null ? null : n(r.minimum), vat_applies: r.vat_applies, modes: r.modes as LcMode[],
      dg_only: r.dg_only, include: r.include, confidence: r.confidence, source: r.source ?? card.provider_name,
      assumption: r.assumption_note, provider: card.provider_name,
    };
  });
  return {
    items,
    cards: latest.map(c => ({ id: c.id, provider_name: c.provider_name, provider_kind: c.provider_kind, effective_from: String(c.effective_from).slice(0, 10), version: c.version })),
  };
}

// ── Calculation ────────────────────────────────────────────────────────────

export interface Computed {
  input: LcEngineInput;
  result: LcResult;
  sensitivity: ReturnType<typeof dutySensitivity>;
  checks: CheckResult[];
  fxSource: string;
  taxRuleSet: string;
}

/** Fills tariff duty rates, tax settings and FX, then runs the engine and the checks. */
export async function computeEstimate(trx: Trx, tenantId: string, body: EstimateInput, rateItems?: LcRateItem[], cards?: ActiveCards['cards']): Promise<Computed> {
  const active = rateItems ? { items: rateItems, cards: cards ?? [] } : await loadActiveRateItems(trx, tenantId);
  const codes = [...new Set(body.items.map(i => i.hs_code.trim()))];
  const hs = new Map<string, any>();
  for (const c of codes) hs.set(c, await getHsCode(c).catch(() => null));

  const defaults = defaultTaxSettings(body.declaration_date ?? null);
  const tax = { ...defaults, ...(body.tax ?? {}) };
  const fx = body.fx_rate ?? await getUsdToTzs();
  const fxSource = body.fx_rate ? (body.fx_source || 'Entered on the estimate') : 'Live market rate (open.er-api.com) — replace with the TRA rate on assessment day';

  const input: LcEngineInput = {
    fx: { tzs_per_usd: fx },
    shipment: { ...body.shipment, mode: body.mode, declaration_date: body.declaration_date ?? null },
    items: body.items.map(it => {
      const entry = hs.get(it.hs_code.trim());
      const tariffRate = entry ? Number(entry.import_duty_rate) : 25;
      return {
        description: it.description, hs_code: it.hs_code.trim(), qty: it.qty, unit_price: it.unit_price,
        duty_rate: it.duty_rate ?? tariffRate,
        // A rate only counts as confirmed when someone says so; the tariff
        // table's figure is still an estimate until TANCIS assesses it.
        duty_rate_status: it.duty_rate_status ?? 'unconfirmed',
        excise_rate: it.excise_rate ?? (entry ? Number(entry.excise_rate) : 0),
        origin_certificate: !!it.origin_certificate,
      };
    }),
    rateItems: active.items,
    tax,
    switches: body.switches ?? {},
  };
  const result = calculate(input);
  const sensitivity = dutySensitivity(input);
  const pvoc = new Map([...hs.entries()].map(([k, v]) => [k, !!v?.pvoc_required]));
  const checks = runDocumentChecks({ input, result, facts: (body.document_facts ?? {}) as DocumentFacts, incoterm: body.incoterm, pvoc, cards: active.cards });
  return { input, result, sensitivity, checks, fxSource, taxRuleSet: `${defaults.rule_set_id} — ${defaults.rule_set_source}` };
}

export async function previewEstimate(tenantId: string, userId: string | null, body: EstimateInput) {
  return withTenant(tenantId, async trx => {
    await ensureRateCards(trx, tenantId, userId);
    const c = await computeEstimate(trx, tenantId, body);
    return { lines: c.result.lines, items: c.result.items, totals: c.result.totals, warnings: c.result.warnings, sensitivity: c.sensitivity, checks: c.checks, fx_rate: c.input.fx.tzs_per_usd, fx_source: c.fxSource, tax_settings: c.input.tax, tax_rule_set: c.taxRuleSet };
  });
}

// ── Save ───────────────────────────────────────────────────────────────────

async function nextNumber(trx: Trx, tenantId: string, table: 'lc_estimates' | 'lc_proformas', prefix: 'LC' | 'PF'): Promise<string> {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-%`;
  const col = table === 'lc_estimates' ? 'estimate_number' : 'proforma_number';
  const row = await (trx.selectFrom(table as any) as any)
    .select((eb: any) => eb.fn.max(col).as('max'))
    .where('tenant_id', '=', tenantId).where(col, 'like', like).executeTakeFirst();
  const last = row?.max ? Number(String(row.max).split('-')[2]) : 0;
  return `${prefix}-${year}-${String(last + 1).padStart(4, '0')}`;
}

export async function createEstimate(tenantId: string, userId: string, body: EstimateInput, opts: { via?: 'manual' | 'agent'; reviseOf?: string } = {}) {
  return withTenant(tenantId, async trx => {
    await ensureRateCards(trx, tenantId, userId);
    let number: string;
    let rootId: string | null = null;
    let version = 1;
    if (opts.reviseOf) {
      const prev = await trx.selectFrom('lc_estimates').select(['id', 'estimate_number', 'root_id', 'version', 'status'])
        .where('tenant_id', '=', tenantId).where('id', '=', opts.reviseOf).executeTakeFirst();
      if (!prev) throw new LandedCostError(404, 'Estimate not found.');
      if (prev.status === 'invoiced') throw new LandedCostError(409, 'This estimate is already invoiced. Raise a credit note instead of revising it.');
      rootId = prev.root_id ?? prev.id;
      const top = await trx.selectFrom('lc_estimates').select(eb => eb.fn.max('version').as('v'))
        .where('tenant_id', '=', tenantId).where('root_id', '=', rootId).executeTakeFirst();
      version = Math.max(prev.version, Number(top?.v ?? 0)) + 1;
      number = prev.estimate_number;
      await trx.updateTable('lc_estimates').set({ status: 'superseded', updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('root_id', '=', rootId).where('status', '!=', 'superseded').execute();
    } else {
      number = await nextNumber(trx, tenantId, 'lc_estimates', 'LC');
    }

    let clientName = body.client_name ?? null;
    if (body.customer_id) {
      const c = await trx.selectFrom('customers').select(['id', 'name']).where('tenant_id', '=', tenantId).where('id', '=', body.customer_id).executeTakeFirst();
      if (!c) throw new LandedCostError(400, 'That customer is not in this workspace.');
      clientName = clientName || c.name;
    }

    const c = await computeEstimate(trx, tenantId, body);
    const row = await trx.insertInto('lc_estimates').values({
      tenant_id: tenantId, estimate_number: number, root_id: rootId, version,
      title: body.title || `${clientName ?? 'Client'} — ${body.mode} ${body.items[0]?.description ?? ''}`.slice(0, 200),
      customer_id: body.customer_id ?? null, client_name: clientName,
      consignee_name: body.consignee_name ?? null, consignee_tin: body.consignee_tin ?? null,
      mode: body.mode, incoterm: body.incoterm ?? null, origin: body.origin ?? null, destination: body.destination ?? null,
      transport_doc_no: body.transport_doc_no ?? null, declaration_date: body.declaration_date ?? null,
      shipment: JSON.stringify(body.shipment), tax_settings: JSON.stringify(c.input.tax), switches: JSON.stringify(body.switches ?? {}),
      fx_rate: c.input.fx.tzs_per_usd, fx_source: c.fxSource,
      rate_snapshot: JSON.stringify(c.input.rateItems), document_facts: JSON.stringify(body.document_facts ?? {}),
      totals: JSON.stringify({ ...c.result.totals, sensitivity: c.sensitivity, tax_rule_set: c.taxRuleSet }),
      warnings: JSON.stringify(c.result.warnings),
      landed_cost_usd: Math.round(c.result.totals.landed_cost_usd * 100) / 100,
      confidential: !!body.confidential, created_via: opts.via ?? 'manual', notes: body.notes ?? null, created_by: userId,
    }).returning('id').executeTakeFirstOrThrow();
    if (!rootId) await trx.updateTable('lc_estimates').set({ root_id: row.id }).where('tenant_id', '=', tenantId).where('id', '=', row.id).execute();

    await trx.insertInto('lc_estimate_items').values(c.input.items.map((it, i) => ({
      tenant_id: tenantId, estimate_id: row.id, line_no: i + 1, description: it.description, hs_code: it.hs_code,
      qty: it.qty, unit_price: it.unit_price, duty_rate: it.duty_rate, duty_rate_status: it.duty_rate_status,
      excise_rate: it.excise_rate ?? 0, origin_certificate: !!it.origin_certificate, result: JSON.stringify(c.result.items[i] ?? {}),
    }))).execute();
    await trx.insertInto('lc_estimate_lines').values(c.result.lines.map((l, i) => ({
      tenant_id: tenantId, estimate_id: row.id, sort_order: i, charge_group: l.group, code: l.code, label: l.label,
      basis: l.basis, qty: l.qty, rate: l.rate, amount_usd: l.amount_usd, amount_tzs: l.amount_tzs, vat_applies: l.vat_applies,
      line_class: l.line_class, source: l.source, confidence: l.confidence, assumption_note: l.assumption ?? null, overridden: !!l.overridden,
    }))).execute();
    if (c.checks.length) {
      await trx.insertInto('lc_document_checks').values(c.checks.map(ch => ({
        tenant_id: tenantId, estimate_id: row.id, code: ch.code, severity: ch.severity, message: ch.message, field: ch.field ?? null,
      }))).execute();
    }
    return { id: row.id, estimate_number: number, version };
  });
}

// ── Read ───────────────────────────────────────────────────────────────────

const RESTRICTED_ROLES = new Set(['SALES']);

export async function getEstimate(tenantId: string, id: string, viewerRole?: string) {
  return withTenant(tenantId, async trx => {
    const e = await trx.selectFrom('lc_estimates').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
    if (!e) return null;
    if (e.confidential && viewerRole && RESTRICTED_ROLES.has(viewerRole)) return null;
    const [items, lines, checks, versions] = await Promise.all([
      trx.selectFrom('lc_estimate_items').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).orderBy('line_no').execute(),
      trx.selectFrom('lc_estimate_lines').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).orderBy('sort_order').execute(),
      trx.selectFrom('lc_document_checks').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute(),
      trx.selectFrom('lc_estimates').select(['id', 'version', 'status', 'landed_cost_usd', 'created_at', 'created_via'])
        .where('tenant_id', '=', tenantId).where('root_id', '=', e.root_id ?? e.id).orderBy('version', 'desc').execute(),
    ]);
    // An advance is paid against the shipment, not one version of its
    // estimate: a proforma raised on v1 still counts once v2 is invoiced.
    const proformas = await trx.selectFrom('lc_proformas').selectAll().where('tenant_id', '=', tenantId)
      .where('estimate_id', 'in', versions.length ? versions.map(v => v.id) : [id]).orderBy('created_at', 'desc').execute();
    const quotation = e.quotation_id ? await trx.selectFrom('quotations').select(['id', 'quote_number', 'status', 'total_amount', 'currency'])
      .where('tenant_id', '=', tenantId).where('id', '=', e.quotation_id).executeTakeFirst() : null;
    const invoice = e.invoice_id ? await trx.selectFrom('sales_invoices').select(['id', 'invoice_number', 'status', 'currency'])
      .where('tenant_id', '=', tenantId).where('id', '=', e.invoice_id).executeTakeFirst() : null;
    const creator = e.created_by ? await trx.selectFrom('users').select(['id', 'name', 'avatar_url']).where('tenant_id', '=', tenantId).where('id', '=', e.created_by).executeTakeFirst() : null;
    return {
      ...e,
      landed_cost_usd: n(e.landed_cost_usd), fx_rate: n(e.fx_rate),
      shipment: json(e.shipment, {}), tax_settings: json(e.tax_settings, {}), switches: json(e.switches, {}),
      document_facts: json(e.document_facts, {}), totals: json<any>(e.totals, {}), warnings: json<string[]>(e.warnings, []),
      rate_snapshot: undefined,
      items: items.map(i => ({ ...i, qty: n(i.qty), unit_price: n(i.unit_price), duty_rate: n(i.duty_rate), excise_rate: n(i.excise_rate), result: json(i.result, {}) })),
      lines: lines.map(l => ({ ...l, qty: n(l.qty), rate: n(l.rate), amount_usd: n(l.amount_usd), amount_tzs: n(l.amount_tzs), actual_amount_usd: l.actual_amount_usd == null ? null : n(l.actual_amount_usd) })),
      checks,
      proformas: proformas.map(p => ({ ...p, lines: json(p.lines, []), advance_requested: n(p.advance_requested), advance_received: n(p.advance_received), disbursements_total: n(p.disbursements_total), agent_fees_total: n(p.agent_fees_total), agent_vat_total: n(p.agent_vat_total), deposits_total: n(p.deposits_total) })),
      versions: versions.map(v => ({ ...v, landed_cost_usd: n(v.landed_cost_usd) })),
      quotation: quotation ?? null, invoice: invoice ?? null, creator: creator ?? null,
    };
  });
}
export type EstimateDetail = NonNullable<Awaited<ReturnType<typeof getEstimate>>>;

export async function listEstimates(tenantId: string, opts: { status?: string; search?: string; viewerRole?: string; limit?: number } = {}) {
  return withTenant(tenantId, async trx => {
    let q = trx.selectFrom('lc_estimates as e')
      .leftJoin('customers as c', join => join.onRef('c.id', '=', 'e.customer_id').on('c.tenant_id', '=', tenantId))
      .select(['e.id', 'e.estimate_number', 'e.version', 'e.status', 'e.title', 'e.client_name', 'e.customer_id', 'e.mode',
        'e.landed_cost_usd', 'e.created_via', 'e.confidential', 'e.created_at', 'e.quotation_id', 'e.invoice_id', 'c.logo_url as customer_logo_url'])
      .where('e.tenant_id', '=', tenantId)
      .where('e.status', '!=', 'superseded');
    if (opts.status) q = q.where('e.status', '=', opts.status as any);
    if (opts.viewerRole && RESTRICTED_ROLES.has(opts.viewerRole)) q = q.where('e.confidential', '=', false);
    if (opts.search) {
      const s = `%${opts.search}%`;
      q = q.where(eb => eb.or([eb('e.estimate_number', 'ilike', s), eb('e.client_name', 'ilike', s), eb('e.title', 'ilike', s)]));
    }
    const rows = await q.orderBy('e.created_at', 'desc').limit(opts.limit ?? 200).execute();
    return rows.map(r => ({ ...r, landed_cost_usd: n(r.landed_cost_usd) }));
  });
}

// ── Checks and actuals ─────────────────────────────────────────────────────

export async function resolveCheck(tenantId: string, userId: string, estimateId: string, checkId: string, resolution: string) {
  return withTenant(tenantId, async trx => {
    const r = await trx.updateTable('lc_document_checks')
      .set({ resolved: true, resolution, resolved_by: userId, resolved_at: new Date() })
      .where('tenant_id', '=', tenantId).where('estimate_id', '=', estimateId).where('id', '=', checkId)
      .where('code', '!=', 'DUTY_UNCONFIRMED') // only a confirmed rate on a revised estimate clears this one
      .returning('id').executeTakeFirst();
    return !!r;
  });
}

/** What the providers and TRA actually billed, line by line. */
export async function recordActuals(tenantId: string, userId: string, estimateId: string, actuals: { line_id: string; amount_usd: number; reference: string }[]) {
  return withTenant(tenantId, async trx => {
    const e = await trx.selectFrom('lc_estimates').select(['id', 'status']).where('tenant_id', '=', tenantId).where('id', '=', estimateId).executeTakeFirst();
    if (!e) throw new LandedCostError(404, 'Estimate not found.');
    if (e.status === 'invoiced' || e.status === 'superseded') throw new LandedCostError(409, `This estimate is ${e.status}; actuals can't change now.`);
    let updated = 0;
    for (const a of actuals) {
      const r = await trx.updateTable('lc_estimate_lines')
        .set({ actual_amount_usd: a.amount_usd, actual_reference: a.reference, actual_recorded_by: userId, actual_recorded_at: new Date() })
        .where('tenant_id', '=', tenantId).where('estimate_id', '=', estimateId).where('id', '=', a.line_id)
        .where('line_class', 'in', ['statutory', 'third_party'])
        .returning('id').executeTakeFirst();
      if (r) updated++;
    }
    return { updated };
  });
}

// ── Documents ──────────────────────────────────────────────────────────────

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Lines grouped the way the client's documents show them. */
export function documentLines(e: EstimateDetail, opts: { useActuals?: boolean } = {}) {
  const disb = e.lines.filter(l => l.line_class === 'statutory' || l.line_class === 'third_party');
  const agent = e.lines.filter(l => l.line_class === 'agent_revenue' && !l.code.endsWith('_VAT'));
  const deposits = e.lines.filter(l => l.line_class === 'deposit');
  const amt = (l: (typeof e.lines)[number]) => opts.useActuals && l.actual_amount_usd != null ? l.actual_amount_usd : l.amount_usd;
  const agentVatRate = n((e.tax_settings as any).charges_vat_rate ?? 18);
  const disbursements = disb.map(l => ({ id: l.id, code: l.code, group: l.charge_group, label: l.label, reference: l.actual_reference, amount_usd: round2(amt(l)), estimate_usd: round2(l.amount_usd) }));
  const fees = agent.map(l => ({ id: l.id, code: l.code, label: l.label, amount_usd: round2(l.amount_usd), vat_rate: l.vat_applies ? agentVatRate : 0 }));
  const disbursementsTotal = round2(disbursements.reduce((s, l) => s + l.amount_usd, 0));
  const feesTotal = round2(fees.reduce((s, l) => s + l.amount_usd, 0));
  const feesVat = round2(fees.reduce((s, l) => s + l.amount_usd * l.vat_rate / 100, 0));
  const depositsTotal = round2(deposits.reduce((s, l) => s + l.amount_usd, 0));
  return { disbursements, fees, deposits: deposits.map(l => ({ id: l.id, label: l.label, amount_usd: round2(l.amount_usd) })), disbursementsTotal, feesTotal, feesVat, depositsTotal, agentVatRate };
}

export async function createQuotationFromEstimate(tenantId: string, userId: string, estimateId: string) {
  const e = await getEstimate(tenantId, estimateId);
  if (!e) throw new LandedCostError(404, 'Estimate not found.');
  if (e.status === 'superseded') throw new LandedCostError(409, 'This version has been superseded. Quote from the latest version.');
  if (!e.customer_id) throw new LandedCostError(400, 'Choose the customer on the estimate first — a quotation needs one.');
  if (e.quotation_id) throw new LandedCostError(409, 'This estimate already has a quotation.');
  const d = documentLines(e);
  const validFrom = new Date();
  const validUntil = new Date(validFrom); validUntil.setDate(validUntil.getDate() + 14);
  const quote = await quotationService.create(tenantId, userId, {
    customer_id: e.customer_id,
    title: `Landed cost ${e.estimate_number}${e.version > 1 ? ` v${e.version}` : ''} — ${e.title ?? ''}`.slice(0, 200),
    shipment_type: e.mode === 'AIR' || e.mode === 'COURIER' ? 'AIR' : e.mode === 'LCL' ? 'SEA_LCL' : 'SEA_FCL',
    goods_description: e.items.map(i => `${i.qty} × ${i.description}`).join('; ').slice(0, 1000),
    origin_city: e.origin ?? undefined, destination_city: e.destination ?? undefined,
    currency: 'USD',
    valid_from: validFrom.toISOString().slice(0, 10), valid_until: validUntil.toISOString().slice(0, 10),
    notes: [
      'All amounts in US dollars.',
      'Third-party charges (TRA, TPA, ICD, airport, shipping line) are passed through at cost against their receipts, without our VAT.',
      'Duty rates marked unconfirmed are estimates until TRA assesses the entry in TANCIS.',
      `This quotation is valid for 14 days. Built from landed cost estimate ${e.estimate_number}.`,
    ].join('\n'),
    lines: [
      // Categories are the Quotations page's own set: TRA taxes as DUTY,
      // third-party charges as HANDLING, our fees as CLEARANCE / TRANSPORT.
      ...d.disbursements.filter(l => l.amount_usd !== 0).map(l => ({ description: `${l.label} (at cost)`, category: l.group === 'TRA' ? 'DUTY' : 'HANDLING', quantity: 1, unit_price: l.amount_usd, tax_rate: 0, vendor: l.group })),
      ...d.fees.map(l => ({ description: l.label, category: l.code.startsWith('AG_TRANSPORT') ? 'TRANSPORT' : 'CLEARANCE', quantity: 1, unit_price: l.amount_usd, tax_rate: l.vat_rate })),
    ],
  });
  await withTenant(tenantId, async trx => {
    await trx.updateTable('quotations').set({ landed_cost_estimate_id: e.id }).where('tenant_id', '=', tenantId).where('id', '=', quote.id).execute();
    await trx.updateTable('lc_estimates').set({ quotation_id: quote.id, status: 'quoted', updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', e.id).execute();
  });
  return { id: quote.id, quote_number: quote.quote_number, total_amount: n(quote.total_amount), currency: quote.currency };
}

export async function createProforma(tenantId: string, userId: string, estimateId: string) {
  const e = await getEstimate(tenantId, estimateId);
  if (!e) throw new LandedCostError(404, 'Estimate not found.');
  if (e.status === 'superseded' || e.status === 'invoiced') throw new LandedCostError(409, `This estimate is ${e.status}.`);
  const d = documentLines(e);
  const advance = round2(d.disbursementsTotal + d.feesTotal + d.feesVat);
  return withTenant(tenantId, async trx => {
    const number = await nextNumber(trx, tenantId, 'lc_proformas', 'PF');
    const validUntil = new Date(); validUntil.setDate(validUntil.getDate() + 14);
    const row = await trx.insertInto('lc_proformas').values({
      tenant_id: tenantId, estimate_id: e.id, proforma_number: number, currency: 'USD',
      lines: JSON.stringify([...d.disbursements.map(l => ({ kind: 'disbursement', label: l.label, amount_usd: l.amount_usd })), ...d.fees.map(l => ({ kind: 'fee', label: l.label, amount_usd: l.amount_usd, vat_rate: l.vat_rate }))]),
      disbursements_total: d.disbursementsTotal, agent_fees_total: d.feesTotal, agent_vat_total: d.feesVat,
      deposits_total: d.depositsTotal, advance_requested: round2(advance + d.depositsTotal),
      valid_until: validUntil.toISOString().slice(0, 10), created_by: userId,
    }).returning(['id', 'proforma_number', 'advance_requested']).executeTakeFirstOrThrow();
    await trx.updateTable('lc_estimates').set({ status: 'proforma', updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', e.id).execute();
    return { id: row.id, proforma_number: row.proforma_number, advance_requested: n(row.advance_requested) };
  });
}

export async function recordAdvance(tenantId: string, proformaId: string, estimateId: string, body: { amount: number; received_at: string; reference: string }) {
  return withTenant(tenantId, async trx => {
    // The proforma may sit on an earlier version of this estimate.
    const e = await trx.selectFrom('lc_estimates').select(['id', 'root_id']).where('tenant_id', '=', tenantId).where('id', '=', estimateId).executeTakeFirst();
    if (!e) throw new LandedCostError(404, 'Estimate not found.');
    const versionIds = (await trx.selectFrom('lc_estimates').select('id').where('tenant_id', '=', tenantId).where('root_id', '=', e.root_id ?? e.id).execute()).map(v => v.id);
    const p = await trx.updateTable('lc_proformas')
      .set({ advance_received: body.amount, received_at: body.received_at, received_reference: body.reference, status: 'paid' })
      .where('tenant_id', '=', tenantId).where('id', '=', proformaId).where('estimate_id', 'in', versionIds.length ? versionIds : [estimateId])
      .where('status', '!=', 'cancelled')
      .returning(['id', 'advance_received']).executeTakeFirst();
    if (!p) throw new LandedCostError(404, 'Proforma not found.');
    return { id: p.id, advance_received: n(p.advance_received) };
  });
}

/**
 * Why a final invoice can't be raised yet, or null when it can: every duty
 * rate confirmed and every disbursement backed by its actual receipt.
 */
export function finalInvoiceBlockers(e: EstimateDetail): string[] {
  const out: string[] = [];
  const unconfirmed = e.items.filter(i => i.duty_rate_status !== 'confirmed');
  if (unconfirmed.length) out.push(`${unconfirmed.length} duty rate${unconfirmed.length === 1 ? ' is' : 's are'} still unconfirmed (${unconfirmed.map(i => i.hs_code).join(', ')}). Revise the estimate with the TANCIS rates.`);
  const missing = e.lines.filter(l => (l.line_class === 'statutory' || l.line_class === 'third_party') && Math.abs(l.amount_usd) > 0.005 && !l.actual_reference);
  if (missing.length) out.push(`${missing.length} disbursement${missing.length === 1 ? ' has' : 's have'} no actual receipt yet: ${missing.slice(0, 6).map(l => l.label).join(', ')}${missing.length > 6 ? '…' : ''}.`);
  if (!e.customer_id) out.push('Choose the customer on the estimate.');
  if (e.invoice_id) out.push('This estimate is already invoiced.');
  if (e.status === 'superseded') out.push('This version has been superseded.');
  return out;
}

/** The POST /v1/invoices body for the final invoice (sent through the real route). */
export async function finalInvoicePayload(tenantId: string, e: EstimateDetail) {
  const d = documentLines(e, { useActuals: true });
  const codes = await withTenant(tenantId, trx => trx.selectFrom('tax_codes').select(['id', 'kind', 'rate', 'is_default', 'applies_to'])
    .where('tenant_id', '=', tenantId).where('status', '=', 'active').where('applies_to', 'in', ['SALES', 'BOTH']).execute());
  const outOfScope = codes.find(c => c.kind === 'OUT_OF_SCOPE')?.id ?? null;
  const standard = codes.find(c => c.kind === 'STANDARD' && c.is_default)?.id ?? codes.find(c => c.kind === 'STANDARD' && Number(c.rate) === d.agentVatRate)?.id ?? null;
  const advance = e.proformas.reduce((s, p) => s + p.advance_received, 0);
  const items = [
    ...d.disbursements.filter(l => l.amount_usd !== 0).map((l, i) => ({
      name: `${l.label} (disbursement at cost)`, description: l.reference ? `Ref: ${l.reference}` : undefined,
      unit: 'item', qty: 1, rate: l.amount_usd, tax_pct: 0, line_group: 'disbursement', currency: 'USD', sort_order: i,
      ...(outOfScope ? { tax_code_id: outOfScope } : {}),
    })),
    ...d.fees.map((l, i) => ({
      name: l.label, unit: 'item', qty: 1, rate: l.amount_usd, tax_pct: l.vat_rate, line_group: 'agency', currency: 'USD', sort_order: 1000 + i,
      ...(l.vat_rate > 0 && standard ? { tax_code_id: standard } : {}),
    })),
  ];
  const variance = round2(d.disbursements.reduce((s, l) => s + (l.amount_usd - l.estimate_usd), 0));
  return {
    customer_id: e.customer_id, client_name: e.client_name ?? undefined, currency: 'USD', exchange_rate: e.fx_rate,
    mode: e.mode === 'AIR' || e.mode === 'COURIER' ? 'AIR' : 'SEA', bl_number: e.transport_doc_no ?? null,
    origin: e.origin ?? null, destination: e.destination ?? null, status: 'Draft',
    ref_code: e.estimate_number,
    notes: [
      `Landed cost ${e.estimate_number}${e.version > 1 ? ` v${e.version}` : ''}. Disbursements are passed through at cost against the receipts referenced on each line.`,
      variance !== 0 ? `Disbursements differ from the estimate by USD ${variance.toFixed(2)}.` : 'Disbursements match the estimate.',
      advance > 0 ? `Less advance received: USD ${advance.toFixed(2)} (record it as a payment against this invoice).` : '',
    ].filter(Boolean).join('\n'),
    items,
  };
}

export async function linkInvoice(tenantId: string, estimateId: string, invoiceId: string) {
  await withTenant(tenantId, async trx => {
    await trx.updateTable('sales_invoices').set({ landed_cost_estimate_id: estimateId }).where('tenant_id', '=', tenantId).where('id', '=', invoiceId).execute();
    await trx.updateTable('lc_estimates').set({ invoice_id: invoiceId, status: 'invoiced', updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', estimateId).execute();
  });
}

/** Rebuilds an estimate's input from its saved record (for a revision). */
export function inputFromEstimate(e: EstimateDetail): EstimateInput {
  return {
    title: e.title ?? undefined, customer_id: e.customer_id, client_name: e.client_name ?? undefined,
    consignee_name: e.consignee_name ?? undefined, consignee_tin: e.consignee_tin ?? undefined,
    incoterm: e.incoterm ?? undefined, origin: e.origin ?? undefined, destination: e.destination ?? undefined,
    transport_doc_no: e.transport_doc_no ?? undefined, declaration_date: e.declaration_date ?? null,
    mode: e.mode, shipment: e.shipment as any, tax: e.tax_settings as any, switches: e.switches as any,
    fx_rate: e.fx_rate, fx_source: e.fx_source ?? undefined, document_facts: e.document_facts as any,
    confidential: e.confidential, notes: e.notes ?? undefined,
    items: e.items.map(i => ({ description: i.description, hs_code: i.hs_code, qty: i.qty, unit_price: i.unit_price, duty_rate: i.duty_rate, duty_rate_status: i.duty_rate_status, excise_rate: i.excise_rate, origin_certificate: i.origin_certificate })),
  };
}
