// cap_mac.js — runs on a real macOS GitHub Actions runner.
// usage: node cap_mac.js [chromium|webkit]
const pw = require('playwright');
const fs = require('fs');
const path = require('path');

const BTYPE = process.argv[2] || 'chromium'; // chromium | webkit
const engine = BTYPE === 'webkit' ? pw.webkit : pw.chromium;

(async () => {
  fs.mkdirSync('out', { recursive: true });
  const browser = await engine.launch({ headless: true });
  console.log('BROWSER', BTYPE, await browser.version());
  const context = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1510, height: 865 },
    recordHar: { path: path.join('out', 'mac-mu-capture-' + BTYPE + '.har') },
  });
  const page = await context.newPage();

  let initBody = null;
  let log2Post = null;
  const reqs = [];

  page.on('request', (req) => {
    const pd = req.postData() || '';
    const u = req.url();
    if (pd.includes('Action=Log2')) {
      log2Post = pd;
      console.log('GOT Log2 post len', pd.length);
    }
    if (/captcha/i.test(u)) {
      reqs.push(req.method() + ' ' + u);
      console.log('CAPTCHA REQ', req.method(), u.slice(0, 150));
    }
  });
  page.on('response', async (resp) => {
    try {
      const u = resp.url();
      if (u.includes('captcha-pro-open') && !u.includes('-verify') && !u.includes('upload.')) {
        const t = await resp.text();
        if (t.includes('DeviceConfig')) {
          initBody = t;
          console.log('GOT InitCaptchaV2 resp len', t.length);
        }
      }
    } catch (e) {}
  });

  await page.goto('https://m.ceair.com/mapp/reserve/flightList', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
  console.log('URL', page.url(), 'TITLE', await page.title());

  const cands = await page.evaluate(() => {
    const out = [];
    const els = Array.from(document.querySelectorAll('button, a, div, span'));
    for (const e of els) {
      const t = (e.innerText || '').trim();
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && t.length > 0 && t.length < 12 && (/搜索|查询/.test(t) || /search/i.test(String(e.className)))) {
        out.push({ tag: e.tagName, cls: String(e.className).slice(0, 60), txt: t, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return out.slice(0, 20);
  });
  console.log('CANDS', JSON.stringify(cands));

  let clicked = null;
  const sb = page.locator('.search-btn, [class*="search-btn"], [class*="searchBtn"], [class*="search_btn"]').first();
  if (await sb.count()) {
    await sb.click({ force: true, timeout: 5000 }).then(() => { clicked = 'selector'; }).catch((e) => console.log('click1', e.message));
  }
  if (!clicked && cands.length) {
    const c = cands.find((x) => /搜索|查询/.test(x.txt)) || cands[0];
    await page.mouse.click(c.x + c.w / 2, c.y + c.h / 2).then(() => { clicked = 'coord'; }).catch((e) => console.log('click2', e.message));
  }

  for (let i = 0; i < 60 && !log2Post; i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2000);

  await page.screenshot({ path: path.join('out', 'page-' + BTYPE + '.png'), fullPage: false }).catch(() => {});
  const txt = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
  fs.writeFileSync(path.join('out', 'page-' + BTYPE + '.txt'), String(txt).slice(0, 20000));
  fs.writeFileSync(path.join('out', 'capture-' + BTYPE + '.json'), JSON.stringify({
    init: initBody ? JSON.parse(initBody) : null,
    log2_post: log2Post,
    clicked,
    cands,
    urls: reqs.slice(-40),
  }, null, 1));
  await context.close();
  await browser.close();
  console.log('DONE log2=' + !!log2Post + ' init=' + !!initBody);
})();
