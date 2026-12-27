/**
 * Weekly vendor settlement (R5–R7).
 *  - Every Tuesday 17:00 IST (vendors are promised their money between 5 and 6 PM) a cycle (previous Tuesday 00:00 → Monday 23:59:59 IST) is created once and locked.
 *  - Only delivered sub-orders (earnings.state == 'eligible', eligibleAt ≤ cycle end) are included.
 *  - Refunds after settlement (wallet.adjustmentDue) are deducted.
 *  - The settlement becomes `ready_for_payment`. No money moves by itself: the owner settles each seller with one
 *    click (vendorPayouts.ts), or pays from the bank and records the UTR with markSettlementPaid.
 *  - An administrator can put a settlement `on_hold`; it cannot be paid until it is released.
 *    Nothing is ever marked paid without a UTR.
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db, FieldValue, REGION, requireAccess, nowIso, rupees, audit } from './core';
import { netPayablePaise } from './ledger';

const IST_OFFSET_MS = 330 * 60_000;

/** End of the most recent completed cycle (Monday 23:59:59.999 IST) at or before `now`. */
export function cycleWindow(now: Date) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);           // wall clock in IST, read via UTC getters
  const day = ist.getUTCDay();                                     // 0 Sun … 2 Tue
  const daysSinceMonday = (day + 6) % 7;                           // Mon → 0
  const monday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - (daysSinceMonday === 0 ? 7 : daysSinceMonday)));
  // If today is Monday the cycle ending today is not complete yet → use last Monday (handled above).
  const endIst = new Date(monday.getTime() + 86400_000 - 1);       // Monday 23:59:59.999 (IST wall clock)
  const startIst = new Date(endIst.getTime() - 7 * 86400_000 + 1); // previous Tuesday 00:00 IST
  const end = new Date(endIst.getTime() - IST_OFFSET_MS);
  const start = new Date(startIst.getTime() - IST_OFFSET_MS);
  const cycleId = `CYCLE-${monday.toISOString().slice(0, 10)}`;
  return { cycleId, startIso: start.toISOString(), endIso: end.toISOString() };
}

async function bankSnapshot(vendorId: string) {
  const [v, priv] = await Promise.all([
    db().collection('vendors').doc(vendorId).get(),
    db().collection('vendors').doc(vendorId).collection('private').doc('settlement').get(),
  ]);
  const vd = v.data() || {};
  const s = { ...(vd.settlement || {}), ...(priv.data() || {}) };
  const acc = String(s.accountNumber || '');
  return {
    vendorName: vd.storeName || vd.businessName || vendorId,
    ownerUid: vd.ownerUid || vendorId,
    bank: {
      beneficiaryName: s.beneficiaryName || vd.ownerName || '', bankName: s.bankName || '', ifscCode: s.ifscCode || '',
      accountNumberMasked: acc.length > 4 ? `•••• ${acc.slice(-4)}` : (acc ? '••••' : ''),
      // Details a vendor typed in themselves wait for an administrator to verify them before money goes there.
      hasBankDetails: Boolean(acc && s.ifscCode) && s.verificationStatus !== 'pending',
      verificationStatus: s.verificationStatus || (acc && s.ifscCode ? 'verified' : 'missing'),
    },
  };
}

/** How one order's payout was calculated, frozen on the settlement so later refunds never change an old report. */
function settledOrderRow(so: any) {
  const share = Number(so.vendorPayablePaise) || 0;
  const courier = Number(so.courierChargePaise) || 0;
  return {
    orderId: so.orderNumber, vendorPayablePaise: share, courierChargePaise: courier, netPaise: netPayablePaise(so),
    itemsPaise: Number(so.subtotalPaise) || 0, sellerCouponPaise: Number(so.vendorFundedDiscountPaise) || 0,
    commissionPaise: Number(so.commissionPaise) || 0, commissionPercent: Number(so.commissionPercent) || 0,
    weightGrams: Number(so.courier?.actualBillableGrams ?? so.courier?.billableWeightGrams) || null,
    deliveredAt: so.deliveredAt || null,
    // Courier above the seller's share: not paid out here, it is in the wallet's adjustmentDue.
    courierOwedPaise: Math.max(0, courier - share),
  };
}

