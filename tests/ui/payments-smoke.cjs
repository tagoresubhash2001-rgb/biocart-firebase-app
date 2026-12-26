// Browser test of the payment screens with the backend stubbed (no real payment, no Firebase):
//  - phones open Cashfree as a full page (UPI apps can open), computers keep the pop-up
//  - coming back with ?payment=… confirms the order by itself
//  - the cart shows delivery fee and total only from the server, never a guess or an outdated answer
//  - vendor onboarding fee page and the admin money overview
//  - automatic payouts switch, payout buttons, seller wallet and admin finance figures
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
  'firebase/firestore': `export const collection = (_d, n) => n; export const query = (n) => n; export const where = () => null; export const doc = (_d, c, id) => ({ c, id });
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
      vendor_wallets:[{id:'v1',pending:20000,available:50000,settling:8000,paidOut:100000},{id:'v2',available:12000,adjustmentDue:2000}],
      orders:[{id:'o1',paymentStatus:'paid',totalAmountPaise:10000},{id:'o2',paymentStatus:'refunded',totalAmountPaise:99900}]};`);
    await page.getByText('Vendor B').waitFor();
    const text = await page.getByTestId('payout-money-overview').innerText();
    await shot(page, 'admin-money');
    check('admin: money at Cashfree ₹100, sellers’ money ₹900, paid ₹1,000', ['₹100', '₹900', '₹1,000', 'Ask for fee', 'Waive'].every((x) => text.includes(x)) && !page.errors.length, `errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  // One ₹500 order and one ₹400 order at 20% commission, ₹106.20 courier each; ₹1 paid out, Cashfree charged BioCart ₹0.10.
  const now = new Date().toISOString();
  const SETTLEMENTS = [
    { id: 'C1_v1', cycleId: 'CYCLE-1', batchId: 'CYCLE-1', vendorId: 'v1', vendorName: 'Vendor A', amountPaise: 100, orderCount: 1, status: 'paid', utr: 'UTR777', paidOn: '2026-12-22', createdAt: '2026-12-22' },
    { id: 'C2_v1', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v1', vendorName: 'Vendor A', amountPaise: 29380, orderCount: 1, status: 'ready_for_payment', createdAt: '2026-12-29' },
    { id: 'C2_v2', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v2', vendorName: 'Vendor B', amountPaise: 5000, orderCount: 1, status: 'failed', failureReason: 'Not enough money in Cashfree Payouts.', createdAt: '2026-12-29' },
    { id: 'C2_v3', cycleId: 'CYCLE-2', batchId: 'CYCLE-2', vendorId: 'v3', vendorName: 'Vendor C', amountPaise: 7000, orderCount: 1, status: 'processing', createdAt: '2026-12-29' },
  ];
  const PAYOUTS = (status) => `window.confirm=(m)=>{(window.__asked=window.__asked||[]).push(m);return true};window.__status=${JSON.stringify(status)};window.__subs={Settlements:${JSON.stringify(SETTLEMENTS)}};window.__docs={};
    window.__backend=async(n,d)=>{if(n!=='vendorPayouts'||!window.__status)throw new Error('not-found');if(d.action==='enable')window.__status.enabled=true;if(d.action==='pay')return{status:'processing'};return{...window.__status}};`;
  {
    const page = await open(DESK, 'payouts', '/admin/payouts', PAYOUTS(null));
    const card = page.getByTestId('auto-payouts');
    await card.waitFor();
    const text = await card.innerText();
    check('admin payouts: before the keys exist it says Off, no switch, no Cashfree button', text.includes('Off') && text.includes('not connected') && await card.getByRole('button').count() === 0 && await page.getByText('Pay with Cashfree').count() === 0 && await page.getByText('Mark as paid (UTR)').count() === 2 && !page.errors.length, `errors: ${page.errors.join() || 'none'}`);
    await page.context().close();
  }
  {
    const page = await open(DESK, 'payouts', '/admin/payouts', PAYOUTS({ configured: true, environment: 'PRODUCTION', enabled: false, upcomingPaise: 65880, payoutChargesPaise: 10 }));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.getByRole('button', { name: 'Turn off' }).waitFor();
    await page.getByRole('row', { name: /Vendor A.*To pay/ }).getByRole('button', { name: 'Pay with Cashfree' }).click();
    await page.waitForFunction(() => window.__calls.some(([, d]) => d.action === 'pay'));
    const seen = await page.evaluate(() => ({ pay: window.__calls.find(([, d]) => d.action === 'pay')[1], asked: window.__asked.join('|') }));
    const card = await page.getByTestId('auto-payouts').innerText();
    await shot(page, 'admin-payouts');
    check('admin payouts: turn on, amounts and one-seller payment ask first', card.includes('₹658.80') && card.includes('₹343.80') && card.includes('₹0.10') && seen.pay.settlementId === 'C2_v1' && seen.asked.includes('₹293.80') && seen.asked.includes('already paid') && await page.getByText('Check again').count() === 1 && !page.errors.length, JSON.stringify(seen));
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
