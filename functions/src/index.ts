import './core'; // initialises firebase-admin exactly once
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const db = getFirestore();
const storage = getStorage();

import { getCaller, requireAccess, staffCan } from './core';
import { DEFAULT_COMMISSION_PERCENT } from './vendorOnboarding';
import type { StaffModule } from './staffPermissions';
import { maskedBank, cleanSettlementInput, maskedForAudit } from './bank';
export { maskedBank, cleanSettlementInput } from './bank';


// ==========================================================
// provisionBioCartOwner — grants admin access only to authorized administrators.
// ==========================================================
export const provisionBioCartOwner = onCall({ region: 'asia-southeast1' }, async (request) => {
  const allowedAdmins = ['sinfoxmedia@gmail.com', 'tagoresubhash2001@gmail.com'];
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const userEmail = request.auth.token.email?.toLowerCase();
  if (request.auth.token.email_verified !== true ||
      typeof userEmail !== 'string' || !allowedAdmins.includes(userEmail)) {
    throw new HttpsError('permission-denied', 'Only authorized BioCart administrators can run account setup.');
  }

  const ownerUser = await getAuth().getUser(request.auth.uid);
  const ownerRef = db.collection('users').doc(request.auth.uid);
  const currentOwner = await ownerRef.get();
  const now = new Date().toISOString();
  const defaultName = userEmail === 'tagoresubhash2001@gmail.com' ? 'Subhash Tagore' : 'BioCart Administrator';
  const displayName = typeof request.data?.displayName === 'string' && request.data.displayName.trim()
    ? request.data.displayName.trim()
    : ownerUser.displayName || defaultName;

  await ownerRef.set({
    uid: request.auth.uid,
    email: userEmail,
    name: displayName,
    role: 'super_admin',
    status: 'active',
    photoURL: ownerUser.photoURL || '',
    createdAt: currentOwner.data()?.createdAt || ownerUser.metadata.creationTime || now,
    updatedAt: now,
    lastLoginAt: now,
  }, { merge: true });

  // Ensure canonical vendors/biocart and vendor_wallets/biocart exist
  const biocartVendorRef = db.collection('vendors').doc('biocart');
  const biocartVendorSnap = await biocartVendorRef.get();
  if (!biocartVendorSnap.exists) {
    await biocartVendorRef.set({
      id: 'biocart',
      ownerUid: request.auth.uid,
      storeName: 'BioCart Direct Official',
      businessName: 'BioCart Direct Official',
      ownerName: displayName,
      email: userEmail,
      phone: '+91 9999999999',
      status: 'active',
      approvalStatus: 'approved',
      // Commission is set by the admin in Vendors → Commercials (BioCart pays commission like every vendor).
      createdAt: now,
      updatedAt: now
    });
  } else if (!biocartVendorSnap.data()?.ownerUid) {
    // Never move an existing store to another login; only fill in an owner that is missing.
    await biocartVendorRef.update({
      ownerUid: request.auth.uid,
      ownerName: displayName,
      updatedAt: now
    });
  }

  const biocartWalletRef = db.collection('vendor_wallets').doc('biocart');
  const biocartWalletSnap = await biocartWalletRef.get();
  if (!biocartWalletSnap.exists) {
    await biocartWalletRef.set({
      vendorId: 'biocart',
      ownerUid: request.auth.uid,
      availableBalance: 0,
      lifetimeGross: 0,
      lifetimeCommission: 0,
      lifetimeSettled: 0,
      pending: 0,
      onHold: 0,
      settling: 0,
      paidOut: 0,
      createdAt: now,
      updatedAt: now
    });
  } else if (!biocartWalletSnap.data()?.ownerUid) {
    await biocartWalletRef.update({
      ownerUid: request.auth.uid,
      updatedAt: now
    });
  }

  return { success: true, email: userEmail };
});

// ==========================================================
// createVendorAccount — admin-only callable. Creates a real
// Firebase Auth login for a vendor AND its vendors/{uid} +
// users/{uid} docs in one step, so vendorId === ownerUid.
// ==========================================================
interface CreateVendorAccountPayload {
  applicantUid?: string;
  businessName: string;
  ownerName: string;
  email: string;
  phone: string;
  commissionRate: number;
  description?: string;
  website?: string;
  legal?: {
    businessType?: string;
    pan?: string;
    gstin?: string;
    registrationNumber?: string;
    establishedYear?: string;
  };
  addresses?: {
    registeredAddress?: any;
    pickupAddress?: any;
    sameAsRegistered?: boolean;
  };
  settlement?: {
    bankName?: string;
    accountNumber?: string;
    ifscCode?: string;
    accountType?: string;
  };
}