/** Builds (once) the settlement for one vendor in one cycle. Returns null when nothing is due. */
export async function settleVendorForCycle(vendorId: string, cycleId: string, cutoffIso: string, triggeredBy: string) {
  const candidates = await db().collectionGroup('vendor_orders')
    .where('vendorId', '==', vendorId).where('earnings.state', '==', 'eligible').get();
  const due = candidates.docs.filter((d) => String(d.data().earnings?.eligibleAt || '') <= cutoffIso);
  const walletRef = db().collection('vendor_wallets').doc(vendorId);
  const settlementId = `${cycleId}_${vendorId}`;
  const sRef = db().collection('vendor_settlements').doc(settlementId);
  const info = await bankSnapshot(vendorId);

  return db().runTransaction(async (t) => {
    const existing = await t.get(sRef);
    if (existing.exists) return { settlementId, skipped: 'already_created' };
    const w = (await t.get(walletRef)).data() || {};
    const fresh = due.length ? await t.getAll(...due.map((d) => d.ref)) : [];
    const rows = fresh.filter((d) => d.data()?.earnings?.state === 'eligible');
    const adjustmentDue = Math.max(0, Number(w.adjustmentDue || 0));
    if (rows.length === 0 && adjustmentDue === 0) return null;
    const orders = rows.map((d) => settledOrderRow(d.data()));
    const total = (key: 'netPaise' | 'itemsPaise' | 'sellerCouponPaise' | 'commissionPaise' | 'courierChargePaise' | 'courierOwedPaise') => orders.reduce((s, o) => s + o[key], 0);
    const gross = total('netPaise');
    if (gross === 0) return null; // nothing to pay; adjustments wait for future earnings
    const offset = Math.min(gross, adjustmentDue);
    const net = gross - offset;
    const ts = nowIso();
    const status = net > 0 ? 'ready_for_payment' : 'offset_by_adjustments';
    t.set(sRef, {
      id: settlementId, batchId: cycleId, cycleId, vendorId, vendorName: info.vendorName,
      grossPaise: gross, adjustmentsPaise: offset, amountPaise: net, amount: rupees(net), currency: 'INR',
      orderCount: rows.length, orders,
      breakdown: { itemsPaise: total('itemsPaise'), sellerCouponPaise: total('sellerCouponPaise'), commissionPaise: total('commissionPaise'), courierPaise: total('courierChargePaise'), courierOwedPaise: total('courierOwedPaise') },
      status, bankDetails: info.bank, needsBankDetails: !info.bank.hasBankDetails,
      scheduledDay: 'Tuesday', cutoffAt: cutoffIso, triggeredBy, createdAt: ts, updatedAt: ts,
    });
    rows.forEach((d) => t.update(d.ref, { 'earnings.state': net > 0 ? 'in_settlement' : 'settled', 'earnings.settlementId': settlementId, updatedAt: ts }));
    t.set(walletRef, {
      available: FieldValue.increment(-gross), availableBalance: FieldValue.increment(-gross),
      settling: FieldValue.increment(net), adjustmentDue: FieldValue.increment(-offset), updatedAt: ts,
    }, { merge: true });
    t.set(db().collection('financial_ledger').doc(`${settlementId}_batched`), {
      id: `${settlementId}_batched`, vendorId, account: `vendor:${vendorId}`, settlementId, entryType: 'settlement_batched', direction: 'transfer',
      bucket: 'settling', status: 'settled', amountPaise: net, metadata: { grossPaise: gross, adjustmentsPaise: offset, orderCount: rows.length },
      description: `Settlement ${settlementId}: ₹${rupees(gross)} earnings − ₹${rupees(offset)} adjustments = ₹${rupees(net)} to pay`, createdAt: ts,
    });
    t.set(db().collection('notifications').doc(`${settlementId}_ready`), {
      userId: info.ownerUid, vendorId, type: 'settlement_ready', title: 'Weekly settlement calculated',
      message: `₹${rupees(net)} for ${rows.length} delivered order(s) will be transferred to your bank.`, settlementId, read: false, createdAt: ts,
    });
    return { settlementId, amountPaise: net, status };
  });
}

