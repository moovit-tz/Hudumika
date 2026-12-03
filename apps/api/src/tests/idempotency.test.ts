// Platform-wide Idempotency-Key (migration 934, middleware/idempotency.ts):
// a retried POST runs once, a failure is never replayed, a reused key with a
// different body is refused, and keys never cross tenants.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { dbPlatform } from '../db/client.js';
import { enforceIdempotency, registerIdempotencyHooks } from '../middleware/idempotency.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

describe('Idempotency-Key', () => {
  let A: TestTenant, B: TestTenant;
  let mini: FastifyInstance;
  let runs = 0;

  beforeAll(async () => {
    A = await createTestTenant('TENANT_ADMIN');
    B = await createTestTenant('TENANT_ADMIN');
    mini = Fastify();
    mini.addHook('preHandler', async (request, reply) => {
      const tenant = request.headers['x-tenant'] === 'B' ? B : A;
      (request as any).user = { tenant_id: tenant.tenantId, sub: tenant.userId };
      if (await enforceIdempotency(request, reply)) return reply;
    });
    registerIdempotencyHooks(mini);
    mini.post('/thing', async (request, reply) => {
      runs += 1;
      const body = request.body as { fail?: boolean; slow?: boolean };
      if (body.slow) await new Promise(r => setTimeout(r, 400));
      if (body.fail) return reply.status(400).send({ error: 'no' });
      reply.status(201);
      return { run: runs };
    });
    await mini.ready();
  }, 180_000);
  afterAll(async () => { await mini?.close(); await A?.cleanup(); await B?.cleanup(); }, 240_000);

  const post = (key: string | undefined, payload: unknown, tenant: 'A' | 'B' = 'A') =>
    mini.inject({ method: 'POST', url: '/thing', payload: payload as any, headers: { 'x-tenant': tenant, ...(key ? { 'idempotency-key': key } : {}) } });

  it('runs once and replays the stored response on retry', async () => {
    const before = runs;
    const a = await post('k-replay', { x: 1 });
    const b = await post('k-replay', { x: 1 });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.json()).toEqual(a.json());
    expect(runs - before).toBe(1);
  });

  it('refuses the same key with a different body', async () => {
    await post('k-diff', { x: 1 });
    const r = await post('k-diff', { x: 2 });
    expect(r.statusCode).toBe(422);
  });

  it('never replays a failure: the retry runs for real', async () => {
    const before = runs;
    expect((await post('k-fail', { fail: true })).statusCode).toBe(400);
    const again = await post('k-fail', { fail: true });
    expect(again.statusCode).toBe(400);
    expect(again.headers['idempotent-replayed']).toBeUndefined();
    expect(runs - before).toBe(2);
  });

  it('answers 409 to a parallel duplicate while the first is still running', async () => {
    const [x, y] = await Promise.all([post('k-par', { slow: true }), new Promise(r => setTimeout(r, 100)).then(() => post('k-par', { slow: true }))]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
  });

  it('keeps keys per tenant', async () => {
    const before = runs;
    await post('k-tenant', { x: 1 }, 'A');
    const b = await post('k-tenant', { x: 1 }, 'B');
    expect(b.headers['idempotent-replayed']).toBeUndefined();
    expect(runs - before).toBe(2);
  });

  it('leaves requests without the header alone, and rejects a malformed key', async () => {
    const before = runs;
    await post(undefined, { x: 1 }); await post(undefined, { x: 1 });
    expect(runs - before).toBe(2);
    expect((await post('has space', { x: 1 })).statusCode).toBe(400);
  });

  it('is wired into authenticate on the real app', async () => {
    const app = await getApp();
    const headers = { ...authHeaders(A.token), 'idempotency-key': 'k-real-customer' };
    const name = `Idem ${Date.now()}`;
    const a = await app.inject({ method: 'POST', url: '/v1/customers', headers, payload: { name } });
    const b = await app.inject({ method: 'POST', url: '/v1/customers', headers, payload: { name } });
    expect(a.statusCode, a.body).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    const rows = await dbPlatform.selectFrom('customers').select('id').where('tenant_id', '=', A.tenantId).where('name', '=', name).execute();
    expect(rows).toHaveLength(1);
  });
});
