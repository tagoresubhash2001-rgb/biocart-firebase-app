/**
 * Automatic vendor payouts through Cashfree Payouts (API v2, 2024-01-01).
 *
 *  - Off until the owner turns it on. Tuesday 5 PM: settlement.ts calculates, then vendorPayoutWorker sends.
 *  - A settlement is claimed in a transaction before the bank request goes out, so two runs never send it twice.
 *  - An unclear answer (timeout, 5xx) is never re-sent by itself. We ask Cashfree what happened to that
 *    transfer id; if it stays unclear the settlement becomes `needs_review` for the owner.
 *  - A new transfer id is used only after Cashfree has said the previous one failed.
 *  - Money is booked as paid only from Cashfree's own status API, never from a webhook body.
 *
 * Secrets are named here as plain strings, not defineSecret(), so every other function still deploys
 * before the owner has created them. Only the functions in this file need them.
 */
import * as crypto from 'node:crypto';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db, FieldValue, REGION, requireAccess, requireOwner, nowIso, rupees, audit } from './core';
import { verifyCashfreeSignature } from './cashfreeApi';
import { netPayablePaise } from './ledger';
import { bookSettlementPaid, cycleWindow, settlementOrderRefs } from './settlement';

const PAYOUT_SECRETS = ['CASHFREE_PAYOUT_CLIENT_ID', 'CASHFREE_PAYOUT_CLIENT_SECRET', 'CASHFREE_PAYOUT_PUBLIC_KEY', 'CASHFREE_PAYOUT_ENVIRONMENT'];
const API_VERSION = '2024-01-01';
const REQUEST_TIMEOUT_MS = 25_000;
/** How long an unclear transfer is re-checked before the owner is asked to look at it. */
const UNCLEAR_MS = 30 * 60_000;
/** "Sent to the beneficiary bank" counts as paid after this long without being returned. */
const SENT_IS_PAID_MS = 24 * 3600_000;
/** A credited transfer can still be returned by the bank; keep checking for this long. */
const WATCH_MS = 3 * 86400_000;
const IST_OFFSET_MS = 330 * 60_000;

const controlRef = () => db().collection('payout_control').doc('main'); // no client rule: only this file reads or writes it
const settlementRef = (id: string) => db().collection('vendor_settlements').doc(id);

// ---------------------------------------------------------------------------
// Cashfree Payouts client
// ---------------------------------------------------------------------------
interface PayoutConfig { clientId: string; clientSecret: string; publicKey: string; env: 'PRODUCTION' | 'SANDBOX'; baseUrl: string }

function payoutConfig(): PayoutConfig | null {
  const [clientId, clientSecret, rawKey, rawEnv] = PAYOUT_SECRETS.map((name) => (process.env[name] || '').trim());
  const env = rawEnv.toUpperCase();
  if (!clientId || !clientSecret || !rawKey || (env !== 'PRODUCTION' && env !== 'SANDBOX')) return null;
  return {
    clientId, clientSecret, publicKey: rawKey.replace(/\\n/g, '\n'), env,
    baseUrl: env === 'PRODUCTION' ? 'https://api.cashfree.com/payout' : 'https://sandbox.cashfree.com/payout',
  };
}

/** Real settlements may only be paid with real money: a sandbox "SUCCESS" must never mark a seller as paid. */
function productionConfig(): PayoutConfig {
  const cfg = payoutConfig();
  if (!cfg) throw new HttpsError('failed-precondition', 'Cashfree Payouts keys are not added yet.');
  if (cfg.env !== 'PRODUCTION') throw new HttpsError('failed-precondition', 'Cashfree Payouts is using test keys. Add the live keys to pay sellers.');
  return cfg;
}

