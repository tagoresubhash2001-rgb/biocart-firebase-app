import { createHash } from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getStorage } from 'firebase-admin/storage';
import { db, REGION, requireAdmin, nowIso, audit } from './core';

const DEFAULT_CERT_SHA256 = 'dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1';

type AppTrack = 'vendor' | 'admin' | 'customer';

function resolveTrack(raw: unknown) {
  const track: AppTrack = raw === 'admin' ? 'admin' : raw === 'customer' ? 'customer' : 'vendor';
  if (track === 'admin') {
    return {
      track,
      packageName: 'in.biocart.admin',
      currentDocId: 'admin_android_current',
      storagePrefix: 'app_releases/admin-android/',
      idPrefix: 'admin_android_v',
      auditPublish: 'admin_app_release_published',
      auditUpdate: 'admin_app_release_updated',
    };
  }
  if (track === 'customer') {
    return {
      track,
      packageName: 'in.biocart.customer',
      currentDocId: 'customer_android_current',
      storagePrefix: 'app_releases/customer-android/',
      idPrefix: 'customer_android_v',
      auditPublish: 'customer_app_release_published',
      auditUpdate: 'customer_app_release_updated',
    };
  }
  return {
    track,
    packageName: 'in.biocart.vendor',
    currentDocId: 'vendor_android_current',
    storagePrefix: 'app_releases/vendor-android/',
    idPrefix: 'android_v',
    auditPublish: 'vendor_app_release_published',
    auditUpdate: 'vendor_app_release_updated',
  };
}

