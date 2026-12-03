/**
 * Hudu agent tools for FinOps ▸ Landed cost — the chat path to the same
 * estimates, checks and documents as the manual page (estimates.service.ts).
 *
 * Risk and approval, following agent-registry.ts's conventions:
 *   - estimate / revise / read: a draft is harmless and fully reversible → low, never.
 *   - quotation / proforma: real documents, still drafts → medium, policy.
 *   - final invoice: a Draft sales invoice → high, policy.
 *   - issue and send: issues the document (an invoice posts to the ledger)
 *     and emails the client → high, ALWAYS — it never runs without a person
 *     approving that exact call.
 *
 * Outputs are compact on purpose: the model gets totals, the per-section
 * figures, what is unconfirmed and the checks, never the full line dump.
 */
import { z } from 'zod';
import { zodToJsonSchema } from '../../lib/zod-json-schema.js';
import { withTenant } from '../../db/client.js';
import type { AgentToolWrapper } from '../agent-registry.js';
import {
  estimateInputSchema, createEstimate, getEstimate, inputFromEstimate, createQuotationFromEstimate, createProforma,
  finalInvoiceBlockers, loadActiveRateItems, ensureRateCards, LandedCostError, type EstimateDetail,
} from './estimates.service.js';
import { createFinalInvoice, issueAndSend } from './documents.service.js';
import { BridgeError } from './app-bridge.js';

const r2 = (x: number) => Math.round(x * 100) / 100;

/** What the model sees about an estimate. */
export function summariseEstimate(e: EstimateDetail) {
  const t = e.totals as any;
  const sections = Object.fromEntries(Object.entries(t.sections ?? {}).filter(([, v]) => Number(v) !== 0).map(([k, v]) => [k, r2(Number(v))]));
  return {
    id: e.id, number: e.estimate_number, version: e.version, status: e.status, client: e.client_name, mode: e.mode,
    link: `/finance/landed-cost/${e.id}`,
    fx_tzs_per_usd: e.fx_rate, fx_source: e.fx_source,
    usd: {
      fob: r2(t.fob_usd), freight: r2(t.freight_usd), insurance: r2(t.insurance_usd), cif: r2(t.cif_usd),
      sections, landed_cost: r2(t.landed_cost_usd), paid_to_agent: r2(t.paid_to_agent_usd),
      cash_upfront: r2(t.cash_upfront_usd), uplift_on_fob_pct: r2(Number(t.uplift_on_fob) * 100),
    },
    landed_cost_tzs: Math.round(Number(t.landed_cost_tzs)),
    per_line: e.items.map(i => ({ description: i.description, hs: i.hs_code, qty: i.qty, duty_pct: i.duty_rate, duty_rate_status: i.duty_rate_status, landed_per_unit_usd: r2(Number((i.result as any)?.landed_unit_usd ?? 0)) })),
    duty_sensitivity: (t.sensitivity ?? []).map((s: any) => ({ duty_pct: s.duty_rate, landed_cost_usd: r2(s.landed_cost_usd) })),
    estimated_or_placeholder_lines: e.lines.filter(l => l.confidence !== 'confirmed' && Math.abs(l.amount_usd) > 0.005 || l.confidence === 'placeholder')
      .map(l => `${l.label}: ${l.basis} (${l.confidence})`).slice(0, 15),
    open_checks: e.checks.filter(c => !c.resolved).map(c => `[${c.severity}] ${c.message}`),
    documents: {
      quotation: e.quotation ? `${e.quotation.quote_number} (${e.quotation.status})` : null,
      proforma: e.proformas[0] ? `${e.proformas[0].proforma_number} (${e.proformas[0].status})` : null,
      invoice: e.invoice ? `${e.invoice.invoice_number} (${e.invoice.status})` : null,
    },
    final_invoice_blockers: finalInvoiceBlockers(e),
  };
}

const fail = (err: unknown) => {
  if (err instanceof LandedCostError || err instanceof BridgeError) return { ok: false, detail: err.message };
  throw err;
};

