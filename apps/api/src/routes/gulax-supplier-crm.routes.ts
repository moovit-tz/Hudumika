import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { partyVisibleSql } from '../lib/party-visibility.js';
import { PartyService, PartyError } from '../services/party.service.js';

/**
 * Gulax suppliers ▸ CRM (migration 1011), registered under /v1/gereji/supplier-portal.
 *
 * Everything is written to the shared CRM / party model, not to Gulax-only tables, so it shows
 * wherever those records are read:
 *  - People: CRM contacts tied to the supplier's ORGANIZATION party by party_affiliations.
 *    A new person is a real CRM contact (party + contacts row); removing one ends the
 *    affiliation, never deletes the contact.
 *  - Also a customer: the existing, reviewed SAME_ORGANIZATION link (PartyService), so its
 *    manager-only rule and "never a name match" policy apply unchanged.
 *  - Notes and follow-up tasks: crm_activities / crm_tasks with subject_type 'supplier'.
 * Party visibility (private contacts) is respected on every read through partyVisibleSql.
 */

type Trx = Transaction<Database>;
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const actorOf = (r: FastifyRequest) => ({ id: r.user.sub as string, tenantId: T(r), role: String(r.user.role) });
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

/** Supplier categories offered in Gulax. Stored in suppliers.category (VARCHAR 50). */
export const GULAX_SUPPLIER_CATEGORIES = [
  'parts', 'tyres', 'lubricants', 'batteries', 'electrical', 'body_paint', 'tools_equipment',
  'aviation_parts', 'marine_parts', 'subcontract', 'logistics', 'other',
] as const;
/** The FinOps / ClearOS values the same column already holds; still accepted so nothing breaks. */
export const LEGACY_SUPPLIER_CATEGORIES = ['port_services', 'customs', 'freight', 'warehouse', 'transport', 'consulting', 'utility'] as const;
export const SUPPLIER_CATEGORY = z.enum([...GULAX_SUPPLIER_CATEGORIES, ...LEGACY_SUPPLIER_CATEGORIES]);

const text = (max: number) => z.string().trim().max(max);
const blankToNull = (max: number) => text(max).optional().nullable().transform(v => (v ? v : null));
const NOTE_TYPES = ['note', 'call', 'email', 'meeting'] as const;

function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.status(e.statusCode).send({ error: e.message });
  if (e instanceof PartyError) return reply.status(e.status).send({ error: e.message, code: e.code });
  throw e;
}

async function supplierOf(trx: Trx, tenantId: string, id: string) {
  const s = await trx.selectFrom('suppliers').select(['id', 'name', 'party_id']).where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
  if (!s) throw new HttpError(404, 'Supplier not found');
  if (!s.party_id) throw new HttpError(409, 'This supplier has no CRM record yet. Save it once in Suppliers and try again.');
  return s as { id: string; name: string; party_id: string };
}

