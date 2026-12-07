import { requireEntitlement } from '../middleware/entitlement.js';
/**
 * TRA VFD API Routes
 * Endpoints for TRA registration, token management,
 * invoice submission, Z-reports and expense verification.
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../middleware/rbac.js';
import { resolveUncertainSubmission } from '../services/tra.service.js';
import { TRAService } from '../services/tra.service.js';
import { withTenant } from '../db/client.js';
import fs from 'fs';
import path from 'path';
import { fiscaliseInvoice } from '../services/fiscalisation.service.js';

const traRegisterSchema = z.object({
  tin: z.string().trim().min(1),
  cert_key: z.string().trim().min(1),
  cert_serial: z.string().trim().min(1),
  pfx_path: z.string().trim().min(1).optional(),
  pfx_password: z.string().optional(),
  environment: z.enum(['test', 'production']).optional(),
});
const zReportSchema = z.object({ date: z.string().optional() });
const verifyReceiptSchema = z.object({
  rctvnum: z.string().trim().min(1),
  bill_id: z.string().optional(),
});

export async function traRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  // VFD/EFDMS e-invoicing is fiscalising a sales invoice/receipt for TRA — a
  // FinOps concern, not a customs-clearance one. Every real caller (Bills,
  // Expenses, Billing, Settings) is a Finance page; this was gated on
  // 'clearos' instead, which meant a tenant with Finance but not ClearOS
  // couldn't reach VAT e-invoicing at all, and a tenant with ClearOS but not
  // Finance had a live entitlement to an endpoint nothing of theirs ever calls.
  fastify.addHook('preHandler', requireEntitlement('finops'));

  // ── GET /v1/tra/config ──────────────────────────────────────────────────────
  // Returns current TRA VFD configuration status for the tenant.
  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/config', async (request) => {
    const user = request.user as any;
    const config = await TRAService.getConfig(user.tenant_id);
    return config || { isRegistered: false, message: 'TRA VFD not yet configured' };
  });

  // ── POST /v1/tra/register ────────────────────────────────────────────────────
  // One-time VFD registration with TRA. Requires ADMIN role and the PFX file
  // to have been uploaded already (provide pfx_path) or upload via multipart.
  fastify.post(
    '/register',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') },
    async (request, reply) => {
      const user = request.user as any;
      const {
        tin,
        cert_key,
        cert_serial,
        pfx_path,
        pfx_password,
        environment = 'test',
      } = traRegisterSchema.parse(request.body);

      // Phase 6 (path traversal / file access): `pfx_path` used to be taken
      // from the request body and handed straight to fs.existsSync/
      // readFileSync with no validation at all — any ADMIN-tier caller could
      // point it at an arbitrary absolute path on the server's filesystem
      // (existence-probe at minimum; a readable PKCS12 file anywhere the
      // process can read would have gone further). POST /upload-cert always
      // writes to this exact tenant-scoped location, under this exact name,
      // so /register never needs to trust a client-supplied path at all —
      // it looks up the tenant's own uploaded cert directly. `pfx_path` is
      // still accepted in the request shape (frontend compatibility) but is
      // no longer read for anything.
      const uploadDir = path.join(process.cwd(), 'uploads', 'tra', user.tenant_id);
      const resolvedPfxPath = ['.pfx', '.p12']
        .map(ext => path.join(uploadDir, `cert${ext}`))
        .find(p => fs.existsSync(p));
      if (!resolvedPfxPath) {
        return reply.status(400).send({ error: 'No certificate on file for this tenant. Upload the .pfx or .p12 file first via POST /v1/tra/upload-cert.' });
      }

      const result = await TRAService.register(
        user.tenant_id,
        tin,
        cert_key,
        cert_serial,
        resolvedPfxPath,
        pfx_password || '',
        environment,
      );

      if (!result.success) {
        return reply.status(400).send({ error: result.error, ackCode: result.ackCode, ackMsg: result.ackMsg });
      }

      return { success: true, data: result };
    },
  );

  // ── POST /v1/tra/upload-cert ─────────────────────────────────────────────────
  // Upload the TRA-provided .pfx certificate file.
  fastify.post(
    '/upload-cert',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') },
    async (request, reply) => {
      const user = request.user as any;

      const data = await (request as any).file();
      if (!data) return reply.status(400).send({ error: 'No file uploaded' });

      const ext = path.extname(data.filename).toLowerCase();
      if (ext !== '.pfx' && ext !== '.p12') {
        return reply.status(400).send({ error: 'Only .pfx or .p12 files are accepted' });
      }

      const uploadDir = path.join(process.cwd(), 'uploads', 'tra', user.tenant_id);
      fs.mkdirSync(uploadDir, { recursive: true });

      const destPath = path.join(uploadDir, `cert${ext}`);
      const fileBuffer = await data.toBuffer();
      fs.writeFileSync(destPath, fileBuffer);

      return { success: true, pfx_path: destPath, message: 'Certificate uploaded. Use this pfx_path in POST /v1/tra/register' };
    },
  );

  // ── POST /v1/tra/token ───────────────────────────────────────────────────────
  // Manually refresh the TRA bearer token.
  fastify.post(
    '/token',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') },
    async (request, reply) => {
      const user = request.user as any;
      const result = await TRAService.getToken(user.tenant_id);
      if (!result.success) {
        return reply.status(400).send({ error: result.error });
      }
      return { success: true, expiresAt: result.expiresAt };
    },
  );

  // ── POST /v1/tra/z-report ────────────────────────────────────────────────────
  // Manually trigger Z-report submission for today or a specified date.
  fastify.post(
    '/z-report',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'FINANCE') },
    async (request, reply) => {
      const user = request.user as any;
      const body = zReportSchema.parse(request.body ?? {});
      const date = body.date ? new Date(body.date) : undefined;

      const result = await TRAService.submitZReport(user.tenant_id, date);
      if (!result.success) {
        return reply.status(400).send({ error: result.error, ackCode: result.ackCode, ackMsg: result.ackMsg });
      }
      return { success: true, ackCode: result.ackCode, ackMsg: result.ackMsg };
    },
  );

  // ── POST /v1/tra/verify-receipt ──────────────────────────────────────────────
  // Verify a supplier EFD/VFD receipt number against the TRA portal. When
  // bill_id is provided, the result is persisted onto that supplier bill so
  // Bills/Expenses can show a verified badge without re-checking every time.
  fastify.post(
    '/verify-receipt',
    async (request, reply) => {
      const user = request.user as any;
      const { rctvnum, bill_id } = verifyReceiptSchema.parse(request.body);

      const result = await TRAService.verifyEFDReceipt(rctvnum);

      if (bill_id) {
        const billFound = await withTenant(user.tenant_id, async (trx) => {
          const bill = await trx
            .selectFrom('supplier_bills')
            .select('id')
            .where('id', '=', bill_id)
            .where('tenant_id', '=', user.tenant_id)
            .executeTakeFirst();

          if (!bill) return false;

          await trx.updateTable('supplier_bills').set({
            efd_receipt_number: rctvnum,
            efd_verified: !!result.verified,
            efd_verified_at: new Date(),
            efd_verification_data: result.data ?? { error: result.error },
            updated_at: new Date(),
          }).where('id', '=', bill_id).where('tenant_id', '=', user.tenant_id).execute();
          return true;
        });
        if (!billFound) return reply.status(404).send({ error: 'Bill not found' });
      }

      return result;
    },
  );

  // ── GET /v1/tra/invoices/pending ──────────────────────────────────────────────
  // List invoices that haven't been submitted to TRA yet.
  fastify.get('/invoices/pending', async (request) => {
    const user = request.user as any;
    return withTenant(user.tenant_id, async (trx) => {
      return trx
        .selectFrom('sales_invoices')
        .select([
          'id', 'invoice_number', 'client_name', 'bill_date', 'status',
          'tra_status', 'tra_rctnum', 'tra_rctvnum', 'tra_ack_code', 'tra_ack_msg',
          'tra_submitted_at', 'tra_qr_url',
        ])
        .where('tenant_id', '=', user.tenant_id)
        .where('status', '!=', 'Draft')
        .orderBy('created_at', 'desc')
        .execute();
    });
  });

  // ── POST /v1/tra/invoices/:id/resolve-uncertain ──────────────────────────────
  // After a submission got no reply: record what TRA's verification page shows.
  fastify.post(
    '/invoices/:id/resolve-uncertain',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE') },
    async (request, reply) => {
      const user = request.user as any;
      const { id } = request.params as { id: string };
      const body = request.body as { outcome?: string; note?: string } | undefined;
      if (!body || !['filed', 'not_filed'].includes(String(body.outcome)) || !body.note || String(body.note).trim().length < 3) {
        return reply.status(400).send({ error: 'Say whether TRA has the receipt (filed / not_filed) and what you checked' });
      }
      try {
        return await resolveUncertainSubmission(user.tenant_id, id, body.outcome as 'filed' | 'not_filed', { id: user.sub, name: user.name || user.email }, String(body.note).trim().slice(0, 500));
      } catch (e: any) {
        return reply.status(e?.statusCode ?? 500).send({ error: e?.statusCode ? e.message : 'Unable to record the outcome' });
      }
    },
  );

  // ── POST /v1/tra/invoices/:id/submit ─────────────────────────────────────────
  // Submit a specific invoice to TRA EFDMS.
  fastify.post(
    '/invoices/:id/submit',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') },
    async (request, reply) => {
      const user = request.user as any;
      const { id } = request.params as { id: string };

      // Routed by the tenant's own jurisdiction — a Kenyan business pressing
    // submit used to be told "TRA VFD not configured".
    const result = await fiscaliseInvoice(user.tenant_id, id);
      if (!result.success) {
        // No reply from TRA: say so plainly (409, outcome unknown), not "failed".
        if (result.uncertain) return reply.status(409).send({ error: result.error, uncertain: true, rctvNum: result.receiptNumber, verificationUrl: result.verificationUrl });
        return reply.status(400).send({ error: result.error, ackCode: result.ackCode, ackMsg: result.ackMsg });
      }

      await withTenant(user.tenant_id, async (trx) => {
        await trx.insertInto('invoice_activity_log').values({
          tenant_id: user.tenant_id, invoice_id: id, actor_id: user.sub, actor_name: user.name || user.email,
          action: 'tra_submitted', detail: `Receipt ${result.rctvNum}`, created_at: new Date(),
        }).execute();
      });

      return {
        success: true,
        rctNum: result.rctNum,
        rctvNum: result.rctvNum,
        qrUrl: result.qrUrl,
        ackCode: result.ackCode,
        ackMsg: result.ackMsg,
      };
    },
  );

  // ── GET /v1/tra/invoices/:id/qr ──────────────────────────────────────────────
  // Get QR code data URL (base64 PNG) for a submitted invoice.
  fastify.get('/invoices/:id/qr', async (request, reply) => {
    const user = request.user as any;
    const { id } = request.params as { id: string };

    const invoice = await withTenant(user.tenant_id, trx => trx
      .selectFrom('sales_invoices')
      .select(['tra_rctvnum', 'tra_status', 'tra_qr_url'])
      .where('id', '=', id)
      .where('tenant_id', '=', user.tenant_id)
      .executeTakeFirst());

    if (!invoice) return reply.status(404).send({ error: 'Invoice not found' });
    if (!invoice.tra_rctvnum) return reply.status(400).send({ error: 'Invoice not yet submitted to TRA' });

    const config = await TRAService.getConfig(user.tenant_id);
    const env = (config?.environment || 'production') as 'test' | 'production';

    const qrDataUrl = await TRAService.generateQRCodeDataUrl(invoice.tra_rctvnum, env);
    return { rctvNum: invoice.tra_rctvnum, qrUrl: invoice.tra_qr_url, qrDataUrl };
  });
}
