import { chromium } from 'playwright'; import fs from 'fs';
const [tok, ...paths] = process.argv.slice(2); const BASE='http://localhost:5173';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport:{width:1440,height:900} });
await ctx.addCookies([{ name:'hudumika_access', value: fs.readFileSync(tok,'utf8').trim(), domain:'localhost', path:'/', httpOnly:true, sameSite:'Lax' }]);
const p = await ctx.newPage(); await p.goto(BASE+'/', {waitUntil:'domcontentloaded'});
await p.evaluate(async()=>{const r=await fetch('/v1/identity/me',{credentials:'include'}); localStorage.setItem('hudumika_user', JSON.stringify(await r.json()));});
for (const path of paths) {
  const bad=[], pe=[], ce=[];
  const onR = r => { const u=r.url(); if(u.includes('/v1/') && (r.status()>=500||r.status()===404||r.status()===429) && !/avatar/.test(u)) bad.push(r.status()+' '+u.replace(BASE,'').slice(0,90)); };
  const onE = e => pe.push(e.message.slice(0,140)); const onC = m => { if (m.type()==='error' && !/Failed to load resource|WebSocket/.test(m.text())) ce.push(m.text().slice(0,140)); };
  p.on('response', onR); p.on('pageerror', onE); p.on('console', onC);
  const t0=Date.now(); let nav='ok';
  try { await p.goto(BASE+path,{waitUntil:'domcontentloaded', timeout: 60000}); } catch(e){ nav='NAV '+e.message.slice(0,60); }
  await p.waitForFunction(() => (document.body?.innerText ?? '').trim().length >= 40, null, { timeout: 30000 }).catch(()=>{}); await p.waitForTimeout(3000);
  const txt = (await p.evaluate(()=>document.body.innerText)).trim();
  console.log(JSON.stringify({ path, final: new URL(p.url()).pathname, ms: Date.now()-t0, nav, len: txt.length, h: txt.split('\n').slice(0,3).join(' / ').slice(0,90), bad: [...new Set(bad)], pe, ce: [...new Set(ce)] }));
  p.off('response', onR); p.off('pageerror', onE); p.off('console', onC);
}
await b.close();
