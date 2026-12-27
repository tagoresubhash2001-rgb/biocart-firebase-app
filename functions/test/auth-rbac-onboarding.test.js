// Comprehensive Auth, Vendor Onboarding, Pending Vendor Isolation & RBAC Lifecycle Tests
const Module = require('module');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const fake = require('../../tests/backend/fakeAdmin.cjs');

global.__pushes = [];
const messagingMock = {
  getMessaging: () => ({
    sendEachForMulticast: async (m) => {
      global.__pushes.push(m);
      return { successCount: m.tokens.length, failureCount: 0, responses: m.tokens.map(() => ({ success: true })) };
    },
  }),
};

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return messagingMock;
  if (req === 'firebase-admin') return fake.adminRoot;
  return origLoad.apply(this, arguments);
};

Object.assign(process.env, {
  GCLOUD_PROJECT: 'bio-cart',
  CASHFREE_APP_ID: 'TESTAPP',
  CASHFREE_SECRET_KEY: 'cfsk_test_secret',
  CASHFREE_ENVIRONMENT: 'SANDBOX',
  EKART_CLIENT_ID: 'EKART_TEST',
  EKART_USERNAME: 'u',
  EKART_PASSWORD: 'p',
  EKART_WEBHOOK_SECRET: 'whsec_1234567890',
});

const fn = require(path.join(__dirname, '..', 'lib', 'index.js'));
const { store, users } = fake;

const call = (name, auth, data = {}) => fn[name].run({ auth, data, rawRequest: { ip: '127.0.0.1' } });
const tokEmail = (uid, email, verified = true) => ({
  uid,
  token: { email, email_verified: verified },
});
const tokPhone = (uid, phoneNumber) => ({
  uid,
  token: { phone_number: phoneNumber },
});

function resetState() {
  store.clear();
  users.clear();
}

