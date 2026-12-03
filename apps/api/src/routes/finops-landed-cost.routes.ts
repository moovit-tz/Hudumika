/**
 * FinOps ▸ Landed cost — /v1/finops/landed-cost
 *
 * Estimates (versioned), document checks, the documents built from an
 * estimate (quotation, proforma, final invoice), sending, and the rate cards
 * the engine prices from. Business logic lives in services/landed-cost/;
 * the agent tools call the same functions.
 *
 * Every 201 is set with reply.status(201) and the body returned, never
 * `return reply.status(201).send(x)` inside withTenant — that replies before
 * the transaction commits (found 2026-11-30).
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';
import { requireAnyEntitlement } from '../middleware/entitlement.js';
import { requireFinanceCapability } from '../middleware/finance-capability.js';
import {
  estimateInputSchema, previewEstimate, createEstimate, getEstimate, listEstimates, resolveCheck, recordActuals,
  createQuotationFromEstimate, createProforma, recordAdvance, finalInvoiceBlockers, inputFromEstimate, ensureRateCards,
  LandedCostError, documentLines,
} from '../services/landed-cost/estimates.service.js';
import { createFinalInvoice, issueAndSend } from '../services/landed-cost/documents.service.js';
import { deriveRatesFromInvoice } from '../services/landed-cost/engine.js';
import { setLandedCostApp, BridgeError } from '../services/landed-cost/app-bridge.js';
import { renderLandedCostEstimatePdf, renderLandedCostProformaPdf } from '../services/finance-document-pdf.service.js';
import { estimateWorkbook } from '../services/landed-cost/xlsx.js';

const ALL_FIN = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES'] as const;
const NO_SALES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'] as const;
const uuid = z.string().uuid();

function fail(reply: FastifyReply, err: unknown) {
  if (err instanceof LandedCostError || err instanceof BridgeError) return reply.status(err.status).send({ error: err.message });
  if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
  if (err instanceof Error && /exchange rate|invoice line|FOB/i.test(err.message)) return reply.status(400).send({ error: err.message });
  throw err;
}

export async function finopsLandedCostRoutes(fastify: FastifyInstance) {
  setLandedCostApp(fastify);
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireAnyEntitlement(['finops']));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });

  // ── Estimates ────────────────────────────────────────────────────────────
  fastify.get('/estimates', { preHandler: requireRole(...ALL_FIN) }, async (request) => {
    const q = z.object({ status: z.string().max(20).optional(), search: z.string().max(200).optional() }).parse(request.query ?? {});
    return { data: await listEstimates(request.user.tenant_id, { ...q, viewerRole: request.user.role }) };
  });

  /** Calculate without saving — the wizard's live results. */
  fastify.post('/calculate', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    try { return await previewEstimate(request.user.tenant_id, request.user.sub, estimateInputSchema.parse(request.body)); }
    catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates', { preHandler: [requireRole(...ALL_FIN), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const created = await createEstimate(request.user.tenant_id, request.user.sub, estimateInputSchema.parse(request.body), { via: 'manual' });
      reply.status(201);
      return created;
    } catch (err) { return fail(reply, err); }
  });

  fastify.get('/estimates/:id', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    const id = uuid.safeParse((request.params as any).id);
    if (!id.success) return reply.status(400).send({ error: 'Invalid estimate id.' });
    const e = await getEstimate(request.user.tenant_id, id.data, request.user.role);
    if (!e) return reply.status(404).send({ error: 'Estimate not found.' });
    return { ...e, documents: documentLines(e, { useActuals: true }), invoice_blockers: finalInvoiceBlockers(e), input: inputFromEstimate(e) };
  });

  /** A change is a new version; the previous one is kept, marked superseded. */
  fastify.post('/estimates/:id/revise', { preHandler: [requireRole(...ALL_FIN), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const id = uuid.parse((request.params as any).id);
      const created = await createEstimate(request.user.tenant_id, request.user.sub, estimateInputSchema.parse(request.body), { via: 'manual', reviseOf: id });
      reply.status(201);
      return created;
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates/:id/checks/:checkId/resolve', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    const p = z.object({ id: uuid, checkId: uuid }).safeParse(request.params);
    const b = z.object({ resolution: z.string().trim().min(3).max(1000) }).safeParse(request.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Say how this check was resolved.' });
    const ok = await resolveCheck(request.user.tenant_id, request.user.sub, p.data.id, p.data.checkId, b.data.resolution);
    if (!ok) return reply.status(404).send({ error: 'Check not found, or it can only be cleared by confirming the duty rate on a revised estimate.' });
    return { ok: true };
  });

  fastify.post('/estimates/:id/actuals', { preHandler: [requireRole(...NO_SALES), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const id = uuid.parse((request.params as any).id);
      const body = z.object({ actuals: z.array(z.object({ line_id: uuid, amount_usd: z.coerce.number(), reference: z.string().trim().min(1).max(200) })).min(1).max(200) }).parse(request.body);
      return await recordActuals(request.user.tenant_id, request.user.sub, id, body.actuals);
    } catch (err) { return fail(reply, err); }
  });

  // ── Documents ────────────────────────────────────────────────────────────
  fastify.post('/estimates/:id/quotation', { preHandler: [requireRole(...ALL_FIN), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const q = await createQuotationFromEstimate(request.user.tenant_id, request.user.sub, uuid.parse((request.params as any).id));
      reply.status(201);
      return q;
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates/:id/proforma', { preHandler: [requireRole(...NO_SALES), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const p = await createProforma(request.user.tenant_id, request.user.sub, uuid.parse((request.params as any).id));
      reply.status(201);
      return p;
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates/:id/proformas/:proformaId/advance', { preHandler: [requireRole(...NO_SALES), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const p = z.object({ id: uuid, proformaId: uuid }).parse(request.params);
      const b = z.object({ amount: z.coerce.number().positive(), received_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reference: z.string().trim().min(1).max(200) }).parse(request.body);
      return await recordAdvance(request.user.tenant_id, p.proformaId, p.id, b);
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates/:id/invoice', { preHandler: [requireRole(...NO_SALES), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const inv = await createFinalInvoice(request.user.tenant_id, request.user.sub, uuid.parse((request.params as any).id));
      reply.status(201);
      return inv;
    } catch (err) { return fail(reply, err); }
  });

  fastify.post('/estimates/:id/send', { preHandler: [requireRole(...ALL_FIN), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const id = uuid.parse((request.params as any).id);
      const b = z.object({ document: z.enum(['estimate', 'quotation', 'proforma', 'invoice']), to: z.string().trim().email(), cc: z.array(z.string().email()).max(10).optional(), message: z.string().max(4000).optional() }).parse(request.body);
      if (request.user.role === 'SALES' && (b.document === 'invoice' || b.document === 'proforma')) return reply.status(403).send({ error: 'Issuing a proforma or invoice needs a finance or manager role.' });
      return await issueAndSend(request.user.tenant_id, request.user.sub, id, b);
    } catch (err) { return fail(reply, err); }
  });

  fastify.get('/estimates/:id/pdf', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    const id = uuid.safeParse((request.params as any).id);
    if (!id.success) return reply.status(400).send({ error: 'Invalid estimate id.' });
    const e = await getEstimate(request.user.tenant_id, id.data, request.user.role);
    if (!e) return reply.status(404).send({ error: 'Estimate not found.' });
    const pdf = await renderLandedCostEstimatePdf(request.user.tenant_id, id.data);
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${e.estimate_number}.pdf"`).send(pdf);
  });

  fastify.get('/estimates/:id/proformas/:proformaId/pdf', { preHandler: requireRole(...NO_SALES) }, async (request, reply) => {
    const p = z.object({ id: uuid, proformaId: uuid }).safeParse(request.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid id.' });
    const e = await getEstimate(request.user.tenant_id, p.data.id, request.user.role);
    const pf = e?.proformas.find(x => x.id === p.data.proformaId);
    if (!pf) return reply.status(404).send({ error: 'Proforma not found.' });
    const pdf = await renderLandedCostProformaPdf(request.user.tenant_id, pf.id);
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${pf.proforma_number}.pdf"`).send(pdf);
  });

  /** The estimate as an Excel workbook with live formulas (rate × basis). */
  fastify.get('/estimates/:id/xlsx', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    const id = uuid.safeParse((request.params as any).id);
    if (!id.success) return reply.status(400).send({ error: 'Invalid estimate id.' });
    const e = await getEstimate(request.user.tenant_id, id.data, request.user.role);
    if (!e) return reply.status(404).send({ error: 'Estimate not found.' });
    const buf = estimateWorkbook(e);
    return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${e.estimate_number}${e.version > 1 ? `-v${e.version}` : ''}.xlsx"`).send(buf);
  });

  // ── Rate cards ───────────────────────────────────────────────────────────
  fastify.get('/rate-cards', { preHandler: requireRole(...ALL_FIN) }, async (request) => {
    const t = request.user.tenant_id;
    return withTenant(t, async trx => {
      await ensureRateCards(trx, t, request.user.sub);
      const cards = await trx.selectFrom('lc_rate_cards').selectAll().where('tenant_id', '=', t).orderBy('provider_kind').orderBy('version', 'desc').execute();
      const items = await trx.selectFrom('lc_rate_card_items').selectAll().where('tenant_id', '=', t).orderBy('sort_order').execute();
      const sixMonthsAgo = new Date(); sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      return {
        data: cards.map(c => ({
          ...c, billing_fx_rate: c.billing_fx_rate == null ? null : Number(c.billing_fx_rate),
          stale: c.status === 'active' && new Date(String(c.effective_from)) < sixMonthsAgo,
          items: items.filter(i => i.rate_card_id === c.id).map(i => ({ ...i, rate: Number(i.rate), rate_40ft: i.rate_40ft == null ? null : Number(i.rate_40ft), minimum: i.minimum == null ? null : Number(i.minimum) })),
        })),
      };
    });
  });

  const itemSchema = z.object({
    code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/, 'Codes use capitals, digits and underscores.'),
    label: z.string().trim().min(1).max(200),
    charge_group: z.enum(['TPA', 'ICD', 'SHIPPING_LINE', 'AIRPORT', 'TBS', 'AGENT', 'DEPOSIT']),
    unit: z.enum(['per_awb', 'per_bl', 'per_kg', 'per_cbm', 'per_mt', 'per_container', 'per_consignment', 'pct']),
    pct_basis: z.enum(['CIF', 'FOB', 'CUSTOMS_TAXES', 'DISBURSED']).nullable().optional(),
    rate: z.coerce.number().min(0), rate_40ft: z.coerce.number().min(0).nullable().optional(),
    currency: z.string().length(3).default('USD'), minimum: z.coerce.number().min(0).nullable().optional(),
    vat_applies: z.boolean(), modes: z.array(z.enum(['FCL', 'LCL', 'AIR', 'COURIER'])).min(1),
    dg_only: z.boolean().optional(), include: z.enum(['base', 'if_applicable']).default('base'),
    confidence: z.enum(['confirmed', 'estimate', 'placeholder']), source: z.string().trim().max(500).nullable().optional(),
    assumption_note: z.string().trim().max(1000).nullable().optional(),
  });

  /** Rates change by a new version of the card; the old one is retired, never edited. */
  fastify.post('/rate-cards/:id/revise', { preHandler: [requireRole(...NO_SALES), requireFinanceCapability('finance.core')] }, async (request, reply) => {
    try {
      const id = uuid.parse((request.params as any).id);
      const b = z.object({
        effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source_document: z.string().trim().min(1).max(500),
        billing_fx_rate: z.coerce.number().positive().nullable().optional(), items: z.array(itemSchema).min(1).max(100),
      }).parse(request.body);
      const codes = b.items.map(i => i.code);
      if (new Set(codes).size !== codes.length) return reply.status(400).send({ error: 'Each charge code can appear only once on a card.' });
      const t = request.user.tenant_id;
      const out = await withTenant(t, async trx => {
        const prev = await trx.selectFrom('lc_rate_cards').selectAll().where('tenant_id', '=', t).where('id', '=', id).executeTakeFirst();
        if (!prev) return null;
        const top = await trx.selectFrom('lc_rate_cards').select(eb => eb.fn.max('version').as('v'))
          .where('tenant_id', '=', t).where('provider_kind', '=', prev.provider_kind).where('provider_name', '=', prev.provider_name).executeTakeFirst();
        await trx.updateTable('lc_rate_cards').set({ status: 'retired', updated_at: new Date() })
          .where('tenant_id', '=', t).where('provider_kind', '=', prev.provider_kind).where('provider_name', '=', prev.provider_name).where('status', '=', 'active').execute();
        const card = await trx.insertInto('lc_rate_cards').values({
          tenant_id: t, provider_kind: prev.provider_kind, provider_name: prev.provider_name, version: Number(top?.v ?? prev.version) + 1,
          effective_from: b.effective_from, source_document: b.source_document, currency: prev.currency,
          billing_fx_rate: b.billing_fx_rate === undefined ? prev.billing_fx_rate : b.billing_fx_rate, created_by: request.user.sub,
        }).returning(['id', 'version']).executeTakeFirstOrThrow();
        await trx.insertInto('lc_rate_card_items').values(b.items.map((i, idx) => ({
          tenant_id: t, rate_card_id: card.id, code: i.code, label: i.label, charge_group: i.charge_group, unit: i.unit,
          pct_basis: i.unit === 'pct' ? (i.pct_basis ?? 'CIF') : null, rate: i.rate, rate_40ft: i.rate_40ft ?? null, currency: i.currency,
          minimum: i.minimum ?? null, vat_applies: i.vat_applies, modes: i.modes, dg_only: !!i.dg_only, include: i.include,
          confidence: i.confidence, source: i.source ?? null, assumption_note: i.assumption_note ?? null, sort_order: idx,
        }))).execute();
        return card;
      });
      if (!out) return reply.status(404).send({ error: 'Rate card not found.' });
      reply.status(201);
      return out;
    } catch (err) { return fail(reply, err); }
  });

  /** Works per-unit rates back from a provider invoice and shows the gap against it. */
  fastify.post('/rate-cards/derive', { preHandler: requireRole(...ALL_FIN) }, async (request, reply) => {
    try {
      const b = z.object({
        billing_fx: z.coerce.number().positive(), awbs: z.coerce.number().int().min(1).default(1), kg: z.coerce.number().min(0),
        round_to: z.coerce.number().int().min(0).max(6).optional(),
        lines: z.array(z.object({ code: z.string().max(40), label: z.string().max(200), unit: z.enum(['per_awb', 'per_kg']), amount_tzs: z.coerce.number().min(0), vat_applies: z.boolean() })).min(1).max(60),
      }).parse(request.body);
      return deriveRatesFromInvoice(b);
    } catch (err) { return fail(reply, err); }
  });
}
