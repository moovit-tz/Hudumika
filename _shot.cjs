const { chromium } = require('playwright');
(async () => {
  const [,, url, out, w, h, full] = process.argv;
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: +w || 1440, height: +h || 900 } });
  await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out, fullPage: full === 'full' });
  if (process.env.DUMP) {
    const info = await p.evaluate(() => {
      const pick = sel => [...document.querySelectorAll(sel)].slice(0,6).map(e => { const s = getComputedStyle(e); return { tag: e.tagName, cls: (e.className||'').toString().slice(0,80), text: (e.textContent||'').trim().slice(0,40), bg: s.backgroundColor, bgi: s.backgroundImage.slice(0,120), radius: s.borderRadius, border: s.border, shadow: s.boxShadow.slice(0,160), font: s.fontFamily.slice(0,50), size: s.fontSize, weight: s.fontWeight, pad: s.padding, h: e.getBoundingClientRect().height|0 }; });
      return { body: getComputedStyle(document.body).backgroundColor, bodyImg: getComputedStyle(document.body).backgroundImage.slice(0,200), aside: pick('aside, nav'), header: pick('header'), buttons: pick('button'), cards: pick('[class*=card], section'), table: pick('table, th, td'), h1: pick('h1,h2'), inputs: pick('input'), badges: pick('[class*=badge],[class*=pill],[class*=chip]') };
    });
    console.log(JSON.stringify(info, null, 1));
  }
  const links = await p.evaluate(() => [...new Set([...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')))].slice(0,60));
  console.log('LINKS', JSON.stringify(links));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
