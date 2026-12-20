/**
 * Seller self-onboarding (owner rules, 20 Dec 2026).
 *
 * A seller signs up in the vendor app or on the website with: firm name, owner name, phone, email,
 * pickup address + PIN, GSTIN (optional — Udyam number when there is no GSTIN) and payout bank
 * details. No document uploads.
 *
 * The store is created at once with status "pending": the seller can use the app (profile, catalog,
 * stock) but nothing of theirs is visible to customers, no orders can be placed and no payouts are
 * made until an administrator approves the store (approveVendorStore). On approval the store becomes
 * active automatically; each product still goes through product approval.
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { db, REGION, getCaller, requireAdmin, rateLimit, audit } from './core';
import { maskedBank, cleanSettlementInput } from './bank';

const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const UDYAM_RE = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/;
export const DEFAULT_COMMISSION_PERCENT = 20;

/** Indian mobile number → 10 digits, or '' when it is not one. */
export function cleanIndianPhone(raw: unknown): string {
  let d = str(raw, 20).replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

/** Validates the onboarding form. Throws a plain-language error for the first problem found. */
export function validateOnboarding(raw: any) {
  const d = raw || {};
  const firmName = str(d.firmName ?? d.storeName ?? d.businessName, 120);
  const ownerName = str(d.ownerName, 120);
  const phone = cleanIndianPhone(d.phone);
  const line1 = str(d.addressLine1 ?? d.pickupAddressLine1, 300);
  const city = str(d.city ?? d.pickupCity, 80);
  const state = str(d.state ?? d.pickupState, 80);
  const pinCode = str(d.pinCode ?? d.pickupPincode, 10).replace(/\s/g, '');
  const gstin = str(d.gstin, 20).toUpperCase().replace(/\s/g, '');
  const udyam = str(d.udyam, 30).toUpperCase().replace(/\s/g, '');
  if (firmName.length < 2) throw new HttpsError('invalid-argument', 'Enter your firm / business name.');
  if (ownerName.length < 2) throw new HttpsError('invalid-argument', "Enter the owner's name.");
  if (!phone) throw new HttpsError('invalid-argument', 'Enter a 10-digit Indian mobile number.');
  if (line1.length < 5 || !city || !state) throw new HttpsError('invalid-argument', 'Enter the full pickup address: address line, city and state.');
  if (!/^[1-9]\d{5}$/.test(pinCode)) throw new HttpsError('invalid-argument', 'Enter a valid 6-digit pickup PIN code.');
  if (gstin && !GSTIN_RE.test(gstin)) throw new HttpsError('invalid-argument', 'GSTIN looks wrong. It has 15 characters, like 36ABCDE1234F1Z5. Leave it empty if you have no GST.');
  if (!gstin && !UDYAM_RE.test(udyam)) throw new HttpsError('invalid-argument', 'Without a GSTIN, enter your Udyam registration number, like UDYAM-TS-02-0012345.');
  const bank = cleanSettlementInput(d.bank || d.settlement);
  for (const [k, label] of [['beneficiaryName', 'Account holder name'], ['bankName', 'Bank name'], ['accountNumber', 'Account number'], ['ifscCode', 'IFSC code']] as const) {
    if (!bank[k]) throw new HttpsError('invalid-argument', `${label} is required for payouts.`);
  }
  if (!bank.accountType) bank.accountType = 'current';
  const address = { addressLine1: line1, line1, city, state, pinCode, pincode: pinCode, country: 'India' };
  return { firmName, ownerName, phone, address, gstin, udyam: gstin ? (UDYAM_RE.test(udyam) ? udyam : '') : udyam, bank };
}

export const registerVendorStore = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please sign in first.');
  if (request.auth.token?.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verify your email address first (check your inbox), then try again.');
  }
  const caller = await getCaller(request.auth);
  const uid = caller.uid;
  if (caller.role === 'admin' || caller.role === 'super_admin') {
    throw new HttpsError('failed-precondition', 'Administrator accounts cannot register a seller store. Use a separate email.');
  }
  if (caller.status === 'suspended' || caller.status === 'blocked') {
    throw new HttpsError('permission-denied', 'This account cannot register a seller store. Contact BioCart support.');
  }
  await rateLimit(`vendor_register_${uid}`, 6, 600);
  const f = validateOnboarding(request.data);
  const email = String(request.auth.token?.email || caller.data?.email || '').toLowerCase();
  if (!email) throw new HttpsError('failed-precondition', 'Your account has no email address.');

  const vendorRef = db().collection('vendors').doc(uid);
  const prior = await vendorRef.get();
  const priorStatus = String(prior.data()?.status || '').toLowerCase();
  if (prior.exists && ['active', 'approved'].includes(priorStatus)) {
    throw new HttpsError('already-exists', 'Your store is already approved. Edit details in Profile.');
  }
  if (prior.exists && priorStatus === 'suspended') {
    throw new HttpsError('permission-denied', 'This store is suspended. Contact BioCart support.');
  }
  // Another store already using this phone number?
  const dupPhone = await db().collection('vendors').where('phone', '==', f.phone).limit(2).get();
  if (dupPhone.docs.some((d) => d.id !== uid)) {
    throw new HttpsError('already-exists', 'Another seller store already uses this phone number.');
  }

  const now = new Date().toISOString();
  const privRef = vendorRef.collection('private').doc('settlement');
  const priv = (await privRef.get()).data() || {};
  const bankChanged = ['beneficiaryName', 'bankName', 'accountNumber', 'ifscCode', 'accountType'].some((k) => (f.bank as any)[k] !== priv[k]);
  const fullBank: any = { ...priv, ...f.bank };
  if (bankChanged || !priv.verificationStatus) {
    fullBank.verificationStatus = 'pending';
    fullBank.submittedBy = uid;
    fullBank.submittedAt = now;
    delete fullBank.verifiedBy; delete fullBank.verifiedAt;
  }

  const batch = db().batch();
  batch.set(vendorRef, {
    id: uid,
    ownerUid: uid,
    storeName: f.firmName,
    businessName: f.firmName,
    ownerName: f.ownerName,
    email,
    phone: f.phone,
    legal: { ...(prior.data()?.legal || {}), gstin: f.gstin, udyam: f.udyam, registrationType: f.gstin ? 'gstin' : 'udyam' },
    addresses: { pickupAddress: f.address, registeredAddress: f.address, sameAsRegistered: true },
    settlement: maskedBank(fullBank),
    status: 'pending',
    approvalStatus: 'pending',
    onboardingSource: str(request.data?.source, 20) || 'app',
    onboardingSubmittedAt: now,
    rejectionReason: null,
    updatedAt: now,
    ...(prior.exists ? {} : { createdAt: now }),
  }, { merge: true });
  batch.set(privRef, { ...fullBank, updatedAt: now });
  batch.set(db().collection('users').doc(uid), {
    uid,
    email,
    name: caller.data?.name || f.ownerName,
    phone: caller.data?.phone || f.phone,
    role: 'vendor',
    status: 'active',
    vendorId: uid,
    updatedAt: now,
    ...(caller.data && Object.keys(caller.data).length ? {} : { createdAt: now }),
  }, { merge: true });
  const walletRef = db().collection('vendor_wallets').doc(uid);
  if (!(await walletRef.get()).exists) {
    batch.set(walletRef, {
      vendorId: uid, ownerUid: uid, availableBalance: 0, lifetimeGross: 0, lifetimeCommission: 0, lifetimeSettled: 0,
      pending: 0, onHold: 0, settling: 0, paidOut: 0, createdAt: now, updatedAt: now,
    });
  }
  batch.set(db().collection('notifications').doc(`vendor_registered_${uid}`), {
    userId: uid, vendorId: uid, type: 'vendor_application_received',
    title: 'Store registered — waiting for approval',
    message: `Thank you! "${f.firmName}" is registered. You can add products and stock now. Customers will see your store after BioCart approves it.`,
    createdAt: now, read: false,
  });
  await batch.commit();
  try {
    const user = await getAuth().getUser(uid);
    await getAuth().setCustomUserClaims(uid, { ...(user.customClaims || {}), role: 'vendor' });
  } catch (e) {
    console.warn('[onboarding] could not set vendor claim', uid, e);
  }
  await audit(uid, prior.exists ? 'vendor_store_resubmitted' : 'vendor_store_registered', 'vendor', uid, {
    firmName: f.firmName, registrationType: f.gstin ? 'gstin' : 'udyam',
  });
  return { success: true, vendorId: uid, status: 'pending' };
});

