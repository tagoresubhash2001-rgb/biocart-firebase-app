// One-click vendor payouts and holds (functions/lib/vendorPayouts.js) end to end: Firestore in memory, Cashfree Payouts mocked at fetch().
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
const { markSettlementPaid, setSettlementHold, settleVendorForCycle, cycleWindow } = require(path.join(LIB, 'settlement.js'));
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
  // ---------- who can send, and when ----------
  const pay = (sid, who = OWNER) => call(payouts.vendorPayouts, who, { action: 'pay', settlementId: sid });
  const hold = (sid, on, reason = 'Address check', who = OWNER) => call(setSettlementHold, who, { settlementId: sid, hold: on, reason });
  const a = seller('asha', 65880);
  store.set('payout_control/main', { enabled: true, enabledAt: '2026-12-01T00:00:00.000Z' }); // left over from the old automatic mode
  await run(); await run(new Date('2026-12-29T12:15:00Z'));
  check('Nothing is ever sent by itself, not even on Tuesday 5 to 6 PM', bank.posts.length === 0 && st(a).status === 'ready_for_payment');
  process.env.CASHFREE_PAYOUT_ENVIRONMENT = 'SANDBOX';
  const sandboxPay = await pay(a);
  process.env.CASHFREE_PAYOUT_ENVIRONMENT = 'PRODUCTION';
  check('Test keys can never pay', !sandboxPay.ok && bank.posts.length === 0, JSON.stringify(sandboxPay));
  const notOwner = await pay(a, ADMIN);
  const sellerTries = await call(payouts.vendorPayouts, person('x', 'vendor', 'x@test.in'), { action: 'status' });
  const sellerHolds = await hold(a, true, 'mine', person('x', 'vendor', 'x@test.in'));
  check('Only the owner sends; sellers cannot look or hold', !notOwner.ok && !sellerTries.ok && !sellerHolds.ok && bank.posts.length === 0, JSON.stringify([notOwner, sellerTries, sellerHolds]));

  // ---------- hold ----------
  const noReason = await hold(a, true, ' ');
  const held = await hold(a, true);
  const wh = get('vendor_wallets/asha');
  const payHeld = await pay(a);
  const markHeld = await call(markSettlementPaid, OWNER, { settlementId: a, utr: 'HAND123456', paidOn: '2026-12-29', amountPaise: 65880 });
  check('Held: needs a reason, moves to On hold, cannot be sent or marked paid', !noReason.ok && held.ok && st(a).status === 'on_hold' && wh.settling === 0 && wh.onHold === 65880 && !payHeld.ok && !markHeld.ok && bank.posts.length === 0 && /Address check/.test(get(`notifications/${a}_hold`).message), JSON.stringify([noReason, held, wh, payHeld, markHeld]));
  const heldTwice = await hold(a, true); const freed = await hold(a, false); const freedTwice = await hold(a, false);
  check('Released once: back to To be paid, wallet as before', !heldTwice.ok && freed.ok && !freedTwice.ok && st(a).status === 'ready_for_payment' && !st(a).holdReason && get('vendor_wallets/asha').settling === 65880 && get('vendor_wallets/asha').onHold === 0, JSON.stringify([heldTwice, freed, freedTwice, st(a)]));

  // ---------- one click ----------
  await Promise.all([pay(a), pay(a)]); await run();
  const p = bank.posts[0];
  check('Sent once, exact amount, to the verified account', bank.posts.length === 1 && p.transfer_amount === 658.8 && p.beneficiary_details.beneficiary_instrument_details.bank_account_number === '123456789012' && p.beneficiary_details.beneficiary_name === 'Asha K Farm' && /^\w{1,40}$/.test(p.transfer_id), JSON.stringify(bank.posts));
  const byHand = await call(markSettlementPaid, OWNER, { settlementId: a, utr: 'HAND123456', paidOn: '2026-12-29', amountPaise: 65880 });
  const twice = await call(payouts.vendorPayouts, OWNER, { action: 'pay', settlementId: a });
  const holdLate = await hold(a, true);
  check('While the money is on its way it cannot be paid again or held', st(a).status === 'processing' && !byHand.ok && !twice.ok && !holdLate.ok && bank.posts.length === 1, JSON.stringify([byHand, twice]));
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
  const b = seller('bala', 10000); bank.next = 'timeout'; await pay(b); await run();
  check('Answer lost after Cashfree accepted: found by its id, not sent twice', bank.posts.length === n + 1 && st(b).status === 'processing' && st(b).payout.status === 'RECEIVED', JSON.stringify(st(b)));
  n = bank.posts.length;
  const c = seller('chitra', 20000); bank.next = 'lost'; bank.lookupDown = true; await pay(c); backdate(c, 5); await run();
  const waiting = st(c).status; backdate(c, 45); await run();
  check('Cashfree unreachable: waits, then asks the owner; never re-sends', waiting === 'processing' && st(c).status === 'needs_review' && bank.posts.length === n + 1, `${waiting} ${st(c).status} ${bank.posts.length - n}`);
  const blind = await call(payouts.vendorPayouts, OWNER, { action: 'check', settlementId: c });
  bank.lookupDown = false;
  const cleared = await call(payouts.vendorPayouts, OWNER, { action: 'check', settlementId: c });
  check('"Check again" re-sends only when Cashfree has no record, with the same id', !blind.ok && cleared.ok && bank.posts.length === n + 2 && bank.posts[n].transfer_id === bank.posts[n + 1].transfer_id && st(c).status === 'processing', JSON.stringify([blind, cleared, st(c)]));

  // ---------- cannot be paid ----------
  const d = seller('devi', 30000); bank.next = 'low'; await pay(d);
  check('Not enough balance: failed with a clear reason, money still owed', st(d).status === 'failed' && /Not enough money/.test(st(d).failureReason) && get('vendor_wallets/devi').settling === 30000, JSON.stringify(st(d)));
  const hand = await call(markSettlementPaid, OWNER, { settlementId: d, utr: 'HAND999999', paidOn: '2026-12-29', amountPaise: 30000 });
  await hook({ type: 'TRANSFER_FAILED', data: { transfer_id: st(d).payout.transferId } });
  check('Then paid by hand; later news about the failed transfer does not undo it', hand.ok && st(d).status === 'paid' && get('vendor_wallets/devi').paidOut === 30000, JSON.stringify([hand, st(d)]));
  n = bank.posts.length;
  const e = seller('esha', 1000, { bank: { verificationStatus: 'pending' } }); const f = seller('farid', 1000, { bank: { ifscCode: 'BAD' } }); const pe = await pay(e); const pf = await pay(f);
  check('Unchecked or wrong bank details are never paid', bank.posts.length === n && st(e).status === 'ready_for_payment' && /waiting for your check/.test(pe.err) && /missing or wrong/.test(pf.err), JSON.stringify([pe, pf]));
  const g = seller('gita', 4000); await pay(g); settle(st(g).payout.transferId, { transfer_amount: 400 }); await run();
  check('Different amount at Cashfree: stopped for review, not booked', st(g).status === 'needs_review' && get('vendor_wallets/gita').paidOut === 0, JSON.stringify(st(g)));

  // ---------- the calculation kept on the settlement ----------
  // ₹1000 item, 2 kg, 20% -> commission 200, courier 106.20, seller 693.80. A ₹60 order cannot cover its courier: 58.20 moves to a later payout.
  store.set('vendors/isha', { id: 'isha', storeName: 'isha', ownerUid: 'isha' }); store.set('vendor_wallets/isha', { available: 69380, settling: 0, adjustmentDue: 5820 });
  const part = (id, items) => store.set(`orders/${id}/vendor_orders/isha`, { orderNumber: id, vendorId: 'isha', subtotalPaise: items, commissionPercent: 20, commissionPaise: items / 5, vendorPayablePaise: items * 0.8, courierChargePaise: 10620, courier: { billableWeightGrams: 2000 }, deliveredAt: '2026-12-24T06:00:00.000Z', earnings: { state: 'eligible', eligibleAt: '2026-12-24T06:00:00.000Z' } });
  part('R1', 100000); part('R2', 6000);
  await settleVendorForCycle('isha', cycleId, '2026-12-28T18:29:59.999Z', 'test');
  const r = st(`${cycleId}_isha`); const x = r.breakdown;
  check('₹1000, 2 kg: commission ₹200, courier ₹106.20, seller ₹693.80, each kept on the order line', r.orders.find((o) => o.orderId === 'R1').netPaise === 69380 && r.orders.find((o) => o.orderId === 'R1').commissionPaise === 20000 && r.orders.find((o) => o.orderId === 'R1').courierChargePaise === 10620, JSON.stringify(r));
  check('Items − commission − courier + courier moved to later = total; earlier deductions come after', x.itemsPaise - x.sellerCouponPaise - x.commissionPaise - x.courierPaise + x.courierOwedPaise === r.grossPaise && r.grossPaise - r.adjustmentsPaise === r.amountPaise, JSON.stringify(r));
  check('Every request carried a valid signature', bank.badSignature === 0, `${bank.badSignature} bad`);

  console.log(`\nSUMMARY: ${passed} pass / ${failed} fail`);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('HARNESS ERROR', err); process.exit(2); });