const estimateArgs = estimateInputSchema.extend({
  customer_name: z.string().trim().max(300).optional().describe('Customer name to look up when you do not have its id'),
});
const idArgs = z.object({ estimateId: z.string().uuid().describe('The landed cost estimate id') });
const reviseArgs = idArgs.extend({
  confirm_duty: z.array(z.object({ hs_code: z.string(), duty_rate: z.number().min(0).max(100) })).optional()
    .describe('Duty rates confirmed against TANCIS, by HS code — marks those lines confirmed'),
  changes: estimateInputSchema.partial().optional().describe('Fields to change; items, when given, replace all lines'),
});
const sendArgs = idArgs.extend({
  document: z.enum(['estimate', 'quotation', 'proforma', 'invoice']),
  to: z.string().email().describe("The client's email address"),
  cc: z.array(z.string().email()).max(10).optional(),
  message: z.string().max(2000).optional().describe('A short covering note; leave out for the standard one'),
});

async function resolveCustomer(tenantId: string, name: string) {
  return withTenant(tenantId, trx => trx.selectFrom('customers').select(['id', 'name'])
    .where('tenant_id', '=', tenantId).where('name', 'ilike', `%${name}%`).limit(5).execute());
}

const estimateTool: AgentToolWrapper = {
  id: 'finops.landed_cost_estimate', appId: 'finops',
  label: 'Calculate a landed cost estimate',
  description: 'Creates a draft landed cost estimate from a commercial invoice and shipment details: CIF, TRA duty/RDL/CPF/VAT per HS line, port/ICD or Swissport/courier charges from the rate cards, agency fee and 5% disbursement fee. Returns totals, per-section figures, duty sensitivity, unconfirmed items and document checks. Leave duty_rate out to use the tariff table rate (marked unconfirmed). Mode: FCL, LCL, AIR or COURIER.',
  effect: 'create', risk: 'low', approvalPolicy: 'never',
  inputSchema: zodToJsonSchema(estimateArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Landed cost estimate ${o.number}: USD ${o.usd?.landed_cost}`, entityType: 'landed_cost_estimate', entityId: o.id }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    const { customer_name, ...body } = estimateArgs.parse(input);
    if (!body.customer_id && customer_name) {
      const found = await resolveCustomer(ctx.tenantId, customer_name);
      if (found.length === 1) { body.customer_id = found[0].id; body.client_name = body.client_name ?? found[0].name; }
      else body.client_name = body.client_name ?? customer_name;
    }
    try {
      const created = await createEstimate(ctx.tenantId, ctx.userId, body, { via: 'agent' });
      const e = await getEstimate(ctx.tenantId, created.id);
      const s = summariseEstimate(e!);
      return { ok: true, detail: `Draft ${s.number}: landed cost USD ${s.usd.landed_cost.toLocaleString('en-US')}.`, output: s };
    } catch (err) { return fail(err); }
  },
};

const getTool: AgentToolWrapper = {
  id: 'finops.landed_cost_get', appId: 'finops',
  label: 'Read a landed cost estimate',
  description: 'Reads a saved landed cost estimate: totals, sections, unconfirmed items, checks, linked documents and what still blocks the final invoice.',
  effect: 'read', risk: 'low', approvalPolicy: 'never',
  inputSchema: zodToJsonSchema(idArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Estimate ${o.number} is ${o.status}`, entityType: 'landed_cost_estimate', entityId: o.id }] : []; },
  async run(ctx, input) {
    const { estimateId } = idArgs.parse(input);
    const e = await getEstimate(ctx.tenantId, estimateId);
    if (!e) return { ok: false, detail: 'Estimate not found.' };
    return { ok: true, detail: `${e.estimate_number} v${e.version} (${e.status}).`, output: summariseEstimate(e) };
  },
};

