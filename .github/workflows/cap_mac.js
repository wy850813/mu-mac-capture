// cap_mac.js — runs on a real macOS GitHub Actions runner (usage: node cap_mac.js [chromium|webkit])
// 只需要修改下面 PROXY 这一行：
//   格式1: 'http://user:pass@host:port'
//   格式2: 'host:port:user:pass'
//   留空 '' 则不走代理
const PROXY = 'http://107:107@222.105.47.142:10027';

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
  let proxy = parseProxy(PROXY);
  if (!proxy && process.env.PROXY_KEY) {
    // 静态 PROXY 为空时，在任务内即时取一个新代理（避开 10 分钟时效/排队过期）
    try {
      const j = await (await fetch('https://share.proxy.qg.net/get?key=' + process.env.PROXY_KEY)).json();
      const server = j.data[0].server;
      proxy = { server: 'http://' + server, username: process.env.PROXY_USER, password: process.env.PROXY_PWD };
      console.log('PROXY(fresh)', server);
    } catch (e) { console.log('proxy fetch fail', e.message); }
  }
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
  // alicdn 走这个代理会 ERR_CONNECTION_CLOSED -> 用 route 直接抓（不走代理）再 fulfill
  await context.route('**/*', async (route) => {
    const u = route.request().url();
    if (!/alicdn\.com/.test(u)) return route.continue();
    try {
      const r = await fetch(u); // Node 20 全局 fetch，直接出口
      const buf = Buffer.from(await r.arrayBuffer());
      console.log('DIRECT alicdn', r.status, buf.length, u.slice(0, 90));
      await route.fulfill({
        status: r.status,
        headers: { 'content-type': r.headers.get('content-type') || 'application/javascript; charset=utf-8', 'access-control-allow-origin': '*' },
        body: buf,
      });
    } catch (e) {
      console.log('alicdn direct fail', e.message);
      await route.continue();
    }
  });
  const page = await context.newPage();
  page.on('console', (m) => { const t = m.text(); if (t && t.length < 500) console.log('CONSOLE', m.type(), t.slice(0, 300)); });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));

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
      // WAF 挑战页（aliyunCaptcha / 19x5u7lo）是作为 XHR HTML 回来的，站点自己不会执行它的脚本
      // -> 用 setContent 把它当整页加载，让内嵌的 aliyunCaptcha/FeiLin 真正跑起来
      const ct = (resp.headers()['content-type'] || '');
      if (ct.includes('text/html') && /\/m-base\/|shopping/.test(u)) {
        const th = await resp.text();
        if (th.includes('aliyun_waf_') || th.includes('aliyunCaptcha')) {
          console.log('WAF CHALLENGE HTML', th.length, '-> page.setContent');
          await page.setContent(th, { waitUntil: 'domcontentloaded' }).catch((e) => console.log('setContent err', e.message));
        }
      }
    } catch (e) {}
  });

  // 带 newParam 直接触发查询 -> 出验证码
  const TARGET = 'https://m.ceair.com/mapp/reserve/flightList?newParam=%7B%22depCode%22%3A%22SHA%22%2C%22depN%22%3A%22%E4%B8%8A%E6%B5%B7%22%2C%22dt%22%3A%221%22%2C%22arrCode%22%3A%22BJS%22%2C%22arrN%22%3A%22%E5%8C%97%E4%BA%AC%22%2C%22at%22%3A%221%22%2C%22flightDate%22%3A%2220270205%22%2C%22curIndex%22%3A0%2C%22tripType%22%3A0%2C%22adtCount%22%3A1%2C%22chdCount%22%3A0%2C%22infCount%22%3A0%2C%22productType%22%3A%22CASH%22%2C%22productCode%22%3A%22%22%7D';
  await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
  console.log('URL', page.url(), 'TITLE', await page.title());

  for (let i = 0; i < 120 && !log2Post; i++) await page.waitForTimeout(500);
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
