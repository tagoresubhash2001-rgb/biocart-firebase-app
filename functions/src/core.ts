/**
 * Shared backend foundation: Firebase Admin init, secrets, marketplace policy,
 * role checks, rate limiting and small helpers. Every other module imports this
 * first so the Admin SDK is initialised exactly once.
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { CourierRates, normaliseCourierRates } from './courierRates';
import { StaffLevel, StaffModule, levelAllows } from './staffPermissions';
import { getFirestore, FieldValue, Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';

if (getApps().length === 0) {
  initializeApp();
  try { getFirestore().settings({ ignoreUndefinedProperties: true }); } catch { /* already configured */ }
}

export function db(): Firestore {
  return getFirestore();
}

export { FieldValue };

export const REGION = 'asia-southeast1';

// Cap every function at 2 instances. Gen-2 defaults to 100 instances x 1 vCPU per
// function; the regional Cloud Run CPU quota ("Quota exceeded for total allowable CPU per
// project per region") counts cpu x maxInstances of every function. At 58+ functions x 3 it
// sat at ~194 of the limit and a full deploy could not roll out new revisions (20 Dec 2026).
// 2 x 80 concurrent requests per function is still far above BioCart's traffic.
// Deploy functions in small batches (scripts/deploy-functions-batched.ps1), never all at once.
setGlobalOptions({ region: REGION, maxInstances: 2 });

// ---------------------------------------------------------------------------
// Secrets (Google Secret Manager). Values are only available inside handlers
// of functions that list them in `secrets: [...]`.
// ---------------------------------------------------------------------------
export const CASHFREE_APP_ID = defineSecret('CASHFREE_APP_ID');
export const CASHFREE_SECRET_KEY = defineSecret('CASHFREE_SECRET_KEY');
export const CASHFREE_ENVIRONMENT = defineSecret('CASHFREE_ENVIRONMENT');
export const EKART_CLIENT_ID = defineSecret('EKART_CLIENT_ID');
export const EKART_USERNAME = defineSecret('EKART_USERNAME');
export const EKART_PASSWORD = defineSecret('EKART_PASSWORD');
export const EKART_WEBHOOK_SECRET = defineSecret('EKART_WEBHOOK_SECRET');

export const CASHFREE_SECRETS = [CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENVIRONMENT];
export const EKART_SECRETS = [EKART_CLIENT_ID, EKART_USERNAME, EKART_PASSWORD, EKART_WEBHOOK_SECRET];

// ---------------------------------------------------------------------------
// Marketplace policy (owner-approved business rules). Stored in
// settings/financialPolicy, admin-editable; these are the defaults.
// ---------------------------------------------------------------------------
export interface MarketplacePolicy {
  policyVersion: string;
  shippingFeePaise: number;            // R3: ₹99
  freeShippingThresholdPaise: number;  // R3: free at ₹1,499 and above
  freeShippingEnabled: boolean;        // admin can switch free delivery off (shipping always charged)
  codMinOrderPaise: number;            // COD allowed only for order totals in [min, max]
  codMaxOrderPaise: number;
  codEnabled: boolean;                 // R4: admin master switch, OFF by default
  payoutHoldDaysAfterDelivery: number; // R5: default 0
  reservationMinutes: number;          // unpaid order stock hold
}

export const DEFAULT_POLICY: MarketplacePolicy = {
  policyVersion: '2026-11-r1',
  shippingFeePaise: 9900,
  freeShippingThresholdPaise: 149900,
  freeShippingEnabled: true,
  codMinOrderPaise: 99900, // owner rule 20 Dec 2026: COD only for order totals of ₹999 or more
  codMaxOrderPaise: 500000,
  codEnabled: false,
  payoutHoldDaysAfterDelivery: 0,
  reservationMinutes: 20,
};

/** Owner rule: Cash on Delivery is never offered below ₹999, whatever the stored setting says. */
export const COD_FLOOR_PAISE = 99900;

export async function loadPolicy(): Promise<MarketplacePolicy> {
  const snap = await db().collection('settings').doc('financialPolicy').get();
  const d = snap.exists ? snap.data() || {} : {};
  const int = (v: any, fallback: number) => (Number.isInteger(v) && v >= 0 ? v : fallback);
  return {
    policyVersion: typeof d.policyVersion === 'string' ? d.policyVersion : DEFAULT_POLICY.policyVersion,
    shippingFeePaise: int(d.shippingFeePaise, DEFAULT_POLICY.shippingFeePaise),
    freeShippingThresholdPaise: int(d.freeShippingThresholdPaise, DEFAULT_POLICY.freeShippingThresholdPaise),
    freeShippingEnabled: d.freeShippingEnabled !== false,
    codEnabled: d.codEnabled === true,
    codMinOrderPaise: Math.max(COD_FLOOR_PAISE, int(d.codMinOrderPaise, DEFAULT_POLICY.codMinOrderPaise)),
    codMaxOrderPaise: int(d.codMaxOrderPaise, DEFAULT_POLICY.codMaxOrderPaise) || DEFAULT_POLICY.codMaxOrderPaise,
    payoutHoldDaysAfterDelivery: int(d.payoutHoldDaysAfterDelivery, DEFAULT_POLICY.payoutHoldDaysAfterDelivery),
    reservationMinutes: int(d.reservationMinutes, DEFAULT_POLICY.reservationMinutes) || DEFAULT_POLICY.reservationMinutes,
  };
}

