import { FinanceAdapter, captureAfter } from '../services/governance/adapters/finance.js';
import { emitDomainEventStandalone } from '../services/domain-events.service.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../middleware/rbac.js';
import { PettiService, PETTI_CATEGORIES, PETTI_FINANCE_ROLES } from '../services/petti.service.js';
import { getActiveGateway, getConfiguredGateways } from '../lib/payment-gateway.js';
import { NotificationService } from '../services/notification.service.js';
import { withTenant as withTenantForNotify } from '../db/client.js';

const pettiMoney = (v: unknown) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/**
 * Who should be told a request is waiting. Mirrors PettiService's own rule
 * for who may act on it (assertCanActOnApprovalStep): the wallet's designated
 * approver and backup when its workflow needs department approval and they
 * are set; otherwise managers and finance; or finance alone when the workflow
 * goes straight to them.
 */
async function notifyPettiApprovers(tenantId: string, req: any, actorId: string): Promise<void> {
  try {
    const { wallet, workflow } = await withTenantForNotify(tenantId, async (trx) => ({
      wallet: await trx.selectFrom('petti_wallets').select(['name', 'currency', 'approver_user_id', 'approver_backup_user_id'])
        .where('id', '=', req.wallet_id).where('tenant_id', '=', tenantId).executeTakeFirst(),
      workflow: req.workflow_id ? await trx.selectFrom('petti_workflows').select(['requires_department_approval'])
        .where('id', '=', req.workflow_id).where('tenant_id', '=', tenantId).executeTakeFirst() : null,
    }));
    if (!wallet) return;
    const opts = {
      app: 'petti', type: 'task',
      title: 'Petty cash request awaiting approval',
      message: `${wallet.currency ?? ''} ${pettiMoney(req.amount)} from ${wallet.name} — ${req.purpose}`.trim(),
      link: '/petti', entityType: 'petti_withdrawal', entityId: req.id, entityLabel: req.ref ?? undefined,
    };
    const requiresDept = workflow ? workflow.requires_department_approval : true;
    const designated = [wallet.approver_user_id, wallet.approver_backup_user_id].filter(Boolean) as string[];
    if (requiresDept && designated.length) await NotificationService.notifyUsers(tenantId, designated, opts, actorId);
    else await NotificationService.notifyRoles(tenantId, requiresDept ? ['MANAGER', 'FINANCE', 'TENANT_ADMIN', 'ADMIN'] : ['FINANCE', 'TENANT_ADMIN', 'ADMIN'], opts, { exceptUserId: actorId });
  } catch (err: any) {
    console.error('[Petti] approver notification failed:', err?.message);
  }
}

/**
 * Once a request is decided, the "awaiting approval" notice the other
 * approvers still hold is no longer true — there is nothing left for them to
 * approve. Clear it rather than leave three people chasing a closed request.
 */
async function resolvePettiPending(tenantId: string, requestId: string, title: string): Promise<void> {
  try {
    await withTenantForNotify(tenantId, (trx) => trx.updateTable('notifications')
      .set({ read: true, status: 'AUTO_RESOLVED', read_at: new Date() })
      .where('tenant_id', '=', tenantId).where('app', '=', 'petti').where('entity_id', '=', requestId)
      .where('title', '=', title).where('read', '=', false).execute());
  } catch (err: any) {
    console.error('[Petti] could not clear pending notices:', err?.message);
  }
}

/** Tells the person who asked (and whoever it was raised for) what happened. */
async function notifyPettiRequester(tenantId: string, req: any, actorId: string, outcome: 'approved' | 'rejected' | 'disbursed'): Promise<void> {
  const label = req.ref ? `Request ${req.ref}` : 'Your petty cash request';
  const text = {
    approved: { type: 'success', title: 'Petty cash request approved', message: `${label} was approved and is waiting for Finance to release the funds.` },
    rejected: { type: 'warning', title: 'Petty cash request declined', message: `${label} was declined${req.rejection_reason ? `: ${req.rejection_reason}` : '.'}` },
    disbursed: { type: 'success', title: 'Petty cash released', message: `${label} — ${pettiMoney(req.amount)} has been released to you.` },
  }[outcome];
  await NotificationService.notifyUsers(tenantId, [req.requested_by, req.on_behalf_of_user_id], {
    app: 'petti', ...text, link: '/petti', entityType: 'petti_withdrawal', entityId: req.id, entityLabel: req.ref ?? undefined,
  }, actorId);
}

