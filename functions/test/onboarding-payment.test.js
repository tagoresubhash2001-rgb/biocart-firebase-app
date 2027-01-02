const Module = require('module');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const fake = require('../../tests/backend/fakeAdmin.cjs');

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return { getMessaging: () => ({ sendEachForMulticast: async () => ({ responses: [] }) }) };
  if (req === 'firebase-admin') return fake.adminRoot;
  return origLoad.apply(this, arguments);
};
Object.assign(process.env, { GCLOUD_PROJECT: 'bio-cart', CASHFREE_ENVIRONMENT: 'SANDBOX' });

const onboardingFee = require(path.join(__dirname, '..', 'lib', 'onboardingFee.js'));
const appReleases = require(path.join(__dirname, '..', 'lib', 'appReleases.js'));
const { store } = fake;

const call = (fn, auth, data = {}) => fn.run({ auth, data, rawRequest: { ip: '127.0.0.1' } });
const as = (uid, emailVerified = true) => ({ uid, token: { email: `${uid}@biocart.test`, email_verified: emailVerified } });

function resetStore(docs) {
  store.clear();
  for (const [k, v] of Object.entries(docs)) store.set(k, JSON.parse(JSON.stringify(v)));
}

test('priceFee supports disabled, ₹0, positive fees, percent/fixed coupons, validity dates, limits, and ₹0 coupon result', () => {
  const { priceFee, normalizeFeeSettings } = onboardingFee;

  const disabled = normalizeFeeSettings({ enabled: false, amountPaise: 500000 });
  assert.deepEqual(priceFee(disabled, ''), {
    listPricePaise: 0, amountPaise: 0, discountPaise: 0, couponCode: null, paymentRequired: false, zeroReason: 'disabled',
  });

  const zeroBase = normalizeFeeSettings({ enabled: true, amountPaise: 0 });
  assert.deepEqual(priceFee(zeroBase, ''), {
    listPricePaise: 0, amountPaise: 0, discountPaise: 0, couponCode: null, paymentRequired: false, zeroReason: 'zero_fee',
  });

  const def = normalizeFeeSettings({});
  const rtih = priceFee(def, 'rtih');
  assert.equal(rtih.amountPaise, 250000);
  assert.equal(rtih.discountPaise, 250000);
  assert.equal(rtih.couponCode, 'RTIH');
  assert.equal(rtih.paymentRequired, true);

  const rich = normalizeFeeSettings({
    enabled: true,
    amountPaise: 500000,
    coupons: [
      { code: 'FREE100', discountType: 'percent', discountValue: 100, active: true },
      { code: 'FLAT2500', discountType: 'fixed', discountValue: 2500, active: true },
      { code: 'FLAT9999', discountType: 'fixed', discountValue: 9999, active: true },
      { code: 'OFFCODE', discountType: 'percent', discountValue: 20, active: false },
      { code: 'OLD', discountType: 'percent', discountValue: 20, active: true, validUntil: '2020-01-01' },
      { code: 'FUTURE', discountType: 'percent', discountValue: 20, active: true, validFrom: '2099-01-01' },
      { code: 'MAXED', discountType: 'percent', discountValue: 20, active: true, usageLimit: 2, usedCount: 2 },
      { code: 'MINFEE', discountType: 'percent', discountValue: 20, active: true, minFeeAmountPaise: 600000 },
    ],
  });

  assert.equal(priceFee(rich, 'FREE100').amountPaise, 0);
  assert.equal(priceFee(rich, 'FREE100').paymentRequired, false);
  assert.equal(priceFee(rich, 'FREE100').zeroReason, 'coupon_full_discount');
  assert.equal(priceFee(rich, 'FLAT2500').amountPaise, 250000);
  assert.equal(priceFee(rich, 'FLAT9999').amountPaise, 0);
  assert.equal(priceFee(rich, 'FLAT9999').discountPaise, 500000);

  assert.throws(() => priceFee(rich, 'UNKNOWN'), /not valid/);
  assert.throws(() => priceFee(rich, 'OFFCODE'), /not valid|inactive/);
  assert.throws(() => priceFee(rich, 'OLD'), /expired/);
  assert.throws(() => priceFee(rich, 'FUTURE'), /not active yet/);
  assert.throws(() => priceFee(rich, 'MAXED'), /usage limit/);
  assert.throws(() => priceFee(rich, 'MINFEE'), /6000/);
});