/** Cloud Functions have no fixed IP to whitelist, so each request carries clientId.timestamp encrypted with Cashfree's public key. */
function requestSignature(cfg: PayoutConfig): string {
  const data = Buffer.from(`${cfg.clientId}.${Math.floor(Date.now() / 1000)}`);
  return crypto.publicEncrypt({ key: cfg.publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, data).toString('base64');
}

interface ApiReply { status: number; body: any }

/** status 0 = no answer (network error or timeout). */
async function payoutRequest(cfg: PayoutConfig, method: 'GET' | 'POST', path: string, body?: any): Promise<ApiReply> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json', Accept: 'application/json', 'x-api-version': API_VERSION,
    'x-client-id': cfg.clientId, 'x-client-secret': cfg.clientSecret, 'x-cf-signature': requestSignature(cfg),
  };
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const text = await res.text();
    try { return { status: res.status, body: text ? JSON.parse(text) : null }; } catch { return { status: res.status, body: { message: text.slice(0, 200) } }; }
  } catch (e: any) {
    return { status: 0, body: { message: e?.message || 'No answer' } };
  }
}

type Lookup = { kind: 'found'; transfer: any } | { kind: 'missing' } | { kind: 'unknown'; reason: string };

async function lookupTransfer(cfg: PayoutConfig, transferId: string): Promise<Lookup> {
  const r = await payoutRequest(cfg, 'GET', `/transfers?transfer_id=${encodeURIComponent(transferId)}`);
  if (r.status === 200 && r.body?.status) return { kind: 'found', transfer: r.body };
  if (r.status === 404 && r.body?.code === 'transfer_id_not_found') return { kind: 'missing' };
  return { kind: 'unknown', reason: `Cashfree ${r.status || 'did not answer'}: ${r.body?.message || r.body?.code || ''}`.slice(0, 200) };
}

// ---------------------------------------------------------------------------
// Applying Cashfree's answer to a settlement
// ---------------------------------------------------------------------------
const FAILED_STATUSES = ['FAILED', 'REJECTED', 'MANUALLY_REJECTED', 'REVERSED'];

function failureText(tr: any): string {
  if (String(tr.status_code) === 'INSUFFICIENT_BALANCE') return 'Not enough money in Cashfree Payouts. Add money there, then press "Pay with Cashfree".';
  return `${tr.status_description || tr.status_code || tr.status}`.slice(0, 200);
}

/** Moves a settlement to `failed`. If it was already booked as paid, the booking is undone. */
async function bookTransferFailed(settlementId: string, transferId: string, reason: string, transferStatus: string) {
  const ref = settlementRef(settlementId);
  const undone = await db().runTransaction(async (t) => {
    const s = (await t.get(ref)).data();
    if (!s || s.payout?.transferId !== transferId) return null;
    const ts = nowIso();
    const update = { status: 'failed', failureReason: reason, 'payout.status': transferStatus, 'payout.watch': false, updatedAt: ts };
    if (s.status === 'processing' || s.status === 'needs_review') { t.update(ref, update); return null; }
    if (s.status !== 'paid' || s.payoutMode !== 'cashfree_payouts') return null;

    const orderRefs = settlementOrderRefs(s);
    const subs = orderRefs.length ? await t.getAll(...orderRefs) : [];
    t.update(ref, { ...update, utr: FieldValue.delete(), paidAt: FieldValue.delete(), paidOn: FieldValue.delete(), returnedUtr: s.utr || null });
    subs.forEach((d) => { if ((d.data() as any)?.earnings?.state === 'settled') t.update(d.ref, { 'earnings.state': 'in_settlement', updatedAt: ts }); });
    t.set(db().collection('vendor_wallets').doc(s.vendorId), {
      settling: FieldValue.increment(s.amountPaise), paidOut: FieldValue.increment(-s.amountPaise),
      lifetimeSettled: FieldValue.increment(-s.amountPaise), updatedAt: ts,
    }, { merge: true });
    t.set(db().collection('financial_ledger').doc(`${transferId}_returned`), {
      id: `${transferId}_returned`, vendorId: s.vendorId, account: `vendor:${s.vendorId}`, settlementId, entryType: 'vendor_payout_returned',
      direction: 'credit', bucket: 'settling', status: 'settled', amountPaise: s.amountPaise, utr: s.utr || null,
      description: `Settlement ${settlementId}: the bank returned the transfer (${reason})`, createdAt: ts,
    });
    return s;
  });
  if (!undone) return;
  await audit('cashfree_payouts', 'settlement_payout_returned', 'vendor_settlement', settlementId, { transferId, reason });
  const vendor = (await db().collection('vendors').doc(undone.vendorId).get()).data() || {};
  await db().collection('notifications').doc(`${transferId}_returned`).set({
    userId: vendor.ownerUid || undone.vendorId, vendorId: undone.vendorId, type: 'settlement_returned', title: 'Bank returned your payment',
    message: `Your bank returned ₹${rupees(undone.amountPaise)}. Please check your bank details. BioCart will send it again.`,
    settlementId, read: false, createdAt: nowIso(),
  });
}