const like = (q: string) => `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;

export function registerSupplierCrmRoutes(server: FastifyInstance) {
  // Customer-portal accounts never see a garage's supplier CRM.
  const staffOnly = { preHandler: async (r: FastifyRequest, reply: FastifyReply) => { if (String(r.user.role) === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' }); } };
  const supplierParam = z.object({ id: uuid });

  // Categories (Gulax list). Kept here so the Gulax client and the API share one source.
  server.get('/supplier-categories', staffOnly, async () => ({ categories: GULAX_SUPPLIER_CATEGORIES }));

  server.patch('/suppliers/:id/category', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const b = z.object({ category: SUPPLIER_CATEGORY }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Choose a category from the list.' });
    const row = await withTenant(T(r), trx => trx.updateTable('suppliers').set({ category: b.data.category, updated_at: new Date() } as any)
      .where('tenant_id', '=', T(r)).where('id', '=', p.data.id).returning(['id', 'category']).executeTakeFirst());
    if (!row) return reply.status(404).send({ error: 'Supplier not found' });
    return row;
  });

  // Everything CRM knows about one supplier.
  server.get('/suppliers/:id/crm', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid supplier' });
    const actor = actorOf(r);
    try {
      return await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        const people = await trx.selectFrom('party_affiliations as a')
          .innerJoin('contacts as c', join => join.onRef('c.party_id', '=', 'a.person_party_id').on('c.tenant_id', '=', T(r)))
          .innerJoin('parties', join => join.onRef('parties.id', '=', 'a.person_party_id').on('parties.tenant_id', '=', T(r)))
          .select(['c.id', 'c.first_name', 'c.last_name', 'c.email', 'c.phone', 'c.job_title as contact_title', 'a.job_title', 'a.is_primary', 'a.created_at'])
          .where('a.tenant_id', '=', T(r)).where('a.organization_party_id', '=', s.party_id).where('a.status', '=', 'ACTIVE')
          .where(partyVisibleSql(actor))
          .orderBy('a.is_primary', 'desc').orderBy('c.first_name').execute();

        const links = await trx.selectFrom('party_relationships').select(['from_party_id', 'to_party_id'])
          .where('tenant_id', '=', T(r)).where('relationship_type', '=', 'SAME_ORGANIZATION').where('status', '=', 'ACTIVE')
          .where(eb => eb.or([eb('from_party_id', '=', s.party_id), eb('to_party_id', '=', s.party_id)])).execute();
        const otherIds = links.map(l => (l.from_party_id === s.party_id ? l.to_party_id : l.from_party_id));
        const customers = otherIds.length
          ? await trx.selectFrom('customers').select(['id', 'name', 'email', 'phone'])
            .where('tenant_id', '=', T(r)).where('party_id', 'in', otherIds).orderBy('name').execute()
          : [];

        const activity = await trx.selectFrom('crm_activities').select(['id', 'type', 'body', 'actor_name', 'created_at'])
          .where('tenant_id', '=', T(r)).where('subject_type', '=', 'supplier').where('subject_id', '=', s.id)
          .orderBy('created_at', 'desc').limit(60).execute();
        const tasks = await trx.selectFrom('crm_tasks as t')
          .leftJoin('users as u', join => join.onRef('u.id', '=', 't.assigned_to').onRef('u.tenant_id', '=', 't.tenant_id'))
          .select(['t.id', 't.title', 't.due_at', 't.done', 't.done_at', 't.assigned_to', 'u.name as assignee_name', 't.created_at'])
          .where('t.tenant_id', '=', T(r)).where('t.subject_type', '=', 'supplier').where('t.subject_id', '=', s.id)
          .orderBy('t.done').orderBy('t.due_at').orderBy('t.created_at').limit(60).execute();

        return {
          supplier: { id: s.id, name: s.name, party_id: s.party_id },
          people: people.map(x => ({
            id: x.id, name: [x.first_name, x.last_name].filter(Boolean).join(' '), email: x.email, phone: x.phone,
            job_title: x.job_title ?? x.contact_title, is_primary: x.is_primary,
          })),
          customers,
          activity,
          tasks,
        };
      });
    } catch (e) { return fail(reply, e); }
  });

  // Pre-creation CRM lookups (for Add supplier dialog before a supplier id exists).
  server.get('/crm/contacts', staffOnly, async (r, reply) => {
    const q = z.object({ q: text(100).default('') }).safeParse(r.query);
    if (!q.success) return reply.status(400).send({ error: 'Invalid search' });
    const actor = actorOf(r);
    try {
      return await withTenant(T(r), async trx => {
        let s1 = trx.selectFrom('contacts as c')
          .innerJoin('parties', join => join.onRef('parties.id', '=', 'c.party_id').on('parties.tenant_id', '=', T(r)))
          .select(['c.id', 'c.first_name', 'c.last_name', 'c.email', 'c.phone', 'c.company', 'c.job_title'])
          .where('c.tenant_id', '=', T(r)).where('c.status', '=', 'ACTIVE').where(partyVisibleSql(actor));
        if (q.data.q) {
          const l = like(q.data.q);
          s1 = s1.where(eb => eb.or([eb('c.first_name', 'ilike', l), eb('c.last_name', 'ilike', l), eb('c.email', 'ilike', l), eb('c.phone', 'ilike', l), eb('c.company', 'ilike', l)]));
        }
        const rows = await s1.orderBy('c.first_name').limit(15).execute();
        return rows.map(x => ({ id: x.id, name: [x.first_name, x.last_name].filter(Boolean).join(' '), email: x.email, phone: x.phone, company: x.company, job_title: x.job_title }));
      });
    } catch (e) { return fail(reply, e); }
  });

  server.get('/crm/customers', staffOnly, async (r, reply) => {
    const q = z.object({ q: text(100).default('') }).safeParse(r.query);
    if (!q.success) return reply.status(400).send({ error: 'Invalid search' });
    return withTenant(T(r), async trx => {
      let s = trx.selectFrom('customers').select(['id', 'name', 'email', 'phone']).where('tenant_id', '=', T(r)).where('party_id', 'is not', null);
      if (q.data.q) { const l = like(q.data.q); s = s.where(eb => eb.or([eb('name', 'ilike', l), eb('email', 'ilike', l), eb('phone', 'ilike', l)])); }
      return s.orderBy('name').limit(15).execute();
    });
  });

  // CRM contacts that could be attached (visible to this user, not already one of this supplier's people).
  server.get('/suppliers/:id/crm/contacts', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const q = z.object({ q: text(100).default('') }).safeParse(r.query);
    if (!p.success || !q.success) return reply.status(400).send({ error: 'Invalid search' });
    const actor = actorOf(r);
    try {
      return await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        let s1 = trx.selectFrom('contacts as c')
          .innerJoin('parties', join => join.onRef('parties.id', '=', 'c.party_id').on('parties.tenant_id', '=', T(r)))
          .select(['c.id', 'c.first_name', 'c.last_name', 'c.email', 'c.phone', 'c.company', 'c.job_title'])
          .where('c.tenant_id', '=', T(r)).where('c.status', '=', 'ACTIVE').where(partyVisibleSql(actor))
          .where(eb => eb.not(eb.exists(eb.selectFrom('party_affiliations as a').select(sql`1`.as('x'))
            .where('a.tenant_id', '=', T(r)).whereRef('a.person_party_id', '=', 'c.party_id')
            .where('a.organization_party_id', '=', s.party_id).where('a.status', '=', 'ACTIVE'))));
        if (q.data.q) {
          const l = like(q.data.q);
          s1 = s1.where(eb => eb.or([eb('c.first_name', 'ilike', l), eb('c.last_name', 'ilike', l), eb('c.email', 'ilike', l), eb('c.phone', 'ilike', l), eb('c.company', 'ilike', l)]));
        }
        const rows = await s1.orderBy('c.first_name').limit(15).execute();
        return rows.map(x => ({ id: x.id, name: [x.first_name, x.last_name].filter(Boolean).join(' '), email: x.email, phone: x.phone, company: x.company, job_title: x.job_title }));
      });
    } catch (e) { return fail(reply, e); }
  });

  // Customers that could be "the same company" as this supplier.
  server.get('/suppliers/:id/crm/customers', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const q = z.object({ q: text(100).default('') }).safeParse(r.query);
    if (!p.success || !q.success) return reply.status(400).send({ error: 'Invalid search' });
    return withTenant(T(r), async trx => {
      let s = trx.selectFrom('customers').select(['id', 'name', 'email', 'phone']).where('tenant_id', '=', T(r)).where('party_id', 'is not', null);
      if (q.data.q) { const l = like(q.data.q); s = s.where(eb => eb.or([eb('name', 'ilike', l), eb('email', 'ilike', l), eb('phone', 'ilike', l)])); }
      return s.orderBy('name').limit(15).execute();
    });
  });

  // Add a person: attach an existing CRM contact, or create one.
  server.post('/suppliers/:id/people', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const b = z.union([
      z.object({ contact_id: uuid, job_title: blankToNull(150) }),
      z.object({
        first_name: text(100).min(1, 'Give a first name.'), last_name: blankToNull(100), job_title: blankToNull(150),
        email: z.string().trim().email('That email looks wrong.').max(255).optional().nullable().or(z.literal('')).transform(v => v || null),
        phone: blankToNull(50),
      }),
    ]).safeParse(r.body);
    if (!p.success) return reply.status(400).send({ error: 'Invalid supplier' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid person' });
    const actor = actorOf(r);
    try {
      const out = await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        let personParty: string;
        let contactId: string;
        const body = b.data;
        if ('contact_id' in body) {
          const c = await trx.selectFrom('contacts as c')
            .innerJoin('parties', join => join.onRef('parties.id', '=', 'c.party_id').on('parties.tenant_id', '=', T(r)))
            .select(['c.id', 'c.party_id']).where('c.tenant_id', '=', T(r)).where('c.id', '=', body.contact_id).where(partyVisibleSql(actor))
            .executeTakeFirst();
          if (!c?.party_id) throw new HttpError(404, 'Contact not found');
          personParty = c.party_id; contactId = c.id;
        } else {
          if (body.email) {
            const dup = await trx.selectFrom('contacts').select('id').where('tenant_id', '=', T(r)).where(sql`lower(email)`, '=', body.email.toLowerCase()).executeTakeFirst();
            if (dup) throw new HttpError(409, 'Someone with that email is already in CRM. Search for them and attach them instead.');
          }
          const party = await trx.insertInto('parties').values({
            tenant_id: T(r), party_type: 'PERSON', display_name: [body.first_name, body.last_name].filter(Boolean).join(' '),
            visibility: 'TENANT', owner_user_id: null, source_system: 'GULAX', created_by: actor.id,
          } as any).returning('id').executeTakeFirstOrThrow();
          personParty = party.id; contactId = party.id;
          await trx.insertInto('party_people').values({ tenant_id: T(r), party_id: party.id, first_name: body.first_name, last_name: body.last_name, title: body.job_title } as any).execute();
          await trx.insertInto('contacts').values({
            id: party.id, party_id: party.id, tenant_id: T(r), first_name: body.first_name, last_name: body.last_name,
            email: body.email, phone: body.phone, job_title: body.job_title, company: s.name, status: 'ACTIVE', source: 'party',
          } as any).execute();
          for (const [type, value] of [['EMAIL', body.email], ['PHONE', body.phone]] as const) {
            if (!value) continue;
            await trx.insertInto('party_channels').values({
              tenant_id: T(r), party_id: party.id, channel_type: type, value, normalized_value: PartyService.normalizeChannel(type, value),
              label: 'work', context: 'WORK', is_primary: true, visibility: 'TENANT',
            } as any).onConflict(oc => oc.columns(['tenant_id', 'party_id', 'channel_type', 'normalized_value']).doNothing()).execute();
          }
        }
        const existing = await trx.selectFrom('party_affiliations').select(['id', 'status'])
          .where('tenant_id', '=', T(r)).where('person_party_id', '=', personParty).where('organization_party_id', '=', s.party_id).executeTakeFirst();
        if (existing?.status === 'ACTIVE') throw new HttpError(409, 'They are already one of this supplier\'s people.');
        const hasPrimary = await trx.selectFrom('party_affiliations').select('id').where('tenant_id', '=', T(r))
          .where('organization_party_id', '=', s.party_id).where('status', '=', 'ACTIVE').where('is_primary', '=', true).executeTakeFirst();
        if (existing) {
          await trx.updateTable('party_affiliations').set({ status: 'ACTIVE', end_date: null, job_title: body.job_title ?? null, updated_at: new Date() } as any)
            .where('tenant_id', '=', T(r)).where('id', '=', existing.id).execute();
        } else {
          await trx.insertInto('party_affiliations').values({
            tenant_id: T(r), person_party_id: personParty, organization_party_id: s.party_id, relationship_type: 'REPRESENTATIVE',
            job_title: body.job_title ?? null, is_primary: !hasPrimary, start_date: new Date().toISOString().slice(0, 10), created_by: actor.id,
          } as any).execute();
        }
        await trx.insertInto('crm_activities').values({
          tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, type: 'note',
          body: `${'contact_id' in body ? 'Attached' : 'Added'} contact to ${s.name}.`, meta: JSON.stringify({ contact_id: contactId, kind: 'person_added' }),
          actor_id: actor.id, actor_name: (r.user as { name?: string }).name ?? null,
        }).execute();
        return { contact_id: contactId };
      });
      reply.status(201); return out;
    } catch (e) { return fail(reply, e); }
  });

  // Stop listing someone as the supplier's person. The CRM contact itself stays.
  server.post('/suppliers/:id/people/:contactId/remove', staffOnly, async (r, reply) => {
    const p = z.object({ id: uuid, contactId: uuid }).safeParse(r.params);
    if (!p.success) return reply.status(400).send({ error: 'Invalid request' });
    try {
      return await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        const c = await trx.selectFrom('contacts').select('party_id').where('tenant_id', '=', T(r)).where('id', '=', p.data.contactId).executeTakeFirst();
        if (!c?.party_id) throw new HttpError(404, 'Contact not found');
        const n = await trx.updateTable('party_affiliations').set({ status: 'INACTIVE', is_primary: false, end_date: new Date().toISOString().slice(0, 10), updated_at: new Date() } as any)
          .where('tenant_id', '=', T(r)).where('person_party_id', '=', c.party_id).where('organization_party_id', '=', s.party_id).where('status', '=', 'ACTIVE')
          .executeTakeFirst();
        if (!Number(n.numUpdatedRows ?? 0)) throw new HttpError(404, 'They are not one of this supplier\'s people.');
        return { removed: true };
      });
    } catch (e) { return fail(reply, e); }
  });

  // "This supplier is also our customer" — the reviewed SAME_ORGANIZATION link (managers only, enforced by PartyService).
  for (const action of ['link', 'unlink'] as const) {
    server.post(`/suppliers/:id/same-as${action === 'unlink' ? '/remove' : ''}`, staffOnly, async (r, reply) => {
      const p = supplierParam.safeParse(r.params);
      const b = z.object({ customer_id: uuid }).safeParse(r.body);
      if (!p.success || !b.success) return reply.status(400).send({ error: 'Choose a customer.' });
      try {
        const { s, c } = await withTenant(T(r), async trx => {
          const s = await supplierOf(trx, T(r), p.data.id);
          const c = await trx.selectFrom('customers').select(['id', 'name', 'party_id']).where('tenant_id', '=', T(r)).where('id', '=', b.data.customer_id).executeTakeFirst();
          if (!c?.party_id) throw new HttpError(404, 'Customer not found');
          return { s, c: c as { id: string; name: string; party_id: string } };
        });
        const actor = actorOf(r);
        if (action === 'link') await PartyService.linkOrganizations(actor, s.party_id, c.party_id);
        else await PartyService.unlinkOrganizations(actor, s.party_id, c.party_id);
        await withTenant(T(r), trx => trx.insertInto('crm_activities').values({
          tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, type: 'note',
          body: action === 'link' ? `Marked as the same company as customer ${c.name}.` : `No longer marked as the same company as customer ${c.name}.`,
          meta: JSON.stringify({ customer_id: c.id, kind: action === 'link' ? 'same_as_customer' : 'same_as_removed' }),
          actor_id: actor.id, actor_name: (r.user as { name?: string }).name ?? null,
        }).execute());
        return { ok: true };
      } catch (e) { return fail(reply, e); }
    });
  }

  // A note, call, email or meeting on the supplier's CRM timeline.
  server.post('/suppliers/:id/notes', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const b = z.object({ type: z.enum(NOTE_TYPES).default('note'), body: text(5000).min(1, 'Write something first.') }).safeParse(r.body);
    if (!p.success) return reply.status(400).send({ error: 'Invalid supplier' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid note' });
    try {
      const row = await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        return trx.insertInto('crm_activities').values({
          tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, type: b.data.type, body: b.data.body,
          meta: null, actor_id: r.user.sub, actor_name: (r.user as { name?: string }).name ?? null,
        }).returning(['id', 'type', 'body', 'actor_name', 'created_at']).executeTakeFirstOrThrow();
      });
      reply.status(201); return row;
    } catch (e) { return fail(reply, e); }
  });

  // A follow-up task (optionally given to a teammate).
  server.post('/suppliers/:id/tasks', staffOnly, async (r, reply) => {
    const p = supplierParam.safeParse(r.params);
    const b = z.object({
      title: text(500).min(1, 'Say what needs doing.'),
      due_at: z.string().trim().optional().nullable().refine(v => !v || !Number.isNaN(Date.parse(v)), 'That date looks wrong.'),
      assigned_to: uuid.optional().nullable(),
    }).safeParse(r.body);
    if (!p.success) return reply.status(400).send({ error: 'Invalid supplier' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid task' });
    try {
      const row = await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        if (b.data.assigned_to) {
          const u = await trx.selectFrom('users').select('id').where('tenant_id', '=', T(r)).where('id', '=', b.data.assigned_to).executeTakeFirst();
          if (!u) throw new HttpError(400, 'That teammate is not in this workspace.');
        }
        const t = await trx.insertInto('crm_tasks').values({
          tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, title: b.data.title,
          due_at: b.data.due_at ? new Date(b.data.due_at) : null, assigned_to: b.data.assigned_to ?? null, created_by: r.user.sub,
        }).returning(['id', 'title', 'due_at', 'done', 'done_at', 'assigned_to', 'created_at']).executeTakeFirstOrThrow();
        await trx.insertInto('crm_activities').values({
          tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, type: 'task_added', body: `Task added: ${b.data.title}`,
          meta: JSON.stringify({ task_id: t.id, due_at: b.data.due_at ?? null }), actor_id: r.user.sub, actor_name: (r.user as { name?: string }).name ?? null,
        }).execute();
        return t;
      });
      reply.status(201); return row;
    } catch (e) { return fail(reply, e); }
  });

  server.patch('/suppliers/:id/tasks/:taskId', staffOnly, async (r, reply) => {
    const p = z.object({ id: uuid, taskId: uuid }).safeParse(r.params);
    const b = z.object({ done: z.boolean() }).safeParse(r.body);
    if (!p.success || !b.success) return reply.status(400).send({ error: 'Invalid request' });
    try {
      return await withTenant(T(r), async trx => {
        const s = await supplierOf(trx, T(r), p.data.id);
        const t = await trx.updateTable('crm_tasks').set({ done: b.data.done, done_at: b.data.done ? new Date() : null, updated_at: new Date() })
          .where('tenant_id', '=', T(r)).where('id', '=', p.data.taskId).where('subject_type', '=', 'supplier').where('subject_id', '=', s.id)
          .returning(['id', 'title', 'done', 'done_at']).executeTakeFirst();
        if (!t) throw new HttpError(404, 'Task not found');
        if (b.data.done) {
          await trx.insertInto('crm_activities').values({
            tenant_id: T(r), subject_type: 'supplier', subject_id: s.id, type: 'task_done', body: `Task done: ${t.title}`,
            meta: JSON.stringify({ task_id: t.id }), actor_id: r.user.sub, actor_name: (r.user as { name?: string }).name ?? null,
          }).execute();
        }
        return t;
      });
    } catch (e) { return fail(reply, e); }
  });
}
