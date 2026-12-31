// cap_mac.js — runs on a real macOS GitHub Actions runner.
// Opens m.ceair.com flight list, triggers the captcha, waits for FeiLin Log2,
// saves InitCaptchaV2 response + Log2 post body + HAR + debug page dump into ./out
const pw = require('playwright');
const fs = require('fs');
const path = require('path');

const BTYPE = process.argv[2] || 'chromium'; // chromium | webkit
const engine = BTYPE === 'webkit' ? pw.webkit : pw.chromium;

(async () => {
  fs.mkdirSync('out', { recursive: true });
  let browser;
  try {
    // channel:'chromium' = 新版 headless（UA 不带 HeadlessChrome）
    browser = await engine.launch(BTYPE === 'chromium' ? { headless: true, channel: 'chromium' } : { headless: true });
  } catch (e) {
    console.log('launch fallback', e.message);
    browser = await engine.launch({ headless: true });
  }
  const bver = await browser.version();
  console.log('BROWSER', BTYPE, bver);
  const uaOverride = BTYPE === 'chromium'
    ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + bver.split('.')[0] + '.0.0.0 Safari/537.36'
    : undefined;
  const context = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1510, height: 865 },
    userAgent: uaOverride,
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

  // 带 newParam 直接触发查询 -> 出验证码
  const TARGET = 'https://m.ceair.com/mapp/reserve/flightList?newParam=%7B%22depCode%22%3A%22SHA%22%2C%22depN%22%3A%22%E4%B8%8A%E6%B5%B7%22%2C%22dt%22%3A%221%22%2C%22arrCode%22%3A%22BJS%22%2C%22arrN%22%3A%22%E5%8C%97%E4%BA%AC%22%2C%22at%22%3A%221%22%2C%22flightDate%22%3A%2220270205%22%2C%22curIndex%22%3A0%2C%22tripType%22%3A0%2C%22adtCount%22%3A1%2C%22chdCount%22%3A0%2C%22infCount%22%3A0%2C%22productType%22%3A%22CASH%22%2C%22productCode%22%3A%22%22%7D';
  await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
  console.log('URL', page.url(), 'TITLE', await page.title());

  // 找出所有“搜索/查询”可点元素并打日志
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

  // 优先点击带 .search-btn 的，其次点文字为“搜索/查询”的最上层元素
  let clicked = null;
  if (!log2Post) {
    const sb = page.locator('.search-btn, [class*="search-btn"], [class*="searchBtn"], [class*="search_btn"]').first();
    if (await sb.count()) {
      await sb.click({ force: true, timeout: 5000 }).then(() => { clicked = 'selector'; }).catch((e) => console.log('click1', e.message));
    }
    if (!clicked && cands.length) {
      const c = cands.find((x) => /搜索|查询/.test(x.txt)) || cands[0];
      await page.mouse.click(c.x + c.w / 2, c.y + c.h / 2).then(() => { clicked = 'coord'; }).catch((e) => console.log('click2', e.message));
    }
  }

  for (let i = 0; i < 60 && !log2Post; i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2000);

  await page.screenshot({ path: path.join('out', 'page.png'), fullPage: false }).catch(() => {});
  const txt = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
  fs.writeFileSync(path.join('out', 'page.txt'), String(txt).slice(0, 20000));
  fs.writeFileSync(path.join('out', 'capture.json'), JSON.stringify({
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