test('Vendor email signup resolves to VENDOR, persists draft, enforces consents/docs, isolates pending selling, and unlocks on admin approval', async () => {
  resetState();
  // Seed admin user
  users.set('admin_uid', { uid: 'admin_uid', email: 'tagoresubhash2001@gmail.com', emailVerified: true, metadata: {} });
  store.set('users/admin_uid', { uid: 'admin_uid', email: 'tagoresubhash2001@gmail.com', name: 'Super Admin', role: 'super_admin', status: 'active' });
  const ADMIN_AUTH = tokEmail('admin_uid', 'tagoresubhash2001@gmail.com', true);

  // 1. Register vendor via Email/Password
  const vUid = 'vendor_email_1';
  users.set(vUid, { uid: vUid, email: 'herbs@vendor.in', emailVerified: true, displayName: 'Asha Organics', metadata: {} });
  const VENDOR_AUTH = tokEmail(vUid, 'herbs@vendor.in', true);

  const res1 = await call('resolveAuthenticatedIdentity', VENDOR_AUTH, { portalIntent: 'vendor', name: 'Asha Devi' });
  assert.equal(res1.status, 'ok');
  assert.equal(res1.profile.role, 'vendor');
  assert.equal(res1.lifecycleStatus, 'REGISTERED');
  assert.equal(res1.canSell, false);

  // Switching back with portalIntent='customer' NEVER silently converts vendor -> customer!
  const resRepeat = await call('resolveAuthenticatedIdentity', VENDOR_AUTH, { portalIntent: 'customer' });
  assert.equal(resRepeat.profile.role, 'vendor');

  // 2. Save incomplete onboarding draft
  const draftRes = await call('saveVendorOnboardingDraft', VENDOR_AUTH, {
    brandName: 'Asha Herbs',
    legalBusinessName: 'Asha Herbs Proprietorship',
    ownerName: 'Asha Devi',
    phone: '9876543211',
    addressLine1: '45 Green Way',
    district: 'Guntur',
    city: 'Guntur',
    state: 'Andhra Pradesh',
    pinCode: '522001',
    businessCategory: 'Organic Fertilizers',
    description: 'Certified organic compost and bio-fertilizers.',
    udyam: 'UDYAM-AP-02-0011223',
  });
  assert.equal(draftRes.onboardingStatus, 'ONBOARDING_INCOMPLETE');

  const validForm = {
    brandName: 'Asha Herbs',
    legalBusinessName: 'Asha Herbs Proprietorship',
    ownerName: 'Asha Devi',
    email: 'herbs@vendor.in',
    phone: '9876543211',
    addressLine1: '45 Green Way',
    district: 'Guntur',
    city: 'Guntur',
    state: 'Andhra Pradesh',
    pinCode: '522001',
    businessCategory: 'Organic Fertilizers',
    description: 'Certified organic compost and bio-fertilizers from Andhra Pradesh.',
    gstin: '',
    udyam: 'UDYAM-AP-02-0011223',
    source: 'web',
    documents: [
      {
        docType: 'msme_udyam',
        label: 'MSME / Udyam Certificate',
        storagePath: `kyc/${vUid}/msme.pdf`,
        fileName: 'udyam-cert.pdf',
        contentType: 'application/pdf',
        sizeBytes: 245000,
      },
    ],
    consents: {
      termsAccepted: true,
      accuracyConfirmed: true,
      agreementVersion: 'BIOCART-VENDOR-TERMS-2026-v1',
    },
    bank: {
      beneficiaryName: 'Asha Herbs',
      bankName: 'State Bank of India',
      accountNumber: '123456789012',
      ifscCode: 'SBIN0001234',
      accountType: 'current',
    },
  };

  // Documents are optional (owner rule, 20 Dec 2026): no upload is required to apply.

  // Missing dual consent check
  await assert.rejects(
    () => call('registerVendorStore', VENDOR_AUTH, { ...validForm, consents: { termsAccepted: true, accuracyConfirmed: false } }),
    /mandatory vendor terms/i
  );

  // 3. Complete valid submission -> PENDING_REVIEW
  const subRes = await call('registerVendorStore', VENDOR_AUTH, validForm);
  assert.equal(subRes.status, 'pending');
  assert.equal(subRes.onboardingStatus, 'PENDING_REVIEW');

  const afterSubmit = await call('resolveAuthenticatedIdentity', VENDOR_AUTH, { portalIntent: 'vendor' });
  assert.equal(afterSubmit.lifecycleStatus, 'PENDING_REVIEW');
  assert.equal(afterSubmit.canSell, false);

  // 4. Pending vendor is STRICTLY blocked from selling actions
  await assert.rejects(
    () => call('saveVendorCatalog', VENDOR_AUTH, {
      vendorId: vUid,
      products: [{
        id: 'sub_pending_blocked_1',
        name: 'Blocked Compost',
        category: 'Organic Fertilizers',
        image: `vendor_catalog_submissions/${vUid}/b1/s1/a.jpg`,
        originalPrice: 100,
        mrp: 150,
        price: 120,
        weight: 500,
        unit: 'g',
      }],
      submit: true,
    }),
    /approved by BioCart Admin/i
  );

  // Non-admin CANNOT approve themselves
  await assert.rejects(
    () => call('approveVendorStore', VENDOR_AUTH, { vendorId: vUid, action: 'approve', commissionRate: 15 }),
    /administrators/i
  );

  // 5. Admin verifies document & requests revision, then rejects, then approves
  await call('verifyVendorDocument', ADMIN_AUTH, {
    vendorId: vUid,
    storagePath: `kyc/${vUid}/msme.pdf`,
    status: 'VERIFIED',
  });

  const revRes = await call('approveVendorStore', ADMIN_AUTH, {
    vendorId: vUid,
    action: 'request_revision',
    reason: 'Please confirm warehouse landmark.',
  });
  assert.equal(revRes.onboardingStatus, 'REVISION_REQUIRED');

  const approveRes = await call('approveVendorStore', ADMIN_AUTH, {
    vendorId: vUid,
    action: 'approve',
    commissionRate: 18,
  });
  assert.equal(approveRes.status, 'active');
  assert.equal(approveRes.onboardingStatus, 'APPROVED');
  assert.equal(approveRes.commissionRate, 18);

  const afterApprove = await call('resolveAuthenticatedIdentity', VENDOR_AUTH, { portalIntent: 'vendor' });
  assert.equal(afterApprove.lifecycleStatus, 'APPROVED');
  assert.equal(afterApprove.canSell, true);

  // Now vendor CAN save catalog submissions
  const catRes = await call('saveVendorCatalog', VENDOR_AUTH, {
    vendorId: vUid,
    batchId: 'batch_12345678',
    products: [{
      id: 'sub_approved_ok_1234',
      name: 'Approved BioCompost',
      category: 'Organic Fertilizers',
      image: `vendor_catalog_submissions/${vUid}/batch_12345678/sub_approved_ok_1234/orig.jpg`,
      images: [`vendor_catalog_submissions/${vUid}/batch_12345678/sub_approved_ok_1234/side.jpg`],
      originalPrice: 120,
      mrp: 150,
      price: 130,
      weight: 500,
      unit: 'g',
    }],
    submit: true,
  });
  assert.equal(catRes.success, true);

  // 6. Suspending vendor stops selling again while keeping account/profile intact
  const suspRes = await call('approveVendorStore', ADMIN_AUTH, {
    vendorId: vUid,
    action: 'suspend',
    reason: 'Compliance check in progress',
  });
  assert.equal(suspRes.onboardingStatus, 'SUSPENDED');
  const afterSuspend = await call('resolveAuthenticatedIdentity', VENDOR_AUTH, { portalIntent: 'vendor' });
  assert.equal(afterSuspend.canSell, false);

  await assert.rejects(
    () => call('saveVendorCatalog', VENDOR_AUTH, {
      vendorId: vUid,
      products: [{
        id: 'sub_suspended_block_1',
        name: 'Blocked Item',
        category: 'Organic Fertilizers',
        image: `vendor_catalog_submissions/${vUid}/b1/s1/a.jpg`,
        originalPrice: 100,
        mrp: 150,
        price: 120,
        weight: 500,
        unit: 'g',
      }],
      submit: true,
    }),
    /approved by BioCart Admin/i
  );
});

