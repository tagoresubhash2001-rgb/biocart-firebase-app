// Comprehensive 14-scenario EKART logistics verification suite (offline fetch + fakeAdmin; never touches live EKART)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const fake = require('../../tests/backend/fakeAdmin.cjs');

const messagingMod = {
  getMessaging: () => ({
    sendEachForMulticast: async (m) => ({
      successCount: (m.tokens || []).length,
      failureCount: 0,
      responses: (m.tokens || []).map(() => ({ success: true })),
    }),
  }),
};

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return messagingMod;
  if (req === 'firebase-admin') return fake.adminRoot;
  return origLoad.apply(this, arguments);
};

Object.assign(process.env, {
  GCLOUD_PROJECT: 'demo-biocart',
  EKART_CLIENT_ID: 'EKART_TEST',
  EKART_USERNAME: 'test@biocart.test',
  EKART_PASSWORD: 'test-password',
  EKART_WEBHOOK_SECRET: 'whsec_test_ekart_123456',
});

const ekState = {
  mode: 'ok',
  createCalls: 0,
  cancelCalls: 0,
  trackStatus: 'Pickup Pending',
  trackScans: [{ status: 'Pickup Pending', location: 'Tirupati Hub', ctime: Date.now(), desc: 'Manifested' }],
};

global.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  const json = (status, data) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
    json: async () => data,
    arrayBuffer: async () => Buffer.from('%PDF-1.4 label'),
  });

  if (u.pathname.startsWith('/integrations/v2/auth/token/')) {
    if (ekState.mode === 'auth_token_fail') return json(401, { message: 'Invalid EKART client credentials' });
    return json(200, { access_token: 'tok_test', token_type: 'Bearer', expires_in: 86400 });
  }
  if (u.pathname === '/api/v2/addresses') {
    return json(200, ekState.mode === 'no_pickup_match' ? [] : [{ alias: 'BC_TEST', pincode: 517501 }]);
  }
  if (u.pathname === '/data/pricing/estimate') {
    const wg = Math.max(1, Number(body?.weight) || 1000);
    const base = wg <= 2000 ? 90 : 90 + 35 * Math.ceil((wg - 2000) / 1000);
    return json(200, { total: Number((base * 1.18).toFixed(2)), billingWeight: wg, volumetricWeight: wg, zone: 'B' });
  }
  if (u.pathname === '/api/v1/package/create') {
    ekState.createCalls++;
    if (ekState.mode === 'auth_create_401') return json(401, { message: 'Unauthorized token' });
    if (ekState.mode === 'wallet_insufficient') {
      return json(400, {
        statusCode: 400,
        message: 'SWIFT_VALIDATION_EXCEPTION',
        description: "Could not create prepaid Shipment. You don't have enough balance in your wallet to create this shipment. Please recharge wallet!",
      });
    }
    if (ekState.mode === 'validation_fail') {
      return json(400, { statusCode: 400, message: 'SWIFT_VALIDATION_EXCEPTION', description: 'Invalid consignee pincode' });
    }
    if (ekState.mode === 'timeout') {
      const err = new Error('network timeout');
      err.code = 'ETIMEDOUT';
      throw err;
    }
    const awb = 'EKTEST' + (1000 + ekState.createCalls);
    return json(200, { status: true, tracking_id: awb, barcodes: { wbn: 'W' + awb } });
  }
  if (u.pathname.startsWith('/api/v1/track/')) {
    const id = u.pathname.split('/').pop();
    return json(200, {
      _id: id,
      track: {
        status: ekState.trackStatus,
        ctime: Date.now(),
        desc: ekState.trackStatus,
        details: ekState.trackScans,
      },
    });
  }
  if (u.pathname === '/api/v1/package/cancel') {
    ekState.cancelCalls++;
    return json(200, { status: true, remark: 'Cancelled' });
  }
  return json(404, { message: 'unmocked ' + u.pathname });
};

const {
  createEkartShipment,
  trackEkartShipment,
  cancelEkartShipment,
  ekartWebhook,
} = require('../lib/ekart.js');

const { store } = fake;

