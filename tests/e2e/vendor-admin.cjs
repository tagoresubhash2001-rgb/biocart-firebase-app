// What the owner sees and does with sellers, on a phone whose browser asks for the "Desktop site" (980px wide),
// and the seller's "Forgot password". Seeds the awkward records that real data has: a rejected applicant without a
// store name, a deleted seller, a seller who joined with Google, unfinished product drafts and a wallet below zero.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { launchBrowser, sweepScreens, unreadable } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report');
const SHOTS = path.join(OUT, 'vendor-admin');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Emulators only — refusing to run.');
  process.exit(2);
}
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
const auth = getAuth();
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try {
    const evidence = await fn();
    results.push({ id, title, pass: true, evidence: evidence || '' });
    console.log(`PASS  [${id}] ${title}${evidence ? `\n        -> ${evidence}` : ''}`);
  } catch (e) {
    const msg = String(e.message || e).split('\n').slice(0, 3).join(' ').slice(0, 2000);
    if (screen) await screen.screenshot({ path: path.join(SHOTS, `FAIL-${id}.png`) }).catch(() => {});
    results.push({ id, title, pass: false, error: msg });
    console.log(`FAIL  [${id}] ${title}\n        -> ${msg}`);
  }
}
const go = async (page, p) => {
  await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(1200);
};
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const signIn = async (page, where, email, password) => {
  await go(page, where);
  await page.locator('input[type="email"]').filter({ visible: true }).first().fill(email);
  const pw = page.locator('input[type="password"]').filter({ visible: true }).first();
  await pw.fill(password); await pw.press('Enter');
  await page.waitForTimeout(4000);
};
const open = async (page, name) => {
  await go(page, '/admin');
  await page.locator('header button').first().waitFor({ state: 'attached', timeout: 20000 });
  const item = page.locator('aside button, nav button').filter({ visible: true, hasText: name }).first();
  const box = (await item.count()) ? await item.boundingBox() : null;
  if (!box || box.x < 0) await page.locator('header button').first().click();
  await page.locator('aside button, nav button').filter({ visible: true, hasText: name }).first().click();
  await page.waitForTimeout(1500);
};
const readable = async (page) => { const dim = await unreadable(page); expect(!dim.length, `hard to read: ${dim.slice(0, 8).join(', ')}`); };
const canSignIn = async (email, password) => (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
})).ok;
const resetMails = async (email) => ((await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/bio-cart/oobCodes`)).json()).oobCodes || []).filter((c) => c.requestType === 'PASSWORD_RESET' && c.email === email);
const googleUser = (uid, email) => auth.importUsers([{ uid, email, emailVerified: true, displayName: 'Google Seller', providerData: [{ uid: `g-${uid}`, email, displayName: 'Google Seller', providerId: 'google.com' }] }]);

(async () => {
  const ts = new Date().toISOString();
  const F = ACCOUNTS.farmsVendor.uid;
  const G = { uid: 'va-google', email: 'va-google@biocart.test' };
  const S = { uid: 'va-shopper', email: 'va-shopper@biocart.test' };
  await googleUser(G.uid, G.email); await googleUser(S.uid, S.email);
  await db.doc(`users/${G.uid}`).set({ uid: G.uid, email: G.email, name: 'Google Seller', role: 'vendor', vendorId: G.uid, status: 'active', isTest: true, createdAt: ts });
  await db.doc(`users/${S.uid}`).set({ uid: S.uid, email: S.email, name: 'Google Shopper', role: 'customer', status: 'active', isTest: true, createdAt: ts });
  const farms = (await db.doc(`vendors/${F}`).get()).data();
  await db.doc(`vendors/${G.uid}`).set({ ...farms, id: G.uid, ownerUid: G.uid, storeName: 'Google Pickles', businessName: 'Google Pickles', ownerName: 'Google Seller', email: G.email });
  await db.doc('vendors/va-rejected').set({ id: 'va-rejected', ownerUid: 'va-rejected', storeName: '', ownerName: 'Ravi Applicant', email: 'va-rejected@biocart.test', status: 'rejected', approvalStatus: 'rejected', isTest: true, createdAt: ts });
  await db.doc('vendors/va-deleted').set({ ...farms, id: 'va-deleted', ownerUid: 'va-deleted', storeName: 'Closed Shop', email: 'va-deleted@biocart.test', status: 'deleted' });
  await db.doc(`vendor_wallets/${G.uid}`).set({ vendorId: G.uid, ownerUid: G.uid, pending: -240530, pendingBalance: -240530, available: 0, availableBalance: 0, settling: 0, paidOut: 0, lifetimeGross: 5400, lifetimeCommission: 1080, lifetimeCourierCharges: 244850, isTest: true, createdAt: ts, updatedAt: ts });
  for (const [i, name] of ['Mango Pickle', 'Garam Masala'].entries()) {
    await db.doc(`vendor_catalog_submissions/va-draft-${i}`).set({ id: `va-draft-${i}`, vendorId: G.uid, vendorName: 'Google Pickles', name, category: 'Organic Food', status: 'DRAFT', images: [], isTest: true, createdAt: ts, updatedAt: ts });
  }

  const browser = await launchBrowser();
  // A phone in "Desktop site" mode: a touch screen that lays pages out 980px wide.
  const phone = await (await browser.newContext({ viewport: { width: 980, height: 1900 }, hasTouch: true, isMobile: true })).newPage();
  const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  phone.setDefaultTimeout(15000); visitor.setDefaultTimeout(15000);
  screen = phone;
  await signIn(phone, '/admin-login', ACCOUNTS.admin.email, PASSWORD);
  const card = (text) => phone.locator('main .rounded-2xl').filter({ hasText: text }).filter({ has: phone.getByRole('button', { name: 'Delete' }) }).first();

  await step('VA-01', 'A rejected applicant has a readable card and no store tools', async () => {
    await open(phone, 'Vendors Marketplace'); await phone.screenshot({ path: path.join(SHOTS, 'vendors.png'), fullPage: true });
    const text = await card('Ravi Applicant').innerText();
    expect(/Store name not filled yet/.test(text), 'blank store name');
    for (const word of ['Suspend', 'Dashboard', 'Reactivate', 'EKART', 'Commission 1', 'Commission 2']) expect(!text.includes(word), `shows "${word}"`);
    expect(/rejected/i.test(text), 'status is not shown as rejected');
  });
  await step('VA-02', 'A deleted seller is only in the Deleted list and not called active', async () => {
    expect(!(await phone.locator('main').last().innerText()).includes('Closed Shop'), 'still in the normal list');
    await phone.getByRole('button', { name: 'Deleted', exact: true }).click(); await phone.waitForTimeout(500);
    const text = await phone.locator('main').last().innerText();
    expect(text.includes('Closed Shop'), 'missing from the Deleted list');
    expect(!/\bactive\b/i.test(text.slice(text.indexOf('Closed Shop'))), 'called active');
    expect(!/Reactivate|Suspend\b/.test(text), 'offers to reactivate or suspend');
  });
  await step('VA-03', 'The Products window shows the seller\'s own products and drafts', async () => {
    await open(phone, 'Vendors Marketplace');
    await card('Google Pickles').getByRole('button', { name: 'Products' }).click();
    const box = phone.getByTestId('vendor-products-modal');
    await box.getByText('Mango Pickle').first().waitFor({ timeout: 15000 });
    await phone.screenshot({ path: path.join(SHOTS, 'products.png') }); await readable(phone);
    expect(!(await box.innerText()).includes('Neem Oil'), 'shows another seller\'s product');
  });
  await step('VA-04', 'The seller dashboard explains a balance below zero', async () => {
    await open(phone, 'Vendors Marketplace');
    await card('Google Pickles').getByRole('button', { name: 'Dashboard' }).click(); await phone.waitForTimeout(2500);
    await phone.screenshot({ path: path.join(SHOTS, 'dashboard.png') }); await readable(phone);
    const text = await phone.locator('.fixed').filter({ hasText: 'Google Pickles' }).last().innerText();
    expect(/owes BioCart/i.test(text), 'does not say what the seller owes');
    expect(!/₹-/.test(text), 'prints the amount as ₹-');
  });
  await step('VA-05', 'An approved store cannot be rejected from its details window', async () => {
    await open(phone, 'Vendors Marketplace');
    await phone.getByTestId(`review-application-${G.uid}`).click(); await phone.waitForTimeout(1500);
    await phone.screenshot({ path: path.join(SHOTS, 'details.png') }); await readable(phone);
    const names = await phone.locator('.fixed button').filter({ visible: true }).allInnerTexts();
    expect(!names.some((n) => /reject|revision/i.test(n)), `buttons: ${names.join(', ')}`);
  });
  await step('VA-06', 'The owner sees what is missing in unfinished products', async () => {
    await open(phone, 'Vendor Catalog Approvals');
    const box = phone.getByTestId('seller-drafts'); await box.waitFor({ timeout: 15000 });
    await box.getByRole('button').first().click(); await phone.waitForTimeout(500);
    await phone.screenshot({ path: path.join(SHOTS, 'drafts.png'), fullPage: true }); await readable(phone);
    const text = await box.innerText();
    expect(/Mango Pickle/.test(text) && /Missing: selling price/.test(text), text.slice(0, 200));
  });
  await step('VA-07', 'Inventory shows product names and finds them by name', async () => {
    await open(phone, 'Inventory');
    await phone.locator('main input').first().fill('honey'); await phone.waitForTimeout(600);
    const text = await phone.locator('main').last().innerText();
    expect(/Wild Forest Honey/.test(text) && !/Neem Oil/.test(text), 'search by name failed');
    await phone.screenshot({ path: path.join(SHOTS, 'inventory.png') });
  });

  await step('VA-07B', 'Saving a product does not put an old stock count back', async () => {
    const id = 'test-compost';
    await db.doc(`products/${id}`).update({ stockQuantity: 50 });
    await open(phone, 'Products Catalog');
    await phone.locator('main tr').filter({ hasText: 'Vermicompost' }).locator('button[title*="Edit"], button[aria-label*="Edit"]').first().click();
    const form = phone.locator('form').filter({ hasText: 'MRP' }).last(); await form.waitFor();
    // Three packs are sold while the form is open.
    await db.doc(`inventory/${id}`).update({ quantity: 47, availableQuantity: 47 });
    await form.locator('button[type="submit"]').first().click(); await form.waitFor({ state: 'detached', timeout: 20000 });
    await phone.waitForTimeout(1500);
    const left = (await db.doc(`inventory/${id}`).get()).data().availableQuantity;
    expect(left === 47, `stock went from 47 to ${left}`);
  });

  await step('VA-08', 'Forgot password works for a seller who joined with Google', async () => {
    screen = visitor;
    expect(!(await resetMails(G.email)).length, 'mail existed before');
    await go(visitor, '/vendor-login');
    await visitor.getByRole('button', { name: /Forgot password/i }).click();
    await visitor.locator('input[type="email"]').filter({ visible: true }).first().fill(G.email);
    await visitor.locator('button[type="submit"]').filter({ visible: true }).first().click();
    let mails = [];
    for (let i = 0; i < 40 && !mails.length; i++) { await visitor.waitForTimeout(1000); mails = await resetMails(G.email); }
    await visitor.screenshot({ path: path.join(SHOTS, 'forgot.png') });
    expect(mails.length === 1, `${mails.length} reset mails`);
    const chosen = 'Chosen@2468';
    expect((await fetch(`${mails[0].oobLink}&newPassword=${encodeURIComponent(chosen)}`)).ok, 'the link did not work');
    await signIn(visitor, '/vendor-login', G.email, chosen);
    await visitor.waitForURL((u) => !/login/.test(u.pathname), { timeout: 30000 }).catch(() => {});
    expect(/\/vendor/.test(visitor.url()) && !/login/.test(visitor.url()), `landed on ${visitor.url()}`);
    // Firebase unlinks Google when a reset link is used; the next Google sign-in must open the same account again.
    const idToken = JSON.stringify({ sub: `g-${G.uid}`, email: G.email, email_verified: true });
    const again = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`, requestUri: 'http://localhost', returnSecureToken: true }) })).json();
    expect(again.localId === G.uid, `Google sign-in opens ${again.localId || JSON.stringify(again).slice(0, 80)}`);
  });
  await step('VA-09', 'The reset helper leaves shoppers and unknown emails alone and says the same to all', async () => {
    const ask = async (email) => (await fetch(`http://127.0.0.1:5001/bio-cart/asia-southeast1/prepareVendorPasswordReset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { email } }) })).text();
    const a = await ask(S.email); const b = await ask('nobody@biocart.test'); const c = await ask(ACCOUNTS.farmsVendor.email);
    expect(a === b && b === c, 'answers differ');
    expect(!(await auth.getUser(S.uid)).providerData.some((p) => p.providerId === 'password'), 'a shopper got a password');
    expect(await canSignIn(ACCOUNTS.farmsVendor.email, PASSWORD), 'an existing password changed');
  });
  await step('VA-10', 'The owner sets a password for a seller, who signs in with it', async () => {
    screen = phone;
    const next = 'Owner@1357';
    await open(phone, 'Vendors Marketplace');
    await card('Google Pickles').getByRole('button', { name: 'Set password' }).click();
    const box = phone.getByTestId('vendor-password-modal');
    const save = box.getByRole('button', { name: 'Save password' });
    await box.locator('input').first().fill('weak'); expect(await save.isDisabled(), 'accepts a weak password');
    await box.locator('input').first().fill(next);
    await phone.screenshot({ path: path.join(SHOTS, 'set-password.png') }); await readable(phone);
    await save.click(); await box.waitFor({ state: 'detached', timeout: 20000 });
    expect(await canSignIn(G.email, next), 'the new password does not work');
    expect(!(await canSignIn(G.email, 'Chosen@2468')), 'the old password still works');
    expect(!(await phone.locator('body').innerText()).includes(next), 'the password stays on the screen');
    for (const name of ['audit_logs', 'vendors', 'users']) expect(!JSON.stringify((await db.collection(name).get()).docs.map((d) => d.data())).includes(next), `the password is stored in ${name}`);
  });

  await step('VA-11', '"Desktop site" phone: every admin screen fits and can be read', () => sweepScreens(phone, { start: '/admin', who: 'admin-980', go, wide, shots: SHOTS }));
  await step('VA-12', '"Desktop site" phone: every seller screen fits and can be read', async () => {
    const seller = await (await browser.newContext({ viewport: { width: 980, height: 1900 }, hasTouch: true, isMobile: true })).newPage();
    screen = seller;
    await signIn(seller, '/vendor-login', ACCOUNTS.farmsVendor.email, PASSWORD);
    return sweepScreens(seller, { start: '/vendor', who: 'seller-980', go, wide, shots: SHOTS });
  });
  await step('VA-13', 'The website files carry no source map, developer log or owner email', async () => {
    const dir = path.join(__dirname, '..', '..', 'dist-e2e', 'assets');
    const files = fs.readdirSync(dir);
    expect(!files.some((f) => f.endsWith('.map')), 'source maps are published');
    const code = files.filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    expect(!/console\.(log|info|debug)\(["'`]/.test(code), 'developer logs are published');
    const mails = [...new Set(code.match(/[a-z0-9._]+@gmail\.com/g) || [])].filter((m) => !['biocart.2025@gmail.com', 'name@gmail.com'].includes(m));
    expect(!mails.length, `private addresses: ${mails.join(', ')}`);
  });

  await browser.close();
  fs.writeFileSync(path.join(OUT, 'vendor-admin.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} vendor admin checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