/** EKART rate card from settings/courierRates (admin-editable); contract values when missing. */
export async function loadCourierRates(): Promise<CourierRates> {
  const snap = await db().collection('settings').doc('courierRates').get();
  return normaliseCourierRates(snap.exists ? snap.data() : null);
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------
export const ALLOWED_ADMIN_EMAILS = ['sinfoxmedia@gmail.com', 'tagoresubhash2001@gmail.com'];

export type VendorLifecycleStatus =
  | 'NONE'
  | 'REGISTERED'
  | 'ONBOARDING_INCOMPLETE'
  | 'PENDING_REVIEW'
  | 'REVISION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export function resolveVendorLifecycle(vendor: any): VendorLifecycleStatus {
  if (!vendor) return 'NONE';
  const rawStatus = String(vendor.status || '').toLowerCase();
  const explicit = String(vendor.onboardingStatus || vendor.approvalStatus || '').toUpperCase();
  if (rawStatus === 'suspended' || explicit === 'SUSPENDED') return 'SUSPENDED';
  if (rawStatus === 'active' || rawStatus === 'approved' || explicit === 'APPROVED') return 'APPROVED';
  if (rawStatus === 'rejected' || explicit === 'REJECTED') return 'REJECTED';
  if (explicit === 'REVISION_REQUIRED') return 'REVISION_REQUIRED';
  if (rawStatus === 'pending' || explicit === 'PENDING_REVIEW' || explicit === 'PENDING') return 'PENDING_REVIEW';
  if (rawStatus === 'onboarding_incomplete' || explicit === 'ONBOARDING_INCOMPLETE') return 'ONBOARDING_INCOMPLETE';
  if (rawStatus === 'registered' || explicit === 'REGISTERED') return 'REGISTERED';
  return 'PENDING_REVIEW';
}

/**
 * Vendor/customer gate: a signed-in Firebase account is enough. Roles are
 * server-assigned and a vendor cannot sell until an admin approves the store,
 * so an unverified email no longer blocks onboarding or the vendor console
 * (verification mails were not reaching vendors). Admin checks still require
 * email_verified (requireAdmin / requireSuperAdmin).
 */
export function isIdentityVerifiedFromToken(token: any): boolean {
  return Boolean(token && (token.uid || token.sub || token.email || token.phone_number || token.firebase));
}

export interface Caller { uid: string; role: string | null; status: string | null; email?: string; phoneNumber?: string; emailVerified?: boolean; identityVerified?: boolean; data: any }

export async function getCaller(auth: { uid: string; token: any } | undefined): Promise<Caller> {
  if (!auth) throw new HttpsError('unauthenticated', 'Please sign in first.');
  const snap = await db().collection('users').doc(auth.uid).get();
  const data = snap.exists ? snap.data() || {} : {};
  const emailVerified = auth.token?.email_verified === true;
  const phoneNumber = typeof auth.token?.phone_number === 'string' ? auth.token.phone_number : undefined;
  return {
    uid: auth.uid,
    role: data.role || null,
    status: data.status || null,
    email: auth.token?.email,
    phoneNumber,
    emailVerified,
    identityVerified: true,
    data,
  };
}

export function isAdminCaller(c: Caller): boolean {
  return (c.role === 'admin' || c.role === 'super_admin') && c.status === 'active';
}

export async function requireAdmin(auth: any): Promise<Caller> {
  const c = await getCaller(auth);
  if (!isAdminCaller(c) || c.emailVerified !== true) throw new HttpsError('permission-denied', 'Only BioCart administrators can do this.');
  return c;
}

export async function requireSuperAdmin(auth: any): Promise<Caller> {
  const c = await getCaller(auth);
  if (c.role !== 'super_admin' || c.status !== 'active' || c.emailVerified !== true) {
    throw new HttpsError('permission-denied', 'Only the BioCart super admin can do this.');
  }
  return c;
}

/**
 * True when the caller is active staff whose role has this feature switched on at the needed level.
 * The role document is read on every call, so switching a feature off works at once.
 */
