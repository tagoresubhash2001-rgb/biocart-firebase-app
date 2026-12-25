// Staff roles, staff logins, per-feature access on the callables, and attendance.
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

const fn = require(path.join(__dirname, '..', 'lib', 'index.js'));
const { cleanPermissions } = require(path.join(__dirname, '..', 'lib', 'staffPermissions.js'));
const { store, users } = fake;
const authMock = fake.authMod.getAuth();
const revoked = [];
authMock.revokeRefreshTokens = async (uid) => { revoked.push(uid); };
authMock.deleteUser = async (uid) => { users.delete(uid); };
const createUser = authMock.createUser.bind(authMock);
authMock.createUser = async (u) => {
  if ([...users.values()].some((x) => x.email === u.email)) throw Object.assign(new Error('exists'), { code: 'auth/email-already-exists' });
  return createUser(u);
};

const call = (name, auth, data = {}) => fn[name].run({ auth, data, rawRequest: { ip: '127.0.0.1' } });
const as = (uid, email = `${uid}@biocart.test`) => ({ uid, token: { email, email_verified: true } });
const denied = (p) => assert.rejects(p, (e) => e.code === 'permission-denied');
const code = (c) => (e) => e.code === c;
const owner = as('owner');

async function setup(permissions) {
  store.clear(); users.clear(); revoked.length = 0;
  store.set('users/owner', { role: 'super_admin', status: 'active' });
  store.set('users/admin2', { role: 'admin', status: 'active' });
  store.set('users/cust', { role: 'customer', status: 'active' });
  store.set('products/p1', { vendorId: 'v1', name: 'Neem cake', price: 100 });
  store.set('inventory/p1', { availableQuantity: 5, quantity: 5, reservedQuantity: 0 });
  const { roleId } = await call('manageStaff', owner, { action: 'save_role', name: 'Test role', permissions });
  const s = await call('manageStaff', owner, { action: 'create_staff', name: 'Ravi', email: 'Ravi@Shop.test', phone: '98765 00001', roleId });
  return { roleId, staff: as(s.uid, s.email), created: s };
}

test('Only the owner manages staff: other admins, staff, vendors and customers are refused', async () => {
  const { staff, roleId } = await setup({ orders: 'full', vendors: 'edit', finance: 'edit' });
  for (const who of [as('admin2'), as('cust'), staff]) {
    await denied(call('manageStaff', who, { action: 'save_role', name: 'Mine', permissions: { finance: 'edit' } }));
    await denied(call('manageStaff', who, { action: 'update_staff', uid: staff.uid, roleId }));
  }
  await assert.rejects(call('manageStaff', undefined, { action: 'save_role', name: 'x' }), code('unauthenticated'));
});

test('A new role keeps only known features and levels', async () => {
  assert.deepEqual(cleanPermissions({ orders: 'view', customers: 'full', inventory: 'edit', settings: 'full', blogs: 'off', products: 'root' }), { orders: 'view', inventory: 'edit' });
  const { roleId } = await setup({ orders: 'edit', coupons: 'view', settings: 'full' });
  assert.deepEqual(store.get(`staff_roles/${roleId}`).permissions, { orders: 'edit', coupons: 'view' });
  await assert.rejects(call('manageStaff', owner, { action: 'save_role', name: 'test ROLE', permissions: {} }), code('already-exists'));
});

test('Creating staff makes a working login with a one-time password and a staff profile', async () => {
  const { created, roleId } = await setup({ orders: 'view' });
  assert.match(created.password, /^Bio-[a-z]{5}-\d{5}$/);
  const login = users.get(created.uid);
  assert.equal(login.password, created.password);
  assert.equal(login.emailVerified, true);
  const p = store.get(`users/${created.uid}`);
  assert.deepEqual([p.role, p.staffRoleId, p.status, p.mustChangePassword, p.phone, p.email], ['staff', roleId, 'active', true, '9876500001', 'ravi@shop.test']);
  assert.ok(![...store.entries()].some(([k, v]) => JSON.stringify(v).includes(created.password)), 'password must not be stored');
  const again = (extra) => call('manageStaff', owner, { action: 'create_staff', name: 'Other', email: 'other@shop.test', roleId, ...extra });
  await assert.rejects(again({ email: 'ravi@shop.test' }), code('already-exists'));
  await assert.rejects(again({ email: 'sinfoxmedia@gmail.com' }), code('invalid-argument'));
  await assert.rejects(again({ password: 'short1' }), code('invalid-argument'));
  await assert.rejects(again({ roleId: 'gone' }), code('not-found'));
});