const reviseTool: AgentToolWrapper = {
  id: 'finops.landed_cost_revise', appId: 'finops',
  label: 'Revise a landed cost estimate',
  description: 'Makes a new version of an estimate (the old one is kept as superseded): confirm duty rates from TANCIS, correct weight, freight, lines or switches. Use this after the AWB/B/L, final invoice or TRA assessment arrives.',
  effect: 'create', risk: 'low', approvalPolicy: 'never',
  inputSchema: zodToJsonSchema(reviseArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Revised ${o.number} to v${o.version}`, entityType: 'landed_cost_estimate', entityId: o.id }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    const a = reviseArgs.parse(input);
    const e = await getEstimate(ctx.tenantId, a.estimateId);
    if (!e) return { ok: false, detail: 'Estimate not found.' };
    const base = inputFromEstimate(e);
    const merged = { ...base, ...(a.changes ?? {}), shipment: { ...base.shipment, ...(a.changes?.shipment ?? {}) } } as typeof base;
    for (const c of a.confirm_duty ?? []) {
      merged.items = merged.items.map(i => i.hs_code.replace(/\D/g, '') === c.hs_code.replace(/\D/g, '') ? { ...i, duty_rate: c.duty_rate, duty_rate_status: 'confirmed' } : i);
    }
    try {
      const created = await createEstimate(ctx.tenantId, ctx.userId, estimateInputSchema.parse(merged), { via: 'agent', reviseOf: e.id });
      const s = summariseEstimate((await getEstimate(ctx.tenantId, created.id))!);
      return { ok: true, detail: `${s.number} v${s.version}: landed cost USD ${s.usd.landed_cost.toLocaleString('en-US')}.`, output: s };
    } catch (err) { return fail(err); }
  },
};

const rateCardsTool: AgentToolWrapper = {
  id: 'finops.landed_cost_rate_cards', appId: 'finops',
  label: 'Read landed cost rate cards',
  description: 'Lists the active rate card charges (TPA, ICD, shipping line, Swissport, courier, TBS, agency fees) with unit, rate, VAT and how sure each rate is.',
  effect: 'read', risk: 'low', approvalPolicy: 'never',
  inputSchema: zodToJsonSchema(z.object({ mode: z.enum(['FCL', 'LCL', 'AIR', 'COURIER']).optional() })),
  async run(ctx, input) {
    const mode = (input as any)?.mode as string | undefined;
    const active = await withTenant(ctx.tenantId, async trx => { await ensureRateCards(trx, ctx.tenantId, ctx.userId ?? null); return loadActiveRateItems(trx, ctx.tenantId); });
    const items = active.items.filter(i => !mode || i.modes.includes(mode as any)).map(i => ({ code: i.code, provider: i.provider, label: i.label, unit: i.unit, rate: i.rate, rate_40ft: i.rate_40ft ?? undefined, currency: i.currency, vat: i.vat_applies, include: i.include, confidence: i.confidence }));
    return { ok: true, detail: `${items.length} charges on the active rate cards.`, output: items };
  },
};

const quotationTool: AgentToolWrapper = {
  id: 'finops.landed_cost_create_quotation', appId: 'finops',
  label: 'Create a quotation from a landed cost estimate',
  description: 'Creates a draft FinOps quotation from an estimate: disbursements at cost (no VAT) and agency fees with VAT, valid 14 days. The estimate needs a customer.',
  effect: 'create', risk: 'medium', approvalPolicy: 'policy',
  inputSchema: zodToJsonSchema(idArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Quotation ${o.quote_number} created`, entityType: 'quotation', entityId: o.id }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    try {
      const q = await createQuotationFromEstimate(ctx.tenantId, ctx.userId, idArgs.parse(input).estimateId);
      return { ok: true, detail: `Draft quotation ${q.quote_number}, ${q.currency} ${r2(q.total_amount)}.`, output: q };
    } catch (err) { return fail(err); }
  },
};