// Gateway ids petti.service.ts's getPaymentGatewayAdapter actually knows how
// to place a live charge with (VodacomMpesaAdapter/AirtelMoneyAdapter) —
// every other configured gateway still 400s on method:'gateway' via
// StubGatewayAdapter. Keep in sync with that dispatch.
const CHARGE_CAPABLE_GATEWAYS: Record<string, string> = {
  vodacom: 'Vodacom M-Pesa (TZ)',
  airtel: 'Airtel Money',
};

// The subset of Settings' full GATEWAYS catalog (apps/web/src/pages/
// Settings.tsx) that's actually relevant to a TZS petty-cash wallet — no
// Stripe/PayPal/Square here, those exist for card payments elsewhere on the
// platform. Real names, matched 1:1 against Settings' own `id`s so
// "configured" status lines up; this list is metadata only (id/name/region),
// never credentials — those stay exclusively in Settings.
const PETTI_RELEVANT_GATEWAYS: { id: string; name: string; region: string }[] = [
  { id: 'mpesa', name: 'M-Pesa (Safaricom)', region: 'Mobile Money' },
  { id: 'vodacom', name: 'Vodacom M-Pesa (TZ)', region: 'Mobile Money' },
  { id: 'tigopesa', name: 'Tigo Pesa', region: 'Mobile Money' },
  { id: 'airtel', name: 'Airtel Money', region: 'Mobile Money' },
  { id: 'selcom', name: 'Selcom', region: 'Mobile Money' },
  { id: 'halotel', name: 'Halotel (HaloPesa)', region: 'Mobile Money' },
  { id: 'bank', name: 'Bank Transfer', region: 'Bank' },
];

const createWalletSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  currency: z.string().max(5).optional(),
});

const walletStatusSchema = z.object({ status: z.enum(['active', 'closed']) });
const walletUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
});

const depositSchema = z.object({
  amount: z.number().positive(),
  method: z.enum(['manual', 'gateway']).optional(),
  gateway_provider: z.string().max(50).optional(),
  gateway_tx_ref: z.string().max(200).optional(),
  reference: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  // Required by recordDeposit only when method:'gateway' resolves to a
  // provider that actually places a live charge (Vodacom/Airtel today) — a
  // real mobile-money "request to pay" has nowhere else to send the prompt.
  payer_msisdn: z.string().max(20).optional(),
  // 930: where the money came from. owner_funds = someone's own money, booked as owed to them.
  funding_source: z.enum(['company_bank', 'owner_funds', 'other']).optional(),
  funded_by_user_id: z.string().uuid().optional(),
  funded_by_name: z.string().trim().max(200).optional(),
}).refine(b => b.funding_source !== 'owner_funds' || !!b.funded_by_user_id || !!b.funded_by_name, { message: 'Say whose money it was.', path: ['funded_by_name'] })
  .refine(b => b.funding_source !== 'owner_funds' || (b.method ?? 'manual') === 'manual', { message: 'Record an owner-funded top-up manually, once the money is in the wallet.', path: ['funding_source'] });

const withdrawalRequestSchema = z.object({
  amount: z.number().positive(),
  category: z.enum(PETTI_CATEGORIES).optional(),
  purpose: z.string().trim().min(1).max(2000),
  payee_name: z.string().trim().max(200).optional(),
  on_behalf_of_user_id: z.string().uuid().optional(),
});

const rejectSchema = z.object({ reason: z.string().max(2000).optional() });

const flagSchema = z.object({
  subject_type: z.enum(['deposit', 'withdrawal']),
  subject_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(2000),
});
const resolveFlagSchema = z.object({ resolution_note: z.string().max(2000).optional() });

const transferSchema = z.object({
  from_wallet_id: z.string().uuid(),
  to_wallet_id: z.string().uuid(),
  amount: z.number().positive(),
  note: z.string().max(2000).optional(),
});

const walletApproverSchema = z.object({ approver_user_id: z.string().uuid().nullable() });
const walletApproverBackupSchema = z.object({ backup_user_id: z.string().uuid().nullable() });
const walletWorkflowConfigSchema = z.object({
  default_workflow_id: z.string().uuid().nullable().optional(),
  category_overrides: z.record(z.string(), z.string()).optional(),
});

const workflowCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  requires_department_approval: z.boolean(),
});
const workflowUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  requires_department_approval: z.boolean().optional(),
});

