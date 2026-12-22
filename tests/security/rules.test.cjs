const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } = require('firebase/firestore');

const ROOT = path.join(__dirname, '..', '..');
const PROJECT_ID = 'bio-cart-rules-test';

let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
    storage: {
      rules: fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 9199,
    },
  });
});

test.after(async () => {
  if (testEnv) await testEnv.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'admin1'), { uid: 'admin1', email: 'admin@biocart.in', name: 'Admin', role: 'super_admin', status: 'active' });
    await setDoc(doc(db, 'users', 'vendorA'), { uid: 'vendorA', email: 'va@biocart.in', name: 'Vendor A', role: 'vendor', status: 'active', vendorId: 'vendorA' });
    await setDoc(doc(db, 'vendors', 'vendorA'), { id: 'vendorA', ownerUid: 'vendorA', storeName: 'Green Roots', status: 'active' });
    await setDoc(doc(db, 'users', 'vendorB'), { uid: 'vendorB', email: 'vb@biocart.in', name: 'Vendor B', role: 'vendor', status: 'active', vendorId: 'vendorB' });
    await setDoc(doc(db, 'vendors', 'vendorB'), { id: 'vendorB', ownerUid: 'vendorB', storeName: 'Earth Farms', status: 'active' });
    await setDoc(doc(db, 'users', 'cust1'), { uid: 'cust1', email: 'cust@biocart.in', name: 'Customer', role: 'customer', status: 'active' });

    await setDoc(doc(db, 'vendor_catalog_submissions', 'subA1'), {
      id: 'subA1',
      batchId: 'batchA1',
      vendorId: 'vendorA',
      authenticatedUserId: 'vendorA',
      name: 'Organic Compost',
      status: 'PENDING_REVIEW',
      updatedAt: '2026-12-18T10:00:00Z',
    });

    await setDoc(doc(db, 'orders', 'ORD-1'), { userId: 'cust1', status: 'confirmed' });
    await setDoc(doc(db, 'orders', 'ORD-1', 'vendor_orders', 'vendorA'), {
      vendorId: 'vendorA',
      userId: 'cust1',
      orderNumber: 'ORD-1',
      status: 'new',
    });

    await setDoc(doc(db, 'notifications', 'notifA1'), {
      userId: 'vendorA',
      vendorId: 'vendorA',
      type: 'vendor_order_new',
      title: 'New Order',
      message: 'Order ORD-1',
      read: false,
      createdAt: '2026-12-18T10:00:00Z',
    });
    await setDoc(doc(db, 'products', 'prodA1'), {
      id: 'prodA1',
      name: 'Verified Product A',
      vendorId: 'vendorA',
      approvalStatus: 'approved',
      active: true,
    });
    await setDoc(doc(db, 'vendor_wallets', 'vendorA'), {
      vendorId: 'vendorA',
      available: 50000,
    });
    await setDoc(doc(db, 'vendor_settlements', 'CYCLE-1_vendorA'), {
      vendorId: 'vendorA',
      amountPaise: 50000,
      status: 'ready_for_payment',
    });
  });
});

test('Vendor catalog submissions isolation and client write denial', async () => {
  const dbA = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();
  const dbAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).firestore();

  // Vendor A can read and list own submissions with vendorId + authenticatedUserId
  await assertSucceeds(getDoc(doc(dbA, 'vendor_catalog_submissions', 'subA1')));
  await assertSucceeds(
    getDocs(
      query(
        collection(dbA, 'vendor_catalog_submissions'),
        where('vendorId', '==', 'vendorA'),
        where('authenticatedUserId', '==', 'vendorA')
      )
    )
  );

  // Vendor B cannot read Vendor A's submission
  await assertFails(getDoc(doc(dbB, 'vendor_catalog_submissions', 'subA1')));

  // Neither Vendor A nor Admin can write submissions directly from client (must use Cloud Functions)
  await assertFails(
    setDoc(doc(dbA, 'vendor_catalog_submissions', 'subA2'), {
      vendorId: 'vendorA',
      authenticatedUserId: 'vendorA',
      status: 'PUBLISHED',
    })
  );
  await assertFails(updateDoc(doc(dbA, 'vendor_catalog_submissions', 'subA1'), { status: 'APPROVED' }));

  // Admin can read submissions
  await assertSucceeds(getDoc(doc(dbAdmin, 'vendor_catalog_submissions', 'subA1')));
});