const proformaTool: AgentToolWrapper = {
  id: 'finops.landed_cost_create_proforma', appId: 'finops',
  label: 'Create a proforma (advance request)',
  description: 'Creates a draft proforma asking the client for an advance covering disbursements, agency fees with VAT and refundable deposits. Not a tax invoice; never posts to the ledger.',
  effect: 'create', risk: 'medium', approvalPolicy: 'policy',
  inputSchema: zodToJsonSchema(idArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Proforma ${o.proforma_number} requests USD ${o.advance_requested}`, entityType: 'landed_cost_proforma', entityId: o.id }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    try {
      const p = await createProforma(ctx.tenantId, ctx.userId, idArgs.parse(input).estimateId);
      return { ok: true, detail: `Draft proforma ${p.proforma_number}: advance USD ${p.advance_requested}.`, output: p };
    } catch (err) { return fail(err); }
  },
};

const invoiceTool: AgentToolWrapper = {
  id: 'finops.landed_cost_create_invoice', appId: 'finops',
  label: 'Create the final landed cost invoice',
  description: 'Creates the final sales invoice as a Draft: disbursements at their actual amounts (out of scope for VAT, with receipt references) and agency fees with VAT. Refused while any duty rate is unconfirmed or any disbursement lacks its actual receipt.',
  effect: 'create', risk: 'high', approvalPolicy: 'policy',
  inputSchema: zodToJsonSchema(idArgs),
  evidence: out => { const o = out as any; return o?.id ? [{ claim: `Draft invoice ${o.invoice_number}`, entityType: 'invoice', entityId: o.id }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    try {
      const inv = await createFinalInvoice(ctx.tenantId, ctx.userId, idArgs.parse(input).estimateId);
      return { ok: true, detail: `Draft invoice ${inv.invoice_number} created.`, output: inv };
    } catch (err) { return fail(err); }
  },
};

const sendTool: AgentToolWrapper = {
  id: 'finops.landed_cost_issue_and_send', appId: 'finops',
  label: 'Issue and email a landed cost document',
  description: 'Issues the estimate, quotation, proforma or final invoice and emails it with its PDF to the client. Issuing an invoice posts it to the ledger. Always needs a person to approve.',
  effect: 'external', risk: 'high', approvalPolicy: 'always',
  inputSchema: zodToJsonSchema(sendArgs),
  evidence: (out, input) => { const o = out as any; return o?.number && typeof input?.estimateId === 'string' ? [{ claim: `Sent ${o.document} ${o.number} to ${o.to}`, entityType: 'landed_cost_estimate', entityId: input.estimateId }] : []; },
  async run(ctx, input) {
    if (!ctx.userId) return { ok: false, detail: 'No user context for this call.' };
    const a = sendArgs.parse(input);
    if (ctx.simulate) return { ok: true, detail: `Would issue and email the ${a.document} to ${a.to}.` };
    try {
      const r = await issueAndSend(ctx.tenantId, ctx.userId, a.estimateId, a);
      return { ok: true, detail: `${r.document} ${r.number} issued and queued for email to ${r.to}.`, output: r };
    } catch (err) { return fail(err); }
  },
};

export const LANDED_COST_TOOL_WRAPPERS: AgentToolWrapper[] = [estimateTool, getTool, reviseTool, rateCardsTool, quotationTool, proformaTool, invoiceTool, sendTool];

/** How the agent works a landed cost request — appended to its system prompt. */
export const LANDED_COST_PLAYBOOK = `
Landed cost (FinOps). When asked for a landed cost estimate, quotation, proforma or invoice for an import:
- Collect the essentials before calculating: client, mode (FCL 20ft/40ft, LCL, AIR, COURIER), the commercial invoice lines (description, HS code, qty, unit price, currency), freight and insurance or the Incoterm, and weight/CBM/containers. Ask only for what is missing; if weight is a guess, say so.
- Never invent a duty rate. Leave duty_rate out to use the tariff table rate, which stays "unconfirmed", and report the duty sensitivity (total at 0/10/25%).
- Every charge comes from the rate cards; a provider invoice is a source of rates, not a line to copy.
- Report confirmed figures separately from estimates, give the landed cost in USD and TZS, cash needed upfront if deposits apply, and list the open document checks (consignee mismatch, missing certificate of origin, PVoC, freight counted twice, payee mismatch).
- Documents go in order: estimate → quotation → proforma (advance) → final invoice. Create drafts; only issue and send when the user asks, and only through finops.landed_cost_issue_and_send, which waits for a person's approval.
- The final invoice needs every duty rate confirmed (revise with confirm_duty) and every disbursement's actual receipt recorded; if it is refused, say exactly what is missing and give the estimate link.`;
