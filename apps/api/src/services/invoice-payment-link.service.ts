import { withTenant, type Database } from '../db/client.js';
import type { Transaction } from 'kysely';
import { sql } from 'kysely';
import { invoiceGrandTotal } from './invoice-totals.js';
import { env } from '../config/env.js';
import { hudupayMode } from '../lib/hudupay.js';
import { getActiveGateway, getConfiguredGateways, getGatewayConfig } from '../lib/payment-gateway.js';
import type { InvoicePaymentSummary } from '@hudumika/types';

export const GATEWAY_NAMES: Record<string, string> = {
  stripe: 'Stripe', flutterwave: 'Flutterwave', paystack: 'Paystack',
  mpesa: 'M-Pesa', vodacom: 'Vodacom M-Pesa', tigopesa: 'Tigo Pesa',
  airtel: 'Airtel Money', selcom: 'Selcom', azampay: 'Azam Pay',
  halotel: 'HaloPesa', razorpay: 'Razorpay', paypal: 'PayPal',
  square: 'Square', bank: 'Bank Transfer',
};

export const CHECKOUT_SUPPORTED = new Set(['stripe', 'flutterwave', 'paystack']);

const GATEWAY_CATEGORIES: Record<string, 'card' | 'mobile' | 'bank'> = {
  stripe: 'card', flutterwave: 'card', paystack: 'card', razorpay: 'card', paypal: 'card', square: 'card',
  mpesa: 'mobile', vodacom: 'mobile', tigopesa: 'mobile', airtel: 'mobile', selcom: 'mobile', azampay: 'mobile', halotel: 'mobile',
  bank: 'bank',
};

export class GatewayCheckoutError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export function hudumikaAppBaseUrl(): string {
  return (env.PUBLIC_APP_URL || (env.APP_ENV === 'production' ? 'https://app.hudumika.com' : 'http://localhost:5173')).replace(/\/+$/, '');
}

export async function listTenantPaymentOptions(tenantId: string) {
  const [configured, activeGateway, walletCountRow] = await Promise.all([
    getConfiguredGateways(tenantId),
    getActiveGateway(tenantId),
    withTenant(tenantId, trx =>
      trx.selectFrom('petti_wallets')
        .select(sql<string>`count(*)`.as('n'))
        .where('tenant_id', '=', tenantId)
        .where('status', '=', 'active')
        .executeTakeFirst(),
    ).catch(() => ({ n: '0' })),
  ]);

  const mode = hudupayMode();
  const pettiWalletCount = Number((walletCountRow as any)?.n ?? 0);
  const gateways = Object.entries(configured)
    .filter(([, cfg]) => cfg.enabled)
    .map(([id, cfg]) => ({
      id,
      name: GATEWAY_NAMES[id] || id,
      category: GATEWAY_CATEGORIES[id] || 'card',
      sandbox: !!cfg.sandbox,
      is_active: activeGateway?.id === id,
      hosted_checkout: CHECKOUT_SUPPORTED.has(id),
    }));

  return {
    hudupay: {
      available: mode !== 'off',
      mode,
      label: 'HuduPay (Petti)',
      currency: 'TZS',
      petti_wallet_count: pettiWalletCount,
    },
    active_gateway: activeGateway ? {
      id: activeGateway.id,
      name: GATEWAY_NAMES[activeGateway.id] || activeGateway.id,
      sandbox: activeGateway.sandbox,
      hosted_checkout: CHECKOUT_SUPPORTED.has(activeGateway.id),
    } : null,
    gateways,
    payment_link_base: hudumikaAppBaseUrl(),
  };
}

