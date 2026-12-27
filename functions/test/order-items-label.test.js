// Owner rules of 27 Dec 2026: a seller accepts or refuses each item of an order, and a parcel never shows the seller.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fake = require('../../tests/backend/fakeAdmin.cjs');
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return { getMessaging: () => ({ sendEachForMulticast: async () => ({ successCount: 0, failureCount: 0, responses: [] }) }) };
  if (req === 'firebase-admin') return fake.adminRoot;
  return origLoad.apply(this, arguments);
};
Object.assign(process.env, {
  GCLOUD_PROJECT: 'demo-biocart', CASHFREE_APP_ID: 'TESTAPP', CASHFREE_SECRET_KEY: 'cfsk_test_secret', CASHFREE_ENVIRONMENT: 'SANDBOX',
  EKART_CLIENT_ID: 'E', EKART_USERNAME: 'u', EKART_PASSWORD: 'p', EKART_WEBHOOK_SECRET: 'whsec_1234567890',
});
const PDFDocument = require('pdfkit');
const makePdf = (lines) => new Promise((resolve) => {
  const d = new PDFDocument({ size: [288, 432] }); const c = [];
  d.on('data', (x) => c.push(x)); d.on('end', () => resolve(Buffer.concat(c)));
  lines.forEach((l) => d.text(l)); d.end();
});
const api = { refunds: [], shipments: [], addresses: [], labelLines: null, addressDown: false };
global.fetch = async (url, opts = {}) => {
  const u = new URL(url); const body = opts.body ? JSON.parse(opts.body) : null;
  const json = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data), json: async () => data });
  if (/\/refunds$/.test(u.pathname)) { api.refunds.push(body); return json(200, { refund_status: 'PENDING', cf_refund_id: 'R1' }); }
  if (u.pathname.startsWith('/integrations/')) return json(200, { access_token: 't', token_type: 'Bearer', expires_in: 9999 });
  if (u.pathname === '/api/v2/addresses') return json(200, api.addresses);
  if (u.pathname === '/api/v2/address') { if (api.addressDown) return json(400, { message: 'no' }); api.addresses.push(body); return json(200, { status: true }); }
  if (u.pathname === '/data/pricing/estimate') return json(200, { total: 106.2, billingWeight: 1000 });
  if (u.pathname === '/api/v1/package/create') { api.shipments.push(body); return json(200, { status: true, tracking_id: 'EK500999', barcodes: { wbn: 'WBN500999', order: body.order_number } }); }
  if (u.pathname === '/api/v1/package/label') { const pdf = await makePdf(api.labelLines); return { ok: true, status: 200, arrayBuffer: async () => pdf }; }
  return json(404, { message: 'unmocked ' + u.pathname });
};
const fn = require('../lib/index.js');
const { sellerDetailsIn } = require('../lib/shippingLabel.js');
const { DEFAULT_COURIER_RATES } = require('../lib/courierRates.js');
const { store, files } = fake;
const SELLER = { uid: 'v1', token: { email: 'seller@greenfarm.test', email_verified: true } };
const call = (name, data, auth = SELLER) => fn[name].run({ auth, data, rawRequest: { ip: '1.1.1.1' } });
const VO = 'orders/BC-1/vendor_orders/v1';