test('Vendors cannot publish products directly or escalate role', async () => {
  const dbA = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbCust = testEnv.authenticatedContext('cust1', { email_verified: true }).firestore();

  // Vendor cannot create an approved product directly OR publish with active/shopVisible/homepageVisible true
  await assertFails(
    setDoc(doc(dbA, 'products', 'vendor_fake_1'), {
      name: 'Unapproved Item',
      category: 'Seeds',
      price: 100,
      mrp: 120,
      sku: 'X1',
      vendorId: 'vendorA',
      approvalStatus: 'approved',
      stockStatus: 'In Stock',
      inStock: true,
    })
  );
  await assertFails(
    setDoc(doc(dbA, 'products', 'vendor_fake_active'), {
      name: 'Self-Published Item',
      vendorId: 'vendorA',
      approvalStatus: 'pending',
      active: true,
      shopVisible: false,
      homepageVisible: false,
    })
  );
  await assertFails(
    setDoc(doc(dbA, 'products', 'vendor_fake_shop'), {
      name: 'Self-Visible Item',
      vendorId: 'vendorA',
      approvalStatus: 'pending',
      active: false,
      shopVisible: true,
    })
  );
  await assertFails(
    setDoc(doc(dbA, 'products', 'vendor_fake_comm'), {
      name: 'Tampered Commission Item',
      vendorId: 'vendorA',
      approvalStatus: 'pending',
      active: false,
      commissionRateBps: 100,
    })
  );
  await assertSucceeds(
    setDoc(doc(dbA, 'products', 'vendor_pending_ok'), {
      name: 'Safe Draft Pending Item',
      vendorId: 'vendorA',
      approvalStatus: 'pending',
      active: false,
      shopVisible: false,
      homepageVisible: false,
    })
  );

  // Cross-vendor inventory creation & wallet/settlement read isolation
  const dbB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();
  await assertFails(
    setDoc(doc(dbB, 'inventory', 'prodA1'), {
      productId: 'prodA1',
      vendorId: 'vendorB',
      quantity: 10,
      reservedQuantity: 0,
    })
  );
  await assertFails(getDoc(doc(dbB, 'vendor_wallets', 'vendorA')));
  await assertFails(getDoc(doc(dbB, 'vendor_settlements', 'CYCLE-1_vendorA')));
  await assertSucceeds(getDoc(doc(dbA, 'vendor_wallets', 'vendorA')));
  await assertSucceeds(getDoc(doc(dbA, 'vendor_settlements', 'CYCLE-1_vendorA')));

  // Customer cannot escalate role to vendor or admin
  await assertFails(updateDoc(doc(dbCust, 'users', 'cust1'), { role: 'vendor' }));
  await assertFails(updateDoc(doc(dbCust, 'users', 'cust1'), { role: 'admin' }));
});

test('Vendor order isolation, notification read-marking, and push token schema enforcement', async () => {
  const dbA = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();

  // Vendor A can read own sub-order; Vendor B cannot
  await assertSucceeds(getDoc(doc(dbA, 'orders', 'ORD-1', 'vendor_orders', 'vendorA')));
  await assertFails(getDoc(doc(dbB, 'orders', 'ORD-1', 'vendor_orders', 'vendorA')));
  // Neither vendor can mutate vendor_orders directly
  await assertFails(updateDoc(doc(dbA, 'orders', 'ORD-1', 'vendor_orders', 'vendorA'), { status: 'delivered' }));

  // Vendor A can mark own notification as read, but cannot tamper with message or userId; Vendor B cannot touch it
  await assertSucceeds(updateDoc(doc(dbA, 'notifications', 'notifA1'), { read: true, isRead: true, readAt: 1766040000000 }));
  await assertFails(updateDoc(doc(dbA, 'notifications', 'notifA1'), { message: 'Hacked' }));
  await assertFails(updateDoc(doc(dbB, 'notifications', 'notifA1'), { read: true }));

  // Push token rules enforce exact schema and vendor ownership
  await assertSucceeds(
    setDoc(doc(dbA, 'vendor_push_tokens', 'vendorA', 'tokens', 'tok_1'), {
      token: 'fcm_android_token_valid_length_1234567890',
      platform: 'android',
      updatedAt: 1766040000000,
    })
  );
  await assertFails(
    setDoc(doc(dbA, 'vendor_push_tokens', 'vendorA', 'tokens', 'tok_bad'), {
      token: 'fcm_android_token_valid_length_1234567890',
      platform: 'android',
      updatedAt: 1766040000000,
      extraJunk: 'blocked',
    })
  );
  await assertFails(
    setDoc(doc(dbB, 'vendor_push_tokens', 'vendorA', 'tokens', 'tok_spoof'), {
      token: 'fcm_android_token_valid_length_1234567890',
      platform: 'android',
      updatedAt: 1766040000000,
    })
  );
});