export const createVendorAccount = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be logged in.');
  }

  // Authorize: a verified admin, or staff whose role can edit vendors.
  const caller = await requireAccess(request.auth, 'vendors', 'edit');

  const data = request.data as CreateVendorAccountPayload;
  if (caller.role === 'staff') {
    // Commission and bank details stay with the owner: standard rate, bank details added later.
    data.commissionRate = DEFAULT_COMMISSION_PERCENT;
    data.settlement = {};
  }
  const applicantUid = typeof data.applicantUid === 'string' ? data.applicantUid.trim() : '';
  const businessName = typeof data.businessName === 'string' ? data.businessName.trim() : '';
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const ownerName = typeof data.ownerName === 'string' ? data.ownerName.trim() : '';
  const phone = typeof data.phone === 'string' ? data.phone.trim() : '';
  const commissionRate = Number(data.commissionRate ?? DEFAULT_COMMISSION_PERCENT);
  if (!businessName || businessName.length > 120 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 ||
      !Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
    throw new HttpsError('invalid-argument', 'businessName and email are required.');
  }

  let userRecord: any;
  let tempPassword: string | undefined;
  let mustChangePassword = false;

  if (applicantUid) {
    const appSnap = await db.collection('vendor_applications').doc(applicantUid).get();
    if (!appSnap.exists || appSnap.data()?.status !== 'APPROVED_FOR_ONBOARDING') {
      throw new HttpsError('failed-precondition', 'Vendor application must be approved for onboarding first.');
    }
    try {
      userRecord = await getAuth().getUser(applicantUid);
    } catch {
      throw new HttpsError('not-found', 'Applicant Firebase Auth user was not found.');
    }
    if (!userRecord.emailVerified) {
      throw new HttpsError('failed-precondition', 'Applicant must verify their email before vendor activation.');
    }
    const existingProfile = await db.collection('users').doc(applicantUid).get();
    const existingRole = existingProfile.data()?.role;
    if (existingRole === 'admin' || existingRole === 'super_admin' || existingRole === 'staff') {
      throw new HttpsError('permission-denied', 'Cannot convert an administrator or staff account into a vendor.');
    }
  } else {
    // Generate a temp password the admin can hand to the vendor (or the vendor
    // can use "Forgot password" immediately — either works).
    tempPassword = readableTempPassword();
    mustChangePassword = true;

    try {
      userRecord = await getAuth().createUser({
        email,
        password: tempPassword,
        displayName: ownerName || businessName,
        // The admin typed this email for the vendor; without this flag the vendor
        // could not pass isVendorOwner() in the security rules.
        emailVerified: true,
        phoneNumber: undefined
      });
    } catch (err: any) {
      if ((err as any)?.code === 'auth/email-already-exists') {
        throw new HttpsError('already-exists', 'A BioCart account already uses this email.');
      }
      console.error('Vendor account creation failed:', err);
      throw new HttpsError('internal', 'Could not create the vendor login.');
    }
  }

  const uid = userRecord.uid;
  if (phone) await linkVendorPhoneToLogin(uid, phone);
  const resolvedEmail = (userRecord.email || email).toLowerCase();
  await getAuth().setCustomUserClaims(uid, { role: 'vendor' });

  const now = new Date().toISOString();

  const priorFee = (await db.collection('vendors').doc(uid).get()).data()?.onboardingFee;
  const batch = db.batch();

  batch.set(db.collection('vendors').doc(uid), {
    id: uid,
    ownerUid: uid,
    storeName: businessName,
    businessName,
    ownerName,
    email: resolvedEmail,
    phone,
    description: data.description || '',
    website: data.website || '',
    legal: data.legal || {},
    addresses: data.addresses || {},
    settlement: maskedBank(data.settlement || {}), // full bank details live in vendors/{id}/private/settlement (admin-only)
    status: 'active',
    approvalStatus: 'approved',
    commissionRate,
    commission: { baseRateBps: Math.round(commissionRate * 100) },
    // Self-signups pay the onboarding fee; stores an administrator adds directly do not, unless asked later.
    ...(applicantUid && !priorFee ? { onboardingFee: { status: 'due', since: now } } : {}),
    createdAt: now,
    updatedAt: now
  }, { merge: true });

  batch.set(db.collection('vendors').doc(uid).collection('private').doc('settlement'), { ...(data.settlement || {}), updatedAt: now }, { merge: true });

  batch.set(db.collection('users').doc(uid), {
    uid,
    email: resolvedEmail,
    name: ownerName || businessName,
    role: 'vendor',
    status: 'active',
    vendorId: uid,
    mustChangePassword,
    createdAt: now,
    updatedAt: now
  }, { merge: true });

  const walletRef = db.collection('vendor_wallets').doc(uid);
  const walletSnap = await walletRef.get();
  if (!walletSnap.exists) {
    batch.set(walletRef, {
      vendorId: uid,
      ownerUid: uid,
      availableBalance: 0,
      lifetimeGross: 0,
      lifetimeCommission: 0,
      lifetimeSettled: 0,
      pending: 0,
      onHold: 0,
      settling: 0,
      paidOut: 0,
      createdAt: now,
      updatedAt: now
    });
  }

  if (applicantUid) {
    batch.update(db.collection('vendor_applications').doc(applicantUid), {
      status: 'ONBOARDED',
      vendorId: uid,
      onboardedAt: now,
      onboardedBy: request.auth.uid,
      updatedAt: now,
    });
    batch.set(db.collection('notifications').doc(`vendor_onboarded_${uid}`), {
      userId: uid,
      vendorId: uid,
      type: 'vendor_application_onboarded',
      title: 'Vendor account activated',
      message: `Your vendor store "${businessName}" is active. You can now sign in to BioCart Vendor Web & Android.`,
      createdAt: now,
      read: false,
    });
  }

  await batch.commit();

  return { success: true, uid, tempPassword, email: resolvedEmail, mustChangePassword };
});

export const clearMustChangePassword = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }
  await db.collection('users').doc(request.auth.uid).update({
    mustChangePassword: false,
    updatedAt: new Date().toISOString()
  });
  return { success: true };
});

export const allocateCustomerId = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }

  const counterRef = db.collection('counters').doc('customers');
  const now = new Date();

  const allocatedSerial = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(counterRef);
    let current = 0;
    if (snap.exists) {
      const data = snap.data();
      if (typeof data?.currentSerial === 'number' && Number.isFinite(data.currentSerial)) {
        current = data.currentSerial;
      }
    }
    const next = current + 1;
    transaction.set(counterRef, {
      currentSerial: next,
      updatedAt: now.toISOString()
    }, { merge: true });
    return next;
  });

  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const monthAbbr = MONTH_NAMES[now.getMonth()];
  const paddedSerial = allocatedSerial.toString().padStart(4, '0');
  const yearStr = now.getFullYear().toString().slice(-2);
  const customerId = `${monthAbbr}${paddedSerial}${yearStr}`;

  return { customerId, serial: allocatedSerial };
});


