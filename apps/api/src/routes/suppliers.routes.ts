import { requireAnyEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUPPLIER_CATEGORY } from './gereji-supplier-crm.routes.js';
import { withTenant } from '../db/client.js';
import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { requireRole } from '../middleware/rbac.js';

async function generateSupplierRefCode(trx: Transaction<Database>, tenantId: string, name: string): Promise<string> {
  const alpha = name.replace(/[^A-Za-z]/g, '').toUpperCase();
  const base = alpha.slice(0, 3) || 'SUP';
  const existing = await trx.selectFrom('suppliers')
    .select('ref_code')
    .where('tenant_id', '=', tenantId)
    .where('ref_code', 'like', `${base}%`)
    .execute();
  const taken = new Set(existing.map(r => r.ref_code));
  if (!taken.has(base)) return base;
  for (let i = 2; i <= 999; i++) {
    const candidate = `${base}${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}${Date.now() % 10000}`;
}

// Real values from FinanceVendors.tsx's own CATEGORIES/STATUSES/TERMS arrays.
const supplierSchema = z.object({
  name: z.string().trim().min(1).max(300).optional(),
  contact_name: z.string().max(200).optional(),
  email: z.string().email().max(320).optional().or(z.literal('')),
  phone: z.string().max(30).optional(),
  address: z.string().max(500).optional(),
  city: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  tax_id: z.string().max(50).optional(),
  // Gulax's garage/industry categories (migration 1011) share this column with FinOps' own.
  category: SUPPLIER_CATEGORY.optional(),
  currency: z.string().max(10).optional(),
  payment_terms: z.enum(['cod', 'net_15', 'net_30', 'net_60', 'net_90', 'prepaid']).optional(),
  status: z.enum(['active', 'inactive', 'blocked']).optional(),
  bank_name: z.string().max(200).optional(),
  bank_account: z.string().max(100).optional(),
  notes: z.string().max(5000).optional(),
  ref_code: z.string().max(20).optional(),
});

export async function supplierRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireAnyEntitlement(['crm', 'finops', 'clearos', 'contacts']));

  // GET /v1/suppliers — list, optionally filtered by ?search=
  // HUD-0024 continuation: internal tenant-business data (finance ledgers,
  // fleet ops, HR, identity/access admin, or tenant configuration) with only
  // an entitlement gate — reachable end-to-end by a CUSTOMER JWT (confirmed
  // live before this fix). Not customer-portal data.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.get('/stats', async (request) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('suppliers')
        .select(['status', trx.fn.count<string>('id').as('count')])
        .where('tenant_id', '=', user.tenant_id)
        .groupBy('status')
        .execute();

      let total = 0;
      let active = 0;
      let inactive = 0;
      let blocked = 0;

      for (const r of rows) {
        const c = Number(r.count ?? 0);
        total += c;
        const st = String(r.status || '').toLowerCase();
        if (st === 'active') active += c;
        else if (st === 'inactive') inactive += c;
        else if (st === 'blocked') blocked += c;
      }

      return {
        total,
        active,
        inactive,
        blocked,
        activeRate: total ? Math.round((active / total) * 100) : 0,
      };
    });
  });

  fastify.get('/', async (request) => {
    const user = request.user;
    const { search, page, status, limit } = z.object({
      search: z.string().trim().max(160).optional(),
      page: z.coerce.number().int().min(1).max(100000).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
      status: z.preprocess((val) => (val === 'all' || val === '' ? undefined : val), z.enum(['active', 'inactive', 'blocked']).optional()),
    }).parse(request.query);
    return withTenant(user.tenant_id, async (trx) => {
      let q = trx.selectFrom('suppliers').selectAll().where('tenant_id', '=', user.tenant_id);
      if (search) {
        const s = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
        q = q.where((eb) =>
          eb.or([
            eb('name', 'ilike', s),
            eb('contact_name', 'ilike', s),
            eb('email', 'ilike', s),
            eb('ref_code', 'ilike', s),
          ]),
        );
      }
      if (status) q = q.where('status', '=', status);
      q = q.orderBy('name', 'asc').orderBy('id');
      if (page) {
        const size = limit ?? 20;
        const rows = await q.limit(size + 1).offset((page - 1) * size).execute();
        return { data: rows.slice(0, size), has_more: rows.length > size };
      }
      return (limit ? q.limit(limit) : q).execute();
    });
  });

  // GET /v1/suppliers/:id
  fastify.get('/:id', async (request, reply) => {
    const user = request.user;
    const { id } = request.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const supplier = await trx
        .selectFrom('suppliers')
        .selectAll()
        .where('id', '=', id)
        .where('tenant_id', '=', user.tenant_id)
        .executeTakeFirst();
      if (!supplier) return reply.status(404).send({ error: 'Supplier not found' });
      return supplier;
    });
  });

  // POST /v1/suppliers — create a new supplier. Only `name` is required so
  // this can be used both from the full Vendors page and as a quick "create
  // new" action from Bill/PO pickers.
  fastify.post(
    '/',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') },
    async (request, reply) => {
      const user = request.user;
      const body = supplierSchema.extend({ name: z.string().trim().min(1).max(300) }).parse(request.body);

      return withTenant(user.tenant_id, async (trx) => {
        const refCode = body.ref_code?.trim().toUpperCase() || await generateSupplierRefCode(trx, user.tenant_id, body.name);

        const supplier = await trx
          .insertInto('suppliers')
          .values({
            tenant_id: user.tenant_id,
            name: body.name,
            contact_name: body.contact_name || null,
            email: body.email || null,
            phone: body.phone || null,
            address: body.address || null,
            city: body.city || null,
            country: body.country || 'Tanzania',
            tax_id: body.tax_id || null,
            category: body.category || 'other',
            currency: body.currency || 'TZS',
            payment_terms: body.payment_terms || 'net_30',
            status: body.status || 'active',
            bank_name: body.bank_name || null,
            bank_account: body.bank_account || null,
            notes: body.notes || null,
            ref_code: refCode,
            created_by: user.sub,
            created_at: new Date(),
            updated_at: new Date(),
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        return reply.status(201).send(supplier);
      });
    },
  );

  // PATCH /v1/suppliers/:id
  fastify.patch(
    '/:id',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES') },
    async (request, reply) => {
      const user = request.user;
      const { id } = request.params as { id: string };
      const body = supplierSchema.parse(request.body);

      const allowed = [
        'name', 'contact_name', 'email', 'phone', 'address', 'city', 'country',
        'tax_id', 'category', 'currency', 'payment_terms', 'status', 'bank_name',
        'bank_account', 'notes', 'ref_code',
      ] as const;
      const patch: Record<string, any> = { updated_at: new Date() };
      for (const key of allowed) {
        if (key in body) {
          if (key === 'ref_code' && body[key] != null) {
            patch['ref_code'] = String(body[key]).trim().toUpperCase();
          } else {
            patch[key] = body[key];
          }
        }
      }

      return withTenant(user.tenant_id, async (trx) => {
        if (patch.ref_code) {
          const clash = await trx.selectFrom('suppliers').select('id')
            .where('tenant_id', '=', user.tenant_id)
            .where('ref_code', '=', patch.ref_code)
            .where('id', '!=', id)
            .executeTakeFirst();
          if (clash) return reply.status(409).send({ error: `Reference code "${patch.ref_code}" is already in use by another supplier.` });
        }

        const updated = await trx
          .updateTable('suppliers')
          .set(patch)
          .where('id', '=', id)
          .where('tenant_id', '=', user.tenant_id)
          .returningAll()
          .executeTakeFirst();

        if (!updated) return reply.status(404).send({ error: 'Supplier not found' });
        return updated;
      });
    },
  );

  // DELETE /v1/suppliers/:id — soft delete (mirrors the customers convention)
  fastify.delete(
    '/:id',
    { preHandler: requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN') },
    async (request, reply) => {
      const user = request.user;
      const { id } = request.params as { id: string };
      return withTenant(user.tenant_id, async (trx) => {
        const updated = await trx
          .updateTable('suppliers')
          .set({ status: 'inactive', updated_at: new Date() })
          .where('id', '=', id)
          .where('tenant_id', '=', user.tenant_id)
          .returningAll()
          .executeTakeFirst();
        if (!updated) return reply.status(404).send({ error: 'Supplier not found' });
        return { success: true };
      });
    },
  );
}