test('Storage rules isolate private vendor_catalog_submissions and protect public /products/', async () => {
  const stA = testEnv.authenticatedContext('vendorA', { email_verified: true }).storage();
  const stB = testEnv.authenticatedContext('vendorB', { email_verified: true }).storage();
  const stAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).storage();

  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  await assertSucceeds(
    stA.ref('vendor_catalog_submissions/vendorA/b1/s1/orig.png').put(pngBytes, { contentType: 'image/png' })
  );
  await assertSucceeds(stA.ref('vendor_catalog_submissions/vendorA/b1/s1/orig.png').getMetadata());
  await assertFails(stB.ref('vendor_catalog_submissions/vendorA/b1/s1/orig.png').getMetadata());
  await assertFails(
    stB.ref('vendor_catalog_submissions/vendorA/b1/s1/hack.png').put(pngBytes, { contentType: 'image/png' })
  );
  // Vendor cannot write directly to public /products/
  await assertFails(stA.ref('products/vendor/p1/img.png').put(pngBytes, { contentType: 'image/png' }));
  // Admin can read private submission and write public /products/
  await assertSucceeds(stAdmin.ref('vendor_catalog_submissions/vendorA/b1/s1/orig.png').getMetadata());
  await assertSucceeds(stAdmin.ref('products/vendor/p1/img.png').put(pngBytes, { contentType: 'image/png' }));

  // App release APK storage: admin APK upload succeeds, vendor APK upload denied, non-APK denied
  const apkBytes = Buffer.from([80, 75, 3, 4, 1, 2, 3, 4]);
  await assertSucceeds(
    stAdmin.ref('app_releases/vendor-android/v1/app.apk').put(apkBytes, {
      contentType: 'application/vnd.android.package-archive',
    })
  );
  await assertFails(
    stA.ref('app_releases/vendor-android/v1/spoof.apk').put(apkBytes, {
      contentType: 'application/vnd.android.package-archive',
    })
  );
  await assertFails(
    stAdmin.ref('app_releases/vendor-android/v1/bad.txt').put(Buffer.from('bad'), {
      contentType: 'text/plain',
    })
  );
});

test('App releases Firestore manifest allows active reads and denies client writes', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'app_releases', 'vendor_android_current'), {
      id: 'android_v1_1.0.0',
      versionName: '1.0.0',
      versionCode: 1,
      active: true,
    });
    await setDoc(doc(db, 'app_releases', 'android_v0_draft'), {
      id: 'android_v0_draft',
      versionName: '0.9.0',
      versionCode: 0,
      active: false,
    });
  });

  const dbAnon = testEnv.unauthenticatedContext().firestore();
  const dbVendor = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).firestore();

  await assertSucceeds(getDoc(doc(dbAnon, 'app_releases', 'vendor_android_current')));
  await assertFails(getDoc(doc(dbVendor, 'app_releases', 'android_v0_draft')));
  await assertSucceeds(getDoc(doc(dbAdmin, 'app_releases', 'android_v0_draft')));
  await assertFails(
    setDoc(doc(dbVendor, 'app_releases', 'vendor_android_current'), {
      versionCode: 99,
      active: true,
    })
  );
});

