import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { RETURN_STATUS } from '../../constants/returnRequests';

/** Customer return requests, waiting ones first. Without a vendorId: all of them (BioCart only). */
export const ReturnRequestCards: React.FC<{ vendorId?: string; actions?: (request: any) => React.ReactNode }> = ({ vendorId, actions }) => {
  const [requests, setRequests] = useState<any[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const all = collection(db, 'return_requests');
    return onSnapshot(vendorId ? query(all, where('vendorId', '==', vendorId)) : all, (s) => {
      setFailed(false);
      setRequests(s.docs.map((d) => ({ ...(d.data() as any), id: d.id }))
        .sort((a, b) => Number(b.status === 'requested') - Number(a.status === 'requested') || String(b.createdAt).localeCompare(String(a.createdAt))));
    }, () => setFailed(true));
  }, [vendorId]);

  if (failed) return <p role="alert" className="text-sm text-rose-700">Return requests could not be loaded.</p>;
  if (!requests.length) return null;
  const waiting = requests.filter((r) => r.status === 'requested').length;
  return (
    <section className="bg-white border border-amber-300 rounded-2xl p-4 space-y-3" data-testid="return-request-cards">
      <h2 className="text-base font-bold">Customer returns{waiting > 0 ? `: ${waiting} waiting for an answer` : ''}</h2>
      <ul className="divide-y divide-slate-200">
        {requests.slice(0, 50).map((r) => (
          <li key={r.id} className="py-3 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold">{(r.items || []).map((it: any) => `${it.name} ×${it.quantity}`).join(', ')}</p>
                <p className="text-sm">Order {r.orderId}{!vendorId && r.customerName ? ` · ${r.customerName}` : ''}{!vendorId && r.vendorName ? ` · Seller: ${r.vendorName}` : ''}</p>
                <p className="text-sm"><strong>{r.reason}</strong>, wants a {r.wants}. {r.details}</p>
                {r.note && <p className="text-sm">Answer: {r.note}</p>}
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-800 border border-slate-300">{RETURN_STATUS[r.status] || r.status}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {(r.photos || []).map((p: string, i: number) => (
                <a key={p} href={p} target="_blank" rel="noopener noreferrer"><img src={p} alt={`Problem photo ${i + 1}`} loading="lazy" className="w-20 h-20 rounded-lg object-cover border border-slate-300" /></a>
              ))}
            </div>
            {r.status === 'requested' && actions?.(r)}
          </li>
        ))}
      </ul>
    </section>
  );
};
