// Staff roles in firestore.rules and storage.rules: what a role has on works, everything else is refused.
// Run inside the emulators: firebase emulators:exec --only firestore,storage "node --test tests/security/staff-rules.test.cjs"
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, getDocs } = require('firebase/firestore');
const { ref, uploadBytes, getBytes } = require('firebase/storage');

const ROOT = path.join(__dirname, '..', '..');
let env;
let db; // the staff member's Firestore
let files; // and Storage
const PNG = [new Uint8Array([1, 2, 3]), { contentType: 'image/png' }];

const role = (permissions, active = true) => env.withSecurityRulesDisabled((c) =>
  setDoc(doc(c.firestore(), 'staff_roles/r1'), { id: 'r1', name: 'R', active, permissions }));

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'bio-cart-rules-test',
    firestore: { rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
    storage: { rules: fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8'), host: '127.0.0.1', port: 9199 },
  });
});
test.after(async () => { await env?.cleanup(); });

test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    const seed = {
      'users/owner': { uid: 'owner', email: 'o@x.test', name: 'Owner', role: 'super_admin', status: 'active' },
      'users/staff1': { uid: 'staff1', email: 's@x.test', name: 'Staff', role: 'staff', status: 'active', staffRoleId: 'r1' },
      'users/staff2': { uid: 'staff2', email: 's2@x.test', name: 'Staff 2', role: 'staff', status: 'active', staffRoleId: 'r2' },
      'users/cust': { uid: 'cust', email: 'c@x.test', name: 'Cust', role: 'customer', status: 'active' },
      'users/v1': { uid: 'v1', email: 'v@x.test', name: 'Vendor', role: 'vendor', status: 'active', vendorId: 'v1' },
      'staff_roles/r2': { id: 'r2', name: 'Other', active: true, permissions: {} },
      'vendors/v1': { id: 'v1', ownerUid: 'v1', storeName: 'Farm', status: 'active', phone: '1', commissionRate: 20 },
      'vendors/v1/private/settlement': { accountNumber: '123' },
      'orders/o1': { userId: 'cust', status: 'confirmed' },
      'orders/o1/vendor_orders/v1': { vendorId: 'v1', userId: 'cust', status: 'new' },
      'products/p1': { id: 'p1', name: 'P', vendorId: 'v1', approvalStatus: 'approved', active: true, price: 10 },
      'categories/c1': { name: 'Seeds' },
      'coupons/k1': { code: 'A', discountType: 'fixed', discountValue: 1, usageLimit: 1, usedCount: 0, creatorRole: 'admin' },
      'reviews/rv1': { status: 'hidden', userId: 'cust', rating: 1 },
      'contact_messages/m1': { status: 'unread' },
      'shipments/s1': { vendorId: 'v1', userId: 'cust' },
      'financial_ledger/l1': { vendorId: 'v1', amountPaise: 1 },
      'vendor_catalog_submissions/sub1': { vendorId: 'v1', authenticatedUserId: 'v1', status: 'PENDING_REVIEW' },
      'settings/payments': { key: 'secret' },
      'audit_logs/a1': { action: 'x' },
      'staff_attendance/2026-12-28_staff1': { uid: 'staff1', date: '2026-12-28' },
      'staff_attendance/2026-12-28_staff2': { uid: 'staff2', date: '2026-12-28' },
    };
    for (const [p, data] of Object.entries(seed)) await setDoc(doc(d, p), data);
    await uploadBytes(ref(c.storage(), 'kyc/v1/pan.png'), ...PNG);
  });
  const ctx = env.authenticatedContext('staff1', { email: 's@x.test', email_verified: true });
  db = ctx.firestore();
  files = ctx.storage();
});

const get = (p) => getDoc(doc(db, p));
const list = (c) => getDocs(collection(db, c));
const all = (check, ops) => Promise.all(ops.map((o) => check(o)));

test('A role with nothing on reads no private data', async () => {
  await role({});
  await all(assertFails, ['orders', 'users', 'vendors', 'shipments', 'coupons', 'reviews', 'contact_messages', 'financial_ledger', 'vendor_wallets', 'vendor_settlements', 'vendor_catalog_submissions', 'audit_logs', 'staff_roles', 'staff_attendance', 'refunds'].map(list));
  await all(assertFails, [updateDoc(doc(db, 'products/p1'), { price: 1 }), setDoc(doc(db, 'categories/c2'), { name: 'x' })]);
});

