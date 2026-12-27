// End-to-end walkthrough of the REWRITTEN BioCart backend (compiled functions/lib),
// Firestore/Auth/Storage in memory, Cashfree + EKART HTTP APIs mocked at fetch() level.
const Module = require('module');
const path = require('path');
const crypto = require('crypto');
const fake = require('./fakeAdmin.cjs');
const FN_DIR = process.argv[2] || path.join(__dirname, '..', '..', 'functions');
// FCM is mocked: every multicast is recorded in global.__pushes (no real push is ever sent).
global.__pushes = [];
const messagingMock = { getMessaging: () => ({ sendEachForMulticast: async (m) => { global.__pushes.push(m); return { successCount: m.tokens.length, failureCount: 0, responses: m.tokens.map(() => ({ success: true })) }; } }) };
const orig = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin/messaging') return messagingMock;
  if (req === 'firebase-admin') return fake.adminRoot;
  return orig.apply(this, arguments);
};
Object.assign(process.env, {
  GCLOUD_PROJECT: 'demo-biocart', CASHFREE_APP_ID: 'TESTAPP', CASHFREE_SECRET_KEY: 'cfsk_test_secret', CASHFREE_ENVIRONMENT: 'SANDBOX',
  EKART_CLIENT_ID: 'EKART_TEST', EKART_USERNAME: 'u', EKART_PASSWORD: 'p', EKART_WEBHOOK_SECRET: 'whsec_1234567890',
});

// ---------------- mocked external APIs ----------------
const cf = { orders: {}, refunds: {}, calls: [] };
const ek = { shipments: {}, calls: [], track: {}, addresses: [] };
global.fetch = async (url, opts = {}) => {
  const u = new URL(url); const body = opts.body ? JSON.parse(opts.body) : null; const m = opts.method || 'GET';
  const json = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data), json: async () => data, arrayBuffer: async () => Buffer.from('%PDF-1.4 label') });
  if (u.host.includes('cashfree.com')) {
    cf.calls.push(`${m} ${u.pathname}`);
    if (opts.headers['x-client-secret'] !== 'cfsk_test_secret') return json(401, { message: 'auth' });
    let mm;
    if (m === 'POST' && u.pathname === '/pg/orders') {
      if (cf.orders[body.order_id]) return json(409, { message: 'order_already_exists' });
      cf.orders[body.order_id] = { order_id: body.order_id, order_amount: body.order_amount, order_status: 'ACTIVE', payment_session_id: 'session_' + body.order_id, cf_order_id: 1 };
      return json(200, cf.orders[body.order_id]);
    }
    if ((mm = u.pathname.match(/^\/pg\/orders\/([^/]+)$/))) {
      const o = cf.orders[mm[1]]; if (!o) return json(404, { message: 'not found' });
      if (m === 'PATCH') { o.order_status = body.order_status; return json(200, o); }
      return json(200, o);
    }
    if ((mm = u.pathname.match(/^\/pg\/orders\/([^/]+)\/payments$/))) return json(200, [{ payment_status: 'SUCCESS', cf_payment_id: 'PAY' + mm[1], payment_group: 'upi' }]);
    if ((mm = u.pathname.match(/^\/pg\/orders\/([^/]+)\/refunds$/))) {
      if (cf.refunds[body.refund_id]) return json(409, { message: 'refund exists' });
      cf.refunds[body.refund_id] = { ...body, refund_status: 'PENDING', cf_refund_id: 'CFR' + Object.keys(cf.refunds).length };
      return json(200, cf.refunds[body.refund_id]);
    }
    if ((mm = u.pathname.match(/^\/pg\/orders\/([^/]+)\/refunds\/([^/]+)$/))) return json(200, cf.refunds[mm[2]] || {});
    return json(404, { message: 'unmocked ' + u.pathname });
  }
  if (u.host.includes('ekartlogistics')) {
    ek.calls.push(`${m} ${u.pathname}`);
    if (u.pathname.startsWith('/integrations/v2/auth/token/')) return json(200, { access_token: 'tok', token_type: 'Bearer', expires_in: 86400, scope: 'core:all' });
    if (u.pathname.startsWith('/api/v2/serviceability/')) {
      const pin = u.pathname.split('/').pop();
      return json(200, { status: pin !== '999999', pincode: Number(pin), remark: '', details: { cod: true, max_cod_amount: 25000, forward_pickup: true, forward_drop: pin !== '999999', city: 'Guntur', state: 'AP' } });
    }
    if (u.pathname === '/api/v2/addresses') return json(200, { data: ek.addresses });
    if (u.pathname === '/api/v2/address') {
      ek.addresses.push({ ...body, alias: body.alias, pincode: body.pincode });
      return json(200, { status: true, alias: body.alias, remark: 'ok' });
    }
    if (u.pathname === '/data/pricing/estimate') {
      const wg = Math.max(1, Number(body?.weight) || 1000);
      const base = wg <= 2000 ? 90 : 90 + 35 * Math.ceil((wg - 2000) / 1000);
      return json(200, { total: Number((base * 1.18).toFixed(2)), billingWeight: wg, volumetricWeight: wg, zone: 'Z1' });
    }
    if (u.pathname === '/api/v1/package/create') {
      // EKART's real reply while the account is not onboarded (captured from production on 15 Nov 2026)
      if (ek.blocked) return json(400, { statusCode: 400, code: 'x', message: 'SWIFT_VALIDATION_EXCEPTION', description: 'Shipment creation is blocked. Please complete the onboarding process to start shipping or contact your account manager.', severity: 'ERROR' });
      if (ek.walletInsufficient) return json(400, { statusCode: 400, code: 'x', message: 'SWIFT_VALIDATION_EXCEPTION', description: 'Could not create prepaid Shipment. You don\'t have enough balance in your wallet to create this shipment. Please recharge wallet!', severity: 'ERROR' });
      const id = '500999A' + (Object.keys(ek.shipments).length + 1000);
      ek.shipments[id] = body; return json(200, { status: true, remark: 'Successfully created shipment', tracking_id: id, vendor: 'EKART', barcodes: { wbn: 'W' + id, order: body.order_number } });
    }
    if (u.pathname.startsWith('/api/v1/track/')) { const id = u.pathname.split('/').pop(); return json(200, ek.track[id] || { _id: id, track: { status: 'Pickup Pending', ctime: Date.now(), desc: 'Booked' } }); }
    if (u.pathname === '/api/v1/package/label') return json(200, {});
    if (u.pathname === '/data/pricing/estimate') {
      // same contract rate card as EKART's real estimator: ₹90 up to 2 kg, ₹35 per extra kg, 18% GST
      if (ek.estimateDown) return json(500, { message: 'estimate service down' });
      const billable = Math.max(Number(body.weight), Math.ceil(Number(body.length) * Number(body.width) * Number(body.height) / 5));
      const base = billable <= 2000 ? 90 : 90 + 35 * Math.ceil((billable - 2000) / 1000);
      return json(200, { type: 'WEIGHT_BASED', zone: 'B', billingWeight: billable.toFixed(2), shippingCharge: base.toFixed(2), taxes: (base * 0.18).toFixed(2), total: (base * 1.18).toFixed(2) });
    }
    return json(404, { message: 'unmocked ' + u.pathname });
  }
  return json(404, { message: 'unexpected host ' + u.host });
};

