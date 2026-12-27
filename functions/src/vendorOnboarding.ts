/**
 * Vendor self-onboarding, document verification, dual-consent tracking, and Admin approval workflow.
 *
 * Lifecycle statuses:
 *  REGISTERED -> ONBOARDING_INCOMPLETE -> PENDING_REVIEW -> APPROVED | REVISION_REQUIRED | REJECTED | SUSPENDED
 *
 * Pending / incomplete / rejected / suspended vendors keep authenticated access to their Vendor Portal
 * (profile, onboarding, document replacement, consent history, notifications, support), while selling,
 * product creation/publishing, inventory, orders, shipments, coupons, and withdrawals remain locked until APPROVED.
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import {
  db, REGION, getCaller, requireAccess, requireOwner, rateLimit, audit, isIdentityVerifiedFromToken, nowIso,
} from './core';
import { maskedBank, cleanSettlementInput } from './bank';

const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const UDYAM_RE = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/;
export const DEFAULT_COMMISSION_PERCENT = 20;
export const AGREEMENT_VERSION = 'BIOCART-VENDOR-TERMS-2026-v1';

export interface VendorDocumentRecord {
  docType: string;
  label: string;
  storagePath: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  rejectionReason?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
}

/** Indian mobile number -> 10 digits, or '' when it is not one. */
export function cleanIndianPhone(raw: unknown): string {
  let d = str(raw, 20).replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

function sanitizeDocuments(rawDocs: unknown, uid: string, existingDocs: any[] = []): VendorDocumentRecord[] {
  if (!Array.isArray(rawDocs)) return Array.isArray(existingDocs) ? existingDocs : [];
  const prevByPath = new Map<string, any>();
  for (const prev of Array.isArray(existingDocs) ? existingDocs : []) {
    if (prev?.storagePath) prevByPath.set(String(prev.storagePath), prev);
  }
  const now = nowIso();
  const out: VendorDocumentRecord[] = [];
  for (const item of rawDocs.slice(0, 12)) {
    const d = item || {};
    const path = str(d.storagePath, 400);
    if (!path || path.includes('..') || !path.startsWith(`kyc/${uid}/`)) {
      throw new HttpsError('invalid-argument', 'Uploaded document path is invalid for this vendor.');
    }
    const contentType = str(d.contentType, 120).toLowerCase();
    if (!['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new HttpsError('invalid-argument', 'Verification documents must be PDF, JPG, PNG, or WebP.');
    }
    const sizeBytes = Number(d.sizeBytes || 0);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 10 * 1024 * 1024) {
      throw new HttpsError('invalid-argument', 'Each verification document must be under 10 MB.');
    }
    const prev = prevByPath.get(path);
    out.push({
      docType: str(d.docType, 64) || 'business_registration',
      label: str(d.label, 120) || 'Business Document',
      storagePath: path,
      fileName: str(d.fileName, 160) || 'document',
      contentType,
      sizeBytes: Math.round(sizeBytes),
      uploadedAt: prev?.uploadedAt || str(d.uploadedAt, 64) || now,
      verificationStatus: prev?.verificationStatus === 'VERIFIED' ? 'VERIFIED' : (prev?.verificationStatus === 'REJECTED' ? 'REJECTED' : 'PENDING'),
      rejectionReason: prev?.rejectionReason || null,
      verifiedBy: prev?.verifiedBy || null,
      verifiedAt: prev?.verifiedAt || null,
    });
  }
  return out;
}

/** Validates the onboarding form. Preserves unit test contract while supporting extended business fields. */
export function validateOnboarding(raw: any) {
  const d = raw || {};
  const firmName = str(d.legalBusinessName ?? d.firmName ?? d.storeName ?? d.businessName, 120);
  const brandName = str(d.brandName ?? d.storeName ?? firmName, 120) || firmName;
  const ownerName = str(d.ownerName, 120);
  const phone = cleanIndianPhone(d.phone);
  const line1 = str(d.addressLine1 ?? d.pickupAddressLine1, 300);
  const city = str(d.city ?? d.district ?? d.pickupCity, 80);
  const district = str(d.district ?? d.city ?? d.pickupCity, 80) || city;
  const state = str(d.state ?? d.pickupState, 80);
  const pinCode = str(d.pinCode ?? d.pickupPincode, 10).replace(/\s/g, '');
  const gstin = str(d.gstin, 20).toUpperCase().replace(/\s/g, '');
  const udyam = str(d.udyam, 30).toUpperCase().replace(/\s/g, '');
  const businessCategory = str(d.businessCategory ?? d.category, 120);
  const description = str(d.description ?? d.businessDescription, 1500);
  if (firmName.length < 2) throw new HttpsError('invalid-argument', 'Enter your firm / legal business name.');
  if (brandName.length < 2) throw new HttpsError('invalid-argument', 'Enter your brand name.');
  if (ownerName.length < 2) throw new HttpsError('invalid-argument', "Enter the owner's / contact person's name.");
  if (!phone) throw new HttpsError('invalid-argument', 'Enter a 10-digit Indian mobile number.');
  if (line1.length < 5 || !city || !state) throw new HttpsError('invalid-argument', 'Enter the full business address: street line, district/city and state.');
  if (!/^[1-9]\d{5}$/.test(pinCode)) throw new HttpsError('invalid-argument', 'Enter a valid 6-digit PIN code.');
  if (gstin && !GSTIN_RE.test(gstin)) throw new HttpsError('invalid-argument', 'GSTIN looks wrong. It has 15 characters, like 36ABCDE1234F1Z5. Leave it empty if you have no GST.');
  if (!gstin && !UDYAM_RE.test(udyam)) throw new HttpsError('invalid-argument', 'Without a GSTIN, enter your Udyam registration number, like UDYAM-TS-02-0012345.');
  const bank = cleanSettlementInput(d.bank || d.settlement);
  for (const [k, label] of [['beneficiaryName', 'Account holder name'], ['bankName', 'Bank name'], ['accountNumber', 'Account number'], ['ifscCode', 'IFSC code']] as const) {
    if (!bank[k]) throw new HttpsError('invalid-argument', `${label} is required for payouts.`);
  }
  if (!bank.accountType) bank.accountType = 'current';
  const address = { addressLine1: line1, line1, district, city, state, pinCode, pincode: pinCode, country: 'India' };
  return {
    brandName,
    firmName,
    ownerName,
    phone,
    address,
    businessCategory,
    description,
    gstin,
    udyam: gstin ? (UDYAM_RE.test(udyam) ? udyam : '') : udyam,
    bank,
  };
}

async function syncVendorClaims(uid: string, approved: boolean) {
  try {
    const user = await getAuth().getUser(uid);
    await getAuth().setCustomUserClaims(uid, {
      ...(user.customClaims || {}),
      role: 'vendor',
      vendorApproved: approved,
    });
  } catch (e) {
    console.warn('[onboarding] could not sync vendor claims', uid, e);
  }
}

/** Save incomplete onboarding progress so vendors can resume without losing entered data or docs. */
export const saveVendorOnboardingDraft = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please sign in first.');
  if (!isIdentityVerifiedFromToken(request.auth.token)) {
    throw new HttpsError('permission-denied', 'Verify your email address or mobile OTP first.');
  }
  const caller = await getCaller(request.auth);
  const uid = caller.uid;
  if (caller.role === 'admin' || caller.role === 'super_admin' || caller.role === 'staff') {
    throw new HttpsError('failed-precondition', 'Administrator accounts cannot register a vendor store.');
  }
  // A shopper who already signed in on biocart.in (role 'customer') can apply
  // as a seller from the vendor onboarding page; the store stays unpublished
  // until an admin approves it, so no extra gate is needed here.
  if (caller.status === 'suspended' || caller.status === 'blocked') {
    throw new HttpsError('permission-denied', 'This account is suspended. Contact BioCart support.');
  }

  const vendorRef = db().collection('vendors').doc(uid);
  const prior = await vendorRef.get();
  const priorData = prior.data() || {};
  const priorStatus = String(priorData.status || '').toLowerCase();
  if (prior.exists && ['active', 'approved'].includes(priorStatus)) {
    throw new HttpsError('failed-precondition', 'Your store is already approved. Edit details in Settings.');
  }
  if (prior.exists && priorStatus === 'suspended') {
    throw new HttpsError('permission-denied', 'This store is suspended. Contact BioCart support.');
  }

  const d = request.data || {};
  const now = nowIso();
  const brandName = str(d.brandName ?? d.storeName, 120);
  const firmName = str(d.legalBusinessName ?? d.firmName ?? d.businessName, 120);
  const ownerName = str(d.ownerName, 120);
  const contactEmail = str(d.email, 254).toLowerCase() || String(request.auth.token?.email || caller.data?.email || '').toLowerCase();
  const phone = cleanIndianPhone(d.phone) || cleanIndianPhone(request.auth.token?.phone_number) || '';
  const line1 = str(d.addressLine1, 300);
  const district = str(d.district ?? d.city, 80);
  const city = str(d.city ?? district, 80);
  const state = str(d.state, 80);
  const pinCode = str(d.pinCode, 10).replace(/\D/g, '').slice(0, 6);
  const gstin = str(d.gstin, 20).toUpperCase().replace(/\s/g, '');
  const udyam = str(d.udyam, 30).toUpperCase().replace(/\s/g, '');
  const businessCategory = str(d.businessCategory, 120);
  const description = str(d.description, 1500);
  const docs = d.documents !== undefined ? sanitizeDocuments(d.documents, uid, priorData.documents || []) : (priorData.documents || []);

  const draftAddress = {
    addressLine1: line1, line1, district, city, state, pinCode, pincode: pinCode, country: 'India',
  };

  await vendorRef.set({
    id: uid,
    ownerUid: uid,
    brandName: brandName || priorData.brandName || '',
    storeName: brandName || firmName || priorData.storeName || '',
    businessName: firmName || priorData.businessName || '',
    ownerName: ownerName || priorData.ownerName || '',
    email: contactEmail,
    phone: phone || priorData.phone || '',
    businessCategory: businessCategory || priorData.businessCategory || '',
    description: description || priorData.description || '',
    legal: { ...(priorData.legal || {}), gstin, udyam },
    addresses: { pickupAddress: draftAddress, registeredAddress: draftAddress, sameAsRegistered: true },
    documents: docs,
    status: priorStatus === 'rejected' ? 'rejected' : (priorStatus === 'pending' ? 'pending' : 'onboarding_incomplete'),
    onboardingStatus: priorStatus === 'pending' && priorData.onboardingStatus === 'PENDING_REVIEW' ? 'PENDING_REVIEW' : 'ONBOARDING_INCOMPLETE',
    updatedAt: now,
    ...(prior.exists ? {} : { createdAt: now }),
  }, { merge: true });

  await db().collection('users').doc(uid).set({
    uid,
    email: contactEmail,
    name: caller.data?.name || ownerName || 'BioCart Vendor',
    ...(phone ? { phone } : {}),
    role: 'vendor',
    status: 'active',
    vendorId: uid,
    updatedAt: now,
    ...(caller.data && Object.keys(caller.data).length ? {} : { createdAt: now }),
  }, { merge: true });
  await syncVendorClaims(uid, false);

  return { success: true, vendorId: uid, onboardingStatus: 'ONBOARDING_INCOMPLETE' };
});