export async function createGatewayCheckoutLink(
  trx: Transaction<Database>,
  opts: {
    tenantId: string;
    invoiceId: string;
    gatewayId?: string;
    customerEmail: string;
    customerName?: string;
    actorId: string | null;
    actorName?: string;
    redirectUrl: string;
  },
) {
  const inv = await trx.selectFrom('sales_invoices').selectAll()
    .where('id', '=', opts.invoiceId).where('tenant_id', '=', opts.tenantId).executeTakeFirst();
  if (!inv) throw new GatewayCheckoutError(404, 'Invoice not found');
  if (['Draft', 'Paid', 'Credited', 'Void'].includes(inv.status)) {
    throw new GatewayCheckoutError(409, 'Only issued, unpaid invoices can receive online payments.');
  }

  const gateway = opts.gatewayId
    ? await getGatewayConfig(opts.tenantId, opts.gatewayId)
    : await getActiveGateway(opts.tenantId);
  if (!gateway || !gateway.config || !gateway.enabled) {
    throw new GatewayCheckoutError(422, opts.gatewayId
      ? `Gateway "${GATEWAY_NAMES[opts.gatewayId] || opts.gatewayId}" is not enabled in Settings → Finance → Payment Gateways.`
      : 'No payment gateway is configured. Set one up in Settings → Finance → Payment Gateways.');
  }

  const lines = await trx.selectFrom('sales_invoice_lines').selectAll().where('invoice_id', '=', opts.invoiceId).execute();
  const grandTotal = invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1);
  const cnTotal = await sql<{ credited: string }>`
    SELECT coalesce(round(sum(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100)), 2), 0) credited
    FROM credit_note_lines cl JOIN credit_notes cn ON cn.id = cl.credit_note_id
    WHERE cn.original_invoice_id = ${opts.invoiceId}::uuid AND cn.status = 'POSTED' AND cn.tenant_id = ${opts.tenantId}
  `.execute(trx);
  const creditedAmt = Number(cnTotal.rows[0]?.credited) || 0;
  const balance = Math.max(0, grandTotal - Number(inv.received || 0) - creditedAmt);
  if (balance <= 0) throw new GatewayCheckoutError(409, 'This invoice has no outstanding balance.');

  const txRef = `INV-${inv.invoice_number}-${Date.now()}`;
  const tenant = await trx.selectFrom('tenants').select('name').where('id', '=', opts.tenantId).executeTakeFirst();
  let checkoutUrl: string;

  switch (gateway.id) {
    case 'stripe': {
      if (!gateway.config.secretKey) throw new GatewayCheckoutError(422, 'Stripe secret key not configured.');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const params = new URLSearchParams({
          'payment_method_types[0]': 'card',
          'line_items[0][price_data][currency]': inv.currency.toLowerCase(),
          'line_items[0][price_data][unit_amount]': String(Math.round(balance * 100)),
          'line_items[0][price_data][product_data][name]': `Invoice ${inv.invoice_number}`,
          mode: 'payment',
          success_url: opts.redirectUrl,
          cancel_url: opts.redirectUrl.replace('status=complete', 'status=cancelled'),
          'metadata[invoice_id]': opts.invoiceId,
          'metadata[tenant_id]': opts.tenantId,
          'metadata[tx_ref]': txRef,
          customer_email: opts.customerEmail,
        });
        const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${gateway.config.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
          signal: ctrl.signal,
        });
        const session: any = await res.json();
        if (!res.ok) throw new Error(session?.error?.message || `Stripe returned ${res.status}`);
        checkoutUrl = session.url;
      } finally { clearTimeout(timer); }
      break;
    }
    case 'flutterwave': {
      const key = gateway.config.secretKey || gateway.config.apiKey;
      if (!key) throw new GatewayCheckoutError(422, 'Flutterwave secret key not configured.');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const res = await fetch('https://api.flutterwave.com/v3/payments', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tx_ref: txRef, amount: balance, currency: inv.currency,
            redirect_url: opts.redirectUrl,
            customer: { email: opts.customerEmail, name: opts.customerName || inv.client_name || '' },
            customizations: { title: `Invoice ${inv.invoice_number}`, description: `Payment for invoice ${inv.invoice_number} – ${tenant?.name || ''}` },
            meta: { invoice_id: opts.invoiceId, tenant_id: opts.tenantId },
          }),
          signal: ctrl.signal,
        });
        const data: any = await res.json();
        if (data?.status !== 'success' || !data?.data?.link) throw new Error(data?.message || `Flutterwave returned ${res.status}`);
        checkoutUrl = data.data.link;
      } finally { clearTimeout(timer); }
      break;
    }
    case 'paystack': {
      const key = gateway.config.secretKey;
      if (!key) throw new GatewayCheckoutError(422, 'Paystack secret key not configured.');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const res = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: opts.customerEmail,
            amount: Math.round(balance * 100),
            currency: inv.currency,
            reference: txRef,
            callback_url: opts.redirectUrl,
            metadata: { invoice_id: opts.invoiceId, tenant_id: opts.tenantId, invoice_number: inv.invoice_number },
          }),
          signal: ctrl.signal,
        });
        const data: any = await res.json();
        if (!data?.status || !data?.data?.authorization_url) throw new Error(data?.message || `Paystack returned ${res.status}`);
        checkoutUrl = data.data.authorization_url;
      } finally { clearTimeout(timer); }
      break;
    }
    default:
      throw new GatewayCheckoutError(422, `Direct hosted checkout is not available for "${GATEWAY_NAMES[gateway.id] || gateway.id}". Supported hosted gateways: Stripe, Flutterwave, Paystack.`);
  }

  await trx.insertInto('gateway_checkout_sessions').values({
    tenant_id: opts.tenantId, invoice_id: opts.invoiceId, gateway: gateway.id, tx_ref: txRef,
    amount: balance, currency: inv.currency, created_by: opts.actorId,
  }).execute();

  await trx.insertInto('invoice_activity_log').values({
    tenant_id: opts.tenantId, invoice_id: opts.invoiceId, actor_id: opts.actorId,
    actor_name: opts.actorName || 'Customer', action: 'gateway_checkout_created',
    detail: `${gateway.id} checkout link created for ${inv.currency} ${balance.toLocaleString()}`,
    created_at: new Date(),
  }).execute();

  return {
    checkout_url: checkoutUrl,
    gateway: gateway.id,
    gateway_name: GATEWAY_NAMES[gateway.id] || gateway.id,
    tx_ref: txRef,
    amount: balance,
    currency: inv.currency,
    sandbox: gateway.sandbox,
  };
}

