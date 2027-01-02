// Shared helpers for the browser tests: a tiny static server for the built site and page instrumentation.
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain', '.woff2': 'font/woff2' };

/** Serves a built site folder like Firebase Hosting does (unknown paths → index.html). */
function serveDist(dir, port = 0) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = decodeURIComponent((req.url || '/').split('?')[0]);
      let file = path.join(dir, p);
      if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(port, '127.0.0.1', () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}

/** Collects console errors, page crashes and failed requests for a page. */
function watch(page) {
  const log = { consoleErrors: [], pageErrors: [], failedRequests: [], tag: '' };
  // The Auth emulator does not implement the reCAPTCHA config endpoint (HTTP 501); the real service does.
  const emulatorNoise = (t) => /status of 501/.test(t);
  page.on('console', (m) => { if (m.type() === 'error' && !emulatorNoise(m.text())) log.consoleErrors.push((log.tag ? `[during ${log.tag}] ` : '') + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => log.pageErrors.push(String(e.message).slice(0, 300)));
  page.on('response', (r) => { if (r.status() >= 400 && !/recaptchaConfig/.test(r.url())) log.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}`); });
  page.on('requestfailed', (r) => { const f = r.failure()?.errorText || ''; if (!/ERR_ABORTED/.test(f)) log.failedRequests.push(`FAILED ${r.method()} ${r.url().slice(0, 160)} ${f}`); });
  return log;
}

/**
 * Starts Chromium. On machines where the Playwright browser download is missing, set
 * PLAYWRIGHT_CHROMIUM_PATH (or have /opt/pw-browsers/chromium) to use an installed Chromium instead.
 */
async function launchBrowser(engine = 'chromium') {
  const pw = require('playwright');
  if (engine !== 'chromium') return pw[engine].launch();
  const custom = process.env.PLAYWRIGHT_CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : null);
  return pw.chromium.launch(custom ? { executablePath: custom } : {});
}

/** Everything a finger or eye needs must be inside the screen, or inside a strip that scrolls sideways. */
const cutOff = (page) => page.evaluate(() => {
  const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth && p.tagName !== 'MAIN') return true; } return false; };
  return [...document.querySelectorAll('main button, main a, main input, main select, main textarea, main td, main h1, main h2, main h3, main p')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && (r.right > innerWidth + 1 || r.left < -1) && getComputedStyle(el).visibility !== 'hidden' && !scrolls(el) && !el.closest('aside'); })
    .map((el) => `${el.tagName.toLowerCase()} "${(el.innerText || el.placeholder || el.title || '').trim().slice(0, 25)}"`);
});

/** Text whose colour is too close to its background to be read (contrast below 2.4 to 1). */
const unreadable = (page) => page.evaluate(() => {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const found = [];
  for (const el of document.querySelectorAll('main *, [role="dialog"] *, .fixed *')) {
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
    const r = el.getBoundingClientRect(); const style = getComputedStyle(el);
    if (!text || !r.width || !r.height || style.visibility === 'hidden' || el.closest('option, svg, style, script, :disabled, [aria-disabled="true"]')) continue;
    const layers = []; let known = true;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage !== 'none' || Number(s.opacity) < 1) { known = false; break; } // pictures, gradients and fades are not measured
      const c = rgba(s.backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] > 0.99) break;
    }
    if (!known) continue;
    let bg = [255, 255, 255]; for (const l of layers.reverse()) bg = over(l, bg);
    const a = light(over(rgba(style.color), bg)); const b = light(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 2.4) found.push(`"${text.slice(0, 25)}" ${ratio.toFixed(1)}`);
  }
  return [...new Set(found)];
});

/** Opens every menu item of the admin or seller panel and fails when something is cut off or can't be read. */
async function sweepScreens(page, { start, who, go, wide, shots }) {
  const menu = async () => {
    await page.locator('header button').first().waitFor({ state: 'attached', timeout: 20000 });
    const first = page.locator('aside button, nav button').filter({ visible: true, hasText: 'Dashboard' }).first();
    const box = (await first.count()) ? await first.boundingBox() : null;
    if (!box || box.x < 0) await page.locator('header button[aria-label="Open navigation menu"]').or(page.locator('header button').first()).last().click();
    await page.waitForTimeout(600);
  };
  await go(page, start); await menu();
  const names = (await page.locator('aside button, nav button').filter({ visible: true }).evaluateAll((l) => l.map((b) => (b.querySelector('span')?.innerText || b.innerText).split('\n')[0].trim()))).filter(Boolean);
  const bad = [];
  for (const name of names) {
    await go(page, start); await menu();
    const item = page.locator('aside button, nav button').filter({ visible: true, hasText: name }).first();
    if (/^Sign out$/i.test(name) || await item.isDisabled()) continue;
    await item.click(); await page.waitForTimeout(1500);
    const cut = [...new Set(await cutOff(page))]; const over = await wide(page); const dim = await unreadable(page);
    await page.screenshot({ path: path.join(shots, `phone-${who}-${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`), fullPage: true });
    if (cut.length || over > 1) bad.push(`${name}: ${over > 1 ? `${over}px too wide ` : ''}${cut.slice(0, 5).join(', ')}`);
    if (dim.length) bad.push(`${name}: hard to read ${dim.slice(0, 8).join(', ')}`);
  }
  if (bad.length) console.log(bad.map((b) => `        ${b}`).join('\n'));
  if (names.length <= 5) throw new Error(`only ${names.length} menu items found`);
  if (bad.length) throw new Error(`${bad.length} problems on ${names.length} screens: ${bad.join(' ; ')}`);
  return `${names.length} screens`;
}

module.exports = { serveDist, watch, launchBrowser, cutOff, unreadable, sweepScreens };
