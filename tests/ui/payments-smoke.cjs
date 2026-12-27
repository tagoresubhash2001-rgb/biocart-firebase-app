// Browser test of the payment screens with the backend stubbed (no real payment, no Firebase):
//  - phones open Cashfree as a full page (UPI apps can open), computers keep the pop-up
//  - coming back with ?payment=… confirms the order by itself
//  - the cart shows delivery fee and total only from the server, never a guess or an outdated answer
//  - vendor onboarding fee page and the admin money overview
//  - settling, holding and releasing seller payouts, the weekly bill, seller wallet and admin finance figures
// Usage: npm run build && node tests/ui/payments-smoke.cjs   (SHOTS=dir saves screenshots)
const fs = require('fs');
const path = require('path');
const http = require('http');
const esbuild = require('esbuild');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const src = (p) => path.join(ROOT, 'src', p);
const STUBS = {
  'firebase/functions': `export const httpsCallable = (_f, name) => async (data) => { window.__calls.push([name, data]); return { data: await window.__backend(name, data) }; };`,
  'firebase/firestore': `export const collection = (_d, n) => n; export const collectionGroup = collection;
    const snap = (d) => ({ docs: d.map((x) => ({ id: x.id, data: () => x })) }); export const getDocs = async (n) => snap((window.__docs || {})[n] || []);
    export const getDoc = async () => ({ exists: () => true, data: () => ({ beneficiaryName: 'Asha K', accountNumber: '123456789012', ifscCode: 'HDFC0001234', bankName: 'HDFC Bank' }) }); export const query = (n) => n; export const where = () => null; export const doc = (_d, c, id) => ({ c, id });
    export const onSnapshot = (n, cb) => { if (n?.c) { const x = ((window.__docs || {})[n.c] || []).find((v) => v.id === n.id); setTimeout(() => cb({ exists: () => !!x, data: () => x }), 0); return () => {}; } const d = (window.__docs || {})[n] || []; setTimeout(() => cb({ docs: d.map((x) => ({ id: x.id, data: () => x })) }), 0); return () => {}; };`,
  'config/firebase': `export const functions = {}; export const db = {};`,
  'context/AppContext': `import { useState } from 'react'; const user = { uid: 'u1', name: 'Test' }; const noop = () => {};
    const toast = (m) => window.__toasts.push(m);
    export const useApp = () => { const [isCartOpen, setCartOpen] = useState(!!window.__cartOpen); const [cart, setCart] = useState([{ id: 'p1', name: 'Test Product', price: 149, quantityInCart: 1 }]); window.__setQty = (q) => setCart([{ ...cart[0], quantityInCart: q }]); return { isCartOpen, setCartOpen, cart, user, addToast: toast, updateCartQuantity: noop, removeFromCart: noop, clearCart: noop, setActiveOrderTrackId: noop, setTab: noop, setSubView: noop }; };`,
  'hooks/useStoreSettings': `const settings = {}; export const useStoreSettings = () => ({ settings });`,
  'services/AddressService': `export const AddressService = { getUserAddresses: async () => [] };`,
  'services/ShippingService': `export const ShippingService = { checkPincode: async () => ({ serviceable: true }) };`,
  'services/AdminService': `export const AdminService = new Proxy({}, { get: (_t, name) => (cb) => { const key = String(name).replace('subscribeTo', ''); setTimeout(() => cb((window.__subs || {})[key] || []), 0); return () => {}; } });`,
  'hooks/useVendor': `export const useVendor = () => ({ vendorId: 'v1', loading: false });`,
  'services/CouponService': `export const CouponService = {};`,
};
const ENTRY = `
  import React from 'react'; import { createRoot } from 'react-dom/client';
  import { CheckoutModal } from ${JSON.stringify(src('components/ui/CheckoutModal.tsx'))};
  import { VendorOnboardingFee } from ${JSON.stringify(src('components/vendor/VendorOnboardingFee.tsx'))};
  import { PayoutMoneyOverview } from ${JSON.stringify(src('components/admin/PayoutMoneyOverview.tsx'))};
  import { AdminPayouts } from ${JSON.stringify(src('components/admin/AdminPayouts.tsx'))};
  import { AdminFinancials } from ${JSON.stringify(src('components/admin/AdminFinancials.tsx'))};
  import { VendorWallet } from ${JSON.stringify(src('components/vendor/VendorWallet.tsx'))};
  const nav = () => {};
  const V = { payouts: <AdminPayouts />, finance: <AdminFinancials />, wallet: <div className="p-6 bg-slate-50"><VendorWallet /></div>, checkout: <CheckoutModal />, fee: <div className="p-4 bg-slate-50"><VendorOnboardingFee vendorId="v1" onNavigateSection={nav} /></div>, admin: <div className="p-6 bg-slate-50"><PayoutMoneyOverview /></div> };
  createRoot(document.getElementById('root')).render(V[window.__view]);`;

