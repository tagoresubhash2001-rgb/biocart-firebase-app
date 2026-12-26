// Automatic vendor payouts (functions/lib/vendorPayouts.js) end to end: Firestore in memory, Cashfree Payouts mocked at fetch().
// Usage: npm --prefix functions run build && node tests/backend/vendor-payouts.e2e.cjs
const Module = require('module');
const path = require('path');
const crypto = require('crypto');
const fake = require('./fakeAdmin.cjs');
const LIB = path.join(__dirname, '..', '..', 'functions', 'lib');
const orig = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return fake.firestoreMod;
  if (req === 'firebase-admin/auth') return fake.authMod;
  if (req === 'firebase-admin/storage') return fake.storageMod;
  if (req === 'firebase-admin/app') return fake.appMod;
  if (req === 'firebase-admin') return fake.adminRoot;
  return orig.apply(this, arguments);
};
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
Object.assign(process.env, { GCLOUD_PROJECT: 'demo-biocart', CASHFREE_PAYOUT_CLIENT_ID: 'PAYOUT_ID', CASHFREE_PAYOUT_CLIENT_SECRET: 'payout_secret', CASHFREE_PAYOUT_PUBLIC_KEY: publicKey.replace(/\n/g, '\\n'), CASHFREE_PAYOUT_ENVIRONMENT: 'PRODUCTION' });

// ---------------- Cashfree Payouts mock ----------------
const bank = { transfers: new Map(), posts: [], next: null, down: false, lookupDown: false, badSignature: 0 };
global.fetch = async (url, opts) => {
  const u = new URL(url);
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  if (u.host !== 'api.cashfree.com' || u.pathname !== '/payout/transfers') throw new Error(`unexpected call ${url}`);
  let signed = '';
  try { signed = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(opts.headers['x-cf-signature'], 'base64')).toString(); } catch { /* counted below */ }
  if (!/^PAYOUT_ID\.\d{10}$/.test(signed)) bank.badSignature++;
  if (opts.headers['x-client-secret'] !== 'payout_secret') return reply(403, { code: 'authentication_failed', message: 'Invalid client id or secret' });
  if (opts.method === 'GET') {
    if (bank.lookupDown) return reply(500, { message: 'internal error' });
    const t = bank.transfers.get(u.searchParams.get('transfer_id'));
    return t ? reply(200, t) : reply(404, { code: 'transfer_id_not_found', message: 'transfer_id does not exist' });
  }
  const b = JSON.parse(opts.body); bank.posts.push(b);
  if (bank.transfers.has(b.transfer_id)) return reply(409, { code: 'transfer_id_already_exists', message: 'duplicate' });
  const mode = bank.next; bank.next = null;
  if (mode === 'lost') throw new Error('network down');                                  // never reached Cashfree
  const t = { transfer_id: b.transfer_id, cf_transfer_id: `CF${bank.posts.length}`, status: 'RECEIVED', status_code: 'RECEIVED', transfer_amount: b.transfer_amount };
  if (mode === 'low') Object.assign(t, { status: 'REJECTED', status_code: 'INSUFFICIENT_BALANCE' });
  bank.transfers.set(b.transfer_id, t);
  if (mode === 'timeout') throw new Error('timeout');                                    // accepted, but the answer was lost
  return reply(200, t);
};
const settle = (id, extra = {}) => Object.assign(bank.transfers.get(id), { status: 'SUCCESS', status_code: 'COMPLETED', transfer_utr: `UTR${bank.posts.length}00${bank.transfers.size}`, transfer_service_charge: 2, transfer_service_tax: 0.36, ...extra });