async function applyTransfer(settlementId: string, tr: any): Promise<void> {
  const ref = settlementRef(settlementId);
  const s = (await ref.get()).data();
  if (!s || !s.payout || s.payout.transferId !== tr.transfer_id) return;
  const transferId = s.payout.transferId;
  const status = String(tr.status || '').toUpperCase();

  if (FAILED_STATUSES.includes(status)) return bookTransferFailed(settlementId, transferId, failureText(tr), status);
  if (s.status === 'paid') return;
  if (s.status !== 'processing' && s.status !== 'needs_review') return;

  if (Math.round(Number(tr.transfer_amount) * 100) !== s.amountPaise) {
    await ref.update({ status: 'needs_review', failureReason: `Cashfree shows ₹${tr.transfer_amount} for this transfer. Check it in the Cashfree dashboard.`, updatedAt: nowIso() });
    return;
  }
  const utr = String(tr.transfer_utr || '').trim().toUpperCase();
  const sentLongAgo = Date.now() - Date.parse(s.payout.requestedAt) > SENT_IS_PAID_MS;
  if (status === 'SUCCESS' && utr && (tr.status_code === 'COMPLETED' || sentLongAgo)) {
    await bookSettlementPaid(settlementId, {
      utr, paidOn: new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10), paidBy: 'cashfree_payouts',
      payoutMode: 'cashfree_payouts', from: ['processing', 'needs_review'], transferId,
      chargePaise: Math.round((Number(tr.transfer_service_charge) || 0) * 100) + Math.round((Number(tr.transfer_service_tax) || 0) * 100),
      extra: {
        failureReason: FieldValue.delete(), providerReferenceId: tr.cf_transfer_id ? String(tr.cf_transfer_id) : null,
        'payout.status': 'SUCCESS', 'payout.watch': true, 'payout.watchUntil': new Date(Date.now() + WATCH_MS).toISOString(),
      },
    });
    return;
  }
  // Still on its way (RECEIVED, QUEUED, PENDING, APPROVAL_PENDING, or sent but not yet confirmed).
  await db().runTransaction(async (t) => {
    const now = (await t.get(ref)).data();
    if (now?.payout?.transferId !== transferId || (now?.status !== 'processing' && now?.status !== 'needs_review')) return;
    t.update(ref, {
      status: 'processing', failureReason: status === 'APPROVAL_PENDING' ? 'Waiting for your approval in the Cashfree dashboard.' : FieldValue.delete(),
      providerReferenceId: tr.cf_transfer_id ? String(tr.cf_transfer_id) : null, 'payout.status': status, updatedAt: nowIso(),
    });
  });
}