(async () => {
  const out = await esbuild.build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'tsx' }, bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'stubs', setup(b) {
      for (const key of Object.keys(STUBS)) b.onResolve({ filter: new RegExp(`${key.replace('/', '\\/')}$`) }, () => ({ path: key, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'jsx', resolveDir: ROOT }));
    } }],
  });
  const js = out.outputFiles[0].text;
  const util = await esbuild.build({ entryPoints: [src('utils/weeklyReport.ts')], bundle: true, write: false, format: 'cjs', platform: 'node' });
  const mod = { exports: {} }; new Function('module', 'exports', 'require', util.outputFiles[0].text)(mod, mod.exports, require);
  const { reportWeeks } = mod.exports;
  const assets = path.join(ROOT, 'dist', 'assets');
  const css = fs.readdirSync(assets).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(assets, f), 'utf8')).join('\n');
  const srv = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<!doctype html><meta charset="utf8"><meta name="viewport" content="width=device-width"><style>${css}</style><div id="root"></div>`); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' };
  const DESK = { viewport: { width: 1280, height: 800 } };
  let failed = 0;
  const check = (name, ok, seen) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${seen}`); };
  const open = async (device, view, url, init) => {
    const page = await (await browser.newContext(device)).newPage();
    page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript(`window.__view=${JSON.stringify(view)};window.__calls=[];window.__toasts=[];window.__opened=[];window.Cashfree=(c)=>({checkout:async(o)=>{window.__opened.push({...o,...c});return{}}});${init}`);
    await page.goto(base + url);
    await page.addScriptTag({ content: js });
    return page;
  };
  const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

  const FEE = `window.__fee={status:'due',steps:{details:true,logo:true,products:true,open:true},amount:5000,paid:null,paidAt:null};
    window.__backend=async(n,d)=>{if(d.action==='status')return window.__fee;if(d.action==='quote'){if(d.couponCode!=='RTIH')throw new Error('This coupon code is not valid for the onboarding fee.');return{amount:2500,discount:2500,couponCode:'RTIH'}}
    if(d.action==='pay')return{paymentId:'VOF_abc',paymentSessionId:'s1',environment:'PRODUCTION'};if(d.action==='verify'){window.__fee={...window.__fee,status:'paid',paid:2500,paidAt:'2026-12-25T10:00:00Z'};return{success:true,status:'PAID'}}};`;
  for (const [name, device, target] of [['phone', PHONE, '_self'], ['computer', DESK, '_modal']]) {
    const page = await open(device, 'fee', '/vendor/onboarding-fee', FEE);
    await page.getByPlaceholder('Coupon code').fill('rtih');
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByText('RTIH applied').waitFor();
    const amount = await page.getByTestId('fee-amount').innerText();
    await shot(page, `fee-${name}`);
    await page.getByTestId('fee-pay').click();
    await page.waitForFunction(() => window.__opened.length === 1);
    const o = await page.evaluate(() => window.__opened[0]);
    const code = await page.evaluate(() => window.__calls.find(([, d]) => d.action === 'pay')[1].couponCode);
    check(`${name}: RTIH makes it ₹2,500 and Cashfree opens as ${target}`, amount.includes('₹2,500') && o.redirectTarget === target && o.mode === 'production' && code === 'RTIH' && !page.errors.length, `${amount.replace(/\s+/g, ' ')}, ${o.redirectTarget}, errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  {
    const page = await open(PHONE, 'fee', '/vendor/onboarding-fee?payment=VOF_abc', FEE);
    await page.getByTestId('onboarding-fee-done').waitFor();
    check('phone: back from Cashfree, the fee page confirms by itself', !page.url().includes('payment=') && !page.errors.length, page.url().replace(base, ''));
    await page.context().close();
  }
  const ORDER = (paid) => `window.__backend=async(n)=>n==='verifyCashfreePayment'?{success:${paid}}:{totalAmount:248,subtotal:149,shippingAmount:99,discountAmount:0};`;
  {
    const page = await open(PHONE, 'checkout', '/dashboard?tab=orders&payment=BC-2026-TEST01', ORDER(true));
    await page.locator('#step-success').waitFor();
    const text = await page.locator('#step-success').innerText();
    await shot(page, 'order-return-phone');
    check('phone: back from Cashfree, the order is confirmed by itself', text.includes('BC-2026-TEST01') && page.url().endsWith('/dashboard?tab=orders') && !page.errors.length, page.url().replace(base, ''));
    await page.context().close();
  }
  {
    const page = await open(PHONE, 'checkout', '/dashboard?tab=orders&payment=BC-2026-TEST02', ORDER(false));
    await page.locator('#pending-check-btn:not([disabled])').waitFor({ timeout: 15000 });
    const text = await page.locator('#step-pending').innerText();
    await page.locator('#pending-back-btn').click();
    await page.locator('#step-cart').waitFor();
    check('phone: unpaid return shows the order with retry, and can go back to the cart', text.includes('BC-2026-TEST02') && !page.errors.length, 'pending, then cart');
    await page.context().close();
  }
  {
    // Each price request waits until the test answers it.
    const page = await open(PHONE, 'checkout', '/', `window.__cartOpen=true;window.__quotes=[];window.__backend=(n,d)=>new Promise((ok,no)=>window.__quotes.push({qty:d.items[0].quantity,ok,no}));`);
    const total = page.getByTestId('cart-total');
    const asked = (n) => page.waitForFunction((x) => window.__quotes.length >= x, n);
    const answer = (i, shipping) => page.evaluate(([k, s]) => { const q = window.__quotes[k]; q.ok({ subtotal: 149 * q.qty, shippingAmount: s, discountAmount: 0, totalAmount: 149 * q.qty + s }); }, [i, shipping]);
    await asked(1);
    const waiting = await total.innerText(); const guessed = (await page.locator('#root').innerText()).includes('₹99');
    await shot(page, 'cart-calculating');
    await page.evaluate(() => window.__setQty(2)); await asked(2);
    await answer(1, 0); await page.getByText('FREE').waitFor();
    await answer(0, 99); await page.waitForTimeout(200);
    const settled = await total.innerText();
    await page.evaluate(() => window.__setQty(3)); await asked(3);
    await page.evaluate(() => window.__quotes[2].no(new Error('Price service is busy.')));
    await page.getByRole('button', { name: 'Try again' }).click(); await asked(4); await answer(3, 99);
    await page.waitForFunction(() => document.querySelector('[data-testid=cart-total]').innerText === '₹546');
    check('cart: no guessed ₹99, an outdated price never replaces the new one, and a failed price can be retried', waiting === 'Calculating…' && !guessed && settled === '₹298' && !page.errors.length, `${waiting} -> ${settled} -> ₹546, errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  {
    const page = await open(DESK, 'admin', '/admin/payouts', `window.__backend=async()=>({success:true});window.__docs={
      vendors:[{id:'v1',storeName:'Vendor A',settlement:{hasBankDetails:true,verificationStatus:'verified'},onboardingFee:{status:'paid',paidPaise:250000,couponCode:'RTIH'}},{id:'v2',storeName:'Vendor B',onboardingFee:{status:'due'}},{id:'v3',storeName:'Vendor C'}],
      vendor_wallets:[{id:'v1',pending:20000,available:50000,settling:8000,paidOut:100000},{id:'v2',available:12000,adjustmentDue:2000},{id:'v3',pending:-240530}],
      orders:[{id:'o1',paymentStatus:'paid',totalAmountPaise:10000},{id:'o2',paymentStatus:'refunded',totalAmountPaise:99900}]};`);
    await page.getByText('Vendor B').waitFor();
    const text = await page.getByTestId('payout-money-overview').innerText();
    await shot(page, 'admin-money');
    check('admin: money at Cashfree ₹100, sellers’ money ₹900 (a seller below zero does not reduce it), paid ₹1,000', ['₹2,405.3 more than the orders', '₹100', '₹900', '₹1,000', 'Ask for fee', 'Waive'].every((x) => text.includes(x)) && !page.errors.length, `errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  // One ₹500 order and one ₹400 order at 20% commission, ₹106.20 courier each; ₹1 paid out, Cashfree charged BioCart ₹0.10.
  const now = new Date().toISOString();
  const SETTLEMENTS = [
    { id: 'C1_v1', cycleId: 'CYCLE-1', batchId: 'CYCLE-1', vendorId: 'v1', vendorName: 'Vendor A', amountPaise: 100, orderCount: 1, status: 'paid', utr: 'UTR777', paidOn: '2026-12-22', createdAt: '2026-12-22' },
    { id: 'C2_v1', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v1', vendorName: 'Vendor A', amountPaise: 29380, orderCount: 1, status: 'ready_for_payment', createdAt: '2026-12-29', breakdown: { itemsPaise: 50000, sellerCouponPaise: 0, commissionPaise: 10000, courierPaise: 10620, courierOwedPaise: 0 } },
    { id: 'C2_v2', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v2', vendorName: 'Vendor B', amountPaise: 5000, orderCount: 1, status: 'failed', failureReason: 'Not enough money in Cashfree Payouts.', createdAt: '2026-12-29' },
    { id: 'C2_v3', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v3', vendorName: 'Vendor C', amountPaise: 7000, orderCount: 1, status: 'processing', createdAt: '2026-12-29' },
    { id: 'C2_v4', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v4', vendorName: 'Vendor D', amountPaise: 9000, orderCount: 1, status: 'on_hold', holdReason: 'Address check', createdAt: '2026-12-29' },
  ];
  const PAYOUTS = (status) => `window.confirm=(m)=>{(window.__asked=window.__asked||[]).push(m);return true};window.__status=${JSON.stringify(status)};window.__subs={Settlements:${JSON.stringify(SETTLEMENTS)}};window.__docs={};
    window.__backend=async(n,d)=>{if(n!=='vendorPayouts'||!window.__status){if(n==='vendorPayouts')throw new Error('not-found');return{success:true}}if(d.action==='pay')return{status:'processing'};return{...window.__status}};`;
  const calls = (page, name) => page.evaluate((n) => window.__calls.filter(([c]) => c === n).map(([, d]) => d), name);
  {
    const page = await open(DESK, 'payouts', '/admin/payouts', PAYOUTS(null));
    const card = page.getByTestId('payout-day');
    await card.getByText('not connected').waitFor();
    const text = await card.innerText();
    await page.getByRole('row', { name: /Vendor A.*To pay/ }).getByRole('button', { name: 'Settle' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('123456789012').waitFor();
    const lines = (await page.getByTestId('settle-lines').innerText()).replace(/\s+/g, ' ');
    await shot(page, 'settle-by-hand');
    await dialog.getByLabel('UTR').fill('utr998877'); await dialog.getByRole('button', { name: 'Save as paid' }).click();
    await dialog.waitFor({ state: 'detached' });
    const [saved] = await calls(page, 'markSettlementPaid');
    check('admin payouts, Cashfree not connected: Settle shows the calculation and account, saves the UTR', text.includes('₹343.80') && await card.getByRole('button').count() === 0 && ['Items sold ₹500', 'BioCart commission - ₹100', 'EKART courier (GST included) - ₹106.20', 'Seller gets ₹293.80'].every((x) => lines.includes(x)) && saved?.utr === 'utr998877' && saved.amountPaise === 29380 && (await calls(page, 'vendorPayouts')).every((d) => d.action === 'status') && !page.errors.length, `${lines} ${JSON.stringify(saved)} errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  {
    const page = await open(DESK, 'payouts', '/admin/payouts', PAYOUTS({ configured: true, environment: 'PRODUCTION', upcomingPaise: 65880, payoutChargesPaise: 10 }));
    await page.getByRole('button', { name: 'Settle all 2' }).waitFor();
    await shot(page, 'admin-payouts');
    const row = page.getByRole('row', { name: /Vendor A.*To pay/ });
    await row.getByRole('button', { name: 'Settle' }).click();
    await page.getByRole('button', { name: 'Send ₹293.80 now' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const one = (await calls(page, 'vendorPayouts')).filter((d) => d.action === 'pay');
    await page.getByRole('button', { name: 'Settle all 2' }).click();
    await page.waitForFunction(() => window.__calls.filter(([, d]) => d.action === 'pay').length === 3);
    const asked = await page.evaluate(() => window.__asked.join('|'));
    check('admin payouts, connected: one click sends one seller; Settle all asks once with the total', one.length === 1 && one[0].settlementId === 'C2_v1' && asked.split('|').length === 1 && asked.includes('₹343.80') && asked.includes('already paid') && await page.getByText('Check again').count() === 1 && !page.errors.length, `${JSON.stringify(one)} ${asked}`);
    await row.getByRole('button', { name: 'Hold' }).click();
    await page.getByLabel('Reason').fill('Address check'); await page.getByRole('button', { name: 'Hold ₹293.80' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Release' }).click();
    await page.waitForFunction(() => window.__calls.filter(([n]) => n === 'setSettlementHold').length === 2);
    const h = await calls(page, 'setSettlementHold');
    check('admin payouts: hold with a reason, held payout shows Release and no Settle', h[0].hold === true && h[0].reason === 'Address check' && h[1].hold === false && h[1].settlementId === 'C2_v4' && await page.getByRole('row', { name: /Vendor D/ }).getByRole('button', { name: 'Settle' }).count() === 0 && !page.errors.length, JSON.stringify(h));
    await page.context().close();
  }
  {
    const page = await open(PHONE, 'payouts', '/admin/payouts', PAYOUTS({ configured: true, environment: 'PRODUCTION', upcomingPaise: 0, payoutChargesPaise: 0 }));
    await page.getByRole('row', { name: /Vendor A.*To pay/ }).getByRole('button', { name: 'Settle' }).click();
    await page.getByRole('button', { name: 'Send ₹293.80 now' }).waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'settle-phone.png') });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('phone: the Settle sheet fits the screen', wide <= 0 && !page.errors.length, `${wide}px too wide`);
    await page.context().close();
  }
  const LEDGER = [
    { id: 'l1', vendorId: 'v1', account: 'vendor:v1', entryType: 'vendor_payout', direction: 'debit', status: 'settled', amountPaise: 100, description: 'Settlement paid', createdAt: '2026-12-22' },
    { id: 'l2', vendorId: 'v1', account: 'company', entryType: 'commission', direction: 'credit', status: 'settled', amountPaise: 10000, description: 'BioCart commission', createdAt: '2026-12-22' },
  ];
  {
    const page = await open(DESK, 'wallet', '/vendor/wallet', `window.__docs={vendor_wallets:[{id:'v1',pending:21380,available:0,settling:29380,paidOut:100}],vendor_settlements:${JSON.stringify(SETTLEMENTS.slice(0, 2))}};window.__subs={FinancialLedger:${JSON.stringify(LEDGER)}};`);
    await page.getByText('CYCLE-2').waitFor();
    const text = await page.locator('#root').innerText();
    await shot(page, 'vendor-wallet');
    check('seller wallet: a ₹1 payout shows ₹1, no transfer charge, no GST, no BioCart commission line', text.includes('₹1.00') && text.includes('-₹1.00') && !/1\.10|0\.10|GST/.test(text) && !text.includes('BioCart commission') && /to be paid/i.test(text) && !page.errors.length, `errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  for (const [name, device] of [['phone', PHONE], ['computer', DESK]]) {
    // Last week, settled: ₹1000 / 2 kg / 20% and a ₹60 order that cannot cover its courier. ₹58.20 of it moves to a later payout.
    const [, week] = reportWeeks(new Date());
    const at = new Date(Date.parse(week.startIso) + 86400_000).toISOString();
    const part = (id, items, over = {}) => ({ id: `v1${id}`, orderNumber: id, vendorId: 'v1', vendorStoreName: 'Vendor A', status: 'delivered', shippedAt: at, deliveredAt: at, items: [{ name: 'Cold pressed groundnut oil', variant: '1 L', quantity: 2 }], subtotalPaise: items, commissionPercent: 20, commissionPaise: items / 5, vendorPayablePaise: items * 0.8, courierChargePaise: 10620, courier: { billableWeightGrams: 2000 }, earnings: { state: 'in_settlement' }, ...over });
    const row = (id, items, owed) => ({ orderId: id, itemsPaise: items, sellerCouponPaise: 0, commissionPaise: items / 5, commissionPercent: 20, courierChargePaise: 10620, courierOwedPaise: owed, vendorPayablePaise: items * 0.8, netPaise: items * 0.8 - 10620 + owed, weightGrams: 2000, deliveredAt: at });
    const settled = { id: 's', cycleId: week.cycleId, vendorId: 'v1', vendorName: 'Vendor A', status: 'on_hold', holdReason: 'Address check', grossPaise: 69380, adjustmentsPaise: 5820, amountPaise: 63560, orderCount: 2, orders: [row('BC-2026-R1', 100000, 0), row('BC-2026-R2', 6000, 5820)], createdAt: at };
    const orders = [part('BC-2026-R1', 100000), part('BC-2026-R2', 6000), part('BC-2026-R3', 20000, { status: 'shipped', deliveredAt: null, earnings: { state: 'pending' } })];
    const page = await open({ ...device, acceptDownloads: true }, 'wallet', '/vendor/wallet', `window.__docs={vendor_wallets:[{id:'v1',onHold:63560}],vendor_orders:${JSON.stringify(orders)},vendor_settlements:${JSON.stringify([settled])}};`);
    const box = page.getByTestId('weekly-report');
    await box.getByLabel('Week').selectOption(week.cycleId);
    await box.getByRole('button', { name: 'Show report' }).click();
    await box.getByText('3 order(s) shipped, 2 delivered').waitFor();
    const text = (await box.innerText()).replace(/\s+/g, ' ');
    const file = async (button) => { const [d] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: button }).click()]); const to = path.join(process.env.SHOTS || require('os').tmpdir(), d.suggestedFilename()); await d.saveAs(to); return fs.readFileSync(to); };
    const pdf = await file('PDF'); const csv = (await file('Excel')).toString();
    await shot(page, `vendor-report-${name}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name}: weekly bill adds up, PDF and Excel download`, ['Items sold ₹1,060', 'BioCart commission - ₹212', 'EKART courier (GST included) - ₹212.40', 'Courier moved to a later payout ₹58.20', 'Earlier refunds and courier charges - ₹58.20', 'You get ₹635.60', 'On hold: Address check'].every((x) => text.includes(x)) && pdf.subarray(0, 5).toString() === '%PDF-' && csv.includes('"BC-2026-R1"') && csv.includes('"-106.20","0.00","693.80"') && csv.includes('"You get","635.60"') && csv.includes('"BC-2026-R3"') && wide <= 0 && !page.errors.length, `${text} | ${wide}px | errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  {
    const order = (id, items) => ({ id, status: 'processing', paymentStatus: 'paid', paymentMethod: 'cashfree', financialsAllocated: true, createdAt: now, subtotalPaise: items, shippingAmountPaise: 9900, totalAmountPaise: items + 9900, financialSummary: { gatewayFeePaise: 1000, gatewayFeeStatus: 'reconciled' } });
    const part = (id, items) => ({ id: 'v1', orderNumber: id, vendorId: 'v1', status: 'processing', createdAt: now, subtotalPaise: items, commissionPaise: items / 5, courierChargePaise: 10620, earnings: { state: 'pending' } });
    const subs = { Orders: [order('o1', 50000), order('o2', 40000)], VendorOrders: [part('o1', 50000), part('o2', 40000)], Vendors: [{ id: 'v1', storeName: 'Vendor A', status: 'active' }], Wallets: [{ id: 'v1', pending: 50760, paidOut: 100 }], VendorWallets: [{ id: 'v1', pending: 50760, paidOut: 100 }], Settlements: SETTLEMENTS.slice(0, 1), FinancialLedger: LEDGER };
    const page = await open(DESK, 'finance', '/admin/financials', `window.__subs=${JSON.stringify(subs)};window.__docs={};`);
    await page.getByText('BioCart Commission').first().waitFor();
    const text = await page.locator('#root').innerText();
    await shot(page, 'admin-finance');
    // sales 900, delivery 198, commission 180, courier 212.40, sellers 507.60, Cashfree 20
    check('admin finance: sales, commission, courier, seller earnings and fees add up', ['900', '198', '180', '212.40', '507.60', '20'].every((x) => new RegExp(`₹${x.replace('.', '\\.')}(\\.0+)?(?![\\d.])`).test(text)) && !page.errors.length, `errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  await browser.close(); srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('PAYMENTS SMOKE ERROR', e.message); process.exit(2); });
