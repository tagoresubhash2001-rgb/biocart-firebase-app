/**
 * One-time vendor onboarding fee (owner rule 25 Dec 2026; configurable in Admin → Vendors → Payment Settings).
 *  - Default ₹5,000, paid online through Cashfree. Coupon RTIH gives 50% off (₹2,500).
 *  - Admin can enable/disable payment, configure amount (including ₹0), currency/label/description,
 *    and manage onboarding-only coupons (percent or fixed, dates, usage limit, eligibility).
 *  - Asked from stores that sign up after this release (vendors/{id}.onboardingFee.status = 'due').
 *    Stores that existed before have no onboardingFee field and are never blocked; an administrator
 *    can ask a store for the fee or waive it.
 *  - Payment opens once business details, store logo and at least one submitted product are in.
 *  - Products of a store that still owes the fee can be reviewed but not published.
 *  - If payment is disabled or payable amount is ₹0 (zero fee or 100% / full coupon), onboarding
 *    completes server-side without sending the vendor to Cashfree.
 *
 * Payments live in vendor_fee_payments/{VOF_…}. The VOF_ id is also the Cashfree order id, which is how
 * the shared webhook tells them apart from customer orders. The money is always re-read from Cashfree.
 * Completely isolated from ordinary customer orders, customer coupons, and checkout flows.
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

export interface FeeCoupon {
  code: string;
  discountType?: 'percent' | 'fixed';
  discountValue?: number;
  /** Legacy field preserved for backward compatibility with older docs/clients. */
  percentOff?: number;
  active: boolean;
  validFrom?: string | null;
  validUntil?: string | null;
  usageLimit?: number | null;
  usedCount?: number;
  minFeeAmountPaise?: number | null;
  eligibility?: string;
  description?: string;
  expired?: boolean;
  updatedAt?: string;
}

