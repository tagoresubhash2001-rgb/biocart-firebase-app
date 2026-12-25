/**
 * One-time vendor onboarding fee (owner rule 25 Dec 2026).
 *  - ₹5,000, paid online through Cashfree. Coupon RTIH gives 50% off (₹2,500).
 *  - Asked from stores that sign up after this release (vendors/{id}.onboardingFee.status = 'due').
 *    Stores that existed before have no onboardingFee field and are never blocked; an administrator
 *    can ask a store for the fee or waive it.
 *  - Payment opens once business details, store logo and at least one submitted product are in.
 *  - Products of a store that still owes the fee can be reviewed but not published.
 *
 * Payments live in vendor_fee_payments/{VOF_…}. The VOF_ id is also the Cashfree order id, which is how
 * the shared webhook tells them apart from customer orders. The money is always re-read from Cashfree.
 */
import { randomBytes } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { db, FieldValue, REGION, CASHFREE_SECRETS, getCaller, isAdminCaller, callerOwnsVendor, cleanPhone, rateLimit, nowIso, rupees, audit } from './core';
import { cashfreeConfig, cashfreeRequest, CashfreeApiError } from './cashfreeApi';
import { bookGatewayFee } from './ledger';

export const FEE_ORDER_PREFIX = 'VOF_';
export const isFeeOrderId = (id: string) => id.startsWith(FEE_ORDER_PREFIX);

const SITE_URL = process.env.PUBLIC_SITE_URL || 'https://biocart.in';
const WEBHOOK_URL = process.env.CASHFREE_WEBHOOK_URL || 'https://asia-southeast1-bio-cart.cloudfunctions.net/cashfreePaymentWebhook';

export interface FeeSettings { amountPaise: number; coupons: { code: string; percentOff: number; active: boolean }[] }

export const DEFAULT_FEE_SETTINGS: FeeSettings = {
  amountPaise: 500000,
  coupons: [{ code: 'RTIH', percentOff: 50, active: true }],
};

/** settings/vendorOnboardingFee (admin-only document) overrides the defaults. */
async function loadFeeSettings(): Promise<FeeSettings> {
  const d = (await db().collection('settings').doc('vendorOnboardingFee').get()).data() || {};
  return {
    amountPaise: Number.isInteger(d.amountPaise) && d.amountPaise >= 100 ? d.amountPaise : DEFAULT_FEE_SETTINGS.amountPaise,
    coupons: Array.isArray(d.coupons) ? d.coupons : DEFAULT_FEE_SETTINGS.coupons,
  };
}

/** Price after coupon. Throws on an unknown or switched-off code, so a typo is never charged in full silently. */
export function priceFee(settings: FeeSettings, rawCode: unknown) {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().slice(0, 40) : '';
  if (!code) return { amountPaise: settings.amountPaise, discountPaise: 0, couponCode: null as string | null };
  const c = settings.coupons.find((x) => String(x?.code || '').toUpperCase() === code && x.active !== false);
  const pct = Number(c?.percentOff);
  if (!c || !(pct > 0 && pct < 100)) throw new HttpsError('invalid-argument', 'This coupon code is not valid for the onboarding fee.');
  const discountPaise = Math.round((settings.amountPaise * pct) / 100);
  return { amountPaise: settings.amountPaise - discountPaise, discountPaise, couponCode: code };
}

export function owesOnboardingFee(vendor: any): boolean {
  return vendor?.onboardingFee?.status === 'due';
}

/** The three things a seller finishes before the payment opens. */
async function feeSteps(vendorId: string, vendor: any) {
  const details = Boolean((vendor.storeName || vendor.businessName) && vendor.phone && (vendor.addresses?.pickupAddress?.pinCode || vendor.addresses?.pickupAddress?.pincode));
  const logo = Boolean(vendor.logo);
  const [submitted, listed] = await Promise.all([
    db().collection('vendor_catalog_submissions').where('vendorId', '==', vendorId)
      .where('status', 'in', ['PENDING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED', 'PUBLISHED']).limit(1).get(),
    db().collection('products').where('vendorId', '==', vendorId).limit(1).get(),
  ]);
  const products = !submitted.empty || !listed.empty;
  return { details, logo, products, open: details && logo && products };
}