function resetFixture({
  orderId = 'ORD-EK-1',
  vendorId = 'v1',
  orderStatus = 'packed',
  paymentStatus = 'paid',
  dropPhone = '9876543210',
  pickupPhone = '9123456789',
  pickupPin = '517501',
  pickupLine1 = 'Plot 12, Tirupati',
  alias = 'BC_V1',
  totalWeightGrams = 1000,
} = {}) {
  store.clear();
  ekState.mode = 'ok';
  ekState.createCalls = 0;
  ekState.cancelCalls = 0;
  ekState.trackStatus = 'Pickup Pending';

  store.set(`users/${vendorId}`, { uid: vendorId, role: 'vendor', status: 'active', vendorId });
  store.set(`vendors/${vendorId}`, {
    id: vendorId,
    ownerUid: vendorId,
    storeName: 'Green Seller',
    status: 'active',
    phone: pickupPhone,
    ekartPickupAlias: alias,
    addresses: {
      pickupAddress: pickupLine1 ? { addressLine1: pickupLine1, city: 'Tirupati', state: 'AP', pinCode: pickupPin, phone: pickupPhone } : {},
    },
  });
  store.set(`vendor_wallets/${vendorId}`, {
    vendorId,
    pending: 69380,
    available: 0,
    settling: 0,
    paidOut: 0,
    adjustmentDue: 0,
  });
  store.set(`orders/${orderId}`, {
    id: orderId,
    orderNumber: orderId,
    userId: 'cust1',
    status: orderStatus,
    paymentStatus,
    billingAddress: { phone: '9988776655' },
  });
  store.set(`orders/${orderId}/vendor_orders/${vendorId}`, {
    orderNumber: orderId,
    vendorId,
    userId: 'cust1',
    status: orderStatus,
    orderStatus,
    paymentStatus,
    subtotalPaise: 100000,
    vendorPayablePaise: 80000,
    courierChargePaise: 10620,
    courierCharges: { forward: 10620 },
    courier: { status: 'held_estimate', heldPaise: 10620, estimatedChargePaise: 10620 },
    earnings: { state: 'pending' },
    totalWeightGrams,
    items: [{ productId: 'p1', name: 'Neem Oil 1L', quantity: 1 }],
    fulfilment: {
      name: 'Customer',
      phone: dropPhone,
      address: 'Main Street 1',
      city: 'Guntur',
      state: 'AP',
      zip: '522001',
      paymentMode: 'Prepaid',
    },
  });
}

const V_AUTH = { uid: 'v1', token: { email_verified: true, email: 'v1@biocart.test' } };

async function callCallable(fn, data, auth = V_AUTH) {
  try {
    return { ok: true, data: await fn.run({ auth, data, rawRequest: { ip: '127.0.0.1' } }) };
  } catch (e) {
    return { ok: false, code: e.code || '', msg: e.message || String(e) };
  }
}

test('1 & 11. Wallet sufficient: creates shipment, persists AWB, updates order to shipped', async () => {
  resetFixture();
  const r = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1200, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r.ok, true);
  assert.match(r.data.waybill, /^EKTEST/);
  const s = store.get('shipments/ekart_ORD-EK-1_v1');
  const vo = store.get('orders/ORD-EK-1/vendor_orders/v1');
  assert.equal(s.status, 'pickup_pending');
  assert.equal(s.awb, r.data.waybill);
  assert.equal(vo.status, 'shipped');
  assert.equal(vo.awbNumber, r.data.waybill);
});

test('2 & 10. Wallet insufficient: returns failed-precondition (not 503), no AWB, order stays packed', async () => {
  resetFixture({ totalWeightGrams: 50000 });
  ekState.mode = 'wallet_insufficient';
  const r = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 50000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'failed-precondition');
  assert.match(r.msg, /50\.00 kg/);
  assert.match(r.msg, /₹/);
  const s = store.get('shipments/ekart_ORD-EK-1_v1');
  const vo = store.get('orders/ORD-EK-1/vendor_orders/v1');
  assert.equal(s.status, 'booking_failed');
  assert.equal(s.awb, undefined);
  assert.equal(vo.status, 'packed');
});

test('3. Invalid EKART authentication (401): fails cleanly without fake AWB', async () => {
  resetFixture();
  ekState.mode = 'auth_create_401';
  const r = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'unavailable');
  assert.match(r.msg, /authentication failed/i);
  const s = store.get('shipments/ekart_ORD-EK-1_v1');
  assert.equal(s.status, 'booking_failed');
  assert.equal(s.awb, undefined);
});

test('4. Invalid consignee phone: rejected before creating booking lock', async () => {
  resetFixture({ dropPhone: '12345' });
  const r = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'failed-precondition');
  assert.equal(store.get('shipments/ekart_ORD-EK-1_v1'), undefined);
  assert.equal(ekState.createCalls, 0);
});

test('5. Invalid pickup information (missing phone or incomplete pickup address) rejected cleanly', async () => {
  resetFixture({ pickupPhone: '' });
  const r1 = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'failed-precondition');
  assert.match(r1.msg, /10-digit phone/);

  resetFixture({ pickupLine1: '' });
  const r2 = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'failed-precondition');
  assert.match(r2.msg, /pickup address is incomplete/i);
});

