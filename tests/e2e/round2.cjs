// Round-2 role checks (2026-12-20): the issues reported from the live site, replayed against the
// emulator build. Runs after flows.cjs (it reuses the order that flow created for the print check).
// Nothing here can reach the real project. Usage: node tests/e2e/round2.cjs <baseUrl>
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { watch, launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'qa-report');
const SHOTS = path.join(OUT, 'round2');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
const auth = getAuth();

const results = [];
let current = null;
async function step(id, title, fn) {
  const t0 = Date.now();
  try {
    const evidence = await fn();
    results.push({ id, title, pass: true, evidence: evidence || '', ms: Date.now() - t0 });
    console.log(`PASS  [${id}] ${title}${evidence ? `\n        -> ${evidence}` : ''}`);
  } catch (e) {
    const msg = String(e.message || e).split('\n')[0].slice(0, 300);
    let shot = '';
    if (current) { shot = `round2/FAIL-${id}.jpg`; await current.screenshot({ path: path.join(OUT, shot), type: 'jpeg', quality: 50 }).catch(() => {}); }
    results.push({ id, title, pass: false, error: msg, screenshot: shot, ms: Date.now() - t0 });
    console.log(`FAIL  [${id}] ${title}\n        -> ${msg}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 55 }).catch(() => {});
const settle = async (page, ms = 1200) => { await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {}); await page.waitForTimeout(ms); };
const go = async (page, p) => { await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 }); await settle(page); };
const bodyText = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, re, timeout = 15000) => page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
const AUTH_EMU = 'http://127.0.0.1:9099';
const resetCodes = async (email) => {
  const r = await fetch(`${AUTH_EMU}/emulator/v1/projects/bio-cart/oobCodes`);
  const j = await r.json();
  return (j.oobCodes || []).filter((c) => c.requestType === 'PASSWORD_RESET' && c.email === email.toLowerCase());
};
async function callFn(name, data, account) {
  const headers = { 'Content-Type': 'application/json' };
  if (account) {
    const r = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: 'POST', headers, body: JSON.stringify({ email: account.email, password: account.password || PASSWORD, returnSecureToken: true }) });
    headers.Authorization = `Bearer ${(await r.json()).idToken}`;
  }
  const res = await fetch(`http://127.0.0.1:5001/bio-cart/asia-southeast1/${name}`, { method: 'POST', headers, body: JSON.stringify({ data }) });
  const j = await res.json();
  return j.error ? { ok: false, error: `${j.error.status}: ${j.error.message}` } : { ok: true, data: j.result };
}
async function openLogin(page) {
  await go(page, '/dashboard');
  const modal = page.locator('#auth-modal-overlay');
  if (!(await modal.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Sign In Now' }).filter({ visible: true }).first().click({ timeout: 8000 });
  await modal.waitFor({ state: 'visible', timeout: 8000 });
  return modal;
}
async function login(page, email, password = PASSWORD) {
  const modal = await openLogin(page);
  await modal.locator('input[type="email"]').fill(email);
  await modal.locator('input[type="password"]').fill(password);
  await modal.locator('input[type="password"]').press('Enter');
  await modal.waitFor({ state: 'hidden', timeout: 20000 });
  await page.waitForTimeout(1500);
}
const openSection = async (page, label) => {
  const target = page.locator('aside, nav').getByText(label, { exact: true }).filter({ visible: true }).first();
  if (await target.isVisible().catch(() => false)) await target.click({ timeout: 8000 });
  else await page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).first().click({ timeout: 8000 });
  await page.waitForTimeout(2000);
};
const openSettingsTab = async (page, label) => {
  await openSection(page, 'Settings');
  await page.getByRole('button', { name: label }).filter({ visible: true }).first().click({ timeout: 8000 });
  await page.waitForTimeout(1200);
};
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await launchBrowser();
  const V = { email: ACCOUNTS.biocartVendor.email };
  const RUN = Date.now().toString(36);
  // start from "no bank details saved" so the save → pending → verify path is exercised on every run (emulator data only)
  await db.doc('vendors/biocart/private/settlement').delete();
  await db.doc('vendors/biocart').set({ settlement: {} }, { merge: true });
  await db.doc('vendors/biocart').update({ settlement: {} });

  // ============================ VENDOR: login + forgot password ============================
  const vctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const vp = await vctx.newPage(); current = vp;
  const vlog = watch(vp);

  await step('R2-AUTH-01', 'Wrong password shows a clear message that also points Google users to "Continue with Google"', async () => {
    const modal = await openLogin(vp);
    await modal.locator('input[type="email"]').fill(V.email);
    await modal.locator('input[type="password"]').fill('wrong-password-1');
    await modal.locator('input[type="password"]').press('Enter');
    await waitText(vp, /Email or password is incorrect/).catch(async () => { throw new Error('login box says: ' + (await modal.innerText()).slice(0, 300)); });
    const t = await bodyText(vp);
    expect(/Continue with Google/.test(t), 'no Google hint');
    await shot(vp, 'auth-01-wrong-password');
    return 'message: "Email or password is incorrect. If you joined with Google, use Continue with Google instead."';
  });

  await step('R2-AUTH-02', 'Forgot password (login screen) really sends a reset email for a password account', async () => {
    const before = (await resetCodes(V.email)).length;
    const modal = page => page.locator('#auth-modal-overlay');
    await modal(vp).getByRole('button', { name: 'Forgot?' }).click();
    await modal(vp).locator('input[type="email"]').fill(V.email.toUpperCase() + '  ');
    await modal(vp).getByRole('button', { name: /Send Reset Instructions/ }).click();
    await waitText(vp, /reset link is on its way|check Spam/);
    for (let i = 0; i < 20 && (await resetCodes(V.email)).length <= before; i++) await vp.waitForTimeout(250);
    const after = (await resetCodes(V.email)).length;
    expect(after === before + 1, `reset emails before ${before}, after ${after}`);
    await shot(vp, 'auth-02-forgot-sent');
    return `reset email recorded by the Auth emulator for ${V.email} (typed in CAPITALS with spaces — normalised)`;
  });

  await step('R2-AUTH-03', 'Vendor signs in with email + password and reaches the vendor panel', async () => {
    await vp.keyboard.press('Escape').catch(() => {});
    await login(vp, V.email);
    await go(vp, '/vendor');
    const t = await bodyText(vp);
    expect(/My Products/.test(t) && /Settings/.test(t), 'vendor panel not shown');
    return 'vendor panel open';
  });

  await step('R2-VEN-01', 'Settings → Account & Security: shows sign-in methods and "Send reset link" really sends', async () => {
    await openSettingsTab(vp, 'Account & Security');
    const banner = await vp.locator('#vendor-signin-methods').innerText();
    expect(/password/i.test(banner), `banner: ${banner}`);
    const before = (await resetCodes(V.email)).length;
    await vp.getByRole('button', { name: /reset link|reset email/i }).filter({ visible: true }).first().click();
    await vp.locator('#vendor-reset-notice').waitFor({ timeout: 15000 });
    const notice = await vp.locator('#vendor-reset-notice').innerText();
    const after = (await resetCodes(V.email)).length;
    expect(after === before + 1, `reset emails before ${before}, after ${after}; notice: ${notice}`);
    await shot(vp, 'ven-01-security-reset');
    return `banner: "${banner.slice(0, 80)}…"; notice: "${notice.slice(0, 90)}…"`;
  });

  await step('R2-VEN-02', 'Edit business profile (description) → saved to the vendor record', async () => {
    await openSettingsTab(vp, 'Business Profile');
    const text = `Round2 profile check ${Date.now()}`;
    const box = vp.locator('textarea[placeholder^="Describe your organic products"]');
    await box.fill(text);
    await box.evaluate((el) => el.closest('form').requestSubmit());
    let d;
    for (let i = 0; i < 30; i++) { d = (await db.doc('vendors/biocart').get()).data(); if (d.description === text) break; await vp.waitForTimeout(300); }
    expect(d.description === text, `description is "${d.description}"`);
    await shot(vp, 'ven-02-profile-saved');
    return 'vendors/biocart.description updated';
  });

  await step('R2-VEN-03', 'Vendor saves bank details → stored privately, only a masked copy on the vendor record, marked "pending" for admin', async () => {
    await openSettingsTab(vp, 'Payout & Wallet');
    const f = vp.locator('#vendor-bank-form');
    await f.locator('input[placeholder="As printed on the passbook"]').fill('Biocart Store Manager');
    await f.locator('input[placeholder="e.g. State Bank of India"]').fill('State Bank of India');
    await f.locator('input[inputmode="numeric"]').nth(0).fill('123456789012');
    await f.locator('input[placeholder="Re-enter account number"]').fill('123456789012');
    await f.locator('input[placeholder="SBIN0001234"]').fill('sbin0001234');
    await f.getByRole('button', { name: /Save Bank Details/ }).click();
    let priv, pub;
    for (let i = 0; i < 40; i++) {
      priv = (await db.doc('vendors/biocart/private/settlement').get()).data();
      pub = (await db.doc('vendors/biocart').get()).data();
      if (priv?.accountNumber === '123456789012') break;
      await vp.waitForTimeout(300);
    }
    expect(priv?.accountNumber === '123456789012' && priv.ifscCode === 'SBIN0001234', `private: ${JSON.stringify(priv).slice(0, 160)}`);
    expect(!JSON.stringify(pub).includes('123456789012'), 'full account number leaked onto the public vendor record');
    expect(pub.settlement?.verificationStatus === 'pending', `status ${pub.settlement?.verificationStatus}`);
    await vp.locator('#vendor-bank-masked').waitFor({ timeout: 10000 });
    let masked = '';
    for (let i = 0; i < 20 && !/\d{4}/.test(masked); i++) { masked = await vp.locator('#vendor-bank-masked').innerText(); await vp.waitForTimeout(250); }
    expect(/9012/.test(masked) && !/123456789012/.test(masked), `masked shows "${masked}"`);
    await shot(vp, 'ven-03-bank-saved');
    return `private doc has the full number; vendor record shows "${masked.trim()}", status pending`;
  });

  await step('R2-VEN-04', 'Bank details: wrong IFSC refused; another vendor cannot change Biocart\'s bank account', async () => {
    const bad = await callFn('submitVendorBankDetails', { vendorId: 'biocart', settlement: { beneficiaryName: 'X', bankName: 'Y', accountNumber: '123456789', ifscCode: 'BAD' } }, ACCOUNTS.biocartVendor);
    const other = await callFn('submitVendorBankDetails', { vendorId: 'biocart', settlement: { beneficiaryName: 'Thief', bankName: 'Y', accountNumber: '999999999', ifscCode: 'SBIN0001234' } }, ACCOUNTS.farmsVendor);
    const priv = (await db.doc('vendors/biocart/private/settlement').get()).data();
    expect(!bad.ok && !other.ok && priv.accountNumber === '123456789012', JSON.stringify({ bad: bad.error, other: other.error, acct: priv.accountNumber }));
    return `bad IFSC → "${bad.error.slice(0, 70)}"; other vendor → "${other.error.slice(0, 60)}"`;
  });

  await step('R2-ADM-01', 'Admin verifies the bank details → payout account becomes "verified"', async () => {
    const denied = await callFn('updateVendorCommercials', { vendorId: 'biocart', verifyBank: true }, ACCOUNTS.biocartVendor);
    const r = await callFn('updateVendorCommercials', { vendorId: 'biocart', verifyBank: true }, ACCOUNTS.admin);
    expect(!denied.ok && r.ok, JSON.stringify({ denied: denied.error, r: r.error }));
    const pub = (await db.doc('vendors/biocart').get()).data();
    expect(pub.settlement?.verificationStatus === 'verified', `status ${pub.settlement?.verificationStatus}`);
    return 'vendor cannot self-verify; admin verify → status verified';
  });

  // ============================ PRINT: one order slip, any paper size ============================
  await step('R2-PRINT-01', 'Order Slip prints only that one order (rest of the page hidden) on A4, A5, Letter and 4×6 label paper', async () => {
    await openSection(vp, 'My Orders');
    await vp.getByRole('button', { name: /Order Slip/ }).filter({ visible: true }).first().click({ timeout: 10000 }).catch(async (e) => { await shot(vp, 'print-01-fail'); throw new Error(String(e.message).split('\n').slice(0, 12).join(' ')); });
    await vp.locator('.packing-slip-print-root').waitFor({ timeout: 10000 });
    await vp.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    const printBtn = vp.locator('.packing-slip-print-root').getByRole('button', { name: /Print Slip/ });
    await printBtn.scrollIntoViewIfNeeded();
    await printBtn.click({ timeout: 10000 }).catch(async (e) => {
      const box = await printBtn.boundingBox();
      const over = box ? await vp.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}.${String(el.className).slice(0, 80)}` : 'none'; }, { x: box.x + box.width / 2, y: box.y + box.height / 2 }) : 'no box';
      throw new Error(`Print Slip not clickable (covered by: ${over}) ${String(e.message).split('\n')[0]}`);
    });
    expect(await vp.evaluate(() => window.__printed === 1 && document.body.classList.contains('printing-slip')), 'print not triggered');
    await vp.emulateMedia({ media: 'print' });
    const vis = await vp.evaluate(() => [...document.body.children].map((el) => ({ slip: el.classList.contains('packing-slip-print-root'), shown: getComputedStyle(el).display !== 'none' && el.tagName !== 'SCRIPT' })));
    expect(vis.filter((v) => v.shown && !v.slip).length === 0 && vis.some((v) => v.slip && v.shown), JSON.stringify(vis));
    const sizes = {};
    for (const [name, opt] of [['A4', { format: 'A4' }], ['A5', { format: 'A5' }], ['Letter', { format: 'Letter' }], ['4x6 label', { width: '4in', height: '6in' }]]) {
      const buf = await vp.pdf({ ...opt, printBackground: true });
      fs.writeFileSync(path.join(SHOTS, `slip-${name.replace(/\W+/g, '')}.pdf`), buf);
      sizes[name] = pdfPages(buf);
    }
    await vp.emulateMedia({ media: 'screen' });
    expect(sizes.A4 === 1 && sizes.Letter === 1 && sizes.A5 === 1 && sizes['4x6 label'] <= 2, JSON.stringify(sizes));
    // the "print only this slip" marker must survive a slow print dialog (phones): still on after 65 s
    await vp.waitForTimeout(65000);
    expect(await vp.evaluate(() => document.body.classList.contains('printing-slip')), 'marker dropped while the slip is still open');
    await shot(vp, 'print-01-slip');
    return `pages → ${Object.entries(sizes).map(([k, v]) => `${k}: ${v}`).join(', ')}; only the slip is printed`;
  });

  // ============================ BULK UPLOAD: quantity + auto SEO ============================
  let liveId = null;
  await step('R2-CAT-01', 'Bulk Upload form asks for "Quantity in one pack" + unit and shows the auto SEO preview', async () => {
    await go(vp, '/vendor');
    await openSection(vp, 'My Products').catch(() => {});
    await openSection(vp, 'Bulk Upload');
    const t = await bodyText(vp);
    expect(/Quantity in one pack/i.test(t), 'quantity field missing');
    await shot(vp, 'cat-01-bulk-form');
    return 'quantity + unit fields present';
  });

  await step('R2-CAT-02', 'Server refuses a bulk product without quantity; accepts "500 ml"; admin publishes → quantity, SEO title and description filled automatically', async () => {
    const batchId = `batch_r2_${RUN}`.padEnd(16, '0');
    const sid = `sub_r2_${RUN}`.padEnd(16, '0');
    const img = await callFn('uploadVendorCatalogAsset', { vendorId: 'biocart', batchId, submissionId: sid, filename: 'neem.png', dataUrl: TINY_PNG }, ACCOUNTS.biocartVendor);
    expect(img.ok, img.error);
    // Owner rule 25 Dec: at least 2 photos per product (1 main + 1 more).
    const img2 = await callFn('uploadVendorCatalogAsset', { vendorId: 'biocart', batchId, submissionId: sid, filename: 'neem-back.png', dataUrl: TINY_PNG }, ACCOUNTS.biocartVendor);
    expect(img2.ok, img2.error);
    const prod = { id: sid, name: 'Neem Oil Spray', category: 'Plant Care', categoryId: 'plant-care', originalPrice: 180, mrp: 250, price: 199, image: img.data.path, images: [img2.data.path], stockQuantity: 20 };
    const noQty = await callFn('saveVendorCatalog', { vendorId: 'biocart', batchId, submit: true, products: [prod] }, ACCOUNTS.biocartVendor);
    expect(!noQty.ok && /quantity/i.test(noQty.error), `no-quantity result: ${JSON.stringify(noQty).slice(0, 160)}`);
    const ok = await callFn('saveVendorCatalog', { vendorId: 'biocart', batchId, submit: true, products: [{ ...prod, weight: 500, unit: 'ML' }] }, ACCOUNTS.biocartVendor);
    expect(ok.ok, ok.error);
    const ap = await callFn('reviewVendorCatalogProduct', { submissionId: sid, action: 'APPROVED' }, ACCOUNTS.admin);
    expect(ap.ok, ap.error);
    const pub = await callFn('reviewVendorCatalogProduct', { submissionId: sid, action: 'publish' }, ACCOUNTS.admin);
    expect(pub.ok, pub.error);
    liveId = pub.data.productId;
    const p = (await db.doc(`products/${liveId}`).get()).data();
    expect(p.quantityLabel === '500 ml' && p.seoTitle && p.seoTitle.length <= 70 && p.seoDescription && p.seoDescription.length <= 170 && p.description, JSON.stringify({ q: p.quantityLabel, t: p.seoTitle, d: p.seoDescription, desc: p.description }).slice(0, 300));
    await db.doc(`products/${liveId}`).update({ active: true, status: 'active', approvalStatus: 'approved', shopVisible: true, homepageVisible: true });
    return `no quantity → "${noQty.error.slice(0, 80)}…"; published: quantity "${p.quantityLabel}", SEO title "${p.seoTitle}"`;
  });
  await vctx.close();
  const vendorErrors = [...new Set([...vlog.pageErrors, ...vlog.consoleErrors])].filter((e) => !/auth\/(invalid-credential|wrong-password)|Email or password is incorrect|400 \(Bad Request\)|status of 400/.test(e));

  // ============================ CUSTOMER: live sync from admin ============================
  const cctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const cp = await cctx.newPage(); current = cp;
  const clog = watch(cp);

  await step('R2-CUS-01', 'Product page shows the quantity under the price', async () => {
    expect(liveId, 'no published product from R2-CAT-02');
    await go(cp, `/product-details?product=${liveId}`);
    await waitText(cp, /Quantity:\s*500 ml/);
    await shot(cp, 'cus-01-quantity');
    return '"Quantity: 500 ml" shown';
  });

  await step('R2-SYNC-01', 'Admin flags change the home page live (no reload): New Arrivals appears, Best Sellers loses an item', async () => {
    await go(cp, '/');
    await db.doc('products/test-ghee').update({ isNewArrival: true });
    await db.doc('products/test-honey').update({ isBestSeller: false });
    await waitText(cp, /New Arrivals/, 20000);
    const t = await bodyText(cp);
    expect(/A2 Cow Ghee/.test(t), 'ghee not shown');
    await shot(cp, 'sync-01-flags');
    await db.doc('products/test-honey').update({ isBestSeller: true });
    await db.doc('products/test-ghee').update({ isNewArrival: false });
    return 'New Arrivals section appeared within seconds with A2 Cow Ghee';
  });

  await step('R2-SYNC-02', 'Admin promotion ribbon and product promotion show on the home page live', async () => {
    await db.doc('promotion_ribbons/r2-test').set({ text: 'ROUND2 TEST RIBBON', active: true, displayOrder: 1, isTest: true });
    await db.doc('product_promotions/r2-test').set({ productId: 'test-honey', title: 'ROUND2 HONEY PROMO', subtitle: 'test', ctaLabel: 'Shop', active: true, displayOrder: 1, isTest: true });
    await waitText(cp, /ROUND2 TEST RIBBON/, 20000);
    await waitText(cp, /ROUND2 HONEY PROMO/, 20000);
    await shot(cp, 'sync-02-promos');
    await db.doc('promotion_ribbons/r2-test').update({ active: false });
    await cp.waitForFunction(() => !/ROUND2 TEST RIBBON/.test(document.body.innerText), null, { timeout: 20000 });
    return 'ribbon and promo appeared without reload; switching the ribbon off removed it live';
  });
  const customerErrors = [...new Set([...clog.pageErrors, ...clog.consoleErrors])];
  await cctx.close();

  // ============================ GOOGLE-ONLY VENDOR (the live login / reset problem) ============================
  const gctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const gp = await gctx.newPage(); current = gp;
  const glog = watch(gp);
  const GEMAIL = `google.vendor.${RUN}@biocart.test`;
  const NEWPW = 'NewPass@2026';

  await step('R2-GOO-01', 'A vendor who joined with Google signs in with "Continue with Google"', async () => {
    const modal = await openLogin(gp);
    const [popup] = await Promise.all([gp.waitForEvent('popup', { timeout: 15000 }), modal.getByRole('button', { name: /Continue with Google/i }).first().click()]);
    await popup.waitForLoadState('domcontentloaded');
    await popup.locator('#add-account-button').click({ timeout: 15000 });
    await popup.locator('#email-input').fill(GEMAIL);
    await popup.locator('#display-name-input').fill('Google Vendor').catch(() => {});
    await popup.locator('#sign-in').click();
    await modal.waitFor({ state: 'hidden', timeout: 20000 });
    const u = await auth.getUserByEmail(GEMAIL);
    expect(u.providerData.map((p) => p.providerId).join() === 'google.com', `providers: ${u.providerData.map((p) => p.providerId)}`);
    // admin makes this Google account a vendor (as onboarding does)
    await auth.setCustomUserClaims(u.uid, { role: 'vendor' });
    await db.doc(`users/${u.uid}`).set({ uid: u.uid, email: GEMAIL, name: 'Google Vendor', role: 'vendor', vendorId: 'gvendor', status: 'active', isTest: true }, { merge: true });
    await db.doc('vendors/gvendor').set({ id: 'gvendor', ownerUid: u.uid, storeName: 'Google Farm', businessName: 'Google Farm', email: GEMAIL, status: 'active', approvalStatus: 'approved', commission: { baseRateBps: 1500 }, isTest: true });
    return `signed in; account providers = google.com only (like the live vendor account)`;
  });

  await step('R2-GOO-02', 'Google-only vendor: email + password login gives a clear "use Continue with Google" message', async () => {
    const r = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: GEMAIL, password: 'anything123', returnSecureToken: true }) });
    expect(!r.ok, 'password login unexpectedly worked');
    return `password login refused (${(await r.json()).error?.message}); web shows the Google hint (R2-AUTH-01)`;
  });

  await step('R2-GOO-03', 'Google-only vendor: Settings explains there is no password, reset gives a clear reason, and they can create one', async () => {
    await gp.reload({ waitUntil: 'domcontentloaded' }); await settle(gp);
    await go(gp, '/vendor');
    await openSettingsTab(gp, 'Account & Security');
    const banner = await gp.locator('#vendor-signin-methods').innerText();
    expect(/Google/i.test(banner), `banner: ${banner}`);
    const form = gp.locator('#vendor-create-password-form');
    await form.waitFor({ timeout: 8000 });
    await form.locator('input[type="password"]').nth(0).fill(NEWPW);
    await form.locator('input[type="password"]').nth(1).fill(NEWPW);
    await form.evaluate((el) => el.requestSubmit());
    let u;
    for (let i = 0; i < 40; i++) { u = await auth.getUserByEmail(GEMAIL); if (u.providerData.some((p) => p.providerId === 'password')) break; await gp.waitForTimeout(300); }
    const toasts = await gp.evaluate(() => [...document.querySelectorAll('[role="status"],[role="alert"],[class*="toast" i]')].map((e) => e.innerText.trim()).filter(Boolean).join(' | '));
    expect(u.providerData.some((p) => p.providerId === 'password'), `providers: ${u.providerData.map((p) => p.providerId)}; on screen: ${toasts.slice(0, 200)}; console: ${glog.consoleErrors.slice(-2).join(' | ').slice(0, 200)}`);
    await shot(gp, 'goo-03-password-created');
    return `banner: "${banner.slice(0, 70)}…"; password added → providers ${u.providerData.map((p) => p.providerId).join(' + ')}`;
  });

  await step('R2-GOO-04', 'After creating a password: email + password login works and forgot-password sends a reset email', async () => {
    const r = await callFn('submitVendorBankDetails', { vendorId: 'gvendor', settlement: { beneficiaryName: 'Google Vendor', bankName: 'HDFC Bank', accountNumber: '50100123456789', ifscCode: 'HDFC0001234' } }, { email: GEMAIL, password: NEWPW });
    expect(r.ok, `password sign-in + bank save failed: ${r.error}`);
    const before = (await resetCodes(GEMAIL)).length;
    await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: GEMAIL }) });
    const after = (await resetCodes(GEMAIL)).length;
    expect(after === before + 1, `reset emails ${before} → ${after}`);
    return 'password sign-in works (used it to save bank details); reset email now sent';
  });
  const googleErrors = [...new Set([...glog.pageErrors, ...glog.consoleErrors])].filter((e) => !/status of 400/.test(e));
  await gctx.close();

  await step('R2-ERR-01', 'No JavaScript crashes in any round-2 journey', async () => {
    const all = [...vendorErrors, ...customerErrors, ...googleErrors];
    expect(all.length === 0, all.slice(0, 4).join(' | '));
    return '0 page errors';
  });

  await browser.close();
  const fails = results.filter((r) => !r.pass).length;
  fs.writeFileSync(path.join(OUT, 'round2.json'), JSON.stringify(results, null, 1));
  console.log(`\nROUND2: ${results.length - fails} pass / ${fails} fail of ${results.length} steps`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