test('Mobile OTP vendor resolves to VENDOR and email/phone cross-UID conflicts never silently create customer accounts', async () => {
  resetState();
  const phoneVendorUid = 'vendor_phone_1';
  users.set(phoneVendorUid, { uid: phoneVendorUid, phoneNumber: '+919876543299', metadata: {} });
  const PHONE_AUTH = tokPhone(phoneVendorUid, '+919876543299');

  const resolvedPhone = await call('resolveAuthenticatedIdentity', PHONE_AUTH, { portalIntent: 'vendor', name: 'Ravi Mobile' });
  assert.equal(resolvedPhone.status, 'ok');
  assert.equal(resolvedPhone.identityVerified, true);
  assert.equal(resolvedPhone.profile.role, 'vendor');
  assert.equal(resolvedPhone.lifecycleStatus, 'REGISTERED');

  // If a second UID authenticates with the same phone number on Customer portal -> BLOCKED as conflict (no duplicate customer created!)
  const dupPhoneUid = 'dup_phone_uid_2';
  users.set(dupPhoneUid, { uid: dupPhoneUid, phoneNumber: '+919876543299', metadata: {} });
  const conflictRes = await call('resolveAuthenticatedIdentity', tokPhone(dupPhoneUid, '+919876543299'), { portalIntent: 'customer' });
  assert.equal(conflictRes.status, 'conflict');
  assert.equal(conflictRes.conflictRole, 'vendor');
  assert.equal(store.has(`users/${dupPhoneUid}`), false);
});