test('vendorOnboardingFee settings are admin-only and preserve usedCount on edit', async () => {
  resetStore({
    'users/admin1': { uid: 'admin1', role: 'super_admin', status: 'active', email: 'owner@biocart.in' },
    'users/staff1': { uid: 'staff1', role: 'staff', status: 'active', staffRoleId: 'r1', email: 'staff@biocart.in' },
    'staff_roles/r1': { id: 'r1', name: 'Ops', active: true, permissions: { vendors: 'edit' } },
    'users/vendor1': { uid: 'vendor1', role: 'vendor', status: 'active', email: 'v@biocart.in' },
    'users/cust1': { uid: 'cust1', role: 'customer', status: 'active', email: 'c@biocart.in' },
    'settings/vendorOnboardingFee': {
      enabled: true,
      amountPaise: 500000,
      currency: 'INR',
      label: 'Vendor Onboarding Fee',
      description: 'Fee',
      coupons: [{ code: 'RTIH', discountType: 'percent', discountValue: 50, active: true, usedCount: 7 }],
    },
  });

  for (const uid of ['staff1', 'vendor1', 'cust1']) {
    await assert.rejects(
      call(onboardingFee.vendorOnboardingFee, as(uid), { action: 'getSettings' }),
      (e) => e.code === 'permission-denied'
    );
    await assert.rejects(
      call(onboardingFee.vendorOnboardingFee, as(uid), {
        action: 'saveSettings',
        settings: { enabled: false, amountPaise: 0, currency: 'INR', label: 'X', coupons: [] },
      }),
      (e) => e.code === 'permission-denied'
    );
  }
  await assert.rejects(
    call(onboardingFee.vendorOnboardingFee, as('admin1', false), { action: 'getSettings' }),
    (e) => e.code === 'permission-denied'
  );

  const saved = await call(onboardingFee.vendorOnboardingFee, as('admin1'), {
    action: 'saveSettings',
    settings: {
      enabled: true,
      amountPaise: 250000,
      currency: 'INR',
      label: 'Startup Onboarding Fee',
      description: 'One-time fee',
      coupons: [{ code: 'RTIH', discountType: 'percent', discountValue: 50, active: true, usedCount: 0, usageLimit: 10 }],
    },
  });
  assert.equal(saved.success, true);
  assert.equal(saved.settings.amountPaise, 250000);
  assert.equal(saved.settings.coupons[0].usedCount, 7);
  assert.equal(saved.settings.coupons[0].usageLimit, 10);

  await assert.rejects(
    call(onboardingFee.vendorOnboardingFee, as('admin1'), {
      action: 'saveSettings',
      settings: {
        enabled: true,
        amountPaise: 250000,
        currency: 'INR',
        label: 'Fee',
        coupons: [
          { code: 'DUP', discountType: 'percent', discountValue: 10, active: true },
          { code: 'dup', discountType: 'fixed', discountValue: 100, active: true },
        ],
      },
    }),
    /Duplicate coupon/i
  );
});

