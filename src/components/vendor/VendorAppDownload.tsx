import React, { useEffect, useState, useCallback } from 'react';
import { doc, getDoc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef } from 'firebase/storage';
import {
  Smartphone,
  Download,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  HardDrive,
  FileText,
  Info,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { db, storage } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { BioCartLogo } from '../ui/BioCartLogo';
import { BioCartLoader } from '../ui/BioCartLoader';

export interface VendorAppRelease {
  id: string;
  platform: 'android';
  packageName: string;
  versionName: string;
  versionCode: number;
  minSupportedVersionCode?: number;
  minAndroidVersion: string;
  minSdk?: number;
  mandatory: boolean;
  active: boolean;
  releaseNotes: string;
  apkStoragePath?: string;
  apkDownloadUrl: string;
  apkSizeBytes: number;
  apkSha256?: string;
  certSha256?: string;
  publishedAt: string;
}

const INSTALLED_BASELINE_STORAGE_KEY = 'biocart_vendor_installed_apk_version';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2)} MB`;
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const VendorAppDownload: React.FC = () => {
  const { addToast } = useApp();
  const [release, setRelease] = useState<VendorAppRelease | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [downloadBytes, setDownloadBytes] = useState<{ loaded: number; total: number }>({ loaded: 0, total: 0 });
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [recordedVersion, setRecordedVersion] = useState<string>(() => {
    try {
      return localStorage.getItem(INSTALLED_BASELINE_STORAGE_KEY) || 'Not installed on this browser';
    } catch {
      return 'Not installed on this browser';
    }
  });

  useEffect(() => {
    const ref = doc(db, 'app_releases', 'vendor_android_current');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists() && snap.data()?.active !== false) {
          setRelease(snap.data() as VendorAppRelease);
          setLoadError(null);
        } else {
          setRelease(null);
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Vendor app manifest snapshot error:', err);
        setLoadError(err?.message || 'Unable to check latest release from Firebase.');
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    setLoadError(null);
    try {
      const ref = doc(db, 'app_releases', 'vendor_android_current');
      let snap = await getDocFromServer(ref).catch(() => getDoc(ref));
      if (snap.exists() && snap.data()?.active !== false) {
        const next = snap.data() as VendorAppRelease;
        setRelease(next);
        addToast(`Latest version available: v${next.versionName} (Code ${next.versionCode})`, 'success');
      } else {
        setRelease(null);
        addToast('No active Android APK release is published yet.', 'info');
      }
    } catch (err: any) {
      const msg = err?.message || 'Network failure while checking for updates.';
      setLoadError(msg);
      addToast(msg, 'warning');
    } finally {
      setCheckingUpdate(false);
    }
  }, [addToast]);

  const handleDownloadApk = async () => {
    if (!release?.apkDownloadUrl) {
      setDownloadError('APK download URL is missing from the release manifest.');
      return;
    }

    setDownloading(true);
    setDownloadPercent(0);
    setDownloadBytes({ loaded: 0, total: release.apkSizeBytes || 0 });
    setDownloadError(null);

    const fileName = `biocart-vendor-v${release.versionName}.apk`;

    try {
      let targetUrl = release.apkDownloadUrl;
      let res: Response;
      try {
        res = await fetch(targetUrl, { mode: 'cors' });
      } catch (networkErr: any) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new Error('Network connection is offline. Reconnect and retry downloading the APK.');
        }
        // Firebase Storage default bucket often omits Access-Control-Allow-Origin for custom domains.
        // Refresh the URL if possible and trigger a native browser download cleanly instead of failing.
        if (release.apkStoragePath) {
          targetUrl = await getDownloadURL(storageRef(storage, release.apkStoragePath)).catch(() => targetUrl);
        }
        const link = document.createElement('a');
        link.href = targetUrl;
        link.download = fileName;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setDownloadPercent(100);
        const label = `v${release.versionName} (Code ${release.versionCode})`;
        try {
          localStorage.setItem(INSTALLED_BASELINE_STORAGE_KEY, label);
        } catch {
          /* ignore storage error */
        }
        setRecordedVersion(label);
        addToast(`Downloading ${fileName} directly from Firebase Storage...`, 'success');
        return;
      }
      if (!res.ok && (res.status === 401 || res.status === 403 || res.status === 404) && release.apkStoragePath) {
        // Recover cleanly when a previously tokenized download URL expires or rotates.
        targetUrl = await getDownloadURL(storageRef(storage, release.apkStoragePath));
        res = await fetch(targetUrl, { mode: 'cors' });
      }
      if (!res.ok) {
        throw new Error(`Storage download failed (HTTP ${res.status}).`);
      }

      const contentLength = Number(res.headers.get('content-length') || release.apkSizeBytes || 0);
      const reader = res.body?.getReader();

      let blob: Blob;
      if (reader) {
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            setDownloadBytes({ loaded: received, total: contentLength });
            if (contentLength > 0) {
              setDownloadPercent(Math.min(100, Math.round((received / contentLength) * 100)));
            }
          }
        }
        blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      } else {
        blob = await res.blob();
        setDownloadPercent(100);
      }

      if (blob.size < 100_000) {
        throw new Error('Downloaded APK appears incomplete or corrupted. Please retry.');
      }

      if (release.apkSha256 && window.crypto?.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        const actualSha256 = Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        if (actualSha256 !== release.apkSha256.toLowerCase()) {
          throw new Error('Downloaded APK checksum mismatch. Download was rejected for security — please retry.');
        }
      }

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);

      const label = `v${release.versionName} (Code ${release.versionCode})`;
      try {
        localStorage.setItem(INSTALLED_BASELINE_STORAGE_KEY, label);
      } catch {
        /* ignore storage error */
      }
      setRecordedVersion(label);
      addToast(`Downloaded ${fileName} successfully.`, 'success');
    } catch (err: any) {
      console.error('APK blob download failed, trying direct anchor fallback:', err);
      const msg = err?.message || 'Unable to stream APK download in browser. Try the direct Storage link below.';
      setDownloadError(msg);
      addToast('Streaming download interrupted — use the direct Firebase link or retry.', 'warning');
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Checking latest BioCart Vendor Android APK release..." size="md" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#004643] to-emerald-800 text-white rounded-3xl p-6 md:p-8 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="bg-white p-3.5 rounded-2xl shadow-md shrink-0">
              <BioCartLogo size="sm" showTagline={false} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-400/20 text-emerald-100 border border-emerald-300/30">
                  Official Signed Android APK
                </span>
                {release?.mandatory && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-100 border border-amber-300/40">
                    Mandatory Update
                  </span>
                )}
              </div>
              <h1 className="text-2xl md:text-3xl font-bold mt-2 !text-white">BioCart Vendor App</h1>
              <p className="text-sm text-emerald-100 mt-1 !text-emerald-100">
                Manage orders, EKART shipping, catalog uploads, inventory, and real-time push alerts on Android ({release?.packageName || 'in.biocart.vendor'}).
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row md:flex-col gap-2.5 shrink-0">
            <button
              onClick={handleDownloadApk}
              disabled={!release || downloading}
              className="px-6 py-3 bg-white text-[#004643] hover:bg-emerald-50 disabled:opacity-60 font-bold text-sm rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {downloading ? `Downloading ${downloadPercent}%...` : 'Download Latest APK'}
            </button>
            <button
              onClick={handleCheckForUpdates}
              disabled={checkingUpdate}
              className="px-5 py-2.5 bg-emerald-950/40 hover:bg-emerald-950/60 border border-white/20 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate ? 'Checking Firebase...' : 'Check for Updates'}
            </button>
          </div>
        </div>

        {/* Download Progress Bar */}
        {downloading && (
          <div className="mt-6 bg-emerald-950/50 rounded-2xl p-4 border border-white/15 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-100">
              <span>Downloading signed APK (`biocart-vendor-v{release?.versionName}.apk`)</span>
              <span>
                {formatBytes(downloadBytes.loaded)} / {formatBytes(downloadBytes.total)} ({downloadPercent}%)
              </span>
            </div>
            <div className="w-full h-2.5 bg-emerald-950 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-150"
                style={{ width: `${downloadPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {loadError && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Could not refresh latest app release manifest</p>
            <p className="mt-0.5">{loadError}</p>
          </div>
        </div>
      )}

      {downloadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-900">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Download issue</p>
              <p className="mt-0.5">{downloadError}</p>
            </div>
          </div>
          {release?.apkDownloadUrl && (
            <a
              href={release.apkDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              download={`biocart-vendor-v${release.versionName}.apk`}
              className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-bold flex items-center gap-1.5 shrink-0 w-fit"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Direct Firebase Download
            </a>
          )}
        </div>
      )}

      {!release ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3 shadow-sm">
          <Smartphone className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-lg font-bold text-slate-900">No Active Android APK Published Yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            An administrator has not published an active signed Vendor APK release to the download center yet. Click Check for Updates to refresh.
          </p>
        </div>
      ) : (
        <>
          {/* Release Metadata Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Current Version</p>
              <p className="text-sm font-bold text-slate-800 mt-1 break-words">{recordedVersion}</p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-emerald-200 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">Latest Version</p>
              <p className="text-lg font-bold text-slate-900 mt-0.5">
                v{release.versionName} <span className="text-xs font-mono text-slate-500">(Code {release.versionCode})</span>
              </p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <Calendar className="w-3.5 h-3.5" /> Release Date
              </div>
              <p className="text-sm font-semibold text-slate-800 mt-1">{formatDate(release.publishedAt)}</p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <HardDrive className="w-3.5 h-3.5" /> APK File Size
              </div>
              <p className="text-sm font-bold text-slate-800 mt-1">{formatBytes(release.apkSizeBytes)}</p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <Smartphone className="w-3.5 h-3.5" /> Min Android
              </div>
              <p className="text-sm font-semibold text-slate-800 mt-1">{release.minAndroidVersion}</p>
            </div>
          </div>

          {/* Release Notes & Installation Guide */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-600" />
                  What's New / Release Notes
                </h2>
                <span className="text-xs font-mono px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg border border-emerald-200">
                  v{release.versionName}
                </span>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-700 whitespace-pre-line leading-relaxed">
                {release.releaseNotes}
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  <span>Verified Signed Distribution</span>
                </div>
                <p>Package: <code className="font-mono">{release.packageName}</code></p>
                {release.apkSha256 && (
                  <p className="break-all">APK SHA-256: <code className="font-mono text-[11px]">{release.apkSha256}</code></p>
                )}
                {release.certSha256 && (
                  <p className="break-all">Signer SHA-256: <code className="font-mono text-[11px]">{release.certSha256}</code></p>
                )}
              </div>

              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  onClick={handleDownloadApk}
                  disabled={downloading}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {downloading ? `Downloading ${downloadPercent}%...` : 'Download Latest Version'}
                </button>
                <a
                  href={release.apkDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Direct Link
                </a>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Info className="w-4 h-4 text-emerald-600" />
                Android Installation Instructions
              </h2>
              <ol className="space-y-3 text-xs text-slate-700">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">1</span>
                  <span>Tap <strong>Download Latest APK</strong> above on your Android phone (or transfer the downloaded <code className="font-mono">.apk</code> file to your phone).</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">2</span>
                  <span>Open the downloaded <code className="font-mono">biocart-vendor-v{release.versionName}.apk</code> from your browser Downloads or Files app.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">3</span>
                  <span>If prompted on Android 8+, tap <strong>Settings</strong> and enable <strong>Allow from this source</strong> for your browser or file manager, then tap <strong>Install</strong>.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">4</span>
                  <span>Sign in with your exact existing BioCart Vendor email &amp; password (your existing data and permissions sync automatically).</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">5</span>
                  <span>Allow <strong>Notifications</strong> when asked on Android 13+ so new orders, EKART tracking updates, and catalog reviews alert you immediately.</span>
                </li>
              </ol>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 text-xs text-slate-600">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Future app updates can be checked and installed directly inside the Android app under <strong>Profile &amp; Settings → App Updates</strong>.</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default VendorAppDownload;