export async function runSettlementCycle(now: Date, triggeredBy: string) {
  const { cycleId, startIso, endIso } = cycleWindow(now);
  const cycleRef = db().collection('settlement_cycles').doc(cycleId);
  try {
    await cycleRef.create({ cycleId, startAt: startIso, endAt: endIso, status: 'running', triggeredBy, createdAt: nowIso() });
  } catch {
    const c = (await cycleRef.get()).data();
    if (c?.status === 'completed') return { cycleId, skipped: 'already_completed' };
  }
  const eligible = await db().collectionGroup('vendor_orders').where('earnings.state', '==', 'eligible').get();
  const vendors = Array.from(new Set(eligible.docs.filter((d) => String(d.data().earnings?.eligibleAt || '') <= endIso).map((d) => String(d.data().vendorId))));
  const results: any[] = [];
  for (const vendorId of vendors) {
    try { results.push(await settleVendorForCycle(vendorId, cycleId, endIso, triggeredBy)); }
    catch (e: any) { console.error(`[settlement] ${cycleId} ${vendorId}`, e?.message); results.push({ vendorId, error: String(e?.message || e) }); }
  }
  const created = results.filter((r) => r && r.settlementId && !r.skipped);
  await cycleRef.set({
    status: results.some((r) => r?.error) ? 'completed_with_errors' : 'completed', completedAt: nowIso(),
    vendorsCount: created.length, totalPaise: created.reduce((s, r) => s + (r.amountPaise || 0), 0),
  }, { merge: true });
  return { cycleId, created: created.length, results };
}

export const tuesdayVendorSettlement = onSchedule({ schedule: '0 17 * * 2', timeZone: 'Asia/Kolkata', region: REGION, timeoutSeconds: 540 }, async () => {
  const r = await runSettlementCycle(new Date(), 'scheduler');
  console.log('[settlement] done', JSON.stringify({ cycleId: r.cycleId, created: (r as any).created }));
});

/** Admin: run the current cycle now (same rules, same lock) — e.g. if the scheduler was down. */
export const triggerManualSettlement = onCall({ region: REGION, timeoutSeconds: 300 }, async (request) => {
  const caller = await requireAccess(request.auth, 'finance', 'edit');
  const r = await runSettlementCycle(new Date(), caller.uid);
  await audit(caller.uid, 'settlement_cycle_run', 'settlement_cycle', r.cycleId, { created: (r as any).created ?? 0 });
  return { success: true, ...r };
});

/** The sub-orders a settlement pays for. */
export function settlementOrderRefs(d: any) {
  return (d.orders || []).map((o: any) => db().collection('orders').doc(o.orderId).collection('vendor_orders').doc(d.vendorId));
}

interface PaidBooking {
  utr: string; paidOn: string; paidBy: string; payoutMode: 'manual_bank_transfer' | 'cashfree_payouts';
  from: string[];                 // statuses this booking may start from
  transferId?: string;            // Cashfree transfer that must still be the current one
  chargePaise?: number;           // bank transfer charge incl. GST; BioCart pays it, the seller gets the full amount
  extra?: Record<string, any>;    // more fields for the settlement document
}

