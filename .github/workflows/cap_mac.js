// cap_mac.js — runs on a real macOS GitHub Actions runner.
// Opens m.ceair.com flight list, triggers the captcha, waits for FeiLin Log2,
// saves InitCaptchaV2 response + Log2 post body + HAR into ./out
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  fs.mkdirSync('out', { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    recordHar: { path: path.join('out', 'mac-mu-capture.har') },
  });
  const page = await context.newPage();

  let initBody = null;
  let log2Post = null;
  const reqs = [];

  page.on('request', (req) => {
    const pd = req.postData() || '';
    if (pd.includes('Action=Log2')) {
      log2Post = pd;
      console.log('GOT Log2 post len', pd.length);
    }
    if (/captcha/.test(req.url())) reqs.push(req.method() + ' ' + req.url());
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
  await page.waitForTimeout(5000);
  console.log('URL', page.url());

  // 触发验证码：沿用 cdp_mu_mac_capture.py 的选择器，再兜底点“搜索”
  const btn = page.locator('.search-btn, [class*="search-btn"]').first();
  if (await btn.count()) {
    await btn.click({ force: true }).catch((e) => console.log('click1', e.message));
  } else {
    await page.getByText('搜索').first().click({ timeout: 5000 }).catch((e) => console.log('click2', e.message));
  }

  for (let i = 0; i < 60 && !log2Post; i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: path.join('out', 'page.png') }).catch(() => {});

  fs.writeFileSync(path.join('out', 'capture.json'), JSON.stringify({
    init: initBody ? JSON.parse(initBody) : null,
    log2_post: log2Post,
    urls: reqs.slice(-40),
  }, null, 1));
  await context.close();
  await browser.close();
  console.log('DONE log2=' + !!log2Post + ' init=' + !!initBody);
})();