test('Admin portal login refuses non-admins without creating accounts, and shoppers can apply as sellers (unapproved)', async () => {
  resetState();
  const intrUid = 'random_user_1';
  users.set(intrUid, { uid: intrUid, email: 'someone@gmail.com', emailVerified: true, metadata: {} });
  const adminPortalAttempt = await call('resolveAuthenticatedIdentity', tokEmail(intrUid, 'someone@gmail.com', true), { portalIntent: 'admin' });
  assert.equal(adminPortalAttempt.status, 'unauthorized_admin');
  assert.equal(store.has(`users/${intrUid}`), false);

  // Customer portal creates customer role
  const custRes = await call('resolveAuthenticatedIdentity', tokEmail(intrUid, 'someone@gmail.com', true), { portalIntent: 'customer', name: 'Normal Customer' });
  assert.equal(custRes.profile.role, 'customer');

  // A shopper can apply as a seller with the same login; the store stays pending (not selling)
  const applied = await call('registerVendorStore', tokEmail(intrUid, 'someone@gmail.com', true), {
      brandName: 'Self Escalate',
      legalBusinessName: 'Self Escalate LLP',
      ownerName: 'Hack',
      phone: '9876501111',
      addressLine1: '123 Road',
      district: 'City',
      state: 'State',
      pinCode: '500001',
      businessCategory: 'Seeds',
      description: 'Attempting to escalate a customer account to vendor.',
      udyam: 'UDYAM-TS-01-0000001',
      source: 'web',
      documents: [{ docType: 'msme_udyam', label: 'MSME', storagePath: `kyc/${intrUid}/m.pdf`, fileName: 'm.pdf', contentType: 'application/pdf', sizeBytes: 1000 }],
      consents: { termsAccepted: true, accuracyConfirmed: true },
      bank: { beneficiaryName: 'A', bankName: 'B', accountNumber: '1234567890', ifscCode: 'SBIN0001234' },
    });
  assert.ok(applied);
  const appliedVendor = store.get(`vendors/${intrUid}`);
  assert.equal(appliedVendor.status, 'pending');
  assert.notEqual(appliedVendor.approvalStatus, 'approved');
});

test('Admin-created vendor who signs in with mobile OTP gets that number linked to the store login', async () => {
  resetState();
  const ownerUid = 'vendor_email_owner';
  users.set(ownerUid, { uid: ownerUid, email: 'farm@example.com', emailVerified: true, metadata: {}, providerData: [{ providerId: 'password' }] });
  store.set(`users/${ownerUid}`, { uid: ownerUid, email: 'farm@example.com', role: 'vendor', status: 'active', vendorId: ownerUid });
  store.set(`vendors/${ownerUid}`, { id: ownerUid, ownerUid, email: 'farm@example.com', phone: '9876500001', status: 'active' });

  const otpUid = 'otp_dup_uid';
  users.set(otpUid, { uid: otpUid, phoneNumber: '+919876500001', metadata: {}, providerData: [{ providerId: 'phone' }] });
  const res = await call('resolveAuthenticatedIdentity', tokPhone(otpUid, '+919876500001'), { portalIntent: 'vendor' });
  assert.equal(res.status, 'conflict');
  assert.equal(res.reason, 'phone_linked');
  assert.equal(users.has(otpUid), false);
  assert.equal(users.get(ownerUid).phoneNumber, '+919876500001');
  assert.equal(store.has(`users/${otpUid}`), false);

  // A Google/email account with the same number is never deleted or merged
  const otherUid = 'google_uid';
  users.set(otherUid, { uid: otherUid, email: 'x@gmail.com', phoneNumber: '+919876500002', metadata: {}, providerData: [{ providerId: 'google.com' }, { providerId: 'phone' }] });
  store.set(`vendors/v2`, { id: 'v2', ownerUid: 'v2owner', phone: '9876500002', status: 'active' });
  users.set('v2owner', { uid: 'v2owner', email: 'v2@example.com', metadata: {} });
  const res2 = await call('resolveAuthenticatedIdentity', tokPhone(otherUid, '+919876500002'), { portalIntent: 'vendor' });
  assert.equal(res2.status, 'conflict');
  assert.notEqual(res2.reason, 'phone_linked');
  assert.equal(users.has(otherUid), true);
});

