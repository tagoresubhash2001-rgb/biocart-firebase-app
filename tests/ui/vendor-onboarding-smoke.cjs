// Smoke test of the BUILT storefront (dist/): Footer -> Vendor Onboarding page renders without errors.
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/googleapis\.com|firebaseio|gstatic|cashfree|google-analytics|googletagmanager/, (r) => r.abort());

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  await page.locator('#footer-vendor-portal-link').click({ timeout: 10000 });
  await page.waitForTimeout(1000);

  const body = await page.innerText('body');
  const expected = [
    'Welcome to BioCart Vendor Network',
    'Benefits of Becoming a Vendor',
    'Vendor Registration Process',
    'Vendor Terms and Conditions',
    'Rules and Regulations',
    'Product Listing Guidelines',
    'Pricing and Commission Policy',
    'Order Processing Guidelines',
    'Packaging and Shipping Guidelines',
    'Cancellation and Return Policy',
    'Vendor Payment and Settlement Policy',
    'Frequently Asked Questions',
    'Start Vendor Onboarding',
  ];
  const bodyLower = body.toLowerCase();
  const missing = expected.filter((s) => !bodyLower.includes(s.toLowerCase()));
  const ok = errors.length === 0 && missing.length === 0;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  vendor-onboarding renders — runtime errors: ${errors.length ? errors.join(' | ') : 'none'}; missing sections: ${missing.length ? missing.join(', ') : 'none'}`
  );
  await browser.close();
  srv.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error('VENDOR ONBOARDING SMOKE ERROR', e.message);
  process.exit(2);
});
