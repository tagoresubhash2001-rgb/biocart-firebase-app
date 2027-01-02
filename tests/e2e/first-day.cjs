// The first day of a new seller, from start to end: BioCart has prepared drafts, the seller sees them and completes one,
// the owner fills in and publishes another, the shop shows it, and later a customer asks for a return.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { launchBrowser, cutOff, unreadable } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'qa-report', 'first-day');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
fs.mkdirSync(OUT, { recursive: true });
let failed = 0, screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try { const e = await fn(); console.log(`PASS  [${id}] ${title}${e ? `\n        -> ${e}` : ''}`); }
  catch (e) { failed++; console.log(`FAIL  [${id}] ${title}\n        -> ${String(e.message || e).slice(0, 600)}`); await screen?.screenshot({ path: path.join(OUT, `FAIL-${id}.png`), fullPage: true }).catch(() => {}); }
}
const until = async (fn, what) => { for (let i = 0; i < 80; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 500)); } throw new Error(`timed out: ${what}`); };
const shot = async (name) => {
  await screen.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  const cut = await cutOff(screen), dim = await unreadable(screen);
  expect(!cut.length, `cut off: ${cut.slice(0, 5).join(', ')}`);
  expect(!dim.length, `hard to read: ${dim.slice(0, 5).join(', ')}`);
};
const photo = (n) => path.join(ROOT, 'public', 'assets', 'products', n);
const callFn = async (name, data, account) => {
  const login = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: account.email, password: PASSWORD, returnSecureToken: true }) })).json();
  const res = await (await fetch(`http://127.0.0.1:5001/bio-cart/asia-southeast1/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.idToken}` }, body: JSON.stringify({ data }) })).json();
  if (res.error) throw new Error(`${name}: ${res.error.message}`);
  return res.result;
};

