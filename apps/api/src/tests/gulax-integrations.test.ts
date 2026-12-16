import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

describe('Gulax Integration Centre (/v1/gulax/integrations)', () => {
  let ws: TestTenant;
  let owner: { userId: string; token: string };
  let tech: { userId: string; token: string };

  const call = async (method: any, url: string, token: string, payload?: any) => {
    const r = await (await getApp()).inject({
      method,
      url,
      headers: authHeaders(token),
      ...(payload !== undefined ? { payload } : {}),
    });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };

  beforeAll(async () => {
    ws = await createTestTenant();
    await withTenant(ws.tenantId, async trx => {
      const settings = JSON.stringify({
        'enabled-apps': { gulax: true, crm: true, tuma: false },
        company: { currency: 'TZS' },
      });
      await trx.insertInto('tenant_settings')
        .values({ tenant_id: ws.tenantId, settings } as any)
        .onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings }))
        .execute();
    });
    owner = await ws.addUser('OWNER');
    tech = await ws.addUser('TECHNICIAN');
  });

  afterAll(async () => {
    await ws?.cleanup();
  });

  it('rejects unknown app keys with 400', async () => {
    const res = await call('PATCH', '/v1/gulax/integrations/not-a-real-app', owner.token, { status: 'connected' });
    expect(res.status).toBe(400);
    const check = await call('POST', '/v1/gulax/integrations/not-a-real-app/check', owner.token);
    expect(check.status).toBe(400);
  });

  it('reports unentitled apps as unavailable and refuses to mark them connected', async () => {
    const list = await call('GET', '/v1/gulax/integrations', owner.token);
    expect(list.status).toBe(200);
    const tuma = list.body.integrations.find((i: any) => i.app_key === 'tuma');
    expect(tuma).toMatchObject({ app_key: 'tuma', entitled: false, status: 'unavailable' });

    const attempt = await call('PATCH', '/v1/gulax/integrations/tuma', owner.token, { status: 'connected' });
    expect(attempt.status).toBe(403);
  });

  it('allows owner to connect an entitled app and blocks technician from modifying connections', async () => {
    const denied = await call('PATCH', '/v1/gulax/integrations/crm', tech.token, { status: 'connected' });
    expect(denied.status).toBe(403);

    const ok = await call('PATCH', '/v1/gulax/integrations/crm', owner.token, { status: 'connected' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.integration).toMatchObject({ app_key: 'crm', status: 'connected', entitled: true });

    const list = await call('GET', '/v1/gulax/integrations', owner.token);
    const crm = list.body.integrations.find((i: any) => i.app_key === 'crm');
    expect(crm).toMatchObject({ app_key: 'crm', entitled: true, status: 'connected' });
    expect(crm.health_summary).toBeTruthy();
  });
});
