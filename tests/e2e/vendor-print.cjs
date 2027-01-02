// A seller prints orders from a phone and a computer: one order, twelve together, other papers, a chosen place on
// the sheet, and the courier label. The setup stays for the next time and the seller's number is never in the PDF.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { PDFDocument } = require('pdf-lib');
const { launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report', 'vendor-print');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Emulators only — refusing to run.'); process.exit(2); }
initializeApp({ projectId: 'bio-cart', storageBucket: 'bio-cart.appspot.com' });
const db = getFirestore();
fs.mkdirSync(OUT, { recursive: true });
const F = ACCOUNTS.farmsVendor.uid;
let failed = 0, screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try { const e = await fn(); console.log(`PASS  [${id}] ${title}${e ? `\n        -> ${e}` : ''}`); }
  catch (e) { failed++; console.log(`FAIL  [${id}] ${title}\n        -> ${String(e.message || e).slice(0, 500)}`); await screen?.screenshot({ path: path.join(OUT, `FAIL-${id}.png`) }).catch(() => {}); }
}
async function seedOrder(n) {
  const id = `BC-PRINT-${String(n).padStart(2, '0')}`, ts = new Date(Date.now() - n * 60000).toISOString(), cod = n % 3 === 0;
  const items = [{ productId: 'test-honey', name: n === 2 ? 'తేనె Wild Honey' : 'Wild Forest Honey call 9876500010', quantity: n, price: 100, total: 100 * n }];
  await db.doc(`orders/${id}/vendor_orders/${F}`).set({ vendorId: F, vendorStoreName: 'Test Farms', orderNumber: id, userId: ACCOUNTS.customer.uid, status: n === 1 ? 'shipped' : 'accepted', orderStatus: n === 1 ? 'shipped' : 'accepted', shipmentStatus: 'pending',
    items, subtotal: 100 * n, customerPaidPaise: 10000 * n, trackingNumber: n === 1 ? 'PRINTAWB1' : null, createdAt: ts, updatedAt: ts,
    fulfilment: { name: n === 2 ? 'లక్ష్మి దేవి' : 'Test Customer', phone: '9876500001', address: '12 Main Road', city: 'Guntur', state: 'Andhra Pradesh', zip: '522001', paymentMode: cod ? 'COD' : 'Prepaid', codAmountPaise: cod ? 10000 * n : 0 } });
  await db.doc(`orders/${id}`).set({ id, orderNumber: id, userId: ACCOUNTS.customer.uid, status: 'confirmed', vendorIds: [F], createdAt: ts });
}
(async () => {
  for (let n = 1; n <= 12; n++) await seedOrder(n);
  const label = await PDFDocument.create(); label.addPage([288, 432]).drawText('EKART LABEL PRINTAWB1', { x: 20, y: 200, size: 14 });
  const labelPath = `labels/${F}/PRINTAWB1-v2.pdf`;
  await getStorage().bucket().file(labelPath).save(Buffer.from(await label.save()), { resumable: false, contentType: 'application/pdf' });
  await db.doc('shipments/print-1').set({ awb: 'PRINTAWB1', waybill: 'PRINTAWB1', trackingNumber: 'PRINTAWB1', parentOrderId: 'BC-PRINT-01', orderNumber: 'BC-PRINT-01', vendorId: F, userId: ACCOUNTS.customer.uid, status: 'booked', labelUrl: 'https://example.invalid/label.pdf', labelPath, createdAt: new Date().toISOString() });
  const browser = await launchBrowser();
  const open = async (options) => {
    const page = await (await browser.newContext({ ...options, acceptDownloads: true })).newPage();
    screen = page; page.setDefaultTimeout(12000);
    await page.goto(`${base}/vendor-login`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await page.locator('input[type="email"]').filter({ visible: true }).first().fill(ACCOUNTS.farmsVendor.email);
    await page.locator('input[type="password"]').filter({ visible: true }).first().fill(PASSWORD);
    await page.locator('input[type="password"]').filter({ visible: true }).first().press('Enter');
    await page.waitForTimeout(4500);
    await page.goto(`${base}/vendor`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /print orders/i }).filter({ visible: true }).first().waitFor({ timeout: 20000 });
    return page;
  };
  const pick = (page, n) => page.getByTestId('vendor-print').getByRole('checkbox', { name: new RegExp(`BC-PRINT-${n}`) });
  const make = async (page, name) => {
    await page.getByRole('button', { name: 'Make PDF' }).click();
    await page.getByTestId('print-ready').waitFor({ timeout: 30000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
    const file = path.join(OUT, `${name}.pdf`); await dl.saveAs(file);
    const pdf = await PDFDocument.load(fs.readFileSync(file)), { width, height } = pdf.getPage(0).getSize();
    const text = execFileSync('pdftotext', ['-layout', file, '-']).toString();
    expect(!/98765\s?00010/.test(text), 'the seller\'s number is in the PDF');
    return { pages: pdf.getPageCount(), size: `${Math.round(width)}x${Math.round(height)}`, text };
  };

  const phone = await open({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await step('PRINT-01', 'Phone: the Print button next to the bell opens the print page, nothing is cut off', async () => {
    await phone.getByRole('button', { name: 'Print orders' }).first().click();
    await pick(phone, '02').waitFor();
    for (const b of await phone.locator('header button, [data-testid="vendor-print"] button, [data-testid="vendor-print"] select').all()) { const r = await b.boundingBox(); if (r) expect(r.x >= 0 && r.x + r.width <= 360, `${await b.innerText()} is cut off`); }
  });
  await step('PRINT-02', 'Phone: one order on a quarter of A4, in the place the seller taps', async () => {
    await pick(phone, '02').check();
    await phone.getByRole('button', { name: 'Start at row 1, column 2' }).click();
    const r = await make(phone, 'one-order-a4-right');
    expect(r.pages === 1 && r.size === '595x842', JSON.stringify(r)); expect(r.text.includes('BC-PRINT-02') && r.text.includes('9494080479'), 'order number or BioCart care is missing');
    await phone.getByTestId('print-ready').scrollIntoViewIfNeeded(); await phone.screenshot({ path: path.join(OUT, 'phone.png'), fullPage: true });
  });
  await step('PRINT-03', 'The setup is still there after the page is opened again', async () => {
    await phone.reload({ waitUntil: 'domcontentloaded' }); await pick(phone, '02').waitFor();
    expect(await phone.getByRole('button', { name: 'Start at row 1, column 2' }).getAttribute('aria-pressed') === 'true', 'the place was forgotten');
  });
  const pc = await open({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  await step('PRINT-04', 'Computer: twelve orders in one PDF, three A4 sheets', async () => {
    await pc.getByRole('button', { name: 'Print Orders', exact: true }).first().click(); await pick(pc, '02').waitFor();
    await pc.getByRole('button', { name: 'Show old orders too' }).click();
    for (let n = 1; n <= 12; n++) await pick(pc, String(n).padStart(2, '0')).check();
    const r = await make(pc, 'twelve-orders');
    for (let n = 1; n <= 12; n++) expect(r.text.includes(`BC-PRINT-${String(n).padStart(2, '0')}`), `order ${n} is missing`);
    expect(r.pages === 3, `${r.pages} sheets`); await pc.screenshot({ path: path.join(OUT, 'computer.png') });
  });
  await step('PRINT-05', 'A5, A6, A2 and Legal paper give pages of that size', async () => {
    const got = [];
    for (const [paper, size] of [['A5', '595x420'], ['A6', '298x420'], ['A2', '1191x1684'], ['LEGAL', '612x1008']]) {
      await pc.getByLabel('Paper in printer').selectOption(paper); await pc.getByLabel('Size of each slip').selectOption('A6');
      const r = await make(pc, `twelve-${paper}`); got.push(`${paper} ${r.size} ${r.pages}p`); expect(r.size === size, `${paper}: ${r.size}`);
    }
    return got.join(', ');
  });
  await step('PRINT-06', 'The courier label prints on the same sheet setup; orders without one are named', async () => {
    await pc.getByLabel('What to print').selectOption('label'); await pc.getByLabel('Paper in printer').selectOption('A4');
    const r = await make(pc, 'labels');
    expect(r.text.includes('EKART LABEL PRINTAWB1') && r.pages === 1, r.text.slice(0, 200));
    expect((await pc.getByTestId('print-ready').innerText()).includes('BC-PRINT-02'), 'orders without a label are not named');
  });
  await step('PRINT-07', 'My Orders sends the chosen order to the print page', async () => {
    await pc.getByRole('button', { name: 'My Orders', exact: true }).first().click();
    await pc.locator('tr', { hasText: 'BC-PRINT-05' }).getByRole('button', { name: 'Print PDF' }).click();
    await pick(pc, '05').waitFor(); expect(await pick(pc, '05').isChecked(), 'not chosen'); expect((await pc.getByTestId('print-picked').innerText()).includes('1'), 'wrong count');
  });
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