(async () => {
  const ts = new Date().toISOString();
  const V = { uid: 'fd-seller', email: 'fd-seller@biocart.test' };
  await getAuth().createUser({ uid: V.uid, email: V.email, password: PASSWORD, emailVerified: true });
  await getAuth().setCustomUserClaims(V.uid, { role: 'vendor' });
  await db.doc(`users/${V.uid}`).set({ uid: V.uid, email: V.email, name: 'New Seller', role: 'vendor', vendorId: V.uid, status: 'active', isTest: true, createdAt: ts });
  // Added by the owner: approved, but no phone, pickup address or bank yet.
  await db.doc(`vendors/${V.uid}`).set({ id: V.uid, ownerUid: V.uid, storeName: 'Fresh Kitchen', businessName: 'Fresh Kitchen', ownerName: 'New Seller', email: V.email, status: 'active', approvalStatus: 'approved', commissionRate: 20, commission: { baseRateBps: 2000 }, isTest: true, createdAt: ts, updatedAt: ts });
  await db.doc('vendors/fd-deleted').set({ id: 'fd-deleted', ownerUid: 'fd-deleted', storeName: 'Gone Shop', status: 'deleted', approvalStatus: 'DELETED', isTest: true, createdAt: ts });
  const batchId = 'fdbatch-firstday';
  const dataUrl = `data:image/webp;base64,${fs.readFileSync(photo('prod_instant_foods.webp')).toString('base64')}`;
  for (const [id, name] of [['fd-first-rasam', 'Tomato Rasam Mix'], ['fd-first-curry', 'Vegetable Curry Mix'], ['fd-first-kebab', 'Kebab Masala']]) {
    const up = async (n) => (await callFn('uploadVendorCatalogAsset', { vendorId: V.uid, batchId, submissionId: id, filename: `${n}.webp`, dataUrl }, V)).path;
    const image = await up('front'), back = await up('back');
    await db.doc(`vendor_catalog_submissions/${id}`).set({ id, batchId, vendorId: V.uid, authenticatedUserId: ACCOUNTS.admin.uid, vendorName: 'Fresh Kitchen', name, category: 'Healthy Living', description: 'Ready mix.', image, images: [back], price: 0, mrp: 0, originalPrice: 0, weight: '', unit: 'g', stockQuantity: 0, variants: [], status: 'DRAFT', isTest: true, createdAt: ts, updatedAt: ts });
  }

  const browser = await launchBrowser();
  const open = async (account, viewport, where) => {
    const page = await (await browser.newContext({ viewport, hasTouch: true, isMobile: true })).newPage();
    screen = page; page.setDefaultTimeout(15000);
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'The photo shows a normal pack' : undefined));
    page.on('pageerror', (e) => { failed++; console.log(`FAIL  page crashed: ${e.message}`); });
    await page.goto(base + where, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000);
    if (where === '/dashboard' && !(await page.locator('#auth-modal-overlay').isVisible())) await page.getByRole('button', { name: 'Sign In Now' }).filter({ visible: true }).first().click();
    const form = where === '/dashboard' ? page.locator('#auth-modal-overlay') : page;
    await form.locator('input[type="email"]').filter({ visible: true }).first().fill(account.email);
    const pw = form.locator('input[type="password"]').filter({ visible: true }).first();
    await pw.fill(PASSWORD); await pw.press('Enter'); await page.waitForTimeout(4500);
    return page;
  };
  const section = async (page, home, name) => {
    await page.goto(base + home, { waitUntil: 'domcontentloaded' });
    await page.locator('header button').first().waitFor({ state: 'attached', timeout: 20000 }); await page.waitForTimeout(1500);
    const item = page.locator('aside button, nav button').filter({ visible: true, hasText: name }).first();
    const box = (await item.count()) ? await item.boundingBox() : null;
    if (!box || box.x < 0) { await page.locator('header button[aria-label="Open navigation menu"]').or(page.locator('header button').first()).last().click(); await page.waitForTimeout(600); }
    await page.locator('aside button, nav button').filter({ visible: true, hasText: name }).first().click();
    await page.waitForTimeout(1500);
  };
  const field = (root, label) => root.locator('label', { hasText: label }).locator('input, select').first();

  const seller = await open(V, { width: 390, height: 844 }, '/vendor-login');
  await step('DAY-01', 'The first screen after login shows the drafts with photos, and what is still to do', async () => {
    const list = seller.getByTestId('unfinished-products'); await list.waitFor({ timeout: 20000 });
    for (const n of ['Tomato Rasam Mix', 'Vegetable Curry Mix', 'Kebab Masala']) expect((await list.innerText()).includes(n), `${n} is missing`);
    expect(/Still needed:.*selling price/.test(await list.innerText()), 'does not say what is missing');
    await until(async () => (await list.locator('img').evaluateAll((l) => l.filter((i) => i.naturalWidth > 0).length)) === 3, 'photos of the drafts');
    const steps = seller.getByTestId('store-setup-steps');
    for (const n of ['Mobile number', 'Pickup address', 'Bank account']) expect((await steps.innerText()).includes(n), `${n} is not listed`);
    await shot('1-seller-dashboard');
  });
  await step('DAY-02', '"Bank account" opens the bank page of Settings', async () => {
    await seller.getByTestId('store-setup-steps').locator('li', { hasText: 'Bank account' }).getByRole('button').click(); await seller.waitForTimeout(1500);
    expect(/IFSC/i.test(await seller.locator('main').last().innerText()), 'no bank fields');
    await shot('2-seller-bank');
  });
  await step('DAY-03', 'My Products shows the drafts; the seller completes one and sends it', async () => {
    await section(seller, '/vendor', 'My Products');
    const list = seller.getByTestId('unfinished-products'); await list.waitFor();
    await shot('3-seller-products');
    await list.locator('li', { hasText: 'Tomato Rasam Mix' }).getByRole('button').click();
    const form = seller.locator('article').filter({ has: seller.locator('input[placeholder="e.g. Organic Vermicompost"]') }).first(); await form.waitFor();
    expect(await field(form, 'Product Name').inputValue() === 'Tomato Rasam Mix', 'the draft is not loaded');
    for (const [label, value] of [['Original Price', '80'], ['MRP', '120'], ['BioCart Selling Price', '99'], ['Quantity in one pack', '200'], ['Stock Quantity', '25']]) await field(form, label).fill(value);
    await field(form, 'Unit').selectOption('g');
    await shot('4-seller-complete');
    await seller.getByRole('button', { name: /Submit Catalog/ }).click();
    const dialog = seller.getByRole('dialog', { name: 'Confirm Catalog Submission' }); await dialog.waitFor();
    await dialog.locator('footer button').last().click();
    const d = await until(async () => { const x = (await db.doc('vendor_catalog_submissions/fd-first-rasam').get()).data(); return x.status === 'PENDING_REVIEW' && x; }, 'sent for approval');
    expect(d.price === 99 && d.images.length === 1, JSON.stringify({ price: d.price, images: d.images }));
    expect((await db.doc('vendor_catalog_submissions/fd-first-curry').get()).data().status === 'DRAFT', 'another draft was sent too');
  });

  const owner = await open(ACCOUNTS.admin, { width: 980, height: 1900 }, '/admin-login');
  await step('DAY-04', 'The deleted seller is not counted as waiting', async () => {
    await section(owner, '/admin', 'Vendors Marketplace');
    const waiting = (await db.collection('vendors').get()).docs.filter((d) => /pending/i.test(d.data().approvalStatus || d.data().status || '')).length;
    const text = await owner.locator('main').last().innerText();
    const shown = Number((text.match(/(\d+)\s+awaiting/i) || [])[1] || 0);
    expect(shown === waiting, `shows ${shown}, really ${waiting}`);
  });
  await step('DAY-05', 'From the seller\'s products the owner opens a draft, saves it half done, then puts it in the shop', async () => {
    const card = owner.locator('main .rounded-2xl').filter({ hasText: 'Fresh Kitchen' }).filter({ has: owner.getByRole('button', { name: 'Delete' }) }).first();
    await card.getByRole('button', { name: 'Products' }).click();
    const box = owner.getByTestId('vendor-products-modal'); await box.getByText('Vegetable Curry Mix').waitFor();
    await shot('5-owner-seller-products');
    await box.locator('div.p-3\\.5', { hasText: 'Vegetable Curry Mix' }).getByRole('button', { name: 'Open' }).click();
    const dialog = owner.getByRole('dialog', { name: 'Review vendor product' }); await dialog.waitFor();
    await field(dialog, 'Selling').fill('149');
    await dialog.getByRole('button', { name: 'Save, seller will finish' }).click();
    const half = await until(async () => { const x = (await db.doc('vendor_catalog_submissions/fd-first-curry').get()).data(); return x.price === 149 && x; }, 'half draft saved');
    expect(half.status === 'DRAFT', half.status);
    await section(owner, '/admin', 'Vendor Catalog Approvals');
    const drafts = owner.getByTestId('seller-drafts'); await drafts.waitFor(); await shot('6-owner-drafts');
    await drafts.locator('li, div.flex', { hasText: 'Vegetable Curry Mix' }).last().getByRole('button', { name: 'Open and fill in' }).click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Approve and put in the shop' }).click(); await owner.waitForTimeout(1500);
    expect((await db.doc('vendor_catalog_submissions/fd-first-curry').get()).data().status === 'DRAFT', 'approved without an MRP');
    await field(dialog, 'Original').fill('120'); await field(dialog, 'MRP').fill('199');
    await field(dialog, 'Quantity in').fill('250').catch(() => field(dialog, 'Weight').fill('250'));
    await dialog.locator('select').filter({ has: owner.locator('option[value="kg"]') }).selectOption('g');
    await field(dialog, 'Stock').fill('30');
    await owner.waitForTimeout(1500); await shot('7-owner-fill');
    await dialog.getByRole('button', { name: 'Approve and put in the shop' }).click();
    const d = await until(async () => { const x = (await db.doc('vendor_catalog_submissions/fd-first-curry').get()).data(); return x.canonicalProductId && x; }, 'published');
    const p = (await db.doc(`products/${d.canonicalProductId}`).get()).data();
    expect(p.price === 149 && p.vendorId === V.uid, `price ${p.price}, seller ${p.vendorId}`);
    return `${p.name}: ₹${p.price}, ${p.images.length} pictures`;
  });
  await step('DAY-06', 'The seller sees it in the shop, and the draft is gone from the list', async () => {
    screen = seller; await section(seller, '/vendor', 'My Products');
    await until(async () => /Vegetable Curry Mix/.test(await seller.locator('main').last().innerText()), 'product in My Products');
    expect(!/Vegetable Curry Mix/.test(await seller.getByTestId('unfinished-products').innerText()), 'still listed as unfinished');
  });

  // A parcel delivered two days ago, and an older one outside the return window.
  const seedOrder = async (id, days) => {
    const at = new Date(Date.now() - days * 86400_000).toISOString();
    const items = [{ productId: 'test-honey', vendorId: V.uid, name: 'Wild Forest Honey', quantity: 1, price: 650, pricePaise: 65000, total: 650 }];
    await db.doc(`orders/${id}`).set({ id, orderNumber: id, userId: ACCOUNTS.customer.uid, customerName: 'Test Customer', status: 'delivered', orderStatus: 'delivered', paymentMethod: 'cashfree', paymentStatus: 'paid', subtotal: 650, subtotalPaise: 65000, totalAmount: 650, totalAmountPaise: 65000, shippingAmount: 0, discountAmount: 0, vendorIds: [V.uid], items, shippingAddress: { name: 'Test Customer', phone: '9876500001', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001' }, createdAt: at, updatedAt: at });
    await db.doc(`orders/${id}/vendor_orders/${V.uid}`).set({ vendorId: V.uid, vendorStoreName: 'Fresh Kitchen', orderNumber: id, userId: ACCOUNTS.customer.uid, status: 'delivered', orderStatus: 'delivered', paymentMethod: 'cashfree', paymentStatus: 'paid', items, subtotalPaise: 65000, customerPaidPaise: 65000, deliveredAt: at, createdAt: at, updatedAt: at });
  };
  await step('DAY-06B', 'The big headings of Home and Shop can be read, with no button over the text', async () => {
    const ts2 = new Date().toISOString();
    for (const n of [1, 2]) await db.doc(`banners/fd-${n}`).set({ id: `fd-${n}`, title: 'Regenerative Agriculture Pure Organic Inputs', subtitle: 'Direct from producers across India', image: '/assets/products/prod_vermicompost.png', active: true, displayOrder: n, isTest: true, createdAt: ts2 });
    for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['desktop-site', { width: 980, height: 1900 }], ['laptop', { width: 1207, height: 910 }]]) {
      const page = await (await browser.newContext({ viewport })).newPage(); screen = page;
      await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000);
      await page.screenshot({ path: path.join(OUT, `home-${name}.png`) });
      const covered = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect(), hero = document.querySelector('#hero-section');
        const controls = [...hero.querySelectorAll('[aria-label="Previous Slide"], [aria-label="Next Slide"], [aria-label^="Go to slide"]')];
        const content = [hero.querySelector('h1'), ...[...hero.querySelectorAll('button')].filter((b) => !b.getAttribute('aria-label'))];
        if (!controls.length) return ['no slide controls'];
        return content.filter((c) => controls.some((k) => { const a = box(k), b = box(c); return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; })).map((c) => c.innerText.trim());
      });
      expect(!covered.length, `${name}: covered by the slide controls: ${covered.join(', ')}`);
      await page.goto(`${base}/shop`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2500);
      await page.screenshot({ path: path.join(OUT, `shop-${name}.png`) });
      await page.context().close();
    }
  });
  await seedOrder('BC-RET-1', 2); await seedOrder('BC-RET-OLD', 9);
  const customer = await open(ACCOUNTS.customer, { width: 390, height: 844 }, '/dashboard');
  await step('DAY-07', 'A customer asks for a return with a photo', async () => {
    await customer.goto(`${base}/dashboard?tab=orders`, { waitUntil: 'domcontentloaded' }); await customer.waitForTimeout(3000);
    const row = customer.locator('div, article, li').filter({ hasText: 'BC-RET-1' }).filter({ has: customer.getByRole('button', { name: /review or return/ }) }).last();
    if (!(await row.isVisible().catch(() => false))) await customer.getByRole('button', { name: /My Orders|Orders/ }).filter({ visible: true }).first().click();
    await row.getByRole('button', { name: /review or return/ }).click();
    const panel = customer.getByTestId('return-requests'); await panel.waitFor();
    await panel.getByRole('button', { name: 'Return or replace' }).click();
    await panel.getByRole('button', { name: 'Damaged or leaking' }).click();
    await panel.locator('input[type="file"]').setInputFiles(photo('prod_instant_foods.webp'));
    await panel.locator('img').first().waitFor();
    await panel.scrollIntoViewIfNeeded(); await shot('8-customer-return');
    await panel.getByRole('button', { name: 'Send request' }).click();
    await panel.getByText('Waiting for BioCart').waitFor({ timeout: 20000 });
    const r = (await db.doc(`return_requests/BC-RET-1__${V.uid}`).get()).data();
    expect(r.reason === 'Damaged or leaking' && r.photos.length === 1 && r.amountPaise === 65000, JSON.stringify(r));
  });
  await step('DAY-08', 'The server refuses a second request, an old order and another customer', async () => {
    const photos = [dataUrl]; const ask = (orderId, account) => callFn('requestReturn', { orderId, vendorId: V.uid, reason: 'Wrong product', wants: 'refund', photos }, account).then(() => 'accepted', (e) => e.message);
    const [again, old, other] = [await ask('BC-RET-1', ACCOUNTS.customer), await ask('BC-RET-OLD', ACCOUNTS.customer), await ask('BC-RET-1', V)];
    expect(/already/.test(again) && /within 7 days/.test(old) && /only for your own/.test(other), [again, old, other].join(' | '));
  });
  await step('DAY-09', 'The seller sees the request, the owner answers it and the customer reads the answer', async () => {
    screen = seller; await section(seller, '/vendor', 'Returns');
    const cards = seller.getByTestId('return-request-cards'); await cards.waitFor();
    expect(!(await cards.innerText()).includes('Test Customer'), 'the seller sees the customer name'); await shot('9-seller-returns');
    screen = owner; await section(owner, '/admin', 'Orders');
    const mine = owner.getByTestId('return-request-cards'); await mine.waitFor(); await shot('10-owner-returns');
    await mine.getByRole('button', { name: 'Accept, send replacement' }).click();
    await until(async () => (await db.doc(`return_requests/BC-RET-1__${V.uid}`).get()).data().status === 'replacement_approved', 'answer saved');
    screen = customer; await customer.getByTestId('return-requests').getByText('Accepted, replacement coming').waitFor({ timeout: 15000 });
  });

  await browser.close();
  console.log(failed ? `\n${failed} check(s) failed.` : '\nFirst day: all checks passed.');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
