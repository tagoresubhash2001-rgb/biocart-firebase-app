import React, { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import {
  Smartphone,
  Upload,
  CheckCircle2,
  Power,
  AlertTriangle,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { db, functions, storage } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { BioCartLoader } from '../ui/BioCartLoader';
import { VendorAppRelease } from '../vendor/VendorAppDownload';

const OFFICIAL_RELEASE_CERT_SHA256 = 'dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1';

export const AdminAppReleases: React.FC = () => {
  const { addToast } = useApp();
  const [releases, setReleases] = useState<VendorAppRelease[]>([]);
  const [currentReleaseId, setCurrentReleaseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [apkFile, setApkFile] = useState<File | null>(null);
  const [versionName, setVersionName] = useState('1.0.0');
  const [versionCode, setVersionCode] = useState('1');
  const [minSupportedVersionCode, setMinSupportedVersionCode] = useState('1');
  const [minAndroidVersion, setMinAndroidVersion] = useState('Android 7.0 (API 24)');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [activateNow, setActivateNow] = useState(true);
  const [certSha256, setCertSha256] = useState(OFFICIAL_RELEASE_CERT_SHA256);
  const [apkSha256, setApkSha256] = useState('');

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [versionTouched, setVersionTouched] = useState(false);

  // Highest version code already published. A new APK must use a higher code, so an
  // upload can never overwrite an older release (this happened on 21 Dec 2026).
  const highestCode = releases.reduce((m, r) => Math.max(m, Number(r.versionCode) || 0), 0);
  const highestName = releases.find((r) => (Number(r.versionCode) || 0) === highestCode)?.versionName || '';

  useEffect(() => {
    if (versionTouched || !highestCode) return;
    setVersionCode(String(highestCode + 1));
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(highestName));
    if (m) setVersionName(`${m[1]}.${m[2]}.${Number(m[3]) + 1}`);
  }, [highestCode, highestName, versionTouched]);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'app_releases'),
      (snap) => {
        let currentId: string | null = null;
        const rows: VendorAppRelease[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as VendorAppRelease;
          if (d.id === 'vendor_android_current') {
            currentId = data.active !== false ? data.id : null;
          } else if (
            d.id !== 'admin_android_current' &&
            d.id !== 'customer_android_current' &&
            (data as any).appType !== 'admin' &&
            (data as any).appType !== 'customer' &&
            data.packageName !== 'in.biocart.admin' &&
            data.packageName !== 'in.biocart.customer'
          ) {
            rows.push({ ...data, id: d.id });
          }
        });
        rows.sort((a, b) => (Number(b.versionCode) || 0) - (Number(a.versionCode) || 0));
        setCurrentReleaseId(currentId);
        setReleases(rows);
        setLoading(false);
      },
      (err) => {
        addToast(err?.message || 'Failed to subscribe to app_releases.', 'warning');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [addToast]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      addToast('Select a signed Android .apk file.', 'warning');
      return;
    }
    if (file.size < 100_000 || file.size > 100 * 1024 * 1024) {
      addToast('APK file size must be between 100 KB and 100 MB.', 'warning');
      return;
    }
    setApkFile(file);
    // Our release files are named like biocart-vendor-1.0.3-code4.apk: fill the version from the name.
    const fromName = /(\d+\.\d+\.\d+)(?:[^0-9]*code[-_ ]?(\d+))?/i.exec(file.name);
    if (fromName) {
      setVersionName(fromName[1]);
      if (fromName[2]) setVersionCode(fromName[2]);
      setVersionTouched(true);
    }
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      setApkSha256(hex);
    } catch {
      setApkSha256('');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apkFile) {
      addToast('Please select a signed APK file to upload.', 'warning');
      return;
    }
    const vCode = Number(versionCode);
    const minCode = Number(minSupportedVersionCode);
    if (!Number.isInteger(vCode) || vCode < 1) {
      addToast('Version code must be a positive integer.', 'warning');
      return;
    }
    if (vCode <= highestCode) {
      addToast(`Version code must be higher than ${highestCode} (already published). For this APK use ${highestCode + 1}.`, 'error');
      return;
    }
    if (!/^\d+\.\d+\.\d+$/.test(versionName.trim())) {
      addToast('Version name must look like 1.0.3.', 'warning');
      return;
    }
    if (!Number.isInteger(minCode) || minCode < 1 || minCode > vCode) {
      addToast('Minimum supported version code must be between 1 and Version Code.', 'warning');
      return;
    }
    if (releaseNotes.trim().length < 5) {
      addToast('Please enter release notes (at least 5 characters).', 'warning');
      return;
    }

    const releaseId = `android_v${vCode}_${versionName.trim().replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const storagePath = `app_releases/vendor-android/${releaseId}/biocart-vendor-${versionName.trim()}.apk`;

    setUploading(true);
    setUploadProgress(0);

    try {
      const ref = storageRef(storage, storagePath);
      const task = uploadBytesResumable(ref, apkFile, {
        contentType: 'application/vnd.android.package-archive',
        customMetadata: {
          packageName: 'in.biocart.vendor',
          versionName: versionName.trim(),
          versionCode: String(vCode),
        },
      });

      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (snap) => {
            const pct = snap.totalBytes > 0 ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
            setUploadProgress(pct);
          },
          (err) => reject(err),
          () => resolve()
        );
      });

      const apkDownloadUrl = await getDownloadURL(ref);
      const fn = httpsCallable<any, any>(functions, 'publishVendorAppRelease');
      await fn({
        releaseId,
        versionName: versionName.trim(),
        versionCode: vCode,
        minSupportedVersionCode: minCode,
        minAndroidVersion: minAndroidVersion.trim(),
        minSdk: 24,
        releaseNotes: releaseNotes.trim(),
        mandatory,
        activate: activateNow,
        apkStoragePath: storagePath,
        apkDownloadUrl,
        apkSizeBytes: apkFile.size,
        apkSha256: apkSha256 || undefined,
        certSha256: certSha256.trim(),
      });

      addToast(`Published Vendor APK v${versionName.trim()} (Code ${vCode})!`, 'success');
      setApkFile(null);
      setApkSha256('');
      setReleaseNotes('');
      setUploadProgress(0);
    } catch (err: any) {
      console.error('Publish APK release failed:', err);
      addToast(err?.message || 'Failed to publish APK release.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggle = async (rel: VendorAppRelease, patch: { active?: boolean; mandatory?: boolean; setAsCurrent?: boolean }) => {
    setTogglingId(rel.id);
    try {
      const fn = httpsCallable<any, any>(functions, 'toggleVendorAppRelease');
      await fn({ releaseId: rel.id, ...patch });
      addToast(`Updated release v${rel.versionName}`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to update release.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Loading Vendor App releases..." size="md" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
          <Smartphone className="w-6 h-6 text-emerald-600" />
          Vendor Android App Releases (`in.biocart.vendor`)
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Upload signed BioCart release APKs, publish release notes, and manage mandatory/optional updates for the Vendor Android app.
        </p>
      </div>

      {/* Upload & Publish New Release */}
      <form onSubmit={handlePublish} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Upload className="w-4 h-4 text-emerald-600" />
          Publish New Signed APK Release
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Version Name *</label>
            <input
              type="text"
              required
              value={versionName}
              onChange={(e) => { setVersionName(e.target.value); setVersionTouched(true); }}
              placeholder="e.g. 1.0.1"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Version Code *</label>
            <input
              type="number"
              min={1}
              required
              value={versionCode}
              onChange={(e) => { setVersionCode(e.target.value); setVersionTouched(true); }}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
            {highestCode > 0 && (
              <p className="mt-1 text-[11px] text-slate-500">Must be higher than {highestCode} (latest published).</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Min Supported Version Code *</label>
            <input
              type="number"
              min={1}
              required
              value={minSupportedVersionCode}
              onChange={(e) => setMinSupportedVersionCode(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Minimum Supported Android OS</label>
            <input
              type="text"
              value={minAndroidVersion}
              onChange={(e) => setMinAndroidVersion(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Signer Certificate SHA-256</label>
            <input
              type="text"
              value={certSha256}
              onChange={(e) => setCertSha256(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Release Notes / What's New *</label>
          <textarea
            rows={3}
            required
            value={releaseNotes}
            onChange={(e) => setReleaseNotes(e.target.value)}
            placeholder="Describe bug fixes, new catalog/order/shipping features, and stability improvements..."
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
          />
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-2">
          <div className="flex flex-wrap items-center gap-4">
            <label className="cursor-pointer px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 inline-flex items-center gap-2">
              <Upload className="w-3.5 h-3.5" />
              <span>{apkFile ? `${apkFile.name} (${(apkFile.size / (1024 * 1024)).toFixed(2)} MB)` : 'Choose Signed .apk File'}</span>
              <input type="file" accept=".apk,application/vnd.android.package-archive" onChange={handleFileChange} className="hidden" />
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={mandatory} onChange={(e) => setMandatory(e.target.checked)} className="rounded" />
              <span>Mandatory Update</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={activateNow} onChange={(e) => setActivateNow(e.target.checked)} className="rounded" />
              <span>Set Live Immediately</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={uploading || !apkFile}
            className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            {uploading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {uploading ? `Uploading APK ${uploadProgress}%...` : 'Upload & Publish APK Release'}
          </button>
        </div>

        {uploading && (
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${uploadProgress}%` }} />
          </div>
        )}
      </form>

      {/* Published Releases Table */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
        <h2 className="text-base font-bold text-slate-900">Published Releases History</h2>
        {releases.length === 0 ? (
          <p className="text-xs text-slate-500">No releases published yet.</p>
        ) : (
          <div className="space-y-3">
            {releases.map((rel) => {
              const isLive = currentReleaseId === rel.id && rel.active;
              return (
                <div key={rel.id} className="p-4 rounded-xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">v{rel.versionName}</span>
                      <span className="text-xs font-mono text-slate-500">Code {rel.versionCode}</span>
                      {isLive && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> LIVE IN VENDOR CONSOLE
                        </span>
                      )}
                      {rel.mandatory && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> MANDATORY
                        </span>
                      )}
                      {!rel.active && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                          DEACTIVATED
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 whitespace-pre-line">{rel.releaseNotes}</p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {(rel.apkSizeBytes / (1024 * 1024)).toFixed(2)} MB • Min Code {rel.minSupportedVersionCode || 1} • {rel.minAndroidVersion}
                    </p>
                    {rel.apkSha256 && (
                      <p className="text-[10px] font-mono text-slate-400 break-all">
                        APK SHA-256: {rel.apkSha256}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={rel.apkDownloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" /> APK
                    </a>
                    <button
                      disabled={togglingId === rel.id}
                      onClick={() => handleToggle(rel, { mandatory: !rel.mandatory })}
                      className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      {rel.mandatory ? 'Make Optional' : 'Make Mandatory'}
                    </button>
                    {!isLive && (
                      <button
                        disabled={togglingId === rel.id}
                        onClick={() => handleToggle(rel, { active: true, setAsCurrent: true })}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                      >
                        {currentReleaseId ? `Rollback / Set v${rel.versionName} Live` : 'Set as Live'}
                      </button>
                    )}
                    <button
                      disabled={togglingId === rel.id}
                      onClick={() => handleToggle(rel, { active: !rel.active })}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Power className="w-3 h-3" />
                      {rel.active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminAppReleases;