/** Records a fee payment exactly once, whichever of webhook / verify / retry sees it first. */
export async function syncFeePayment(paymentId: string, source: string): Promise<{ status: string; vendorId?: string }> {
  const payRef = db().collection('vendor_fee_payments').doc(paymentId);
  const pre = (await payRef.get()).data();
  if (!pre) throw new HttpsError('not-found', 'Payment not found.');
  if (pre.status === 'paid') return { status: 'PAID', vendorId: pre.vendorId };
  const cf = await cashfreeRequest('GET', `/orders/${encodeURIComponent(paymentId)}`);
  const status = String(cf?.order_status || 'UNKNOWN');
  if (status !== 'PAID') return { status, vendorId: pre.vendorId };
  const paidPaise = Math.round(Number(cf.order_amount) * 100);
  if (paidPaise !== pre.amountPaise) {
    await payRef.update({ status: 'needs_review', receivedPaise: paidPaise, updatedAt: nowIso() });
    console.error(`[onboarding fee] ${paymentId}: amount mismatch, expected ${pre.amountPaise}, received ${paidPaise}`);
    return { status: 'REVIEW', vendorId: pre.vendorId };
  }
  const vendorRef = db().collection('vendors').doc(pre.vendorId);
  await db().runTransaction(async (t) => {
    const p = (await t.get(payRef)).data()!;
    const v = (await t.get(vendorRef)).data() || {};
    if (p.status === 'paid') return;
    const ts = nowIso();
    // Two tabs could each pay: the second one is real money too, so it is booked and flagged for a refund.
    const duplicate = v.onboardingFee?.status === 'paid';
    t.update(payRef, { status: 'paid', paidAt: ts, confirmedBy: source, refundNeeded: duplicate, gatewayFeeStatus: 'pending_reconciliation', updatedAt: ts });
    if (!duplicate) {
      t.update(vendorRef, {
        onboardingFee: { ...(v.onboardingFee || {}), status: 'paid', paidPaise: p.amountPaise, couponCode: p.couponCode || null, paymentId, paidAt: ts },
        updatedAt: ts,
      });
    }
    t.set(db().collection('financial_ledger').doc(`${paymentId}_onboarding_fee`), {
      id: `${paymentId}_onboarding_fee`, sellerId: p.vendorId, account: 'company', entryType: 'vendor_onboarding_fee', direction: 'credit',
      status: 'settled', amountPaise: p.amountPaise,
      description: `Onboarding fee from ${p.vendorName || p.vendorId}${p.couponCode ? ` (coupon ${p.couponCode})` : ''}${duplicate ? ': second payment, refund needed' : ''}`, createdAt: ts,
    });
    t.set(db().collection('company_wallet').doc('main'), { onboardingFeesPaise: FieldValue.increment(p.amountPaise), updatedAt: ts }, { merge: true });
    t.set(db().collection('notifications').doc(`${paymentId}_paid`), {
      userId: v.ownerUid || p.vendorId, vendorId: p.vendorId, type: 'onboarding_fee_paid', title: 'Onboarding fee received',
      message: `₹${rupees(p.amountPaise)} received. Your approved products can now go live.`, read: false, createdAt: ts,
    });
  });
  return { status: 'PAID', vendorId: pre.vendorId };
}

/** Books Cashfree's charge on a fee payment from a settlement reconciliation row. */
export async function reconcileFeePayment(paymentId: string, feePaise: number, taxPaise: number, source: Record<string, any>) {
  const ref = db().collection('vendor_fee_payments').doc(paymentId);
  await db().runTransaction(async (t) => {
    const p = (await t.get(ref)).data();
    if (!p || p.status !== 'paid' || p.gatewayFeeStatus === 'reconciled') return;
    bookGatewayFee(t, paymentId, feePaise, taxPaise, source);
    t.update(ref, { gatewayFeeStatus: 'reconciled', gatewayFeePaise: feePaise + taxPaise, settlementUtr: source.utr || null, updatedAt: nowIso() });
  });
}

