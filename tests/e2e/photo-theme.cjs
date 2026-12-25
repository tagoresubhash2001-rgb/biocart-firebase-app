// The 4-picture product theme, end to end against the emulator build:
// seller adds a product with 2 photos → 4 themed pictures are saved; admin approves a submission made in
// the vendor app → its photos get the theme and 4 pictures go live; the shop shows them.
// Usage (inside the emulators): node tests/e2e/photo-theme.cjs <baseUrl>
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const ROOT = path.join(__dirname, '..', '..');
const SHOTS = path.join(ROOT, 'qa-report', 'photo-theme');
const PHOTO = (name) => path.join(ROOT, 'public', 'assets', 'products', `prod_${name}.png`);
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();

let failed = 0;
let current = null;
async function step(id, title, fn) {
  try {
    const evidence = await fn();
    console.log(`PASS  [${id}] ${title}${evidence ? `\n        -> ${evidence}` : ''}`);
  } catch (e) {
    failed++;
    await current?.screenshot({ path: path.join(SHOTS, `FAIL-${id}.png`) }).catch(() => {});
    console.log(`FAIL  [${id}] ${title}\n        -> ${String(e.message || e).split('\n').slice(0, 3).join(' ').slice(0, 400)}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const until = async (fn, what, timeout = 30000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};
const settle = async (page) => { await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {}); await page.waitForTimeout(1000); };
const go = async (page, p) => { await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 }); await settle(page); };
async function login(page, account) {
  await go(page, '/dashboard');
  const modal = page.locator('#auth-modal-overlay');
  if (!(await modal.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Sign In Now' }).filter({ visible: true }).first().click({ timeout: 8000 });
  await modal.locator('input[type="email"]').fill(account.email);
  await modal.locator('input[type="password"]').fill(PASSWORD);
  await modal.locator('input[type="password"]').press('Enter');
  await modal.waitFor({ state: 'hidden', timeout: 20000 });
  await page.waitForTimeout(1500);
}
async function callFn(name, data, account) {
  const headers = { 'Content-Type': 'application/json' };
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test', { method: 'POST', headers, body: JSON.stringify({ email: account.email, password: PASSWORD, returnSecureToken: true }) });
  headers.Authorization = `Bearer ${(await r.json()).idToken}`;
  const j = await (await fetch(`http://127.0.0.1:5001/bio-cart/asia-southeast1/${name}`, { method: 'POST', headers, body: JSON.stringify({ data }) })).json();
  if (j.error) throw new Error(`${name}: ${j.error.message}`);
  return j.result;
}
// Some of the sample .png files hold JPEG data; name the type by its content, as a phone would.
const dataUrl = (file) => { const b = fs.readFileSync(file); return `data:image/${b[0] === 0xff ? 'jpeg' : 'png'};base64,${b.toString('base64')}`; };
// Saved picture addresses name the real Storage host. Read them from the emulator, never from the live project.
const emulated = (url) => url.replace('https://firebasestorage.googleapis.com', 'http://127.0.0.1:9199');
const pictures = (scope) => scope.locator('[data-testid="photo-theme"] img[alt$="picture"]');

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await launchBrowser();
  const open = async (viewport) => { const p = await (await browser.newContext({ viewport })).newPage(); await p.route('https://firebasestorage.googleapis.com/**', async (r) => { const res = await fetch(emulated(r.request().url())); await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || '', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(await res.arrayBuffer()) }); }); p.on('pageerror', (e) => { failed++; console.log(`FAIL  page crashed: ${e.message}`); }); return p; };

  const seller = await open({ width: 390, height: 844 });
  current = seller;
  const name = 'Theme Test Bone Meal';
  await step('THEME-SELLER-NEEDS-BACK', 'A new product cannot be saved with only the front photo', async () => {
    await login(seller, ACCOUNTS.farmsVendor);
    await go(seller, '/vendor/products');
    await seller.getByRole('button', { name: 'Add New Product' }).click();
    const form = seller.locator('form').filter({ has: seller.getByTestId('photo-theme') });
    await form.locator('input[type="text"]').first().fill(name);
    await form.getByTestId('quantity-fields').locator('input').fill('500');
    await form.getByTestId('quantity-fields').locator('select').selectOption('g');
    for (const input of await form.locator('input[type="number"]').all()) if (!(await input.inputValue())) await input.fill('20');
    await form.getByLabel('1. Front: choose photo').setInputFiles(PHOTO('bone_meal'));
    await until(async () => (await pictures(seller).count()) === 3, 'front, close-up and details preview');
    await form.locator('button[type="submit"]').click();
    await seller.getByText('Please add the back or label photo (box 2).').first().waitFor({ timeout: 8000 });
    expect((await db.collection('products').where('name', '==', name).get()).empty, 'the product was saved without a back photo');
  });
  await step('THEME-SELLER-SAVE', 'Two photos become 4 themed pictures on the saved product', async () => {
    const form = seller.locator('form').filter({ has: seller.getByTestId('photo-theme') });
    await form.getByLabel('2. Back & label: choose photo').setInputFiles(PHOTO('neem_cake'));
    await until(async () => (await pictures(seller).count()) === 4, '4 previews');
    await form.getByTestId('photo-theme').scrollIntoViewIfNeeded();
    await form.getByTestId('photo-theme').screenshot({ path: path.join(SHOTS, 'seller-form-phone.png') });
    await form.locator('button[type="submit"]').click();
    const snap = await until(async () => { const s = await db.collection('products').where('name', '==', name).get(); return s.empty ? null : s; }, 'product saved');
    const p = snap.docs[0].data();
    expect(p.images.length === 4 && p.image === p.images[0], `images: ${JSON.stringify(p.images)}`);
    ['front', 'back', 'closeup-auto', 'details-auto'].forEach((slot, i) => expect(p.images[i].includes(`biocart-theme1-${slot}`), `picture ${i + 1}: ${p.images[i]}`));
    const sizes = await Promise.all(p.images.map(async (u) => (await (await fetch(emulated(u))).arrayBuffer()).byteLength));
    expect(sizes.every((s) => s > 5000 && s < 400000), `sizes ${sizes}`);
    return `sizes ${sizes.map((s) => `${Math.round(s / 1024)} KB`).join(', ')}`;
  });
  await step('THEME-SELLER-EDIT', 'Editing only the price keeps the same 4 pictures', async () => {
    const doc = (await db.collection('products').where('name', '==', name).get()).docs[0];
    const row = seller.locator('tr', { hasText: name });
    await row.locator('button').first().click();
    const form = seller.locator('form').filter({ has: seller.getByTestId('photo-theme') });
    await form.locator('input[type="number"]').first().fill('177');
    await form.locator('button[type="submit"]').click();
    const after = await until(async () => { const d = (await doc.ref.get()).data(); return d.price === 177 || d.pendingChanges?.price === 177 ? d : null; }, 'price saved');
    expect(JSON.stringify(after.images) === JSON.stringify(doc.data().images), 'pictures changed');
    expect(!after.pendingChanges?.images, 'pictures were sent for approval again');
  });

  const admin = await open({ width: 1366, height: 900 });
  current = admin;
  const sid = `theme${Date.now()}x`;
  const batchId = `batch${Date.now()}`;
  await step('THEME-ADMIN-APPROVE', 'A submission from the vendor app gets the theme when admin approves it', async () => {
    const vendorId = ACCOUNTS.farmsVendor.uid;
    const send = async (n) => (await callFn('uploadVendorCatalogAsset', { vendorId, batchId, submissionId: sid, filename: `${n}.png`, dataUrl: dataUrl(PHOTO(n)) }, ACCOUNTS.farmsVendor)).path;
    const [image, back, extra] = [await send('neem_oil'), await send('spray_bottle'), await send('herb_seeds')];
    await callFn('saveVendorCatalog', { vendorId, batchId, submit: true, products: [{ id: sid, name: 'Theme Test Neem Oil', category: 'Plant Care', description: 'Cold pressed oil for plants.', originalPrice: 180, mrp: 250, price: 199, image, images: [back, extra], stockQuantity: 20, weight: 500, unit: 'ml' }] }, ACCOUNTS.farmsVendor);
    await login(admin, ACCOUNTS.admin);
    await go(admin, '/admin/catalog-approvals');
    if (!(await admin.getByText('Theme Test Neem Oil').first().isVisible().catch(() => false))) {
      await admin.locator('aside, nav').getByText(/catalog approvals|vendor catalog/i).filter({ visible: true }).first().click();
    }
    const card = admin.locator('article, tr, li, div').filter({ hasText: 'Theme Test Neem Oil' }).filter({ has: admin.getByRole('button', { name: /review/i }) }).last();
    await card.getByRole('button', { name: /review/i }).first().click();
    const dialog = admin.getByRole('dialog', { name: 'Review vendor product' });
    await until(async () => (await pictures(dialog).count()) === 4, '4 previews in the review');
    await dialog.getByTestId('photo-theme').screenshot({ path: path.join(SHOTS, 'admin-review.png') });
    await dialog.getByRole('button', { name: 'Approve Product' }).click();
    const d = await until(async () => { const x = (await db.doc(`vendor_catalog_submissions/${sid}`).get()).data(); return x.status === 'APPROVED' ? x : null; }, 'approved');
    expect(d.image === image, 'the seller’s original photo path changed');
    const four = [d.editedProduct.editedImage, ...d.editedProduct.images];
    ['front', 'back', 'closeup', 'details-auto'].forEach((slot, i) => expect(four[i]?.includes(`biocart-theme1-${slot}`), `picture ${i + 1}: ${four[i]}`));
    expect(four.length === 4, `${four.length} pictures`);
  });
  await step('THEME-LIVE', 'Exactly 4 pictures go live and the shop shows them', async () => {
    const r = await callFn('reviewVendorCatalogProduct', { submissionId: sid, action: 'publish' }, ACCOUNTS.admin);
    const p = (await db.doc(`products/${r.productId}`).get()).data();
    expect(p.images.length === 4, `${p.images.length} pictures live`);
    const shopper = await open({ width: 390, height: 844 });
    current = shopper;
    await go(shopper, `/product-details?product=${r.productId}`);
    await until(async () => (await shopper.locator('#gallery-thumbnails img').count()) === 4, '4 thumbnails');
    await until(() => shopper.locator('#active-gallery-image').evaluate((i) => i.naturalWidth === 1200), 'picture loaded');
    await shopper.screenshot({ path: path.join(SHOTS, 'shop-phone.png') });
  });

  await browser.close();
  console.log(failed ? `\n${failed} check(s) failed.` : '\nPhoto theme: all checks passed.');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
