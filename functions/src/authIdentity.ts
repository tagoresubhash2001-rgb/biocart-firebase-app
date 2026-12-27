/**
 * Authoritative Identity, Role & Conflict Resolution for BioCart.
 *
 * Single backend entry point for resolving an authenticated Firebase user's
 * authoritative role (customer | vendor | admin | super_admin) and vendor
 * onboarding/approval lifecycle without silently downgrading vendors to
 * customers or allowing privilege escalation.
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import {
  db, REGION, nowIso, cleanPhone, audit,
  ALLOWED_ADMIN_EMAILS, resolveVendorLifecycle, isIdentityVerifiedFromToken,
} from './core';

type PortalIntent = 'customer' | 'vendor' | 'admin';

const cleanStr = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

function formatCustomerId(serial: number, now: Date): string {
  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const monthAbbr = MONTH_NAMES[now.getMonth()];
  const paddedSerial = serial.toString().padStart(4, '0');
  const yearStr = now.getFullYear().toString().slice(-2);
  return `${monthAbbr}${paddedSerial}${yearStr}`;
}

async function allocateCustomerIdTx(): Promise<string> {
  const counterRef = db().collection('counters').doc('customers');
  const now = new Date();
  const allocatedSerial = await db().runTransaction(async (transaction) => {
    const snap = await transaction.get(counterRef);
    let current = 0;
    if (snap.exists) {
      const data = snap.data();
      if (typeof data?.currentSerial === 'number' && Number.isFinite(data.currentSerial)) {
        current = data.currentSerial;
      }
    }
    const next = current + 1;
    transaction.set(counterRef, { currentSerial: next, updatedAt: now.toISOString() }, { merge: true });
    return next;
  });
  return formatCustomerId(allocatedSerial, now);
}

async function syncCustomClaims(uid: string, desired: Record<string, any>) {
  try {
    const authUser = await getAuth().getUser(uid);
    const cur = authUser.customClaims || {};
    const changed = Object.entries(desired).some(([k, v]) => cur[k] !== v);
    if (changed) {
      await getAuth().setCustomUserClaims(uid, { ...cur, ...desired });
    }
  } catch (err) {
    console.warn('[authIdentity] syncCustomClaims failed for', uid, err);
  }
}

async function detectCrossUidIdentityConflict(uid: string, email: string, phone10: string, e164Phone: string) {
  if (email) {
    const [uByEmail, vByEmail] = await Promise.all([
      db().collection('users').where('email', '==', email).limit(3).get(),
      db().collection('vendors').where('email', '==', email).limit(3).get(),
    ]);
    const otherUser = uByEmail.docs.find((d) => d.id !== uid);
    const otherVendor = vByEmail.docs.find((d) => d.id !== uid && d.data()?.ownerUid !== uid);
    if (otherVendor) {
      return {
        conflictRole: 'vendor',
        reason: 'email',
        message: 'A BioCart Vendor account already uses this email address under a different sign-in method. Sign in with your original email/password or Google account.',
      };
    }
    if (otherUser) {
      return {
        conflictRole: String(otherUser.data()?.role || 'customer'),
        reason: 'email',
        message: 'An existing BioCart account already uses this email address under a different sign-in method. Sign in with your original method instead of creating a duplicate account.',
      };
    }
  }

  const phoneCandidates = Array.from(new Set([phone10, e164Phone].filter(Boolean)));
  for (const candidate of phoneCandidates) {
    const [vByPhone, uByPhone, uByPhoneNum] = await Promise.all([
      db().collection('vendors').where('phone', '==', candidate).limit(3).get(),
      db().collection('users').where('phone', '==', candidate).limit(3).get(),
      db().collection('users').where('phoneNumber', '==', candidate).limit(3).get(),
    ]);
    const otherVendor = vByPhone.docs.find((d) => d.id !== uid && d.data()?.ownerUid !== uid);
    if (otherVendor) {
      return {
        vendorDocId: otherVendor.id,
        vendorOwnerUid: String(otherVendor.data()?.ownerUid || otherVendor.id),
        conflictRole: 'vendor',
        reason: 'phone',
        message: 'This mobile number is already linked to an existing BioCart Vendor store. Please sign in with the registered email/password or Google account for that vendor, or link this mobile number in Account Security.',
      };
    }
    const otherUser = [...uByPhone.docs, ...uByPhoneNum.docs].find((d) => d.id !== uid);
    if (otherUser) {
      return {
        conflictRole: String(otherUser.data()?.role || 'customer'),
        reason: 'phone',
        message: 'This mobile number is already linked to an existing BioCart account under another sign-in method. Sign in with that original method instead of creating a duplicate account.',
      };
    }
  }

  return null;
}

async function findOwnedVendorDoc(uid: string, profileVendorId?: string) {
  if (profileVendorId) {
    // The profile's vendorId is only a hint: the store must really belong to this login.
    const s = await db().collection('vendors').doc(profileVendorId).get();
    if (s.exists && (s.id === uid || s.data()?.ownerUid === uid)) return s;
  }
  const direct = await db().collection('vendors').doc(uid).get();
  if (direct.exists) return direct;
  const byOwner = await db().collection('vendors').where('ownerUid', '==', uid).limit(1).get();
  return byOwner.empty ? null : byOwner.docs[0];
}

export const resolveAuthenticatedIdentity = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Please sign in first.');
  }

  const uid = request.auth.uid;
  const token = request.auth.token || {};
  const rawIntent = cleanStr(request.data?.portalIntent, 24).toLowerCase();
  const portalIntent: PortalIntent =
    rawIntent === 'vendor' || rawIntent === 'admin' ? rawIntent : 'customer';

  const authUser = await getAuth().getUser(uid);
  const email = (authUser.email || String(token.email || '')).trim().toLowerCase();
  const e164Phone = (authUser.phoneNumber || String(token.phone_number || '')).trim();
  const phone10 = cleanPhone(e164Phone);
  const emailVerified = authUser.emailVerified === true;
  const identityVerified = emailVerified || Boolean(e164Phone) || isIdentityVerifiedFromToken(token);
  const now = nowIso();

  const isAllowlistedAdmin = emailVerified && Boolean(email) && ALLOWED_ADMIN_EMAILS.includes(email);
  const userRef = db().collection('users').doc(uid);
  const existingUserSnap = await userRef.get();

  // 1. Existing user profile: preserve authoritative role (never downgrade vendor/admin to customer, never let customer self-upgrade)
  if (existingUserSnap.exists) {
    let profile: Record<string, any> = existingUserSnap.data()!;
    let role = String(profile.role || 'customer');

    // Only allowlisted verified owners may auto-provision to super_admin
    if (isAllowlistedAdmin && role !== 'super_admin' && role !== 'admin') {
      role = 'super_admin';
      await userRef.set({ role: 'super_admin', status: 'active', updatedAt: now }, { merge: true });
      profile = { ...profile, role: 'super_admin', status: 'active' };
    }

    // A shopper who presses "Become a seller" becomes a seller applicant. Only opening the vendor
    // pages never changes the account. The store is created unapproved, so nothing is sold until
    // an admin approves it.
    if (role === 'customer' && portalIntent === 'vendor' && request.data?.becomeSeller === true && profile.status !== 'suspended' && profile.status !== 'blocked') {
      role = 'vendor';
      await userRef.set({ role: 'vendor', status: 'active', vendorId: uid, updatedAt: now }, { merge: true });
      profile = { ...profile, role: 'vendor', status: 'active', vendorId: uid };
      await audit(uid, 'customer_became_vendor_applicant', 'user', uid, { email: email || null }).catch(() => undefined);
    }

    // Reconcile orphaned vendor store created for this uid before users doc update
    let vendorSnap = role === 'customer' ? null : await findOwnedVendorDoc(uid, profile.vendorId);
    if (vendorSnap && vendorSnap.data()?.status === 'deleted' && role === 'vendor') {
      // A store the owner deleted earlier: this person is applying again, so start a fresh application.
      await vendorSnap.ref.set({ status: 'registered', onboardingStatus: 'REGISTERED', approvalStatus: 'REGISTERED', reappliedAt: now, updatedAt: now }, { merge: true });
      vendorSnap = await vendorSnap.ref.get();
    }
    if (!vendorSnap && role === 'vendor' && portalIntent !== 'admin') {
      // Create initial skeleton vendor doc ONLY if user already holds authoritative role='vendor'
      const skeleton = {
        id: uid,
        ownerUid: uid,
        storeName: cleanStr(request.data?.firmName, 120) || '',
        businessName: cleanStr(request.data?.firmName, 120) || '',
        ownerName: profile.name || authUser.displayName || '',
        email,
        phone: phone10 || cleanPhone(profile.phone || profile.phoneNumber) || '',
        status: 'registered',
        onboardingStatus: 'REGISTERED',
        approvalStatus: 'REGISTERED',
        createdAt: now,
        updatedAt: now,
      };
      await db().collection('vendors').doc(uid).set(skeleton, { merge: true });
      vendorSnap = await db().collection('vendors').doc(uid).get();
    }

    // Safe non-authoritative metadata sync
    const updates: Record<string, any> = { lastLoginAt: now };
    if (email && !profile.email) updates.email = email;
    if (e164Phone && !profile.phoneNumber) {
      updates.phoneNumber = e164Phone;
      if (!profile.phone) updates.phone = phone10 || e164Phone;
    }
    if (authUser.photoURL && !profile.photoURL) updates.photoURL = authUser.photoURL;
    if (authUser.displayName && (!profile.name || ['BioCart Customer', 'BioCart User'].includes(profile.name))) {
      updates.name = authUser.displayName;
    }
    if (role === 'customer' && !profile.customerId) {
      try {
        updates.customerId = await allocateCustomerIdTx();
      } catch (e) {
        console.warn('[authIdentity] customerId allocation deferred', e);
      }
    }
    if (role === 'vendor' && vendorSnap && !profile.vendorId) {
      updates.vendorId = vendorSnap.id;
    }

    await userRef.set(updates, { merge: true });
    const mergedProfile: Record<string, any> = { ...profile, ...updates, uid };
    const vendorData = vendorSnap?.exists ? { ...vendorSnap.data(), id: vendorSnap.id } : null;
    const lifecycleStatus = vendorData ? resolveVendorLifecycle(vendorData) : 'NONE';

    await syncCustomClaims(uid, {
      role,
      vendorApproved: lifecycleStatus === 'APPROVED',
    });

    return {
      status: 'ok',
      created: false,
      identityVerified,
      profile: mergedProfile,
      vendor: vendorData,
      lifecycleStatus,
      canSell: lifecycleStatus === 'APPROVED' && mergedProfile.status === 'active',
    };
  }

  // 2. New UID with no users/{uid} doc yet: check if email/mobile already belongs to an existing vendor/user
  const conflict: any = await detectCrossUidIdentityConflict(uid, email, phone10, e164Phone);

  // Self-service fix for vendors created by the admin (email login) who then sign
  // in with mobile OTP: the OTP proves they own the store's registered number, so
  // attach that number to the store's existing login and drop the empty duplicate
  // sign-in. Their next OTP sign-in opens the real store account.
  if (conflict?.reason === 'phone' && conflict.vendorOwnerUid && e164Phone && token.phone_number === e164Phone) {
    try {
      const providers = (authUser.providerData || []).map((p) => p.providerId);
      const onlyPhone = providers.length > 0 && providers.every((p) => p === 'phone');
      const owner = await getAuth().getUser(conflict.vendorOwnerUid);
      if (onlyPhone && !authUser.email && !owner.phoneNumber) {
        await getAuth().deleteUser(uid);
        await getAuth().updateUser(owner.uid, { phoneNumber: e164Phone });
        await db().collection('users').doc(owner.uid).set({ phoneNumber: e164Phone, updatedAt: nowIso() }, { merge: true });
        await audit(owner.uid, 'vendor_phone_login_linked', 'vendor', conflict.vendorDocId, {
          phoneMasked: `******${phone10.slice(-4)}`,
        }).catch(() => undefined);
        return {
          status: 'conflict',
          conflictRole: 'vendor',
          reason: 'phone_linked',
          message: 'Your mobile number is now linked to your BioCart store. Please sign in with mobile OTP once more to open your store.',
          identityVerified,
          profile: null,
          vendor: null,
          lifecycleStatus: 'NONE',
          canSell: false,
        };
      }
    } catch (linkErr) {
      console.warn('[resolveAuthenticatedIdentity] vendor phone link skipped', (linkErr as any)?.code || linkErr);
    }
  }

  if (conflict) {
    await audit(uid, 'auth_identity_conflict_blocked', 'user', uid, {
      email: email || null,
      phoneMasked: phone10 ? `******${phone10.slice(-4)}` : null,
      conflictRole: conflict.conflictRole,
      portalIntent,
    }).catch(() => undefined);
    return {
      status: 'conflict',
      conflictRole: conflict.conflictRole,
      reason: conflict.reason,
      message: conflict.message,
      identityVerified,
      profile: null,
      vendor: null,
      lifecycleStatus: 'NONE',
      canSell: false,
    };
  }

  // Also check if an existing vendors/{uid} or vendors where ownerUid == uid already exists for this UID
  const existingOwnedVendor = await findOwnedVendorDoc(uid);

  // 3. Allowlisted Admin provisioning
  if (isAllowlistedAdmin) {
    const defaultName = email === 'tagoresubhash2001@gmail.com' ? 'Subhash Tagore' : 'BioCart Administrator';
    const adminProfile = {
      uid,
      email,
      name: authUser.displayName || defaultName,
      role: 'super_admin',
      status: 'active',
      photoURL: authUser.photoURL || '',
      createdAt: authUser.metadata.creationTime || now,
      updatedAt: now,
      lastLoginAt: now,
    };
    await userRef.set(adminProfile, { merge: true });
    await syncCustomClaims(uid, { role: 'super_admin', vendorApproved: false });
    return {
      status: 'ok',
      created: true,
      identityVerified: true,
      profile: adminProfile,
      vendor: null,
      lifecycleStatus: 'NONE',
      canSell: false,
    };
  }

  // 4. Admin Portal Login by non-admin: NEVER auto-create an admin or customer silently on admin portal!
  if (portalIntent === 'admin') {
    await audit(uid, 'admin_portal_unauthorized_signin', 'user', uid, { email: email || null }).catch(() => undefined);
    return {
      status: 'unauthorized_admin',
      message: 'This account does not have BioCart Administrator privileges.',
      identityVerified,
      profile: null,
      vendor: null,
      lifecycleStatus: 'NONE',
      canSell: false,
    };
  }

  // 5. Vendor Portal Registration / Existing Vendor Doc Recovery
  if (portalIntent === 'vendor' || existingOwnedVendor) {
    const name =
      cleanStr(request.data?.name, 120) ||
      cleanStr(existingOwnedVendor?.data()?.ownerName, 120) ||
      (authUser.displayName && authUser.displayName.trim().length >= 2
        ? authUser.displayName.trim()
        : (email ? email.split('@')[0] : 'BioCart Vendor'));

    const vendorProfile = {
      uid,
      email,
      name,
      role: 'vendor',
      status: 'active',
      vendorId: existingOwnedVendor ? existingOwnedVendor.id : uid,
      ...(e164Phone ? { phoneNumber: e164Phone, phone: phone10 || e164Phone } : {}),
      ...(authUser.photoURL ? { photoURL: authUser.photoURL } : {}),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    const vendorDocPayload = existingOwnedVendor
      ? { id: existingOwnedVendor.id, ...existingOwnedVendor.data() }
      : {
          id: uid,
          ownerUid: uid,
          storeName: cleanStr(request.data?.firmName, 120) || '',
          businessName: cleanStr(request.data?.firmName, 120) || '',
          ownerName: name,
          email,
          phone: phone10 || '',
          status: 'registered',
          onboardingStatus: 'REGISTERED',
          approvalStatus: 'REGISTERED',
          onboardingSource: cleanStr(request.data?.source, 24) || 'web',
          createdAt: now,
          updatedAt: now,
        };

    const batch = db().batch();
    batch.set(userRef, vendorProfile, { merge: true });
    if (!existingOwnedVendor) {
      batch.set(db().collection('vendors').doc(uid), vendorDocPayload, { merge: true });
    }
    await batch.commit();

    const lifecycleStatus = resolveVendorLifecycle(vendorDocPayload);
    await syncCustomClaims(uid, { role: 'vendor', vendorApproved: lifecycleStatus === 'APPROVED' });
    await audit(uid, 'vendor_identity_registered', 'vendor', vendorDocPayload.id, {
      email: email || null,
      hasPhone: Boolean(e164Phone),
    }).catch(() => undefined);

    return {
      status: 'ok',
      created: true,
      identityVerified,
      profile: vendorProfile,
      vendor: vendorDocPayload,
      lifecycleStatus,
      canSell: lifecycleStatus === 'APPROVED',
    };
  }

  // 6. Standard Customer Registration
  let customerId: string | undefined;
  try {
    customerId = await allocateCustomerIdTx();
  } catch (e) {
    console.warn('[authIdentity] customerId allocation deferred', e);
  }
  const customerName =
    cleanStr(request.data?.name, 120) ||
    (authUser.displayName && authUser.displayName.trim().length >= 2
      ? authUser.displayName.trim()
      : (email ? email.split('@')[0] : 'BioCart Customer'));

  const customerProfile: Record<string, any> = {
    uid,
    email,
    name: customerName,
    role: 'customer',
    status: 'active',
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };
  if (customerId) customerProfile.customerId = customerId;
  if (e164Phone) {
    customerProfile.phoneNumber = e164Phone;
    customerProfile.phone = phone10 || e164Phone;
  }
  if (authUser.photoURL) customerProfile.photoURL = authUser.photoURL;

  await userRef.set(customerProfile, { merge: true });
  await syncCustomClaims(uid, { role: 'customer', vendorApproved: false });

  return {
    status: 'ok',
    created: true,
    identityVerified,
    profile: customerProfile,
    vendor: null,
    lifecycleStatus: 'NONE',
    canSell: false,
  };
});
