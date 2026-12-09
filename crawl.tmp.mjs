// Temporary: read-only crawl of the Hudumika web app (localhost:5173) as the demo Tenant Admin.
// Visits seed routes + every same-origin link found (menus included), never clicks buttons.
import { chromium } from 'playwright';
import fs from 'fs';

const [seedFile, outFile, roleLabel] = process.argv.slice(2); // roleLabel: path to a token file
const BASE = 'http://localhost:5173';
const seeds = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
const SKIP = /accept-invite|accept-customer-invite|2fa-setup|signup|sign-up|forgot|\/sso(?:$|[?\/])|\/login(?:$|[?\/])|join\/|onboard\/invite|logout|sign-?out|\/auth\/|oauth|callback|reset-password|verify|download|export|print|mailto:|tel:|\/api\/|\/saml\/|\/authorize|\/\.well-known\/|\.pdf|\.csv/i;
const ERR_TEXT = /Something went wrong|Unexpected Application Error|Cannot read propert|is not a function|is not defined|Minified React error|Failed to fetch dynamically imported module|Error loading page/i;
const norm = p => p.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/\d+(?=\/|$)/g, '/:n');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
// Session: a dev JWT minted in-process for the demo user (same as the API tests), set as the access cookie.
await ctx.addCookies([{ name: 'hudumika_access', value: fs.readFileSync(roleLabel, 'utf8').trim(), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
const login = await ctx.newPage();
await login.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
// The SPA only trusts the cookie once a signed-in user is stored locally (what completeLogin writes).
const me = await login.evaluate(async () => { const r = await fetch('/v1/identity/me', { credentials: 'include' }); const j = await r.json(); if (r.ok) localStorage.setItem('hudumika_user', JSON.stringify(j)); return { ok: r.ok, email: j.email, role: j.role, user: j }; });
if (!me.ok) { console.error('Error: session cookie not accepted'); process.exit(1); }
await login.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' }); await login.waitForTimeout(4000);
const signedIn = !(await login.getByText('Continue with Ondi').count());
console.error('signed in:', signedIn, me.email, me.role, 'at', login.url());
if (!signedIn) { console.error('Error: SPA still shows sign-in'); process.exit(1); }
await login.close();
// Pre-sign-in pages (invites, 2FA set-up) legitimately clear the stored user; restore it before every page.
const storedUser = JSON.stringify(me.user);
await ctx.addInitScript(u => { try { if (!localStorage.getItem('hudumika_user')) localStorage.setItem('hudumika_user', u); } catch {} }, storedUser);

const prior = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')): [];
const done0 = new Set(prior.map(r => r.path));
const queue = seeds.filter(s => !done0.has(s) && !SKIP.test(s)); const seen = new Set(done0); const patternCount = new Map(); const results = [...prior];
for (const r of prior) { const k = norm(r.path); patternCount.set(k, (patternCount.get(k) ?? 0) + 1); }
const enqueue = p => {
  if (!p || SKIP.test(p) || seen.has(p)) return;
  const k = norm(p); const n = patternCount.get(k) ?? 0;
  if (k !== p && n >= 2) return;
  patternCount.set(k, n + 1); seen.add(p); queue.push(p);
};
for (const s of queue) { seen.add(s); patternCount.set(norm(s), (patternCount.get(norm(s)) ?? 0) + 1); }

async function visit(page, path) {
  const rec = { path, final: null, apiErrors: [], pageErrors: [], consoleErrors: [], errText: null, links: 0 };
  const onResp = r => { const u = r.url(); if (u.includes('/v1/') && (r.status() >= 500 || r.status() === 404)) rec.apiErrors.push(`${r.status()} ${r.request().method()} ${u.replace(BASE, '').slice(0, 140)}`); };
  const onPageErr = e => rec.pageErrors.push(String(e.message).slice(0, 200));
  const onConsole = m => { if (m.type() === 'error') rec.consoleErrors.push(m.text().slice(0, 200)); };
  page.on('response', onResp); page.on('pageerror', onPageErr); page.on('console', onConsole);
  try {
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.mouse.move(100 + Math.random() * 400, 200 + Math.random() * 300);
    const t0 = Date.now();
    await page.waitForFunction(() => (document.body?.innerText ?? '').trim().length >= 40, null, { timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(2000);
    rec.renderMs = Date.now() - t0;
    rec.final = new URL(page.url()).pathname + new URL(page.url()).search;
    const text = await page.evaluate(() => document.body?.innerText?.slice(0, 20000) ?? '');
    const m = text.match(ERR_TEXT); if (m) rec.errText = text.slice(Math.max(0, m.index - 80), m.index + 160).replace(/\s+/g, ' ');
    if (/LOCKED\s/.test(text) && /Enter your password to unlock/.test(text)) rec.errText = 'IDLE_LOCK';
    rec.blank = text.trim().length < 20;
    rec.signedOut = /returnTo=/.test(page.url()) || /Continue with Ondi/.test(text);
    const hrefs = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')));
    for (const h of hrefs) {
      if (!h || h.startsWith('#') || /^(mailto|tel|javascript):/.test(h)) continue;
      let u; try { u = new URL(h, BASE); } catch { continue; }
      if (u.origin !== BASE) continue;
      rec.links++; enqueue(u.pathname + (u.search && !/[?&](token|code)=/.test(u.search) ? u.search : ''));
    }
  } catch (e) { rec.pageErrors.push('NAV: ' + String(e.message).slice(0, 160)); }
  page.off('response', onResp); page.off('pageerror', onPageErr); page.off('console', onConsole);
  return rec;
}

const WORKERS = 3; let done = 0; let signedOutRun = 0;
await Promise.all(Array.from({ length: WORKERS }, async () => {
  const page = await ctx.newPage();
  while (queue.length) {
    const p = queue.shift();
    const r = await visit(page, p);
    results.push(r);
    if (r.signedOut) { console.error('signed-out page:', p); if (++signedOutRun >= 5) { console.error('Error: LOGGED OUT (5 in a row)'); fs.writeFileSync(outFile, JSON.stringify(results)); process.exit(2); } } else signedOutRun = 0;
    if (++done % 50 === 0) { console.error(`${done} visited, ${queue.length} queued`); fs.writeFileSync(outFile, JSON.stringify(results)); }
  }
  await page.close();
}));
fs.writeFileSync(outFile, JSON.stringify(results));
console.error('done', results.length);
await browser.close();