test('Agents collection is strictly admin-only for reads and writes', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'agents', 'agent-1'), {
      id: 'agent-1',
      name: 'Field Agent One',
      email: 'agent1@biocart.in',
      phone: '9876543210',
      status: 'active',
      permissions: ['view_vendors'],
    });
  });

  const dbAnon = testEnv.unauthenticatedContext().firestore();
  const dbCust = testEnv.authenticatedContext('cust1', { email_verified: true }).firestore();
  const dbVendor = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).firestore();

  await assertFails(getDoc(doc(dbAnon, 'agents', 'agent-1')));
  await assertFails(getDoc(doc(dbCust, 'agents', 'agent-1')));
  await assertFails(getDocs(collection(dbCust, 'agents')));
  await assertFails(getDoc(doc(dbVendor, 'agents', 'agent-1')));
  await assertFails(
    setDoc(doc(dbVendor, 'agents', 'agent-2'), {
      id: 'agent-2',
      name: 'Rogue Agent',
      status: 'active',
    })
  );

  await assertSucceeds(getDoc(doc(dbAdmin, 'agents', 'agent-1')));
  await assertSucceeds(getDocs(collection(dbAdmin, 'agents')));
  await assertSucceeds(
    setDoc(doc(dbAdmin, 'agents', 'agent-2'), {
      id: 'agent-2',
      name: 'Field Agent Two',
      status: 'active',
    })
  );
});

test('Refunds allow customer, matching vendor (uid or separate storeId), and admin while isolating others', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Vendor whose store doc ID ('store_green_sep') differs from Firebase Auth UID ('vendorSepUid')
    await setDoc(doc(db, 'users', 'vendorSepUid'), {
      uid: 'vendorSepUid',
      email: 'sep@biocart.in',
      name: 'Separate Store Owner',
      role: 'vendor',
      status: 'active',
      vendorId: 'store_green_sep',
    });
    await setDoc(doc(db, 'vendors', 'store_green_sep'), {
      id: 'store_green_sep',
      ownerUid: 'vendorSepUid',
      storeName: 'Green Separate Store',
      status: 'active',
    });
    // Spoofed user claiming vendorId: 'store_green_sep' without owning vendors/store_green_sep
    await setDoc(doc(db, 'users', 'spoofVendorUid'), {
      uid: 'spoofVendorUid',
      email: 'spoof@biocart.in',
      name: 'Spoofer',
      role: 'vendor',
      status: 'active',
      vendorId: 'store_green_sep',
    });
    // Customer 2 (unrelated)
    await setDoc(doc(db, 'users', 'cust2'), {
      uid: 'cust2',
      email: 'cust2@biocart.in',
      name: 'Customer Two',
      role: 'customer',
      status: 'active',
    });

    // Refund for canonical uid-based vendorA
    await setDoc(doc(db, 'refunds', 'RF_UID_1'), {
      refundId: 'RF_UID_1',
      orderId: 'ORD-1',
      userId: 'cust1',
      vendorIds: ['vendorA'],
      amountPaise: 12000,
      status: 'processing',
    });
    // Refund for separate-ID store ('store_green_sep') and official store ('biocart')
    await setDoc(doc(db, 'refunds', 'RF_SEP_1'), {
      refundId: 'RF_SEP_1',
      orderId: 'ORD-2',
      userId: 'cust1',
      vendorIds: ['store_green_sep', 'biocart'],
      amountPaise: 25000,
      status: 'success',
    });
  });

  const dbAnon = testEnv.unauthenticatedContext().firestore();
  const dbCust1 = testEnv.authenticatedContext('cust1', { email_verified: true }).firestore();
  const dbCust2 = testEnv.authenticatedContext('cust2', { email_verified: true }).firestore();
  const dbVendorA = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbVendorB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();
  const dbVendorSep = testEnv.authenticatedContext('vendorSepUid', { email_verified: true }).firestore();
  const dbSpoof = testEnv.authenticatedContext('spoofVendorUid', { email_verified: true }).firestore();
  const dbAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).firestore();

  // Unauthenticated and unrelated customer denied
  await assertFails(getDoc(doc(dbAnon, 'refunds', 'RF_SEP_1')));
  await assertFails(getDoc(doc(dbCust2, 'refunds', 'RF_SEP_1')));

  // Customer 1 can get and list their own refunds
  await assertSucceeds(getDoc(doc(dbCust1, 'refunds', 'RF_UID_1')));
  await assertSucceeds(getDoc(doc(dbCust1, 'refunds', 'RF_SEP_1')));
  await assertSucceeds(getDocs(query(collection(dbCust1, 'refunds'), where('userId', '==', 'cust1'))));

  // Canonical UID vendorA can read/query RF_UID_1, denied RF_SEP_1
  await assertSucceeds(getDoc(doc(dbVendorA, 'refunds', 'RF_UID_1')));
  await assertSucceeds(getDocs(query(collection(dbVendorA, 'refunds'), where('vendorIds', 'array-contains', 'vendorA'))));
  await assertFails(getDoc(doc(dbVendorA, 'refunds', 'RF_SEP_1')));

  // Separate store vendor (vendorId != uid) can read/query RF_SEP_1, denied RF_UID_1
  await assertSucceeds(getDoc(doc(dbVendorSep, 'refunds', 'RF_SEP_1')));
  await assertSucceeds(
    getDocs(query(collection(dbVendorSep, 'refunds'), where('vendorIds', 'array-contains', 'store_green_sep')))
  );
  await assertFails(getDoc(doc(dbVendorSep, 'refunds', 'RF_UID_1')));

  // Other vendor and spoofing vendor are strictly isolated
  await assertFails(getDoc(doc(dbVendorB, 'refunds', 'RF_SEP_1')));
  await assertFails(
    getDocs(query(collection(dbVendorB, 'refunds'), where('vendorIds', 'array-contains', 'store_green_sep')))
  );
  await assertFails(getDoc(doc(dbSpoof, 'refunds', 'RF_SEP_1')));
  await assertFails(
    getDocs(query(collection(dbSpoof, 'refunds'), where('vendorIds', 'array-contains', 'store_green_sep')))
  );

  // Admin can read and list all refunds; nobody can write refunds from client
  await assertSucceeds(getDoc(doc(dbAdmin, 'refunds', 'RF_SEP_1')));
  await assertSucceeds(getDocs(collection(dbAdmin, 'refunds')));
  await assertFails(setDoc(doc(dbAdmin, 'refunds', 'RF_FAKE'), { userId: 'cust1', vendorIds: ['vendorA'] }));
  await assertFails(updateDoc(doc(dbVendorSep, 'refunds', 'RF_SEP_1'), { status: 'success' }));
});

