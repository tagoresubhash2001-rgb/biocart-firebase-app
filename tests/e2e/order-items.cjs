// A seller gets an order with three items, on a phone: accepts two and rejects one. The seller, the admin and the
// customer then see the same amounts, and the printed slip shows only BioCart as the sender.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report', 'order-items');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
fs.mkdirSync(OUT, { recursive: true });
const F = ACCOUNTS.farmsVendor.uid;
let failed = 0, screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try { const e = await fn(); console.log(`PASS  [${id}] ${title}${e ? `\n        -> ${e}` : ''}`); }
  catch (e) { failed++; console.log(`FAIL  [${id}] ${title}\n        -> ${String(e.message || e).slice(0, 500)}`); await screen?.screenshot({ path: path.join(OUT, `FAIL-${id}.png`) }).catch(() => {}); }
}
const shot = (name) => screen.screenshot({ path: path.join(OUT, `${name}.png`) });

async function seedOrder(id, lines) {
  const ts = new Date().toISOString();
  const items = lines.map(([productId, name, quantity, price, unitWeightGrams]) => ({ productId, name, variant: null, quantity, price, pricePaise: price * 100, total: price * quantity, unitWeightGrams, discountPaise: 0 }));
  const subtotalPaise = items.reduce((s, i) => s + i.total * 100, 0), commission = Math.round(subtotalPaise * 0.15), share = subtotalPaise - commission, hold = 27140;
  const order = db.doc(`orders/${id}`);
  await order.set({ id, orderNumber: id, userId: ACCOUNTS.customer.uid, customerName: 'Test Customer', status: 'confirmed', orderStatus: 'confirmed', paymentMethod: 'cashfree', paymentStatus: 'paid', financialsAllocated: true,
    subtotal: subtotalPaise / 100, subtotalPaise, totalAmount: subtotalPaise / 100, totalAmountPaise: subtotalPaise, shippingAmount: 0, shippingAmountPaise: 0, discountAmount: 0, vendorIds: [F],
    items: items.map((i) => ({ ...i, vendorId: F })), shippingAddress: { name: 'Test Customer', phone: '9876500001', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001' }, createdAt: ts, updatedAt: ts });
  await order.collection('vendor_orders').doc(F).set({ vendorId: F, vendorStoreName: 'Test Farms', orderNumber: id, userId: ACCOUNTS.customer.uid, status: 'new', orderStatus: 'new', shipmentStatus: 'pending', paymentMethod: 'cashfree', paymentStatus: 'paid', items,
    subtotal: subtotalPaise / 100, subtotalPaise, vendorFundedDiscountPaise: 0, platformFundedDiscountPaise: 0, customerPaidPaise: subtotalPaise, commissionBasePaise: subtotalPaise, commissionRateBps: 1500, commissionPercent: 15,
    commissionPaise: commission, vendorPayablePaise: share, netPayoutPaise: share - hold, netPayout: (share - hold) / 100, totalWeightGrams: 5000,
    courier: { status: 'held_estimate', estimatedChargePaise: hold, heldPaise: hold }, courierCharges: { forward: hold }, courierChargePaise: hold, earnings: { state: 'pending' }, createdAt: ts, updatedAt: ts,
    fulfilment: { name: 'Test Customer', phone: '9876500001', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001', paymentMode: 'Prepaid', codAmountPaise: 0 } });
}

(async () => {
  const LINES = [['test-honey', 'Wild Forest Honey', 1, 650, 750], ['test-ghee', 'A2 Cow Ghee', 1, 1800, 950], ['test-compost', 'Vermicompost Bulk Bag', 1, 900, 3300]];
  await seedOrder('BC-ITEMS-1', LINES);
  const browser = await launchBrowser();
  const open = async (account, viewport, loginPath) => {
    const page = await (await browser.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
    screen = page;
    page.setDefaultTimeout(12000);
    await page.goto(base + loginPath, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const signIn = page.getByRole('button', { name: 'Sign In Now' }).filter({ visible: true });
    if (loginPath === '/dashboard' && !(await page.locator('#auth-modal-overlay').isVisible())) await signIn.first().click();
    const form = loginPath === '/dashboard' ? page.locator('#auth-modal-overlay') : page;
    await form.locator('input[type="email"]').filter({ visible: true }).first().fill(account.email);
    await form.locator('input[type="password"]').filter({ visible: true }).first().fill(PASSWORD);
    await form.locator('input[type="password"]').filter({ visible: true }).first().press('Enter');
    await page.waitForTimeout(4500);
    return page;
  };
  const section = async (page, home, name) => {
    await page.goto(base + home, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3500);
    const item = page.getByRole('button', { name, exact: true }).filter({ visible: true });
    const menu = page.getByRole('button', { name: 'Open navigation menu' }).filter({ visible: true });
    if (await menu.count()) { await menu.first().click(); await page.waitForTimeout(600); }
    await item.first().click(); await page.waitForTimeout(2000);
  };

  const seller = await open(ACCOUNTS.farmsVendor, { width: 390, height: 844 }, '/vendor-login');
  await step('ITEMS-01', 'Phone: the seller opens the checklist, every item is ticked and nothing is cut off', async () => {
    await section(seller, '/vendor', 'My Orders');
    await seller.getByTestId('open-items-checklist').filter({ visible: true }).first().click();
    const box = seller.getByTestId('items-checklist');
    expect(await box.getByRole('checkbox', { checked: true }).count() === 3, 'not all three items are ticked');
    expect(await box.getByRole('button', { name: 'Accept all 3 items' }).isVisible(), 'accept all is missing');
    for (const b of await box.getByRole('button').all()) { const r = await b.boundingBox(); expect(r && r.x >= 0 && r.x + r.width <= 390, 'a button is cut off'); }
  });
  await step('ITEMS-02', 'Rejecting one item needs a reason, then refunds only that item', async () => {
    const box = seller.getByTestId('items-checklist');
    await box.getByTestId('item-check-1').click();
    expect(await box.getByTestId('items-submit').isDisabled(), 'can be sent without a reason');
    await box.getByRole('button', { name: 'Out of stock' }).click();
    expect(/₹1,800\.00 goes back/.test(await box.innerText()), 'refund amount is not shown');
    await shot('1-seller-checklist');
    await box.getByRole('button', { name: 'Accept 2, reject 1' }).click();
    await box.waitFor({ state: 'detached', timeout: 20000 });
    const so = (await db.doc(`orders/BC-ITEMS-1/vendor_orders/${F}`).get()).data(), order = (await db.doc('orders/BC-ITEMS-1').get()).data();
    expect(so.status === 'accepted' && so.items.length === 2 && so.rejectedItems[0].productId === 'test-ghee', JSON.stringify(so.items));
    expect(so.vendorPayablePaise === 131750 && order.refundedAmountPaise === 180000, `${so.vendorPayablePaise} ${order.refundedAmountPaise}`);
    const refund = (await db.collection('refunds').where('orderId', '==', 'BC-ITEMS-1').get()).docs.map((d) => d.data());
    expect(refund.length === 1 && refund[0].amountPaise === 180000, JSON.stringify(refund));
    await seller.waitForTimeout(1500); await shot('2-seller-after');
    expect(/A2 Cow Ghee[^\n]*\s*· Rejected/.test(await seller.locator('main').first().innerText()), 'rejected item is not marked');
    return `seller share ₹1317.50, refund ₹1800 (${refund[0].status})`;
  });
  await step('ITEMS-03', 'Order slip: BioCart is the sender, nothing about the seller', async () => {
    await seller.getByRole('button', { name: /Order Slip/ }).filter({ visible: true }).first().click();
    const slip = seller.locator('#printable-packing-slip');
    const text = await slip.innerText();
    const v = (await db.doc(`vendors/${F}`).get()).data();
    for (const secret of [v.storeName, v.businessName, v.ownerName, v.phone, v.email].filter(Boolean)) expect(!text.includes(secret), `slip shows "${secret}"`);
    const from = await seller.getByTestId('slip-sender').innerText();
    for (const want of ['BioCart', '21-4-28', '517507', '9494080479', '@']) expect(from.includes(want), `sender lacks ${want}`);
    expect(!text.includes('A2 Cow Ghee'), 'rejected item is on the slip');
    await seller.setViewportSize({ width: 900, height: 1200 }); await shot('3-order-slip');
  });
  await step('ITEMS-04', 'Rejecting every item rejects the order', async () => {
    await seedOrder('BC-ITEMS-2', LINES.slice(0, 2));
    await seller.setViewportSize({ width: 390, height: 844 });
    await section(seller, '/vendor', 'My Orders');
    await seller.getByTestId('open-items-checklist').filter({ visible: true }).first().click();
    const box = seller.getByTestId('items-checklist');
    await box.getByRole('button', { name: 'Reject all' }).click();
    await box.getByLabel('Reason').fill('Shop closed');
    await box.getByRole('button', { name: 'Reject the whole order' }).click();
    await box.waitFor({ state: 'detached', timeout: 20000 });
    expect((await db.doc('orders/BC-ITEMS-2').get()).data().status === 'cancelled', 'order is not cancelled');
  });

  const customer = await open(ACCOUNTS.customer, { width: 390, height: 844 }, '/dashboard');
  await step('ITEMS-05', 'The customer sees which item is not available and the refund', async () => {
    await customer.goto(`${base}/dashboard?tab=orders`, { waitUntil: 'domcontentloaded' }); await customer.getByRole('button', { name: /orders/i }).filter({ visible: true }).first().waitFor({ timeout: 40000 }).catch(() => {}); await customer.waitForTimeout(2000);
    const tab = customer.getByRole('button', { name: /orders/i }).filter({ visible: true });
    if (!/BC-ITEMS-1/.test(await customer.locator('body').innerText()) && await tab.count()) { await tab.first().click(); await customer.waitForTimeout(1500); }
    // Wait for the order list instead of a fixed time: a slow computer needs longer to load it.
    const marked = await customer.waitForFunction(() => /A2 Cow Ghee x1\s*· Not available/.test(document.body.innerText), null, { timeout: 40000 }).then(() => true, () => false);
    expect(marked, 'item is not marked');
    await customer.locator('div').filter({ hasText: 'BC-ITEMS-1' }).filter({ has: customer.getByText('View Full Invoice & Snapshot') }).last().getByText('View Full Invoice & Snapshot').click();
    await customer.getByText('Refund for items not available').waitFor({ timeout: 8000 });
    await customer.getByText('Refund for items not available').scrollIntoViewIfNeeded(); await shot('4-customer');
  });

  await seedOrder('BC-ITEMS-3', LINES);
  const admin = await open(ACCOUNTS.admin, { width: 1280, height: 900 }, '/admin-login');
  await step('ITEMS-06', 'Admin can use the same checklist for the seller', async () => {
    await section(admin, '/admin', 'Orders Foundation');
    await admin.locator('tr', { hasText: 'BC-ITEMS-3' }).getByRole('button', { name: 'View Details' }).click();
    await admin.getByRole('button', { name: 'Accept for seller' }).click();
    const box = admin.getByTestId('items-checklist');
    await box.getByTestId('item-check-0').click();
    await box.getByRole('button', { name: 'Damaged stock' }).click();
    await box.getByTestId('items-submit').click();
    await box.waitFor({ state: 'detached', timeout: 20000 });
    await admin.getByText(/Rejected by seller: Wild Forest Honey/).waitFor({ timeout: 8000 });
    await shot('5-admin');
  });
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
