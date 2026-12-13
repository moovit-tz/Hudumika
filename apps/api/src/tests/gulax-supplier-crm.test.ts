import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Gulax suppliers ▸ CRM (migration 1011). FIXTURES: disposable tenants, "FIXTURE" supplier/customer/contacts.

let a: TestTenant, b: TestTenant;
let supplier: string, customer: string, existingContact: string, newContact: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any, tok = a.token) =>
  (await app()).inject({ method, url, headers: authHeaders(tok), ...(payload !== undefined ? { payload } : {}) });
const P = '/v1/gereji/supplier-portal';

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  for (const t of [a, b]) await withTenant(t.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true } }) as any }).execute());
  const s = await call('POST', `${P}/suppliers`, { name: 'FIXTURE Tyre House Ltd', category: 'tyres', currency: 'TZS' });
  expect(s.statusCode, s.body).toBe(201); supplier = s.json().id;
  expect(s.json().category).toBe('tyres');
  await withTenant(a.tenantId, async trx => {
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Tyre House (customer)' } as any).returning('id').executeTakeFirstOrThrow()).id;
    // An existing CRM contact, made the way Contacts makes one (party first, then the contact with the same id).
    const party = await trx.insertInto('parties').values({ tenant_id: a.tenantId, party_type: 'PERSON', display_name: 'FIXTURE Asha', visibility: 'TENANT' } as any).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('party_people').values({ tenant_id: a.tenantId, party_id: party.id, first_name: 'FIXTURE Asha' } as any).execute();
    await trx.insertInto('contacts').values({ id: party.id, party_id: party.id, tenant_id: a.tenantId, first_name: 'FIXTURE Asha', email: 'fixture-asha@example.com', status: 'ACTIVE' } as any).execute();
    existingContact = party.id;
  });
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, async trx => {
    await sql`delete from crm_activities where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from crm_tasks where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from party_relationships where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from party_affiliations where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from party_channels where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from contacts where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from party_people where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from suppliers where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from customers where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from party_organizations where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from parties where tenant_id = ${a.tenantId}`.execute(trx);
  });
  if (a) await a.cleanup(); if (b) await b.cleanup();
}, 120000);

it('categories: the Gulax list is offered, saved, and an unknown value is refused', async () => {
  expect((await call('GET', `${P}/supplier-categories`)).json().categories).toContain('aviation_parts');
  const ok = await call('PATCH', `${P}/suppliers/${supplier}/category`, { category: 'lubricants' });
  expect(ok.statusCode, ok.body).toBe(200); expect(ok.json().category).toBe('lubricants');
  expect((await call('PATCH', `${P}/suppliers/${supplier}/category`, { category: 'snacks' })).statusCode).toBe(400);
  expect((await call('GET', `${P}/suppliers`)).json().find((x: any) => x.id === supplier).category).toBe('lubricants');
});

it('people: attach an existing CRM contact and create a new one; both are real CRM contacts', async () => {
  const found = (await call('GET', `${P}/suppliers/${supplier}/crm/contacts?q=asha`)).json();
  expect(found.map((x: any) => x.id)).toContain(existingContact);
  const att = await call('POST', `${P}/suppliers/${supplier}/people`, { contact_id: existingContact, job_title: 'Sales rep' });
  expect(att.statusCode, att.body).toBe(201);
  expect((await call('POST', `${P}/suppliers/${supplier}/people`, { contact_id: existingContact })).statusCode).toBe(409);
  expect((await call('GET', `${P}/suppliers/${supplier}/crm/contacts?q=asha`)).json()).toEqual([]);   // already attached

  const add = await call('POST', `${P}/suppliers/${supplier}/people`, { first_name: 'FIXTURE Juma', last_name: 'Accounts', email: 'fixture-juma@example.com', phone: '+255 700 000 001' });
  expect(add.statusCode, add.body).toBe(201); newContact = add.json().contact_id;
  const dupe = await call('POST', `${P}/suppliers/${supplier}/people`, { first_name: 'Other', email: 'FIXTURE-JUMA@example.com' });
  expect(dupe.statusCode).toBe(409);                                                                    // same email → attach instead

  const contact = await withTenant(a.tenantId, trx => trx.selectFrom('contacts').select(['party_id', 'company']).where('tenant_id', '=', a.tenantId).where('id', '=', newContact).executeTakeFirstOrThrow());
  expect(contact.party_id).toBe(newContact); expect(contact.company).toBe('FIXTURE Tyre House Ltd');

  const crm = (await call('GET', `${P}/suppliers/${supplier}/crm`)).json();
  expect(crm.people.map((x: any) => x.name).sort()).toEqual(['FIXTURE Asha', 'FIXTURE Juma Accounts']);
  expect(crm.people.find((x: any) => x.id === existingContact)).toMatchObject({ is_primary: true, job_title: 'Sales rep' });
});