export const registerVendorStore = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please sign in first.');
  if (!isIdentityVerifiedFromToken(request.auth.token)) {
    throw new HttpsError('permission-denied', 'Verify your email address or mobile OTP first, then try again.');
  }
  const caller = await getCaller(request.auth);
  const uid = caller.uid;
  if (caller.role === 'admin' || caller.role === 'super_admin' || caller.role === 'staff') {
    throw new HttpsError('failed-precondition', 'Administrator accounts cannot register a seller store. Use a separate email.');
  }
  // A shopper who already signed in on biocart.in (role 'customer') can apply
  // as a seller from the vendor onboarding page; the store stays unpublished
  // until an admin approves it, so no extra gate is needed here.
  if (caller.status === 'suspended' || caller.status === 'blocked') {
    throw new HttpsError('permission-denied', 'This account cannot register a seller store. Contact BioCart support.');
  }
  await rateLimit(`vendor_register_${uid}`, 8, 600);

  const d = request.data || {};
  const source = str(d.source, 20) || 'web';
  const f = validateOnboarding(d);
  const authEmail = String(request.auth.token?.email || '').toLowerCase();
  const submittedEmail = str(d.email, 254).toLowerCase();
  const email = authEmail || submittedEmail || String(caller.data?.email || '').toLowerCase();
  if (source === 'web') {
    if (f.businessCategory.length < 2) {
      throw new HttpsError('invalid-argument', 'Select your primary business category.');
    }
    if (f.description.length < 15) {
      throw new HttpsError('invalid-argument', 'Enter a short description of your business and products (at least 15 characters).');
    }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) {
      throw new HttpsError('invalid-argument', 'Enter a valid business email address.');
    }
    if (d.consents?.termsAccepted !== true || d.consents?.accuracyConfirmed !== true) {
      throw new HttpsError('invalid-argument', 'You must accept both mandatory vendor terms and accuracy declarations before submitting.');
    }
  }
  if (!email && !request.auth.token?.phone_number) {
    throw new HttpsError('failed-precondition', 'Your account has no verified email or mobile number.');
  }

  const vendorRef = db().collection('vendors').doc(uid);
  const prior = await vendorRef.get();
  const priorData = prior.data() || {};
  const priorStatus = String(priorData.status || '').toLowerCase();
  if (prior.exists && ['active', 'approved'].includes(priorStatus)) {
    throw new HttpsError('already-exists', 'Your store is already approved. Edit details in Profile.');
  }
  if (prior.exists && priorStatus === 'suspended') {
    throw new HttpsError('permission-denied', 'This store is suspended. Contact BioCart support.');
  }

  // Prevent duplicate mobile or email across other stores
  const dupPhone = await db().collection('vendors').where('phone', '==', f.phone).limit(2).get();
  if (dupPhone.docs.some((docSnap) => docSnap.id !== uid && docSnap.data()?.ownerUid !== uid)) {
    throw new HttpsError('already-exists', 'Another seller store already uses this phone number.');
  }
  if (email) {
    const dupEmail = await db().collection('vendors').where('email', '==', email).limit(2).get();
    if (dupEmail.docs.some((docSnap) => docSnap.id !== uid && docSnap.data()?.ownerUid !== uid)) {
      throw new HttpsError('already-exists', 'Another seller store already uses this email address.');
    }
  }

  const docs = sanitizeDocuments(d.documents, uid, priorData.documents || []);
  // Documents are optional (owner decision, 20 Dec 2026); admin reviews GSTIN/Udyam + bank.

  const now = nowIso();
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

  const consentsRecord = d.consents?.termsAccepted === true && d.consents?.accuracyConfirmed === true
    ? {
        termsAccepted: true,
        accuracyConfirmed: true,
        agreementVersion: str(d.consents?.agreementVersion, 64) || AGREEMENT_VERSION,
        acceptedAt: priorData.consents?.acceptedAt || now,
        lastConfirmedAt: now,
        acceptedByUid: uid,
      }
    : (priorData.consents || null);

  const batch = db().batch();
  batch.set(vendorRef, {
    id: uid,
    ownerUid: uid,
    brandName: f.brandName,
    storeName: f.brandName,
    businessName: f.firmName,
    ownerName: f.ownerName,
    email,
    phone: f.phone,
    ...(f.businessCategory ? { businessCategory: f.businessCategory } : {}),
    ...(f.description ? { description: f.description } : {}),
    legal: { ...(priorData.legal || {}), gstin: f.gstin, udyam: f.udyam, registrationType: f.gstin ? 'gstin' : 'udyam' },
    addresses: { pickupAddress: f.address, registeredAddress: f.address, sameAsRegistered: true },
    settlement: maskedBank(fullBank),
    documents: docs,
    ...(consentsRecord ? { consents: consentsRecord } : {}),
    // First submission of a new store: the onboarding fee applies. Stores that applied before keep what they have.
    ...(!priorData.onboardingSubmittedAt && !priorData.onboardingFee ? { onboardingFee: { status: 'due', since: now } } : {}),
    status: 'pending',
    onboardingStatus: 'PENDING_REVIEW',
    approvalStatus: 'PENDING_REVIEW',
    onboardingSource: source,
    onboardingSubmittedAt: now,
    rejectionReason: null,
    adminFeedback: null,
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
    title: 'Application submitted — Pending Review',
    message: `"${f.brandName}" onboarding details and documents are under BioCart Admin review. Selling tools unlock once approved.`,
    createdAt: now, read: false,
  });
  await batch.commit();
  await syncVendorClaims(uid, false);

  await audit(uid, prior.exists ? 'vendor_store_resubmitted' : 'vendor_store_registered', 'vendor', uid, {
    brandName: f.brandName,
    firmName: f.firmName,
    registrationType: f.gstin ? 'gstin' : 'udyam',
    documentCount: docs.length,
    agreementVersion: consentsRecord?.agreementVersion || null,
  });
  return { success: true, vendorId: uid, status: 'pending', onboardingStatus: 'PENDING_REVIEW' };
});

