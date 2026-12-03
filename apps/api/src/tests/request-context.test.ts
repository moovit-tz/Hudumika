// One request id end to end (NOW theme 10): a client id is kept only when it
// is a plain token, and each request's context stays its own.
import { describe, it, expect } from 'vitest';
import { currentRequestId, requestIdFrom, runWithRequest } from '../lib/request-context.js';

describe('request ids', () => {
  it('keeps a plain-token id from the gateway', () => {
    expect(requestIdFrom('7f3a9c2e1b4d5f6a7f3a9c2e1b4d5f6a')).toBe('7f3a9c2e1b4d5f6a7f3a9c2e1b4d5f6a');
  });
  it('replaces anything else with a fresh uuid', () => {
    for (const bad of [undefined, '', 'short', 'has spaces in it', 'x'.repeat(65), '<script>alert(1)</script>']) {
      const id = requestIdFrom(bad);
      expect(/^[0-9a-f-]{36}$/.test(id)).toBe(true);
    }
  });
  it('takes the first value of a repeated header', () => {
    expect(requestIdFrom(['first-request-id', 'second-request-id'])).toBe('first-request-id');
  });
  it('is undefined outside a request and isolated between requests', async () => {
    expect(currentRequestId()).toBeUndefined();
    const seen: string[] = [];
    await Promise.all(['request-aaaaaaaa', 'request-bbbbbbbb'].map(id => new Promise<void>(resolve =>
      runWithRequest({ requestId: id }, () => { setTimeout(() => { seen.push(`${id}=${currentRequestId()}`); resolve(); }, id.endsWith('a') ? 20 : 5); }))));
    expect(seen.sort()).toEqual(['request-aaaaaaaa=request-aaaaaaaa', 'request-bbbbbbbb=request-bbbbbbbb']);
  });
});