/**
 * Admin: approve (with commission, default 20%) or reject a pending seller store.
 * Approval activates the store at once; products still need product approval.
 */
export const approveVendorStore = onCall({ region: REGION }, async (request) => {
  const admin = await requireAdmin(request.auth);
  const vendorId = str(request.data?.vendorId, 128);
  const action = str(request.data?.action, 20) || 'approve';
  if (!vendorId || vendorId.includes('/')) throw new HttpsError('invalid-argument', 'vendorId is required.');
  if (!['approve', 'reject'].includes(action)) throw new HttpsError('invalid-argument', 'Action must be approve or reject.');
  const ref = db().collection('vendors').doc(vendorId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Seller store not found.');
  const v = snap.data()!;
  const now = new Date().toISOString();
  const ownerUid = String(v.ownerUid || vendorId);

  if (action === 'reject') {
    const reason = str(request.data?.reason, 500);
    if (!reason) throw new HttpsError('invalid-argument', 'Tell the seller why (they can fix and resubmit).');
    await ref.update({ status: 'rejected', approvalStatus: 'rejected', rejectionReason: reason, reviewedBy: admin.uid, reviewedAt: now, updatedAt: now });
    await db().collection('notifications').doc(`vendor_store_rejected_${vendorId}_${Date.now()}`).set({
      userId: ownerUid, vendorId, type: 'vendor_application_rejected',
      title: 'Store not approved yet', message: `BioCart could not approve "${v.storeName || 'your store'}": ${reason}. Fix the details in Profile and submit again.`,
      createdAt: now, read: false,
    });
    await audit(admin.uid, 'vendor_store_rejected', 'vendor', vendorId, { reason });
    return { success: true, status: 'rejected' };
  }

  const pct = request.data?.commissionRate === undefined || request.data?.commissionRate === '' ? DEFAULT_COMMISSION_PERCENT : Number(request.data.commissionRate);
  if (!Number.isFinite(pct) || pct < 0 || pct > 60) throw new HttpsError('invalid-argument', 'Commission must be between 0% and 60%.');
  const bps = Math.round(pct * 100);
  await ref.update({
    status: 'active', approvalStatus: 'approved', commissionRate: bps / 100, 'commission.baseRateBps': bps,
    rejectionReason: null, approvedBy: admin.uid, approvedAt: now, reviewedBy: admin.uid, reviewedAt: now, updatedAt: now,
  });
  await db().collection('users').doc(ownerUid).set({ role: 'vendor', status: 'active', vendorId, updatedAt: now }, { merge: true });
  await db().collection('notifications').doc(`vendor_store_approved_${vendorId}`).set({
    userId: ownerUid, vendorId, type: 'vendor_application_approved',
    title: 'Your store is approved 🎉',
    message: `"${v.storeName || 'Your store'}" is now active on BioCart (commission ${bps / 100}%). Products you submit are reviewed one by one and go live once approved.`,
    createdAt: now, read: false,
  });
  await audit(admin.uid, 'vendor_store_approved', 'vendor', vendorId, { commissionBps: bps });
  return { success: true, status: 'active', commissionRate: bps / 100 };
});
