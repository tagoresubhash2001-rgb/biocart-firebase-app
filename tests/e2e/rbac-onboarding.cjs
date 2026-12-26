// Browser + Firebase Emulator End-to-End RBAC & Vendor Onboarding Verification
// Tests new vendor email & mobile OTP registration -> doc upload -> dual consent ->
// pending dashboard (no Unauthorized Access) -> restricted selling -> admin direct login
// (/admin-login) -> vendor approval -> unlocked vendor portal -> customer/admin isolation.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { watch, launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'qa-report');
const SHOTS = path.join(OUT, 'rbac');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Emulators only — refusing to run.');
  process.exit(2);
}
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
    let shotPath = '';
    if (current) {
      shotPath = `rbac/FAIL-${id}.jpg`;
      await current.screenshot({ path: path.join(OUT, shotPath), type: 'jpeg', quality: 50 }).catch(() => {});
    }
    results.push({ id, title, pass: false, error: msg, screenshot: shotPath, ms: Date.now() - t0 });
    console.log(`FAIL  [${id}] ${title}\n        -> ${msg}`);
  }
}

const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const settle = async (page, ms = 1200) => {
  await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
const go = async (page, p) => {
  await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await settle(page);
};
const bodyText = (page) => page.evaluate(() => document.body.innerText);

const AUTH_EMU = 'http://127.0.0.1:9099';
async function verifyLatestEmailOob(email) {
  const r = await fetch(`${AUTH_EMU}/emulator/v1/projects/bio-cart/oobCodes`);
  const j = await r.json();
  const code = (j.oobCodes || []).filter((c) => c.requestType === 'VERIFY_EMAIL' && c.email === email.toLowerCase()).pop();
  expect(code && code.oobLink, `No verification link emitted for ${email}`);
  const verifyRes = await fetch(code.oobLink);
  expect(verifyRes.ok, `Email verification link returned ${verifyRes.status}`);
  return code.oobCode;
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await launchBrowser();
  const stamp = Date.now().toString(36);

  // =========================================================================
  // 1. NEW VENDOR EMAIL SIGNUP -> ONBOARDING -> DOC UPLOAD -> PENDING PORTAL
  // =========================================================================
  const vEmail = `newvendor_${stamp}@biocart.test`;
  const vPhone = `98${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  let newVendorUid = '';

  const vctx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  const vp = await vctx.newPage();
  current = vp;
  const vlog = watch(vp);

  await step('RBAC-01', 'New vendor registers on /vendor-onboarding -> resolves to role=vendor (never customer)', async () => {
    await go(vp, '/vendor-onboarding');
    const authBox = vp.locator('#vendor-auth-step');
    await authBox.waitFor({ state: 'visible', timeout: 15000 });
    await authBox.locator('input[placeholder="Full Name"]').fill('Kiran Organic Farms');
    await authBox.locator('input[type="email"]').fill(vEmail);
    await authBox.locator('input[type="password"]').fill(PASSWORD);
    await authBox.locator('button[type="submit"]').click();

    await vp.locator('#vendor-onboarding-form').waitFor({ state: 'visible', timeout: 25000 });
    const u = await auth.getUserByEmail(vEmail);
    newVendorUid = u.uid;
    const userDoc = (await db.doc(`users/${u.uid}`).get()).data();
    expect(userDoc && userDoc.role === 'vendor', `Expected role=vendor, got ${userDoc?.role}`);

    // Complete email verification via Firebase emulator OOB link & click Check Verification
    await verifyLatestEmailOob(vEmail);
    // A signed-in seller no longer has to verify the email before filling the form (owner rule, 26 Dec):
    // the "Check Verification" button only shows when identity is not yet accepted.
    const checkBtn = vp.getByRole('button', { name: /Check Verification/i });
    if (await checkBtn.isVisible().catch(() => false)) await checkBtn.click();
    await vp.waitForFunction(() => /Identity Verified/i.test(document.body.innerText), null, { timeout: 15000 });
    return `uid=${u.uid}, role=${userDoc.role}, identity verified`;
  });

  await step('RBAC-02', 'Onboarding form accepts business info, uploads MSME doc to /kyc/, requires dual consents -> lands in Pending Dashboard', async () => {
    const form = vp.locator('#vendor-onboarding-form');
    await form.locator('input[placeholder="e.g. Green Roots Organics"]').fill('Kiran Bio Inputs');
    await form.locator('input[placeholder="Registered Firm / Company Name"]').fill('Kiran Agro Proprietorship');
    await form.locator('input[placeholder="10-digit mobile"]').fill(vPhone);
    await form.locator('textarea').fill('Certified vermicompost and neem cake producer based in Guntur.');
    await form.locator('input[placeholder="Plot/Building, Street, Area"]').fill('14 Agri Colony Road');
    const textInputs = form.locator('input:not([type="checkbox"]):not([type="file"]):not([type="password"]):not([type="email"]):not([type="tel"])');
    // District, State, PIN
    await form.locator('label:has-text("District") input').fill('Guntur');
    await form.locator('label:has-text("State") input').fill('Andhra Pradesh');
    await form.locator('label:has-text("PIN Code") input').fill('522001');
    await form.locator('input[placeholder="UDYAM-TS-02-0012345"]').fill('UDYAM-AP-02-0055443');

    // Bank fields
    await form.locator('label:has-text("Account Holder Name") input').fill('Kiran Agro Proprietorship');
    await form.locator('label:has-text("Bank Name") input').fill('State Bank of India');
    await form.locator('input[name="accountNumber"]').fill('112233445566');
    await form.locator('input[name="confirmAccountNumber"]').fill('112233445566');
    await form.locator('input[placeholder="SBIN0001234"]').fill('SBIN0001234');

    // Upload MSME PNG buffer directly to file input
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    await form.locator('input[type="file"]').first().setInputFiles({
      name: 'udyam-certificate.png',
      mimeType: 'image/png',
      buffer: tinyPng,
    });
    const uploadedBox = vp.locator('[data-testid="uploaded-doc-msme_udyam"]');
    await uploadedBox.waitFor({ state: 'visible', timeout: 20000 });
    expect(/udyam-certificate\.png/.test(await uploadedBox.innerText()), 'Uploaded document box missing file name');

    // Submit button stays disabled until BOTH mandatory checkboxes are checked
    const submitBtn = form.locator('button[type="submit"]');
    expect(await submitBtn.isDisabled(), 'Submit button must remain disabled before dual consent');
    const checks = form.locator('input[type="checkbox"]');
    expect((await checks.count()) === 2, 'Expected 2 mandatory checkboxes');
    await checks.nth(0).check();
    await checks.nth(1).check();
    expect(!(await submitBtn.isDisabled()), 'Submit button should enable once both checkboxes are checked');

    await submitBtn.click();
    await vp.locator('[data-testid="pending-vendor-dashboard"]').waitFor({ state: 'visible', timeout: 30000 });
    const txt = await bodyText(vp);
    expect(!/Unauthorized Access/i.test(txt), 'Pending vendor saw Unauthorized Access!');
    expect(/Pending Admin Approval|PENDING REVIEW/i.test(txt), 'Pending vendor dashboard missing approval status');
    expect(/udyam-certificate\.png/.test(txt), 'Uploaded MSME doc not visible in pending dashboard');
    return 'Submitted onboarding -> landed directly in Pending Vendor Dashboard with doc status PENDING';
  });

  await step('RBAC-03', 'Pending vendor stays isolated: selling tabs locked, direct /vendor/products blocked cleanly, /dashboard stays isolated', async () => {
    await vp.locator('aside button:has-text("My Products")').first().click();
    await vp.locator('[data-testid="vendor-restricted-gate"]').waitFor({ state: 'visible', timeout: 10000 });
    // Direct URL navigation + refresh preserves /vendor restriction without Unauthorized Access crash
    await go(vp, '/vendor/orders');
    await vp.locator('[data-testid="vendor-restricted-gate"]').waitFor({ state: 'visible', timeout: 15000 });
    // Visiting customer /dashboard must NOT turn vendor into customer
    await go(vp, '/dashboard');
    await vp.locator('#vendor-account-portal-redirect').waitFor({ state: 'visible', timeout: 15000 });
    await go(vp, '/vendor');
    await vp.locator('[data-testid="pending-vendor-dashboard"]').waitFor({ state: 'visible', timeout: 15000 });
    return 'My Products & My Orders locked until approval; /dashboard isolates vendor identity';
  });

  // =========================================================================
  // 2. ADMIN DIRECT LOGIN (/admin-login) & VENDOR APPROVAL UNLOCKS SELLING
  // =========================================================================
  const actx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  const ap = await actx.newPage();
  current = ap;
  const alog = watch(ap);

  await step('RBAC-04', 'Non-admin cannot enter /admin via /admin-login, Admin logs in directly to /admin', async () => {
    await go(ap, '/admin-login');
    await ap.locator('input[type="email"]').fill(ACCOUNTS.customer.email);
    await ap.locator('input[type="password"]').fill(PASSWORD);
    await ap.locator('button[type="submit"]').click();
    await ap.locator('[data-testid="portal-auth-conflict"]').waitFor({ state: 'visible', timeout: 15000 });
    await ap.getByRole('button', { name: /Sign Out/i }).click();
    await ap.waitForTimeout(1000);

    // Real admin signs in via /admin-login -> lands directly on /admin
    await ap.locator('input[type="email"]').fill(ACCOUNTS.admin.email);
    await ap.locator('input[type="password"]').fill(PASSWORD);
    await ap.locator('button[type="submit"]').click();
    await ap.waitForFunction(() => window.location.pathname.startsWith('/admin') && /Vendors Marketplace/.test(document.body.innerText), null, { timeout: 25000 });
    return 'Customer rejected on /admin-login; Admin redirected directly to /admin';
  });

  await step('RBAC-05', 'Admin reviews MSME documents and approves pending vendor -> Vendor Console unlocks full selling tools', async () => {
    await ap.locator('aside, nav').getByText('Vendors Marketplace', { exact: true }).first().click();
    await ap.locator(`[data-testid="review-application-${newVendorUid}"]`).waitFor({ state: 'visible', timeout: 15000 });
    await ap.locator(`[data-testid="review-application-${newVendorUid}"]`).click();
    await ap.locator('[data-testid="vendor-review-modal"]').waitFor({ state: 'visible', timeout: 10000 });
    const mText = await ap.locator('[data-testid="vendor-review-modal"]').innerText();
    expect(/Kiran Bio Inputs/.test(mText) && /udyam-certificate\.png/.test(mText), 'Review modal missing vendor brand or MSME document');
    await ap.locator(`[data-testid="review-approve-vendor-${newVendorUid}"]`).click();
    await ap.locator('[data-testid="vendor-review-modal"]').waitFor({ state: 'hidden', timeout: 20000 });

    // Check Vendor Console automatically unlocks full dashboard and My Products on reload/snapshot
    await vp.reload({ waitUntil: 'domcontentloaded' });
    await settle(vp, 1500);
    await vp.waitForFunction(() => /Approved and active/i.test(document.body.innerText) || /APPROVED/i.test(document.body.innerText), null, { timeout: 20000 });
    await vp.locator('aside button:has-text("My Products")').first().click();
    await vp.waitForTimeout(1500);
    const unlockedText = await bodyText(vp);
    expect(!/Unlocks After Admin Approval/i.test(unlockedText), 'My Products still locked after Admin approval!');
    return 'Admin verified & approved vendor -> live Vendor Console unlocked full selling portal';
  });

  // =========================================================================
  // 3. MOBILE OTP VENDOR REGISTRATION ON /vendor-login
  // =========================================================================
  const pctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pp = await pctx.newPage();
  current = pp;
  const plog = watch(pp);

  await step('RBAC-06', 'New vendor signing up via Mobile OTP on /vendor-login resolves to role=vendor -> /vendor pending portal', async () => {
    await go(pp, '/vendor-login');
    await pp.getByRole('button', { name: /Mobile OTP/i }).click();
    await pp.locator('input[type="tel"]').fill('9876500099');
    await pp.locator('button[type="submit"]').click();
    await pp.locator('input[placeholder="••••••"]').waitFor({ state: 'visible', timeout: 20000 });
    const codes = await (await fetch(`${AUTH_EMU}/emulator/v1/projects/bio-cart/verificationCodes`)).json();
    const code = (codes.verificationCodes || []).filter((c) => c.phoneNumber === '+919876500099').pop()?.code;
    expect(code, 'No SMS OTP emitted for vendor mobile test');
    await pp.locator('input[placeholder="••••••"]').fill(code);
    await pp.locator('button[type="submit"]').click();

    await pp.locator('[data-testid="pending-vendor-dashboard"]').waitFor({ state: 'visible', timeout: 25000 });
    const uPhone = await auth.getUserByPhoneNumber('+919876500099');
    const profPhone = (await db.doc(`users/${uPhone.uid}`).get()).data();
    expect(profPhone && profPhone.role === 'vendor', `Mobile vendor resolved to wrong role: ${profPhone?.role}`);
    return `uid=${uPhone.uid}, role=${profPhone.role}, landed directly in Vendor Portal`;
  });

  const allConsoleErrs = [
    ...vlog.pageErrors, ...alog.pageErrors, ...plog.pageErrors,
    ...vlog.consoleErrors, ...alog.consoleErrors, ...plog.consoleErrors,
  ].filter(Boolean);
  await step('RBAC-07', 'Zero runtime/console errors across new-vendor, admin approval, and mobile OTP vendor flows', async () => {
    expect(allConsoleErrs.length === 0, allConsoleErrs.slice(0, 4).join(' | '));
    return '0 console/page errors';
  });

  await vctx.close();
  await actx.close();
  await pctx.close();
  await browser.close();

  const fails = results.filter((r) => !r.pass).length;
  fs.writeFileSync(path.join(OUT, 'rbac-onboarding.json'), JSON.stringify(results, null, 1));
  console.log(`\nRBAC & ONBOARDING E2E: ${results.length - fails} pass / ${fails} fail of ${results.length} checks`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error('RBAC E2E ERROR', e);
  process.exit(2);
});