export async function invoicePaymentSummary(tenantId: string, invoiceId: string, customerId?: string): Promise<InvoicePaymentSummary | null> {
  return withTenant(tenantId, async trx => {
    let query = trx.selectFrom('sales_invoices').selectAll().where('tenant_id', '=', tenantId).where('id', '=', invoiceId);
    if (customerId) query = query.where('customer_id', '=', customerId);
    const inv = await query.executeTakeFirst();
    if (!inv || ['Draft', 'Credited'].includes(inv.status)) return null;
    const lines = await trx.selectFrom('sales_invoice_lines').selectAll().where('invoice_id', '=', invoiceId).execute();
    const tenant = await trx.selectFrom('tenants').select('name').where('id', '=', tenantId).executeTakeFirst();
    const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
    const settings = typeof row?.settings === 'string' ? JSON.parse(row.settings) : row?.settings;
    const total = invoiceGrandTotal(lines, inv.currency, Number(inv.exchange_rate) || 1);
    const received = Number(inv.received) || 0;

    const providers: InvoicePaymentSummary['providers'] = [];
    for (const key of Object.keys(settings || {})) {
      if (!key.startsWith('gw-')) continue;
      const gw = settings[key];
      if (!gw) continue;
      const gwId = key.slice(3);
      providers.push({
        id: gwId as any,
        name: GATEWAY_NAMES[gwId] || gwId,
        available: !!gw.enabled && CHECKOUT_SUPPORTED.has(gwId),
      });
    }
    if (!providers.length) {
      providers.push({ id: 'selcom' as any, name: 'Selcom', available: false });
      providers.push({ id: 'azampay' as any, name: 'Azam Pay', available: false });
    }

    const mode = hudupayMode();
    return {
      invoice_number: inv.invoice_number, company_name: settings?.company?.name || tenant?.name || 'Hudumika',
      customer_name: inv.client_name || '', currency: inv.currency,
      total, received, balance: Math.max(0, total - received),
      due_date: inv.due_date ? String(inv.due_date).slice(0, 10) : null,
      status: inv.status, providers,
      hudupay: { available: mode !== 'off', mode },
      payment_link: `${hudumikaAppBaseUrl()}/pay/invoice/${invoiceId}`,
    };
  });
}