export const submitProductChange = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }

  const { productId, updates } = (request.data || {}) as { productId: string; updates: Record<string, any> };
  if (!productId || typeof productId !== 'string' || !updates || typeof updates !== 'object') {
    throw new HttpsError('invalid-argument', 'Valid productId and updates payload are required.');
  }

  const prodRef = db.collection('products').doc(productId);
  const prodSnap = await prodRef.get();
  if (!prodSnap.exists) {
    throw new HttpsError('not-found', `Product ${productId} not found.`);
  }

  const prodData = prodSnap.data()!;
  const callerUid = request.auth.uid;

  // Check admin or vendor owner
  const userDoc = await db.collection('users').doc(callerUid).get();
  const isAdminUser = userDoc.exists && (userDoc.data()?.role === 'admin' || userDoc.data()?.role === 'super_admin') && userDoc.data()?.status === 'active';
  // Vendor id can differ from the login uid (e.g. the "biocart" store) — use the shared ownership check.
  const { callerOwnsApprovedVendor } = await import('./core');
  const isVendorOwnerUser = !isAdminUser && (await callerOwnsApprovedVendor(await getCaller(request.auth as any), String(prodData.vendorId || '')));

  if (!isAdminUser && !isVendorOwnerUser) {
    throw new HttpsError('permission-denied', 'You do not own this product.');
  }

  const nowIso = new Date().toISOString();

  // Vendor updates must be sanitized against an allowlist and cannot modify protected fields
  let cleanUpdates: Record<string, any> = {};
  let finalApprovalStatus = prodData.approvalStatus || 'approved';

  if (!isAdminUser) {
    // Non-admin vendor: strictly allowlist editable keys (same list as firestore.rules)
    const contentKeys = [
      'name', 'description', 'shortDescription', 'images', 'image', 'price', 'mrp', 'weightVariants', 'selectedVariant', 'sizePrices',
      'category', 'categoryId', 'subCategory', 'sku', 'features', 'benefits', 'usageInstructions', 'howToUse', 'ingredients',
      'materials', 'dimensions', 'badge', 'faqs', 'tags', 'unit', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'hsnCode', 'minOrderQuantity', 'maxOrderQuantity',
      'quantityLabel', 'netQuantity', 'netUnit', 'seoTitle', 'seoDescription',
    ];
    if ('sizePrices' in updates) {
      const { cleanSizePrices } = await import('./sizes');
      try { updates.sizePrices = cleanSizePrices(updates.sizePrices); } catch (e: any) { throw new HttpsError('invalid-argument', e.message); }
    }
    // Net quantity: keep the shown label in step with the number + unit the vendor typed.
    if ((updates.netQuantity !== undefined && updates.netQuantity !== null && updates.netQuantity !== '') || (updates.netUnit !== undefined && updates.netUnit !== null && updates.netUnit !== '')) {
      const { formatQuantity, normalizeUnit } = await import('./productText');
      const q = updates.netQuantity ?? prodData.netQuantity;
      const u = normalizeUnit(updates.netUnit ?? prodData.netUnit);
      const label = formatQuantity(q, u);
      if (!label) throw new HttpsError('invalid-argument', 'Enter the quantity (e.g. 500) and its unit (g, kg, ml, L, pcs or pack).');
      updates.netQuantity = Number(q); updates.netUnit = u; updates.quantityLabel = label;
    }
    // Operational keys a vendor may change without a fresh admin review
    const operationalKeys = ['stockStatus', 'inStock', 'stockQuantity', 'stock', 'codAllowed'];
    const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    let contentChanged = false;
    for (const key of [...contentKeys, ...operationalKeys]) {
      if (key in updates && !same(updates[key], prodData[key])) {
        cleanUpdates[key] = updates[key];
        if (contentKeys.includes(key)) contentChanged = true;
      }
    }
    cleanUpdates.updatedAt = nowIso;
    const isLive = String(prodData.approvalStatus || 'approved').toLowerCase() === 'approved' && prodData.active !== false;
    // Owner rule (20 Dec 2026): once a product is approved, the seller may change price, MRP, pack
    // quantity, weight and box size without admin approval. Only a NEW size/weight option, and changes
    // to name, photos, description and other listing text, wait for admin review.
    const directKeys = ['price', 'mrp', 'netQuantity', 'netUnit', 'quantityLabel', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'minOrderQuantity', 'maxOrderQuantity'];
    if (isLive && 'weightVariants' in cleanUpdates) {
      const before = new Set((Array.isArray(prodData.weightVariants) ? prodData.weightVariants : []).map((x: any) => String(x)));
      const next = Array.isArray(cleanUpdates.weightVariants) ? cleanUpdates.weightVariants.map((x: any) => String(x)) : [];
      if (next.length && next.every((x: string) => before.has(x))) directKeys.push('weightVariants', 'selectedVariant'); // only removing / reordering sizes
    }
    if (isLive && 'sizePrices' in cleanUpdates) {
      // A new price for a size already on sale applies at once, like the normal price; a new size waits for review.
      const { sellableSizes } = await import('./sizes');
      const onSale = new Set(sellableSizes(prodData));
      if (cleanUpdates.sizePrices.every((x: any) => onSale.has(x.size))) directKeys.push('sizePrices');
    }
    if (('price' in cleanUpdates || 'mrp' in cleanUpdates) && !('sizePrices' in updates)) {
      // The seller app sends only the main price: keep the main size's own price in step with it.
      const { sizePriceList, defaultSize } = await import('./sizes');
      const list = sizePriceList(prodData);
      const main = defaultSize(prodData);
      if (list.some((x) => x.size === main)) {
        cleanUpdates.sizePrices = list.map((x) => (x.size === main ? { ...x, price: Number(cleanUpdates.price ?? x.price), ...(Number(cleanUpdates.mrp) > 0 ? { mrp: Number(cleanUpdates.mrp) } : {}) } : x));
        directKeys.push('sizePrices');
      }
    }
    if (isLive) {
      const price = Number(cleanUpdates.price ?? prodData.price);
      const mrp = Number(cleanUpdates.mrp ?? prodData.mrp ?? price);
      if ('price' in cleanUpdates || 'mrp' in cleanUpdates) {
        if (!Number.isFinite(price) || price <= 0) throw new HttpsError('invalid-argument', 'Selling price must be more than ₹0.');
        if (Number.isFinite(mrp) && mrp > 0 && price > mrp) throw new HttpsError('invalid-argument', 'Selling price cannot be more than the MRP.');
      }
      for (const k of ['weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'netQuantity']) {
        if (k in cleanUpdates && cleanUpdates[k] !== null && cleanUpdates[k] !== '' && !(Number(cleanUpdates[k]) > 0)) throw new HttpsError('invalid-argument', `${k} must be a number above 0.`);
      }
      // keep the "% OFF" shown to customers in step with the new price / MRP
      if ('price' in cleanUpdates || 'mrp' in cleanUpdates) cleanUpdates.discount = mrp > 0 ? Math.max(0, Math.round((1 - price / mrp) * 100)) : 0;
      // a direct change supersedes the same field in an older proposal still waiting for review
      const old = prodData.pendingChanges;
      if (old && typeof old === 'object' && directKeys.some((k) => k in cleanUpdates && k in old)) {
        const rest = Object.fromEntries(Object.entries(old).filter(([k]) => !(k in cleanUpdates && directKeys.includes(k))));
        cleanUpdates.pendingChanges = Object.keys(rest).length ? rest : null;
        if (!Object.keys(rest).length) cleanUpdates.pendingChangesStatus = null;
      }
    }
    contentChanged = Object.keys(cleanUpdates).some((k) => contentKeys.includes(k) && !(isLive && directKeys.includes(k)));
    if (contentChanged && isLive) {
      // A live product keeps selling with its approved content. The vendor's content edits wait in
      // pendingChanges until an admin approves them (reviewProductChange); customers never see unapproved content.
      const pending: Record<string, any> = { ...(('pendingChanges' in cleanUpdates ? cleanUpdates.pendingChanges : prodData.pendingChanges) || {}) };
      for (const key of contentKeys) if (key in cleanUpdates && !directKeys.includes(key)) { pending[key] = cleanUpdates[key]; delete cleanUpdates[key]; }
      cleanUpdates.pendingChanges = pending;
      cleanUpdates.pendingChangesStatus = 'pending';
      cleanUpdates.pendingChangesAt = nowIso;
      cleanUpdates.pendingChangesBy = callerUid;
      cleanUpdates.pendingChangesFeedback = null;
      finalApprovalStatus = 'approved';
    } else if (contentChanged || String(prodData.approvalStatus || '').toLowerCase() !== 'approved') {
      // Not live yet (new / rejected product): content edits stay on the product, which stays hidden until approved.
      cleanUpdates.approvalStatus = 'pending';
      cleanUpdates.approvalRequestedAt = nowIso;
      finalApprovalStatus = 'pending';
    }
    if (updates.archive === true) cleanUpdates.active = false; // vendor may take its own product off sale; only admin re-activates

    // Never allow vendor to change owner, active flag (except archiving), commission, or approval
    delete cleanUpdates.vendorId;
    if (updates.archive !== true) delete cleanUpdates.active;
    delete cleanUpdates.commissionRateBps;
    delete cleanUpdates.approvedBy;
    delete cleanUpdates.approvedAt;
  } else {
    // Admin user: can update any fields passed
    cleanUpdates = { ...updates, updatedAt: nowIso };
    finalApprovalStatus = updates.approvalStatus || prodData.approvalStatus || 'approved';
  }

  const stockChange = ['stockQuantity', 'stock'].map((k) => cleanUpdates[k]).find((v) => v !== undefined);
  delete cleanUpdates.stockQuantity; delete cleanUpdates.stock; delete cleanUpdates.inStock; delete cleanUpdates.stockStatus;
  await prodRef.update(cleanUpdates);
  // Saving other details must not put an old stock count back, so only a changed number is applied.
  if (stockChange !== undefined && Number(stockChange) !== Number(prodData.stockQuantity) && Number.isInteger(Number(stockChange)) && Number(stockChange) >= 0) {
    const { applyStockOnHand } = await import('./policyAdmin');
    await applyStockOnHand(productId, Number(stockChange));
  }

  return {
    success: true,
    productId,
    approvalStatus: finalApprovalStatus
  };
});


