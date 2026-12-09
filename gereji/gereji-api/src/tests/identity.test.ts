import { describe, it, expect } from 'vitest';
import { hudumikaIdentityResolver } from '../lib/identity.js';
import { gulaxRoleFor } from '../middleware/auth.js';

/** A token-shaped string carrying the claims gereji-api reads after Hudumika has accepted it. */
const token = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

const meBody = { user: { id: 'u1', name: 'Asha', role: 'manager', email: 'asha@example.test' }, tenant: { id: 't1' } };

function stubFetch(responses: Array<() => Response | Promise<Response>>) {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    const next = responses.shift();
    if (!next) throw new Error('unexpected call');
    return next();
  }) as typeof fetch;
  return { impl, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('hudumikaIdentityResolver', () => {
  it('asks Hudumika /v1/gereji/me and returns its user, role upper-cased, scopes from the token', async () => {
    const { impl, calls } = stubFetch([() => json(200, meBody)]);
    const resolve = hudumikaIdentityResolver('http://hud.test/', impl);
    const r = await resolve(token({ scope: 'openid gereji.read', exp: Math.floor(Date.now() / 1000) + 3600 }));
    expect(calls).toEqual(['http://hud.test/v1/gereji/me']);
    expect(r).toEqual({ ok: true, identity: { sub: 'u1', tenant_id: 't1', role: 'MANAGER', email: 'asha@example.test', name: 'Asha', scopes: ['openid', 'gereji.read'] } });
  });

  it('caches a success, so the second request does not call Hudumika again', async () => {
    const { impl, calls } = stubFetch([() => json(200, meBody)]);
    const resolve = hudumikaIdentityResolver('http://hud.test', impl);
    const t = token({ exp: Math.floor(Date.now() / 1000) + 3600 });
    await resolve(t);
    const again = await resolve(t);
    expect(again.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('does not cache a token that has already expired', async () => {
    const { impl, calls } = stubFetch([() => json(200, meBody), () => json(401, {})]);
    const resolve = hudumikaIdentityResolver('http://hud.test', impl);
    const t = token({ exp: Math.floor(Date.now() / 1000) - 5 });
    await resolve(t);
    const second = await resolve(t);
    expect(calls).toHaveLength(2);
    expect(second).toMatchObject({ ok: false, status: 401 });
  });

  it('maps a rejected or revoked token to 401 and never caches failures', async () => {
    const { impl, calls } = stubFetch([() => json(401, { error: 'revoked' }), () => json(401, {})]);
    const resolve = hudumikaIdentityResolver('http://hud.test', impl);
    const t = token({});
    expect(await resolve(t)).toMatchObject({ ok: false, status: 401 });
    expect(await resolve(t)).toMatchObject({ ok: false, status: 401 });
    expect(calls).toHaveLength(2);
  });

  it("passes Hudumika's entitlement refusal through as 403", async () => {
    const { impl } = stubFetch([() => json(403, { error: 'Gereji is not part of this workspace plan' })]);
    const r = await hudumikaIdentityResolver('http://hud.test', impl)(token({}));
    expect(r).toEqual({ ok: false, status: 403, error: 'Gereji is not part of this workspace plan' });
  });

  it('fails closed (503) when Hudumika errors or cannot be reached', async () => {
    const { impl } = stubFetch([() => json(500, {}), () => { throw new TypeError('fetch failed'); }]);
    const resolve = hudumikaIdentityResolver('http://hud.test', impl);
    expect(await resolve(token({ a: 1 }))).toMatchObject({ ok: false, status: 503 });
    expect(await resolve(token({ a: 2 }))).toMatchObject({ ok: false, status: 503 });
  });

  it('refuses an answer with no workspace user', async () => {
    const { impl } = stubFetch([() => json(200, { user: null, tenant: { id: 't1' } })]);
    expect(await hudumikaIdentityResolver('http://hud.test', impl)(token({}))).toMatchObject({ ok: false, status: 401 });
  });

  it('treats a token without a scope claim as unscoped (null), not as having no access', async () => {
    const { impl } = stubFetch([() => json(200, meBody)]);
    const r = await hudumikaIdentityResolver('http://hud.test', impl)(token({}));
    expect(r.ok && r.identity.scopes).toBeNull();
  });
});

describe('gulaxRoleFor', () => {
  it('keeps workspace admins and managers as Hudumika says, even with a Gulax profile', () => {
    expect(gulaxRoleFor('ADMIN', [{ profile_type: 'independent_fundi', customer_id: null }]).role).toBe('ADMIN');
    expect(gulaxRoleFor('manager', []).role).toBe('MANAGER');
  });

  it('narrows an ordinary member to their Gulax profile', () => {
    expect(gulaxRoleFor('JUNIOR', [{ profile_type: 'customer', customer_id: 'c9' }])).toEqual({ role: 'CUSTOMER', customer_id: 'c9', extraScopes: [] });
    expect(gulaxRoleFor('SENIOR', [{ profile_type: 'fleet_rep', customer_id: null }]).role).toBe('FLEET_REP');
    expect(gulaxRoleFor('SENIOR', [{ profile_type: 'independent_fundi', customer_id: null }]).role).toBe('INDEPENDENT_FUNDI');
    expect(gulaxRoleFor('JUNIOR', [{ profile_type: 'company_technician', customer_id: null }]).role).toBe('TECHNICIAN');
  });

  it('grants aviation quality sign-off only through the aviation_quality profile', () => {
    expect(gulaxRoleFor('SENIOR', [{ profile_type: 'aviation_quality', customer_id: null }])).toEqual({ role: 'AVIATION_QUALITY', customer_id: null, extraScopes: ['manage:anga-quality'] });
    expect(gulaxRoleFor('MANAGER', [{ profile_type: 'aviation_quality', customer_id: null }]).extraScopes).toEqual(['manage:anga-quality']);
    expect(gulaxRoleFor('SENIOR', []).extraScopes).toEqual([]);
  });

  it('leaves a Hudumika CUSTOMER a customer even before a profile links their customer record', () => {
    expect(gulaxRoleFor('CUSTOMER', [])).toEqual({ role: 'CUSTOMER', customer_id: null, extraScopes: [] });
  });
});