test('Assignments, coupons, and counters enforce least-privilege read isolation', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'vendor_product_assignments', 'vendorA_prodA1'), {
      id: 'vendorA_prodA1',
      vendorId: 'vendorA',
      productId: 'prodA1',
      assignedByEmail: 'admin@biocart.in',
      status: 'active',
    });
    await setDoc(doc(db, 'coupons', 'SAVE10A'), {
      id: 'SAVE10A',
      code: 'SAVE10A',
      creatorVendorId: 'vendorA',
      creatorRole: 'vendor',
      discountType: 'percentage',
      discountValue: 10,
      usageLimit: 100,
      usedCount: 0,
      status: 'active',
    });
    await setDoc(doc(db, 'coupons', 'ADMIN20'), {
      id: 'ADMIN20',
      code: 'ADMIN20',
      creatorRole: 'admin',
      discountType: 'percentage',
      discountValue: 20,
      usageLimit: 100,
      usedCount: 0,
      status: 'active',
    });
    await setDoc(doc(db, 'counters', 'customers'), { currentSerial: 42 });
  });

  const dbAnon = testEnv.unauthenticatedContext().firestore();
  const dbCust = testEnv.authenticatedContext('cust1', { email_verified: true }).firestore();
  const dbVendorA = testEnv.authenticatedContext('vendorA', { email_verified: true }).firestore();
  const dbVendorB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();
  const dbAdmin = testEnv.authenticatedContext('admin1', { email_verified: true }).firestore();

  // vendor_product_assignments: private to admin and assigned vendor
  await assertFails(getDoc(doc(dbAnon, 'vendor_product_assignments', 'vendorA_prodA1')));
  await assertFails(getDoc(doc(dbCust, 'vendor_product_assignments', 'vendorA_prodA1')));
  await assertFails(getDoc(doc(dbVendorB, 'vendor_product_assignments', 'vendorA_prodA1')));
  await assertSucceeds(getDoc(doc(dbVendorA, 'vendor_product_assignments', 'vendorA_prodA1')));
  await assertSucceeds(getDoc(doc(dbAdmin, 'vendor_product_assignments', 'vendorA_prodA1')));

  // coupons: customer can get by code, cannot list all; vendor can list own & admin coupons, not vendorB's
  await assertSucceeds(getDoc(doc(dbCust, 'coupons', 'SAVE10A')));
  await assertFails(getDocs(collection(dbCust, 'coupons')));
  await assertSucceeds(getDocs(query(collection(dbVendorA, 'coupons'), where('creatorVendorId', '==', 'vendorA'))));
  await assertSucceeds(getDocs(query(collection(dbVendorA, 'coupons'), where('creatorRole', '==', 'admin'))));
  await assertFails(getDocs(query(collection(dbVendorB, 'coupons'), where('creatorVendorId', '==', 'vendorA'))));
  await assertSucceeds(getDocs(collection(dbAdmin, 'coupons')));

  // counters: admin-only read, no client writes
  await assertFails(getDoc(doc(dbCust, 'counters', 'customers')));
  await assertFails(getDoc(doc(dbVendorA, 'counters', 'customers')));
  await assertSucceeds(getDoc(doc(dbAdmin, 'counters', 'customers')));
  await assertFails(setDoc(doc(dbAdmin, 'counters', 'customers'), { currentSerial: 99 }));
});