test('manageStaff can never touch a customer, vendor or admin login', async () => {
  const { roleId } = await setup({});
  for (const uid of ['cust', 'owner', 'admin2']) {
    await assert.rejects(call('manageStaff', owner, { action: 'reset_password', uid }), code('not-found'));
    await assert.rejects(call('manageStaff', owner, { action: 'update_staff', uid, roleId, status: 'suspended' }), code('not-found'));
  }
});

test('Each callable follows the role: off, view, edit and full', async () => {
  const { staff, roleId } = await setup({ inventory: 'view' });
  const set = (permissions, active = true) => call('manageStaff', owner, { action: 'save_role', roleId, name: 'Test role', permissions, active });
  const stock = () => call('setProductStock', staff, { productId: 'p1', stockOnHand: 9 });
  await denied(stock());
  await set({ inventory: 'edit' });
  await stock();
  assert.equal(store.get('inventory/p1').availableQuantity, 9);
  await set({ inventory: 'edit' }, false); // whole role switched off
  await denied(stock());

  // Refund and cancel need 'full'; the wrong level is refused before anything is read or changed.
  const refund = () => call('processOrderRefund', staff, { orderId: '', reason: '' });
  await set({ orders: 'edit' });
  await denied(refund());
  await denied(call('updateOrderStatus', staff, { orderId: 'o1', newStatus: 'cancelled' }));
  await denied(call('markCodRemitted', staff, { orderId: 'o1', reference: 'x' }));
  await set({ orders: 'full' });
  await assert.rejects(refund(), code('invalid-argument')); // allowed through to validation

  await set({ finance: 'view' });
  await denied(call('markSettlementPaid', staff, {}));
  await denied(call('triggerManualSettlement', staff, {}));
  await set({ approvals: 'view', vendors: 'view' });
  await denied(call('reviewVendorCatalogProduct', staff, {}));
  await denied(call('approveVendorStore', staff, { vendorId: 'v1' }));
  await denied(call('createVendorAccount', staff, { businessName: 'X', email: 'x@x.test' }));
});

test('Commission stays with the owner when staff approve or create a vendor', async () => {
  const { staff } = await setup({ vendors: 'edit' });
  store.set('vendors/v1', { ownerUid: 'v1', storeName: 'Farm', status: 'pending', commissionRate: 15 });
  const res = await call('approveVendorStore', staff, { vendorId: 'v1', action: 'approve', commissionRate: 0 });
  assert.equal(res.commissionRate, 15);

  const made = await call('createVendorAccount', staff, {
    businessName: 'New Farm', email: 'new@farm.test', commissionRate: 0, settlement: { accountNumber: '123456789', ifscCode: 'HDFC0000001' },
  });
  assert.equal(store.get(`vendors/${made.uid}`).commissionRate, 20);
  assert.equal(store.get(`vendors/${made.uid}/private/settlement`).accountNumber, undefined);
});

test('Order status: staff need edit to move an order and full to reject (which refunds)', async () => {
  const { staff, roleId } = await setup({ orders: 'view' });
  store.set('orders/o1', { status: 'confirmed', userId: 'cust' });
  store.set('orders/o1/vendor_orders/v1', { status: 'new', vendorId: 'v1' });
  const move = (newStatus) => call('updateVendorOrderStatus', staff, { orderId: 'o1', vendorId: 'v1', newStatus, rejectionReason: 'no stock' });
  await denied(move('accepted'));
  await call('manageStaff', owner, { action: 'save_role', roleId, name: 'Test role', permissions: { orders: 'edit' } });
  await move('accepted');
  assert.equal(store.get('orders/o1/vendor_orders/v1').status, 'accepted');
  await denied(move('rejected'));
  await denied(call('cancelOrder', staff, { orderId: 'o1' }));
});