test('Orders on: orders, seller parts and refunds are readable; direct writes are not', async () => {
  await role({ orders: 'full' });
  await all(assertSucceeds, [list('orders'), get('orders/o1'), list('orders/o1/vendor_orders'), getDocs(collectionGroup(db, 'vendor_orders')), list('refunds')]);
  await all(assertFails, [updateDoc(doc(db, 'orders/o1'), { status: 'x' }), deleteDoc(doc(db, 'orders/o1')), list('financial_ledger'), list('users'), list('shipments')]);
});

test('View, edit and full are different levels', async () => {
  const price = () => updateDoc(doc(db, 'products/p1'), { price: 12 });
  const drop = () => deleteDoc(doc(db, 'products/p1'));
  await role({ products: 'view' });
  await all(assertFails, [price(), drop()]);
  await role({ products: 'edit' });
  await assertSucceeds(price());
  await assertFails(updateDoc(doc(db, 'products/p1'), { commissionRateBps: 0 }));
  await assertSucceeds(setDoc(doc(db, 'products/p2'), { name: 'New', vendorId: 'biocart' }));
  await assertSucceeds(setDoc(doc(db, 'inventory/p2'), { vendorId: 'biocart', availableQuantity: 1, reservedQuantity: 0 }));
  await assertFails(drop());
  await role({ products: 'full' });
  await assertSucceeds(drop());
});

test('Each feature opens only its own collections', async () => {
  await role({ categories: 'edit' });
  await assertSucceeds(updateDoc(doc(db, 'categories/c1'), { name: 'Seeds 2' }));
  await all(assertFails, [deleteDoc(doc(db, 'categories/c1')), setDoc(doc(db, 'pages/home'), { a: 1 }), setDoc(doc(db, 'banners/b'), { a: 1 }), setDoc(doc(db, 'blogs/b'), { title: 'a', slug: 'a', content: 'a' })]);
  await role({ content: 'edit', blogs: 'edit', promotions: 'edit', coupons: 'edit', reviews: 'edit', messages: 'edit' });
  await all(assertSucceeds, [
    setDoc(doc(db, 'pages/home'), { a: 1 }), setDoc(doc(db, 'faqs/f'), { a: 1 }), setDoc(doc(db, 'banners/b'), { a: 1 }), setDoc(doc(db, 'promotion_ribbons/b'), { a: 1 }),
    setDoc(doc(db, 'blogs/b'), { title: 'a', slug: 'a', content: 'a' }), updateDoc(doc(db, 'coupons/k1'), { discountValue: 2 }),
    updateDoc(doc(db, 'reviews/rv1'), { status: 'published' }), updateDoc(doc(db, 'contact_messages/m1'), { status: 'read' }), list('coupons'), list('reviews'), list('contact_messages'),
  ]);
  await all(assertFails, ['coupons/k1', 'reviews/rv1', 'contact_messages/m1', 'banners/b', 'blogs/b', 'pages/home'].map((p) => deleteDoc(doc(db, p))));
  await role({ shipments: 'view', approvals: 'view', finance: 'view' });
  await all(assertSucceeds, ['shipments', 'vendor_catalog_submissions', 'vendor_applications', 'financial_ledger', 'vendor_wallets', 'vendor_settlements', 'company_wallet', 'vendors', 'orders'].map(list));
});

test('Vendors: staff edit store details, never commission, login email, owner or bank details', async () => {
  await role({ vendors: 'edit', finance: 'edit' });
  await assertSucceeds(list('vendors'));
  await assertSucceeds(updateDoc(doc(db, 'vendors/v1'), { phone: '2', status: 'suspended' }));
  await all(assertFails, [{ commissionRate: 0 }, { email: 'a@b.c' }, { ownerUid: 'staff1' }, { settlement: {} }].map((c) => updateDoc(doc(db, 'vendors/v1'), c)));
  await assertFails(get('vendors/v1/private/settlement'));
  await assertFails(setDoc(doc(db, 'vendors/new'), { storeName: 'x' }));
});

