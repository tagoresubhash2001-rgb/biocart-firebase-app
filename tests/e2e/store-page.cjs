// The one-page shop as shoppers use it on a phone and a computer: kitchen first, search in the island, categories in
// place, filters, offers, buy again, PIN code, and the way back from a product.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report', 'store-page');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
fs.mkdirSync(OUT, { recursive: true });
let failed = 0, screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try { const e = await fn(); console.log(`PASS  [${id}] ${title}${e ? `\n        -> ${e}` : ''}`); }
  catch (e) { failed++; console.log(`FAIL  [${id}] ${title}\n        -> ${String(e.message || e).slice(0, 400)}`); await screen?.screenshot({ path: path.join(OUT, `FAIL-${id}.png`) }).catch(() => {}); }
}
const photos = ['coco_peat', 'vermicompost', 'neem_oil', 'herb_seeds', 'perlite', 'soil_mix', 'jute_bags'];
(async () => {
  const ts = new Date().toISOString();
  const cats = [['cat-ghee', 'Ghee', 1], ['cat-oils', 'Cooking Oils', 2], ['cat-millets', 'Millets & Grains', 3], ['cat-empty', 'Empty Shelf', 9]];
  for (const [id, name, displayOrder] of cats) await db.doc(`categories/${id}`).set({ id, name, slug: id.slice(4), description: `${name} from small farms.`, displayOrder, shopGroup: 'kitchen', active: true, isFeatured: true });
  const b = db.batch();
  for (let i = 0; i < 40; i++) {
    const c = i < 4 ? 'Ghee' : i < 8 ? 'Cooking Oils' : i < 12 ? 'Millets & Grains' : 'Plant Care';
    const soldOut = i === 0 || i === 20;
    b.set(db.doc(`products/sp-${i}`), { id: `sp-${i}`, sku: `SP-${i}`, name: `${c} sample ${i} with a fairly long product name`, price: 90 + i * 40, mrp: i % 2 ? 90 + i * 40 : 200 + i * 50, category: c, vendorId: 'biocart', vendorName: i % 3 ? 'Biocart' : 'Hill Dairy', image: `/assets/products/prod_${photos[i % 7]}.png`, images: [], description: 'Sample', shortDescription: 'Sample', quantityLabel: '500 g', features: [], benefits: [], usageInstructions: [], weightVariants: [], rating: 0, reviewsCount: 0, stockStatus: soldOut ? 'Out of Stock' : 'In Stock', inStock: !soldOut, soldOut, active: true, approvalStatus: 'approved', shopVisible: true, homepageVisible: true, createdAt: ts });
  }
  await b.commit();
  await db.doc('promotion_ribbons/sp-r').set({ text: 'Festival offer: 10% off ghee', campaignLabel: 'Festival', linkUrl: '#category/ghee', ctaText: 'See ghee', active: true, displayOrder: 1 });
  await db.doc('product_promotions/sp-p').set({ productId: 'sp-5', title: 'Oil of the week', active: true, displayOrder: 1 });
  await db.doc('banners/sp-b').set({ id: 'sp-b', title: 'Sell your farm products here', subtitle: 'Open your store', imageUrl: '/assets/products/prod_vermicompost.png', linkUrl: '/vendor-onboarding', active: true, sequence: 5 });
  await db.doc('orders/SP-OLD').set({ id: 'SP-OLD', orderNumber: 'SP-OLD', userId: ACCOUNTS.customer.uid, status: 'delivered', orderStatus: 'delivered', items: [{ productId: 'sp-2', name: 'Ghee', quantity: 1, price: 170 }], vendorIds: ['biocart'], total: 170, createdAt: ts });

  const browser = await launchBrowser();
  const open = async (viewport, url = '/') => {
    const page = await (await browser.newContext({ viewport, hasTouch: viewport.width < 700 })).newPage(); screen = page; page.setDefaultTimeout(10000);
    page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#products-grid-container article').first().waitFor({ timeout: 25000 });
    return page;
  };
  const shot = (p, n, full) => p.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: Boolean(full) });
  const names = (p) => p.locator('#products-grid-container article h4').allInnerTexts();

  const phone = await open({ width: 390, height: 844 });
  await step('SHOP-01', 'Phone: one page with search on top, one banner, offers, then kitchen rows before garden', async () => {
    await phone.locator('#kitchen-cat-millets').waitFor(); await shot(phone, '1-phone-top'); await shot(phone, '1-phone-full', true);
    const s = await phone.evaluate(() => ({
      order: [...document.querySelectorAll('#hero-section, #shop-offers, #kitchen-cat-ghee, #kitchen-cat-oils, #filters-section')].map((e) => e.id).join(' '),
      wide: document.documentElement.scrollWidth - innerWidth,
      cols: getComputedStyle(document.querySelector('#products-grid-container')).gridTemplateColumns.split(' ').length,
      chips: [...document.querySelectorAll('#shop-categories a')].map((a) => a.textContent.trim()),
    }));
    expect(s.order === 'hero-section shop-offers kitchen-cat-ghee kitchen-cat-oils filters-section', s.order);
    expect(s.wide <= 1, `page is ${s.wide}px too wide`); expect(s.cols === 2, `${s.cols} products in a row`);
    expect(s.chips.slice(0, 5).join() === 'All,Organic Food,Ghee,Cooking Oils,Millets & Grains', s.chips.join()); expect(!s.chips.includes('Empty Shelf'), 'an empty category is shown');
    expect(!/50K\+|4\.8★/.test(await phone.locator('#home-page').innerText()), 'sample figures are shown');
    return s.chips.join(', ');
  });
  await step('SHOP-02', 'Sold out products are last, and never in the rows above', async () => {
    expect(await phone.locator('#kitchen-cat-ghee article').count() === 3, 'sold out ghee is in the kitchen row');
    await phone.locator('#shop-cat-item-ghee').click(); await phone.getByRole('heading', { level: 1, name: 'Ghee' }).waitFor();
    const list = await names(phone); expect(list.length === 4 && /sample 0 /.test(list[3]), list.join(' | '));
    expect(new URL(phone.url()).pathname === '/category/ghee', phone.url()); await shot(phone, '2-phone-category');
  });
  await step('SHOP-03', 'Search in the island looks through the whole shop while typing', async () => {
    await phone.locator('#nav-global-search-input input').fill('oils 5'); await phone.getByRole('heading', { name: 'Results for "oils 5"' }).waitFor();
    const list = await names(phone); expect(list.length === 1 && /sample 5/.test(list[0]), list.join(' | '));
    await phone.getByLabel('Clear search').click(); expect((await names(phone)).length === 24, 'the whole shop did not come back');
  });
  await step('SHOP-04', 'More products load while scrolling, an offer stands between them, and Back returns to the same place', async () => {
    await phone.getByText('Sell your farm products here').scrollIntoViewIfNeeded();
    await phone.evaluate(() => window.scrollTo(0, document.querySelector('#filters-section').getBoundingClientRect().bottom + scrollY - 900)); 
    await phone.waitForFunction(() => document.querySelectorAll('#products-grid-container article').length > 40);
    await shot(phone, '3-phone-scrolled');
    const card = phone.locator('#products-grid-container article').nth(30); await card.scrollIntoViewIfNeeded(); await phone.waitForTimeout(400);
    const y = await phone.evaluate(() => scrollY); await card.locator('h4 a').click(); await phone.locator('#product-details-container').waitFor();
    await shot(phone, '4-phone-product');
    await phone.goBack(); await phone.waitForTimeout(2500);
    const back = await phone.evaluate(() => scrollY); expect(Math.abs(back - y) < 400, `was at ${y}, came back to ${back}`);
  });
  await step('SHOP-05', 'Filter sheet: price, brand and in stock', async () => {
    await phone.evaluate(() => document.querySelector('#filters-section').scrollIntoView()); await phone.getByRole('button', { name: /^Filter/ }).click();
    const sheet = phone.getByRole('dialog', { name: 'Filters' }); await sheet.getByText('Hill Dairy').click(); await sheet.getByText('₹200 to ₹499').click(); await sheet.getByText('In stock').click();
    await shot(phone, '5-phone-filters'); await sheet.getByRole('button', { name: /Show \d+ product/ }).click();
    const prices = (await phone.locator('#products-grid-container article').allInnerTexts()).map((t) => Number(/₹([\d.]+)/.exec(t)[1]));
    expect(prices.length > 0 && prices.every((p) => p >= 200 && p < 500), prices.join());
    await phone.getByRole('button', { name: 'Filter (3)' }).click(); await sheet.getByRole('button', { name: 'Clear all' }).click(); await sheet.getByRole('button', { name: /Show/ }).click();
  });
  await step('SHOP-06', 'Add on a card turns into a counter, and the cart follows', async () => {
    const card = phone.locator('#products-grid-container article').first(); await card.getByRole('button', { name: 'Add', exact: true }).click(); await card.getByLabel(/^One more/).click();
    await phone.locator('#cart-nav-btn').filter({ hasText: '2' }).waitFor(); await card.getByLabel(/^One less/).click(); await card.getByLabel(/^One less/).click();
    await card.getByRole('button', { name: 'Add', exact: true }).waitFor();
  });
  await step('SHOP-07', 'PIN code is checked with the courier and remembered', async () => {
    await phone.goto(`${base}/`); await phone.locator('#delivery-pin-btn').filter({ visible: true }).click();
    await phone.getByLabel('PIN code').filter({ visible: true }).fill('522001'); await phone.getByRole('button', { name: 'Check' }).click();
    await phone.getByText(/Deliver to/).filter({ visible: true }).first().waitFor(); await phone.reload(); await phone.getByText('522001').filter({ visible: true }).first().waitFor();
  });
  await step('SHOP-08', 'Bottom bar: categories sheet, and Buy again after signing in', async () => {
    const bar = phone.locator('#store-bottom-bar'); await bar.getByRole('button', { name: 'Categories' }).click(); await shot(phone, '6-phone-categories');
    await phone.getByRole('dialog', { name: 'Categories' }).getByRole('button', { name: 'Cooking Oils' }).click(); await phone.getByRole('heading', { level: 1, name: 'Cooking Oils' }).waitFor();
    await bar.getByRole('button', { name: 'Sign in' }).click();
    await phone.getByPlaceholder('you@example.com').fill(ACCOUNTS.customer.email); await phone.locator('input[type="password"]').filter({ visible: true }).first().fill(PASSWORD); await phone.keyboard.press('Enter');
    await bar.getByRole('button', { name: 'Account' }).waitFor({ timeout: 20000 });
    await bar.getByRole('button', { name: 'Buy again' }).click(); await phone.locator('#buy-again article').first().waitFor(); await phone.waitForTimeout(900); await shot(phone, '7-phone-buy-again');
    expect(/sample 2 /.test(await phone.locator('#buy-again').innerText()), 'the product of the old order is missing');
    await bar.getByRole('button', { name: 'Orders' }).click(); await phone.getByText('SP-OLD').filter({ visible: true }).first().waitFor();
  });
  await step('SHOP-09', 'Old /shop and /shop?category links open the one page; a shared category link opens its category', async () => {
    const p = await open({ width: 390, height: 844 }, '/shop'); expect(new URL(p.url()).pathname === '/', p.url());
    await p.goto(`${base}/category/cooking-oils`); await p.getByRole('heading', { level: 1, name: 'Cooking Oils' }).waitFor();
    await p.goBack().catch(() => {}); await p.context().close();
  });
  const desk = await open({ width: 1366, height: 850 });
  await step('SHOP-10', 'Computer: filters beside the products, four in a row, offer opens its category', async () => {
    await shot(desk, '8-desktop-top'); await shot(desk, '8-desktop-full', true);
    await desk.locator('aside[aria-label="Filters"]').getByText('On offer').click(); await desk.waitForTimeout(500);
    expect((await desk.locator('#products-grid-container article').allInnerTexts()).every((t) => /% off/.test(t)), 'a product without an offer is listed');
    await desk.locator('#promotional-ad-ribbon').getByRole('button', { name: 'See ghee' }).click(); await desk.getByRole('heading', { level: 1, name: 'Ghee' }).waitFor(); await shot(desk, '9-desktop-category');
  });
  await step('SHOP-11', 'No page errors', async () => { const all = [...phone.errors, ...desk.errors]; expect(!all.length, all.join(' | ')); });
  await browser.close();
  console.log(failed ? `\n${failed} store page check(s) failed.` : '\nAll store page checks passed.');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