test('Owner-only actions stay closed even to a role with everything on', async () => {
  const all = { orders: 'full', shipments: 'full', products: 'full', inventory: 'edit', approvals: 'edit', categories: 'full', coupons: 'full', promotions: 'full', content: 'full', blogs: 'full', reviews: 'full', vendors: 'edit', customers: 'view', messages: 'full', finance: 'edit' };
  const { staff } = await setup(all);
  store.set('vendors/v1', { storeName: 'V', status: 'active' });
  for (const name of ['updateFinancialPolicy', 'updateVendorCommercials', 'updateVendorEmail', 'reconcileVendorAccount', 'registerEkartWebhook', 'publishVendorAppRelease', 'toggleVendorAppRelease', 'provisionBioCartOwner']) {
    await assert.rejects(call(name, staff, { vendorId: 'v1' }), (e) => ['permission-denied', 'failed-precondition'].includes(e.code), name);
  }
  await assert.rejects(call('registerVendorStore', staff, {}), code('failed-precondition'));
  await assert.rejects(call('submitVendorApplication', staff, {}), code('failed-precondition'));
});

test('Switching a staff login off stops access at once; a role in use cannot be deleted', async () => {
  const { staff, roleId } = await setup({ inventory: 'edit' });
  await assert.rejects(call('manageStaff', owner, { action: 'delete_role', roleId }), code('failed-precondition'));
  await call('manageStaff', owner, { action: 'update_staff', uid: staff.uid, status: 'suspended' });
  assert.equal(users.get(staff.uid).disabled, true);
  assert.deepEqual(revoked, [staff.uid]);
  await denied(call('setProductStock', staff, { productId: 'p1', stockOnHand: 1 }));
  await denied(call('staffAttendance', staff, { action: 'check_in' }));
  await call('manageStaff', owner, { action: 'update_staff', uid: staff.uid, status: 'active' });
  assert.equal(users.get(staff.uid).disabled, false);
  await call('setProductStock', staff, { productId: 'p1', stockOnHand: 1 });
});

test('Attendance: check in, check out, come back, and a shift that runs past midnight', async () => {
  const { staff } = await setup({});
  const realNow = Date.now;
  const at = (iso) => { Date.now = () => Date.parse(iso); };
  try {
    at('2026-12-28T03:30:00Z'); // 9:00 AM IST
    await assert.rejects(call('staffAttendance', staff, { action: 'check_out' }), code('failed-precondition'));
    await call('staffAttendance', staff, { action: 'check_in' });
    assert.equal((await call('staffAttendance', staff, { action: 'check_in' })).unchanged, true);
    at('2026-12-28T07:30:00Z');
    assert.equal((await call('staffAttendance', staff, { action: 'check_out' })).minutes, 240);
    at('2026-12-28T08:30:00Z');
    await call('staffAttendance', staff, { action: 'check_in' });
    at('2026-12-28T12:30:00Z');
    assert.equal((await call('staffAttendance', staff, { action: 'check_out' })).minutes, 480);
    const day = store.get(`staff_attendance/2026-12-28_${staff.uid}`);
    assert.deepEqual([day.name, day.roleName, day.sessions.length], ['Ravi', 'Test role', 2]);

    at('2026-12-28T16:30:00Z'); // 10 PM IST
    await call('staffAttendance', staff, { action: 'check_in' });
    at('2026-12-28T20:30:00Z'); // 2 AM IST next day
    assert.equal((await call('staffAttendance', staff, { action: 'check_out' })).minutes, 720);
    assert.equal(store.has(`staff_attendance/2026-12-29_${staff.uid}`), false);
  } finally { Date.now = realNow; }
  await denied(call('staffAttendance', as('cust'), { action: 'check_in' }));
});