test('Theme marker survives publish renaming', () => {
  const { themeMarkerFromPath } = require(path.join(__dirname, '..', 'lib', 'catalog.js'));
  assert.equal(themeMarkerFromPath('vendor_catalog_submissions/v/b/s/abc_biocart-theme1-details-auto.webp'), '_biocart-theme1-details-auto');
  assert.equal(themeMarkerFromPath('vendor_catalog_submissions/v/b/s/photo.jpg'), '');
});

test('Owner can delete a seller: products hidden, login back to shopper, can apply again; refused with open orders or money due', async () => {
  resetState();
  users.set('admin_uid', { uid: 'admin_uid', email: 'tagoresubhash2001@gmail.com', emailVerified: true, metadata: {} });
  store.set('users/admin_uid', { uid: 'admin_uid', email: 'tagoresubhash2001@gmail.com', role: 'super_admin', status: 'active' });
  const ADMIN = tokEmail('admin_uid', 'tagoresubhash2001@gmail.com', true);
  const vid = 'seller_del_1';
  users.set(vid, { uid: vid, email: 'del@seller.in', emailVerified: true, metadata: {}, customClaims: { role: 'vendor', vendorApproved: true } });
  store.set(`users/${vid}`, { uid: vid, email: 'del@seller.in', role: 'vendor', status: 'active', vendorId: vid });
  store.set(`vendors/${vid}`, { id: vid, ownerUid: vid, storeName: 'Del Farms', status: 'active' });
  store.set('products/p_del_1', { id: 'p_del_1', vendorId: vid, active: true, shopVisible: true });
  store.set(`orders/o1/vendor_orders/${vid}`, { vendorId: vid, status: 'packed' });

  // A non-owner (seller) cannot delete
  await assert.rejects(() => call('adminDeleteVendor', tokEmail(vid, 'del@seller.in', true), { vendorId: vid, reason: 'x' }));
  // Open order blocks deletion
  await assert.rejects(() => call('adminDeleteVendor', ADMIN, { vendorId: vid, reason: 'x' }), /open order/);
  store.set(`orders/o1/vendor_orders/${vid}`, { vendorId: vid, status: 'delivered' });
  // Money still to settle blocks deletion
  store.set(`vendor_wallets/${vid}`, { pending: 0, available: 500, settling: 0, adjustmentDue: 0 });
  await assert.rejects(() => call('adminDeleteVendor', ADMIN, { vendorId: vid, reason: 'x' }), /money to settle/);
  store.set(`vendor_wallets/${vid}`, { pending: 0, available: 0, settling: 0, adjustmentDue: 0, paidOut: 1200 });

  const res = await call('adminDeleteVendor', ADMIN, { vendorId: vid, reason: 'Stopped selling' });
  assert.equal(res.success, true);
  assert.equal(store.get(`vendors/${vid}`).status, 'deleted');
  assert.equal(store.get('products/p_del_1').active, false);
  assert.equal(store.get('products/p_del_1').shopVisible, false);
  assert.equal(store.get(`users/${vid}`).role, 'customer');
  assert.equal(users.get(vid).customClaims?.role, undefined);

  // Applying again from the vendor portal starts a fresh application
  const again = await call('resolveAuthenticatedIdentity', tokEmail(vid, 'del@seller.in', true), { portalIntent: 'vendor', becomeSeller: true });
  assert.equal(again.profile.role, 'vendor');
  assert.equal(store.get(`vendors/${vid}`).status, 'registered');
});
