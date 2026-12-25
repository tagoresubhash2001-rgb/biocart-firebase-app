// Comprehensive unit & security tests for BioCart Vendor Catalog, Onboarding, Approval, and Notifications
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const fake = require('../../tests/backend/fakeAdmin.cjs');

const messagingCalls = [];
const messagingMod = {
  getMessaging: () => ({
    sendEachForMulticast: async (msg) => {
      messagingCalls.push(msg);
      return {
        successCount: (msg.tokens || []).length,
        failureCount: 0,
        responses: (msg.tokens || []).map(() => ({ success: true })),
      };
    },
  }),
};

const fileMeta = new Map();
const storageMod = {
  getStorage: () => ({
    bucket: (name = 'bio-cart.firebasestorage.app') => ({
      name,
      file: (p) => {
        const key = `${name}/${p}`;
        return {
          save: async (b, opts = {}) => {
            fake.files.set(key, Buffer.isBuffer(b) ? b : Buffer.from(b));
            fileMeta.set(key, opts.metadata || { contentType: 'image/png' });
          },
          exists: async () => [fake.files.has(key)],
          getMetadata: async () => [fileMeta.get(key) || { contentType: 'image/png', size: (fake.files.get(key) || Buffer.alloc(0)).length }],
          download: async () => [fake.files.get(key) || Buffer.alloc(0)],
          createWriteStream: () => fake.storageMod.getStorage().bucket(name).file(p).createWriteStream(),
        };
      },
    }),
  }),
};

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return messagingMod;
  if (req === 'firebase-admin') return fake.adminRoot;
  return origLoad.apply(this, arguments);
};

const origRunTx = fake.db.runTransaction.bind(fake.db);
fake.db.runTransaction = (handler) =>
  origRunTx((t) => {
    t.create = (ref, data) => t.set(ref, data);
    return handler(t);
  });

const fn = require(path.join(__dirname, '..', 'lib', 'index.js'));
const { store, files } = fake;

const tok = (uid, emailVerified = true, email = `${uid}@test.in`) => ({
  uid,
  token: { email_verified: emailVerified, email },
});

const call = (name, auth, data) => fn[name].run({ auth, data, rawRequest: { ip: '127.0.0.1' } });

function seedStore() {
  store.clear();
  files.clear();
  fake.users.clear();
  messagingCalls.length = 0;

  store.set('users/admin1', {
    uid: 'admin1',
    email: 'sinfoxmedia@gmail.com',
    name: 'Admin',
    role: 'super_admin',
    status: 'active',
  });
  store.set('users/vendorA', {
    uid: 'vendorA',
    email: 'vendora@biocart.in',
    name: 'Vendor A',
    role: 'vendor',
    status: 'active',
    vendorId: 'vendorA',
  });
  store.set('vendors/vendorA', {
    id: 'vendorA',
    ownerUid: 'vendorA',
    storeName: 'Green Roots India',
    status: 'active',
    commissionRate: 15,
  });
  store.set('users/vendorB', {
    uid: 'vendorB',
    email: 'vendorb@biocart.in',
    name: 'Vendor B',
    role: 'vendor',
    status: 'active',
    vendorId: 'vendorB',
  });
  store.set('vendors/vendorB', {
    id: 'vendorB',
    ownerUid: 'vendorB',
    storeName: 'Earth Harvest',
    status: 'active',
    commissionRate: 12,
  });
  store.set('users/cust1', {
    uid: 'cust1',
    email: 'cust1@biocart.in',
    name: 'Customer One',
    role: 'customer',
    status: 'active',
  });
  fake.users.set('cust1', {
    uid: 'cust1',
    email: 'cust1@biocart.in',
    emailVerified: true,
    metadata: {},
  });
}