// ==========================================================
// updateVendorEmail — admin-only callable to safely update a
// vendor's business email across Firebase Auth, Firestore
// users/{uid}, and vendors/{uid} with duplicate checks.
// ==========================================================
interface UpdateVendorEmailPayload {
  vendorId: string;
  newEmail: string;
}

export const updateVendorEmail = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be logged in.');
  }

  // Authorize: caller must be admin or super_admin
  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : null;
  if ((callerRole !== 'admin' && callerRole !== 'super_admin') ||
      callerDoc.data()?.status !== 'active') {
    throw new HttpsError('permission-denied', 'Only authorized administrators can update vendor login credentials.');
  }

  const { vendorId, newEmail } = (request.data || {}) as UpdateVendorEmailPayload;
  const cleanVendorId = typeof vendorId === 'string' ? vendorId.trim() : '';
  const cleanEmail = typeof newEmail === 'string' ? newEmail.trim().toLowerCase() : '';

  if (!cleanVendorId) {
    throw new HttpsError('invalid-argument', 'Valid vendorId is required.');
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) {
    throw new HttpsError('invalid-argument', 'Valid email address is required.');
  }

  // Verify vendor document exists
  const vendorRef = db.collection('vendors').doc(cleanVendorId);
  const vendorDoc = await vendorRef.get();
  if (!vendorDoc.exists) {
    throw new HttpsError('not-found', 'Vendor record not found.');
  }

  const currentVendorData = vendorDoc.data()!;
  const oldEmail = currentVendorData.email?.toLowerCase();

  if (oldEmail === cleanEmail) {
    return { success: true, message: 'Email is unchanged.', email: cleanEmail };
  }

  // Check if another vendor already uses this email in Firestore
  const duplicateVendorSnap = await db.collection('vendors')
    .where('email', '==', cleanEmail)
    .limit(1)
    .get();

  if (!duplicateVendorSnap.empty && duplicateVendorSnap.docs[0].id !== cleanVendorId) {
    throw new HttpsError('already-exists', 'Another vendor partner is already registered with this email.');
  }

  // Check if vendor has a linked Firebase Auth record
  let authRecord: any = null;
  const ownerUid = currentVendorData.ownerUid || currentVendorData.userId || null;

  // 1. Check by explicit ownerUid
  if (ownerUid) {
    try {
      authRecord = await getAuth().getUser(ownerUid);
    } catch {
      authRecord = null;
    }
  }

  // 2. Check by cleanVendorId if vendorId was the Auth UID
  if (!authRecord && cleanVendorId) {
    try {
      authRecord = await getAuth().getUser(cleanVendorId);
    } catch {
      authRecord = null;
    }
  }

  // 3. If not found by UID, check if found by old email
  if (!authRecord && oldEmail) {
    try {
      authRecord = await getAuth().getUserByEmail(oldEmail);
    } catch {
      authRecord = null;
    }
  }

  // 4. Also check if an account with cleanEmail already exists
  if (!authRecord) {
    try {
      const existingUserWithNewEmail = await getAuth().getUserByEmail(cleanEmail);
      if (existingUserWithNewEmail) {
        // The user already has an auth account with this email; link it
        authRecord = existingUserWithNewEmail;
      }
    } catch {
      // User doesn't exist with new email yet
    }
  }

  // If Auth record exists, update its email via Admin SDK
  if (authRecord && authRecord.email !== cleanEmail) {
    try {
      await getAuth().updateUser(authRecord.uid, {
        email: cleanEmail,
        emailVerified: false // Flag for re-verification
      });
    } catch (authUpdateErr: any) {
      if (authUpdateErr.code === 'auth/email-already-exists') {
        throw new HttpsError('already-exists', 'A Firebase account already exists with this email address.');
      }
      console.error('[updateVendorEmail] Auth update error:', authUpdateErr);
      throw new HttpsError('internal', authUpdateErr.message || 'Failed to update authentication account.');
    }
  }

  const now = new Date().toISOString();
  const batch = db.batch();

  // Update vendors/{vendorId}
  const vendorUpdatePayload: Record<string, any> = {
    email: cleanEmail,
    updatedAt: now
  };
  if (authRecord && !currentVendorData.ownerUid) {
    vendorUpdatePayload.ownerUid = authRecord.uid;
  }

  batch.update(vendorRef, vendorUpdatePayload);

  // If users/{uid} doc exists, keep it consistent
  const targetUid = authRecord ? authRecord.uid : (ownerUid || cleanVendorId);
  if (targetUid) {
    const userRef = db.collection('users').doc(targetUid);
    const userDoc = await userRef.get();
    if (userDoc.exists) {
      batch.update(userRef, {
        email: cleanEmail,
        updatedAt: now
      });
    }
  }

  // Log in audit_logs
  const auditRef = db.collection('audit_logs').doc();
  batch.set(auditRef, {
    id: auditRef.id,
    userId: request.auth.uid,
    userEmail: callerDoc.data()?.email || request.auth.token.email || 'admin',
    action: `Updated vendor "${currentVendorData.storeName || cleanVendorId}" login email`,
    resourceType: 'vendor',
    resourceId: cleanVendorId,
    details: {
      oldEmail: oldEmail || null,
      newEmail: cleanEmail,
      authUpdated: !!authRecord
    },
    createdAt: now
  });

  await batch.commit();

  return {
    success: true,
    vendorId: cleanVendorId,
    email: cleanEmail,
    authUpdated: !!authRecord
  };
});

