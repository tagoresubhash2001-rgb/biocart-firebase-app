// Who can read and change products, pages, profiles, the audit log and contact messages.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, limit } = require('firebase/firestore');

let env;
const as = (uid, verified = true) => env.authenticatedContext(uid, { email: `${uid}@test.in`, email_verified: verified }).firestore();
const visitor = () => env.unauthenticatedContext().firestore();
const user = (uid, role, extra = {}) => ({ uid, email: `${uid}@test.in`, name: uid, role, status: 'active', ...extra });

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'bio-cart-rules-test',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(() => env.cleanup());
test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (p, d) => setDoc(doc(db, p), d);
    await put('users/owner', user('owner', 'super_admin'));
    await put('users/admin2', user('admin2', 'admin'));
    await put('users/cust', user('cust', 'customer'));
    await put('users/seller', user('seller', 'vendor', { vendorId: 'seller' }));
    await put('vendors/seller', { id: 'seller', ownerUid: 'seller', status: 'active' });
    await put('users/writer', user('writer', 'staff', { staffRoleId: 'content' }));
    await put('staff_roles/content', { active: true, permissions: { content: 'edit' } });
    await put('products/live', { id: 'live', sku: 'S1', vendorId: 'seller', active: true, approvalStatus: 'approved' });
    await put('products/waiting', { id: 'waiting', sku: 'S2', vendorId: 'seller', active: false, approvalStatus: 'pending' });
    await put('products/other', { id: 'other', sku: 'S3', vendorId: 'someone', active: false, approvalStatus: 'pending' });
    await put('pages/guide', { slug: 'guide', status: 'published', sections: [] });
    await put('pages/secret', { slug: 'secret', status: 'draft', sections: [] });
    await put('pages/home', { sections: [] }); // saved before pages had a status
    await put('page_drafts/home', { sections: [] });
    await put('audit_logs/l1', { action: 'x', actorId: 'owner' });
  });
});

test('Shoppers read products on sale only', async () => {
  const db = visitor();
  await assertSucceeds(getDocs(query(collection(db, 'products'), where('active', '==', true))));
  await assertSucceeds(getDocs(query(collection(db, 'products'), where('sku', '==', 'S1'), where('active', '==', true), limit(1))));
  await assertSucceeds(getDoc(doc(db, 'products/live')));
  await assertSucceeds(getDoc(doc(db, 'products/gone')));
  await assertFails(getDoc(doc(db, 'products/waiting')));
  await assertFails(getDocs(collection(db, 'products')));
  await assertFails(getDocs(collection(as('cust'), 'products')));
});

test('Sellers read their own waiting products; admin and staff read all', async () => {
  const db = as('seller', false);
  await assertSucceeds(getDocs(query(collection(db, 'products'), where('vendorId', '==', 'seller'))));
  await assertSucceeds(getDoc(doc(db, 'products/waiting')));
  await assertFails(getDoc(doc(db, 'products/other')));
  await assertSucceeds(getDocs(collection(as('owner'), 'products')));
  await assertSucceeds(getDocs(collection(as('writer'), 'products')));
});

test('A page that is off the site, and drafts, are for admin and content staff', async () => {
  const db = visitor();
  await assertSucceeds(getDoc(doc(db, 'pages/guide')));
  await assertSucceeds(getDoc(doc(db, 'pages/home')));
  await assertSucceeds(getDoc(doc(db, 'pages/about-us')));
  await assertSucceeds(getDocs(query(collection(db, 'pages'), where('slug', '==', 'guide'), where('status', '==', 'published'), limit(1))));
  await assertFails(getDoc(doc(db, 'pages/secret')));
  await assertFails(getDocs(collection(db, 'pages')));
  await assertFails(getDoc(doc(db, 'page_drafts/home')));
  await assertFails(setDoc(doc(as('cust'), 'page_drafts/home'), { sections: [] }));
  await assertSucceeds(getDocs(collection(as('writer'), 'pages')));
  await assertSucceeds(getDocs(collection(as('writer'), 'page_drafts')));
  await assertSucceeds(setDoc(doc(as('writer'), 'page_drafts/guide'), { sections: [] }));
  await assertSucceeds(deleteDoc(doc(as('writer'), 'page_drafts/home')));
});

test('An admin cannot change or delete the owner or another admin', async () => {
  const db = as('admin2');
  await assertFails(deleteDoc(doc(db, 'users/owner')));
  await assertFails(updateDoc(doc(db, 'users/owner'), { status: 'suspended' }));
  await assertSucceeds(updateDoc(doc(db, 'users/cust'), { status: 'suspended' }));
  await assertSucceeds(updateDoc(doc(db, 'users/admin2'), { name: 'New name' }));
  await assertFails(updateDoc(doc(db, 'users/cust'), { role: 'admin' }));
  await assertFails(deleteDoc(doc(as('owner'), 'users/owner')));
  await assertSucceeds(deleteDoc(doc(as('owner'), 'users/admin2')));
});

test('The audit log can only grow', async () => {
  const db = as('owner');
  await assertSucceeds(getDocs(collection(db, 'audit_logs')));
  await assertSucceeds(setDoc(doc(db, 'audit_logs/l2'), { action: 'y', actorId: 'owner' }));
  await assertFails(setDoc(doc(db, 'audit_logs/l3'), { action: 'y', actorId: 'someone' }));
  await assertFails(updateDoc(doc(db, 'audit_logs/l1'), { action: 'z' }));
  await assertFails(deleteDoc(doc(db, 'audit_logs/l1')));
});

test('Contact messages: own fields and sensible sizes only; nobody writes analytics', async () => {
  const db = visitor();
  const msg = { id: 'm1', name: 'A', email: 'a@test.in', phone: '', message: 'Hello', type: 'general', status: 'unread', createdAt: '2026-12-27' };
  await assertSucceeds(setDoc(doc(db, 'contact_messages/m1'), msg));
  await assertFails(setDoc(doc(db, 'contact_messages/m2'), { ...msg, id: 'm2', message: 'x'.repeat(5001) }));
  await assertFails(setDoc(doc(db, 'contact_messages/m3'), { ...msg, id: 'm3', isAdmin: true }));
  await assertFails(setDoc(doc(db, 'contact_messages/m4'), { ...msg, id: 'm4', status: 'read' }));
  await assertFails(setDoc(doc(db, 'analytics/a1'), { any: 1 }));
});
