import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';

/** Every product this seller has prepared or sent for approval, newest first. null while loading. */
export function useVendorSubmissions(vendorId: string | null | undefined) {
  const [submissions, setSubmissions] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSubmissions(null);
    setFailed(false);
    if (!vendorId) return;
    return onSnapshot(
      query(collection(db, 'vendor_catalog_submissions'), where('vendorId', '==', vendorId)),
      (snap) => setSubmissions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as any)).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))),
      () => { setSubmissions([]); setFailed(true); }
    );
  }, [vendorId]);
  return { submissions, failed };
}