test('Customers: only customer profiles are listed', async () => {
  await role({ customers: 'view' });
  await assertSucceeds(getDocs(query(collection(db, 'users'), where('role', '==', 'customer'))));
  await assertFails(list('users'));
  await assertFails(getDocs(query(collection(db, 'users'), where('role', '==', 'super_admin'))));
  await assertFails(updateDoc(doc(db, 'users/cust'), { status: 'suspended' }));
});

test('Staff cannot raise their own access, whatever their role', async () => {
  await role({ orders: 'full', products: 'full', vendors: 'edit', finance: 'edit', customers: 'view' });
  await all(assertFails, [
    updateDoc(doc(db, 'users/staff1'), { role: 'super_admin' }), updateDoc(doc(db, 'users/staff1'), { staffRoleId: 'r2' }),
    updateDoc(doc(db, 'staff_roles/r1'), { permissions: {} }), setDoc(doc(db, 'staff_roles/x'), { a: 1 }),
    get('staff_roles/r2'), get('settings/payments'), setDoc(doc(db, 'settings/general'), { a: 1 }), list('audit_logs'), list('agents'),
  ]);
  await assertSucceeds(get('staff_roles/r1'));
  await assertSucceeds(updateDoc(doc(db, 'users/staff1'), { name: 'New name' }));
});

test('Even an admin browser cannot turn someone into staff or change a staff profile', async () => {
  await role({});
  const o = env.authenticatedContext('owner', { email: 'o@x.test', email_verified: true }).firestore();
  await assertFails(updateDoc(doc(o, 'users/cust'), { role: 'staff' }));
  await assertFails(updateDoc(doc(o, 'users/staff1'), { staffRoleId: 'r2' }));
  await assertSucceeds(updateDoc(doc(o, 'users/cust'), { status: 'suspended' }));
  await all(assertSucceeds, ['staff_roles', 'staff_attendance'].map((c) => getDocs(collection(o, c))));
  await assertFails(setDoc(doc(o, 'staff_attendance/x'), { uid: 'staff1' }));
});

test('Attendance: own records only, never written from the browser', async () => {
  await role({});
  await assertSucceeds(getDocs(query(collection(db, 'staff_attendance'), where('uid', '==', 'staff1'))));
  await assertFails(get('staff_attendance/2026-12-28_staff2'));
  await assertFails(updateDoc(doc(db, 'staff_attendance/2026-12-28_staff1'), { minutes: 999 }));
});

test('Activity log: staff can add entries under their own login only', async () => {
  await role({});
  await assertSucceeds(setDoc(doc(db, 'audit_logs/n1'), { actorId: 'staff1', action: 'x' }));
  await assertFails(setDoc(doc(db, 'audit_logs/n2'), { actorId: 'owner', action: 'x' }));
  await assertFails(updateDoc(doc(db, 'audit_logs/n1'), { action: 'y' }));
});

test('A switched-off role or login loses access at once', async () => {
  await role({ orders: 'full' }, false);
  await assertFails(list('orders'));
  await role({ orders: 'full' });
  await assertSucceeds(list('orders'));
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'users/staff1'), { status: 'suspended' }));
  await assertFails(list('orders'));
  await assertFails(setDoc(doc(db, 'audit_logs/n3'), { actorId: 'staff1' }));
});

test('Storage: uploads follow the role, and identity papers need vendor edit', async () => {
  const up = (p) => uploadBytes(ref(files, p), ...PNG);
  await role({ products: 'view', vendors: 'view' });
  await assertFails(up('products/a.png'));
  await assertFails(getBytes(ref(files, 'kyc/v1/pan.png')));
  await role({ products: 'edit', vendors: 'edit' });
  await assertSucceeds(up('products/a.png'));
  await assertSucceeds(up('vendor_products/v1/a.png'));
  await assertSucceeds(up('vendors/v1/logo.png'));
  await assertSucceeds(getBytes(ref(files, 'kyc/v1/pan.png')));
  await assertFails(up('banners/a.png'));
  await assertFails(up('app_releases/a.apk'));
  // vendors still upload to their own folder
  const v = env.authenticatedContext('v1', { email: 'v@x.test', email_verified: true }).storage();
  await assertSucceeds(uploadBytes(ref(v, 'vendor_products/v1/b.png'), ...PNG));
  await assertSucceeds(uploadBytes(ref(v, 'vendors/v1/logo.png'), ...PNG));
});