function cleanSha256(val: unknown, fallback = DEFAULT_CERT_SHA256, label = 'Certificate SHA-256 fingerprint'): string {
  const cleaned = String(val || '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  if (!cleaned) return fallback;
  if (cleaned.length !== 64) {
    throw new HttpsError('invalid-argument', `${label} must be 64 hex characters.`);
  }
  return cleaned;
}

async function computeStorageFileSha256(file: any): Promise<string> {
  if (typeof file?.createReadStream === 'function') {
    return await new Promise<string>((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = file.createReadStream();
      stream.on('data', (chunk: Buffer) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }
  if (typeof file?.download === 'function') {
    const [buf] = await file.download();
    return createHash('sha256').update(buf).digest('hex');
  }
  return '';
}

export const publishVendorAppRelease = onCall({ region: REGION }, async (request) => {
  const caller = await requireAdmin(request.auth);
  const d = request.data || {};
  const metaTrack = resolveTrack(d.appType);

  const versionName = String(d.versionName || '').trim();
  const versionCode = Number(d.versionCode);
  const minSupportedVersionCode = Number(d.minSupportedVersionCode ?? 1);
  const minAndroidVersion = String(d.minAndroidVersion || 'Android 7.0 (API 24)').trim().slice(0, 80);
  const minSdk = Number(d.minSdk ?? 24);
  const releaseNotes = String(d.releaseNotes || '').trim().slice(0, 4000);
  const mandatory = d.mandatory === true;
  const activate = d.activate !== false;
  const apkStoragePath = String(d.apkStoragePath || '').trim();
  const apkDownloadUrl = String(d.apkDownloadUrl || '').trim();
  const apkSizeBytes = Number(d.apkSizeBytes || 0);
  const certSha256 = cleanSha256(d.certSha256);
  const providedApkSha256 = cleanSha256(d.apkSha256, '', 'APK SHA-256 checksum');
  const releaseId = String(d.releaseId || `${metaTrack.idPrefix}${versionCode}_${versionName.replace(/[^a-zA-Z0-9._-]/g, '_')}`).slice(0, 80);

  if (!/^\d+\.\d+\.\d+([.-][A-Za-z0-9]+)?$/.test(versionName)) {
    throw new HttpsError('invalid-argument', 'Version name must look like 1.0.0.');
  }
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 1_000_000) {
    throw new HttpsError('invalid-argument', 'Version code must be a positive integer.');
  }
  if (!Number.isInteger(minSupportedVersionCode) || minSupportedVersionCode < 1 || minSupportedVersionCode > versionCode) {
    throw new HttpsError('invalid-argument', 'Minimum supported version code cannot exceed the release version code.');
  }
  if (!Number.isInteger(minSdk) || minSdk < 21 || minSdk > 36) {
    throw new HttpsError('invalid-argument', 'Minimum SDK must be between 21 and 36.');
  }
  if (!releaseNotes || releaseNotes.length < 5) {
    throw new HttpsError('invalid-argument', 'Please provide release notes (at least 5 characters).');
  }
  if (!apkStoragePath.startsWith(metaTrack.storagePrefix) || !apkStoragePath.toLowerCase().endsWith('.apk')) {
    throw new HttpsError('invalid-argument', `APK must be uploaded under ${metaTrack.storagePrefix} with a .apk extension.`);
  }
  if (!/^https:\/\/firebasestorage\.googleapis\.com\//.test(apkDownloadUrl) && !/^https:\/\/storage\.googleapis\.com\//.test(apkDownloadUrl)) {
    throw new HttpsError('invalid-argument', 'A valid Firebase Storage HTTPS download URL is required.');
  }
  if (!Number.isFinite(apkSizeBytes) || apkSizeBytes < 100_000 || apkSizeBytes > 100 * 1024 * 1024) {
    throw new HttpsError('invalid-argument', 'APK size must be between 100 KB and 100 MB.');
  }

  // Verify asset exists in Cloud Storage and matches expected bounds (defense-in-depth).
  const file = getStorage().bucket('bio-cart.firebasestorage.app').file(apkStoragePath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new HttpsError('failed-precondition', 'Uploaded APK object was not found in Firebase Storage.');
  }
  const [meta] = await file.getMetadata();
  const actualSize = Number(meta?.size || apkSizeBytes);
  const computedApkSha256 = await computeStorageFileSha256(file);
  if (providedApkSha256 && computedApkSha256 && providedApkSha256 !== computedApkSha256) {
    throw new HttpsError('invalid-argument', 'Uploaded APK SHA-256 checksum does not match the stored file.');
  }
  const apkSha256 = computedApkSha256 || providedApkSha256;

  // A release may only move forward within its own track (vendor vs admin vs customer).
  const others = await db().collection('app_releases').get();
  const clash = others.docs.find((doc) => {
    if (doc.id === 'vendor_android_current' || doc.id === 'admin_android_current' || doc.id === 'customer_android_current') return false;
    const r = doc.data();
    const docTrack: AppTrack =
      r.appType === 'admin' || r.packageName === 'in.biocart.admin'
        ? 'admin'
        : r.appType === 'customer' || r.packageName === 'in.biocart.customer'
        ? 'customer'
        : 'vendor';
    if (docTrack !== metaTrack.track) return false;
    if (doc.id === releaseId && r.apkSha256 === apkSha256) return false;
    return Number(r.versionCode) >= versionCode;
  });
  if (clash) {
    throw new HttpsError('failed-precondition', `Version code ${versionCode} is not higher than the published release ${clash.data().versionName} (code ${clash.data().versionCode}). Use a higher version code.`);
  }

  const ts = nowIso();
  const manifest = {
    id: releaseId,
    appType: metaTrack.track,
    platform: 'android',
    packageName: metaTrack.packageName,
    versionName,
    versionCode,
    minSupportedVersionCode,
    minAndroidVersion,
    minSdk,
    mandatory,
    active: activate,
    releaseNotes,
    apkStoragePath,
    apkDownloadUrl,
    apkSizeBytes: actualSize > 0 ? actualSize : apkSizeBytes,
    apkSha256,
    certSha256,
    ...(typeof d.sourceCommit === 'string' && d.sourceCommit.trim() ? { sourceCommit: d.sourceCommit.trim().slice(0, 64) } : {}),
    publishedAt: ts,
    publishedBy: caller.uid,
    updatedAt: ts,
  };

  await db().runTransaction(async (t) => {
    t.set(db().collection('app_releases').doc(releaseId), manifest, { merge: true });
    if (activate) {
      t.set(db().collection('app_releases').doc(metaTrack.currentDocId), manifest);
    }
  });

  await audit(caller.uid, metaTrack.auditPublish, 'app_release', releaseId, {
    appType: metaTrack.track,
    versionName,
    versionCode,
    mandatory,
    active: activate,
    apkStoragePath,
  });

  return { success: true, release: manifest };
});

export const toggleVendorAppRelease = onCall({ region: REGION }, async (request) => {
  const caller = await requireAdmin(request.auth);
  const d = request.data || {};
  const releaseId = String(d.releaseId || '').trim();
  if (!releaseId || releaseId === 'vendor_android_current' || releaseId === 'admin_android_current' || releaseId === 'customer_android_current') {
    throw new HttpsError('invalid-argument', 'Valid releaseId is required.');
  }

  const releaseRef = db().collection('app_releases').doc(releaseId);

  const updated = await db().runTransaction(async (t) => {
    const snap = await t.get(releaseRef);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Release manifest not found.');
    }
    const existing = snap.data()!;
    const metaTrack = resolveTrack(
      existing.appType ||
      (existing.packageName === 'in.biocart.admin'
        ? 'admin'
        : existing.packageName === 'in.biocart.customer'
        ? 'customer'
        : 'vendor')
    );
    const currentRef = db().collection('app_releases').doc(metaTrack.currentDocId);
    const currentSnap = await t.get(currentRef);
    const ts = nowIso();

    const nextActive = typeof d.active === 'boolean' ? d.active : existing.active;
    const nextMandatory = typeof d.mandatory === 'boolean' ? d.mandatory : existing.mandatory;
    const nextNotes = typeof d.releaseNotes === 'string' && d.releaseNotes.trim().length >= 5
      ? d.releaseNotes.trim().slice(0, 4000)
      : existing.releaseNotes;
    const setAsCurrent = d.setAsCurrent === true || (nextActive && !currentSnap.exists);

    const nextManifest = {
      ...existing,
      active: nextActive,
      mandatory: nextMandatory,
      releaseNotes: nextNotes,
      updatedAt: ts,
      updatedBy: caller.uid,
    };

    t.set(releaseRef, nextManifest, { merge: true });
    if (setAsCurrent && nextActive) {
      t.set(currentRef, nextManifest);
    } else if (currentSnap.exists && currentSnap.data()?.id === releaseId) {
      if (nextActive) {
        t.set(currentRef, nextManifest);
      } else {
        t.set(currentRef, { ...currentSnap.data(), active: false, updatedAt: ts }, { merge: true });
      }
    }
    return { manifest: nextManifest, metaTrack };
  });

  await audit(caller.uid, updated.metaTrack.auditUpdate, 'app_release', releaseId, {
    appType: updated.metaTrack.track,
    active: updated.manifest.active,
    mandatory: updated.manifest.mandatory,
    setAsCurrent: d.setAsCurrent === true,
  });

  return { success: true, release: updated.manifest };
});
