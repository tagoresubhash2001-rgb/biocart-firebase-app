// Browser test of the payment screens with the backend stubbed (no real payment, no Firebase):
//  - phones open Cashfree as a full page (UPI apps can open), computers keep the pop-up
//  - coming back with ?payment=… confirms the order by itself
//  - vendor onboarding fee page and the admin money overview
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
  'firebase/firestore': `export const collection = (_d, n) => n; export const query = (n) => n; export const where = () => null; export const doc = () => null;
    export const onSnapshot = (n, cb) => { const d = (window.__docs || {})[n] || []; setTimeout(() => cb({ docs: d.map((x) => ({ id: x.id, data: () => x })) }), 0); return () => {}; };`,
  'config/firebase': `export const functions = {}; export const db = {};`,
  'context/AppContext': `import { useState } from 'react'; const user = { uid: 'u1', name: 'Test' }; const cart = [{ id: 'p1', name: 'Test Product', price: 149, quantityInCart: 1 }]; const noop = () => {};
    const toast = (m) => window.__toasts.push(m);
    export const useApp = () => { const [isCartOpen, setCartOpen] = useState(false); return { isCartOpen, setCartOpen, cart, user, addToast: toast, updateCartQuantity: noop, removeFromCart: noop, clearCart: noop, setActiveOrderTrackId: noop, setTab: noop, setSubView: noop }; };`,
  'hooks/useStoreSettings': `const settings = {}; export const useStoreSettings = () => ({ settings });`,
  'services/AddressService': `export const AddressService = { getUserAddresses: async () => [] };`,
  'services/ShippingService': `export const ShippingService = { checkPincode: async () => ({ serviceable: true }) };`,
  'services/CouponService': `export const CouponService = {};`,
};
const ENTRY = `
  import React from 'react'; import { createRoot } from 'react-dom/client';
  import { CheckoutModal } from ${JSON.stringify(src('components/ui/CheckoutModal.tsx'))};
  import { VendorOnboardingFee } from ${JSON.stringify(src('components/vendor/VendorOnboardingFee.tsx'))};
  import { PayoutMoneyOverview } from ${JSON.stringify(src('components/admin/PayoutMoneyOverview.tsx'))};
  const nav = () => {};
  const V = { checkout: <CheckoutModal />, fee: <div className="p-4 bg-slate-50"><VendorOnboardingFee vendorId="v1" onNavigateSection={nav} /></div>, admin: <div className="p-6 bg-slate-50"><PayoutMoneyOverview /></div> };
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
  await browser.close(); srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('PAYMENTS SMOKE ERROR', e.message); process.exit(2); });