// 1x1 valid PNG data URL
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('Phase 1 & 7: Vendor catalog upload, 200-product batch, validation, and cross-vendor isolation', async () => {
  seedStore();
  const authA = tok('vendorA', true, 'vendora@biocart.in');
  const authB = tok('vendorB', true, 'vendorb@biocart.in');
  const unverifiedA = tok('vendorA', false, 'vendora@biocart.in');

  // Unverified vendor email rejected
  await assert.rejects(
    () =>
      call('uploadVendorCatalogAsset', unverifiedA, {
        vendorId: 'vendorA',
        batchId: 'batch_0000000001',
        submissionId: 'sub_000000000001',
        filename: 'a.png',
        dataUrl: TINY_PNG_DATA_URL,
      }),
    /Verify your email/
  );

  // Vendor B cannot upload into Vendor A's folder
  await assert.rejects(
    () =>
      call('uploadVendorCatalogAsset', authB, {
        vendorId: 'vendorA',
        batchId: 'batch_0000000001',
        submissionId: 'sub_000000000001',
        filename: 'a.png',
        dataUrl: TINY_PNG_DATA_URL,
      }),
    /active verified vendor account is required/
  );

  // Single image upload succeeds
  const up = await call('uploadVendorCatalogAsset', authA, {
    vendorId: 'vendorA',
    batchId: 'batch_0000000001',
    submissionId: 'sub_000000000001',
    filename: 'compost.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  assert.equal(up.success, true);
  assert.ok(up.path.startsWith('vendor_catalog_submissions/vendorA/batch_0000000001/sub_000000000001/'));

  // Missing mandatory fields rejected
  await assert.rejects(
    () =>
      call('saveVendorCatalog', authA, {
        vendorId: 'vendorA',
        batchId: 'batch_0000000001',
        submit: true,
        products: [{ id: 'sub_000000000001', name: 'Only Name' }],
      }),
    /required/
  );

  // Selling price > MRP rejected
  await assert.rejects(
    () =>
      call('saveVendorCatalog', authA, {
        vendorId: 'vendorA',
        batchId: 'batch_0000000001',
        submit: true,
        products: [
          {
            id: 'sub_000000000001',
            name: 'Compost',
            description: 'Organic vermicompost',
            category: 'Organic Fertilizers',
            weight: 1,
            unit: 'kg',
            originalPrice: 200,
            mrp: 250,
            price: 300,
            image: up.path,
          },
        ],
      }),
    /cannot exceed MRP/
  );

  // Save draft succeeds with partial fields, and products are NOT in public catalog
  const draftRes = await call('saveVendorCatalog', authA, {
    vendorId: 'vendorA',
    batchId: 'batch_0000000001',
    submit: false,
    products: [{ id: 'sub_000000000001', name: 'Draft Compost', image: up.path }],
  });
  assert.equal(draftRes.status, 'DRAFT');
  assert.equal(store.get('products/vendor_sub_000000000001'), undefined);

  // Owner rule: at least 2 photos per product (1 main + 1 more) on submit
  await assert.rejects(
    () =>
      call('saveVendorCatalog', authA, {
        vendorId: 'vendorA',
        batchId: 'batch_0000000001',
        submit: true,
        products: [{ id: 'sub_000000000001', name: 'Compost', category: 'Organic Fertilizers', weight: 1, unit: 'kg', originalPrice: 200, mrp: 250, price: 240, image: up.path }],
      }),
    /at least 2 photos/
  );

  // Submit 200 products in one batch
  const batch100Id = 'batch_100_00000001';
  const batch100 = [];
  for (let i = 1; i <= 200; i++) {
    const sid = `sub_batch_${String(i).padStart(4, '0')}`;
    const img = await call('uploadVendorCatalogAsset', authA, {
      vendorId: 'vendorA',
      batchId: batch100Id,
      submissionId: sid,
      filename: `p${i}.png`,
      dataUrl: TINY_PNG_DATA_URL,
    });
    batch100.push({
      id: sid,
      name: `Bio Product ${i}`,
      description: `Description ${i}`,
      category: 'Organic Fertilizers',
      categoryId: 'cat-fert',
      originalPrice: 180,
      mrp: 250,
      price: 199,
      image: img.path,
      images: [img.path],
      weight: 1,
      unit: 'kg',
      stockQuantity: 25,
      variants: ['1 kg', '5 kg'],
    });
  }
  const sub100 = await call('saveVendorCatalog', authA, {
    vendorId: 'vendorA',
    batchId: batch100Id,
    submit: true,
    products: batch100,
  });
  assert.equal(sub100.count, 200);
  assert.equal(sub100.status, 'PENDING_REVIEW');
  // Never auto-published
  assert.equal(store.get('products/vendor_sub_batch_0001'), undefined);
  // Admin notified
  assert.ok(store.get(`notifications/${batch100Id}_catalog_admin1`));

  // Pressing Submit twice (network retry) is safe: same batch returns alreadySubmitted, no duplicates
  const retry = await call('saveVendorCatalog', authA, {
    vendorId: 'vendorA',
    batchId: batch100Id,
    submit: true,
    products: batch100,
  });
  assert.equal(retry.alreadySubmitted, true);
  // Re-using an in-review product inside a DIFFERENT batch is blocked
  await assert.rejects(
    () =>
      call('saveVendorCatalog', authA, {
        vendorId: 'vendorA',
        batchId: 'batch_other_000001',
        submit: true,
        products: [batch100[0]],
      }),
    /already in review/
  );

  // Vendor cannot bulk-approve their own batch
  await assert.rejects(
    () => call('reviewVendorCatalogBatch', authA, { submissionIds: [batch100[0].id], action: 'APPROVE_AND_PUBLISH' })
  );
  // Reject needs a reason
  const adminTok = tok('admin1', true, 'sinfoxmedia@gmail.com');
  await assert.rejects(
    () => call('reviewVendorCatalogBatch', adminTok, { submissionIds: [batch100[0].id], action: 'REJECTED' }),
    /reason/
  );
  // Admin bulk: reject 2 with a reason, approve & publish the other 198 in one call
  const rej = await call('reviewVendorCatalogBatch', adminTok, {
    submissionIds: [batch100[198].id, batch100[199].id],
    action: 'REJECTED',
    feedback: 'Photo is blurry',
  });
  assert.equal(rej.done, 2);
  const bulk = await call('reviewVendorCatalogBatch', adminTok, {
    submissionIds: batch100.slice(0, 198).map((p) => p.id),
    action: 'APPROVE_AND_PUBLISH',
  });
  assert.equal(bulk.done, 198, JSON.stringify(bulk.failed?.slice(0, 2)));
  assert.equal(bulk.failed.length, 0);
  assert.equal(store.get('products/vendor_sub_batch_0001').approvalStatus, 'approved');
  assert.equal(store.get('products/vendor_sub_batch_0198').vendorId, 'vendorA');
  assert.equal(store.get('products/vendor_sub_batch_0199'), undefined);
  assert.equal(store.get('vendor_catalog_submissions/sub_batch_0200').status, 'REJECTED');
  // Running the same bulk publish again changes nothing (idempotent)
  const again = await call('reviewVendorCatalogBatch', adminTok, {
    submissionIds: batch100.slice(0, 3).map((p) => p.id),
    action: 'APPROVE_AND_PUBLISH',
  });
  assert.equal(again.failed.length, 0);

  // 201 products rejected
  await assert.rejects(
    () =>
      call('saveVendorCatalog', authA, {
        vendorId: 'vendorA',
        batchId: 'batch_over_limit_1',
        submit: false,
        products: Array.from({ length: 201 }, (_, idx) => ({ id: `over_limit_${String(idx).padStart(4, '0')}` })),
      }),
    /1–200 products/
  );
});

test('Phase 3 & 7: Admin review, editing, separate image asset, partial batch approval, publish, and security', async () => {
  seedStore();
  const authA = tok('vendorA', true, 'vendora@biocart.in');
  const authB = tok('vendorB', true, 'vendorb@biocart.in');
  const admin = tok('admin1', true, 'sinfoxmedia@gmail.com');

  const batchId = 'batch_partial_001';
  const s1 = 'sub_partial_0001';
  const s2 = 'sub_partial_0002';
  const img1 = await call('uploadVendorCatalogAsset', authA, {
    vendorId: 'vendorA',
    batchId,
    submissionId: s1,
    filename: 'orig1.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  const img2 = await call('uploadVendorCatalogAsset', authA, {
    vendorId: 'vendorA',
    batchId,
    submissionId: s2,
    filename: 'orig2.png',
    dataUrl: TINY_PNG_DATA_URL,
  });

  await call('saveVendorCatalog', authA, {
    vendorId: 'vendorA',
    batchId,
    submit: true,
    products: [
      {
        id: s1,
        name: 'Raw Neem Oil',
        description: 'Cold pressed neem oil',
        category: 'Plant Care',
        categoryId: 'cat-care',
        originalPrice: 300,
        mrp: 400,
        price: 349,
        image: img1.path,
        images: [img1.path],
        weight: 500,
        unit: 'ml',
        stockQuantity: 40,
        variants: ['500 ml', '1 L'],
      },
      {
        id: s2,
        name: 'Bad Item',
        description: 'Incomplete info',
        category: 'Plant Care',
        weight: 1,
        unit: 'kg',
        categoryId: 'cat-care',
        originalPrice: 100,
        mrp: 120,
        price: 110,
        image: img2.path,
        images: [img2.path],
      },
    ],
  });

  // Vendor cannot approve or publish
  await assert.rejects(
    () => call('reviewVendorCatalogProduct', authA, { submissionId: s1, action: 'APPROVED' }),
    /administrators/
  );
  await assert.rejects(
    () => call('reviewVendorCatalogProduct', authB, { submissionId: s1, action: 'publish' }),
    /administrators/
  );

  // Admin uploads edited image separately (preserving original image)
  const editedImg = await call('uploadVendorCatalogAsset', admin, {
    vendorId: 'vendorA',
    batchId,
    submissionId: s1,
    filename: 'admin-edited.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  assert.notEqual(editedImg.path, img1.path);

  // Admin cannot publish before approving
  await assert.rejects(
    () => call('reviewVendorCatalogProduct', admin, { submissionId: s1, action: 'publish' }),
    /Approve this submission/
  );

  // Admin approves s1 with edited name & image, and rejects s2 with reason
  await call('reviewVendorCatalogProduct', admin, {
    submissionId: s1,
    action: 'APPROVED',
    feedback: 'Edited title & studio image',
    editedProduct: {
      name: 'Cold-Pressed Neem Oil Spray',
      description: 'Lab-tested cold-pressed neem oil.',
      category: 'Plant Care',
      categoryId: 'cat-care',
      originalPrice: 300,
      mrp: 400,
      price: 349,
      editedImage: editedImg.path,
      stockQuantity: 40,
      weight: 500,
      unit: 'ml',
      variants: ['500 ml', '1 L'],
    },
  });
  // Still NOT public until explicit publish
  assert.equal(store.get(`products/vendor_${s1}`), undefined);
  assert.equal(store.get(`vendor_catalog_submissions/${s1}`).image, img1.path);

  await call('reviewVendorCatalogProduct', admin, {
    submissionId: s2,
    action: 'REJECTED',
    feedback: 'Non-compliant label',
  });
  assert.equal(store.get(`products/vendor_${s2}`), undefined);

  // Admin publishes s1 separately
  const pub1 = await call('reviewVendorCatalogProduct', admin, { submissionId: s1, action: 'publish' });
  assert.equal(pub1.productId, `vendor_${s1}`);
  const pub2 = await call('reviewVendorCatalogProduct', admin, { submissionId: s1, action: 'publish' });
  assert.equal(pub2.alreadyPublished, true);

  const canonical = store.get(`products/vendor_${s1}`);
  assert.equal(canonical.name, 'Cold-Pressed Neem Oil Spray');
  assert.equal(canonical.vendorId, 'vendorA');
  assert.equal(canonical.originalPrice, 300);
  assert.equal(canonical.mrp, 400);
  assert.equal(canonical.price, 349);
  assert.equal(canonical.approvalStatus, 'approved');
  assert.ok(canonical.weightVariants.includes('500 ml'));
  assert.ok(canonical.weightVariants.includes('1 L'));

  const inv = store.get(`inventory/vendor_${s1}`);
  assert.equal(inv.availableQuantity, 40);
  assert.equal(inv.vendorId, 'vendorA');

  // Notifications written for vendorA
  assert.ok(store.get(`notifications/vendor_catalog_${s1}_APPROVED`));
  assert.ok(store.get(`notifications/vendor_catalog_${s1}_PUBLISHED`));
  assert.ok(store.get(`notifications/vendor_catalog_${s2}_REJECTED`));
});

test('Phase 4: Vendor onboarding promotes approved applicant Auth UID without email-already-exists failure', async () => {
  seedStore();
  const custAuth = tok('cust1', true, 'cust1@biocart.in');
  const admin = tok('admin1', true, 'sinfoxmedia@gmail.com');

  await call('submitVendorApplication', custAuth, {
    storeName: 'Kisan Natural Store',
    ownerName: 'Customer One',
    phone: '9876543210',
    category: 'Organic Fertilizers',
    message: 'UDYAM registered',
  });
  await call('reviewVendorApplication', admin, {
    applicantUid: 'cust1',
    action: 'APPROVED_FOR_ONBOARDING',
  });
  const res = await call('createVendorAccount', admin, {
    applicantUid: 'cust1',
    businessName: 'Kisan Natural Store',
    ownerName: 'Customer One',
    email: 'cust1@biocart.in',
    phone: '9876543210',
    commissionRate: 10,
  });
  assert.equal(res.success, true);
  assert.equal(res.uid, 'cust1');
  assert.equal(store.get('users/cust1').role, 'vendor');
  assert.equal(store.get('vendors/cust1').storeName, 'Kisan Natural Store');
  assert.equal(store.get('vendor_applications/cust1').status, 'ONBOARDED');
});

test('Phase 5 & 6: Vendor-scoped FCM routing and stock alert deduplication', async () => {
  seedStore();
  store.set('vendor_push_tokens/vendorA/tokens/tokA', { token: 'fcm_token_vendor_A_12345678901234567890', platform: 'android' });
  store.set('vendor_push_tokens/vendorB/tokens/tokB', { token: 'fcm_token_vendor_B_12345678901234567890', platform: 'android' });

  // Order created for vendorA -> updated from awaiting_payment to new
  await fn.notifyVendorOrderStatus.run({
    params: { orderId: 'BC-2026-9999', vendorId: 'vendorA' },
    data: {
      before: { data: () => ({ vendorId: 'vendorA', status: 'awaiting_payment' }) },
      after: { data: () => ({ vendorId: 'vendorA', status: 'new' }) },
    },
  });

  const notifDocs = [...store.entries()].filter(([k]) => k.startsWith('notifications/vendor_'));
  assert.equal(notifDocs.length, 1);
  const [notifKey, notifVal] = notifDocs[0];
  assert.equal(notifVal.userId, 'vendorA');
  assert.equal(notifVal.vendorId, 'vendorA');

  // Trigger sendVendorPushNotification -> ONLY vendorA token receives push
  await fn.sendVendorPushNotification.run({
    params: { notificationId: notifKey.replace('notifications/', '') },
    data: { data: () => notifVal },
  });
  assert.equal(messagingCalls.length, 1);
  assert.deepEqual(messagingCalls[0].tokens, ['fcm_token_vendor_A_12345678901234567890']);

  // Tampered notification claiming vendorA but targeting vendorB is dropped
  await fn.sendVendorPushNotification.run({
    params: { notificationId: 'tampered_1' },
    data: {
      data: () => ({
        userId: 'vendorB',
        vendorId: 'vendorA',
        title: 'Spoofed',
        message: 'Should be blocked',
      }),
    },
  });
  assert.equal(messagingCalls.length, 1);

  // Stock alert deduplication when both products and inventory update with same timestamp
  const ts = '2026-12-18T10:00:00.000Z';
  await fn.notifyVendorStockChange.run({
    params: { productId: 'prod_1' },
    data: {
      before: { data: () => ({ vendorId: 'vendorA', name: 'Vermicompost', stockQuantity: 15 }) },
      after: { data: () => ({ vendorId: 'vendorA', name: 'Vermicompost', stockQuantity: 5, updatedAt: ts }) },
    },
  });
  await fn.notifyVendorInventoryChange.run({
    params: { inventoryId: 'prod_1' },
    data: {
      before: { data: () => ({ vendorId: 'vendorA', productId: 'prod_1', availableQuantity: 15 }) },
      after: { data: () => ({ vendorId: 'vendorA', productId: 'prod_1', availableQuantity: 5, updatedAt: ts }) },
    },
  });
  const stockAlerts = [...store.entries()].filter(([k]) => k.startsWith('notifications/stock_'));
  assert.equal(stockAlerts.length, 1);
});

test('App Releases: Admin publishes & toggles signed Vendor APK; vendors blocked', async () => {
  seedStore();
  const admin = tok('admin1', true, 'sinfoxmedia@gmail.com');
  const vendorA = tok('vendorA', true, 'vendora@biocart.in');
  const apkPath = 'app_releases/vendor-android/android_v1_1.0.0/biocart-vendor-1.0.0.apk';
  files.set(`bio-cart.firebasestorage.app/${apkPath}`, Buffer.alloc(250_000, 1));
  fileMeta.set(`bio-cart.firebasestorage.app/${apkPath}`, {
    contentType: 'application/vnd.android.package-archive',
    size: 250_000,
  });

  await assert.rejects(
    call('publishVendorAppRelease', vendorA, {
      versionName: '1.0.0',
      versionCode: 1,
      releaseNotes: 'Unauthorized release',
      apkStoragePath: apkPath,
      apkDownloadUrl: 'https://firebasestorage.googleapis.com/v0/b/bio-cart/o/apk',
      apkSizeBytes: 250_000,
    }),
    /Only BioCart/i
  );

  const { createHash } = require('crypto');
  const expectedApkSha256 = createHash('sha256').update(Buffer.alloc(250_000, 1)).digest('hex');

  await assert.rejects(
    call('publishVendorAppRelease', admin, {
      releaseId: 'android_v1_bad_sha',
      versionName: '1.0.0',
      versionCode: 1,
      minSupportedVersionCode: 1,
      releaseNotes: 'Bad checksum release.',
      apkStoragePath: apkPath,
      apkDownloadUrl: 'https://firebasestorage.googleapis.com/v0/b/bio-cart/o/apk',
      apkSizeBytes: 250_000,
      apkSha256: 'f'.repeat(64),
    }),
    /checksum does not match/i
  );

  const pub = await call('publishVendorAppRelease', admin, {
    releaseId: 'android_v1_1.0.0',
    versionName: '1.0.0',
    versionCode: 1,
    minSupportedVersionCode: 1,
    minAndroidVersion: 'Android 7.0 (API 24)',
    releaseNotes: 'Initial production Vendor APK release.',
    mandatory: false,
    activate: true,
    apkStoragePath: apkPath,
    apkDownloadUrl: 'https://firebasestorage.googleapis.com/v0/b/bio-cart/o/apk',
    apkSizeBytes: 250_000,
    apkSha256: expectedApkSha256,
  });
  assert.equal(pub.success, true);
  assert.equal(store.get('app_releases/vendor_android_current').versionCode, 1);
  assert.equal(store.get('app_releases/vendor_android_current').apkSha256, expectedApkSha256);
  assert.equal(store.get('app_releases/android_v1_1.0.0').active, true);

  const tog = await call('toggleVendorAppRelease', admin, {
    releaseId: 'android_v1_1.0.0',
    mandatory: true,
    active: false,
  });
  assert.equal(tog.release.mandatory, true);
  assert.equal(store.get('app_releases/vendor_android_current').active, false);

  const rollback = await call('toggleVendorAppRelease', admin, {
    releaseId: 'android_v1_1.0.0',
    active: true,
    setAsCurrent: true,
  });
  assert.equal(rollback.release.active, true);
  assert.equal(store.get('app_releases/vendor_android_current').active, true);
});