// ==========================================================
// reconcileVendorAccount — admin-only callable to securely link
// an existing unlinked vendor document to an authenticated user
// account, provision/ensure users/{uid} role='vendor', and
// initialize vendor_wallets/{vendorId} if missing.
// ==========================================================

/** Same strength rule the vendor sign-up page uses. */
function isUsablePassword(p: string): boolean {
  return p.length >= 8 && p.length <= 64 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && !/\s/.test(p);
}

/** Readable one-time password the admin can read out to a vendor (no look-alike chars). */
function readableTempPassword(): string {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const b = randomBytes(8);
  const word = letters[b[0] % letters.length] + lower[b[1] % lower.length] + lower[b[2] % lower.length] + lower[b[3] % lower.length];
  const digits = String(1000 + (b.readUInt16BE(4) % 9000));
  return `Bio${word}@${digits}`;
}

/** Attach the store's 10-digit mobile to its login so mobile OTP opens the same account. */
async function linkVendorPhoneToLogin(uid: string, rawPhone: string): Promise<boolean> {
  const digits = String(rawPhone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) return false;
  const e164 = `+91${digits}`;
  try {
    const user = await getAuth().getUser(uid);
    if (user.phoneNumber) return user.phoneNumber === e164;
    try {
      const other = await getAuth().getUserByPhoneNumber(e164);
      if (other.uid !== uid) return false; // number already used by another login; leave it alone
    } catch { /* not in use */ }
    await getAuth().updateUser(uid, { phoneNumber: e164 });
    return true;
  } catch (err) {
    console.warn('[linkVendorPhoneToLogin] skipped', (err as any)?.code || err);
    return false;
  }
}

interface ReconcileVendorPayload {
  vendorId: string;
  targetEmail?: string;
  createAuthIfMissing?: boolean;
  /** Admin "Reset vendor login": set a new readable temporary password. */
  resetPassword?: boolean;
}

/**
 * "Forgot password" for a seller who joined with Google: such an account has no password, so Firebase sends no
 * reset email. This adds a password sign-in with a random password nobody knows; the reset email that the app asks
 * for next lets the owner of the mailbox choose the real one. Google sign-in keeps working. The answer is always
 * the same, so it does not tell a stranger whether an email is registered.
 */
export const prepareVendorPasswordReset = onCall({ region: 'asia-southeast1' }, async (request) => {
  const email = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : '';
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return { ok: true };
  try {
    const user = await getAuth().getUserByEmail(email);
    if (user.disabled || user.providerData.some((p) => p.providerId === 'password')) return { ok: true };
    const role = (await db.collection('users').doc(user.uid).get()).data()?.role;
    if (role === 'vendor') await getAuth().updateUser(user.uid, { password: `Aa1${randomBytes(24).toString('hex')}` });
  } catch (err: any) {
    if (err?.code !== 'auth/user-not-found') console.error('prepareVendorPasswordReset failed:', err?.code || 'unknown');
  }
  return { ok: true };
});