/** Asks Cashfree about one transfer and applies the answer. */
async function syncSettlement(cfg: PayoutConfig, settlementId: string): Promise<void> {
  const ref = settlementRef(settlementId);
  const s = (await ref.get()).data();
  if (!s?.payout?.transferId) return;
  const found = await lookupTransfer(cfg, s.payout.transferId);
  if (found.kind === 'found') return applyTransfer(settlementId, found.transfer);
  if (s.status !== 'processing' || Date.now() - Date.parse(s.payout.requestedAt) < UNCLEAR_MS) return;
  await db().runTransaction(async (t) => {
    const now = (await t.get(ref)).data();
    if (now?.status !== 'processing' || now.payout?.transferId !== s.payout.transferId) return;
    t.update(ref, {
      status: 'needs_review', updatedAt: nowIso(),
      failureReason: found.kind === 'missing' ? 'Cashfree has no record of this transfer. Press "Check again" to send it.' : `Could not confirm this transfer. ${found.reason}`,
    });
  });
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------
/** ≤ 40 characters, letters, digits and underscore only. Same settlement + attempt always gives the same id. */
export function payoutTransferId(settlementId: string, attempt: number): string {
  return `BCP_${crypto.createHash('sha256').update(settlementId).digest('hex').slice(0, 24)}_${attempt}`;
}

/** Full details an administrator has verified; throws a plain reason when the seller cannot be paid. */
async function payableBank(vendorId: string) {
  const [v, priv] = await Promise.all([
    db().collection('vendors').doc(vendorId).get(),
    db().collection('vendors').doc(vendorId).collection('private').doc('settlement').get(),
  ]);
  const s: any = { ...(v.data()?.settlement || {}), ...(priv.data() || {}) };
  if (s.verificationStatus === 'pending') throw new HttpsError('failed-precondition', 'New bank details are waiting for your check (Vendors → Commercials).');
  const account = String(s.accountNumber || '').replace(/\s/g, '');
  const ifsc = String(s.ifscCode || '').trim().toUpperCase();
  const name = String(s.beneficiaryName || v.data()?.ownerName || '').replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!/^[A-Za-z0-9]{9,18}$/.test(account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) || !name) {
    throw new HttpsError('failed-precondition', 'Bank details are missing or wrong. Correct them in Vendors → Commercials.');
  }
  return { beneficiary_name: name, beneficiary_instrument_details: { bank_account_number: account, bank_ifsc: ifsc } };
}

/**
 * Sends one settlement. `auto` re-reads the ON switch inside the claim, so switching off stops the very next transfer.
 * needs_review keeps its old transfer id (Cashfree had no record of it); ready/failed get a new one.
 */
async function sendSettlement(cfg: PayoutConfig, settlementId: string, by: string, auto: boolean): Promise<void> {
  const ref = settlementRef(settlementId);
  const pre = (await ref.get()).data();
  if (!pre) throw new HttpsError('not-found', 'Settlement not found.');
  let bank: Awaited<ReturnType<typeof payableBank>>;
  try { bank = await payableBank(pre.vendorId); } catch (e: any) {
    if (auto) await ref.update({ failureReason: e.message, updatedAt: nowIso() });
    throw e;
  }
  const claim = await db().runTransaction(async (t) => {
    const [snap, control] = [await t.get(ref), await t.get(controlRef())];
    const s = snap.data()!;
    if (auto && control.data()?.enabled !== true) throw new HttpsError('failed-precondition', 'Automatic payouts are off.');
    const allowed = auto ? ['ready_for_payment'] : ['ready_for_payment', 'failed', 'needs_review'];
    if (!allowed.includes(s.status)) throw new HttpsError('failed-precondition', `Settlement is "${s.status}" and cannot be sent.`);
    if (!Number.isInteger(s.amountPaise) || s.amountPaise < 100) throw new HttpsError('failed-precondition', 'The amount is too small to send (minimum ₹1).');
    const attempt = s.status === 'needs_review' ? Number(s.payout.attempt) : Number(s.payout?.attempt || 0) + 1;
    const transferId = payoutTransferId(settlementId, attempt);
    const ts = nowIso();
    t.update(ref, {
      status: 'processing', failureReason: FieldValue.delete(), needsBankDetails: false,
      payout: { transferId, attempt, requestedAt: ts, requestedBy: by, status: 'REQUESTED', watch: false }, updatedAt: ts,
    });
    return { transferId, amountPaise: s.amountPaise as number, cycleId: String(s.cycleId || '') };
  });
  await audit(by, 'settlement_payout_requested', 'vendor_settlement', settlementId, { transferId: claim.transferId, amountPaise: claim.amountPaise });

  const r = await payoutRequest(cfg, 'POST', '/transfers', {
    transfer_id: claim.transferId, transfer_amount: rupees(claim.amountPaise), transfer_currency: 'INR', transfer_mode: 'banktransfer',
    beneficiary_details: bank, transfer_remarks: `BioCart ${claim.cycleId}`.replace(/[^A-Za-z0-9 ]+/g, ' ').slice(0, 70),
  });
  if (r.status === 200 && r.body?.status) return applyTransfer(settlementId, { transfer_id: claim.transferId, transfer_amount: rupees(claim.amountPaise), ...r.body });

  // Refused or unclear: only Cashfree's own record decides whether money moved.
  const found = await lookupTransfer(cfg, claim.transferId);
  if (found.kind === 'found') return applyTransfer(settlementId, found.transfer);
  const refused = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 409 && r.status !== 429;
  if (refused && (found.kind === 'missing' || r.status === 401 || r.status === 403)) {
    await bookTransferFailed(settlementId, claim.transferId, `Cashfree refused: ${r.body?.message || r.body?.code || r.status}`.slice(0, 200), 'NOT_ACCEPTED');
  }
  // Otherwise it stays `processing`; the worker keeps checking and asks the owner after UNCLEAR_MS.
}

