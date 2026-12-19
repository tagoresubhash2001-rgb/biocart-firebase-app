import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef } from 'firebase/storage';
import { Smartphone, Download, CheckCircle2, ArrowUpCircle, Calendar } from 'lucide-react';
import { db, storage } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { BioCartLoader } from '../ui/BioCartLoader';

/** Release manifest (written only by the publishVendorAppRelease function). The vendor page shows just
 *  the date, update status and download; the other fields are for the admin page and the Android updater. */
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

const LAST_DOWNLOADED_CODE_KEY = 'biocart_vendor_apk_downloaded_code';

const formatDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/**
 * Vendor "Download App" page. Shows only what a vendor needs: Download APK, the latest release date,
 * and whether an update is available. The Android app itself checks the same manifest and offers the
 * update through Android's own installer (never a silent install).
 */
export const VendorAppDownload: React.FC = () => {
  const { addToast } = useApp();
  const [release, setRelease] = useState<VendorAppRelease | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [downloadedCode, setDownloadedCode] = useState<number>(() => {
    try { return Number(localStorage.getItem(LAST_DOWNLOADED_CODE_KEY) || 0); } catch { return 0; }
  });

  useEffect(() => {
    return onSnapshot(
      doc(db, 'app_releases', 'vendor_android_current'),
      (snap) => {
        setRelease(snap.exists() && snap.data()?.active !== false ? (snap.data() as VendorAppRelease) : null);
        setError('');
        setLoading(false);
      },
      () => { setError('Could not check for the latest app. Please refresh the page.'); setLoading(false); }
    );
  }, []);

  const download = async () => {
    if (!release || starting) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      addToast('You are offline. Connect to the internet and try again.', 'warning');
      return;
    }
    setStarting(true);
    try {
      let url = release.apkDownloadUrl;
      if (release.apkStoragePath) url = await getDownloadURL(storageRef(storage, release.apkStoragePath)).catch(() => url);
      const a = document.createElement('a');
      a.href = url;
      a.download = `biocart-vendor-${release.versionName}.apk`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      try { localStorage.setItem(LAST_DOWNLOADED_CODE_KEY, String(release.versionCode)); } catch { /* ignore */ }
      setDownloadedCode(release.versionCode);
      addToast('Download started. Open the file on your Android phone to install.', 'success');
    } catch {
      addToast('The download could not start. Please try again.', 'warning');
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Checking the latest BioCart Vendor app…" size="md" />
      </div>
    );
  }

  const upToDate = !!release && downloadedCode >= release.versionCode;

  return (
    <div className="max-w-xl mx-auto">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 md:p-8 shadow-sm space-y-6 text-center">
        <Smartphone className="w-12 h-12 text-emerald-700 mx-auto" />
        <h1 className="text-2xl font-bold text-slate-900">BioCart Vendor App</h1>

        {error && <p className="text-sm text-rose-700">{error}</p>}

        {!release ? (
          <p className="text-sm text-slate-600">The Android app is not available for download yet. Please check again later.</p>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                <Calendar className="w-4 h-4 text-slate-500" /> Latest release: <strong>{formatDate(release.publishedAt)}</strong>
              </span>
              {upToDate ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-sm font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> Up to date
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-sm font-semibold">
                  <ArrowUpCircle className="w-4 h-4" /> {downloadedCode > 0 ? 'Update available' : 'Ready to download'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={download}
              disabled={starting}
              className="w-full sm:w-auto px-8 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-bold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-5 h-5" />
              {starting ? 'Starting download…' : 'Download APK'}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default VendorAppDownload;