async function startPayment(caller: any, vendorId: string, vendor: any, couponCode: unknown) {
  const settings = await loadFeeSettings();
  const price = priceFee(settings, couponCode);
  const vendorRef = db().collection('vendors').doc(vendorId);
  const env = cashfreeConfig().env;

  const last = vendor.onboardingFee?.lastPaymentId as string | undefined;
  if (last) {
    const cur = await syncFeePayment(last, 'pay-recheck').catch((e) => {
      if (e instanceof CashfreeApiError && e.status === 404) return { status: 'NOT_CREATED' }; // Cashfree never got it
      console.error('[onboarding fee] recheck failed', e instanceof CashfreeApiError ? e.body : e?.message);
      throw new HttpsError('unavailable', 'Could not check your earlier payment. Please try again in a moment.');
    });
    if (cur.status === 'PAID') return { success: true, alreadyPaid: true, paymentId: last };
    if (cur.status === 'REVIEW') throw new HttpsError('failed-precondition', 'We received a payment and are checking it. Please contact BioCart support.');
    if (cur.status === 'ACTIVE') {
      const prev = (await db().collection('vendor_fee_payments').doc(last).get()).data()!;
      if (prev.amountPaise === price.amountPaise && prev.paymentSessionId) {
        return { success: true, paymentId: last, paymentSessionId: prev.paymentSessionId, environment: env, amount: rupees(price.amountPaise) };
      }
      // Price changed (coupon added or removed): close the old one so only one amount can be paid.
      await cashfreeRequest('PATCH', `/orders/${encodeURIComponent(last)}`, { order_status: 'TERMINATED' }).catch((e) => {
        console.error('[onboarding fee] close failed', e instanceof CashfreeApiError ? e.body : e?.message);
        throw new HttpsError('unavailable', 'Your earlier payment is still open. Please try again in a few minutes.');
      });
    }
  }

  const phone = cleanPhone(vendor.phone) || cleanPhone(caller.phoneNumber);
  if (!phone) throw new HttpsError('failed-precondition', 'Add your mobile number in Settings first.');
  const paymentId = `${FEE_ORDER_PREFIX}${randomBytes(12).toString('hex')}`;
  const payRef = db().collection('vendor_fee_payments').doc(paymentId);
  const ts = nowIso();
  // Saved before Cashfree is called, so a webhook can never arrive for a payment we do not know.
  await payRef.set({
    id: paymentId, vendorId, vendorName: vendor.storeName || vendor.businessName || '', status: 'created',
    listPricePaise: settings.amountPaise, ...price, startedBy: caller.uid, createdAt: ts, updatedAt: ts,
  });
  await vendorRef.update({ 'onboardingFee.lastPaymentId': paymentId, updatedAt: ts });
  let cf: any;
  try {
    const email = vendor.email || caller.email || '';
    cf = await cashfreeRequest('POST', '/orders', {
      order_id: paymentId,
      order_amount: rupees(price.amountPaise),
      order_currency: 'INR',
      customer_details: {
        customer_id: caller.uid.slice(0, 50), customer_phone: phone,
        customer_name: String(vendor.ownerName || vendor.storeName || '').slice(0, 100) || undefined,
        ...(email ? { customer_email: email } : {}),
      },
      order_meta: { return_url: `${SITE_URL}/vendor/onboarding-fee?payment={order_id}`, notify_url: WEBHOOK_URL },
      order_expiry_time: new Date(Date.now() + 60 * 60_000).toISOString(),
      order_note: 'BioCart vendor onboarding fee',
    });
  } catch (e: any) {
    console.error('[onboarding fee] create failed', e instanceof CashfreeApiError ? e.body : e?.message);
    await payRef.update({ status: 'failed', updatedAt: nowIso() });
    await vendorRef.update({ 'onboardingFee.lastPaymentId': last || null });
    throw new HttpsError('unavailable', 'Could not start the payment. Please try again in a moment.');
  }
  if (!cf?.payment_session_id) throw new HttpsError('unavailable', 'Payment gateway did not return a session. Please try again.');
  await payRef.update({ paymentSessionId: cf.payment_session_id, cfOrderId: cf.cf_order_id || null, updatedAt: nowIso() });
  return { success: true, paymentId, paymentSessionId: cf.payment_session_id, environment: env, amount: rupees(price.amountPaise) };
}