// ---------------------------------------------------------------------------
// Worker: every 10 minutes. Sends on Tuesday 5–6 PM IST, otherwise only follows open transfers.
// ---------------------------------------------------------------------------
export async function runPayoutWorker(now: Date): Promise<{ checked: number; sent: number }> {
  const cfg = payoutConfig();
  if (!cfg || cfg.env !== 'PRODUCTION') return { checked: 0, sent: 0 };
  const settlements = db().collection('vendor_settlements');
  const [open, watched] = await Promise.all([
    settlements.where('status', '==', 'processing').get(),
    settlements.where('payout.watch', '==', true).get(),
  ]);
  for (const d of [...open.docs, ...watched.docs]) {
    try {
      await syncSettlement(cfg, d.id);
      const p = d.data().payout;
      if (p?.watch && p.watchUntil < now.toISOString()) await d.ref.update({ 'payout.watch': false });
    } catch (e: any) { console.error('[payouts] sync', d.id, e?.message); }
  }

  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const control = (await controlRef().get()).data();
  let sent = 0;
  if (control?.enabled === true && ist.getUTCDay() === 2 && ist.getUTCHours() === 17) {
    const ready = await settlements.where('cycleId', '==', cycleWindow(now).cycleId).where('status', '==', 'ready_for_payment').get();
    for (const d of ready.docs) {
      // Settlements made before the switch was turned on may already have been paid by hand.
      if (String(d.data().createdAt) < String(control.enabledAt)) continue;
      try { await sendSettlement(cfg, d.id, 'scheduler', true); sent++; } catch (e: any) { console.error('[payouts] send', d.id, e?.message); }
    }
  }
  return { checked: open.docs.length + watched.docs.length, sent };
}

export const vendorPayoutWorker = onSchedule({ schedule: '5-59/10 * * * *', timeZone: 'Asia/Kolkata', region: REGION, timeoutSeconds: 540, maxInstances: 1, secrets: PAYOUT_SECRETS }, async () => {
  const r = await runPayoutWorker(new Date());
  if (r.sent || r.checked) console.log('[payouts] worker', JSON.stringify(r));
});

/** Signed by Cashfree with the Payouts client secret. The body only tells us which transfer to look up. */
export const cashfreePayoutWebhook = onRequest({ region: REGION, secrets: PAYOUT_SECRETS }, async (req, res) => {
  const cfg = payoutConfig();
  if (!cfg || cfg.env !== 'PRODUCTION') { res.status(503).send('not configured'); return; }
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  const sig = verifyCashfreeSignature(raw, req.get('x-webhook-signature'), req.get('x-webhook-timestamp'), cfg.clientSecret);
  if (!sig.ok) { res.status(401).send('invalid signature'); return; }
  let transferId = '';
  try { transferId = String(JSON.parse(raw)?.data?.transfer_id || ''); } catch { /* not a transfer event */ }
  if (transferId) {
    const match = await db().collection('vendor_settlements').where('payout.transferId', '==', transferId).limit(1).get();
    if (!match.empty) await syncSettlement(cfg, match.docs[0].id);
  }
  res.status(200).send('ok');
});