it('people: removing ends the link but keeps the CRM contact', async () => {
  const rm = await call('POST', `${P}/suppliers/${supplier}/people/${newContact}/remove`);
  expect(rm.statusCode, rm.body).toBe(200);
  expect((await call('GET', `${P}/suppliers/${supplier}/crm`)).json().people.length).toBe(1);
  const still = await withTenant(a.tenantId, trx => trx.selectFrom('contacts').select('id').where('tenant_id', '=', a.tenantId).where('id', '=', newContact).executeTakeFirst());
  expect(still).toBeTruthy();
  expect((await call('POST', `${P}/suppliers/${supplier}/people`, { contact_id: newContact })).statusCode).toBe(201);   // can be re-attached
});

it('also a customer: the reviewed SAME_ORGANIZATION link, managers only', async () => {
  const junior = await a.addUser('JUNIOR');
  expect((await call('POST', `${P}/suppliers/${supplier}/same-as`, { customer_id: customer }, junior.token)).statusCode).toBe(403);
  const ok = await call('POST', `${P}/suppliers/${supplier}/same-as`, { customer_id: customer });
  expect(ok.statusCode, ok.body).toBe(200);
  expect((await call('GET', `${P}/suppliers/${supplier}/crm`)).json().customers.map((x: any) => x.id)).toEqual([customer]);
  const off = await call('POST', `${P}/suppliers/${supplier}/same-as/remove`, { customer_id: customer });
  expect(off.statusCode, off.body).toBe(200);
  expect((await call('GET', `${P}/suppliers/${supplier}/crm`)).json().customers).toEqual([]);
});

it('notes and tasks land on the supplier\'s CRM timeline', async () => {
  const n = await call('POST', `${P}/suppliers/${supplier}/notes`, { type: 'call', body: 'Asked about 195/65R15 stock' });
  expect(n.statusCode, n.body).toBe(201);
  expect((await call('POST', `${P}/suppliers/${supplier}/notes`, { body: '   ' })).statusCode).toBe(400);
  const t = await call('POST', `${P}/suppliers/${supplier}/tasks`, { title: 'Chase price list', due_at: '2027-01-05', assigned_to: a.userId });
  expect(t.statusCode, t.body).toBe(201);
  const d = await call('PATCH', `${P}/suppliers/${supplier}/tasks/${t.json().id}`, { done: true });
  expect(d.statusCode, d.body).toBe(200); expect(d.json().done).toBe(true);
  const crm = (await call('GET', `${P}/suppliers/${supplier}/crm`)).json();
  expect(crm.tasks[0]).toMatchObject({ title: 'Chase price list', done: true });
  expect(crm.activity.map((x: any) => x.type)).toEqual(expect.arrayContaining(['call', 'task_added', 'task_done']));
});

it('another workspace sees none of it', async () => {
  expect((await call('GET', `${P}/suppliers/${supplier}/crm`, undefined, b.token)).statusCode).toBe(404);
  expect((await call('POST', `${P}/suppliers/${supplier}/notes`, { body: 'x' }, b.token)).statusCode).toBe(404);
  expect((await call('POST', `${P}/suppliers/${supplier}/people`, { contact_id: existingContact }, b.token)).statusCode).toBe(404);
});