/** Books a settlement as paid, once: settlement, sub-orders, wallet, ledger and the seller's notification. */
export async function bookSettlementPaid(settlementId: string, p: PaidBooking) {
  const sRef = db().collection('vendor_settlements').doc(settlementId);
  const pre = await sRef.get();
  if (!pre.exists) throw new HttpsError('not-found', 'Settlement not found.');
  const owner = (await bankSnapshot(String(pre.data()!.vendorId))).ownerUid;
  await db().runTransaction(async (t) => {
    const d = (await t.get(sRef)).data()!;
    if (d.status === 'paid') throw new HttpsError('failed-precondition', 'This settlement is already marked as paid.');
    if (!p.from.includes(d.status) || (p.transferId && d.payout?.transferId !== p.transferId)) throw new HttpsError('failed-precondition', `Settlement is "${d.status}" and cannot be paid.`);
    const subRefs = settlementOrderRefs(d);
    const subs = subRefs.length ? await t.getAll(...subRefs) : [];
    const ts = nowIso();
    const ledgerId = Number(d.payout?.attempt) > 1 ? `${settlementId}_payout_${d.payout.attempt}` : `${settlementId}_payout`;
    t.update(sRef, { status: 'paid', utr: p.utr, paidOn: p.paidOn, paidAt: ts, paidBy: p.paidBy, payoutMode: p.payoutMode, updatedAt: ts, ...(p.extra || {}) });
    subs.forEach((sd) => { if (sd.exists) t.update(sd.ref, { 'earnings.state': 'settled', updatedAt: ts }); });
    t.set(db().collection('vendor_wallets').doc(d.vendorId), {
      settling: FieldValue.increment(-d.amountPaise), paidOut: FieldValue.increment(d.amountPaise),
      lifetimeSettled: FieldValue.increment(d.amountPaise), lastPayoutDate: ts, updatedAt: ts,
    }, { merge: true });
    t.set(db().collection('financial_ledger').doc(ledgerId), {
      id: ledgerId, vendorId: d.vendorId, account: `vendor:${d.vendorId}`, settlementId, entryType: 'vendor_payout_disbursed',
      direction: 'debit', bucket: 'paid_out', status: 'settled', amountPaise: d.amountPaise, utr: p.utr,
      description: `Settlement ${settlementId} paid by bank transfer, UTR ${p.utr} on ${p.paidOn}`, createdAt: ts,
    });
    if (p.chargePaise) {
      t.set(db().collection('financial_ledger').doc(`${ledgerId}_charge`), {
        id: `${ledgerId}_charge`, account: 'company', settlementId, entryType: 'payout_charge', direction: 'debit', status: 'settled',
        amountPaise: p.chargePaise, description: `Settlement ${settlementId}: Cashfree transfer charge ₹${rupees(p.chargePaise)} incl. GST (paid by BioCart)`, createdAt: ts,
      });
      t.set(db().collection('company_wallet').doc('main'), { payoutChargesPaise: FieldValue.increment(p.chargePaise), updatedAt: ts }, { merge: true });
    }
    t.set(db().collection('notifications').doc(`${settlementId}_paid`), {
      userId: owner, vendorId: d.vendorId, type: 'payout_disbursed', title: 'Settlement paid',
      message: `₹${rupees(d.amountPaise)} was transferred to your bank. UTR ${p.utr}.`, settlementId, read: false, createdAt: ts,
    });
  });
}

