// Multi-viewport routing, portal auth-guard, layout-overflow & footer navigation test on built dist/
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = process.env.BIOCART_ROOT || path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = decodeURIComponent((req.url || '/').split('?')[0]);
      let file = path.join(DIST, p);
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(DIST, 'index.html');
      }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('Run "npm run build" first.');
    process.exit(2);
  }
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const failures = [];

  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'mobile', width: 390, height: 844 },
  ];

  const publicRoutes = ['/', '/shop', '/about-us', '/contact-us', '/blogs', '/vendor-onboarding', '/vendor-login', '/admin-login', '/customer-login', '/terms-of-service', '/privacy-policy'];

  for (const vp of viewports) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/googleapis\.com|firebaseio|gstatic|cashfree|google-analytics|googletagmanager|unsplash\.com/, (r) => r.abort());

    for (const r of publicRoutes) {
      await page.goto(`${base}${r}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const textLen = await page.evaluate(() => (document.body.innerText || '').trim().length);
      if (textLen < 40) failures.push(`${vp.name} ${r}: blank body`);
      if (overflow > 2) failures.push(`${vp.name} ${r}: horizontal overflow ${overflow}px`);
    }

    // Protected portals must show AuthGuard rather than premature Vendor Access Denied or unhandled errors
    for (const portal of ['/vendor', '/admin']) {
      await page.goto(`${base}${portal}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1200);
      const txt = await page.evaluate(() => document.body.innerText || '');
      if (!txt.includes('Secure Authentication Required')) {
        failures.push(`${vp.name} ${portal}: missing AuthGuard prompt`);
      }
    }

    // Footer Vendor Onboarding link must preserve /vendor-onboarding URL cleanly (regression check)
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await page.locator('#footer-vendor-portal-link').click({ timeout: 10000 });
    await page.waitForTimeout(800);
    const onboardingPath = new URL(page.url()).pathname;
    if (onboardingPath !== '/vendor-onboarding') {
      failures.push(`${vp.name}: Footer Vendor Onboarding link landed on ${onboardingPath} instead of /vendor-onboarding`);
    }

    if (errors.length) failures.push(`${vp.name} pageerror: ${errors.join(' | ')}`);
    await page.close();
  }

  await browser.close();
  srv.close();

  if (failures.length) {
    console.error('FAIL  routes-and-portals-smoke:\n' + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log('PASS  routes-and-portals-smoke — desktop/tablet/mobile routes, overflow, footer URL sync & AuthGuard verified (0 errors)');
})();