// Three items of ₹1000, ₹500 (2 × ₹250) and ₹1500; 20% commission; 1 kg, 2 × 500 g and 3 kg.
function seed({ cod = false, discounts = [0, 0, 0], vendorCoupon = false } = {}) {
  store.clear(); files.clear(); Object.assign(api, { refunds: [], shipments: [], addresses: [], addressDown: false, labelLines: null });
  store.set('users/v1', { uid: 'v1', role: 'vendor', status: 'active', vendorId: 'v1' });
  store.set('vendors/v1', { id: 'v1', ownerUid: 'v1', storeName: 'Green Farm', ownerName: 'Lakshmi Devi', email: 'seller@greenfarm.test', status: 'active', phone: '9123456789',
    ekartPickupAlias: 'BC_GreenFarm_v1', legal: { gstin: '37ABCDE1234F1Z5' }, addresses: { pickupAddress: { addressLine1: 'Plot 12 Mango Street', city: 'Tenali', state: 'AP', pinCode: '522201', phone: '9123456789' } } });
  const lines = [['p1', 'Neem Oil (1 kg)', 1, 100000, 1000], ['p2', 'Cocopeat (500 g)', 2, 25000, 500], ['p3', 'Compost (3 kg)', 1, 150000, 3000]];
  const items = lines.map(([productId, name, quantity, pricePaise, unitWeightGrams], i) => ({ productId, name, variant: null, quantity, pricePaise, price: pricePaise / 100, total: pricePaise * quantity / 100, unitWeightGrams, discountPaise: discounts[i] }));
  for (const [id] of lines) { store.set(`products/${id}`, { id, name: id, vendorId: 'v1' }); store.set(`inventory/${id}`, { productId: id, vendorId: 'v1', availableQuantity: 5, quantity: 5, reservedQuantity: 0 }); }
  const disc = discounts.reduce((a, b) => a + b, 0), base = 300000 - (vendorCoupon ? disc : 0), commission = Math.round(base * 0.2), share = base - commission;
  const hold = 27140; // 5050 g: (90 + 35 × 4) + 18% GST
  store.set('orders/BC-1', { id: 'BC-1', orderNumber: 'BC-1', userId: 'c1', status: 'confirmed', paymentMethod: cod ? 'cod' : 'cashfree', paymentStatus: cod ? 'cod_pending' : 'paid', financialsAllocated: true,
    totalAmountPaise: 300000 - disc, shippingAmountPaise: 0, items: items.map((i) => ({ ...i, vendorId: 'v1' })), shippingAddress: { phone: '9876543210' } });
  store.set(VO, { vendorId: 'v1', orderNumber: 'BC-1', userId: 'c1', status: 'new', orderStatus: 'new', paymentStatus: cod ? 'cod_pending' : 'paid', items,
    subtotalPaise: 300000, vendorFundedDiscountPaise: vendorCoupon ? disc : 0, platformFundedDiscountPaise: vendorCoupon ? 0 : disc, customerPaidPaise: 300000 - disc,
    commissionBasePaise: base, commissionRateBps: 2000, commissionPaise: commission, vendorPayablePaise: share, totalWeightGrams: 5000,
    courier: { status: 'held_estimate', estimatedChargePaise: hold, heldPaise: hold, ratesSnapshot: DEFAULT_COURIER_RATES }, courierCharges: { forward: hold }, courierChargePaise: hold, earnings: { state: 'pending' },
    fulfilment: { name: 'Customer One', phone: '9876543210', address: 'Main Street 1', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001', paymentMode: cod ? 'COD' : 'Prepaid', codAmountPaise: cod ? 300000 - disc : 0 } });
  store.set('vendor_wallets/v1', { pending: share - hold, pendingBalance: share - hold, lifetimeGross: 300000, lifetimeCommission: commission });
  store.set('company_wallet/main', { commissionEarnedPaise: commission, couponSubsidyPaise: vendorCoupon ? 0 : disc });
}
const refuse = (rejectedItems, extra = {}) => call('updateVendorOrderStatus', { orderId: 'BC-1', vendorId: 'v1', newStatus: 'accepted', rejectedItems, rejectionReason: 'Out of stock', ...extra });

test('accepting 2 of 3 items refunds only the refused one and every amount still adds up', async () => {
  seed();
  const r = await refuse([2]);
  assert.equal(r.status, 'accepted');
  const so = store.get(VO), order = store.get('orders/BC-1'), w = store.get('vendor_wallets/v1');
  assert.deepEqual(so.items.map((i) => i.productId), ['p1', 'p2']);
  assert.deepEqual(so.rejectedItems.map((i) => [i.productId, i.reason]), [['p3', 'Out of stock']]);
  assert.deepEqual([so.subtotalPaise, so.commissionPaise, so.vendorPayablePaise, so.customerPaidPaise], [150000, 30000, 120000, 150000]);
  assert.equal(so.totalWeightGrams, 2000);
  assert.equal(so.courierChargePaise, 14750, '2.05 kg parcel: 90 + 35 = 125 + GST');
  assert.equal(so.netPayoutPaise, 120000 - 14750);
  assert.equal(w.pending, so.netPayoutPaise, 'wallet holds exactly what this order will pay');
  assert.deepEqual(api.refunds.map((x) => x.refund_amount), [1500]);
  assert.equal(order.paymentStatus, 'partially_refunded');
  assert.equal(order.refundedAmountPaise, 150000);
  assert.deepEqual(order.items.map((i) => Boolean(i.rejected)), [false, false, true]);
  assert.equal(store.get('inventory/p3').availableQuantity, 6);
  assert.equal(store.get('inventory/p1').availableQuantity, 5);
  assert.equal(store.get('company_wallet/main').commissionEarnedPaise, 30000);
  assert.ok([...store.values()].some((n) => n.type === 'customer_order_items_rejected' && n.userId === 'c1' && /1500/.test(n.message)));
});

test('refusing items twice does not refund twice, and the rest can still be cancelled for exactly what is left', async () => {
  seed();
  const both = await Promise.allSettled([refuse([2]), refuse([2])]);
  assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1);
  await assert.rejects(refuse([0]), /only while the order is new/);
  assert.equal(api.refunds.length, 1);
  await call('updateVendorOrderStatus', { orderId: 'BC-1', vendorId: 'v1', newStatus: 'rejected', rejectionReason: 'Shop closed' });
  assert.deepEqual(api.refunds.map((x) => x.refund_amount), [1500, 1500]);
  assert.equal(store.get('vendor_wallets/v1').pending, 0);
  assert.equal(store.get('company_wallet/main').commissionEarnedPaise, 0);
  assert.equal(store.get('orders/BC-1').status, 'cancelled');
});

test('coupons: the customer gets back what they paid for the refused item', async () => {
  for (const vendorCoupon of [true, false]) {
    seed({ discounts: [10000, 5000, 15000], vendorCoupon });
    await refuse([2]);
    const so = store.get(VO);
    assert.deepEqual(api.refunds.map((x) => x.refund_amount), [1350]);
    assert.equal(so.customerPaidPaise, 135000);
    assert.equal(so.subtotalPaise - so.vendorFundedDiscountPaise - so.commissionPaise, so.vendorPayablePaise);
    assert.equal(so.vendorPayablePaise, vendorCoupon ? 108000 : 120000);
    assert.equal(store.get('vendor_wallets/v1').pending, so.netPayoutPaise);
    assert.equal(store.get('company_wallet/main').couponSubsidyPaise, vendorCoupon ? 0 : 15000);
  }
});

test('Cash on Delivery: nothing is refunded, the courier collects less', async () => {
  seed({ cod: true });
  const r = await refuse([0, 1]);
  assert.equal(r.refund.status, 'not_required');
  assert.equal(api.refunds.length, 0);
  assert.equal(store.get(VO).fulfilment.codAmountPaise, 150000);
  assert.equal(store.get('orders/BC-1').paymentStatus, 'cod_pending');
  assert.equal(store.get('orders/BC-1').refundedAmountPaise, undefined);
});

test('wrong choices and other people are refused', async () => {
  seed();
  await assert.rejects(refuse([0, 1, 2]), /reject the whole order/);
  await assert.rejects(refuse([7]), /has changed/);
  await assert.rejects(refuse(['x']), /Choose the items again/);
  await assert.rejects(refuse([1], { rejectionReason: '' }), /reason/);
  store.set('users/v2', { uid: 'v2', role: 'vendor', status: 'active', vendorId: 'v2' });
  await assert.rejects(call('updateVendorOrderStatus', { orderId: 'BC-1', vendorId: 'v1', newStatus: 'accepted', rejectedItems: [1], rejectionReason: 'Out of stock' }, { uid: 'v2', token: {} }), /approved vendor/);
  assert.equal(store.get(VO).status, 'new');
  assert.equal(api.refunds.length, 0);
});

async function book() {
  store.set(VO, { ...store.get(VO), status: 'packed' });
  await call('createEkartShipment', { orderNumber: 'BC-1', vendorId: 'v1', weightGrams: 5000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  return api.shipments[0];
}
const SECRETS = /green ?farm|lakshmi|9123456789|mango street|37ABCDE/i;
async function labelText() {
  const [path, pdf] = [...files.entries()].find(([k]) => k.includes('/labels/'));
  const { extractText } = await import('unpdf');
  return { path, pdf, text: (await extractText(new Uint8Array(pdf), { mergePages: true })).text };
}

test('EKART is told BioCart is the sender and the return address; only the pickup is the seller', async () => {
  seed();
  const p = await book();
  const { pickup_location, ...rest } = p;
  assert.equal(pickup_location.name, 'BC_GreenFarm_v1');
  assert.doesNotMatch(JSON.stringify(rest), SECRETS);
  assert.doesNotMatch(JSON.stringify(rest), /v1/);
  assert.equal(p.seller_name, 'BioCart');
  assert.match(p.seller_address, /517507.*9494080479.*biocart\.2025@gmail\.com/);
  assert.equal(p.return_location.name, 'BIOCART_RETURNS');
  assert.equal(p.consignee_alternate_phone, '9494080479');
  assert.equal(String(api.addresses[0].pincode), '517507');
});

test('a clean EKART label is used as it is', async () => {
  seed(); await book();
  api.labelLines = ['EK500999', 'Ship to Customer One, Main Street 1, Guntur 522001', 'Sold by BioCart, Tirupati 517507'];
  await call('getEkartLabel', { waybill: 'EK500999' });
  assert.equal(store.get('shipments/ekart_BC-1_v1').labelSource, 'ekart');
});

test("an EKART label that shows the seller, or cannot be read, is replaced by BioCart's own label", async () => {
  for (const lines of [['EK500999 522001', 'Pickup: Plot 12, Mango', 'Street, Tenali'], ['EK500999 522001 Ph 91234 56789'], ['scan']]) {
    seed({ cod: true }); await book();
    api.labelLines = lines;
    await call('getEkartLabel', { waybill: 'EK500999' });
    assert.equal(store.get('shipments/ekart_BC-1_v1').labelSource, 'biocart', lines.join());
    const { text, pdf } = await labelText();
    assert.doesNotMatch(text, SECRETS);
    for (const want of ['WBN500999', 'Customer One', '522001', 'BioCart', '517507', '9494080479', 'biocart.2025@gmail.com', 'COD', '3000.00']) assert.ok(text.includes(want), want);
    if (process.env.LABEL_OUT) require('node:fs').writeFileSync(process.env.LABEL_OUT, pdf);
  }
});

test('a label saved before the rule is made again', async () => {
  seed(); await book();
  const key = 'shipments/ekart_BC-1_v1';
  store.set(key, { ...store.get(key), labelUrl: 'https://old', labelPath: 'labels/v1/EK500999.pdf' });
  api.labelLines = ['EK500999 Green Farm'];
  assert.notEqual((await call('getEkartLabel', { waybill: 'EK500999' })).labelUrl, 'https://old');
});

test('booking still works when EKART refuses the BioCart return address', async () => {
  seed(); api.addressDown = true;
  assert.equal((await book()).return_location.name, 'BC_GreenFarm_v1');
  assert.equal(store.get('shipments/ekart_BC-1_v1').returnsTo, 'seller');
});

test("product names and the customer's own details are not mistaken for the seller", () => {
  const identity = { name: 'BioCart', line1: '', line2: '', city: 'Tirupati', state: 'Andhra Pradesh', pin: '517507', phone: '9494080479', email: 'a@b.in' };
  const subOrder = { items: [{ name: 'Green Farm Honey' }], fulfilment: { name: 'Lakshmi Devi', city: 'Guntur' } };
  const vendor = { storeName: 'Green Farm', ownerName: 'Lakshmi Devi' };
  assert.deepEqual(sellerDetailsIn('To Lakshmi Devi. Green Farm Honey x1', { subOrder, vendor, identity }), []);
  assert.deepEqual(sellerDetailsIn('Sold by Green Farm', { subOrder, vendor, identity }), ['greenfarm']);
});