export const markSettlementPaid = onCall({ region: REGION }, async (request) => {
  const caller = await requireAccess(request.auth, 'finance', 'edit');
  const settlementId = String(request.data?.settlementId || '');
  const utr = String(request.data?.utr || '').trim().toUpperCase();
  const paidOn = String(request.data?.paidOn || '').trim();
  const amountPaise = Number(request.data?.amountPaise);
  if (!/^[A-Z0-9]{6,30}$/.test(utr)) throw new HttpsError('invalid-argument', 'Enter the bank UTR / reference number (6–30 letters or digits).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new HttpsError('invalid-argument', 'Enter the payment date.');
  const dup = await db().collection('vendor_settlements').where('utr', '==', utr).limit(1).get();
  if (!dup.empty && dup.docs[0].id !== settlementId) throw new HttpsError('already-exists', 'This UTR is already recorded on another settlement.');
  const pre = await db().collection('vendor_settlements').doc(settlementId).get();
  if (!pre.exists) throw new HttpsError('not-found', 'Settlement not found.');
  if (amountPaise !== pre.data()!.amountPaise) throw new HttpsError('invalid-argument', `Amount must be exactly ₹${rupees(pre.data()!.amountPaise)}.`);
  // `processing` and `needs_review` are left out: a bank transfer may already be on its way.
  await bookSettlementPaid(settlementId, { utr, paidOn, paidBy: caller.uid, payoutMode: 'manual_bank_transfer', from: ['ready_for_payment', 'failed'], extra: { failureReason: FieldValue.delete() } });
  await audit(caller.uid, 'settlement_marked_paid', 'vendor_settlement', settlementId, { utr, paidOn, amountPaise });
  return { success: true, settlementId, status: 'paid' };
});

/** Admin: keep one seller's payout back, or release it again. A transfer that is on its way cannot be held. */
export const setSettlementHold = onCall({ region: REGION }, async (request) => {
  const caller = await requireAccess(request.auth, 'finance', 'edit');
  const settlementId = String(request.data?.settlementId || '');
  const hold = request.data?.hold === true;
  const reason = String(request.data?.reason || '').trim().slice(0, 200);
  if (!settlementId || settlementId.includes('/')) throw new HttpsError('invalid-argument', 'Settlement is required.');
  if (hold && reason.length < 3) throw new HttpsError('invalid-argument', 'Write the reason. The seller will see it.');
  const sRef = db().collection('vendor_settlements').doc(settlementId);
  const pre = (await sRef.get()).data();
  if (!pre) throw new HttpsError('not-found', 'Settlement not found.');
  const owner = (await bankSnapshot(String(pre.vendorId))).ownerUid;
  await db().runTransaction(async (t) => {
    const s = (await t.get(sRef)).data()!;
    const allowed = hold ? ['ready_for_payment', 'failed'] : ['on_hold'];
    if (!allowed.includes(s.status)) throw new HttpsError('failed-precondition', `Settlement is "${s.status}" and cannot be ${hold ? 'held' : 'released'}.`);
    const ts = nowIso();
    t.update(sRef, hold
      ? { status: 'on_hold', holdReason: reason, heldBy: caller.uid, heldAt: ts, failureReason: FieldValue.delete(), updatedAt: ts }
      : { status: 'ready_for_payment', holdReason: FieldValue.delete(), releasedBy: caller.uid, releasedAt: ts, updatedAt: ts });
    const amount = hold ? s.amountPaise : -s.amountPaise;
    t.set(db().collection('vendor_wallets').doc(s.vendorId), { settling: FieldValue.increment(-amount), onHold: FieldValue.increment(amount), updatedAt: ts }, { merge: true });
    t.set(db().collection('notifications').doc(`${settlementId}_hold`), {
      userId: owner, vendorId: s.vendorId, type: hold ? 'settlement_on_hold' : 'settlement_released', settlementId, read: false, createdAt: ts,
      title: hold ? 'Payout on hold' : 'Payout released',
      message: hold ? `₹${rupees(s.amountPaise)} is on hold. Reason: ${reason}` : `₹${rupees(s.amountPaise)} is no longer on hold and will be paid.`,
    });
  });
  await audit(caller.uid, hold ? 'settlement_held' : 'settlement_released', 'vendor_settlement', settlementId, { reason: reason || null, amountPaise: pre.amountPaise });
  return { success: true, settlementId, status: hold ? 'on_hold' : 'ready_for_payment' };
});

/** Replaced by vendorPayouts (vendorPayouts.ts); kept so older open admin pages get a clear answer. */
export const retryVendorPayout = onCall({ region: REGION }, async (request) => {
  await requireAccess(request.auth, 'finance', 'edit');
  throw new HttpsError('failed-precondition', 'Please refresh this page and use "Settle".');
});
