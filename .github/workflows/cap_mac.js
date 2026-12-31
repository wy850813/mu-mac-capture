// cap_mac.js — runs on a real macOS GitHub Actions runner (usage: node cap_mac.js [chromium|webkit])
// 只需要修改下面 PROXY 这一行：
//   格式1: 'http://user:pass@host:port'
//   格式2: 'host:port:user:pass'
//   留空 '' 则不走代理
const PROXY = 'http://DANZ721F:D8F9C5843A5C@103.225.86.27:11409';

const pw = require('playwright');
const fs = require('fs');
const path = require('path');

const BTYPE = process.argv[2] || 'chromium'; // chromium | webkit
const engine = BTYPE === 'webkit' ? pw.webkit : pw.chromium;

function parseProxy(s) {
  s = (s || '').trim();
  if (!s) return undefined;
  let m;
  if ((m = s.match(/^https?:\/\/(?:([^:@/]+)(?::([^@/]+))?@)?([^/:]+):(\d+)/))) {
    return {
      server: 'http://' + m[3] + ':' + m[4],
      username: m[1] ? decodeURIComponent(m[1]) : undefined,
      password: m[2] ? decodeURIComponent(m[2]) : undefined,
    };
  }
  if ((m = s.match(/^([^:\s]+):(\d+):([^:\s]+):(\S+)$/))) {
    return { server: 'http://' + m[1] + ':' + m[2], username: m[3], password: m[4] };
  }
  return undefined;
}

(async () => {
  fs.mkdirSync('out', { recursive: true });
  const proxy = parseProxy(PROXY);
  console.log('PROXY', proxy ? proxy.server : 'none');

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
    proxy,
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

  for (let i = 0; i < 60 && !log2Post; i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2000);

  await page.screenshot({ path: path.join('out', 'page-' + BTYPE + '.png'), fullPage: false }).catch(() => {});
  const txt = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
  fs.writeFileSync(path.join('out', 'page-' + BTYPE + '.txt'), String(txt).slice(0, 20000));
  fs.writeFileSync(path.join('out', 'capture-' + BTYPE + '.json'), JSON.stringify({
    init: initBody ? JSON.parse(initBody) : null,
    log2_post: log2Post,
    proxy: proxy ? proxy.server : null,
    urls: reqs.slice(-40),
  }, null, 1));
  await context.close();
  await browser.close();
  console.log('DONE log2=' + !!log2Post + ' init=' + !!initBody);
})();
