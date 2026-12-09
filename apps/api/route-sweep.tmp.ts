/**
 * Temporary: GET-route sweep. Builds the real app, records every GET route,
 * calls each parameterless one as the demo tenant admin (and /v1/admin, /v1/staff
 * as the demo super admin), and writes a JSON report. Read-only routes only.
 */
import fs from 'fs';
import { server, registerApp } from './src/index.js';
import { dbPlatform } from './src/db/client.js';
import { loginEmail } from './src/lib/login-email.js';

const routes: { url: string; method: string }[] = [];
server.addHook('onRoute', r => {
  const methods = Array.isArray(r.method) ? r.method : [r.method];
  if (methods.includes('GET')) routes.push({ url: r.url, method: 'GET' });
});
await registerApp();
await server.ready();

const SKIP = /sync|oauth|callback|authori[sz]e|connect|webhook|download|export|stream|events?$|\/sse|\/ws\b|websocket|send|unsubscribe|track|pixel|logout|signout|verify|redirect|\/test\b|ping|probe|health\/deep|backup|\.ics|\/feed|metrics$|docs|swagger|openapi|\*/i;

async function tokenFor(email: string) {
  const u = await dbPlatform.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();
  if (!u) throw new Error(`No user ${email}`);
  const now = Math.floor(Date.now() / 1000);
  return { token: server.jwt.sign({ sub: u.id, tenant_id: u.tenant_id, role: u.role, email: loginEmail(u as any), name: u.name, iat: now, exp: now + 7200 }), user: u };
}
const admin = await tokenFor('admin@msomi.co');
const sa = await tokenFor('viden@optin.co.tz');

const uniq = [...new Map(routes.map(r => [r.url, r])).values()].sort((a, b) => a.url.localeCompare(b.url));
const withParams = uniq.filter(r => r.url.includes(':'));
const candidates = uniq.filter(r => !r.url.includes(':') && r.url.startsWith('/v1/'));
const skipped = candidates.filter(r => SKIP.test(r.url));
const run = candidates.filter(r => !SKIP.test(r.url));

const results: any[] = [];
let i = 0;
for (const r of run) {
  i++;
  const who = /^\/v1\/(admin|staff|superadmin|platform)\b/.test(r.url) ? sa : admin;
  const t0 = Date.now();
  let status = 0, body = '';
  try {
    const res = await Promise.race([
      server.inject({ method: 'GET', url: r.url, headers: { authorization: `Bearer ${who.token}` } }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout 20s')), 20000)),
    ]);
    status = res.statusCode; body = res.body.slice(0, 300);
  } catch (e: any) { status = -1; body = String(e?.message ?? e).slice(0, 300); }
  results.push({ url: r.url, as: who === sa ? 'superadmin' : 'tenant_admin', status, ms: Date.now() - t0, body: status >= 400 || status < 0 ? body : undefined });
  if (i % 100 === 0) console.error(`${i}/${run.length}`);
}
fs.writeFileSync(process.argv[2], JSON.stringify({ total_get: uniq.length, with_params: withParams.length, skipped: skipped.map(s => s.url), results }, null, 1));
console.error('done');
process.exit(0);