export interface FeeSettings {
  enabled: boolean;
  amountPaise: number;
  currency: 'INR';
  label: string;
  description: string;
  coupons: FeeCoupon[];
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_FEE_SETTINGS: FeeSettings = {
  enabled: true,
  amountPaise: 500000,
  currency: 'INR',
  label: 'Vendor Onboarding Fee',
  description: 'One-time payment. After this, your approved products go live on BioCart.',
  coupons: [
    {
      code: 'RTIH',
      discountType: 'percent',
      discountValue: 50,
      percentOff: 50,
      active: true,
      validFrom: null,
      validUntil: null,
      usageLimit: null,
      usedCount: 0,
      minFeeAmountPaise: null,
      eligibility: 'Vendor onboarding only',
      description: '50% off vendor onboarding fee',
    },
  ],
};

function cleanDateBound(raw: unknown, endOfDay: boolean): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(endOfDay ? `${s}T23:59:59.999+05:30` : `${s}T00:00:00.000+05:30`);
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

export function normalizeCoupon(raw: any): FeeCoupon | null {
  const code = String(raw?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
  if (!code) return null;
  const discountType: 'percent' | 'fixed' = raw?.discountType === 'fixed' ? 'fixed' : 'percent';
  const rawVal = raw?.discountValue !== undefined ? Number(raw.discountValue) : Number(raw?.percentOff);
  const discountValue = Number.isFinite(rawVal) && rawVal >= 0 ? rawVal : 0;
  const usedCount = Number.isInteger(Number(raw?.usedCount)) && Number(raw.usedCount) >= 0 ? Number(raw.usedCount) : 0;
  const usageLimitNum = raw?.usageLimit === null || raw?.usageLimit === undefined || raw?.usageLimit === ''
    ? null
    : Number(raw.usageLimit);
  const usageLimit = usageLimitNum !== null && Number.isInteger(usageLimitNum) && usageLimitNum > 0 ? usageLimitNum : null;
  const minFeeNum = raw?.minFeeAmountPaise === null || raw?.minFeeAmountPaise === undefined || raw?.minFeeAmountPaise === ''
    ? null
    : Number(raw.minFeeAmountPaise);
  const minFeeAmountPaise = minFeeNum !== null && Number.isInteger(minFeeNum) && minFeeNum >= 0 ? minFeeNum : null;
  const validFrom = typeof raw?.validFrom === 'string' && raw.validFrom.trim() ? raw.validFrom.trim().slice(0, 32) : null;
  const validUntil = typeof raw?.validUntil === 'string' && raw.validUntil.trim() ? raw.validUntil.trim().slice(0, 32) : null;
  return {
    code,
    discountType,
    discountValue,
    ...(discountType === 'percent' ? { percentOff: discountValue } : {}),
    active: raw?.active !== false && raw?.expired !== true,
    validFrom,
    validUntil,
    usageLimit,
    usedCount,
    minFeeAmountPaise,
    eligibility: typeof raw?.eligibility === 'string' ? raw.eligibility.trim().slice(0, 200) : '',
    description: typeof raw?.description === 'string' ? raw.description.trim().slice(0, 200) : '',
    expired: raw?.expired === true,
    ...(typeof raw?.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function normalizeFeeSettings(d: any): FeeSettings {
  const raw = d && typeof d === 'object' ? d : {};
  const enabled = raw.enabled !== false;
  const amountPaise = Number.isInteger(raw.amountPaise) && raw.amountPaise >= 0
    ? raw.amountPaise
    : DEFAULT_FEE_SETTINGS.amountPaise;
  const label = typeof raw.label === 'string' && raw.label.trim()
    ? raw.label.trim().slice(0, 80)
    : DEFAULT_FEE_SETTINGS.label;
  const description = typeof raw.description === 'string' && raw.description.trim()
    ? raw.description.trim().slice(0, 400)
    : DEFAULT_FEE_SETTINGS.description;
  const coupons = Array.isArray(raw.coupons)
    ? raw.coupons.map(normalizeCoupon).filter((c: FeeCoupon | null): c is FeeCoupon => Boolean(c))
    : DEFAULT_FEE_SETTINGS.coupons;
  return {
    enabled,
    amountPaise,
    currency: 'INR',
    label,
    description,
    coupons,
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : {}),
  };
}

/** Validates admin-submitted settings strictly before persisting to settings/vendorOnboardingFee. */
export function validateFeeSettingsInput(input: any, existing: FeeSettings): FeeSettings {
  if (!input || typeof input !== 'object') {
    throw new HttpsError('invalid-argument', 'Invalid settings payload.');
  }
  const enabled = input.enabled !== false;
  const amountPaise = Number(input.amountPaise);
  if (!Number.isInteger(amountPaise) || amountPaise < 0 || amountPaise > 50_000_000) {
    throw new HttpsError('invalid-argument', 'Onboarding fee amount must be between ₹0 and ₹5,00,000.');
  }
  const currency = String(input.currency || 'INR').trim().toUpperCase();
  if (currency !== 'INR') {
    throw new HttpsError('invalid-argument', 'Only INR currency is supported for vendor onboarding fees.');
  }
  const label = String(input.label ?? DEFAULT_FEE_SETTINGS.label).trim().slice(0, 80);
  if (!label) {
    throw new HttpsError('invalid-argument', 'Payment label is required.');
  }
  const description = String(input.description ?? DEFAULT_FEE_SETTINGS.description).trim().slice(0, 400);
  if (!Array.isArray(input.coupons)) {
    throw new HttpsError('invalid-argument', 'Coupons must be a list.');
  }
  const existingUsage = new Map<string, number>();
  for (const c of existing.coupons) {
    existingUsage.set(c.code.toUpperCase(), Number(c.usedCount || 0));
  }
  const seen = new Set<string>();
  const ts = nowIso();
  const coupons: FeeCoupon[] = input.coupons.slice(0, 100).map((raw: any) => {
    const rawCode = String(raw?.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,40}$/.test(rawCode)) {
      throw new HttpsError('invalid-argument', `Coupon code "${rawCode || '(blank)'}" must be 2–40 letters, numbers, - or _.`);
    }
    if (seen.has(rawCode)) {
      throw new HttpsError('invalid-argument', `Duplicate coupon code "${rawCode}".`);
    }
    seen.add(rawCode);
    const discountType: 'percent' | 'fixed' = raw?.discountType === 'fixed' ? 'fixed' : 'percent';
    const rawVal = raw?.discountValue !== undefined ? Number(raw.discountValue) : Number(raw?.percentOff);
    if (discountType === 'percent') {
      if (!Number.isFinite(rawVal) || rawVal <= 0 || rawVal > 100) {
        throw new HttpsError('invalid-argument', `Coupon "${rawCode}": percentage discount must be between 1 and 100.`);
      }
    } else {
      if (!Number.isFinite(rawVal) || rawVal <= 0 || rawVal > 500_000) {
        throw new HttpsError('invalid-argument', `Coupon "${rawCode}": fixed discount must be between ₹1 and ₹5,00,000.`);
      }
    }
    const validFrom = typeof raw?.validFrom === 'string' && raw.validFrom.trim() ? raw.validFrom.trim().slice(0, 32) : null;
    const validUntil = typeof raw?.validUntil === 'string' && raw.validUntil.trim() ? raw.validUntil.trim().slice(0, 32) : null;
    const fromMs = cleanDateBound(validFrom, false);
    const untilMs = cleanDateBound(validUntil, true);
    if (validFrom && fromMs === null) throw new HttpsError('invalid-argument', `Coupon "${rawCode}": invalid start date.`);
    if (validUntil && untilMs === null) throw new HttpsError('invalid-argument', `Coupon "${rawCode}": invalid end date.`);
    if (fromMs !== null && untilMs !== null && untilMs < fromMs) {
      throw new HttpsError('invalid-argument', `Coupon "${rawCode}": end date cannot be before start date.`);
    }
    const usageLimitRaw = raw?.usageLimit === null || raw?.usageLimit === undefined || raw?.usageLimit === ''
      ? null
      : Number(raw.usageLimit);
    if (usageLimitRaw !== null && (!Number.isInteger(usageLimitRaw) || usageLimitRaw < 1 || usageLimitRaw > 1_000_000)) {
      throw new HttpsError('invalid-argument', `Coupon "${rawCode}": usage limit must be a positive integer or empty for unlimited.`);
    }
    const minFeeRaw = raw?.minFeeAmountPaise === null || raw?.minFeeAmountPaise === undefined || raw?.minFeeAmountPaise === ''
      ? null
      : Number(raw.minFeeAmountPaise);
    if (minFeeRaw !== null && (!Number.isInteger(minFeeRaw) || minFeeRaw < 0 || minFeeRaw > 50_000_000)) {
      throw new HttpsError('invalid-argument', `Coupon "${rawCode}": minimum fee must be ₹0 or more.`);
    }
    const expired = raw?.expired === true;
    const active = !expired && raw?.active !== false;
    return {
      code: rawCode,
      discountType,
      discountValue: discountType === 'percent' ? Math.round(rawVal * 100) / 100 : Math.round(rawVal * 100) / 100,
      ...(discountType === 'percent' ? { percentOff: Math.round(rawVal * 100) / 100 } : {}),
      active,
      validFrom,
      validUntil,
      usageLimit: usageLimitRaw,
      // Always preserve server-side usedCount so admins editing a coupon cannot accidentally reset limits.
      usedCount: existingUsage.get(rawCode) ?? 0,
      minFeeAmountPaise: minFeeRaw,
      eligibility: typeof raw?.eligibility === 'string' ? raw.eligibility.trim().slice(0, 200) : '',
      description: typeof raw?.description === 'string' ? raw.description.trim().slice(0, 200) : '',
      expired,
      updatedAt: ts,
    };
  });
  return { enabled, amountPaise, currency: 'INR', label, description, coupons, updatedAt: ts };
}

/** settings/vendorOnboardingFee (admin-only document) overrides the defaults. */
export async function loadFeeSettings(): Promise<FeeSettings> {
  const d = (await db().collection('settings').doc('vendorOnboardingFee').get()).data();
  return normalizeFeeSettings(d);
}

/** Price after coupon. Throws on an unknown, inactive, expired, exhausted, or ineligible code. */
export function priceFee(settings: FeeSettings, rawCode: unknown, nowMs = Date.now()) {
  if (!settings.enabled || settings.amountPaise === 0) {
    return {
      listPricePaise: settings.enabled ? settings.amountPaise : 0,
      amountPaise: 0,
      discountPaise: 0,
      couponCode: null as string | null,
      paymentRequired: false,
      zeroReason: !settings.enabled ? 'disabled' : 'zero_fee',
    };
  }
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().slice(0, 40) : '';
  if (!code) {
    return {
      listPricePaise: settings.amountPaise,
      amountPaise: settings.amountPaise,
      discountPaise: 0,
      couponCode: null as string | null,
      paymentRequired: true,
      zeroReason: null as string | null,
    };
  }
  const c = settings.coupons.find((x) => String(x?.code || '').toUpperCase() === code);
  if (!c || c.expired === true || c.active === false) {
    throw new HttpsError('invalid-argument', 'This coupon code is not valid or is inactive for the onboarding fee.');
  }
  const fromMs = cleanDateBound(c.validFrom, false);
  if (fromMs !== null && nowMs < fromMs) {
    throw new HttpsError('invalid-argument', 'This coupon code is not active yet.');
  }
  const untilMs = cleanDateBound(c.validUntil, true);
  if (untilMs !== null && nowMs > untilMs) {
    throw new HttpsError('invalid-argument', 'This coupon code has expired.');
  }
  if (c.usageLimit && c.usageLimit > 0 && Number(c.usedCount || 0) >= c.usageLimit) {
    throw new HttpsError('invalid-argument', 'This coupon code has reached its usage limit.');
  }
  if (c.minFeeAmountPaise && settings.amountPaise < c.minFeeAmountPaise) {
    throw new HttpsError('invalid-argument', `This coupon applies only to onboarding fees of ₹${rupees(c.minFeeAmountPaise)} or more.`);
  }
  const discountType = c.discountType === 'fixed' ? 'fixed' : 'percent';
  const rawVal = c.discountValue !== undefined ? Number(c.discountValue) : Number(c.percentOff);
  let discountPaise = 0;
  if (discountType === 'percent') {
    if (!(rawVal > 0 && rawVal <= 100)) {
      throw new HttpsError('invalid-argument', 'This coupon code is misconfigured. Please contact BioCart support.');
    }
    discountPaise = Math.min(settings.amountPaise, Math.round((settings.amountPaise * rawVal) / 100));
  } else {
    if (!(rawVal > 0)) {
      throw new HttpsError('invalid-argument', 'This coupon code is misconfigured. Please contact BioCart support.');
    }
    discountPaise = Math.min(settings.amountPaise, Math.round(rawVal * 100));
  }
  const amountPaise = Math.max(0, settings.amountPaise - discountPaise);
  return {
    listPricePaise: settings.amountPaise,
    amountPaise,
    discountPaise,
    couponCode: code,
    paymentRequired: amountPaise > 0,
    zeroReason: amountPaise === 0 ? 'coupon_full_discount' : null,
  };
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
  if (pre.status === 'paid' || pre.status === 'not_required' || pre.status === 'waived_by_coupon') {
    return { status: 'PAID', vendorId: pre.vendorId };
  }
  const cf = await cashfreeRequest('GET', `/orders/${encodeURIComponent(paymentId)}`);
  const status = String(cf?.order_status || 'UNKNOWN');
  if (status !== 'PAID') return { status, vendorId: pre.vendorId };
  const paidPaise = Math.round(Number(cf.order_amount) * 100);
  const cfCurrency = String(cf?.order_currency || 'INR').toUpperCase();
  if (paidPaise !== pre.amountPaise || cfCurrency !== 'INR') {
    await payRef.update({ status: 'needs_review', receivedPaise: paidPaise, receivedCurrency: cfCurrency, updatedAt: nowIso() });
    console.error(`[onboarding fee] ${paymentId}: mismatch, expected ${pre.amountPaise} INR, received ${paidPaise} ${cfCurrency}`);
    return { status: 'REVIEW', vendorId: pre.vendorId };
  }
  const vendorRef = db().collection('vendors').doc(pre.vendorId);
  const settingsRef = db().collection('settings').doc('vendorOnboardingFee');
  await db().runTransaction(async (t) => {
    const p = (await t.get(payRef)).data()!;
    const v = (await t.get(vendorRef)).data() || {};
    if (p.status === 'paid') return;
    const settingsSnap = await t.get(settingsRef);
    const ts = nowIso();
    // Two tabs could each pay: the second one is real money too, so it is booked and flagged for a refund.
    const duplicate = v.onboardingFee?.status === 'paid';
    t.update(payRef, { status: 'paid', paidAt: ts, confirmedBy: source, refundNeeded: duplicate, gatewayFeeStatus: 'pending_reconciliation', updatedAt: ts });
    if (!duplicate) {
      t.update(vendorRef, {
        onboardingFee: { ...(v.onboardingFee || {}), status: 'paid', paidPaise: p.amountPaise, couponCode: p.couponCode || null, paymentId, paidAt: ts },
        updatedAt: ts,
      });
      // Atomically increment coupon usedCount inside the same transaction so limits cannot be bypassed.
      if (p.couponCode) {
        const curSettings = normalizeFeeSettings(settingsSnap.exists ? settingsSnap.data() : undefined);
        const idx = curSettings.coupons.findIndex((c) => c.code.toUpperCase() === String(p.couponCode).toUpperCase());
        if (idx >= 0) {
          const nextCoupons = curSettings.coupons.map((c, i) => (i === idx ? { ...c, usedCount: Number(c.usedCount || 0) + 1 } : c));
          t.set(settingsRef, { ...curSettings, coupons: nextCoupons, updatedAt: ts }, { merge: true });
        }
      }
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

/** Completes onboarding server-side when payment is disabled, fee is ₹0, or coupon brings payable to ₹0. */
async function completeZeroFee(caller: any, vendorId: string, vendor: any, couponCode: unknown) {
  const vendorRef = db().collection('vendors').doc(vendorId);
  const settingsRef = db().collection('settings').doc('vendorOnboardingFee');
  const paymentId = `${FEE_ORDER_PREFIX}ZERO_${randomBytes(10).toString('hex')}`;
  const payRef = db().collection('vendor_fee_payments').doc(paymentId);

  const result = await db().runTransaction(async (t) => {
    const vSnap = await t.get(vendorRef);
    if (!vSnap.exists) throw new HttpsError('not-found', 'Seller store not found.');
    const v = vSnap.data()!;
    const fee = v.onboardingFee || {};
    if (fee.status === 'paid') return { alreadyPaid: true, status: 'paid', paymentId: fee.paymentId || null, zeroReason: null };
    const settingsSnap = await t.get(settingsRef);
    const settings = normalizeFeeSettings(settingsSnap.exists ? settingsSnap.data() : undefined);
    const price = priceFee(settings, couponCode);
    if (price.amountPaise > 0) {
      throw new HttpsError('failed-precondition', 'Payment is now required for onboarding. Please refresh and try again.');
    }
    const ts = nowIso();
    const recordStatus = price.zeroReason === 'coupon_full_discount' ? 'waived_by_coupon' : 'not_required';
    const vendorFeeStatus = price.zeroReason === 'coupon_full_discount' ? 'paid' : 'waived';

    if (price.couponCode) {
      const idx = settings.coupons.findIndex((c) => c.code.toUpperCase() === String(price.couponCode).toUpperCase());
      if (idx >= 0) {
        const nextCoupons = settings.coupons.map((c, i) => (i === idx ? { ...c, usedCount: Number(c.usedCount || 0) + 1 } : c));
        t.set(settingsRef, { ...settings, coupons: nextCoupons, updatedAt: ts }, { merge: true });
      }
    }

    t.set(payRef, {
      id: paymentId,
      vendorId,
      vendorName: v.storeName || v.businessName || vendor.storeName || '',
      status: recordStatus,
      zeroFee: true,
      zeroReason: price.zeroReason,
      currency: 'INR',
      listPricePaise: price.listPricePaise,
      amountPaise: 0,
      discountPaise: price.discountPaise,
      couponCode: price.couponCode,
      startedBy: caller.uid,
      confirmedBy: 'server-zero-fee',
      paidAt: ts,
      createdAt: ts,
      updatedAt: ts,
    });
    t.update(vendorRef, {
      onboardingFee: {
        ...fee,
        status: vendorFeeStatus,
        zeroFee: true,
        zeroReason: price.zeroReason,
        paidPaise: 0,
        listPricePaise: price.listPricePaise,
        discountPaise: price.discountPaise,
        couponCode: price.couponCode,
        paymentId,
        lastPaymentId: paymentId,
        paidAt: ts,
      },
      updatedAt: ts,
    });
    t.set(db().collection('notifications').doc(`${paymentId}_done`), {
      userId: v.ownerUid || vendorId,
      vendorId,
      type: 'onboarding_fee_paid',
      title: price.zeroReason === 'coupon_full_discount' ? 'Onboarding fee waived by coupon' : 'No onboarding fee required',
      message: price.zeroReason === 'coupon_full_discount'
        ? `Coupon ${price.couponCode} covered the onboarding fee. Your approved products can now go live.`
        : 'Onboarding payment is not required right now. Your approved products can now go live.',
      read: false,
      createdAt: ts,
    });
    return { alreadyPaid: false, status: vendorFeeStatus, paymentId, zeroReason: price.zeroReason, couponCode: price.couponCode, discountPaise: price.discountPaise };
  });

  if (!result.alreadyPaid) {
    await audit(caller.uid, 'onboarding_fee_zero_completed', 'vendor', vendorId, {
      paymentId: result.paymentId,
      reason: result.zeroReason,
      couponCode: result.couponCode || null,
    });
  }
  return {
    success: true,
    zeroFee: true,
    alreadyPaid: result.alreadyPaid,
    status: result.status,
    paymentId: result.paymentId,
    amount: 0,
    discount: result.discountPaise ? rupees(result.discountPaise) : 0,
    couponCode: result.couponCode || null,
    zeroReason: result.zeroReason,
  };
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
  if (!price.paymentRequired || price.amountPaise === 0) {
    return completeZeroFee(caller, vendorId, vendor, couponCode);
  }
  const vendorRef = db().collection('vendors').doc(vendorId);
  const env = cashfreeConfig().env;

  const last = vendor.onboardingFee?.lastPaymentId as string | undefined;
  if (last && !last.startsWith(`${FEE_ORDER_PREFIX}ZERO_`)) {
    const cur = await syncFeePayment(last, 'pay-recheck').catch((e) => {
      if (e instanceof CashfreeApiError && e.status === 404) return { status: 'NOT_CREATED' }; // Cashfree never got it
      console.error('[onboarding fee] recheck failed', e instanceof CashfreeApiError ? e.body : e?.message);
      throw new HttpsError('unavailable', 'Could not check your earlier payment. Please try again in a moment.');
    });
    if (cur.status === 'PAID') return { success: true, alreadyPaid: true, paymentId: last };
    if (cur.status === 'REVIEW') throw new HttpsError('failed-precondition', 'We received a payment and are checking it. Please contact BioCart support.');
    if (cur.status === 'ACTIVE') {
      const prev = (await db().collection('vendor_fee_payments').doc(last).get()).data()!;
      if (prev.amountPaise === price.amountPaise && (prev.couponCode || null) === (price.couponCode || null) && prev.paymentSessionId) {
        return { success: true, paymentId: last, paymentSessionId: prev.paymentSessionId, environment: env, amount: rupees(price.amountPaise), currency: 'INR' };
      }
      // Price or coupon changed: close the old one so only one amount can be paid.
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
    id: paymentId,
    vendorId,
    vendorName: vendor.storeName || vendor.businessName || '',
    status: 'created',
    currency: 'INR',
    listPricePaise: price.listPricePaise,
    amountPaise: price.amountPaise,
    discountPaise: price.discountPaise,
    couponCode: price.couponCode,
    startedBy: caller.uid,
    createdAt: ts,
    updatedAt: ts,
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
      order_note: settings.label || 'BioCart vendor onboarding fee',
    });
  } catch (e: any) {
    console.error('[onboarding fee] create failed', e instanceof CashfreeApiError ? e.body : e?.message);
    await payRef.update({ status: 'failed', updatedAt: nowIso() });
    await vendorRef.update({ 'onboardingFee.lastPaymentId': last || null });
    throw new HttpsError('unavailable', 'Could not start the payment. Please try again in a moment.');
  }
  if (!cf?.payment_session_id) throw new HttpsError('unavailable', 'Payment gateway did not return a session. Please try again.');
  await payRef.update({ paymentSessionId: cf.payment_session_id, cfOrderId: cf.cf_order_id || null, updatedAt: nowIso() });
  return { success: true, paymentId, paymentSessionId: cf.payment_session_id, environment: env, amount: rupees(price.amountPaise), currency: 'INR' };
}

/**
 * One callable for the whole fee (each extra function costs regional CPU quota).
 * Seller: status | quote | pay | verify.
 * Administrator: getSettings | saveSettings | previewQuote | require | waive.
 */
export const vendorOnboardingFee = onCall({ region: REGION, secrets: CASHFREE_SECRETS }, async (request) => {
  const caller = await getCaller(request.auth);
  const action = String(request.data?.action || 'status');

  // Admin-only payment settings management (isolated from customer coupons/payments).
  if (action === 'getSettings' || action === 'saveSettings' || action === 'previewQuote') {
    if (!isAdminCaller(caller) || caller.emailVerified !== true) {
      throw new HttpsError('permission-denied', 'Only BioCart administrators can manage vendor onboarding payment settings.');
    }
    const settingsRef = db().collection('settings').doc('vendorOnboardingFee');
    if (action === 'getSettings') {
      const [settings, recentSnap] = await Promise.all([
        loadFeeSettings(),
        db().collection('vendor_fee_payments').orderBy('createdAt', 'desc').limit(30).get().catch(() => ({ docs: [] as any[] })),
      ]);
      const payments = recentSnap.docs.map((d: any) => {
        const p = d.data();
        return {
          id: d.id,
          vendorId: p.vendorId,
          vendorName: p.vendorName || '',
          status: p.status,
          amount: rupees(p.amountPaise || 0),
          listPrice: rupees(p.listPricePaise || p.amountPaise || 0),
          discount: rupees(p.discountPaise || 0),
          couponCode: p.couponCode || null,
          zeroFee: p.zeroFee === true,
          lastAttemptStatus: p.lastAttemptStatus || null,
          lastAttemptMessage: p.lastAttemptMessage || null,
          paidAt: p.paidAt || null,
          createdAt: p.createdAt || null,
        };
      });
      return { success: true, settings, payments };
    }
    if (action === 'saveSettings') {
      const existing = await loadFeeSettings();
      const validated = validateFeeSettingsInput(request.data?.settings, existing);
      const saved: FeeSettings = { ...validated, updatedBy: caller.uid, updatedAt: nowIso() };
      await settingsRef.set(saved);
      await audit(caller.uid, 'vendor_onboarding_fee_settings_updated', 'settings', 'vendorOnboardingFee', {
        enabled: saved.enabled,
        amountPaise: saved.amountPaise,
        currency: saved.currency,
        couponCount: saved.coupons.length,
        couponCodes: saved.coupons.map((c) => c.code),
      });
      return { success: true, settings: saved };
    }
    if (action === 'previewQuote') {
      const existing = await loadFeeSettings();
      const previewSettings = request.data?.settings
        ? validateFeeSettingsInput(request.data.settings, existing)
        : existing;
      const p = priceFee(previewSettings, request.data?.couponCode);
      return {
        success: true,
        listPrice: rupees(p.listPricePaise),
        amount: rupees(p.amountPaise),
        discount: rupees(p.discountPaise),
        couponCode: p.couponCode,
        paymentRequired: p.paymentRequired,
        zeroReason: p.zeroReason,
      };
    }
  }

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
    const [settings, steps, lastPaySnap] = await Promise.all([
      loadFeeSettings(),
      feeSteps(vendorId, vendor),
      fee?.lastPaymentId ? db().collection('vendor_fee_payments').doc(fee.lastPaymentId).get().catch(() => null) : Promise.resolve(null),
    ]);
    const lastPay = lastPaySnap && lastPaySnap.exists ? lastPaySnap.data() : null;
    const effectiveStatus = !settings.enabled && fee?.status === 'due'
      ? 'not_required'
      : (fee?.status || 'not_required');
    return {
      success: true,
      status: effectiveStatus,
      enabled: settings.enabled,
      currency: settings.currency,
      label: settings.label,
      description: settings.description,
      steps,
      amount: settings.enabled ? rupees(settings.amountPaise) : 0,
      paid: fee?.paidPaise !== undefined && fee?.paidPaise !== null ? rupees(fee.paidPaise) : null,
      paidAt: fee?.paidAt || null,
      zeroFee: fee?.zeroFee === true,
      lastAttemptStatus: lastPay?.lastAttemptStatus || null,
      lastAttemptMessage: lastPay?.lastAttemptMessage || null,
      lastPaymentStatus: lastPay?.status || null,
    };
  }

  if (action === 'quote') {
    await rateLimit(`fee_quote_${caller.uid}`, 15, 60);
    const p = priceFee(await loadFeeSettings(), request.data?.couponCode);
    return {
      success: true,
      listPrice: rupees(p.listPricePaise),
      amount: rupees(p.amountPaise),
      discount: rupees(p.discountPaise),
      couponCode: p.couponCode,
      paymentRequired: p.paymentRequired,
      zeroReason: p.zeroReason,
    };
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