/**
 * One callable for the whole fee (each extra function costs regional CPU quota).
 * Seller: status | quote | pay | verify. Administrator: require | waive.
 */
export const vendorOnboardingFee = onCall({ region: REGION, secrets: CASHFREE_SECRETS }, async (request) => {
  const caller = await getCaller(request.auth);
  const action = String(request.data?.action || 'status');
  const vendorId = String(request.data?.vendorId || '');
  if (!vendorId || vendorId.length > 128 || vendorId.includes('/')) throw new HttpsError('invalid-argument', 'vendorId is required.');
  const ref = db().collection('vendors').doc(vendorId);

  if (action === 'require' || action === 'waive') {
    if (!isAdminCaller(caller) || caller.emailVerified !== true) throw new HttpsError('permission-denied', 'Only BioCart administrators can do this.');
    await db().runTransaction(async (t) => {
      const s = await t.get(ref);
      if (!s.exists) throw new HttpsError('not-found', 'Seller store not found.');
      const fee = s.data()!.onboardingFee || {};
      if (fee.status === 'paid') throw new HttpsError('failed-precondition', 'This seller has already paid the onboarding fee.');
      const ts = nowIso();
      t.update(ref, { onboardingFee: { ...fee, status: action === 'waive' ? 'waived' : 'due', changedBy: caller.uid, changedAt: ts }, updatedAt: ts });
    });
    await audit(caller.uid, `onboarding_fee_${action}d`, 'vendor', vendorId);
    return { success: true, status: action === 'waive' ? 'waived' : 'due' };
  }

  if (!isAdminCaller(caller) && !(await callerOwnsVendor(caller, vendorId))) throw new HttpsError('permission-denied', 'This is not your store.');
  const vendor = (await ref.get()).data();
  if (!vendor) throw new HttpsError('not-found', 'Seller store not found.');
  const fee = vendor.onboardingFee || null;

  if (action === 'verify') {
    const paymentId = String(request.data?.paymentId || fee?.lastPaymentId || '');
    if (!isFeeOrderId(paymentId)) throw new HttpsError('invalid-argument', 'Invalid payment.');
    const p = (await db().collection('vendor_fee_payments').doc(paymentId).get()).data();
    if (!p || p.vendorId !== vendorId) throw new HttpsError('not-found', 'Payment not found.');
    try {
      const r = await syncFeePayment(paymentId, 'verify');
      return { success: r.status === 'PAID', status: r.status };
    } catch (e: any) {
      if (e instanceof HttpsError) throw e;
      throw new HttpsError('unavailable', 'Could not check the payment right now. If money was debited, it will update automatically.');
    }
  }

  if (action === 'status') {
    const [settings, steps] = await Promise.all([loadFeeSettings(), feeSteps(vendorId, vendor)]);
    return { success: true, status: fee?.status || 'not_required', steps, amount: rupees(settings.amountPaise), paid: fee?.paidPaise ? rupees(fee.paidPaise) : null, paidAt: fee?.paidAt || null };
  }

  if (action === 'quote') {
    await rateLimit(`fee_quote_${caller.uid}`, 15, 60);
    const p = priceFee(await loadFeeSettings(), request.data?.couponCode);
    return { success: true, amount: rupees(p.amountPaise), discount: rupees(p.discountPaise), couponCode: p.couponCode };
  }

  if (action === 'pay') {
    if (isAdminCaller(caller)) throw new HttpsError('permission-denied', 'The seller pays this from their own login.');
    if (!owesOnboardingFee(vendor)) throw new HttpsError('failed-precondition', 'There is no onboarding fee to pay for this store.');
    if (!(await feeSteps(vendorId, vendor)).open) throw new HttpsError('failed-precondition', 'Finish your details, logo and products first. Payment opens after that.');
    await rateLimit(`fee_pay_${caller.uid}`, 10, 600);
    return startPayment(caller, vendorId, vendor, request.data?.couponCode);
  }
  throw new HttpsError('invalid-argument', 'Unsupported action.');
});