const fn = require(path.join(FN_DIR, 'lib/index.js'));
const settlement = require(path.join(FN_DIR, 'lib/settlement.js'));
const { store } = fake;
const get = (p) => store.get(p);
const results = [];
const check = (id, title, pass, evidence) => { results.push({ id, title, pass: !!pass, evidence }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${title}\n        -> ${evidence}`); };
const call = async (name, auth, data) => { try { return { ok: true, data: await fn[name].run({ auth, data, rawRequest: { ip: '1.1.1.1' } }) }; } catch (e) { return { ok: false, err: `${e.code || ''} ${e.message}` }; } };
const http = (name, body, headers = {}) => new Promise((resolve) => {
  const raw = JSON.stringify(body);
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, send(b) { resolve({ code: this.statusCode, body: b }); }, json(b) { resolve({ code: this.statusCode, body: b }); }, set() { return this; }, setHeader() {}, getHeader() {}, end() { resolve({ code: this.statusCode }); }, on() {} };
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const req = { method: 'POST', headers: h, body, rawBody: Buffer.from(raw), get: (k) => h[k.toLowerCase()], header: (k) => h[k.toLowerCase()], url: '/', path: '/' };
  fn[name](req, res);
});
const signCf = (body) => { const ts = String(Date.now()); const sig = crypto.createHmac('sha256', 'cfsk_test_secret').update(ts + JSON.stringify(body)).digest('base64'); return { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts }; };
const tok = (uid, extra = {}) => ({ uid, token: { email_verified: true, email: `${uid}@test.in`, ...extra } });
const ADDR = { name: 'Ramesh', phone: '9876543210', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001' };
const vendorOrder = (o, v) => get(`orders/${o}/vendor_orders/${v}`);
const wallet = (v) => get(`vendor_wallets/${v}`) || {};
const ledger = () => [...store.entries()].filter(([k]) => k.startsWith('financial_ledger/')).map(([, v]) => v);

(async () => {
  // ---------- seed ----------
  store.set('users/admin1', { uid: 'admin1', email: 'tagoresubhash2001@gmail.com', name: 'Admin', role: 'super_admin', status: 'active' });
  fake.users.set('admin1', { uid: 'admin1', email: 'tagoresubhash2001@gmail.com', metadata: {} });
  const ADMIN = tok('admin1', { email: 'tagoresubhash2001@gmail.com' });
  await call('provisionBioCartOwner', ADMIN, {});
  const vamsi = (await call('createVendorAccount', ADMIN, { businessName: 'Vamsi Farms', ownerName: 'Vamsi', email: 'vamsi@farms.in', phone: '9000000001', commissionRate: 15 })).data.uid;
  const ravi = (await call('createVendorAccount', ADMIN, { businessName: 'Ravi Organics', ownerName: 'Ravi', email: 'ravi@org.in', phone: '9000000002', commissionRate: 20 })).data.uid;
  store.set('vendors/suspended1', { id: 'suspended1', storeName: 'Old Seller', status: 'suspended', commission: { baseRateBps: 1000 } });
  const P = (id, name, price, vendorId, extra = {}) => { store.set(`products/${id}`, { id, name, price, mrp: price, vendorId, active: true, approvalStatus: 'approved', category: 'Food', ...extra }); store.set(`inventory/${id}`, { productId: id, vendorId, availableQuantity: 5, quantity: 5, reservedQuantity: 0 }); };
  P('rice', 'Organic Rice', 100, 'biocart'); P('honey', 'Organic Honey', 900, vamsi); P('oil', 'Cold Pressed Oil', 700, ravi);
  P('ghee', 'Pending Ghee', 400, vamsi, { approvalStatus: 'pending', source: 'vendor_created' }); P('old', 'Old Item', 300, 'suspended1');

  const noCommission = await call('quoteOrder', null, { items: [{ productId: 'rice', quantity: 1 }] });
  check('R1', 'Product of a vendor with no commission set cannot be sold', !noCommission.ok, noCommission.err || 'quoted');
  await call('updateVendorCommercials', ADMIN, { vendorId: 'biocart', commissionRate: 10 });

  // ---------- quotes ----------
  const q1 = await call('quoteOrder', null, { items: [{ productId: 'rice', quantity: 1 }] });
  check('R3', '₹100 cart → ₹99 shipping, customer pays ₹199, no GST added', q1.ok && q1.data.shippingAmount === 99 && q1.data.totalAmount === 199 && q1.data.taxAmount === 0, JSON.stringify(q1.data && { sub: q1.data.subtotal, ship: q1.data.shippingAmount, total: q1.data.totalAmount }));
  const cart = [{ productId: 'honey', quantity: 1 }, { productId: 'oil', quantity: 1 }];
  const q2 = await call('quoteOrder', null, { items: cart });
  check('R3', '₹1,600 cart → free shipping, total ₹1,600', q2.ok && q2.data.shippingAmount === 0 && q2.data.totalAmount === 1600, JSON.stringify(q2.data && { ship: q2.data.shippingAmount, total: q2.data.totalAmount }));
  P('edge', 'Edge Item', 1498, vamsi);
  const q3 = await call('quoteOrder', null, { items: [{ productId: 'edge', quantity: 1 }] });
  store.set('products/edge', { ...get('products/edge'), price: 1499 });
  const q4 = await call('quoteOrder', null, { items: [{ productId: 'edge', quantity: 1 }] });
  check('R3', '₹1,498 → ₹99 shipping; ₹1,499 → free', q3.data?.shippingAmount === 99 && q4.data?.shippingAmount === 0, `1498→${q3.data?.shippingAmount}, 1499→${q4.data?.shippingAmount}`);
  const qs = await call('quoteOrder', null, { items: [{ productId: 'old', quantity: 1 }] });
  const qp = await call('quoteOrder', null, { items: [{ productId: 'ghee', quantity: 1 }] });
  check('BC-ADM-021/032', 'Suspended-vendor and unapproved products are rejected', !qs.ok && !qp.ok, `suspended: ${qs.err} | pending: ${qp.err}`);

  // ---------- create order ----------
  const CUST = tok('cust1');
  const o1 = await call('createOrder', CUST, { items: cart, shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000001' });
  const oid = o1.data?.orderId;
  const order = get(`orders/${oid}`);
  check('BC-BIZ-008/009', 'Order created as awaiting_payment with 2 vendor sub-orders', o1.ok && order?.status === 'awaiting_payment' && vendorOrder(oid, vamsi) && vendorOrder(oid, ravi), `${oid} status=${order?.status} err=${o1.err || ''}`);
  check('LOGIC-01 timing', 'No wallet/ledger money before payment', !(wallet(vamsi).pending > 0) && ledger().length === 0, `vamsi pending=${wallet(vamsi).pending || 0}, ledger entries=${ledger().length}`);
  check('BC-VEN-048', 'Stock reserved (not sold) while waiting for payment', get('inventory/honey').availableQuantity === 4 && get('inventory/honey').reservedQuantity === 1 && get('inventory/honey').quantity === 5, JSON.stringify(get('inventory/honey')));
  check('BC-VEN-071', 'Vendor sub-order has the delivery address snapshot + userId', vendorOrder(oid, vamsi)?.fulfilment?.zip === '522001' && vendorOrder(oid, vamsi)?.userId === 'cust1', JSON.stringify(vendorOrder(oid, vamsi)?.fulfilment));
  const o1b = await call('createOrder', CUST, { items: cart, shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000001' });
  check('BC-CUS-059', 'Same checkout submitted twice → same order, stock unchanged', o1b.data?.orderId === oid && get('inventory/honey').availableQuantity === 4, `second=${o1b.data?.orderId} reused=${o1b.data?.reused}`);
  const bad = await call('createOrder', CUST, { items: cart, shippingAddress: { ...ADDR, zip: '999999' }, paymentMethod: 'cashfree', checkoutId: 'chk_0000002' });
  check('BC-SHP-003', 'Unserviceable PIN (EKART says no) is rejected', !bad.ok, bad.err);
  const cod = await call('createOrder', CUST, { items: cart, shippingAddress: ADDR, paymentMethod: 'cod', checkoutId: 'chk_0000003' });
  check('R4', 'COD rejected while admin COD switch is OFF', !cod.ok, cod.err);

  // ---------- payment ----------
  const s1 = await call('createCashfreeOrder', CUST, { orderId: oid });
  check('BC-PAY-002/003', 'Real Cashfree order created with server amount ₹1600, session returned', s1.ok && s1.data.paymentSessionId === 'session_' + oid && cf.orders[oid].order_amount === 1600, `amount sent=${cf.orders[oid]?.order_amount} session=${s1.data?.paymentSessionId} err=${s1.err || ''}`);
  const s1b = await call('createCashfreeOrder', CUST, { orderId: oid });
  check('BC-CUS-060', 'Retrying payment reuses the same Cashfree order (no second charge)', s1b.data?.paymentSessionId === s1.data?.paymentSessionId && cf.calls.filter((c) => c === 'POST /pg/orders').length === 1, `POST /orders calls=${cf.calls.filter((c) => c === 'POST /pg/orders').length}`);
  const other = await call('createCashfreeOrder', tok('intruder'), { orderId: oid });
  check('BC-SEC', "Another customer cannot start payment for someone's order", !other.ok, other.err);
  const v0 = await call('verifyCashfreePayment', CUST, { orderId: oid });
  check('BC-PAY-009', 'Before paying, verify says PENDING and books nothing', v0.data?.success === false && !get(`orders/${oid}`).financialsAllocated, JSON.stringify(v0.data));
  const evt = { type: 'PAYMENT_SUCCESS_WEBHOOK', event_time: '2026-11-06T10:00:00', data: { order: { order_id: oid, order_amount: 1600, order_currency: 'INR' }, payment: { cf_payment_id: 'P1', payment_status: 'SUCCESS' } } };
  const forged = await http('cashfreePaymentWebhook', evt, {});
  const forged2 = await http('cashfreePaymentWebhook', evt, { 'x-webhook-signature': 'abc', 'x-webhook-timestamp': String(Date.now()) });
  check('BC-PAY-005', 'Unsigned / wrongly signed webhook rejected (401), order untouched', forged.code === 401 && forged2.code === 401 && !get(`orders/${oid}`).financialsAllocated, `unsigned=${forged.code} badSig=${forged2.code}`);
  // customer pays → Cashfree marks PAID → signed webhook
  cf.orders[oid].order_status = 'PAID';
  const w1 = await http('cashfreePaymentWebhook', evt, signCf(evt));
  const w2 = await http('cashfreePaymentWebhook', evt, signCf(evt));
  const paid = get(`orders/${oid}`);
  check('BC-PAY-006/007', 'Signed webhook confirms order once; duplicate webhook ignored', w1.code === 200 && paid.financialsAllocated && paid.status === 'confirmed' && paid.paymentStatus === 'paid' && ledger().filter((e) => e.entryType === 'vendor_sale_credit').length === 2, `w1=${w1.code} w2=${JSON.stringify(w2.body)} status=${paid.status}`);
  check('Stock', 'After payment stock is sold (reserved→sold), not double-deducted', get('inventory/honey').availableQuantity === 4 && get('inventory/honey').reservedQuantity === 0 && get('inventory/honey').quantity === 4, JSON.stringify(get('inventory/honey')));
  const vo = vendorOrder(oid, vamsi), ro = vendorOrder(oid, ravi);
  check('R1', 'Vamsi 15% on ₹900 → ₹765 vendor / ₹135 BioCart; Ravi 20% on ₹700 → ₹560 / ₹140', vo.vendorPayablePaise === 76500 && vo.commissionPaise === 13500 && ro.vendorPayablePaise === 56000 && ro.commissionPaise === 14000, `vamsi ${vo.vendorPayablePaise}/${vo.commissionPaise}, ravi ${ro.vendorPayablePaise}/${ro.commissionPaise}`);
  check('R2', 'Gateway fee not estimated; marked pending reconciliation; vendor share untouched', paid.financialSummary.gatewayFeeStatus === 'pending_reconciliation' && vo.vendorPayablePaise === 76500, `vendor share=${vo.vendorPayablePaise}`);
  // Rule 8: the estimated EKART charge is held from the vendor's share the moment the order is paid.
  // "Organic Honey" has no weight on record → 1000 g assumed + 50 g packing = 1050 g → ₹90 + 18% = ₹106.20.
  const holdEntry = ledger().find((e) => e.entryType === 'courier_charge_held' && e.vendorId === vamsi);
  check('COURIER-HOLD', 'Paid order: ₹106.20 courier estimate held from vendor share (₹765 − ₹106.20 = ₹658.80 pending); flagged as incomplete (no weight)',
    vo.courier?.status === 'held_estimate' && vo.courier?.estimatedChargePaise === 10620 && vo.courierChargePaise === 10620 && vo.courierEstimateIncomplete === true && holdEntry?.amountPaise === 10620 && wallet(vamsi).pending === 65880,
    `status=${vo.courier?.status} est=${vo.courier?.estimatedChargePaise} pending=${wallet(vamsi).pending} ledger=${holdEntry?.entryType}:${holdEntry?.amountPaise}`);
  check('COURIER-SNAPSHOT', 'Rates used are copied onto the vendor order', vo.courier?.ratesSnapshot?.upTo2kg === 90 && vo.courier?.ratesSnapshot?.additionalPerKg === 35 && vo.courier?.ratesSnapshot?.gstPercent === 18, JSON.stringify(vo.courier?.ratesSnapshot));
  const company = get('company_wallet/main') || {};
  check('LOGIC-02', 'Company wallet: commission ₹275 booked', company.commissionEarnedPaise === 27500, JSON.stringify(company));
  const pdfFile = [...fake.files.keys()].find((k) => k.endsWith(`invoices/cust1/${oid}.pdf`));
  const pdfText = pdfFile ? fake.files.get(pdfFile).toString('latin1') : '';
  check('LOGIC-11 / R8 / R9', 'Order-confirmation PDF created after payment (Bill of Supply, no fake GSTIN); WhatsApp skipped while disabled',
    !!get(`orders/${oid}`).pdfUrl && pdfText.startsWith('%PDF') && !pdfText.includes('36AABCS1429B1Z8') && get(`notification_events/${oid}_order_confirmed`)?.status === 'skipped_disabled',
    `pdfUrl=${!!get(`orders/${oid}`).pdfUrl} pdfBytes=${pdfText.length} whatsapp=${get(`notification_events/${oid}_order_confirmed`)?.status}`);

  // ---------- vendor fulfilment ----------
  const VAMSI = tok(vamsi), RAVI = tok(ravi);
  const hijack = await call('updateVendorOrderStatus', RAVI, { orderId: oid, vendorId: vamsi, newStatus: 'accepted' });
  check('BC-VEN-017', "Vendor cannot act on another vendor's sub-order", !hijack.ok, hijack.err);
  const skip = await call('updateVendorOrderStatus', VAMSI, { orderId: oid, vendorId: vamsi, newStatus: 'packed' });
  const fakeDeliver = await call('updateVendorOrderStatus', VAMSI, { orderId: oid, vendorId: vamsi, newStatus: 'delivered' });
  check('BC-VEN-070/069', 'Lifecycle enforced: no skipping, vendor cannot mark delivered', !skip.ok && !fakeDeliver.ok, `skip: ${skip.err} | delivered: ${fakeDeliver.err}`);
  for (const st of ['accepted', 'processing', 'packed']) await call('updateVendorOrderStatus', VAMSI, { orderId: oid, vendorId: vamsi, newStatus: st });
  const noAlias = await call('createEkartShipment', VAMSI, { orderNumber: oid, vendorId: vamsi, weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  store.set(`vendors/${vamsi}`, { ...get(`vendors/${vamsi}`), addresses: { pickupAddress: { line1: 'Farm Road 1', city: 'Tenali', state: 'AP', pincode: '522201' } } });
  const reg = await call('registerEkartPickupAddress', ADMIN, { vendorId: vamsi });
  const cust2 = await call('createEkartShipment', CUST, { orderNumber: oid, vendorId: vamsi, weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const ship = await call('createEkartShipment', VAMSI, { orderNumber: oid, vendorId: vamsi, weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const ship2 = await call('createEkartShipment', VAMSI, { orderNumber: oid, vendorId: vamsi, weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const awb = ship.data?.waybill;
  const sentPayload = ek.shipments[awb] || {};
  check('BC-SHP-001/004/006', 'Real EKART booking: pickup alias required, only owner vendor, AWB from EKART, no double booking', !noAlias.ok && reg.ok && !cust2.ok && ship.ok && awb?.startsWith('500999A') && ship2.data?.waybill === awb && Object.keys(ek.shipments).length === 1,
    `noAlias=${noAlias.err?.slice(0, 60)} | customer=${cust2.err?.slice(0, 40)} | reg=${reg.ok || reg.err} | ship=${ship.ok || ship.err} | awb=${awb} | bookings=${Object.keys(ek.shipments).length}`);
  check('BC-SHP-005', 'EKART payload uses order address + prepaid + COD 0', sentPayload.drop_location?.pin === 522001 && sentPayload.payment_mode === 'Prepaid' && sentPayload.cod_amount === 0 && sentPayload.pickup_location?.name === get(`vendors/${vamsi}`).ekartPickupAlias, JSON.stringify({ drop: sentPayload.drop_location, mode: sentPayload.payment_mode, pickup: sentPayload.pickup_location }));
  const voShipped = vendorOrder(oid, vamsi);
  check('COURIER-ACTUAL', 'Booking replaces the estimate with the real charge (1 kg, 20×15×10 → ₹106.20 from EKART price service); EKART never sees a fake GSTIN',
    voShipped.courier?.status === 'held_actual' && voShipped.courier?.actualChargePaise === 10620 && voShipped.courier?.actualSource === 'ekart_pricing_estimate' && voShipped.courierChargePaise === 10620 && sentPayload.seller_gst_tin === '' && sentPayload.consignee_gst_amount === 0,
    `status=${voShipped.courier?.status} actual=${voShipped.courier?.actualChargePaise} source=${voShipped.courier?.actualSource} gst_tin="${sentPayload.seller_gst_tin}"`);
  check('Status', 'Sub-order shipped; parent partially shipped', vendorOrder(oid, vamsi).status === 'shipped' && get(`orders/${oid}`).status === 'partially_shipped', `${vendorOrder(oid, vamsi).status} / ${get(`orders/${oid}`).status}`);

  // EKART says Delivered → webhook (unsigned is fine: we re-read from EKART API)
  ek.track[awb] = { _id: awb, track: { status: 'Delivered', ctime: Date.now(), desc: 'Delivered Successfully', details: [{ status: 'Picked Up', ctime: Date.now() - 86400000, desc: 'Picked' }, { status: 'Delivered', ctime: Date.now(), desc: 'Delivered Successfully' }] } };
  const fakeHook = await http('ekartWebhook', { id: 'NOT_A_REAL_AWB', status: 'Delivered' });
  await http('ekartWebhook', { id: awb, status: 'Delivered' });
  check('LOGIC-13/17', 'Delivery comes from EKART tracking API; vendor earnings → available', vendorOrder(oid, vamsi).status === 'delivered' && vendorOrder(oid, vamsi).earnings.state === 'eligible' && wallet(vamsi).available === 65880 && wallet(vamsi).pending === 0,
    `forged hook=${fakeHook.code}; vamsi status=${vendorOrder(oid, vamsi).status} earnings=${vendorOrder(oid, vamsi).earnings.state} wallet=${JSON.stringify({ p: wallet(vamsi).pending, a: wallet(vamsi).available })}`);

  // Ravi rejects → partial refund via Cashfree, idempotent
  await call('updateVendorOrderStatus', RAVI, { orderId: oid, vendorId: ravi, newStatus: 'accepted' });
  const rej = await call('updateVendorOrderStatus', RAVI, { orderId: oid, vendorId: ravi, newStatus: 'rejected', rejectionReason: 'Out of stock at farm' });
  const rej2 = await call('processOrderRefund', ADMIN, { orderId: oid, vendorId: ravi, reason: 'duplicate click' });
  const refundCalls = Object.values(cf.refunds);
  const releaseEntry = ledger().find((e) => e.entryType === 'courier_charge_released' && e.vendorId === ravi);
  check('COURIER-RELEASE', 'Cancelled before shipping → courier hold fully released, seller owes nothing',
    releaseEntry?.amountPaise === -10620 && vendorOrder(oid, ravi).courier?.status === 'released' && (wallet(ravi).pending || 0) === 0 && (wallet(ravi).adjustmentDue || 0) === 0,
    `release=${releaseEntry?.amountPaise} status=${vendorOrder(oid, ravi).courier?.status} pending=${wallet(ravi).pending} adjustmentDue=${wallet(ravi).adjustmentDue || 0}`);
  check('BC-RET-002/007, BC-PAY-012', 'Vendor reject → Cashfree refund ₹700 once, stock back, Ravi share reversed', rej.ok && refundCalls.length === 1 && refundCalls[0].refund_amount === 700 && get('inventory/oil').availableQuantity === 5 && (wallet(ravi).pending || 0) === 0 && rej2.data?.refundId === rej.data?.refund?.refundId,
    `refunds=${JSON.stringify(refundCalls.map((r) => r.refund_amount))} oilStock=${get('inventory/oil').availableQuantity} raviPending=${wallet(ravi).pending} order=${get(`orders/${oid}`).status}/${get(`orders/${oid}`).paymentStatus}`);
  check('Status', 'Parent becomes delivered once remaining seller delivered', get(`orders/${oid}`).status === 'delivered', get(`orders/${oid}`).status);
  const refundEvt = { type: 'REFUND_STATUS_WEBHOOK', event_time: 't2', data: { refund: { refund_id: refundCalls[0].refund_id, order_id: oid, refund_status: 'SUCCESS', cf_refund_id: 'CFR1' } } };
  await http('cashfreePaymentWebhook', refundEvt, signCf(refundEvt));
  check('BC-RET-014', 'Refund marked success only from signed Cashfree refund event', get(`refunds/${refundCalls[0].refund_id}`)?.status === 'success', get(`refunds/${refundCalls[0].refund_id}`)?.status);

  // ---------- settlement ----------
  const thisWeek = await settlement.runSettlementCycle(new Date(), 'test');
  const nextTue = new Date(Date.now() + 8 * 86400000);
  const r = await settlement.runSettlementCycle(nextTue, 'test');
  const sid = `${r.cycleId}_${vamsi}`;
  const st = get(`vendor_settlements/${sid}`);
  const again = await settlement.runSettlementCycle(nextTue, 'test');
  check('LOGIC-06/07/08', 'Delivered order settles in the next Tue–Mon cycle, once, for share − courier charge (₹765 − ₹106.20 = ₹658.80)', st?.status === 'ready_for_payment' && st.amountPaise === 65880 && again.skipped === 'already_completed' && wallet(vamsi).settling === 65880 && wallet(vamsi).available === 0,
    `current cycle created=${thisWeek.created}; next ${r.cycleId}: ${st?.status} ₹${st?.amount}; rerun=${again.skipped}`);
  check('LOGIC-06', 'Scheduler is Tuesday 17:00 Asia/Kolkata', fn.tuesdayVendorSettlement.__endpoint?.scheduleTrigger?.schedule === '0 17 * * 2' && fn.tuesdayVendorSettlement.__endpoint?.scheduleTrigger?.timeZone === 'Asia/Kolkata', JSON.stringify(fn.tuesdayVendorSettlement.__endpoint?.scheduleTrigger));
  const wrongAmt = await call('markSettlementPaid', ADMIN, { settlementId: sid, utr: 'AXIS1234567', paidOn: '2026-11-17', amountPaise: 70000 });
  const vendorPays = await call('markSettlementPaid', VAMSI, { settlementId: sid, utr: 'AXIS1234567', paidOn: '2026-11-17', amountPaise: 65880 });
  const payOk = await call('markSettlementPaid', ADMIN, { settlementId: sid, utr: 'AXIS1234567', paidOn: '2026-11-17', amountPaise: 65880 });
  const payTwice = await call('markSettlementPaid', ADMIN, { settlementId: sid, utr: 'AXIS1234567', paidOn: '2026-11-17', amountPaise: 65880 });
  check('R7 / BC-FIN-026/029', 'Manual payout: exact amount + UTR, admin only, once', !wrongAmt.ok && !vendorPays.ok && payOk.ok && !payTwice.ok && wallet(vamsi).paidOut === 65880 && wallet(vamsi).settling === 0 && vendorOrder(oid, vamsi).earnings.state === 'settled',
    `wrongAmt=${wrongAmt.err?.slice(0, 50)} | vendor=${vendorPays.err?.slice(0, 40)} | twice=${payTwice.err?.slice(0, 50)} | paidOut=${wallet(vamsi).paidOut}`);
  const retry = await call('retryVendorPayout', ADMIN, { settlementId: sid });
  check('No fake payouts', 'Automatic payout path refuses (no fabricated UTR)', !retry.ok, retry.err);

  // refund after settlement → deducted next cycle
  const late = await call('processOrderRefund', ADMIN, { orderId: oid, vendorId: vamsi, reason: 'Damaged on arrival', restock: false });
  check('BC-FIN-018 / R5', 'Refund after payout → vendor adjustment due (deducted next cycle)', late.ok && wallet(vamsi).adjustmentDue === 76500, `adjustmentDue=${wallet(vamsi).adjustmentDue} err=${late.err || ''}`);

  // ---------- cancellation / expiry ----------
  const o2 = await call('createOrder', CUST, { items: [{ productId: 'rice', quantity: 2 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000010' });
  await call('createCashfreeOrder', CUST, { orderId: o2.data.orderId });
  store.set(`orders/${o2.data.orderId}`, { ...get(`orders/${o2.data.orderId}`), reservationExpiresAt: '2020-01-01T00:00:00.000Z' });
  await fn.releaseExpiredReservations.run({});
  check('BC-VEN-048/049', 'Unpaid order expires, Cashfree order terminated, stock returned', get(`orders/${o2.data.orderId}`).status === 'payment_expired' && get('inventory/rice').availableQuantity === 5 && cf.orders[o2.data.orderId].order_status === 'TERMINATED', `status=${get(`orders/${o2.data.orderId}`).status} rice=${get('inventory/rice').availableQuantity}`);
  const o3 = await call('createOrder', CUST, { items: [{ productId: 'rice', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000011' });
  await call('createCashfreeOrder', CUST, { orderId: o3.data.orderId });
  cf.orders[o3.data.orderId].order_status = 'PAID';
  await call('verifyCashfreePayment', CUST, { orderId: o3.data.orderId });
  const cx = await call('cancelOrder', CUST, { orderId: o3.data.orderId, reason: 'Changed mind' });
  const refund3 = Object.values(cf.refunds).find((x) => String(x.refund_id) === cx.data?.refund?.refundId);
  check('BC-RET-001/006/007', 'Customer cancel before packing → full refund ₹199 incl. shipping, stock restored', cx.ok && refund3?.refund_amount === 199 && get('inventory/rice').availableQuantity === 5 && get(`orders/${o3.data.orderId}`).status === 'cancelled', `refund=${refund3?.refund_amount} rice=${get('inventory/rice').availableQuantity} status=${get(`orders/${o3.data.orderId}`).status}`);
  const cxShipped = await call('cancelOrder', CUST, { orderId: oid, reason: 'late' });
  check('BC-RET-004', 'Customer cannot cancel after shipping', !cxShipped.ok, cxShipped.err);

  // ---------- owner's business rules (Nov 2026) ----------
  const payFor = async (id) => { await call('createCashfreeOrder', CUST, { orderId: id }); cf.orders[id].order_status = 'PAID'; return call('verifyCashfreePayment', CUST, { orderId: id }); };
  const audits = () => [...store.entries()].filter(([k]) => k.startsWith('audit_logs/')).map(([, v]) => v);

  // Rule 4: commission is per vendor, fixed when the vendor is created; the vendor login is linked.
  check('RULE-4', 'Vendor created with 15% → vendor doc linked to its login (ownerUid) and commission stored; BioCart\'s own vendor pays commission too',
    get(`vendors/${vamsi}`).ownerUid === vamsi && get(`users/${vamsi}`).role === 'vendor' && get(`vendors/${vamsi}`).commission?.baseRateBps === 1500 && get('vendors/biocart').commission?.baseRateBps === 1000,
    `ownerUid ok=${get(`vendors/${vamsi}`).ownerUid === vamsi} role=${get(`users/${vamsi}`).role} bps=${get(`vendors/${vamsi}`).commission?.baseRateBps} biocart bps=${get('vendors/biocart').commission?.baseRateBps}`);

  // Rule 8 example: ₹1000 product, 20% commission, 1.5 kg parcel → vendor payout ₹693.80. Delivery fee ₹99 stays with BioCart.
  P('r8', 'Rule Eight Millet 1.45 kg', 1000, ravi, { weightGrams: 1450, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const raviPendingBefore = wallet(ravi).pending || 0;
  const shipIncomeBefore = (get('company_wallet/main') || {}).shippingIncomePaise || 0;
  const o8 = await call('createOrder', CUST, { items: [{ productId: 'r8', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000020' });
  await payFor(o8.data.orderId);
  const v8 = vendorOrder(o8.data.orderId, ravi);
  check('RULE-8', '₹1000, 20% commission, 1.5 kg → commission ₹200, share ₹800, courier held ₹106.20, payout ₹693.80',
    v8.commissionPaise === 20000 && v8.vendorPayablePaise === 80000 && v8.courier.estimatedGrams === 1500 && v8.courier.billableGrams === 1500 && v8.courierChargePaise === 10620 && v8.netPayoutPaise === 69380 && (wallet(ravi).pending || 0) - raviPendingBefore === 69380 && v8.courierEstimateIncomplete === false,
    `commission=${v8.commissionPaise} share=${v8.vendorPayablePaise} grams=${v8.courier.estimatedGrams} courier=${v8.courierChargePaise} payout=${v8.netPayoutPaise} walletDelta=${(wallet(ravi).pending || 0) - raviPendingBefore}`);
  check('RULE-5', '₹99 delivery fee (order below ₹1,499) is paid by the customer and kept by BioCart, not the vendor',
    get(`orders/${o8.data.orderId}`).shippingAmountPaise === 9900 && get(`orders/${o8.data.orderId}`).totalAmountPaise === 109900 && (get('company_wallet/main').shippingIncomePaise || 0) - shipIncomeBefore === 9900,
    `shipping=${get(`orders/${o8.data.orderId}`).shippingAmountPaise} total=${get(`orders/${o8.data.orderId}`).totalAmountPaise} companyShippingDelta=${(get('company_wallet/main').shippingIncomePaise || 0) - shipIncomeBefore}`);

  // Booking adjusts the hold to the real charge: packed heavier (2.1 kg) → ₹147.50, ₹41.30 more held.
  for (const st2 of ['accepted', 'processing', 'packed']) await call('updateVendorOrderStatus', RAVI, { orderId: o8.data.orderId, vendorId: ravi, newStatus: st2 });
  store.set(`vendors/${ravi}`, { ...get(`vendors/${ravi}`), addresses: { pickupAddress: { addressLine1: 'Mill Road 4', city: 'Tenali', state: 'AP', pinCode: '522201' } } });
  await call('registerEkartPickupAddress', ADMIN, { vendorId: ravi });
  const ship8 = await call('createEkartShipment', RAVI, { orderNumber: o8.data.orderId, vendorId: ravi, weightGrams: 2100, lengthCm: 20, widthCm: 15, heightCm: 10 });
  const v8b = vendorOrder(o8.data.orderId, ravi);
  const adj = ledger().find((e) => e.entryType === 'courier_charge_adjusted' && e.orderId === o8.data.orderId);
  check('RULE-8 adjust', 'Booked at 2.1 kg → real charge ₹147.50 replaces the ₹106.20 estimate (+₹41.30 held); payout ₹652.50',
    ship8.ok && v8b.courier.status === 'held_actual' && v8b.courierChargePaise === 14750 && adj?.amountPaise === 4130 && v8b.netPayoutPaise === 65250 && (wallet(ravi).pending || 0) - raviPendingBefore === 65250,
    `ok=${ship8.ok} ${ship8.err || ''} courier=${v8b.courierChargePaise} adj=${adj?.amountPaise} payout=${v8b.netPayoutPaise} walletDelta=${(wallet(ravi).pending || 0) - raviPendingBefore}`);

  // Admin marks delivered (courier proof) → payout becomes eligible for Tuesday; manual settlement run is admin-only and audited.
  const mdVendor = await call('adminMarkDelivered', RAVI, { orderId: o8.data.orderId, vendorId: ravi, reason: 'POD reference 12345 from EKART' });
  const md = await call('adminMarkDelivered', ADMIN, { orderId: o8.data.orderId, vendorId: ravi, reason: 'POD reference 12345 from EKART' });
  check('RULE-9 delivered', 'Only admin can mark delivered; payout (share − courier) then becomes ready for the Tuesday settlement',
    !mdVendor.ok && md.ok && vendorOrder(o8.data.orderId, ravi).earnings.state === 'eligible' && wallet(ravi).available === 65250,
    `vendor: ${mdVendor.err?.slice(0, 45)} | admin ok=${md.ok} state=${vendorOrder(o8.data.orderId, ravi).earnings.state} available=${wallet(ravi).available}`);
  const tmsVendor = await call('triggerManualSettlement', RAVI, {});
  const tms = await call('triggerManualSettlement', ADMIN, {});
  check('RULE-9 settlement', 'triggerManualSettlement: admin only, and written to the audit log',
    !tmsVendor.ok && tms.ok && audits().some((a) => a.action === 'settlement_cycle_run') && audits().some((a) => a.action === 'manual_delivery_confirmation'),
    `vendor: ${tmsVendor.err?.slice(0, 45)} | admin: ${JSON.stringify(tms.data || tms.err).slice(0, 120)} | audit entries=${audits().length}`);

  // Courier rates: admin-only; a change applies to NEW orders only.
  const ratesByVendor = await call('updateFinancialPolicy', RAVI, { courierRates: { upTo2kg: 100 } });
  const ratesByAdmin = await call('updateFinancialPolicy', ADMIN, { courierRates: { upTo2kg: 100 } });
  const o9 = await call('createOrder', CUST, { items: [{ productId: 'r8', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_0000021' });
  await payFor(o9.data.orderId);
  const v9 = vendorOrder(o9.data.orderId, ravi);
  check('RULE-8 rates', 'Rate card change (₹90 → ₹100): admin only; new order held at ₹118.00, the earlier order keeps its own rates',
    !ratesByVendor.ok && ratesByAdmin.ok && v9.courierChargePaise === 11800 && v9.courier.ratesSnapshot.upTo2kg === 100 && vendorOrder(o8.data.orderId, ravi).courier.ratesSnapshot.upTo2kg === 90 && vendorOrder(o8.data.orderId, ravi).courierChargePaise === 14750,
    `vendor: ${ratesByVendor.err?.slice(0, 40)} | new=${v9.courierChargePaise} (card ${v9.courier.ratesSnapshot.upTo2kg}) old=${vendorOrder(o8.data.orderId, ravi).courierChargePaise} (card ${vendorOrder(o8.data.orderId, ravi).courier.ratesSnapshot.upTo2kg})`);
  await call('updateFinancialPolicy', ADMIN, { courierRates: { upTo2kg: 90 } });

  // Rule 5: admin can change the free-delivery threshold or switch free delivery off.
  await call('updateFinancialPolicy', ADMIN, { freeShippingThreshold: 500 });
  const qT = await call('quoteOrder', null, { items: [{ productId: 'r8', quantity: 1 }] });
  await call('updateFinancialPolicy', ADMIN, { freeShippingThreshold: 1499, freeShippingEnabled: false });
  const qOff = await call('quoteOrder', null, { items: cart });
  await call('updateFinancialPolicy', ADMIN, { freeShippingEnabled: true });
  const qBack = await call('quoteOrder', null, { items: cart });
  check('RULE-5 admin', 'Threshold lowered to ₹500 → ₹1000 cart ships free; free delivery switched off → ₹1,600 cart pays ₹99; switched back on → free',
    qT.data?.shippingAmount === 0 && qOff.data?.shippingAmount === 99 && qBack.data?.shippingAmount === 0, `threshold500=${qT.data?.shippingAmount} off=${qOff.data?.shippingAmount} on=${qBack.data?.shippingAmount}`);

  // Rule 6: COD. Admin switch OFF always wins; when ON, COD is allowed unless a product switches it off.
  // Owner rule 20 Dec 2026: COD only for order totals of ₹999 or more.
  // Owner rule 21 Dec 2026: every product allows COD by default; the vendor can turn it off per product.
  P('codyes', 'COD Allowed Item', 1000, ravi, { codAllowed: true, weightGrams: 500 });
  P('codsmall', 'Small COD Item', 300, ravi, { codAllowed: true, weightGrams: 500 });
  P('coddefault', 'Product With No COD Setting', 1000, ravi, { weightGrams: 500 });
  P('codno', 'Vendor Turned COD Off', 300, ravi, { codAllowed: false, weightGrams: 500 });
  const qCodOff = await call('quoteOrder', null, { items: [{ productId: 'codyes', quantity: 1 }] });
  await call('updateFinancialPolicy', ADMIN, { codEnabled: true });
  const qCodOn = await call('quoteOrder', null, { items: [{ productId: 'codyes', quantity: 1 }] });
  const qCodDefault = await call('quoteOrder', null, { items: [{ productId: 'coddefault', quantity: 1 }] });
  const qCodMixed = await call('quoteOrder', null, { items: [{ productId: 'codyes', quantity: 1 }, { productId: 'codno', quantity: 1 }] });
  const codMixed = await call('createOrder', CUST, { items: [{ productId: 'codyes', quantity: 1 }, { productId: 'codno', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cod', checkoutId: 'chk_0000030' });
  check('RULE-6 default', 'A product with no COD setting allows COD (₹1,000 order, switch on)', qCodDefault.data?.codAvailable === true, `default=${qCodDefault.data?.codAvailable}`);
  const codOk = await call('createOrder', CUST, { items: [{ productId: 'codyes', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cod', checkoutId: 'chk_0000031' });
  const qCodSmall = await call('quoteOrder', null, { items: [{ productId: 'codsmall', quantity: 1 }] });
  const lowFloor = await call('updateFinancialPolicy', ADMIN, { codMinOrder: 500 });
  await call('updateFinancialPolicy', ADMIN, { codEnabled: false });
  // a second customer, so the per-customer order rate limit cannot be what refuses this
  const codAfterOff = await call('createOrder', tok('cust2'), { items: [{ productId: 'codyes', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cod', checkoutId: 'chk_0000032' });
  check('RULE-6 floor', 'COD below ₹999 is never offered (₹300 + ₹99 order), and admin cannot set the COD minimum below ₹999',
    qCodSmall.data?.codAvailable === false && !lowFloor.ok && /999/.test(lowFloor.err || ''), `small=${qCodSmall.data?.codAvailable} lowFloor=${lowFloor.ok || lowFloor.err}`);
  check('RULE-6', 'COD: OFF → not offered; ON → refused if any product has COD switched off; switched OFF again → refused even for a COD product',
    qCodOff.data?.codAvailable === false && qCodOn.data?.codAvailable === true && qCodMixed.data?.codAvailable === false && !codMixed.ok && codOk.ok && get(`orders/${codOk.data.orderId}`).paymentStatus === 'cod_pending' && !codAfterOff.ok && /Cash on Delivery/.test(codAfterOff.err),
    `off=${qCodOff.data?.codAvailable} on=${qCodOn.data?.codAvailable} mixed=${qCodMixed.data?.codAvailable} mixedOrder=${codMixed.err?.slice(0, 40)} codOrder=${codOk.ok ? get(`orders/${codOk.data.orderId}`).paymentStatus : codOk.err} afterOff=${codAfterOff.err?.slice(0, 70)}`);

  // Rule 7: the Cashfree fee is never taken from the vendor.
  check('RULE-7', 'No gateway-fee entry is ever booked against a vendor', ledger().filter((e) => /gateway/.test(e.entryType) && String(e.account || '').startsWith('vendor:')).length === 0, `vendor gateway entries=${ledger().filter((e) => /gateway/.test(e.entryType) && String(e.account || '').startsWith('vendor:')).length}`);

  // Rule 10: suspend instead of delete — the vendor stops selling, old orders stay.
  store.set(`vendors/${ravi}`, { ...get(`vendors/${ravi}`), status: 'suspended' });
  const qSusp = await call('quoteOrder', null, { items: [{ productId: 'r8', quantity: 1 }] });
  check('RULE-10', 'Suspended vendor cannot sell; their earlier orders and ledger stay intact',
    !qSusp.ok && !!vendorOrder(o8.data.orderId, ravi) && !!vendorOrder(oid, ravi) && ledger().some((e) => e.vendorId === ravi), `quote: ${qSusp.err?.slice(0, 60)} | old orders kept=${!!vendorOrder(o8.data.orderId, ravi) && !!vendorOrder(oid, ravi)}`);
  store.set(`vendors/${ravi}`, { ...get(`vendors/${ravi}`), status: 'active' });

  // Rule 1: admin-only functions refuse customers and vendors.
  const adminFns = [['updateFinancialPolicy', { codEnabled: true }], ['setCourierCharge', { orderId: oid, vendorId: vamsi, amount: 1, reason: 'testing access' }], ['markSettlementPaid', { settlementId: 'x', utr: 'U', paidOn: '2026-11-17', amountPaise: 1 }], ['createVendorAccount', { businessName: 'X', ownerName: 'X', email: 'x@x.in', phone: '9000000009', commissionRate: 10 }], ['processOrderRefund', { orderId: oid, reason: 'testing access' }], ['updateVendorCommercials', { vendorId: vamsi, commissionRate: 1 }]];
  const denied = [];
  for (const [name, data] of adminFns) for (const who of [CUST, VAMSI]) { const r2 = await call(name, who, data); denied.push(`${name}:${r2.ok ? 'ALLOWED' : 'denied'}`); }
  check('RULE-1 admin-only', 'Admin functions refuse customer and vendor accounts', denied.every((d) => d.endsWith('denied')) && get(`vendors/${vamsi}`).commission.baseRateBps === 1500, [...new Set(denied)].join(' '));

  // Rule 13: EKART blocks bookings (onboarding) → the vendor gets EKART's full message, no fake AWB, order stays Packed.
  for (const st3 of ['accepted', 'processing', 'packed']) await call('updateVendorOrderStatus', RAVI, { orderId: o9.data.orderId, vendorId: ravi, newStatus: st3 });
  ek.blocked = true;
  const blockedShip = await call('createEkartShipment', RAVI, { orderNumber: o9.data.orderId, vendorId: ravi, weightGrams: 1500, lengthCm: 20, widthCm: 15, heightCm: 10 });
  ek.blocked = false;
  const sBlocked = get(`shipments/ekart_${o9.data.orderId}_${ravi}`) || {};
  check('RULE-13', 'EKART "complete onboarding" block → vendor sees EKART\'s full message; no AWB invented; order stays Packed; hold unchanged',
    !blockedShip.ok && /^failed-precondition /.test(blockedShip.err) && /Shipment creation is blocked\. Please complete the onboarding process/.test(blockedShip.err) && !sBlocked.awb && sBlocked.status === 'booking_failed' && /onboarding/.test(sBlocked.lastError || '') && vendorOrder(o9.data.orderId, ravi).status === 'packed' && !vendorOrder(o9.data.orderId, ravi).awbNumber && vendorOrder(o9.data.orderId, ravi).courierChargePaise === 11800,
    `err="${blockedShip.err}" | shipment=${sBlocked.status} awb=${sBlocked.awb || 'none'} | order=${vendorOrder(o9.data.orderId, ravi).status}`);

  // Regression (21 Dec 2026): EKART 400 wallet-balance rejection returns failed-precondition (never 503), weight & freight breakdown, and no stale booking lock on invalid phone
  ek.walletInsufficient = true;
  const walletShip = await call('createEkartShipment', RAVI, { orderNumber: o9.data.orderId, vendorId: ravi, weightGrams: 50000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  ek.walletInsufficient = false;
  const sWallet = get(`shipments/ekart_${o9.data.orderId}_${ravi}`) || {};
  check('EKART-WALLET', 'EKART wallet shortage → failed-precondition (not 503 unavailable) with weight + est. freight, booking_failed, order stays Packed',
    !walletShip.ok && /^failed-precondition /.test(walletShip.err) && /50\.00 kg/.test(walletShip.err) && /₹/.test(walletShip.err) && sWallet.status === 'booking_failed' && !sWallet.awb && Number(sWallet.estimatedEkartPaise) > 0 && vendorOrder(o9.data.orderId, ravi).status === 'packed',
    `err="${walletShip.err}" | estPaise=${sWallet.estimatedEkartPaise} | status=${sWallet.status}`);

  // Invalid delivery phone fails before creating a 120s booking lock
  const origVo = vendorOrder(o9.data.orderId, ravi);
  const badPhoneShipId = `shipments/ekart_BADPHONE_${ravi}`;
  store.set(`orders/BADPHONE`, { ...get(`orders/${o9.data.orderId}`), orderNumber: 'BADPHONE' });
  store.set(`orders/BADPHONE/vendor_orders/${ravi}`, { ...origVo, orderNumber: 'BADPHONE', fulfilment: { ...origVo.fulfilment, phone: '12345' } });
  const badPhoneRes = await call('createEkartShipment', RAVI, { orderNumber: 'BADPHONE', vendorId: ravi, weightGrams: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 });
  check('EKART-LOCK-CLEAN', 'Invalid delivery phone rejects before creating stale booking lock',
    !badPhoneRes.ok && /^failed-precondition /.test(badPhoneRes.err) && !get(badPhoneShipId),
    `err="${badPhoneRes.err}" | docExists=${!!get(badPhoneShipId)}`);
  store.delete('orders/BADPHONE');
  store.delete(`orders/BADPHONE/vendor_orders/${ravi}`);

  // ---------- targeted routing: one order across 3 vendors (launch-week Part 2) ----------
  const lakshmi = (await call('createVendorAccount', ADMIN, { businessName: 'Lakshmi Naturals', ownerName: 'Lakshmi', email: 'lakshmi@nat.in', phone: '9000000003', commissionRate: 10 })).data.uid;
  P('t3a', 'Vamsi Jaggery', 300, vamsi, { codAllowed: true, weightGrams: 500 });
  P('t3b', 'Ravi Millets', 300, ravi, { codAllowed: true, weightGrams: 500 });
  P('t3c', 'Lakshmi Turmeric', 300, lakshmi, { codAllowed: true, weightGrams: 500 });
  await call('updateFinancialPolicy', ADMIN, { codEnabled: true });
  const o3v = await call('createOrder', tok('cust3'), { items: [{ productId: 't3a', quantity: 1 }, { productId: 't3b', quantity: 2 }, { productId: 't3c', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cod', checkoutId: 'chk_0000300' });
  await call('updateFinancialPolicy', ADMIN, { codEnabled: false });
  const oid3v = o3v.data?.orderId;
  const subs3 = [vamsi, ravi, lakshmi].map((v) => vendorOrder(oid3v, v));
  const ownItems = (so, pid) => so && (so.items || []).length === 1 && so.items[0].productId === pid;
  check('ROUTE-3V split', 'Order with items from 3 vendors → 3 seller orders, each holding only that seller\'s item and the full delivery address',
    o3v.ok && ownItems(subs3[0], 't3a') && ownItems(subs3[1], 't3b') && ownItems(subs3[2], 't3c') && subs3.every((so) => so.fulfilment?.zip === '522001' && so.fulfilment?.phone && so.fulfilment?.address),
    `ok=${o3v.ok} ${o3v.err || ''} items=${subs3.map((so) => (so?.items || []).map((i) => i.productId).join('+')).join(' | ')}`);
  // Firestore triggers fire too (creation + any status change) — they must not add a second alert.
  for (const v of [vamsi, ravi, lakshmi]) {
    await fn.notifyVendorNewOrder.run({ params: { orderId: oid3v, vendorId: v }, data: { data: () => vendorOrder(oid3v, v) } });
    await fn.notifyVendorOrderStatus.run({ params: { orderId: oid3v, vendorId: v }, data: { before: { data: () => ({ ...vendorOrder(oid3v, v), status: 'awaiting_payment' }) }, after: { data: () => vendorOrder(oid3v, v) } } });
  }
  const notesFor = (uid) => [...store.entries()].filter(([k, n]) => k.startsWith('notifications/') && n.orderId === oid3v && n.userId === uid);
  const perVendor = [vamsi, ravi, lakshmi].map((v) => notesFor(v));
  check('ROUTE-3V notify', 'Each of the 3 vendors gets exactly ONE new-order notification, addressed to that vendor only',
    perVendor.every((list, i) => list.length === 1 && list[0][1].vendorId === [vamsi, ravi, lakshmi][i]) && [...store.entries()].filter(([k, n]) => k.startsWith('notifications/') && n.orderId === oid3v && n.vendorId).length === 3,
    perVendor.map((l) => l.length).join('/'));
  for (const v of [vamsi, ravi, lakshmi]) store.set(`vendor_push_tokens/${v}/tokens/t1`, { token: `fcm_${v}_aaaaaaaaaaaaaaaaaaaa`, platform: 'android' });
  global.__pushes.length = 0; const pushes = global.__pushes;
  for (const [k, n] of perVendor.flat()) await fn.sendVendorPushNotification.run({ params: { notificationId: k.replace('notifications/', '') }, data: { data: () => n } });
  for (const [k, n] of perVendor.flat()) await fn.sendVendorPushNotification.run({ params: { notificationId: k.replace('notifications/', '') }, data: { data: () => n } }); // retry → no second push
  check('ROUTE-3V push', 'Push goes to each vendor\'s own device only, once per event (retries do not re-send); tap opens the order',
    pushes.length === 3 && [vamsi, ravi, lakshmi].every((v) => pushes.filter((m) => m.tokens.length === 1 && m.tokens[0] === `fcm_${v}_aaaaaaaaaaaaaaaaaaaa` && m.data.orderId === oid3v && m.data.vendorId === v).length === 1),
    `pushes=${pushes.length} tokens=${pushes.map((m) => m.tokens.join(',')).join(' | ')}`);
  const LAK = tok(lakshmi);
  const peek = await call('updateVendorOrderStatus', LAK, { orderId: oid3v, vendorId: vamsi, newStatus: 'accepted' });
  check('ROUTE-3V isolation', 'Vendor C cannot act on Vendor A\'s part of the same order', !peek.ok && vendorOrder(oid3v, vamsi).status === 'new', peek.err);
  // Customer side: accepted by Vamsi → one customer notification (re-delivery of the event does not duplicate it)
  const beforeAcc = { ...vendorOrder(oid3v, vamsi) };
  await call('updateVendorOrderStatus', tok(vamsi), { orderId: oid3v, vendorId: vamsi, newStatus: 'accepted' });
  for (let i = 0; i < 2; i++) await fn.notifyCustomerOrderUpdate.run({ params: { orderId: oid3v, vendorId: vamsi }, data: { before: { data: () => beforeAcc }, after: { data: () => vendorOrder(oid3v, vamsi) } } });
  const custNotes = [...store.entries()].filter(([k, n]) => k.startsWith('notifications/customer_') && n.orderId === oid3v);
  check('ROUTE-3V customer', 'Customer gets one "Seller accepted your order" update, addressed only to the customer',
    custNotes.length === 1 && custNotes[0][1].userId === 'cust3' && custNotes[0][1].type === 'customer_order_accepted',
    JSON.stringify(custNotes.map(([, n]) => ({ u: n.userId, t: n.type }))));

  // ---------- security odds ----------
  store.set(`users/${vamsi}`, { ...get(`users/${vamsi}`) });
  const honeyBefore = { ...get('products/honey') };
  const sp = await call('submitProductChange', VAMSI, { productId: 'honey', updates: { approvalStatus: 'approved', active: true, vendorId: ravi, description: 'x' } });
  check('BC-ADM-032', 'Vendor edit cannot self-approve or change owner; edit to a LIVE product waits for admin (live content unchanged)',
    sp.ok && get('products/honey').approvalStatus === 'approved' && get('products/honey').vendorId === vamsi && get('products/honey').description === honeyBefore.description && get('products/honey').pendingChanges?.description === 'x' && get('products/honey').pendingChangesStatus === 'pending',
    `status=${get('products/honey').approvalStatus} owner=${get('products/honey').vendorId === vamsi ? 'unchanged' : 'CHANGED'} live desc unchanged=${get('products/honey').description === honeyBefore.description} pending=${JSON.stringify(get('products/honey').pendingChanges)}`);
  const vendorReview = await call('reviewProductChange', VAMSI, { productId: 'honey', action: 'approve' });
  const adminReview = await call('reviewProductChange', ADMIN, { productId: 'honey', action: 'approve' });
  const adminReview2 = await call('reviewProductChange', ADMIN, { productId: 'honey', action: 'approve' });
  check('SYNC-01', 'Only admin can approve the edit; approval applies it to the live product once (second call is a no-op)',
    !vendorReview.ok && adminReview.ok && get('products/honey').description === 'x' && !get('products/honey').pendingChanges && adminReview2.ok && adminReview2.data.alreadyDone === true,
    `vendor=${vendorReview.err?.slice(0, 40)} desc=${get('products/honey').description} again=${adminReview2.data?.alreadyDone}`);
  const adminOnly = await call('updateOrderStatus', CUST, { orderId: oid, newStatus: 'delivered' });
  const derived = await call('updateOrderStatus', ADMIN, { orderId: oid, newStatus: 'delivered' });
  check('BC-ROLE-008', 'Order status cannot be forced by customer or admin (derived from shipments)', !adminOnly.ok && !derived.ok, `${adminOnly.err?.slice(0, 40)} | ${derived.err?.slice(0, 60)}`);

  // ---------- vendor onboarding fee (₹5,000, coupon RTIH = 50% off) ----------
  const feePosts = () => cf.calls.filter((c) => c === 'POST /pg/orders').length;
  const feeCall = (auth, d) => call('vendorOnboardingFee', auth, d);
  const feeHook = async (id) => { const e = { type: 'PAYMENT_SUCCESS_WEBHOOK', event_time: `t_${id}`, data: { order: { order_id: id }, payment: { cf_payment_id: `P_${id}`, payment_status: 'SUCCESS' } } }; return http('cashfreePaymentWebhook', e, signCf(e)); };
  const BANK = { beneficiaryName: 'Nina', bankName: 'SBI', accountNumber: '123456789012', ifscCode: 'SBIN0001234' };
  const NEW = tok('newseller');
  store.set('users/newseller', { uid: 'newseller', role: 'vendor', status: 'active', vendorId: 'newseller' });
  const signup = await call('registerVendorStore', NEW, { source: 'android', firmName: 'Nina Farms', ownerName: 'Nina', phone: '9123456780', addressLine1: 'Plot 4 Main Road', city: 'Tenali', state: 'AP', pinCode: '522201', udyam: 'UDYAM-AP-23-0001234', bank: BANK });
  check('FEE-01', 'New signup owes the fee; stores that existed before do not', signup.ok && get('vendors/newseller').onboardingFee?.status === 'due' && !get(`vendors/${vamsi}`).onboardingFee && !get(`vendors/${ravi}`).onboardingFee, `new=${get('vendors/newseller')?.onboardingFee?.status} err=${signup.err || ''}`);
  await call('approveVendorStore', ADMIN, { vendorId: 'newseller', action: 'approve' });
  const tooEarly = await feeCall(NEW, { action: 'pay', vendorId: 'newseller' });
  store.set('vendors/newseller', { ...get('vendors/newseller'), logo: 'https://x/logo.png' });
  const SUB = 'submission_fee_0001';
  store.set(`vendor_catalog_submissions/${SUB}`, { id: SUB, vendorId: 'newseller', authenticatedUserId: 'newseller', batchId: 'batch_fee_0001', status: 'APPROVED', name: 'Millet Mix', category: 'Food', price: 100, mrp: 120, originalPrice: 90, weight: 500, unit: 'g', stockQuantity: 5, image: `vendor_catalog_submissions/newseller/batch_fee_0001/${SUB}/a.jpg` });
  const opened = await feeCall(NEW, { action: 'status', vendorId: 'newseller' });
  check('FEE-02', 'Payment opens only after details + logo + products', !tooEarly.ok && opened.data?.steps.open === true && opened.data.amount === 5000, `early: ${tooEarly.err} | open=${JSON.stringify(opened.data?.steps)}`);
  const blockedPublish = await call('reviewVendorCatalogProduct', ADMIN, { submissionId: SUB, action: 'publish' });
  check('FEE-03', 'Products cannot be published while the fee is unpaid', !blockedPublish.ok && /onboarding fee/.test(blockedPublish.err), blockedPublish.err);
  const qGood = await feeCall(NEW, { action: 'quote', vendorId: 'newseller', couponCode: 'RTIH' });
  const qBad = await feeCall(NEW, { action: 'quote', vendorId: 'newseller', couponCode: 'RTIH50' });
  const asOther = await feeCall(RAVI, { action: 'pay', vendorId: 'newseller' });
  const selfWaive = await feeCall(NEW, { action: 'waive', vendorId: 'newseller' });
  check('FEE-04', 'RTIH → ₹2,500; wrong code refused; other sellers cannot pay it; a seller cannot waive it', qGood.data?.amount === 2500 && !qBad.ok && !asOther.ok && !selfWaive.ok, `${qGood.data?.amount} | ${qBad.err} | ${asOther.err} | ${selfWaive.err}`);
  const pFull = await feeCall(NEW, { action: 'pay', vendorId: 'newseller' });
  const n0 = feePosts();
  const pFull2 = await feeCall(NEW, { action: 'pay', vendorId: 'newseller' });
  const sameReused = pFull2.data?.paymentId === pFull.data?.paymentId && feePosts() === n0;
  const pHalf = await feeCall(NEW, { action: 'pay', vendorId: 'newseller', couponCode: 'RTIH' });
  const hid = pHalf.data?.paymentId;
  check('FEE-05', 'Retry reuses the same payment; adding the coupon closes the ₹5,000 one and opens ₹2,500', sameReused && cf.orders[pFull.data.paymentId].order_status === 'TERMINATED' && cf.orders[hid]?.order_amount === 2500, `full=${cf.orders[pFull.data?.paymentId]?.order_status} half=${cf.orders[hid]?.order_amount} err=${pFull.err || pHalf.err || ''}`);
  const notYet = await feeCall(NEW, { action: 'verify', vendorId: 'newseller', paymentId: hid });
  const forgedFee = await feeHook(hid); // signed, but Cashfree itself says ACTIVE
  const stillDue = get('vendors/newseller').onboardingFee.status;
  const commissionBefore = get('company_wallet/main').commissionEarnedPaise;
  cf.orders[hid].order_status = 'PAID';
  const feeH1 = await feeHook(hid); const feeV = await feeCall(NEW, { action: 'verify', vendorId: 'newseller', paymentId: hid });
  const feeRows = ledger().filter((e) => e.entryType === 'vendor_onboarding_fee');
  const cw = get('company_wallet/main');
  check('FEE-06', 'Booked once and only when Cashfree says PAID; kept apart from commission; no fake customer order', notYet.data?.success === false && forgedFee.code === 200 && stillDue === 'due' && feeH1.code === 200 && feeV.data?.success && get('vendors/newseller').onboardingFee.status === 'paid' && feeRows.length === 1 && feeRows[0].amountPaise === 250000 && cw.onboardingFeesPaise === 250000 && cw.commissionEarnedPaise === commissionBefore && !get(`orders/${hid}`),
    `before=${stillDue} after=${get('vendors/newseller').onboardingFee.status} rows=${feeRows.length} fees=${cw.onboardingFeesPaise}`);
  const dropped = { type: 'PAYMENT_FAILED_WEBHOOK', event_time: 'tf', data: { order: { order_id: pFull.data.paymentId }, payment: { cf_payment_id: 'PF' } } };
  await http('cashfreePaymentWebhook', dropped, signCf(dropped));
  check('FEE-07', 'A failed fee payment does not create an order record', !get(`orders/${pFull.data.paymentId}`), 'no orders/VOF_… document');
  const payAgain = await feeCall(NEW, { action: 'pay', vendorId: 'newseller' });
  const waivePaid = await feeCall(ADMIN, { action: 'waive', vendorId: 'newseller' });
  const ask = await feeCall(ADMIN, { action: 'require', vendorId: ravi });
  const asked = get(`vendors/${ravi}`).onboardingFee?.status;
  const waive = await feeCall(ADMIN, { action: 'waive', vendorId: ravi });
  check('FEE-08', 'Paid fee cannot be charged again; admin can ask an existing store for the fee or waive it', !payAgain.ok && !waivePaid.ok && ask.ok && asked === 'due' && waive.ok && get(`vendors/${ravi}`).onboardingFee.status === 'waived', `${payAgain.err} | asked=${asked} → ${get(`vendors/${ravi}`).onboardingFee?.status}`);
  const pubNow = await call('reviewVendorCatalogProduct', ADMIN, { submissionId: SUB, action: 'publish' });
  check('FEE-09', 'After payment the fee no longer blocks publishing', pubNow.ok || !/onboarding fee/.test(pubNow.err), pubNow.ok ? 'published' : pubNow.err);

  // ---------- pack sizes ----------
  const BUYER = tok('cust3');
  P('compost', 'Vermicompost', 149, vamsi, { weightVariants: ['1 kg', '5 kg'], selectedVariant: '1 kg', sizePrices: [{ size: '1 kg', price: 149, mrp: 199 }, { size: '5 kg', price: 599 }] });
  P('oldsizes', 'Old Sizes', 149, vamsi, { weightVariants: ['1 kg', '5 kg', '10 kg'], selectedVariant: '1 kg' });
  const sized = await call('quoteOrder', null, { items: [{ productId: 'compost', quantity: 1, variant: '1 kg' }, { productId: 'compost', quantity: 2, variant: '5 kg' }] });
  check('SIZE-01', 'Each pack size has its own price: 1 × ₹149 + 2 × ₹599 = ₹1,347', sized.data?.subtotal === 1347, `subtotal=${sized.data?.subtotal} err=${sized.err || ''}`);
  const tooMany = await call('quoteOrder', null, { items: [{ productId: 'compost', quantity: 3, variant: '1 kg' }, { productId: 'compost', quantity: 3, variant: '5 kg' }] });
  check('SIZE-02', 'All sizes of a product share its stock (6 wanted, 5 left)', !tooMany.ok || tooMany.data?.items?.some((i) => i.available === false), tooMany.err || JSON.stringify(tooMany.data));
  const oldBig = await call('createOrder', BUYER, { items: [{ productId: 'oldsizes', quantity: 1, variant: '10 kg' }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_size_01' });
  const oldLine = oldBig.ok ? vendorOrder(oldBig.data.orderId, vamsi)?.items?.[0] : null;
  check('SIZE-03', 'A 10 kg pack is never sold at the 1 kg price', !oldBig.ok || !/10/.test(String(oldLine?.variant)), oldBig.err || `sold as ${oldLine?.variant}`);
  if (oldBig.ok) await call('cancelOrder', BUYER, { orderId: oldBig.data.orderId, reason: 'test' });

  // ---------- cancel, late payment, refund status ----------
  const noMail = await call('createOrder', tok('cust2', { email_verified: false }), { items: [{ productId: 'rice', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_nomail_1' });
  check('ORDER-EMAIL', 'A shopper whose email is not verified can order', noMail.ok, noMail.err || noMail.data?.orderId);
  await call('cancelOrder', tok('cust2'), { orderId: noMail.data?.orderId, reason: 'test' });
  const oLate = await call('createOrder', BUYER, { items: [{ productId: 'rice', quantity: 1 }], shippingAddress: ADDR, paymentMethod: 'cashfree', checkoutId: 'chk_late_001' });
  const lateId = oLate.data.orderId;
  await call('createCashfreeOrder', BUYER, { orderId: lateId });
  await call('cancelOrder', BUYER, { orderId: lateId, reason: 'Changed mind' });
  const closed = cf.orders[lateId].order_status;
  const linesBefore = ledger().length;
  cf.orders[lateId].order_status = 'PAID';
  await call('verifyCashfreePayment', BUYER, { orderId: lateId });
  const lateRefunds = Object.values(cf.refunds).filter((x) => get(`refunds/${x.refund_id}`)?.orderId === lateId);
  check('LATE-PAY', 'Cancelling closes the payment page; money that still arrives is refunded in full and the order stays cancelled',
    closed === 'TERMINATED' && get(`orders/${lateId}`).status === 'cancelled' && lateRefunds.length === 1 && lateRefunds[0].refund_amount === cf.orders[lateId].order_amount && !ledger().slice(linesBefore).some((e) => e.entryType === 'vendor_sale_credit'),
    `closed=${closed} status=${get(`orders/${lateId}`).status}/${get(`orders/${lateId}`).paymentStatus} refunds=${lateRefunds.map((r) => r.refund_amount)}`);
  const cancelledPaid = get(`orders/${o3.data.orderId}`);
  const rid = refund3.refund_id;
  const evt3 = { type: 'REFUND_STATUS_WEBHOOK', event_time: 't3', data: { refund: { refund_id: rid, order_id: o3.data.orderId, refund_status: 'SUCCESS', cf_refund_id: 'CFR3' } } };
  await http('cashfreePaymentWebhook', evt3, signCf(evt3));
  check('REFUND-STATUS', '"Refunded" is shown only after Cashfree confirms; until then "refund_pending"', cancelledPaid.paymentStatus === 'refund_pending' && get(`orders/${o3.data.orderId}`).paymentStatus === 'refunded', `${cancelledPaid.paymentStatus} → ${get(`orders/${o3.data.orderId}`).paymentStatus}`);

  // ---------- screens = server ----------
  // The admin and seller screens calculate from the same documents; their totals must equal the server's books.
  const bundle = require('esbuild').buildSync({ stdin: { contents: "export * from './src/utils/sellerMoney'; export * from './src/services/AnalyticsService';", resolveDir: path.join(__dirname, '..', '..') }, bundle: true, write: false, format: 'cjs', platform: 'node' });
  const screen = { exports: {} }; new Function('module', 'exports', bundle.outputFiles[0].text)(screen, screen.exports);
  const { AnalyticsService, sellerOrderMoney, ledgerAmountText, isSellerLedgerLine } = screen.exports;
  const col = (re) => [...store.entries()].filter(([k]) => re.test(k)).map(([k, v]) => ({ id: k.split('/').pop(), ...JSON.parse(JSON.stringify(v)) }));
  const allOrders = col(/^orders\/[^/]+$/); const parts = col(/^orders\/[^/]+\/vendor_orders\/[^/]+$/).filter((p) => p.earnings?.state && p.earnings.state !== 'none');
  const wallets = col(/^vendor_wallets\/[^/]+$/); const settled = col(/^vendor_settlements\/[^/]+$/);
  const wrongPayout = parts.filter((p) => sellerOrderMoney(p).payoutPaise !== p.netPayoutPaise);
  check('SCREEN-01', "Every seller order shows exactly the server's payout", parts.length > 0 && wrongPayout.length === 0, `${parts.length} seller orders, different: ${wrongPayout.map((p) => `${p.orderNumber}/${p.vendorId} screen=${sellerOrderMoney(p).payoutPaise} server=${p.netPayoutPaise}`).join('; ') || 'none'}`);
  const badWallets = wallets.map((w) => {
    const should = parts.filter((p) => p.vendorId === w.id).reduce((t, p) => { const m = sellerOrderMoney(p); return t + (m.reversed ? -m.courierPaise : m.payoutPaise - m.owedPaise); }, 0);
    const has = (w.pending || 0) + (w.available || 0) + (w.settling || 0) + (w.paidOut || 0) - (w.adjustmentDue || 0);
    return { id: w.id, should, has };
  }).filter((w) => w.should !== w.has);
  check('SCREEN-02', 'Every seller wallet equals the sum of their orders', wallets.length > 0 && badWallets.length === 0, badWallets.length ? JSON.stringify(badWallets) : `${wallets.length} wallets match`);
  const sumUp = AnalyticsService.aggregateMarketplaceFinancials(allOrders, parts, wallets, settled); const books = get('company_wallet/main');
  const bySeller = AnalyticsService.buildVendorFinancialSummaries(col(/^vendors\/[^/]+$/), parts, wallets, settled);
  const addUp = (k) => bySeller.reduce((t, v) => t + v[k], 0);
  check('SCREEN-03', 'Admin finance page equals the company books (commission, delivery fees, coupons, refunds, seller total)',
    sumUp.platformCommissionRevenuePaise === books.commissionEarnedPaise && sumUp.shippingCollectedPaise === books.shippingIncomePaise && sumUp.platformFundedDiscountsPaise === books.couponSubsidyPaise
      && sumUp.refundsAndChargebacksPaise === (books.customerRefundsPaise || 0) && addUp('platformCommissionPaise') === sumUp.platformCommissionRevenuePaise && addUp('netEarningsPaise') === sumUp.vendorEarningsAccruedPaise,
    `commission ${sumUp.platformCommissionRevenuePaise}/${books.commissionEarnedPaise} delivery ${sumUp.shippingCollectedPaise}/${books.shippingIncomePaise} coupons ${sumUp.platformFundedDiscountsPaise}/${books.couponSubsidyPaise} refunds ${sumUp.refundsAndChargebacksPaise}/${books.customerRefundsPaise} sellers ${addUp('netEarningsPaise')}/${sumUp.vendorEarningsAccruedPaise}`);
  const seen = ledger().filter((e) => e.vendorId === vamsi && isSellerLedgerLine(e));
  check('SCREEN-04', "Seller ledger hides BioCart's commission lines and never shows a double sign", seen.length > 0 && seen.every((e) => e.entryType !== 'platform_commission_earned' && /^[+-]?₹[\d,]+\.\d\d$/.test(ledgerAmountText(e))), `${seen.length} lines`);

  const fails = results.filter((x) => !x.pass).length;
  console.log(`\nSUMMARY: ${results.length - fails} pass / ${fails} fail of ${results.length} checks`);
  require('fs').writeFileSync(path.join(__dirname, '..', '..', 'docs', 'evidence', 'money-flow-results.json'), JSON.stringify(results, null, 2));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
