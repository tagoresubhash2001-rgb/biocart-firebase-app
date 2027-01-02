import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import {
  Smartphone,
  Download,
  CheckCircle2,
  ArrowUpCircle,
  Calendar,
  Upload,
  ShieldCheck,
  Power,
  AlertTriangle,
} from 'lucide-react';
import { db, functions, storage } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { useStaffAccess } from '../../contexts/StaffAccessContext';
import { BioCartLoader } from '../ui/BioCartLoader';
import { VendorAppRelease } from '../vendor/VendorAppDownload';

const OFFICIAL_RELEASE_CERT_SHA256 = 'dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1';
const LAST_DOWNLOADED_KEY = 'biocart_admin_apk_downloaded_code';

export interface AdminAppRelease extends VendorAppRelease {
  appType?: 'admin';
  sourceCommit?: string;
}

const formatDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/**
 * Admin APK download & release management screen (Admin navigation → Admin APK).
 * - Admins and permitted staff can download the latest signed BioCart Admin Android app.
 * - Only verified administrators (non-staff) can upload, publish, or toggle releases.
 */
export const AdminApkDownload: React.FC = () => {
  const { addToast } = useApp();
  const { isStaff } = useStaffAccess();

  const [releases, setReleases] = useState<AdminAppRelease[]>([]);
  const [current, setCurrent] = useState<AdminAppRelease | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [downloadedCode, setDownloadedCode] = useState<number>(() => {
    try { return Number(localStorage.getItem(LAST_DOWNLOADED_KEY) || 0); } catch { return 0; }
  });

  // Upload/publish form state (admin only)
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [versionName, setVersionName] = useState('1.0.0');
  const [versionCode, setVersionCode] = useState('1');
  const [minSupportedVersionCode, setMinSupportedVersionCode] = useState('1');
  const [minAndroidVersion, setMinAndroidVersion] = useState('Android 7.0 (API 24)');
  const [sourceCommit, setSourceCommit] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [activateNow, setActivateNow] = useState(true);
  const [certSha256, setCertSha256] = useState(OFFICIAL_RELEASE_CERT_SHA256);
  const [apkSha256, setApkSha256] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const highestCode = releases.reduce((m, r) => Math.max(m, Number(r.versionCode) || 0), 0);

  useEffect(() => {
    if (isStaff) {
      // Staff may read only the active manifest (not inactive release history), matching firestore.rules.
      return onSnapshot(
        doc(db, 'app_releases', 'admin_android_current'),
        (snap) => {
          const data = snap.exists() ? (snap.data() as AdminAppRelease) : null;
          setCurrent(data && data.active !== false ? { ...data, id: data.id || snap.id } : null);
          setReleases([]);
          setError('');
          setLoading(false);
        },
        (err) => {
          setError(err?.message || 'Could not load Admin APK release.');
          setLoading(false);
        }
      );
    }
    return onSnapshot(
      collection(db, 'app_releases'),
      (snap) => {
        let cur: AdminAppRelease | null = null;
        const rows: AdminAppRelease[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as AdminAppRelease;
          if (d.id === 'admin_android_current') {
            cur = data.active !== false ? { ...data, id: data.id || d.id } : null;
          } else if (data.appType === 'admin' || data.packageName === 'in.biocart.admin') {
            rows.push({ ...data, id: d.id });
          }
        });
        rows.sort((a, b) => (Number(b.versionCode) || 0) - (Number(a.versionCode) || 0));
        setCurrent(cur);
        setReleases(rows);
        setError('');
        setLoading(false);
      },
      (err) => {
        setError(err?.message || 'Could not load Admin APK releases.');
        setLoading(false);
      }
    );
  }, [isStaff]);

  const download = async () => {
    if (!current || starting) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      addToast('You are offline. Connect to the internet and try again.', 'warning');
      return;
    }
    setStarting(true);
    try {
      let url = current.apkDownloadUrl;
      if (current.apkStoragePath) {
        url = await getDownloadURL(storageRef(storage, current.apkStoragePath)).catch(() => url);
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = `biocart-admin-${current.versionName}.apk`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      try { localStorage.setItem(LAST_DOWNLOADED_KEY, String(current.versionCode)); } catch { /* ignore */ }
      setDownloadedCode(current.versionCode);
      addToast('Download started. Open the file on your Android phone to install.', 'success');
    } catch {
      addToast('The download could not start. Please try again.', 'warning');
    } finally {
      setStarting(false);
    }
  };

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
    const fromName = /(\d+\.\d+\.\d+)(?:[^0-9]*code[-_ ]?(\d+))?/i.exec(file.name);
    if (fromName) {
      setVersionName(fromName[1]);
      if (fromName[2]) setVersionCode(fromName[2]);
    }
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      setApkSha256(hex);
    } catch {
      setApkSha256('');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apkFile) {
      addToast('Please select a signed Admin APK file to upload.', 'warning');
      return;
    }
    const vCode = Number(versionCode);
    const minCode = Number(minSupportedVersionCode);
    if (!Number.isInteger(vCode) || vCode < 1 || vCode <= highestCode) {
      addToast(`Version code must be a positive integer higher than ${highestCode}.`, 'error');
      return;
    }
    if (!/^\d+\.\d+\.\d+$/.test(versionName.trim())) {
      addToast('Version name must look like 1.0.0.', 'warning');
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

    const releaseId = `admin_android_v${vCode}_${versionName.trim().replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const storagePath = `app_releases/admin-android/${releaseId}/biocart-admin-${versionName.trim()}.apk`;

    setUploading(true);
    setUploadProgress(0);
    try {
      const ref = storageRef(storage, storagePath);
      const task = uploadBytesResumable(ref, apkFile, {
        contentType: 'application/vnd.android.package-archive',
        customMetadata: {
          packageName: 'in.biocart.admin',
          versionName: versionName.trim(),
          versionCode: String(vCode),
        },
      });
      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (snap) => setUploadProgress(snap.totalBytes > 0 ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0),
          reject,
          () => resolve()
        );
      });
      const apkDownloadUrl = await getDownloadURL(ref);
      await httpsCallable<any, any>(functions, 'publishVendorAppRelease')({
        appType: 'admin',
        releaseId,
        versionName: versionName.trim(),
        versionCode: vCode,
        minSupportedVersionCode: minCode,
        minAndroidVersion: minAndroidVersion.trim(),
        minSdk: 24,
        releaseNotes: releaseNotes.trim(),
        sourceCommit: sourceCommit.trim() || undefined,
        mandatory,
        activate: activateNow,
        apkStoragePath: storagePath,
        apkDownloadUrl,
        apkSizeBytes: apkFile.size,
        apkSha256: apkSha256 || undefined,
        certSha256: certSha256.trim(),
      });
      addToast(`Published Admin APK v${versionName.trim()} (Code ${vCode})!`, 'success');
      setApkFile(null);
      setApkSha256('');
      setReleaseNotes('');
      setSourceCommit('');
      setUploadProgress(0);
    } catch (err: any) {
      addToast(err?.message || 'Failed to publish Admin APK release.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const toggleRelease = async (rel: AdminAppRelease) => {
    setTogglingId(rel.id);
    try {
      await httpsCallable<any, any>(functions, 'toggleVendorAppRelease')({
        releaseId: rel.id,
        active: !rel.active,
        setAsCurrent: !rel.active,
      });
      addToast(`Admin APK v${rel.versionName} ${!rel.active ? 'activated' : 'disabled'}.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to update release.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Checking the latest BioCart Admin app…" size="md" />
      </div>
    );
  }

  const upToDate = !!current && downloadedCode >= current.versionCode;

  return (
    <div className="space-y-6 max-w-4xl mx-auto" data-testid="admin-apk-page">
      {/* Download Card */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 md:p-8 shadow-sm space-y-5 text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#310A31] text-[#F4ECD6] flex items-center justify-center mx-auto shadow-md">
          <Smartphone className="w-7 h-7" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">BioCart Admin App (APK)</h1>
          <p className="text-xs text-slate-600 mt-1">
            Mobile Admin Console for owners, administrators, and staff — enforcing the exact same roles and permissions as the website.
          </p>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
          </div>
        )}

        {!current ? (
          <p className="text-sm text-slate-600 bg-slate-50 border border-dashed border-slate-200 rounded-xl py-4 px-5">
            No Admin APK release has been published yet.
            {!isStaff ? ' Upload a signed Admin APK below to publish the first release.' : ' Ask the BioCart owner to publish the Admin APK.'}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-700 font-semibold">
                <Calendar className="w-4 h-4 text-slate-500" /> Latest: v{current.versionName} (Code {current.versionCode}) · {formatDate(current.publishedAt)}
              </span>
              {upToDate ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Up to date
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                  <ArrowUpCircle className="w-3.5 h-3.5" /> {downloadedCode > 0 ? 'Update available' : 'Ready to download'}
                </span>
              )}
            </div>
            {current.sourceCommit && (
              <p className="text-[11px] font-mono text-slate-500">Source revision: {current.sourceCommit}</p>
            )}
            <button
              type="button"
              onClick={download}
              disabled={starting}
              className="w-full sm:w-auto px-8 py-3 bg-[#310A31] hover:bg-[#5A1F5A] disabled:opacity-60 text-[#F4ECD6] font-bold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-5 h-5" />
              {starting ? 'Starting download…' : 'Download Admin APK'}
            </button>
          </>
        )}
      </div>

      {/* Admin-only Release Management */}
      {!isStaff && (
        <form onSubmit={handlePublish} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Upload className="w-5 h-5 text-emerald-700" />
            <div>
              <h2 className="font-bold text-slate-900 text-base">Publish New Admin APK Release</h2>
              <p className="text-[11px] text-slate-500">Package: <span className="font-mono">in.biocart.admin</span> · Stored separately from Vendor APK</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Signed APK File (.apk)</label>
              <input type="file" accept=".apk" onChange={handleFileChange} className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-50 file:text-emerald-800 hover:file:bg-emerald-100" />
              {apkSha256 && <p className="text-[10px] font-mono text-slate-500 mt-1 break-all">SHA-256: {apkSha256}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Version Name</label>
              <input value={versionName} onChange={(e) => setVersionName(e.target.value)} placeholder="1.0.0" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Version Code (&gt; {highestCode})</label>
              <input type="number" min={highestCode + 1} value={versionCode} onChange={(e) => setVersionCode(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Min Supported Code</label>
              <input type="number" min={1} value={minSupportedVersionCode} onChange={(e) => setMinSupportedVersionCode(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Min Android Version</label>
              <input value={minAndroidVersion} onChange={(e) => setMinAndroidVersion(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Source Commit (optional)</label>
              <input value={sourceCommit} onChange={(e) => setSourceCommit(e.target.value)} placeholder="e.g. b51c917" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Cert SHA-256</label>
              <input value={certSha256} onChange={(e) => setCertSha256(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-[11px] font-mono" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Release Notes</label>
              <textarea value={releaseNotes} onChange={(e) => setReleaseNotes(e.target.value)} rows={3} placeholder="What changed in this Admin APK release…" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={activateNow} onChange={(e) => setActivateNow(e.target.checked)} className="accent-emerald-700" />
              Activate immediately
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={mandatory} onChange={(e) => setMandatory(e.target.checked)} className="accent-emerald-700" />
              Mandatory update
            </label>
          </div>

          {uploading && (
            <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
              <div className="bg-emerald-600 h-2 transition-all" style={{ width: `${uploadProgress}%` }} />
            </div>
          )}

          <button
            type="submit"
            disabled={uploading || !apkFile}
            className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            {uploading ? `Uploading ${uploadProgress}%…` : 'Publish Admin APK'}
          </button>
        </form>
      )}

      {/* Release History */}
      {!isStaff && releases.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h2 className="font-bold text-slate-900 text-base">Admin APK Release History</h2>
          <div className="divide-y divide-slate-100">
            {releases.map((rel) => (
              <div key={rel.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-slate-900">
                    v{rel.versionName} (Code {rel.versionCode})
                    {current?.id === rel.id && <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px]">Current</span>}
                  </p>
                  <p className="text-slate-500 mt-0.5">{rel.releaseNotes}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleRelease(rel)}
                  disabled={togglingId === rel.id}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
                >
                  <Power className="w-3.5 h-3.5" /> {rel.active ? 'Disable' : 'Activate'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminApkDownload;