export const reconcileVendorAccount = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be logged in.');
  }

  // Authorize: caller must be admin or super_admin
  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : null;
  if ((callerRole !== 'admin' && callerRole !== 'super_admin') ||
      callerDoc.data()?.status !== 'active') {
    throw new HttpsError('permission-denied', 'Only authorized administrators can reconcile vendor accounts.');
  }

  if (request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verify your admin email first.');
  }
  const { vendorId, targetEmail, createAuthIfMissing, resetPassword } = (request.data || {}) as ReconcileVendorPayload;
  // Optional password typed by the owner instead of a generated one. It is never stored, logged or sent back.
  const newPassword = resetPassword && typeof request.data?.newPassword === 'string' ? (request.data.newPassword as string) : '';
  if (newPassword && !isUsablePassword(newPassword)) {
    throw new HttpsError('invalid-argument', 'Use 8 to 64 characters with a capital letter, a small letter and a number.');
  }
  const cleanVendorId = typeof vendorId === 'string' ? vendorId.trim() : '';

  if (!cleanVendorId) {
    throw new HttpsError('invalid-argument', 'Valid vendorId is required.');
  }

  const vendorRef = db.collection('vendors').doc(cleanVendorId);
  const vendorDoc = await vendorRef.get();
  if (!vendorDoc.exists) {
    throw new HttpsError('not-found', 'Vendor record not found.');
  }

  const vendorData = vendorDoc.data()!;
  const emailToLink = (typeof targetEmail === 'string' && targetEmail.trim()
    ? targetEmail.trim().toLowerCase()
    : (vendorData.email || '').trim().toLowerCase());

  if (!emailToLink) {
    throw new HttpsError('invalid-argument', 'Vendor email is required to resolve or provision the vendor login.');
  }

  // 1. Check if an Auth user already exists for this email
  let authUser: any = null;
  let tempPassword: string | undefined;

  try {
    authUser = await getAuth().getUserByEmail(emailToLink);
  } catch (err: any) {
    if (err.code === 'auth/user-not-found') {
      if (createAuthIfMissing) {
        // Create new Auth account with strong random password
        tempPassword = newPassword || readableTempPassword();
        authUser = await getAuth().createUser({
          email: emailToLink,
          password: tempPassword,
          displayName: vendorData.ownerName || vendorData.storeName || 'Vendor Partner',
          emailVerified: true
        });
      } else {
        throw new HttpsError('not-found', `No Firebase Authentication account found for email: ${emailToLink}. Enable "createAuthIfMissing" or create account first.`);
      }
    } else {
      throw new HttpsError('internal', err.message || 'Failed to query Authentication user.');
    }
  }

  const targetUid = authUser.uid;

  // Check if targetUid is already linked to a DIFFERENT vendor
  const existingVendorConflict = await db.collection('vendors')
    .where('ownerUid', '==', targetUid)
    .limit(2)
    .get();

  const conflictingDoc = existingVendorConflict.docs.find(d => d.id !== cleanVendorId);
  if (conflictingDoc) {
    throw new HttpsError('already-exists', `The account ${emailToLink} is already assigned as owner of vendor "${conflictingDoc.data().storeName || conflictingDoc.id}".`);
  }

  const now = new Date().toISOString();
  const batch = db.batch();

  // 2. Update the vendor document: set ownerUid and email
  batch.update(vendorRef, {
    ownerUid: targetUid,
    email: emailToLink,
    status: vendorData.status || 'active',
    updatedAt: now
  });

  // 3. Ensure users/{targetUid} document exists with role: 'vendor'
  const userRef = db.collection('users').doc(targetUid);
  const userDoc = await userRef.get();
  if (userDoc.exists) {
    const existingRole = userDoc.data()?.role;
    if (existingRole === 'staff') {
      throw new HttpsError('failed-precondition', 'This email belongs to a BioCart staff login. Use a different email for the vendor.');
    }
    // Don't downgrade admin or super_admin, but set vendor if customer or guest
    const updatedRole = (existingRole === 'admin' || existingRole === 'super_admin') ? existingRole : 'vendor';
    batch.update(userRef, {
      role: updatedRole,
      status: 'active',
      email: emailToLink,
      vendorId: cleanVendorId,
      updatedAt: now
    });
  } else {
    batch.set(userRef, {
      uid: targetUid,
      email: emailToLink,
      name: vendorData.ownerName || vendorData.storeName || 'Vendor Partner',
      role: 'vendor',
      status: 'active',
      vendorId: cleanVendorId,
      createdAt: now,
      updatedAt: now
    });
  }

  // 4. Ensure vendor_wallets exists (both under vendorId and targetUid for compatibility)
  // Preserving all historical ledger balances if document exists
  const walletRef = db.collection('vendor_wallets').doc(cleanVendorId);
  const walletDoc = await walletRef.get();
  if (!walletDoc.exists) {
    batch.set(walletRef, {
      vendorId: cleanVendorId,
      ownerUid: targetUid,
      availableBalance: 0,
      lifetimeGross: 0,
      lifetimeCommission: 0,
      lifetimeSettled: 0,
      pending: 0,
      onHold: 0,
      settling: 0,
      paidOut: 0,
      createdAt: now,
      updatedAt: now
    });
  } else {
    // If wallet already exists, update ownerUid link without touching balances or ledger
    batch.update(walletRef, {
      ownerUid: targetUid,
      updatedAt: now
    });
  }

  if (resetPassword && !tempPassword) {
    if (['admin', 'super_admin'].includes(String(userDoc.data()?.role)) && targetUid !== request.auth.uid) {
      throw new HttpsError('permission-denied', 'An administrator password cannot be changed from the vendor list.');
    }
    tempPassword = newPassword || readableTempPassword();
    await getAuth().updateUser(targetUid, { password: tempPassword, emailVerified: true, disabled: false });
  }
  const phoneLinked = await linkVendorPhoneToLogin(targetUid, String(vendorData.phone || ''));

  // 5. Audit log entry
  const auditRef = db.collection('audit_logs').doc();
  batch.set(auditRef, {
    id: auditRef.id,
    userId: request.auth.uid,
    userEmail: callerDoc.data()?.email || request.auth.token.email || 'admin',
    action: `Reconciled vendor "${vendorData.storeName || cleanVendorId}" to Auth UID ${targetUid} (${emailToLink})`,
    resourceType: 'vendor',
    resourceId: cleanVendorId,
    details: {
      vendorId: cleanVendorId,
      ownerUid: targetUid,
      email: emailToLink,
      authCreated: !!tempPassword && !resetPassword,
      passwordReset: !!resetPassword,
      phoneLinked
    },
    createdAt: now
  });

  await batch.commit();

  return {
    success: true,
    vendorId: cleanVendorId,
    ownerUid: targetUid,
    email: emailToLink,
    tempPassword: newPassword ? undefined : tempPassword || undefined,
    phoneLinked,
    message: `Vendor "${vendorData.storeName || cleanVendorId}" successfully linked to account ${emailToLink}.`
  };
});


// ==========================================================
// uploadMediaAsset — authenticated backend upload for media assets
// Writes directly to GCS bucket biocart-production-storage
// ==========================================================
/** Which staff features may upload pictures into which folder (same mapping as storage.rules). */
const STAFF_UPLOAD_FOLDERS: Record<string, StaffModule[]> = {
  products: ['products'],
  categories: ['categories'],
  banners: ['promotions'],
  vendors: ['vendors'],
  blogs: ['blogs'],
  cms: ['content', 'blogs', 'promotions'],
  media: ['content', 'blogs', 'promotions'],
};