test('6 & 7. Incorrect weight (<=0) or invalid dimensions (<=0) rejected before calling EKART', async () => {
  resetFixture({ totalWeightGrams: 0 });
  const badWeight = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 0, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(badWeight.ok, false);
  assert.equal(badWeight.code, 'invalid-argument');

  const badDims = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 0, heightCm: 10 });
  assert.equal(badDims.ok, false);
  assert.equal(badDims.code, 'invalid-argument');
  assert.equal(ekState.createCalls, 0);
});

test('8. API timeout / network error: returns unavailable [503], saves booking_failed, never fakes AWB', async () => {
  resetFixture();
  ekState.mode = 'timeout';
  const r = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'unavailable');
  const s = store.get('shipments/ekart_ORD-EK-1_v1');
  assert.equal(s.status, 'booking_failed');
  assert.equal(s.awb, undefined);
  assert.equal(store.get('orders/ORD-EK-1/vendor_orders/v1').status, 'packed');
});

test('9. Duplicate dispatch request: returns existing AWB idempotently & blocks concurrent booking lock', async () => {
  resetFixture();
  const r1 = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r1.ok, true);
  assert.equal(ekState.createCalls, 1);

  const r2 = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(r2.ok, true);
  assert.equal(r2.data.waybill, r1.data.waybill);
  assert.equal(ekState.createCalls, 1);

  // Active in-flight lock within 120s rejects concurrent duplicate request
  resetFixture();
  store.set('shipments/ekart_ORD-EK-1_v1', { id: 'ekart_ORD-EK-1_v1', status: 'booking', createdAt: new Date().toISOString() });
  const rLock = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  assert.equal(rLock.ok, false);
  assert.equal(rLock.code, 'aborted');
  assert.equal(ekState.createCalls, 0);
});

test('12 & 13. Tracking updates & duplicate signed webhooks remain idempotent and transition delivered cleanly', async () => {
  resetFixture();
  const booked = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const awb = booked.data.waybill;

  ekState.trackStatus = 'In Transit';
  ekState.trackScans = [
    { status: 'Pickup Pending', location: 'Tirupati Hub', ctime: Date.now() - 60000, desc: 'Manifested' },
    { status: 'In Transit', location: 'Vijayawada Hub', ctime: Date.now(), desc: 'In Transit' },
  ];
  const t1 = await callCallable(trackEkartShipment, { waybill: awb });
  assert.equal(t1.ok, true);
  assert.equal(t1.data.status, 'in_transit');

  // Signed webhook transitions to Delivered and releases vendor payout once; duplicate webhook is idempotent
  ekState.trackStatus = 'Delivered';
  ekState.trackScans = [
    ...ekState.trackScans,
    { status: 'Delivered', location: 'Guntur', ctime: Date.now() + 60000, desc: 'Delivered to consignee' },
  ];
  const payload = { id: awb, status: 'Delivered' };
  const raw = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', process.env.EKART_WEBHOOK_SECRET).update(raw).digest('hex');

  const invokeHook = async () => new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      send(b) { resolve({ code: this.statusCode, body: b }); },
      json(b) { resolve({ code: this.statusCode, body: b }); },
    };
    ekartWebhook({ method: 'POST', headers: { 'x-webhook-signature': sig }, body: payload, rawBody: Buffer.from(raw) }, res);
  });

  const w1 = await invokeHook();
  const w2 = await invokeHook();
  assert.equal(w1.code, 200);
  assert.equal(w2.code, 200);
  const vo = store.get('orders/ORD-EK-1/vendor_orders/v1');
  const w = store.get('vendor_wallets/v1');
  assert.equal(vo.status, 'delivered');
  assert.equal(w.pending, 0);
  assert.equal(w.available, 69380);
});

test('14. Shipment cancellation: cancels pickup_pending AWB, resets order to packed, blocks after in_transit', async () => {
  resetFixture();
  const booked = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const awb = booked.data.waybill;

  const c1 = await callCallable(cancelEkartShipment, { waybill: awb });
  assert.equal(c1.ok, true);
  assert.equal(ekState.cancelCalls, 1);
  const s = store.get('shipments/ekart_ORD-EK-1_v1');
  const vo = store.get('orders/ORD-EK-1/vendor_orders/v1');
  assert.equal(s.status, 'cancelled');
  assert.equal(s.cancelledAwb, awb);
  assert.equal(s.awb, undefined);
  assert.equal(vo.status, 'packed');

  // Cannot cancel once in_transit
  resetFixture();
  const b2 = await callCallable(createEkartShipment, { orderNumber: 'ORD-EK-1', vendorId: 'v1', weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  store.set('shipments/ekart_ORD-EK-1_v1', { ...store.get('shipments/ekart_ORD-EK-1_v1'), status: 'in_transit' });
  const c2 = await callCallable(cancelEkartShipment, { waybill: b2.data.waybill });
  assert.equal(c2.ok, false);
  assert.equal(c2.code, 'failed-precondition');
});
