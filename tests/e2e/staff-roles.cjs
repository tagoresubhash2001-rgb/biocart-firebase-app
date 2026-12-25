// Staff roles in the browser, played as two people at once: the owner in one window, a staff member in another.
// Owner creates a role and a login → staff signs in and sees only that → view-only hides actions → the owner's
// switches take effect live → attendance reaches the owner's report. Ends by opening every section at every level.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { watch, launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report');
const SHOTS = path.join(OUT, 'staff');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Emulators only — refusing to run.');
  process.exit(2);
}
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();

const results = [];
let current = null;
async function step(id, title, fn) {
  if (results.some((r) => !r.pass && ['STAFF-01', 'STAFF-02', 'STAFF-03'].includes(r.id))) return; // nothing later can work
  try {
    const evidence = await fn();
    results.push({ id, title, pass: true, evidence: evidence || '' });
    console.log(`PASS  [${id}] ${title}${evidence ? `\n        -> ${evidence}` : ''}`);
  } catch (e) {
    const msg = String(e.message || e).split('\n').slice(0, 3).join(' ').slice(0, 400);
    if (current) await current.screenshot({ path: path.join(SHOTS, `FAIL-${id}.png`) }).catch(() => {});
    results.push({ id, title, pass: false, error: msg });
    console.log(`FAIL  [${id}] ${title}\n        -> ${msg}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const go = async (page, p) => {
  await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(1200); // typing before the first render settles is lost
};
const signIn = async (page, email, password) => {
  await go(page, '/admin-login');
  await page.locator('input[type="email"]').filter({ visible: true }).fill(email);
  await page.locator('input[type="password"]').filter({ visible: true }).fill(password);
  await page.locator('input[type="password"]').filter({ visible: true }).press('Enter');
};
const navLabels = (page) => page.locator('aside button').allInnerTexts().then((l) => l.map((t) => t.trim()));
const openNav = async (page, label) => { await page.locator('aside').getByRole('button', { name: label, exact: true }).click(); };
/** Leaves out pictures and scripts from outside hosts that this machine cannot reach. */
const appErrors = (log) => [...log.pageErrors, ...log.consoleErrors].filter((t) => !/net::ERR_/.test(t));
const btn = (page, name) => page.getByRole('button', { name }).filter({ visible: true });

const LEVELS = {
  orders: ['view', 'edit', 'full'], shipments: ['view', 'edit', 'full'], products: ['view', 'edit', 'full'], inventory: ['view', 'edit'], approvals: ['view', 'edit'],
  categories: ['view', 'edit', 'full'], coupons: ['view', 'edit', 'full'], promotions: ['view', 'edit', 'full'], content: ['view', 'edit', 'full'], blogs: ['view', 'edit', 'full'],
  reviews: ['view', 'edit', 'full'], vendors: ['view', 'edit'], customers: ['view'], messages: ['view', 'edit', 'full'], finance: ['view', 'edit'],
};
const OWNER_ONLY = ['Store Settings', 'Audit Logs', 'Admin Users', 'Staff & Roles', 'Vendor App Releases'];

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const ts = new Date().toISOString();
  const F = ACCOUNTS.farmsVendor.uid;
  // Submissions left by the earlier suites point at pictures that were never uploaded (404 when opened).
  for (const d of (await db.collection('vendor_catalog_submissions').get()).docs) await d.ref.delete();
  const oid = 'STAFF-ORDER-1';
  await db.doc(`orders/${oid}`).set({ id: oid, orderNumber: oid, userId: ACCOUNTS.customer.uid, status: 'confirmed', orderStatus: 'confirmed', paymentMethod: 'cod', paymentStatus: 'cod_pending', totalAmount: 650, subtotal: 650, vendorIds: [F], items: [{ name: 'Wild Forest Honey', price: 650, quantity: 1, vendorId: F }], shippingAddress: { name: 'Test Customer', phone: '9876500001', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001' }, createdAt: ts, updatedAt: ts });
  await db.doc(`orders/${oid}/vendor_orders/${F}`).set({ id: F, vendorId: F, orderId: oid, userId: ACCOUNTS.customer.uid, vendorStoreName: 'Test Farms', status: 'new', orderStatus: 'new', paymentStatus: 'cod_pending', subtotal: 650, earnings: { state: 'pending' }, items: [], createdAt: ts, updatedAt: ts });

  const browser = await launchBrowser();
  const size = { viewport: { width: 1366, height: 850 }, deviceScaleFactor: 2 };
  const owner = await (await browser.newContext(size)).newPage();
  const staff = await (await browser.newContext(size)).newPage();
  const ownerLog = watch(owner);
  const staffLog = watch(staff);
  for (const p of [owner, staff]) { p.on('dialog', (d) => d.accept()); p.setDefaultTimeout(12000); }

  const email = 'delivery.desk@biocart.test';
  let password = '';
  const ownPassword = 'MyOwnPass2026';
  const roleDoc = async () => (await db.collection('staff_roles').get()).docs.find((d) => d.data().name === 'Delivery Desk');

  current = owner;
  await step('STAFF-01', 'Owner creates a new role with feature switches', async () => {
    await signIn(owner, ACCOUNTS.admin.email, PASSWORD);
    await openNav(owner, 'Staff & Roles');
    await owner.getByRole('tab', { name: /Roles/ }).click();
    await btn(owner, 'Create role').click();
    await btn(owner, 'Order Manager').click(); // ready-made start, then changed
    await owner.getByLabel('Role name').fill('Delivery Desk');
    await owner.getByRole('switch', { name: 'Customers' }).click(); // off
    await owner.getByTestId('perm-orders').getByRole('button', { name: 'View only' }).click();
    await owner.getByTestId('perm-products').getByRole('button', { name: 'View + Edit' }).click();
    await shot(owner, '1-create-role');
    await btn(owner, 'Save role').click();
    await owner.getByTestId('role-Delivery Desk').waitFor({ timeout: 15000 });
    const p = (await roleDoc()).data().permissions;
    expect(p.orders === 'view' && p.products === 'edit' && p.shipments === 'full' && !p.customers, `Saved permissions are wrong: ${JSON.stringify(p)}`);
    return JSON.stringify(p);
  });

  await step('STAFF-02', 'Owner creates a separate login for a person in that role', async () => {
    await owner.getByRole('tab', { name: /Staff \(/ }).click();
    await btn(owner, 'Add staff').click();
    await owner.getByLabel('Name', { exact: true }).fill('Lakshmi');
    await owner.getByLabel('Login email').fill(email);
    await owner.getByLabel('Mobile (optional)').fill('9876512345');
    await owner.getByRole('dialog').locator('select').selectOption({ label: 'Delivery Desk' });
    await btn(owner, 'Create login').click();
    const box = owner.getByTestId('staff-login-ready');
    await box.waitFor({ timeout: 20000 });
    password = (await box.innerText()).match(/Password: (\S+)/)[1];
    await shot(owner, '2-login-ready');
    await owner.getByRole('button', { name: 'Close' }).click();
    return `login ready for ${email}`;
  });

  current = staff;
  await step('STAFF-03', 'Staff signs in and sees only their own dashboard and features', async () => {
    await signIn(staff, email, password);
    await staff.getByTestId('staff-dashboard').waitFor({ timeout: 25000 });
    const labels = await navLabels(staff);
    const want = ['Dashboard', 'Products Catalog', 'Inventory', 'Orders Foundation', 'Logistics & EKART'];
    expect(JSON.stringify(labels.sort()) === JSON.stringify(want.sort()), `Menu shows: ${labels.join(', ')}`);
    await staff.waitForTimeout(1500);
    await shot(staff, '3-staff-dashboard');
    return labels.join(', ');
  });

  await step('STAFF-04', 'Staff sets their own password, and it works next time', async () => {
    const card = staff.getByTestId('staff-new-password');
    await card.getByLabel('Current password').fill(password);
    await card.getByLabel('New password').fill(ownPassword);
    await card.getByRole('button', { name: 'Save password' }).click();
    await card.waitFor({ state: 'detached', timeout: 20000 });
    await staff.getByTitle('Logout from Admin Console').click();
    await staff.waitForTimeout(1500);
    await signIn(staff, email, ownPassword);
    await staff.getByTestId('staff-dashboard').waitFor({ timeout: 25000 });
  });

  await step('STAFF-05', 'Check-in is recorded by the server and shown to the owner by role', async () => {
    await btn(staff, 'Check in').click();
    await staff.getByText(/Working since/).waitFor({ timeout: 15000 });
    await owner.getByRole('tab', { name: 'Attendance' }).click();
    const row = owner.getByTestId('attendance-table').locator('tr', { hasText: 'Lakshmi' });
    await row.getByText('Working now').waitFor({ timeout: 15000 });
    expect((await row.innerText()).includes('Delivery Desk'), 'Role missing in the report');
    await btn(staff, 'Check out').click();
    await staff.getByText(/Checked out at/).waitFor({ timeout: 15000 });
    await row.getByText(/Present/).waitFor({ timeout: 15000 });
    await shot(owner, '4-attendance');
  });

  await step('STAFF-06', 'View-only orders: details are visible, action buttons are not', async () => {
    await openNav(staff, 'Orders Foundation');
    await staff.locator('tr', { hasText: oid }).getByRole('button', { name: 'View Details' }).click();
    await staff.getByText('Test Farms').first().waitFor({ timeout: 15000 });
    for (const name of ['Accept for seller', /Cancel & refund/, /Refund this seller/, /Mark COD/]) expect((await btn(staff, name).count()) === 0, `Button "${name}" is visible to a view-only role`);
    await shot(staff, '5-orders-view-only');
  });

  await step('STAFF-07', 'Owner raises Orders to full: buttons appear live, and the action works', async () => {
    await owner.getByRole('tab', { name: /Roles/ }).click();
    await owner.getByTestId('role-Delivery Desk').getByRole('button', { name: 'Edit access' }).click();
    await owner.getByTestId('perm-orders').getByRole('button', { name: 'Edit + Delete' }).click();
    await btn(owner, 'Save role').click();
    await btn(staff, /Cancel & refund/).waitFor({ timeout: 15000 });
    await btn(staff, 'Accept for seller').click();
    await btn(staff, 'Start processing').waitFor({ timeout: 20000 });
    expect((await db.doc(`orders/${oid}/vendor_orders/${F}`).get()).data().status === 'accepted', 'Order did not move');
    await shot(staff, '6-orders-full');
  });

  await step('STAFF-08', 'Products with View + Edit: staff can edit but never delete or sync the catalog', async () => {
    await go(staff, '/admin/products');
    const row = staff.locator('tr', { hasText: 'Wild Forest Honey' });
    await row.waitFor({ timeout: 20000 });
    expect((await btn(staff, /Sync Catalog/).count()) === 0, 'Sync Catalog is visible');
    expect((await row.locator('[data-need="full"]').filter({ visible: true }).count()) === 0, 'Delete is visible');
    await row.locator('[data-need="edit"]').filter({ visible: true }).last().click();
    const name = staff.locator('form input[type="text"]').first();
    await name.fill('Wild Forest Honey 2026');
    await staff.locator('form button[type="submit"]').click();
    await staff.locator('form button[type="submit"]').waitFor({ state: 'detached', timeout: 25000 }); // closes only after the save succeeded
    const p = (await db.doc('products/test-honey').get()).data();
    expect(p.name === 'Wild Forest Honey 2026', `Saved name: ${p.name}`);
  });

  await step('STAFF-09', 'Typing the address of a forbidden page shows a clear message, not the page', async () => {
    for (const s of ['settings', 'agents', 'users', 'audit-logs', 'app-releases', 'payouts', 'customers']) {
      await go(staff, `/admin/${s}`);
      await staff.getByText('This page is not part of your role').waitFor({ timeout: 20000 });
    }
  });

  // Every section, opened at each level. A rule that is missing shows up as a console error.
  for (const level of ['view', 'edit', 'full']) {
    await step(`STAFF-10-${level}`, `Every feature opens without errors at level "${level}"`, async () => {
      const permissions = Object.fromEntries(Object.entries(LEVELS).map(([m, l]) => [m, l.includes(level) ? level : l[l.length - 1]]));
      await (await roleDoc()).ref.update({ permissions });
      await go(staff, '/admin');
      await staff.getByTestId('staff-tile-finance').waitFor({ timeout: 25000 });
      await staff.waitForTimeout(1500);
      if (level === 'view') await shot(staff, '7-dashboard-all');
      const labels = await navLabels(staff);
      for (const l of OWNER_ONLY) expect(!labels.includes(l), `${l} is in the staff menu`);
      expect(labels.length === 19, `Expected 18 sections and the dashboard, got ${labels.length}: ${labels.join(', ')}`);
      const bad = [];
      for (const label of labels.filter((l) => l !== 'Dashboard')) {
        staffLog.consoleErrors.length = 0; staffLog.pageErrors.length = 0; staffLog.failedRequests.length = 0;
        await openNav(staff, label);
        await staff.waitForTimeout(1200);
        const errs = appErrors(staffLog);
        if (errs.length) bad.push(`${label}: ${errs[0].slice(0, 160)}`);
        const shown = await staff.locator('[data-access] [data-need]').filter({ visible: true }).evaluateAll((els) => els.map((e) => `${e.dataset.need}:${(e.innerText || e.title).trim()}`));
        const rank = { view: 1, edit: 2, full: 3, owner: 4 };
        const have = await staff.locator('[data-access]').first().getAttribute('data-access');
        const extra = shown.filter((s) => rank[s.split(':')[0]] > rank[have]);
        if (extra.length) bad.push(`${label}: shows ${extra.join(', ')} at ${have}`);
      }
      expect(!bad.length, bad.join(' | '));
      return `${labels.length - 1} sections`;
    });
  }

  await step('STAFF-11', 'Customers list holds customers only', async () => {
    await openNav(staff, 'Customers');
    await staff.getByText(ACCOUNTS.customer.email).first().waitFor({ timeout: 15000 });
    const text = await staff.locator('main').last().innerText();
    expect(!text.includes(ACCOUNTS.admin.email) && !text.includes(ACCOUNTS.farmsVendor.email), 'Admin or vendor profile is listed');
  });

  await step('STAFF-12', 'Staff with vendor edit can change a store, but not its commission or login email', async () => {
    await openNav(staff, 'Vendors Marketplace');
    await staff.getByTitle('Edit vendor profile').first().waitFor({ timeout: 15000 });
    expect((await btn(staff, /^Commission/).count()) === 0, 'Commission button is visible');
    const card = staff.locator('div', { has: staff.getByTitle('Edit vendor profile') }).filter({ hasText: 'Test Farms' }).last();
    await card.getByTitle('Edit vendor profile').click();
    const modal = staff.locator('.fixed.inset-0').last();
    expect(await modal.locator('input[type="email"]').first().isDisabled(), 'Login email can be typed over');
    await modal.locator('textarea').first().fill('Edited by staff');
    for (let i = 0; i < 4; i++) await modal.getByRole('button', { name: /next|continue/i }).click();
    await modal.getByRole('button', { name: 'Update Vendor' }).click();
    await staff.getByText('Edit Vendor Partner Profile').waitFor({ state: 'detached', timeout: 20000 });
    const v = (await db.doc(`vendors/${F}`).get()).data();
    const other = (await db.doc('vendors/biocart').get()).data();
    expect([v.description, other.description].includes('Edited by staff'), 'Store details were not saved');
    expect(v.commission.baseRateBps === 1500 && other.commission.baseRateBps === 2000, 'Commission changed');
  });

  await step('STAFF-13', 'Switching the role off closes the screen live; switching it on brings it back', async () => {
    await owner.getByTestId('role-switch-Delivery Desk').click();
    await staff.getByText('Your access is switched off').waitFor({ timeout: 15000 });
    await shot(staff, '8-switched-off');
    await owner.getByTestId('role-switch-Delivery Desk').click();
    await staff.getByText('Your access is switched off').waitFor({ state: 'detached', timeout: 15000 });
  });

  await step('STAFF-14', 'Switching a login off ends the session and blocks sign-in', async () => {
    await owner.getByRole('tab', { name: /Staff \(/ }).click();
    await owner.getByTestId(`staff-login-${email}`).click();
    await staff.getByText('Your access is switched off').waitFor({ timeout: 15000 });
    const again = await (await browser.newContext(size)).newPage();
    current = again;
    await signIn(again, email, ownPassword);
    await again.waitForTimeout(4000);
    expect((await again.getByTestId('staff-dashboard').count()) === 0, 'A switched-off login still opens the console');
    await getAuth().getUserByEmail(email).then((u) => expect(u.disabled, 'Login is still enabled'));
    current = staff;
    await owner.getByTestId(`staff-login-${email}`).click();
    await owner.getByTestId(`staff-${email}`).getByText('Login on').waitFor({ timeout: 15000 });
  });

  await step('STAFF-15', 'On a phone the staff dashboard fits and the menu works', async () => {
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage();
    current = phone;
    await signIn(phone, email, ownPassword);
    await phone.getByTestId('staff-dashboard').waitFor({ timeout: 25000 });
    await phone.waitForTimeout(1500);
    expect((await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, 'Page is wider than the phone');
    await shot(phone, '9-phone');
    await phone.getByLabel('Toggle menu').click();
    await phone.getByRole('button', { name: 'Orders Foundation' }).filter({ visible: true }).click();
    await phone.getByText(oid).first().waitFor({ timeout: 15000 });
  });

  await step('STAFF-16', 'No errors in the owner window', async () => {
    const errs = appErrors(ownerLog);
    expect(!errs.length, errs.slice(0, 3).join(' | '));
  });

  await browser.close();
  const fails = results.filter((r) => !r.pass).length;
  fs.writeFileSync(path.join(OUT, 'staff-roles.json'), JSON.stringify(results, null, 1));
  console.log(`\nSTAFF ROLES E2E: ${results.length - fails} pass / ${fails} fail of ${results.length} checks`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error('STAFF ROLES E2E ERROR', e);
  process.exit(2);
});
