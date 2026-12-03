// A default timeout for outbound calls (NOW theme 9): a silent provider is
// cut off, a slow body is not, and a caller's own signal always wins.
import { describe, it, expect } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { withDefaultTimeout } from '../lib/outbound-timeout.js';

async function server(handler: http.RequestListener) {
  const s = http.createServer(handler);
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, close: () => { s.closeAllConnections(); s.close(); } };
}

describe('outbound timeout', () => {
  it('aborts a call that gets no response headers in time', async () => {
    const s = await server(() => { /* never answers */ });
    const timed = withDefaultTimeout(fetch, 200);
    const started = Date.now();
    let error: any = null;
    try { await timed(s.url); } catch (e) { error = e; }
    s.close();
    expect(error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError' || /within/.test(String(error?.message ?? error?.cause?.message))).toBe(true);
    expect(Date.now() - started < 2000).toBe(true);
  });
  it('does not time the body once headers have arrived', async () => {
    const s = await server((_req, res) => { res.writeHead(200); res.write('a'); setTimeout(() => res.end('b'), 500); });
    const res = await withDefaultTimeout(fetch, 200)(s.url);
    const text = await res.text();
    s.close();
    expect(text).toBe('ab');
  });
  it('leaves a caller-supplied signal alone', async () => {
    const s = await server((_req, res) => { setTimeout(() => { res.writeHead(200); res.end('late but allowed'); }, 400); });
    const res = await withDefaultTimeout(fetch, 200)(s.url, { signal: AbortSignal.timeout(5000) });
    const text = await res.text();
    s.close();
    expect(text).toBe('late but allowed');
  });
  it('leaves large uploads alone', async () => {
    const s = await server((req, res) => { req.resume(); req.on('end', () => setTimeout(() => { res.writeHead(200); res.end('stored'); }, 400)); });
    const res = await withDefaultTimeout(fetch, 200)(s.url, { method: 'PUT', body: Buffer.alloc(2 * 1024 * 1024) });
    const text = await res.text();
    s.close();
    expect(text).toBe('stored');
  });
});
