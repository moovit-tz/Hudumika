import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import {
  invoicePaymentSummary,
  createGatewayCheckoutLink,
  hudumikaAppBaseUrl,
  GatewayCheckoutError,
} from '../services/invoice-payment-link.service.js';
import {
  getInvoiceHuduPayState,
  startInvoiceHuduPay,
  HuduPayInvoiceError,
} from '../services/hudupay-invoice.service.js';
import { renderInvoicePdf } from '../services/invoice-pdf.service.js';
import { resolveCustomerId } from '../services/customer-identity.service.js';
import { requireAnyEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';

export async function invoicePaymentRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireAnyEntitlement(['finops', 'seal']));
  server.addHook('preHandler', requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'CUSTOMER'));
  server.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'no-store');
    return payload;
  });

  async function summary(request: any) {
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) return null;
    const customerId = request.user.role === 'CUSTOMER' ? await resolveCustomerId(request.user) : undefined;
    if (request.user.role === 'CUSTOMER' && !customerId) return null;
    return invoicePaymentSummary(request.user.tenant_id, id.data, customerId || undefined);
  }

  server.get('/:id', async (request, reply) => {
    const data = await summary(request);
    return data || reply.status(404).send({ error: 'Invoice not available for this account.' });
  });

  server.get('/:id/pdf', async (request, reply) => {
    if (!(await summary(request))) return reply.status(404).send({ error: 'Invoice not available for this account.' });
    const pdf = await renderInvoicePdf(request.user.tenant_id, (request.params as { id: string }).id);
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', 'attachment; filename="invoice.pdf"').send(pdf);
  });

  server.get('/:id/hudupay', async (request, reply) => {
    if (!(await summary(request))) return reply.status(404).send({ error: 'Invoice not available for this account.' });
    const { id } = request.params as { id: string };
    try {
      return await getInvoiceHuduPayState(request.user.tenant_id, id);
    } catch (e) {
      if (e instanceof HuduPayInvoiceError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  server.post('/:id/hudupay', async (request, reply) => {
    if (!(await summary(request))) return reply.status(404).send({ error: 'Invoice not available for this account.' });
    const { id } = request.params as { id: string };
    const body = z.object({ phone: z.string().trim().min(9).max(20), amount: z.coerce.number().positive().optional() }).parse(request.body ?? {});
    try {
      const out = await startInvoiceHuduPay(request.user.tenant_id, {
        invoiceId: id,
        phone: body.phone,
        amount: body.amount,
        actorId: request.user.sub,
      });
      return reply.status(201).send(out);
    } catch (e) {
      if (e instanceof HuduPayInvoiceError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  server.post('/:id/gateway-checkout', async (request, reply) => {
    const invSummary = await summary(request);
    if (!invSummary) return reply.status(404).send({ error: 'Invoice not available for this account.' });
    const { id } = request.params as { id: string };
    const body = z.object({
      gateway_id: z.string().max(50).optional(),
      customer_email: z.string().email().max(200).optional(),
      customer_name: z.string().max(200).optional(),
    }).parse(request.body ?? {});
    const email = body.customer_email || request.user.email || 'billing@hudumika.com';
    const name = body.customer_name || invSummary.customer_name || request.user.name || undefined;
    try {
      return await withTenant(request.user.tenant_id, (trx) =>
        createGatewayCheckoutLink(trx, {
          tenantId: request.user.tenant_id,
          invoiceId: id,
          gatewayId: body.gateway_id,
          customerEmail: email,
          customerName: name,
          actorId: request.user.sub,
          actorName: request.user.name || request.user.email,
          redirectUrl: `${hudumikaAppBaseUrl()}/pay/invoice/${id}?status=complete`,
        }),
      );
    } catch (e) {
      if (e instanceof GatewayCheckoutError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });
}