test('vendorOnboardingFee zero-fee / 100% coupon completes server-side without gateway', async () => {
  resetStore({
    'users/vendor1': { uid: 'vendor1', role: 'vendor', status: 'active', email: 'v@biocart.in' },
    'vendors/v1': {
      id: 'v1', ownerUid: 'vendor1', storeName: 'Green Shop', phone: '9876543210', logo: 'https://img/logo.png',
      addresses: { pickupAddress: { pinCode: '500001' } },
      onboardingFee: { status: 'due' },
    },
    'products/p1': { id: 'p1', vendorId: 'v1', name: 'Neem Oil' },
    'settings/vendorOnboardingFee': {
      enabled: true,
      amountPaise: 500000,
      currency: 'INR',
      label: 'Vendor Onboarding Fee',
      description: 'Fee',
      coupons: [{ code: 'FREE100', discountType: 'percent', discountValue: 100, active: true, usageLimit: 1, usedCount: 0 }],
    },
  });

  const res = await call(onboardingFee.vendorOnboardingFee, as('vendor1'), {
    action: 'pay', vendorId: 'v1', couponCode: 'FREE100',
  });
  assert.equal(res.success, true);
  assert.equal(res.zeroFee, true);
  assert.equal(res.amount, 0);
  assert.equal(res.zeroReason, 'coupon_full_discount');

  const vendorDoc = store.get('vendors/v1');
  assert.equal(vendorDoc.onboardingFee.status, 'paid');
  assert.equal(vendorDoc.onboardingFee.paidPaise, 0);
  assert.equal(vendorDoc.onboardingFee.zeroFee, true);

  const payDoc = store.get(`vendor_fee_payments/${res.paymentId}`);
  assert.equal(payDoc.status, 'waived_by_coupon');
  assert.equal(payDoc.amountPaise, 0);

  const settingsAfter = store.get('settings/vendorOnboardingFee');
  assert.equal(settingsAfter.coupons[0].usedCount, 1);
  assert.throws(() => onboardingFee.priceFee(settingsAfter, 'FREE100'), /usage limit/);
});

test('appReleases isolates admin_android_current from vendor_android_current', async () => {
  resetStore({
    'users/admin1': { uid: 'admin1', role: 'super_admin', status: 'active', email: 'owner@biocart.in' },
    'users/vendor1': { uid: 'vendor1', role: 'vendor', status: 'active', email: 'v@biocart.in' },
    'app_releases/vendor_android_current': {
      id: 'android_v9_1.0.8', appType: 'vendor', packageName: 'in.biocart.vendor', versionName: '1.0.8', versionCode: 9, active: true,
    },
    'app_releases/android_v9_1.0.8': {
      id: 'android_v9_1.0.8', appType: 'vendor', packageName: 'in.biocart.vendor', versionName: '1.0.8', versionCode: 9, active: true,
    },
  });

  await assert.rejects(
    call(appReleases.publishVendorAppRelease, as('admin1'), {
      appType: 'admin',
      versionName: '1.0.0',
      versionCode: 1,
      releaseNotes: 'Initial admin release',
      apkStoragePath: 'app_releases/vendor-android/bad/app.apk',
      apkDownloadUrl: 'https://firebasestorage.googleapis.com/v0/b/bio-cart/o/x',
      apkSizeBytes: 5_000_000,
    }),
    /app_releases\/admin-android\//
  );

  await assert.rejects(
    call(appReleases.publishVendorAppRelease, as('vendor1'), {
      appType: 'admin', versionName: '1.0.0', versionCode: 1, releaseNotes: 'Nope',
    }),
    (e) => e.code === 'permission-denied'
  );

  assert.equal(store.get('app_releases/vendor_android_current').versionCode, 9);
});

test('appReleases isolates customer_android_current from vendor and admin tracks', async () => {
  resetStore({
    'users/admin1': { uid: 'admin1', role: 'super_admin', status: 'active', email: 'owner@biocart.in' },
    'app_releases/vendor_android_current': {
      id: 'android_v10_1.0.9', appType: 'vendor', packageName: 'in.biocart.vendor', versionName: '1.0.9', versionCode: 10, active: true,
    },
    'app_releases/admin_android_current': {
      id: 'admin_android_v1_1.0.0', appType: 'admin', packageName: 'in.biocart.admin', versionName: '1.0.0', versionCode: 1, active: true,
    },
  });

  await assert.rejects(
    call(appReleases.publishVendorAppRelease, as('admin1'), {
      appType: 'customer',
      versionName: '1.0.0',
      versionCode: 1,
      releaseNotes: 'Initial customer release',
      apkStoragePath: 'app_releases/vendor-android/bad/customer.apk',
      apkDownloadUrl: 'https://firebasestorage.googleapis.com/v0/b/bio-cart/o/x',
      apkSizeBytes: 5_000_000,
    }),
    /app_releases\/customer-android\//
  );

  assert.equal(store.get('app_releases/vendor_android_current').versionCode, 10);
  assert.equal(store.get('app_releases/admin_android_current').versionCode, 1);
});
