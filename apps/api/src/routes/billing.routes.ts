import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client.js';
import type { PackagesTable } from '../db/client.js';
import { requireRoleOrOrgPermission, ORG_PERMISSIONS } from '../lib/org-rbac.js';
import { PaymentsIntegration } from '../integrations/payments.js';
import { PettiService } from '../services/petti.service.js';
import { generatePeriodInvoice, settleInvoiceFromGateway, addProductSubscription, cancelProductSubscription } from '../services/subscription-billing.service.js';
import { PaymentGateway } from '../integrations/payment-gateway.js';
import { env } from '../config/env.js';
import { trustedRedirectOrigin } from '../lib/webauthn-config.js';
import { changePlan, previewPlanChange, getPlanChangeHistory } from '../services/plan-change.service.js';
import * as EsbService from '../services/esb.service.js';
import { z } from 'zod';
import {
  createFreightPilotCheckout, freightPreviewPeriod, freightStatementPeriod, generateFreightInvoiceDraft, getFreightPilotRate,
  getFreightPilotDraft, getFreightPricingVersions, getFreightStatement, getFreightUsagePreview, listFreightPilotDrafts,
  verifyFreightPilotPayment,
} from '../services/freight-usage-preview.service.js';

const MGMT = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'] as const;

function luhnValid(digits: string): boolean {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = parseInt(digits[i], 10);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}

function cardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^5[1-5]/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  return 'Card';
}