export async function staffCan(c: Caller, module: StaffModule, need: Exclude<StaffLevel, 'off'>): Promise<boolean> {
  if (c.role !== 'staff' || c.status !== 'active') return false;
  const roleId = c.data?.staffRoleId;
  if (typeof roleId !== 'string' || !roleId || roleId.includes('/')) return false;
  const role = (await db().collection('staff_roles').doc(roleId).get()).data();
  return role?.active === true && levelAllows(role.permissions?.[module], need);
}

/** Admin, or staff with the feature switched on. */
export async function isAdminOrStaff(c: Caller, module: StaffModule, need: Exclude<StaffLevel, 'off'>): Promise<boolean> {
  return isAdminCaller(c) || staffCan(c, module, need);
}

export async function requireAccess(auth: any, module: StaffModule, need: Exclude<StaffLevel, 'off'>): Promise<Caller> {
  const c = await getCaller(auth);
  if (c.role === 'staff') {
    if (await staffCan(c, module, need)) return c;
    throw new HttpsError('permission-denied', 'Your staff role does not allow this. Ask the BioCart owner to switch it on.');
  }
  return requireAdmin(auth);
}

/** The owner: a super admin, or one of the two verified owner emails holding an admin account. */
export async function requireOwner(auth: any): Promise<Caller> {
  const c = await requireAdmin(auth);
  if (c.role !== 'super_admin' && !ALLOWED_ADMIN_EMAILS.includes(String(c.email || '').toLowerCase())) {
    throw new HttpsError('permission-denied', 'Only the BioCart owner can manage staff and roles.');
  }
  return c;
}

/** Returns true when the caller owns the vendor (any lifecycle status). */
export async function callerOwnsVendor(c: Caller, vendorId: string): Promise<boolean> {
  if (!vendorId) return false;
  if (c.role !== 'vendor' || c.status !== 'active') return false;
  const v = await db().collection('vendors').doc(vendorId).get();
  if (!v.exists) return false;
  const d = v.data()!;
  return v.id === c.uid || d.ownerUid === c.uid || c.data?.vendorId === vendorId;
}

/** Returns true ONLY when the caller owns the vendor AND the store is approved/active (permitted to sell). */
export async function callerOwnsApprovedVendor(c: Caller, vendorId: string): Promise<boolean> {
  if (!vendorId) return false;
  if (c.role !== 'vendor' || c.status !== 'active') return false;
  const v = await db().collection('vendors').doc(vendorId).get();
  if (!v.exists) return false;
  const d = v.data()!;
  const owns = v.id === c.uid || d.ownerUid === c.uid || c.data?.vendorId === vendorId;
  return owns && ['active', 'approved'].includes(String(d.status || '').toLowerCase());
}

// ---------------------------------------------------------------------------
// Simple fixed-window rate limiter backed by Firestore.
// ---------------------------------------------------------------------------
export async function rateLimit(key: string, max: number, windowSeconds: number): Promise<void> {
  const ref = db().collection('rate_limits').doc(key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 300));
  const now = Date.now();
  await db().runTransaction(async (t) => {
    const snap = await t.get(ref);
    const d = snap.exists ? snap.data()! : null;
    if (!d || now - (d.windowStart || 0) > windowSeconds * 1000) {
      t.set(ref, { windowStart: now, count: 1, expiresAt: new Date(now + windowSeconds * 2000) });
      return;
    }
    if ((d.count || 0) >= max) {
      throw new HttpsError('resource-exhausted', 'Too many requests. Please wait a minute and try again.');
    }
    t.update(ref, { count: FieldValue.increment(1) });
  });
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------
export const rupees = (paise: number) => Math.round(paise) / 100;
export const nowIso = () => new Date().toISOString();

export function cleanPhone(v: any): string {
  const digits = String(v || '').replace(/\D/g, '');
  const last10 = digits.slice(-10);
  return /^[6-9]\d{9}$/.test(last10) ? last10 : '';
}

export function cleanPincode(v: any): string {
  const s = String(v || '').trim();
  return /^[1-9][0-9]{5}$/.test(s) ? s : '';
}

export async function audit(actorUid: string, action: string, resourceType: string, resourceId: string, details: Record<string, any> = {}) {
  const ref = db().collection('audit_logs').doc();
  await ref.set({ id: ref.id, userId: actorUid, action, resourceType, resourceId, details, createdAt: nowIso() });
}

/** Lower-case canonical statuses used everywhere. */
export const ORDER_STATUS = {
  AWAITING_PAYMENT: 'awaiting_payment',
  CONFIRMED: 'confirmed',
  PROCESSING: 'processing',
  PARTIALLY_SHIPPED: 'partially_shipped',
  SHIPPED: 'shipped',
  PARTIALLY_DELIVERED: 'partially_delivered',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',
  PAYMENT_EXPIRED: 'payment_expired',
} as const;