export const uploadMediaAsset = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }

  // Authorize: caller must be active admin or vendor
  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : null;
  const callerStatus = callerDoc.exists ? callerDoc.data()?.status : null;

  const { dataUrl, filename, folder = 'cms' } = request.data || {};
  if (callerRole === 'staff') {
    const caller = await getCaller(request.auth as any);
    const modules = STAFF_UPLOAD_FOLDERS[String(folder).split('/')[0]] || [];
    const allowed = await Promise.all(modules.map((m) => staffCan(caller, m, 'edit')));
    if (!allowed.includes(true)) throw new HttpsError('permission-denied', 'Your staff role does not allow uploading here.');
  } else if ((callerRole !== 'admin' && callerRole !== 'super_admin' && callerRole !== 'vendor') || callerStatus !== 'active') {
    throw new HttpsError('permission-denied', 'Only authorized administrators or vendors can upload media assets.');
  }

  if (!dataUrl || typeof dataUrl !== 'string' || !filename || typeof filename !== 'string') {
    throw new HttpsError('invalid-argument', 'Missing dataUrl or filename.');
  }

  // Parse dataUrl
  const matches = dataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
  if (!matches) {
    throw new HttpsError('invalid-argument', 'Invalid base64 data URL.');
  }

  const contentType = matches[1];
  const base64Data = matches[2];
  const buffer = Buffer.from(base64Data, 'base64');

  // Enforce 10MB limit
  if (buffer.length > 10 * 1024 * 1024) {
    throw new HttpsError('invalid-argument', 'File size exceeds 10MB limit.');
  }

  // Validate allowed image MIME types (disallow svg to prevent stored XSS)
  const allowedMime = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedMime.includes(contentType.toLowerCase())) {
    throw new HttpsError('invalid-argument', `Unsupported file type: ${contentType}. Must be JPEG, PNG, WEBP, or GIF.`);
  }

  // Whitelist allowed destination folders
  const allowedFolders = ['cms', 'products', 'banners', 'categories', 'media', 'vendors'];
  const targetFolder = allowedFolders.includes(folder) ? folder : 'media';

  const cleanFileName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const timestamp = Date.now();
  const filePath = `${targetFolder}/${timestamp}_${cleanFileName}`;

  const bucket = storage.bucket();
  const fileRef = bucket.file(filePath);
  const downloadToken = crypto.randomUUID ? crypto.randomUUID() : (crypto as any).randomBytes(16).toString('hex');

  await fileRef.save(buffer, {
    metadata: {
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: {
        firebaseStorageDownloadTokens: downloadToken
      }
    },
    resumable: false
  });

  // Standard Firebase Storage download URL that works without requiring public bucket IAM read
  const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(filePath)}?alt=media&token=${downloadToken}`;
  return { success: true, url: downloadUrl, path: filePath };
});


// ==========================================================
// updateVendorCommercials — admin-only callable to safely update
// vendor commission and settlement settings with audit logging.
// ==========================================================
interface UpdateVendorCommercialsPayload {
  vendorId: string;
  baseRateBps?: number;
  commissionRate?: number;
  settlement?: {
    cycle?: 'weekly' | 'biweekly' | 'monthly';
    beneficiaryName?: string;
    accountNumber?: string;
    ifscCode?: string;
    bankName?: string;
  };
}

export const updateVendorCommercials = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }

  // Authorize: caller must be admin or super_admin
  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : null;
  if ((callerRole !== 'admin' && callerRole !== 'super_admin') || callerDoc.data()?.status !== 'active') {
    throw new HttpsError('permission-denied', 'Only authorized administrators can update vendor commercial settings.');
  }

  const { vendorId, baseRateBps, commissionRate, settlement } = (request.data || {}) as UpdateVendorCommercialsPayload;
  const cleanVendorId = typeof vendorId === 'string' ? vendorId.trim() : '';

  if (!cleanVendorId) {
    throw new HttpsError('invalid-argument', 'Valid vendorId is required.');
  }

  const vendorRef = db.collection('vendors').doc(cleanVendorId);
  const vendorDoc = await vendorRef.get();
  if (!vendorDoc.exists) {
    throw new HttpsError('not-found', `Vendor "${cleanVendorId}" does not exist.`);
  }

  const currentData = vendorDoc.data()!;
  const nowIso = new Date().toISOString();
  const updates: Record<string, any> = { updatedAt: nowIso };

  let finalBps = currentData.commission?.baseRateBps;
  if (baseRateBps !== undefined) {
    if (!Number.isInteger(baseRateBps) || baseRateBps < 0 || baseRateBps > 10000) {
      throw new HttpsError('invalid-argument', 'baseRateBps must be an integer between 0 and 10000 (0% to 100%).');
    }
    finalBps = baseRateBps;
    updates['commission.baseRateBps'] = baseRateBps;
    updates['commissionRate'] = baseRateBps / 100;
  } else if (commissionRate !== undefined) {
    if (typeof commissionRate !== 'number' || commissionRate < 0 || commissionRate > 100) {
      throw new HttpsError('invalid-argument', 'commissionRate must be a number between 0 and 100.');
    }
    finalBps = Math.round(commissionRate * 100);
    updates['commission.baseRateBps'] = finalBps;
    updates['commissionRate'] = commissionRate;
  }

  const batch = db.batch();
  const cleanSettlement = settlement && typeof settlement === 'object' ? cleanSettlementInput(settlement) : null;
  const verifyBank = (request.data as any)?.verifyBank === true;
  if ((cleanSettlement && Object.keys(cleanSettlement).length > 0) || verifyBank) {
    const privRef = vendorRef.collection('private').doc('settlement');
    const priv = (await privRef.get()).data() || {};
    const legacy = currentData.settlement || {};
    const full: any = { ...legacy, ...priv, ...(cleanSettlement || {}) };
    delete full.accountNumberMasked; delete full.hasBankDetails;
    // Details saved by an administrator are verified by that administrator.
    full.verificationStatus = full.accountNumber && full.ifscCode ? 'verified' : 'missing';
    full.verifiedBy = request.auth.uid; full.verifiedAt = nowIso;
    batch.set(privRef, { ...full, updatedAt: nowIso }, { merge: true });
    updates['settlement'] = maskedBank(full);
  }

  batch.update(vendorRef, updates);

  // Write to audit log
  const auditRef = db.collection('audit_logs').doc();
  batch.set(auditRef, {
    id: auditRef.id,
    userId: request.auth.uid,
    userEmail: callerDoc.data()?.email || request.auth.token.email || 'admin',
    action: `Updated commercial settings for vendor "${currentData.storeName || cleanVendorId}"`,
    resourceType: 'vendor',
    resourceId: cleanVendorId,
    details: {
      oldBps: currentData.commission?.baseRateBps,
      newBps: finalBps,
      settlementUpdates: maskedForAudit(cleanSettlement),
      bankVerified: verifyBank
    },
    createdAt: nowIso
  });

  await batch.commit();

  return {
    success: true,
    vendorId: cleanVendorId,
    baseRateBps: finalBps,
    commissionRate: finalBps !== undefined ? finalBps / 100 : undefined,
    settlement: updates['settlement'] || undefined
  };
});

// ==========================================================
// submitVendorBankDetails — the vendor saves their own payout bank account. Stored privately
// (vendors/{id}/private/settlement); the vendor document only carries a masked copy. New details
// wait for an administrator to verify them before a payout is sent to them.
// ==========================================================
export const submitVendorBankDetails = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Please sign in again.');
  const uid = request.auth.uid;
  const vendorId = String(request.data?.vendorId || '').trim();
  if (!vendorId || vendorId.includes('/')) throw new HttpsError('invalid-argument', 'vendorId is required.');
  const [userSnap, vendorSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('vendors').doc(vendorId).get(),
  ]);
  if (!vendorSnap.exists) throw new HttpsError('not-found', 'Vendor store not found.');
  const u = userSnap.data() || {};
  const v = vendorSnap.data() || {};
  const owns = v.ownerUid === uid || vendorId === uid || (u.role === 'vendor' && u.vendorId === vendorId);
  if (!owns || u.status !== 'active') throw new HttpsError('permission-denied', 'You can only change the bank details of your own store.');

  const clean = cleanSettlementInput(request.data?.settlement);
  const privRef = db.collection('vendors').doc(vendorId).collection('private').doc('settlement');
  const priv = (await privRef.get()).data() || {};
  const full: any = { ...(v.settlement || {}), ...priv, ...clean };
  delete full.accountNumberMasked; delete full.hasBankDetails;
  for (const [field, label] of [['beneficiaryName', 'Account holder name'], ['bankName', 'Bank name'], ['accountNumber', 'Account number'], ['ifscCode', 'IFSC code']]) {
    if (!full[field]) throw new HttpsError('invalid-argument', `${label} is required.`);
  }
  const changed = ['beneficiaryName', 'bankName', 'accountNumber', 'ifscCode', 'accountType'].some((k) => (clean as any)[k] !== undefined && (clean as any)[k] !== priv[k]);
  const ts = new Date().toISOString();
  if (changed) {
    full.verificationStatus = 'pending';
    full.submittedBy = uid; full.submittedAt = ts;
    delete full.verifiedBy; delete full.verifiedAt;
  }
  const batch = db.batch();
  batch.set(privRef, { ...full, updatedAt: ts });
  batch.update(vendorSnap.ref, { settlement: maskedBank(full), updatedAt: ts });
  const auditRef = db.collection('audit_logs').doc();
  batch.set(auditRef, {
    id: auditRef.id, userId: uid, userEmail: request.auth.token.email || '',
    action: changed ? `Vendor "${v.storeName || vendorId}" submitted new bank details for verification` : `Vendor "${v.storeName || vendorId}" re-saved bank details (no change)`,
    resourceType: 'vendor', resourceId: vendorId, details: { settlement: maskedForAudit(clean) }, createdAt: ts,
  });
  await batch.commit();
  return { success: true, changed, settlement: maskedBank(full) };
});

// ==========================================================
// Marketplace order, payment, courier and settlement engine
// ==========================================================
export {
  quoteOrder, createOrder, releaseExpiredReservations, cancelOrder, processOrderRefund, retryRefund,
  updateOrderStatus, updateVendorOrderStatus, adminMarkDelivered, markCodRemitted,
} from './orders';
export {
  createCashfreeOrder, verifyCashfreePayment, cashfreePaymentWebhook, syncPendingRefunds, reconcileGatewayFees,
} from './cashfree';
export {
  checkEkartPincode, createEkartShipment, trackEkartShipment, getEkartLabel, cancelEkartShipment,
  ekartWebhook, pollEkartShipments, registerEkartPickupAddress, registerEkartWebhook, setCourierCharge,
} from './ekart';
export { tuesdayVendorSettlement, triggerManualSettlement, markSettlementPaid, setSettlementHold, retryVendorPayout } from './settlement';
export { vendorPayouts, vendorPayoutWorker, cashfreePayoutWebhook } from './vendorPayouts';
export { updateFinancialPolicy, setProductStock, setProductSoldOut } from './policyAdmin';
export { saveVendorCatalog, reviewVendorCatalogProduct, reviewVendorCatalogBatch, submitVendorApplication, reviewVendorApplication, uploadVendorCatalogAsset, getVendorCatalogAsset } from './catalog';
export { sendVendorPushNotification, notifyVendorNewOrder, notifyVendorOrderStatus, notifyVendorShipmentUpdate, notifyVendorStockChange, notifyVendorInventoryChange, notifyCustomerOrderUpdate } from './vendorNotifications';
export { reviewProductChange } from './productChanges';
export { vendorOnboardingFee } from './onboardingFee';
export { registerVendorStore, saveVendorOnboardingDraft, approveVendorStore, verifyVendorDocument, adminDeleteVendor } from './vendorOnboarding';
export { resolveAuthenticatedIdentity } from './authIdentity';
export { submitProductReview, onReviewWritten } from './reviews';
export { requestReturn, decideReturnRequest } from './returns';
export { publishVendorAppRelease, toggleVendorAppRelease } from './appReleases';
export { manageStaff, staffAttendance } from './staff';
// Product and category pages for search engines and link previews
export { storefrontPage } from './storefront';