// ---------------------------------------------------------------------------
// Admin screen
// ---------------------------------------------------------------------------
/** What the owner should have in Cashfree Payouts for the next Tuesday, from delivered orders not yet settled. */
async function upcomingPaise(cutoffIso: string): Promise<number> {
  const [eligible, wallets] = await Promise.all([
    db().collectionGroup('vendor_orders').where('earnings.state', '==', 'eligible').get(),
    db().collection('vendor_wallets').get(),
  ]);
  const byVendor = new Map<string, number>();
  eligible.docs.forEach((d) => {
    const o = d.data();
    if (String(o.earnings?.eligibleAt || '') <= cutoffIso) byVendor.set(o.vendorId, (byVendor.get(o.vendorId) || 0) + netPayablePaise(o));
  });
  const due = new Map(wallets.docs.map((w) => [w.id, Math.max(0, Number(w.data().adjustmentDue) || 0)]));
  return [...byVendor].reduce((sum, [id, gross]) => sum + Math.max(0, gross - (due.get(id) || 0)), 0);
}

export const vendorPayouts = onCall({ region: REGION, timeoutSeconds: 120, secrets: PAYOUT_SECRETS }, async (request) => {
  const action = String(request.data?.action || 'status');
  if (action === 'status') {
    await requireAccess(request.auth, 'finance', 'view');
    const cfg = payoutConfig();
    const control = (await controlRef().get()).data() || {};
    return { success: true, configured: Boolean(cfg), environment: cfg?.env || null, enabled: control.enabled === true, payoutChargesPaise: Number((await db().collection('company_wallet').doc('main').get()).data()?.payoutChargesPaise) || 0, upcomingPaise: await upcomingPaise(nowIso()) };
  }

  const caller = await requireOwner(request.auth);
  if (action === 'disable') {
    await controlRef().set({ enabled: false, changedBy: caller.uid, changedAt: nowIso() }, { merge: true });
    await audit(caller.uid, 'automatic_payouts_off', 'payout_control', 'main');
    return { success: true, enabled: false };
  }
  const cfg = productionConfig();
  if (action === 'enable') {
    // A made-up id: "not found" proves the keys and signature are accepted without moving money.
    let probe: Lookup;
    try { probe = await lookupTransfer(cfg, 'BCP_connection_check'); } catch { throw new HttpsError('failed-precondition', 'The Cashfree Payouts public key is not valid.'); }
    if (probe.kind === 'unknown') throw new HttpsError('failed-precondition', `Cashfree did not accept the Payouts keys. ${probe.reason}`);
    const ts = nowIso();
    await controlRef().set({ enabled: true, enabledAt: ts, changedBy: caller.uid, changedAt: ts }, { merge: true });
    await audit(caller.uid, 'automatic_payouts_on', 'payout_control', 'main');
    return { success: true, enabled: true };
  }

  const settlementId = String(request.data?.settlementId || '');
  if (!settlementId || settlementId.includes('/')) throw new HttpsError('invalid-argument', 'Settlement is required.');
  if (action === 'check' || action === 'pay') {
    const before = (await settlementRef(settlementId).get()).data();
    if (!before) throw new HttpsError('not-found', 'Settlement not found.');
    if (action === 'pay' || before.status === 'needs_review') {
      if (before.status === 'needs_review') {
        // Send again only when Cashfree clearly has no such transfer.
        const found = await lookupTransfer(cfg, before.payout.transferId);
        if (found.kind === 'found') await applyTransfer(settlementId, found.transfer);
        else if (found.kind === 'missing') await sendSettlement(cfg, settlementId, caller.uid, false);
        else throw new HttpsError('unavailable', `Could not check with Cashfree. ${found.reason}`);
      } else {
        await sendSettlement(cfg, settlementId, caller.uid, false);
      }
    } else {
      await syncSettlement(cfg, settlementId);
    }
    const after = (await settlementRef(settlementId).get()).data()!;
    return { success: true, status: after.status, reason: after.failureReason || null, utr: after.utr || null };
  }
  throw new HttpsError('invalid-argument', 'Unknown action.');
});