const payouts = require(path.join(LIB, 'vendorPayouts.js'));
const { markSettlementPaid, cycleWindow } = require(path.join(LIB, 'settlement.js'));
const { store } = fake;
const get = (p) => store.get(p);
let passed = 0; let failed = 0;
const check = (title, ok, seen = '') => { if (ok) passed++; else failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${title}${ok ? '' : ` -> ${seen}`}`); };
const call = async (f, auth, data) => { try { return { ok: true, ...(await f.run({ auth, data, rawRequest: {} })) }; } catch (e) { return { ok: false, err: e.message }; } };
const hook = (body, secret = 'payout_secret') => new Promise((resolve) => {
  const raw = JSON.stringify(body); const ts = String(Date.now());
  const h = { 'x-webhook-timestamp': ts, 'x-webhook-signature': crypto.createHmac('sha256', secret).update(ts + raw).digest('base64') };
  const res = { status(c) { this.c = c; return this; }, send() { resolve(this.c); }, on() {}, setHeader() {}, getHeader() {} };
  payouts.cashfreePayoutWebhook({ method: 'POST', headers: h, body, rawBody: Buffer.from(raw), get: (k) => h[k.toLowerCase()], header: (k) => h[k.toLowerCase()] }, res);
});

const TUE_5 = new Date('2026-12-29T11:35:00Z'); // Tuesday 17:05 IST
const { cycleId } = cycleWindow(TUE_5);
const person = (uid, role, email) => { store.set(`users/${uid}`, { uid, role, status: 'active', email }); return { uid, token: { email_verified: true, email } }; };
const OWNER = person('owner', 'super_admin', 'owner@test.in');
const ADMIN = person('admin2', 'admin', 'admin2@test.in');
function seller(id, amountPaise, over = {}) {
  store.set(`vendors/${id}`, { id, storeName: id, ownerUid: id });
  store.set(`vendors/${id}/private/settlement`, { accountNumber: '123456789012', ifscCode: 'HDFC0001234', beneficiaryName: 'Asha K. (Farm)', verificationStatus: 'verified', ...over.bank });
  store.set(`vendor_wallets/${id}`, { settling: amountPaise, paidOut: 0 });
  store.set(`orders/O-${id}/vendor_orders/${id}`, { vendorId: id, earnings: { state: 'in_settlement' } });
  const sid = `${cycleId}_${id}`;
  store.set(`vendor_settlements/${sid}`, { id: sid, cycleId, batchId: cycleId, vendorId: id, vendorName: id, amountPaise, orders: [{ orderId: `O-${id}` }], status: 'ready_for_payment', createdAt: new Date().toISOString(), ...over.doc });
  return sid;
}
const st = (sid) => get(`vendor_settlements/${sid}`);
const run = (at = TUE_5) => payouts.runPayoutWorker(at);
const backdate = (sid, minutes) => { const s = st(sid); s.payout.requestedAt = new Date(Date.now() - minutes * 60_000).toISOString(); store.set(`vendor_settlements/${sid}`, s); };

(async () => {
  // ---------- switch ----------
  const early = seller('early', 5000, { doc: { createdAt: '2026-12-01T00:00:00.000Z' } });
  await run();
  check('Off by default: nothing is sent', bank.posts.length === 0);
  process.env.CASHFREE_PAYOUT_ENVIRONMENT = 'SANDBOX';
  const sandbox = await call(payouts.vendorPayouts, OWNER, { action: 'enable' });
  const sandboxPay = await call(payouts.vendorPayouts, OWNER, { action: 'pay', settlementId: early });
  check('Test keys can never pay or switch on', !sandbox.ok && !sandboxPay.ok && bank.posts.length === 0, JSON.stringify([sandbox, sandboxPay]));
  process.env.CASHFREE_PAYOUT_ENVIRONMENT = 'PRODUCTION';
  process.env.CASHFREE_PAYOUT_CLIENT_SECRET = 'wrong';
  const wrongKey = await call(payouts.vendorPayouts, OWNER, { action: 'enable' });
  process.env.CASHFREE_PAYOUT_CLIENT_SECRET = 'payout_secret';
  const notOwner = await call(payouts.vendorPayouts, ADMIN, { action: 'enable' });
  const sellerTries = await call(payouts.vendorPayouts, person('x', 'vendor', 'x@test.in'), { action: 'status' });
  check('Wrong keys, other admins and sellers cannot switch it on or look', !wrongKey.ok && !notOwner.ok && !sellerTries.ok && !get('payout_control/main')?.enabled, JSON.stringify([wrongKey, notOwner, sellerTries]));
  const on = await call(payouts.vendorPayouts, OWNER, { action: 'enable' });
  check('Owner switches it on; the check moves no money', on.ok && on.enabled && bank.posts.length === 0, on.err);

  // ---------- normal Tuesday ----------
  const a = seller('asha', 65880);
  await run(new Date('2026-12-29T11:20:00Z')); await run(new Date('2026-12-29T12:35:00Z')); await run(new Date('2026-12-28T11:35:00Z'));
  check('Sends only on Tuesday between 5 and 6 PM', bank.posts.length === 0, `${bank.posts.length} sent`);
  await Promise.all([run(), run()]); await run();
  const p = bank.posts[0];
  check('Sent once, exact amount, to the verified account', bank.posts.length === 1 && p.transfer_amount === 658.8 && p.beneficiary_details.beneficiary_instrument_details.bank_account_number === '123456789012' && p.beneficiary_details.beneficiary_name === 'Asha K Farm' && /^\w{1,40}$/.test(p.transfer_id), JSON.stringify(bank.posts));
  check('A settlement from before the switch is left alone (may be paid by hand)', st(early).status === 'ready_for_payment');
  const byHand = await call(markSettlementPaid, OWNER, { settlementId: a, utr: 'HAND123456', paidOn: '2026-12-29', amountPaise: 65880 });
  const twice = await call(payouts.vendorPayouts, OWNER, { action: 'pay', settlementId: a });
  check('While the money is on its way it cannot be paid again', st(a).status === 'processing' && !byHand.ok && !twice.ok && bank.posts.length === 1, JSON.stringify([byHand, twice]));
  settle(p.transfer_id, { status_code: 'SENT_TO_BENEFICIARY' }); await run();
  check('"Sent to bank" is not yet paid', st(a).status === 'processing');
  settle(p.transfer_id); await run(); await run();
  const w = get('vendor_wallets/asha');
  check('Paid once with the bank UTR; seller gets the full amount, BioCart carries the ₹2.36 charge', st(a).status === 'paid' && /^UTR/.test(st(a).utr) && w.paidOut === 65880 && w.settling === 0 && get('orders/O-asha/vendor_orders/asha').earnings.state === 'settled' && get('company_wallet/main').payoutChargesPaise === 236 && get(`financial_ledger/${a}_payout`).amountPaise === 65880, JSON.stringify([st(a), w, get('company_wallet/main')]));
  check('No account number is stored on the settlement', !JSON.stringify(st(a)).includes('123456789012'));

  // ---------- returned by the bank ----------
  Object.assign(bank.transfers.get(p.transfer_id), { status: 'REVERSED', status_code: 'INVALID_ACCOUNT_FAIL', status_description: 'Account closed' });
  const forged = await hook({ type: 'TRANSFER_REVERSED', data: { transfer_id: p.transfer_id } }, 'guess');
  const stillPaid = st(a).status;
  const real = await hook({ type: 'TRANSFER_REVERSED', data: { transfer_id: p.transfer_id } }); await hook({ type: 'TRANSFER_REVERSED', data: { transfer_id: p.transfer_id } });
  const w2 = get('vendor_wallets/asha');
  check('Unsigned webhook ignored; a real return undoes the payment once', forged === 401 && stillPaid === 'paid' && real === 200 && st(a).status === 'failed' && !st(a).utr && w2.paidOut === 0 && w2.settling === 65880 && get('orders/O-asha/vendor_orders/asha').earnings.state === 'in_settlement', JSON.stringify([forged, stillPaid, real, st(a), w2]));
  await run();
  check('A failed transfer is not re-sent by itself', bank.posts.length === 1);
  await call(payouts.vendorPayouts, OWNER, { action: 'pay', settlementId: a });
  const second = bank.posts[1]; settle(second.transfer_id); await call(payouts.vendorPayouts, OWNER, { action: 'check', settlementId: a });
  check('Owner sends it again under a new transfer id', second.transfer_id !== p.transfer_id && st(a).status === 'paid' && get('vendor_wallets/asha').paidOut === 65880 && Boolean(get(`financial_ledger/${a}_payout_2`)), JSON.stringify(st(a)));
  await hook({ type: 'TRANSFER_REVERSED', data: { transfer_id: p.transfer_id } });
  check('News about the old transfer does not touch the new one', st(a).status === 'paid');

  // ---------- unclear answers ----------
  let n = bank.posts.length;
  const b = seller('bala', 10000); bank.next = 'timeout'; await run(); await run();
  check('Answer lost after Cashfree accepted: found by its id, not sent twice', bank.posts.length === n + 1 && st(b).status === 'processing' && st(b).payout.status === 'RECEIVED', JSON.stringify(st(b)));
  n = bank.posts.length;
  const c = seller('chitra', 20000); bank.next = 'lost'; bank.lookupDown = true; await run(); backdate(c, 5); await run();
  const waiting = st(c).status; backdate(c, 45); await run();
  check('Cashfree unreachable: waits, then asks the owner; never re-sends', waiting === 'processing' && st(c).status === 'needs_review' && bank.posts.length === n + 1, `${waiting} ${st(c).status} ${bank.posts.length - n}`);
  const blind = await call(payouts.vendorPayouts, OWNER, { action: 'check', settlementId: c });
  bank.lookupDown = false;
  const cleared = await call(payouts.vendorPayouts, OWNER, { action: 'check', settlementId: c });
  check('"Check again" re-sends only when Cashfree has no record, with the same id', !blind.ok && cleared.ok && bank.posts.length === n + 2 && bank.posts[n].transfer_id === bank.posts[n + 1].transfer_id && st(c).status === 'processing', JSON.stringify([blind, cleared, st(c)]));

  // ---------- cannot be paid ----------
  const d = seller('devi', 30000); bank.next = 'low'; await run();
  check('Not enough balance: failed with a clear reason, money still owed', st(d).status === 'failed' && /Not enough money/.test(st(d).failureReason) && get('vendor_wallets/devi').settling === 30000, JSON.stringify(st(d)));
  const hand = await call(markSettlementPaid, OWNER, { settlementId: d, utr: 'HAND999999', paidOn: '2026-12-29', amountPaise: 30000 });
  await hook({ type: 'TRANSFER_FAILED', data: { transfer_id: st(d).payout.transferId } });
  check('Then paid by hand; later news about the failed transfer does not undo it', hand.ok && st(d).status === 'paid' && get('vendor_wallets/devi').paidOut === 30000, JSON.stringify([hand, st(d)]));
  n = bank.posts.length;
  const e = seller('esha', 1000, { bank: { verificationStatus: 'pending' } }); const f = seller('farid', 1000, { bank: { ifscCode: 'BAD' } }); await run();
  check('Unchecked or wrong bank details are never paid', bank.posts.length === n && st(e).status === 'ready_for_payment' && /waiting for your check/.test(st(e).failureReason) && /missing or wrong/.test(st(f).failureReason), JSON.stringify([st(e), st(f)]));
  const g = seller('gita', 4000); await run(); settle(st(g).payout.transferId, { transfer_amount: 400 }); await run();
  check('Different amount at Cashfree: stopped for review, not booked', st(g).status === 'needs_review' && get('vendor_wallets/gita').paidOut === 0, JSON.stringify(st(g)));
  await call(payouts.vendorPayouts, OWNER, { action: 'disable' });
  n = bank.posts.length; const h = seller('hari', 4000); await run();
  check('Switched off: the next one is not sent', bank.posts.length === n && st(h).status === 'ready_for_payment');
  check('Every request carried a valid signature', bank.badSignature === 0, `${bank.badSignature} bad`);

  console.log(`\nSUMMARY: ${passed} pass / ${failed} fail`);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('HARNESS ERROR', err); process.exit(2); });