/** Maps a thrown service error to the right HTTP status — "not found" is a
 *  404, a recognized authorization refusal (wrong person/role for this
 *  approval/backup/disburse step) is a 403, every other thrown Error here is
 *  a validated business-rule refusal (insufficient balance, wrong state
 *  transition, etc.), a 400. Matched on distinctive substrings from
 *  petti.service.ts's own error messages, not a broad prefix — a wrong-state
 *  message like "Cannot approve a request in 'approved' status" is a 400,
 *  not a permission error, even though it also contains the word "approve". */
const AUTHZ_ERROR_PATTERN = /own withdrawal request|designated (department )?approver|department approver configured|straight to finance|only finance can/i;
function sendServiceError(reply: any, e: any) {
  const message = e?.message || 'Request failed';
  const status = /not found/i.test(message) ? 404
    : AUTHZ_ERROR_PATTERN.test(message) ? 403
    : 400;
  return reply.status(status).send({ error: message });
}

export async function pettiRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('petti'));
  // Production-readiness audit HUD-0024/0031: wallet mutations already
  // require PETTI_FINANCE_ROLES, and withdrawal approve/reject/disburse are
  // gated by the named-approver check in petti.service.ts — but GET
  // /wallets and GET /wallets/:id (balance, name, currency) had no check at
  // all, and any internal staff role is deliberately allowed to *request* a
  // withdrawal against a wallet it didn't create (a real petty-cash
  // workflow — restricting reads to PETTI_FINANCE_ROLES would break that
  // for everyone else). The actual gap is narrower: a CUSTOMER-role portal
  // account, an external party, seeing tenant wallet balances at all.
  // Proven live: GET /v1/petti/wallets returned real wallet data for a
  // CUSTOMER JWT.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  // ── Wallets ────────────────────────────────────────────────────────────
  fastify.get('/wallets', async (request) => {
    const user = request.user;
    return { data: await PettiService.listWallets(user.tenant_id) };
  });

  fastify.get('/wallets/:id', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const result = await PettiService.getWallet(user.tenant_id, id);
    if (!result) return reply.status(404).send({ error: 'Wallet not found' });
    return result;
  });

  fastify.post('/wallets', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const body = createWalletSchema.parse(request.body);
    try {
      const wallet = await PettiService.createWallet(user.tenant_id, user.sub, {
        name: body.name, description: body.description || undefined, currency: body.currency,
      });
      return reply.status(201).send(wallet);
    } catch (e: any) {
      if (/duplicate key/i.test(e?.message || '')) {
        return reply.status(409).send({ error: `A wallet named "${body.name}" already exists.` });
      }
      return sendServiceError(reply, e);
    }
  });

  fastify.patch('/wallets/:id', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = walletUpdateSchema.parse(request.body);
    try {
      return await PettiService.updateWallet(user.tenant_id, id, body);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.patch('/wallets/:id/status', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = walletStatusSchema.parse(request.body);
    try {
      return await PettiService.setWalletStatus(user.tenant_id, id, body.status);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // Assigning the primary department approver is wallet setup — finance/admin only.
  fastify.patch('/wallets/:id/approver', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = walletApproverSchema.parse(request.body);
    try {
      return await PettiService.setWalletApprover(user.tenant_id, id, body.approver_user_id);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // Self-service: the wallet's own designated approver can name their own
  // stand-in for while they're away — no route-level role gate, the service
  // checks "is this caller the wallet's approver, or a finance admin".
  fastify.patch('/wallets/:id/approver-backup', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = walletApproverBackupSchema.parse(request.body);
    try {
      return await PettiService.setWalletApproverBackup(user.tenant_id, { id: user.sub, role: user.role }, id, body.backup_user_id);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.patch('/wallets/:id/workflow', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = walletWorkflowConfigSchema.parse(request.body);
    try {
      return await PettiService.setWalletWorkflowConfig(user.tenant_id, id, {
        defaultWorkflowId: body.default_workflow_id, categoryOverrides: body.category_overrides,
      });
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // ── Workflows ──────────────────────────────────────────────────────────
  fastify.get('/workflows', async (request) => {
    const user = request.user;
    return { data: await PettiService.listWorkflows(user.tenant_id, user.sub) };
  });

  fastify.post('/workflows', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const body = workflowCreateSchema.parse(request.body);
    try {
      const workflow = await PettiService.createWorkflow(user.tenant_id, user.sub, {
        name: body.name, description: body.description, requiresDepartmentApproval: body.requires_department_approval,
      });
      return reply.status(201).send(workflow);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.patch('/workflows/:id', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = workflowUpdateSchema.parse(request.body);
    try {
      return await PettiService.updateWorkflow(user.tenant_id, id, {
        name: body.name, description: body.description, requiresDepartmentApproval: body.requires_department_approval,
      });
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.delete('/workflows/:id', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    try {
      await PettiService.deleteWorkflow(user.tenant_id, id);
      return reply.status(204).send();
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // ── Gateway status ───────────────────────────────────────────────────────
  // The real, single source of truth for "what will method:'gateway' do
  // right now" — read by the deposit forms (so the dropdown never offers a
  // provider that will just throw) and by the Gateways page (so it shows
  // this tenant's actual Settings config instead of a fabricated list).
  fastify.get('/gateway-status', async (request) => {
    const user = request.user;
    const active = await getActiveGateway(user.tenant_id);
    if (!active) return { configured: false, provider: null, label: null, sandbox: false, chargeSupported: false };
    return {
      configured: true,
      provider: active.id,
      label: CHARGE_CAPABLE_GATEWAYS[active.id] ?? active.id,
      sandbox: active.sandbox,
      chargeSupported: active.id in CHARGE_CAPABLE_GATEWAYS,
    };
  });

  // The full browsable catalog, not just the one active gateway — restores
  // the "see all our options" view PettiGateways.tsx used to fake (24
  // hardcoded providers, none of them real) with real per-tenant status
  // instead. No credentials in the response, ever — enabled/sandbox only.
  fastify.get('/gateway-catalog', async (request) => {
    const user = request.user;
    const configured = await getConfiguredGateways(user.tenant_id);
    return PETTI_RELEVANT_GATEWAYS.map(gw => ({
      ...gw,
      configured: !!configured[gw.id],
      enabled: !!configured[gw.id]?.enabled,
      sandbox: !!configured[gw.id]?.sandbox,
      chargeSupported: gw.id in CHARGE_CAPABLE_GATEWAYS,
    }));
  });

  // ── Deposits ───────────────────────────────────────────────────────────
  fastify.post('/wallets/:id/deposits', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = depositSchema.parse(request.body);
    try {
      const deposit = await PettiService.recordDeposit(user.tenant_id, user.sub, {
        walletId: id, amount: body.amount, method: body.method,
        gatewayProvider: body.gateway_provider, gatewayTxRef: body.gateway_tx_ref,
        reference: body.reference, note: body.note, payerMsisdn: body.payer_msisdn,
        fundingSource: body.funding_source, fundedByUserId: body.funded_by_user_id, fundedByName: body.funded_by_name,
      });
      await captureAfter(user.tenant_id, 'petti deposit', trx => FinanceAdapter.pettyTopup(trx, user.tenant_id, deposit.id), fastify.log);
      return reply.status(201).send(deposit);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // A pending gateway deposit (mobile-money "accepted" but not yet actually
  // settled — see petti.service.ts recordDeposit's doc comment / LENS-44)
  // only clears once a human has actually checked with the provider. No
  // automated webhook exists yet, so this manual action is what moves it
  // out of limbo instead of leaving it stuck pending forever.
  fastify.patch('/deposits/:id/reconcile', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = z.object({ outcome: z.enum(['confirmed', 'failed']), note: z.string().max(500).optional() }).parse(request.body);
    try {
      const deposit = await PettiService.confirmReconciledDeposit(user.tenant_id, user.sub, id, body.outcome, body.note);
      await captureAfter(user.tenant_id, 'petti deposit', trx => FinanceAdapter.pettyTopup(trx, user.tenant_id, id), fastify.log);
      return deposit;
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // ── Activity / audit log ─────────────────────────────────────────────────
  fastify.get('/activity', async (request) => {
    const user = request.user;
    const q = request.query as { wallet_id?: string; actor_id?: string; from?: string; to?: string; limit?: string; offset?: string };
    const { rows, total } = await PettiService.listActivity(user.tenant_id, {
      walletId: q.wallet_id, actorId: q.actor_id, from: q.from, to: q.to,
    }, { limit: q.limit ? Number(q.limit) : undefined, offset: q.offset ? Number(q.offset) : undefined });
    return { data: rows, total };
  });

  // ── Spend report ─────────────────────────────────────────────────────────
  fastify.get('/reports/spend', async (request) => {
    const user = request.user;
    const { from, to } = request.query as { from?: string; to?: string };
    return PettiService.getSpendReport(user.tenant_id, { from, to });
  });

  // ── Flags ────────────────────────────────────────────────────────────────
  // Raising is open to any tenant user with Petti access, same reasoning as
  // requesting a withdrawal — resolving is what's gated.
  fastify.post('/flags', async (request, reply) => {
    const user = request.user;
    const body = flagSchema.parse(request.body);
    try {
      const flag = await PettiService.raiseFlag(user.tenant_id, user.sub, {
        subjectType: body.subject_type, subjectId: body.subject_id, reason: body.reason,
      });
      return reply.status(201).send(flag);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.get('/flags', async (request) => {
    const user = request.user;
    const { wallet_id, status } = request.query as { wallet_id?: string; status?: string };
    return { data: await PettiService.listFlags(user.tenant_id, { walletId: wallet_id, status }) };
  });

  fastify.patch('/flags/:id/resolve', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = resolveFlagSchema.parse(request.body ?? {});
    try {
      return await PettiService.resolveFlag(user.tenant_id, user.sub, id, body.resolution_note);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  // ── Transfers (wallet-to-wallet) ────────────────────────────────────────
  fastify.post('/transfers', { preHandler: requireRole(...PETTI_FINANCE_ROLES) }, async (request, reply) => {
    const user = request.user;
    const body = transferSchema.parse(request.body);
    try {
      const transfer = await PettiService.transferBetweenWallets(user.tenant_id, user.sub, {
        fromWalletId: body.from_wallet_id, toWalletId: body.to_wallet_id, amount: body.amount, note: body.note,
      });
      return reply.status(201).send(transfer);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.get('/transfers', async (request) => {
    const user = request.user;
    const { wallet_id } = request.query as { wallet_id?: string };
    return { data: await PettiService.listTransfers(user.tenant_id, { walletId: wallet_id }) };
  });

  // ── Withdrawal requests ────────────────────────────────────────────────
  // Requesting is deliberately open to any tenant user with Petti access —
  // "the team can withdraw for petty cash" — not just PETTI_FINANCE_ROLES.
  // Approve/reject/disburse below check per-request authorization inside the
  // service (the resolved workflow's approver is a specific person, not a
  // platform role), so no requireRole preHandler gates them at the route.
  fastify.post('/wallets/:id/withdrawals', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = withdrawalRequestSchema.parse(request.body);
    try {
      const req = await PettiService.requestWithdrawal(user.tenant_id, { id: user.sub, role: user.role }, {
        walletId: id, amount: body.amount, category: body.category, purpose: body.purpose,
        payeeName: body.payee_name, onBehalfOfUserId: body.on_behalf_of_user_id,
      });
      void notifyPettiApprovers(user.tenant_id, req, user.sub);
      await captureAfter(user.tenant_id, 'petti withdrawal', trx => FinanceAdapter.pettyWithdrawal(trx, user.tenant_id, req.id), fastify.log);
      return reply.status(201).send(req);
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.get('/withdrawals', async (request) => {
    const user = request.user;
    const { wallet_id, status } = request.query as { wallet_id?: string; status?: string };
    return { data: await PettiService.listWithdrawalRequests(user.tenant_id, { walletId: wallet_id, status }) };
  });

  // ── Deposits (cross-wallet) ─────────────────────────────────────────────
  fastify.get('/deposits', async (request) => {
    const user = request.user;
    const { wallet_id, from, to } = request.query as { wallet_id?: string; from?: string; to?: string };
    return { data: await PettiService.listDeposits(user.tenant_id, { walletId: wallet_id, from, to }) };
  });

  // ── Transaction summary metrics (wallet/date/search filters, no pagination) ──
  fastify.get('/transactions/summary', async (request) => {
    const user = request.user;
    const q = request.query as {
      wallet_id?: string; type?: 'deposit' | 'withdrawal' | 'transfer'; category?: string;
      from?: string; to?: string; search?: string;
    };
    return PettiService.summarizeTransactions(user.tenant_id, {
      walletId: q.wallet_id, type: q.type, category: q.category,
      from: q.from, to: q.to, search: q.search,
    });
  });

  // ── Unified transaction ledger ──────────────────────────────────────────
  fastify.get('/transactions', async (request) => {
    const user = request.user;
    const q = request.query as {
      wallet_id?: string; type?: 'deposit' | 'withdrawal' | 'transfer'; status?: string; category?: string;
      from?: string; to?: string; search?: string; limit?: string; offset?: string;
    };
    const { rows, total } = await PettiService.listTransactions(user.tenant_id, {
      walletId: q.wallet_id, type: q.type, status: q.status, category: q.category,
      from: q.from, to: q.to, search: q.search,
    }, { limit: q.limit ? Number(q.limit) : undefined, offset: q.offset ? Number(q.offset) : undefined });
    return { data: rows, total };
  });

  fastify.post('/withdrawals/:id/approve', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    try {
      const approved = await PettiService.approveWithdrawal(user.tenant_id, { id: user.sub, role: user.role }, id);
      void resolvePettiPending(user.tenant_id, approved.id, 'Petty cash request awaiting approval');
      void emitDomainEventStandalone(user.tenant_id, {
        type: 'petti.withdrawal_approved', sourceApp: 'petti', entityType: 'petti_withdrawal', entityId: approved.id, actorId: user.sub,
        payload: { amount: Number(approved.amount), status: 'approved' },
      }).catch(err => console.error('[Petti] approved emit failed:', err?.message));
      void notifyPettiRequester(user.tenant_id, approved, user.sub, 'approved');
      // The next person in the chain: Finance releases what was approved.
      void NotificationService.notifyRoles(user.tenant_id, ['FINANCE'], {
        app: 'petti', type: 'task', title: 'Petty cash approved — ready to release',
        message: `${approved.ref ?? 'A request'} — ${pettiMoney(approved.amount)}: ${approved.purpose}`,
        link: '/petti', entityType: 'petti_withdrawal', entityId: approved.id, entityLabel: approved.ref ?? undefined,
      }, { exceptUserId: user.sub });
      await captureAfter(user.tenant_id, 'petti withdrawal', trx => FinanceAdapter.pettyWithdrawal(trx, user.tenant_id, approved.id), fastify.log);
      return approved;
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.post('/withdrawals/:id/reject', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    const body = rejectSchema.parse(request.body ?? {});
    try {
      const rejected = await PettiService.rejectWithdrawal(user.tenant_id, { id: user.sub, role: user.role }, id, body.reason);
      void resolvePettiPending(user.tenant_id, rejected.id, 'Petty cash request awaiting approval');
      void notifyPettiRequester(user.tenant_id, rejected, user.sub, 'rejected');
      await captureAfter(user.tenant_id, 'petti withdrawal', trx => FinanceAdapter.pettyWithdrawal(trx, user.tenant_id, rejected.id), fastify.log);
      return rejected;
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.post('/withdrawals/:id/disburse', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    try {
      const disbursed: any = await PettiService.disburseWithdrawal(user.tenant_id, { id: user.sub, role: user.role }, id);
      // The service returns the updated request on some paths and a wrapper
      // on others; either way the request id is the one in the URL.
      const disbursedReq = disbursed?.requested_by ? disbursed : (disbursed?.request?.requested_by ? disbursed.request : null);
      void resolvePettiPending(user.tenant_id, id, 'Petty cash approved — ready to release');
      void emitDomainEventStandalone(user.tenant_id, {
        type: 'petti.withdrawal_disbursed', sourceApp: 'petti', entityType: 'petti_withdrawal', entityId: id, actorId: user.sub,
        payload: { amount: Number(disbursedReq?.amount ?? 0), status: 'disbursed' },
      }).catch(err => console.error('[Petti] disbursed emit failed:', err?.message));
      if (disbursedReq) void notifyPettiRequester(user.tenant_id, disbursedReq, user.sub, 'disbursed');
      await captureAfter(user.tenant_id, 'petti withdrawal', trx => FinanceAdapter.pettyWithdrawal(trx, user.tenant_id, id), fastify.log);
      return disbursed;
    } catch (e: any) {
      return sendServiceError(reply, e);
    }
  });

  fastify.get('/withdrawals/:id/voucher.pdf', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    try {
      const pdf = await PettiService.renderWithdrawalVoucherPdf(user.tenant_id, id);
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `inline; filename="petty-cash-voucher-${id}.pdf"`);
      return reply.send(pdf);
    } catch (e: any) {
      return reply.status(404).send({ error: e.message });
    }
  });
}