// Backs Workspace ▸ Subscription ▸ Payments/Billing — previously PAYMENT_HISTORY
// and payment-method rows were hardcoded fixtures with no backend at all.
// Real card numbers/CVCs are validated then immediately discarded (only brand/
// last4/expiry — the non-sensitive descriptor fields — are ever persisted),
// same convention as onboarding.service.ts's use of PaymentsIntegration.
export default async function billingRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // ── Payment methods ──────────────────────────────────────────────

  fastify.get('/payment-methods', async (request) => {
    const user = request.user;
    const methods = await withTenant(user.tenant_id, (trx) =>
      trx.selectFrom('payment_methods').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('is_default', 'desc').orderBy('created_at', 'desc')
        .execute()
    );
    // A wallet's balance moves independently of this row (deposits,
    // disbursements elsewhere in Petti) — read live rather than cached, same
    // as Petti's own dashboard, so "can I actually pay with this" is never stale.
    return Promise.all(methods.map(async (m) => {
      if (m.type !== 'petti_wallet' || !m.petti_wallet_id) return m;
      const wallet = await withTenant(user.tenant_id, (trx) =>
        trx.selectFrom('petti_wallets').selectAll().where('id', '=', m.petti_wallet_id!).executeTakeFirst()
      );
      if (!wallet) return { ...m, wallet_balance: null, wallet_currency: null, wallet_status: 'missing' as const };
      const balance = await PettiService.getWalletBalance(user.tenant_id, wallet.gl_account_id);
      return { ...m, wallet_balance: balance, wallet_currency: wallet.currency, wallet_status: wallet.status };
    }));
  });

  fastify.post<{
    Body: { type?: 'card' | 'mobile_money' | 'bank' | 'petti_wallet'; card_number?: string; card_expiry?: string; card_cvc?: string; label?: string; phone?: string; provider?: string; petti_wallet_id?: string }
  }>('/payment-methods', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) }, async (request, reply) => {
    const user = request.user;
    const b = request.body;
    const type = b.type ?? 'card';

    let brand: string | null = null, last4: string | null = null, expMonth: number | null = null, expYear: number | null = null, label = b.label ?? '';
    let pettiWalletId: string | null = null;

    if (type === 'card') {
      const digits = (b.card_number || '').replace(/\s/g, '');
      if (digits.length < 13 || digits.length > 19 || !luhnValid(digits)) {
        reply.status(400);
        return { error: 'Invalid card number' };
      }
      const match = /^(\d{2})\/(\d{2})$/.exec(b.card_expiry || '');
      if (!match) {
        reply.status(400);
        return { error: 'Expiry must be in MM/YY format' };
      }
      if (!b.card_cvc || !/^\d{3,4}$/.test(b.card_cvc)) {
        reply.status(400);
        return { error: 'Invalid CVC' };
      }
      brand = cardBrand(digits);
      last4 = digits.slice(-4);
      expMonth = parseInt(match[1], 10);
      expYear = 2000 + parseInt(match[2], 10);
      label = label || `${brand} •••• ${last4}`;
      // Raw card_number/card_cvc are never stored — only the descriptor above.
    } else if (type === 'mobile_money') {
      const phone = (b.phone || '').replace(/\D/g, '');
      if (phone.length < 9) {
        reply.status(400);
        return { error: 'Invalid mobile money number' };
      }
      last4 = phone.slice(-4);
      brand = b.provider || 'Mobile Money';
      label = label || `${brand} •••• ${last4}`;
    } else if (type === 'petti_wallet') {
      if (!b.petti_wallet_id) {
        reply.status(400);
        return { error: 'Choose which wallet this payment method draws from.' };
      }
      const wallet = await withTenant(user.tenant_id, (trx) =>
        trx.selectFrom('petti_wallets').selectAll().where('id', '=', b.petti_wallet_id!).where('tenant_id', '=', user.tenant_id).executeTakeFirst()
      );
      if (!wallet) {
        reply.status(404);
        return { error: 'Wallet not found.' };
      }
      if (wallet.status !== 'active') {
        reply.status(400);
        return { error: `"${wallet.name}" is closed.` };
      }
      pettiWalletId = wallet.id;
      brand = 'Petti Wallet';
      label = label || `Petti — ${wallet.name}`;
    } else {
      if (!label) {
        reply.status(400);
        return { error: 'Label is required for a bank payment method' };
      }
    }

    return withTenant(user.tenant_id, async (trx) => {
      const existingCount = await trx.selectFrom('payment_methods').select(({ fn }) => fn.countAll<number>().as('c'))
        .where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const method = await trx.insertInto('payment_methods').values({
        tenant_id: user.tenant_id, created_by: user.sub, type, label, brand, last4,
        exp_month: expMonth, exp_year: expYear, petti_wallet_id: pettiWalletId,
        is_default: Number(existingCount?.c ?? 0) === 0,
      }).returningAll().executeTakeFirstOrThrow();
      reply.status(201);
      return method;
    });
  });

  // HUD-0097 (addendum): a wrong/stale id crashed instead of 404ing — a
  // multi-line-chain miss from the original sweep — and worse, since every
  // other method's is_default was already cleared first, a crash here left
  // the tenant with no default payment method at all. Fixed by checking
  // existence before touching any row.
  fastify.patch<{ Params: { id: string } }>('/payment-methods/:id/default', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) }, async (request, reply) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const existing = await trx.selectFrom('payment_methods').select('id')
        .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!existing) return reply.status(404).send({ error: 'Payment method not found' });
      await trx.updateTable('payment_methods').set({ is_default: false }).where('tenant_id', '=', user.tenant_id).execute();
      return trx.updateTable('payment_methods').set({ is_default: true })
        .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirstOrThrow();
    });
  });

  fastify.delete<{ Params: { id: string } }>('/payment-methods/:id', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) }, async (request, reply) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      await trx.deleteFrom('payment_methods').where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).execute();
      reply.status(204);
      return null;
    });
  });

  // ── Subscription invoices ────────────────────────────────────────

  fastify.get('/invoices', async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, (trx) =>
      trx.selectFrom('subscription_invoices').selectAll()
        .where('tenant_id', '=', user.tenant_id)
        .orderBy('period_start', 'desc')
        .execute()
    );
  });

  // Ensures the current billing period has a real invoice row, generated from
  // the tenant's actual plan + active seat count (packages.price_per_seat) —
  // idempotent, so calling it on every Billing tab load is safe.
  fastify.post('/invoices/generate', { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) }, async (request, reply) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      try {
        const { invoice, created } = await generatePeriodInvoice(trx, user.tenant_id);
        if (created) reply.status(201);
        return invoice;
      } catch (err: any) {
        reply.status(err.message === 'Tenant not found' ? 404 : 400);
        return { error: err.message };
      }
    });
  });

  fastify.post<{ Params: { id: string }; Body: { payment_method_id: string } }>(
    '/invoices/:id/pay',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) },
    async (request, reply) => {
      const user = request.user;
      return withTenant(user.tenant_id, async (trx) => {
        const invoice = await trx.selectFrom('subscription_invoices').selectAll()
          .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!invoice) {
          reply.status(404);
          return { error: 'Invoice not found' };
        }
        if (invoice.status === 'paid') {
          reply.status(400);
          return { error: 'Invoice is already paid' };
        }
        const method = await trx.selectFrom('payment_methods').selectAll()
          .where('id', '=', request.body.payment_method_id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!method) {
          reply.status(404);
          return { error: 'Payment method not found' };
        }

        let txRef: string;

        if (method.type === 'petti_wallet') {
          // A real internal deduction, not a simulated external charge — see
          // PettiService.payFromWalletDirect's own comment for why that's a
          // meaningful distinction here specifically (it's genuine money
          // this platform already tracks, unlike a card/mobile-money charge
          // Hudumika has no live merchant credentials to actually place).
          if (!method.petti_wallet_id) {
            reply.status(400);
            return { error: 'This payment method has no wallet attached.' };
          }
          try {
            const result = await PettiService.payFromWalletDirect(user.tenant_id, { id: user.sub, role: user.role }, {
              walletId: method.petti_wallet_id,
              amount: invoice.amount,
              currency: invoice.currency,
              category: 'SUBSCRIPTION',
              purpose: `Hudumika subscription ${invoice.invoice_number} — ${invoice.plan_code} plan, ${invoice.seats} seat${invoice.seats === 1 ? '' : 's'}`,
            });
            txRef = `PETTI-${result.withdrawalRequestId}`;
          } catch (err: any) {
            reply.status(402);
            return { error: err.message || 'Payment failed' };
          }
        } else if (PaymentGateway.isConfigured()) {
          // A live gateway exists, so a card/mobile-money invoice must be paid
          // through its hosted checkout — the simulated charge below would mark
          // it paid without any money moving.
          reply.status(409);
          return { error: 'USE_CHECKOUT', message: 'Pay this invoice through the secure checkout.' };
        } else {
          if (env.APP_ENV === 'production') {
            return reply.status(503).send({
              error: 'PAYMENT_NOT_CONFIGURED',
              message: 'Online payments are unavailable. Please contact your workspace administrator.',
            });
          }
          // Simulated charge, same house convention as onboarding — no live
          // gateway is wired up, but the result genuinely reflects the stored
          // method (a mobile_money method routes through the mpesa branch).
          const result = PaymentsIntegration.simulateCharge(invoice.amount, {
            method: method.type === 'mobile_money' ? 'mpesa' : 'card',
            card_number: method.type === 'card' ? `0000000000000${method.last4}` : undefined,
            card_expiry: method.type === 'card' && method.exp_month && method.exp_year ? `${String(method.exp_month).padStart(2, '0')}/${String(method.exp_year).slice(-2)}` : undefined,
            card_cvc: method.type === 'card' ? '123' : undefined,
            mobile_number: method.type === 'mobile_money' ? `255700000${method.last4}` : undefined,
          } as any);

          if (!result.success) {
            reply.status(402);
            return { error: result.error || 'Payment failed' };
          }
          txRef = result.tx_ref;
        }

        const updated = await trx.updateTable('subscription_invoices')
          .set({ status: 'paid', paid_at: new Date(), payment_method_id: method.id, tx_ref: txRef })
          .where('id', '=', invoice.id)
          .returningAll().executeTakeFirstOrThrow();
        return updated;
      });
    }
  );

  // Hosted checkout: returns a gateway payment link for this invoice. The
  // customer pays on the gateway's page (no card data touches this app); the
  // signed webhook and GET /invoices/:id/verify then mark the invoice paid.
  fastify.post<{ Params: { id: string } }>(
    '/invoices/:id/checkout',
    { preHandler: requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT) },
    async (request, reply) => {
      const user = request.user;
      if (!PaymentGateway.isConfigured()) {
        return reply.status(501).send({ error: 'GATEWAY_NOT_CONFIGURED', message: 'Online payment is not configured for this platform yet.' });
      }
      const found = await withTenant(user.tenant_id, async (trx) => {
        const invoice = await trx.selectFrom('subscription_invoices').selectAll()
          .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
        if (!invoice) return null;
        const tenant = await trx.selectFrom('tenants').select('name').where('id', '=', user.tenant_id).executeTakeFirst();
        return { invoice, tenantName: tenant?.name ?? '' };
      });
      if (!found) return reply.status(404).send({ error: 'Invoice not found' });
      const { invoice } = found;
      if (invoice.status === 'paid') return reply.status(400).send({ error: 'Invoice is already paid' });
      if (invoice.status === 'cancelled') return reply.status(400).send({ error: 'Invoice is cancelled' });

      // A fresh reference per attempt: the gateway rejects a reused tx_ref, and a
      // retry after an abandoned checkout must not collide with the first.
      const txRef = `HUD-${invoice.invoice_number}-${Date.now().toString(36)}`;
      const appBase = (env.PUBLIC_APP_URL ?? env.OPS_BOARD_URL).replace(/\/$/, '');
      try {
        const { url } = await PaymentGateway.createCheckout({
          txRef, amount: Number(invoice.amount), currency: invoice.currency, email: user.email ?? '', name: user.name ?? found.tenantName,
          redirectUrl: `${appBase}/workspace/billing?invoice=${invoice.id}`, title: `Hudumika ${invoice.invoice_number}`,
          meta: { invoice_id: invoice.id, tenant_id: user.tenant_id },
        });
        await withTenant(user.tenant_id, (trx) => trx.updateTable('subscription_invoices')
          .set({ gateway: PaymentGateway.name, gateway_ref: txRef, checkout_url: url, updated_at: new Date() })
          .where('id', '=', invoice.id).where('tenant_id', '=', user.tenant_id).execute());
        return { checkout_url: url };
      } catch (err: any) {
        return reply.status(502).send({ error: 'GATEWAY_ERROR', message: err.message || 'Could not start checkout' });
      }
    },
  );

  // Called when the customer returns from the gateway: asks the gateway for the
  // real result rather than trusting the redirect's query string.
  fastify.get<{ Params: { id: string } }>('/invoices/:id/verify', async (request, reply) => {
    const user = request.user;
    const invoice = await withTenant(user.tenant_id, (trx) => trx.selectFrom('subscription_invoices').selectAll()
      .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirst());
    if (!invoice) return reply.status(404).send({ error: 'Invoice not found' });
    if (invoice.status !== 'paid' && invoice.gateway_ref && PaymentGateway.isConfigured()) {
      try {
        const verification = await PaymentGateway.verifyByReference(invoice.gateway_ref);
        await settleInvoiceFromGateway(user.tenant_id, invoice.id, PaymentGateway.name, verification);
      } catch (err: any) {
        request.log.warn({ err: err.message }, 'invoice verify against gateway failed');
      }
    }
    return withTenant(user.tenant_id, (trx) => trx.selectFrom('subscription_invoices').selectAll()
      .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirstOrThrow());
  });

  fastify.get<{ Params: { id: string } }>('/invoices/:id/download', async (request, reply) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const invoice = await trx.selectFrom('subscription_invoices').selectAll()
        .where('id', '=', request.params.id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!invoice) {
        reply.status(404);
        return { error: 'Invoice not found' };
      }
      const tenant = await trx.selectFrom('tenants').select('name').where('id', '=', user.tenant_id).executeTakeFirst();
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${invoice.invoice_number}</title>
        <style>body{font-family:system-ui,sans-serif;padding:40px;color:#1f2937}h1{font-size:20px}table{width:100%;margin-top:20px;border-collapse:collapse}td{padding:8px 0;border-bottom:1px solid #e5e7eb}</style>
        </head><body>
        <h1>Hudumika Subscription Invoice</h1>
        <p><strong>${tenant?.name ?? ''}</strong></p>
        <table>
          <tr><td>Invoice #</td><td>${invoice.invoice_number}</td></tr>
          <tr><td>Plan</td><td>${invoice.plan_code} (${invoice.seats} seat${invoice.seats === 1 ? '' : 's'})</td></tr>
          <tr><td>Period</td><td>${invoice.period_start} – ${invoice.period_end}</td></tr>
          <tr><td>Due date</td><td>${invoice.due_date}</td></tr>
          <tr><td>Status</td><td>${invoice.status.toUpperCase()}${invoice.paid_at ? ` on ${new Date(invoice.paid_at).toLocaleDateString()}` : ''}</td></tr>
          <tr><td>Amount</td><td>${invoice.currency} ${Number(invoice.amount).toFixed(2)}</td></tr>
          ${invoice.tx_ref ? `<tr><td>Transaction Ref</td><td>${invoice.tx_ref}</td></tr>` : ''}
        </table>
        </body></html>`;
      reply.header('Content-Type', 'text/html');
      reply.header('Content-Disposition', `attachment; filename="${invoice.invoice_number}.html"`);
      return html;
    });
  });

  // ── Plan changes (upgrade / downgrade / cycle switch) ───────────

  const planChangeSchema = z.object({
    plan: z.string().min(1).max(50),
    billing_cycle: z.enum(['monthly', 'annual']).optional(),
    reason: z.string().max(500).optional(),
  });

  fastify.post('/plan-change', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const user = request.user;
    const body = planChangeSchema.parse(request.body);

    const result = await changePlan({
      tenantId: user.tenant_id,
      toPlan: body.plan as any,
      toCycle: body.billing_cycle,
      reason: body.reason ?? 'Self-service plan change',
      initiatedBy: user.sub,
    });

    if (!result.success) {
      const status = result.code === 'CURRENCY_CHANGE_REQUIRES_REVIEW' ? 409 : result.code === 'SEAT_LIMIT_EXCEEDED' ? 422 : 400;
      return reply.status(status).send({ error: result.error, code: result.code });
    }
    return result;
  });

  /** What changing to this plan would charge today, shown before the customer confirms. */
  fastify.get('/plan-change/preview', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    const q = planChangeSchema.pick({ plan: true, billing_cycle: true }).parse(request.query);
    return { data: await previewPlanChange(request.user.tenant_id, q.plan, q.billing_cycle) };
  });

  fastify.get('/plan-changes', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    const history = await getPlanChangeHistory(request.user.tenant_id);
    return { data: history };
  });

  // ── Additional product subscriptions (migration 683/685) ────────
  //
  // Independent of the tenant's base hudumika_business plan above — these
  // cover standalone commercial products (ClearOS today; SEAL/HuduFreight/
  // CargoTracker once each has its own readiness work done). A tenant can
  // hold any number of these at once, each separately priced, billed on the
  // tenant's existing billing_anniversary_day, and independently cancellable.

  fastify.get('/currency-change', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async request => {
    const tenantId = request.user.tenant_id;
    const data = await withTenant(tenantId, trx => trx.selectFrom('subscription_currency_changes')
      .select(['to_plan', 'currency', 'effective_at', 'status', 'blocked_reason'])
      .where('tenant_id', '=', tenantId).where('status', 'in', ['scheduled', 'blocked']).executeTakeFirst());
    return { data: data ?? null };
  });

  fastify.delete('/currency-change', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const tenantId = request.user.tenant_id;
    await withTenant(tenantId, async trx => {
      await trx.selectFrom('tenants').select('id').where('id', '=', tenantId).forUpdate().executeTakeFirstOrThrow();
      await trx.deleteFrom('subscription_currency_changes')
        .where('tenant_id', '=', tenantId).where('status', 'in', ['scheduled', 'blocked']).execute();
    });
    return reply.status(204).send();
  });

  fastify.get('/products', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const products = await trx.selectFrom('commercial_products').selectAll()
        .where('standalone_purchasable', '=', true)
        .where('product_key', '!=', 'hudumika_business')
        .execute();
      const subs = await trx.selectFrom('tenant_product_subscriptions').selectAll()
        .where('tenant_id', '=', user.tenant_id).execute();
      const pkgCodes = products.map(p => p.default_package_code).filter((c): c is string => !!c);
      const pkgs = pkgCodes.length
        ? await trx.selectFrom('packages').select(['code', 'currency', 'price_flat_monthly', 'price_flat_annual']).where('code', 'in', pkgCodes).execute()
        : [];
      return {
        data: products.map(p => ({
          ...p,
          pricing: pkgs.find(pkg => pkg.code === p.default_package_code) ?? null,
          subscription: subs.find(s => s.commercial_product_id === p.id) ?? null,
        })),
      };
    });
  });

  fastify.get('/rate-cards/freight-forwarder', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async () => {
    const [current] = await getFreightPricingVersions(false);
    return { data: current ?? null };
  });

  fastify.get('/freight-usage-pilot', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async request => {
    const tenantId = request.user.tenant_id;
    const data = await withTenant(tenantId, trx => trx.selectFrom('freight_usage_pilot')
      .select(['invited_at', 'accepted_at', 'starts_at', 'rate_revision'])
      .where('tenant_id', '=', tenantId).executeTakeFirst());
    return { data: data ?? null };
  });

  fastify.post('/freight-usage-pilot/accept', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const parsed = z.object({ revision: z.number().int().positive() }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Review the current rate card before accepting.' });
    const { tenant_id: tenantId, sub } = request.user;
    if (!z.string().uuid().safeParse(sub).success) return reply.status(403).send({ error: 'Sign in to accept the pilot invitation.' });

    const invitation = await withTenant(tenantId, trx => trx.selectFrom('freight_usage_pilot')
      .select(['invited_at', 'accepted_at', 'starts_at', 'rate_revision'])
      .where('tenant_id', '=', tenantId).executeTakeFirst());
    if (!invitation) return reply.status(404).send({ error: 'This workspace has no pilot invitation.' });
    if (invitation.accepted_at) return { data: invitation };

    const [rateCard] = await getFreightPricingVersions(false);
    if (!rateCard || rateCard.revision !== parsed.data.revision) {
      return reply.status(409).send({ error: 'The rate card changed. Reload Billing and review the current rates.' });
    }
    const now = new Date();
    const startsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const data = await withTenant(tenantId, async trx => {
      const saved = await trx.updateTable('freight_usage_pilot')
        .set({ accepted_by: sub, accepted_at: now, starts_at: startsAt, rate_revision: rateCard.revision })
        .where('tenant_id', '=', tenantId).where('accepted_at', 'is', null)
        .returning(['invited_at', 'accepted_at', 'starts_at', 'rate_revision']).executeTakeFirst();
      return saved ?? trx.selectFrom('freight_usage_pilot').select(['invited_at', 'accepted_at', 'starts_at', 'rate_revision'])
        .where('tenant_id', '=', tenantId).executeTakeFirstOrThrow();
    });
    return { data };
  });

  fastify.get('/usage-statement/freight-forwarder', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const period = freightStatementPeriod.safeParse(request.query);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    if (!period.success || period.data.to > tomorrow) {
      return reply.status(400).send({ error: 'Enter a UTC period of 1 to 366 days ending no later than tomorrow, exclusive.' });
    }
    const tenantId = request.user.tenant_id;
    const pilot = period.data.mode === 'pilot' ? await getFreightPilotRate(tenantId, period.data.from) : null;
    if (period.data.mode === 'pilot' && !pilot) {
      return reply.status(409).send({ error: 'Choose a period starting on or after your accepted pilot start date.' });
    }
    const statement = await getFreightStatement(tenantId, period.data, pilot ?? undefined);
    if (!statement) return reply.status(422).send({ error: 'Select a shorter period to estimate this volume.' });
    return statement;
  });

  fastify.get('/usage-invoice-drafts/freight-forwarder/pilot', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async request => {
    return { data: await listFreightPilotDrafts(request.user.tenant_id) };
  });

  fastify.get('/usage-invoice-drafts/freight-forwarder/pilot/:id', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'Invalid invoice draft ID.' });
    const draft = await getFreightPilotDraft(request.user.tenant_id, params.data.id);
    if (!draft) return reply.status(404).send({ error: 'Pilot invoice draft not found.' });
    return draft;
  });

  fastify.post('/usage-invoice-drafts/freight-forwarder/pilot/:id/checkout', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'Invalid invoice draft ID.' });
    const user = request.user;

    const profile = await withTenant(user.tenant_id, trx =>
      trx.selectFrom('users').select(['email', 'name']).where('id', '=', user.sub).executeTakeFirst()
    );
    const email = profile?.email ?? user.email ?? 'billing@hudumika.com';
    const name = profile?.name ?? 'Workspace Admin';
    const origin = trustedRedirectOrigin(request.headers.origin || request.headers.referer);
    const redirectUrl = `${origin}/subscription?freight_pilot_invoice=${params.data.id}`;

    const result = await createFreightPilotCheckout(user.tenant_id, params.data.id, email, name, redirectUrl);
    if (result.outcome === 'not_found') return reply.status(404).send({ error: 'Pilot invoice draft not found.' });
    if (result.outcome === 'already_paid') return reply.status(409).send({ error: 'This invoice is already paid.' });
    if (result.outcome === 'nothing_to_charge') return reply.status(422).send({ error: 'This invoice has nothing to charge.' });
    return { url: result.url };
  });

  fastify.post('/usage-invoice-drafts/freight-forwarder/pilot/:id/verify', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'Invalid invoice draft ID.' });

    const result = await verifyFreightPilotPayment(request.user.tenant_id, params.data.id);
    if (result.outcome === 'not_found') return reply.status(404).send({ error: 'Pilot invoice draft not found.' });
    if (result.outcome === 'not_invoiced') return reply.status(409).send({ error: 'Start checkout before verifying payment.' });
    if (result.outcome === 'not_successful') return reply.status(402).send({ error: 'Payment not confirmed.' });
    if (result.outcome === 'amount_mismatch') return reply.status(409).send({ error: 'The confirmed payment does not match this invoice.' });
    return { status: result.outcome === 'paid' || result.outcome === 'already_paid' ? 'paid' : result.outcome };
  });

  fastify.post('/usage-invoice-drafts/freight-forwarder', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const period = freightStatementPeriod.safeParse(request.body);
    const today = new Date().toISOString().slice(0, 10);
    if (!period.success || period.data.to > today) {
      return reply.status(400).send({ error: 'Choose a completed UTC period of 1 to 366 days.' });
    }
    if (!z.string().uuid().safeParse(request.user.sub).success) {
      return reply.status(403).send({ error: 'Sign in as a billing manager to save an invoice draft.' });
    }
    const tenantId = request.user.tenant_id;
    const pilot = period.data.mode === 'pilot' ? await getFreightPilotRate(tenantId, period.data.from) : null;
    if (period.data.mode === 'pilot' && !pilot) {
      return reply.status(409).send({ error: 'Choose a period starting on or after your accepted pilot start date.' });
    }
    const result = await generateFreightInvoiceDraft(tenantId, request.user.sub, period.data, pilot ?? undefined);
    if (result.outcome === 'volume_limit') return reply.status(422).send({ error: 'Select a shorter period to draft this volume.' });
    if (result.outcome === 'no_priced_usage') return reply.status(422).send({ error: 'This period has no recorded usage with an effective rate.' });
    return reply.status(result.created ? 201 : 200).send(result.draft);
  });

  fastify.get('/usage-preview/freight-forwarder', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const period = freightPreviewPeriod.safeParse(request.query);
    if (!period.success) {
      return reply.status(400).send({ error: 'Provide from and to as YYYY-MM-DD dates, 1 to 366 days apart.' });
    }
    return getFreightUsagePreview(request.user.tenant_id, period.data);
  });

  fastify.post('/products/:productKey/subscribe', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const user = request.user;
    const { productKey } = request.params as { productKey: string };
    // No package_code accepted from the request at all — the price a
    // tenant pays is never client-supplied. addProductSubscription resolves
    // it itself from commercial_products.default_package_code.
    try {
      const result = await withTenant(user.tenant_id, (trx) =>
        addProductSubscription(trx, user.tenant_id, productKey)
      );
      return result;
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  fastify.post('/products/:productKey/cancel', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const user = request.user;
    const { productKey } = request.params as { productKey: string };
    const body = z.object({ at_period_end: z.boolean().optional() }).parse(request.body ?? {});
    try {
      const result = await withTenant(user.tenant_id, (trx) =>
        cancelProductSubscription(trx, user.tenant_id, productKey, { atPeriodEnd: body.at_period_end ?? true })
      );
      return result;
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  // -----------------------------------------------------------------------
  // External Services Balance (ESB)
  // -----------------------------------------------------------------------

  fastify.get('/esb/balance', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    return EsbService.getBalance(request.user.tenant_id);
  });

  fastify.get('/esb/statement', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    const q = request.query as { limit?: string; offset?: string };
    const limit = Math.min(Number(q.limit) || 50, 200);
    const offset = Math.max(Number(q.offset) || 0, 0);
    const entries = await EsbService.getStatement(request.user.tenant_id, limit, offset);
    return { data: entries };
  });

  fastify.get('/esb/pending', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request) => {
    const ops = await EsbService.getPendingOperations(request.user.tenant_id);
    return { data: ops };
  });

  const topUpCheckoutSchema = z.object({
    amount: z.number().min(1000).max(10_000_000),
  });

  fastify.post('/esb/top-up/checkout', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const user = request.user;
    const body = topUpCheckoutSchema.parse(request.body);

    const profile = await withTenant(user.tenant_id, trx =>
      trx.selectFrom('users').select(['email', 'name']).where('id', '=', user.sub).executeTakeFirst()
    );
    const email = profile?.email ?? user.email ?? 'billing@hudumika.com';
    const name = profile?.name ?? 'Workspace Admin';
    // trustedRedirectOrigin: never build a payment gateway's post-checkout
    // redirect straight from a client-supplied header — see its own doc
    // comment (lib/webauthn-config.ts) for the open-redirect this closes.
    const origin = trustedRedirectOrigin(request.headers.origin || request.headers.referer);
    const redirectUrl = `${origin}/subscription?esb_topup=1`;

    const checkout = await EsbService.createTopUpCheckout({
      tenantId: user.tenant_id,
      amount: body.amount,
      email,
      name,
      redirectUrl,
      initiatedBy: user.sub,
    });
    return checkout;
  });

  const topUpVerifySchema = z.object({
    tx_ref: z.string().min(1).max(200),
  });

  fastify.post('/esb/top-up/verify', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, ...MGMT)],
  }, async (request, reply) => {
    const user = request.user;
    const body = topUpVerifySchema.parse(request.body);

    const verification = await PaymentGateway.verifyByReference(body.tx_ref);
    if (!verification.ok) {
      return reply.status(402).send({ error: 'Payment not confirmed', status: verification.status });
    }

    const result = await EsbService.topUp({
      tenantId: user.tenant_id,
      amount: verification.amount!,
      gatewayTxRef: body.tx_ref,
      gatewayTxId: verification.transactionId ? String(verification.transactionId) : undefined,
      gatewayProvider: 'flutterwave',
      initiatedBy: user.sub,
    });

    if (!result.success) {
      return reply.status(400).send({ error: result.error });
    }
    return { success: true, postingId: result.postingId, newBalance: result.newBalance };
  });

  fastify.post('/esb/refund', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN')],
  }, async (request, reply) => {
    const body = z.object({ operationId: z.string().uuid(), amount: z.number().min(1), description: z.string().min(1).max(500) }).parse(request.body);
    const result = await EsbService.refund(request.user.tenant_id, body.operationId, body.amount, body.description, request.user.sub);
    if (!result.success) return reply.status(400).send({ error: result.error ?? 'Refund failed' });
    return result;
  });

  // ─── Service metering overview (for the billing/subscription UI) ──

  fastify.get('/esb/service-overview', {
    preHandler: [requireRoleOrOrgPermission(ORG_PERMISSIONS.BILLING_MANAGE, 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN')],
  }, async (request) => {
    const { getServiceConfig } = await import('../lib/provider-metering.js');
    const tenantId = request.user.tenant_id;
    const [ai, sms] = await Promise.all([
      getServiceConfig(tenantId, 'ai'),
      getServiceConfig(tenantId, 'sms'),
    ]);
    return { services: [ai, sms] };
  });

  // ─── Activation Progress ──────────────────────────────────────────

  fastify.get('/activation/progress', async (request) => {
    const { ActivationService } = await import('../services/activation.service.js');
    return ActivationService.getProgress(request.user.tenant_id);
  });

  // ─── Feature Flags (tenant-facing read) ───────────────────────────

  fastify.get('/feature-flags', async (request) => {
    return withTenant(request.user.tenant_id, trx =>
      trx.selectFrom('tenant_feature_flags')
        .select(['flag_key', 'enabled', 'config', 'expires_at'])
        .where('tenant_id', '=', request.user.tenant_id)
        .execute()
    );
  });
}