test('Pending vendor can upload private KYC documents in Storage but cannot create catalog submissions, publish, or write products/vendor_products', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'vendorPending'), {
      uid: 'vendorPending',
      email: 'pending@biocart.in',
      name: 'Pending Seller',
      role: 'vendor',
      status: 'active',
      vendorId: 'vendorPending',
    });
    await setDoc(doc(db, 'vendors', 'vendorPending'), {
      id: 'vendorPending',
      ownerUid: 'vendorPending',
      storeName: 'Pending Farm',
      status: 'pending',
    });
  });

  const dbPending = testEnv.authenticatedContext('vendorPending', { email_verified: true }).firestore();
  const dbCust = testEnv.authenticatedContext('cust1', { email_verified: true }).firestore();
  const dbVendorB = testEnv.authenticatedContext('vendorB', { email_verified: true }).firestore();
  const stPending = testEnv.authenticatedContext('vendorPending', { email_verified: true }).storage();
  const stOther = testEnv.authenticatedContext('vendorB', { email_verified: true }).storage();
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // Pending vendor CAN read own vendor profile & upload/read own KYC documents
  await assertSucceeds(getDoc(doc(dbPending, 'vendors', 'vendorPending')));
  await assertSucceeds(
    stPending.ref('kyc/vendorPending/msme.png').put(pngBytes, { contentType: 'image/png' })
  );
  await assertSucceeds(stPending.ref('kyc/vendorPending/msme.png').getMetadata());

  // Cross-vendor KYC access denied
  await assertFails(stOther.ref('kyc/vendorPending/msme.png').getMetadata());

  // Pending vendor CANNOT create products, inventory, or upload catalog/product assets
  await assertFails(
    setDoc(doc(dbPending, 'products', 'pending_illegal_1'), {
      name: 'Pending Seller Blocked Product',
      category: 'Seeds',
      price: 100,
      mrp: 120,
      sku: 'P1',
      vendorId: 'vendorPending',
      approvalStatus: 'pending',
      active: false,
      shopVisible: false,
      homepageVisible: false,
    })
  );
  await assertFails(
    setDoc(doc(dbPending, 'inventory', 'pending_illegal_1'), {
      productId: 'pending_illegal_1',
      vendorId: 'vendorPending',
      quantity: 10,
      reservedQuantity: 0,
    })
  );
  await assertFails(
    stPending.ref('vendor_catalog_submissions/vendorPending/b1/s1/draft.png').put(pngBytes, { contentType: 'image/png' })
  );
  await assertFails(
    stPending.ref('vendor_products/vendorPending/p1/live.png').put(pngBytes, { contentType: 'image/png' })
  );
  await assertFails(
    stPending.ref('products/vendorPending/p1/live.png').put(pngBytes, { contentType: 'image/png' })
  );

  // Pending vendor CANNOT self-approve or escalate status, and customers CANNOT create vendor accounts in Firestore
  await assertFails(
    updateDoc(doc(dbPending, 'vendors', 'vendorPending'), { status: 'active' })
  );
  await assertFails(
    setDoc(doc(dbCust, 'users', 'cust1'), { uid: 'cust1', email: 'cust@biocart.in', name: 'Hacked', role: 'admin', status: 'active' })
  );
  await assertFails(
    setDoc(doc(dbCust, 'vendors', 'cust1'), { id: 'cust1', ownerUid: 'cust1', status: 'active' })
  );
  // Suspended/other vendor isolation checks
  await assertFails(getDoc(doc(dbPending, 'vendors', 'vendorA')));
  await assertFails(updateDoc(doc(dbVendorB, 'vendors', 'vendorPending'), { storeName: 'Hijacked' }));
});