/**
 * Admin: approve, reject, request additional docs/revision, suspend, or reactivate a vendor store.
 */
export const approveVendorStore = onCall({ region: REGION }, async (request) => {
  const admin = await requireAccess(request.auth, 'vendors', 'edit');
  const vendorId = str(request.data?.vendorId, 128);
  const action = str(request.data?.action, 32) || 'approve';
  if (!vendorId || vendorId.includes('/')) throw new HttpsError('invalid-argument', 'vendorId is required.');
  if (!['approve', 'reject', 'request_revision', 'suspend', 'reactivate'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Action must be approve, reject, request_revision, suspend, or reactivate.');
  }
  const ref = db().collection('vendors').doc(vendorId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Seller store not found.');
  const v = snap.data()!;
  const now = nowIso();
  const ownerUid = String(v.ownerUid || vendorId);

  if (action === 'reject') {
    const reason = str(request.data?.reason, 800);
    if (!reason) throw new HttpsError('invalid-argument', 'Tell the seller why (they can fix details and resubmit).');
    await ref.update({
      status: 'rejected',
      onboardingStatus: 'REJECTED',
      approvalStatus: 'REJECTED',
      rejectionReason: reason,
      adminFeedback: reason,
      reviewedBy: admin.uid,
      reviewedAt: now,
      updatedAt: now,
    });
    await syncVendorClaims(ownerUid, false);
    await db().collection('notifications').doc(`vendor_store_rejected_${vendorId}_${Date.now()}`).set({
      userId: ownerUid, vendorId, type: 'vendor_application_rejected',
      title: 'Store application needs attention',
      message: `BioCart could not approve "${v.storeName || 'your store'}": ${reason}.`,
      createdAt: now, read: false,
    });
    await audit(admin.uid, 'vendor_store_rejected', 'vendor', vendorId, { reason });
    return { success: true, status: 'rejected', onboardingStatus: 'REJECTED' };
  }

  if (action === 'request_revision') {
    const reason = str(request.data?.reason || request.data?.feedback, 800);
    if (!reason) throw new HttpsError('invalid-argument', 'Specify what additional documents or corrections are needed.');
    await ref.update({
      status: 'pending',
      onboardingStatus: 'REVISION_REQUIRED',
      approvalStatus: 'REVISION_REQUIRED',
      adminFeedback: reason,
      rejectionReason: null,
      reviewedBy: admin.uid,
      reviewedAt: now,
      updatedAt: now,
    });
    await syncVendorClaims(ownerUid, false);
    await db().collection('notifications').doc(`vendor_store_revision_${vendorId}_${Date.now()}`).set({
      userId: ownerUid, vendorId, type: 'vendor_application_revision_required',
      title: 'Additional documents / corrections requested',
      message: `Admin requested changes for "${v.storeName || 'your store'}": ${reason}`,
      createdAt: now, read: false,
    });
    await audit(admin.uid, 'vendor_store_revision_requested', 'vendor', vendorId, { reason });
    return { success: true, status: 'pending', onboardingStatus: 'REVISION_REQUIRED' };
  }

  if (action === 'suspend') {
    const reason = str(request.data?.reason, 800) || 'Suspended by BioCart administration.';
    await ref.update({
      status: 'suspended',
      onboardingStatus: 'SUSPENDED',
      approvalStatus: 'SUSPENDED',
      suspensionReason: reason,
      adminFeedback: reason,
      reviewedBy: admin.uid,
      reviewedAt: now,
      updatedAt: now,
    });
    await syncVendorClaims(ownerUid, false);
    await db().collection('notifications').doc(`vendor_store_suspended_${vendorId}_${Date.now()}`).set({
      userId: ownerUid, vendorId, type: 'vendor_store_suspended',
      title: 'Vendor store suspended',
      message: `Your store "${v.storeName || 'your store'}" is suspended: ${reason}`,
      createdAt: now, read: false,
    });
    await audit(admin.uid, 'vendor_store_suspended', 'vendor', vendorId, { reason });
    return { success: true, status: 'suspended', onboardingStatus: 'SUSPENDED' };
  }

  // 'approve' or 'reactivate'
  const existingPct = v.commission?.baseRateBps !== undefined ? v.commission.baseRateBps / 100 : (typeof v.commissionRate === 'number' ? v.commissionRate : DEFAULT_COMMISSION_PERCENT);
  // Commission is the owner's decision: staff approvals keep the saved rate (or the standard one).
  const pct = admin.role === 'staff' || request.data?.commissionRate === undefined || request.data?.commissionRate === '' ? existingPct : Number(request.data.commissionRate);
  if (!Number.isFinite(pct) || pct < 0 || pct > 60) throw new HttpsError('invalid-argument', 'Commission must be between 0% and 60%.');
  const bps = Math.round(pct * 100);

  const docs = Array.isArray(v.documents)
    ? v.documents.map((docItem: any) =>
        docItem?.verificationStatus === 'PENDING'
          ? { ...docItem, verificationStatus: 'VERIFIED', verifiedBy: admin.uid, verifiedAt: now }
          : docItem
      )
    : [];

  await ref.update({
    status: 'active',
    onboardingStatus: 'APPROVED',
    approvalStatus: 'APPROVED',
    commissionRate: bps / 100,
    'commission.baseRateBps': bps,
    documents: docs,
    rejectionReason: null,
    suspensionReason: null,
    adminFeedback: null,
    approvedBy: admin.uid,
    approvedAt: now,
    reviewedBy: admin.uid,
    reviewedAt: now,
    updatedAt: now,
  });
  await db().collection('users').doc(ownerUid).set({ role: 'vendor', status: 'active', vendorId, updatedAt: now }, { merge: true });
  await syncVendorClaims(ownerUid, true);
  await db().collection('notifications').doc(`vendor_store_approved_${vendorId}_${Date.now()}`).set({
    userId: ownerUid, vendorId, type: 'vendor_application_approved',
    title: action === 'reactivate' ? 'Your store is reactivated' : 'Your store is approved',
    message: `"${v.storeName || 'Your store'}" is now active on BioCart (commission ${bps / 100}%). You can now submit products, manage inventory, and process orders.`,
    createdAt: now, read: false,
  });
  await audit(admin.uid, action === 'reactivate' ? 'vendor_store_reactivated' : 'vendor_store_approved', 'vendor', vendorId, { commissionBps: bps });
  return { success: true, status: 'active', onboardingStatus: 'APPROVED', commissionRate: bps / 100 };
});

/** Admin: mark a specific vendor document verified or rejected. */
export const verifyVendorDocument = onCall({ region: REGION }, async (request) => {
  const admin = await requireAccess(request.auth, 'vendors', 'edit');
  const vendorId = str(request.data?.vendorId, 128);
  const storagePath = str(request.data?.storagePath, 400);
  const decision = str(request.data?.status, 24).toUpperCase();
  const reason = str(request.data?.reason, 500);
  if (!vendorId || !storagePath) throw new HttpsError('invalid-argument', 'vendorId and storagePath are required.');
  if (!['VERIFIED', 'REJECTED'].includes(decision)) throw new HttpsError('invalid-argument', 'status must be VERIFIED or REJECTED.');
  if (decision === 'REJECTED' && !reason) throw new HttpsError('invalid-argument', 'Provide a reason when rejecting a document.');

  const ref = db().collection('vendors').doc(vendorId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Vendor not found.');
  const v = snap.data()!;
  const docs = Array.isArray(v.documents) ? [...v.documents] : [];
  const idx = docs.findIndex((x: any) => x?.storagePath === storagePath);
  if (idx === -1) throw new HttpsError('not-found', 'Document record not found.');

  const now = nowIso();
  docs[idx] = {
    ...docs[idx],
    verificationStatus: decision,
    rejectionReason: decision === 'REJECTED' ? reason : null,
    verifiedBy: admin.uid,
    verifiedAt: now,
  };
  await ref.update({ documents: docs, updatedAt: now });
  await audit(admin.uid, `vendor_document_${decision.toLowerCase()}`, 'vendor', vendorId, {
    storagePath,
    docType: docs[idx].docType,
    reason: reason || null,
  });
  return { success: true, documents: docs };
});

const CLOSED_SUB_ORDER_STATES = ['delivered', 'cancelled', 'rto', 'rto_delivered', 'returned', 'refunded', 'completed'];

/**
 * Owner only: remove a seller store from BioCart.
 * Records are kept for accounts and audit (no hard delete): the store is marked 'deleted', all its products are
 * hidden from customers, and the login goes back to a normal shopper account, so the person can shop and can
 * apply again later. Refused while the seller has open orders or money still to be settled.
 */
export const adminDeleteVendor = onCall({ region: REGION }, async (request) => {
  const owner = await requireOwner(request.auth);
  const vendorId = str(request.data?.vendorId, 128);
  const reason = str(request.data?.reason, 500) || 'Removed by BioCart administration.';
  if (!vendorId || vendorId.includes('/')) throw new HttpsError('invalid-argument', 'vendorId is required.');
  if (vendorId === 'biocart') throw new HttpsError('failed-precondition', 'The BioCart house store cannot be deleted.');
  const ref = db().collection('vendors').doc(vendorId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Seller store not found.');
  const v = snap.data()!;
  if (v.status === 'deleted') return { success: true, alreadyDeleted: true };
  const ownerUid = String(v.ownerUid || vendorId);

  const subOrders = await db().collectionGroup('vendor_orders').where('vendorId', '==', vendorId).get();
  const open = subOrders.docs.filter((d) => !CLOSED_SUB_ORDER_STATES.includes(String(d.data()?.status || '').toLowerCase()));
  if (open.length > 0) {
    throw new HttpsError('failed-precondition', `This seller has ${open.length} open order(s). Finish or cancel them first.`);
  }
  const w = (await db().collection('vendor_wallets').doc(vendorId).get()).data() || {};
  const owed = ['pending', 'available', 'settling', 'adjustmentDue'].reduce((sum, k) => sum + Math.abs(Number(w[k]) || 0), 0);
  if (owed > 0) {
    throw new HttpsError('failed-precondition', 'This seller still has money to settle (pending, available or due). Settle it first, then delete.');
  }

  const now = nowIso();
  const products = await db().collection('products').where('vendorId', '==', vendorId).get();
  for (let i = 0; i < products.docs.length; i += 400) {
    const batch = db().batch();
    products.docs.slice(i, i + 400).forEach((d) =>
      batch.update(d.ref, { active: false, shopVisible: false, homepageVisible: false, hiddenReason: 'vendor_deleted', updatedAt: now })
    );
    await batch.commit();
  }
  await ref.update({
    status: 'deleted',
    onboardingStatus: 'DELETED',
    approvalStatus: 'DELETED',
    deletedAt: now,
    deletedBy: owner.uid,
    deletionReason: reason,
    updatedAt: now,
  });
  const userRef = db().collection('users').doc(ownerUid);
  const user = (await userRef.get()).data();
  if (user && user.role === 'vendor') {
    await userRef.set({ role: 'customer', vendorId: null, previousVendorId: vendorId, updatedAt: now }, { merge: true });
  }
  try {
    const u = await getAuth().getUser(ownerUid);
    const claims = { ...(u.customClaims || {}) } as Record<string, unknown>;
    if (claims.role === 'vendor') { delete claims.role; delete claims.vendorApproved; await getAuth().setCustomUserClaims(ownerUid, claims); }
  } catch { /* login may not exist */ }
  await audit(owner.uid, 'vendor_store_deleted', 'vendor', vendorId, { reason, productsHidden: products.size });
  return { success: true, vendorId, productsHidden: products.size };
});
